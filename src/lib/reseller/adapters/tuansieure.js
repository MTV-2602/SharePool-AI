const DEFAULT_BASE_URL = "https://tuansieure.online";
const CATALOG_CACHE_TTL_MS = 10_000;
const BALANCE_CACHE_TTL_MS = 15_000;
const listCache = new Map();
const balanceCache = new Map();
const offerCache = new Map();
const rateLimitUntil = new Map();

function normalizeBaseUrl(supplier) {
  return String(supplier?.config?.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
}

function getApiKey(supplier) {
  const key = String(supplier?.config?.apiKey || supplier?.config?.apiId || "").trim();
  if (!key) throw new Error("Thiếu TuanSieuRe API ID / Partner API Key");
  return key;
}

function cacheKey(supplier) {
  return String(supplier?.id || getApiKey(supplier).slice(-12));
}

function buildPartnerHeaders(supplier, extra = {}) {
  const apiKey = getApiKey(supplier);
  return {
    "X-Partner-API-Key": apiKey,
    Accept: "application/json",
    ...extra,
  };
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(Number(options.timeoutMs) || 25000),
  });
  const retryAfterSec = Number(res.headers.get("retry-after") || 0);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: json, retryAfterSec };
}

function extractProductList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.products)) return data.products;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.data?.products)) return data.data.products;
  if (Array.isArray(data?.data?.items)) return data.data.items;
  return [];
}

function normalizeProduct(p) {
  const id = String(p?.id || p?.product_id || p?.code || "").trim();
  return {
    id,
    name: p?.name || p?.title || id,
    price: Number(p?.price ?? p?.unit_price ?? 0),
    currency: p?.currency || "VND",
    stock: Number(p?.stock ?? p?.available ?? p?.quantity ?? p?.remaining ?? 0),
  };
}

function extractOrderItems(payload) {
  const root = payload?.data || payload || {};
  const list = root?.items || root?.accounts || root?.result?.items || root?.result?.accounts || [];
  if (Array.isArray(list) && list.length > 0) {
    return list
      .map((entry) => {
        if (typeof entry === "string") return entry.trim();
        if (!entry || typeof entry !== "object") return "";
        if (entry.raw) return String(entry.raw).trim();
        if (entry.account) return String(entry.account).trim();
        const parts = [entry.user || entry.email || entry.username, entry.password, entry.twoFa || entry.note].filter(Boolean);
        return parts.length > 0 ? parts.join("|") : JSON.stringify(entry);
      })
      .filter(Boolean);
  }
  const plain = root?.plain_accounts || root?.result?.plain_accounts || root?.content;
  if (typeof plain === "string" && plain.trim()) {
    return plain.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

function extractBalanceAmount(data) {
  if (!data || typeof data !== "object") return null;
  if (data.data?.balance !== undefined && data.data?.balance !== null) return Number(data.data.balance);
  if (data.balance !== undefined && data.balance !== null) return Number(data.balance);
  if (data.owner?.balance !== undefined && data.owner?.balance !== null) return Number(data.owner.balance);
  if (data.wallet?.balance !== undefined && data.wallet?.balance !== null) return Number(data.wallet.balance);
  return null;
}

export const tuansieureAdapter = {
  type: "tuansieure",
  label: "TuanSieuRe Partner API (v1)",

  async getBalance(supplier, { forceRefresh = false } = {}) {
    const cKey = cacheKey(supplier);
    const cached = balanceCache.get(cKey);
    if (!forceRefresh && cached && Date.now() - cached.at < BALANCE_CACHE_TTL_MS) {
      return cached.value;
    }
    const blockedUntil = rateLimitUntil.get(cKey) || 0;
    if (blockedUntil > Date.now()) {
      if (cached) return cached.value;
      const waitSec = Math.ceil((blockedUntil - Date.now()) / 1000);
      return { ok: false, error: `TuanSieuRe đang giới hạn tốc độ (chờ ${waitSec}s)` };
    }

    const base = normalizeBaseUrl(supplier);
    const headers = buildPartnerHeaders(supplier, { "X-Tele-API-ID": getApiKey(supplier) });
    let res = await fetchJson(`${base}/api/partner/v1/balance`, { headers });
    if (res.status === 404) {
      res = await fetchJson(`${base}/api/tele-balance`, { headers });
    }
    if (res.status === 429) {
      rateLimitUntil.set(cKey, Date.now() + Math.max(res.retryAfterSec || 10, 5) * 1000);
    }
    if (!res.ok || res.data?.success === false) {
      return {
        ok: false,
        error: res.data?.message || res.data?.error || res.data?.code || `HTTP ${res.status}`,
        raw: res.data,
      };
    }

    const amount = extractBalanceAmount(res.data);
    const value = {
      ok: true,
      balance: Number.isFinite(amount) ? amount : 0,
      currency: res.data?.data?.currency || res.data?.currency || "VND",
      raw: res.data,
    };
    balanceCache.set(cKey, { at: Date.now(), value });
    return value;
  },

  async listProducts(supplier, { forceRefresh = false } = {}) {
    const cKey = cacheKey(supplier);
    const cached = listCache.get(cKey);
    if (!forceRefresh && cached && Date.now() - cached.at < CATALOG_CACHE_TTL_MS) {
      return cached.value;
    }
    const blockedUntil = rateLimitUntil.get(cKey) || 0;
    if (blockedUntil > Date.now()) {
      if (cached) return cached.value;
      const waitSec = Math.ceil((blockedUntil - Date.now()) / 1000);
      return { ok: false, error: `TuanSieuRe đang giới hạn tốc độ (chờ ${waitSec}s)`, products: [] };
    }

    const base = normalizeBaseUrl(supplier);
    const headers = buildPartnerHeaders(supplier);
    const { ok, status, data, retryAfterSec } = await fetchJson(`${base}/api/partner/v1/products?limit=200`, { headers });
    if (status === 429) {
      rateLimitUntil.set(cKey, Date.now() + Math.max(retryAfterSec || 10, 5) * 1000);
    }
    if (!ok || data?.success === false) {
      return {
        ok: false,
        error: data?.message || data?.error || data?.code || `HTTP ${status}`,
        products: [],
      };
    }
    const products = extractProductList(data).map(normalizeProduct).filter((p) => p.id);
    const value = { ok: true, products, raw: data };
    listCache.set(cKey, { at: Date.now(), value });
    return value;
  },

  async getProductOffer(supplier, rule, _product = null, { forceRefresh = false } = {}) {
    if (!rule?.productId) return { ok: false, stock: 0, price: 0, currency: "VND" };
    const cKey = cacheKey(supplier);
    const itemKey = `${cKey}:${rule.productId}`;
    const cached = offerCache.get(itemKey);
    if (!forceRefresh && cached && Date.now() - cached.at < CATALOG_CACHE_TTL_MS) {
      return { ok: true, stock: cached.stock, price: cached.price, currency: cached.currency };
    }

    const base = normalizeBaseUrl(supplier);
    const { ok, status, data, retryAfterSec } = await fetchJson(
      `${base}/api/partner/v1/products/${encodeURIComponent(rule.productId)}`,
      { headers: buildPartnerHeaders(supplier) }
    );
    if (status === 429) {
      rateLimitUntil.set(cKey, Date.now() + Math.max(retryAfterSec || 10, 5) * 1000);
      if (!forceRefresh && cached) return { ok: true, stock: cached.stock, price: cached.price, currency: cached.currency };
    }
    if (ok && data?.success !== false) {
      const target = data?.data?.product || data?.data || data?.product || data;
      const stockVal = target?.stock ?? target?.available ?? target?.quantity ?? target?.remaining;
      if (stockVal !== undefined && stockVal !== null) {
        const entry = {
          at: Date.now(),
          stock: Math.max(0, Number(stockVal) || 0),
          price: Number(target?.price ?? target?.unit_price ?? 0),
          currency: target?.currency || "VND",
        };
        offerCache.set(itemKey, entry);
        return { ok: true, stock: entry.stock, price: entry.price, currency: entry.currency };
      }
    }

    const list = await this.listProducts(supplier, { forceRefresh });
    if (!list.ok) return { ok: false, stock: 0, price: 0, currency: "VND", error: list.error };
    const found = list.products.find((p) => p.id === rule.productId);
    if (!found) return { ok: false, stock: 0, price: 0, currency: "VND", error: "Không thấy SP trên TuanSieuRe" };
    const entry = {
      at: Date.now(),
      stock: Math.max(0, Number(found.stock) || 0),
      price: Number(found.price || 0),
      currency: found.currency || "VND",
    };
    offerCache.set(itemKey, entry);
    return { ok: true, stock: entry.stock, price: entry.price, currency: entry.currency };
  },

  async getStockCount(supplier, rule, product = null, opts = {}) {
    const offer = await this.getProductOffer(supplier, rule, product, opts);
    return offer.stock;
  },

  async purchase(supplier, rule, { quantity, orderId }) {
    const productId = String(rule?.productId || "").trim();
    if (!productId) {
      return { ok: false, status: "failed", items: [], error: "Thiếu product_id TuanSieuRe" };
    }

    const base = normalizeBaseUrl(supplier);
    const partnerRef = String(orderId || `tsr_${Date.now()}`).replace(/[\r\n\t]/g, "_").trim().slice(0, 150);
    const payload = {
      product_id: productId,
      quantity: Math.max(1, Number(quantity) || 1),
      partner_ref: partnerRef,
    };

    const { ok, status, data, retryAfterSec } = await fetchJson(`${base}/api/partner/v1/orders`, {
      method: "POST",
      headers: buildPartnerHeaders(supplier, {
        "Content-Type": "application/json",
        "Idempotency-Key": partnerRef,
      }),
      body: JSON.stringify(payload),
    });

    const cKey = cacheKey(supplier);
    if (status === 429) {
      rateLimitUntil.set(cKey, Date.now() + Math.max(retryAfterSec || 10, 5) * 1000);
    }
    listCache.delete(cKey);
    offerCache.delete(`${cKey}:${productId}`);

    const orderData = data?.data || {};
    if (orderData?.wallet?.balance_after !== undefined) {
      balanceCache.set(cKey, {
        at: Date.now(),
        value: {
          ok: true,
          balance: Number(orderData.wallet.balance_after),
          currency: orderData.currency || "VND",
        },
      });
    } else {
      balanceCache.delete(cKey);
    }

    if (status === 202 || String(data?.code || "").toUpperCase() === "ORDER_PENDING") {
      return {
        ok: true,
        status: "pending",
        items: [],
        supplierOrderCode: orderData?.order_code || partnerRef,
        cost: Number(orderData?.total_amount || 0),
        raw: data,
      };
    }

    if (!ok || data?.success === false) {
      return {
        ok: false,
        status: "failed",
        items: [],
        error: data?.message || data?.code || data?.error || `TuanSieuRe HTTP ${status}`,
      };
    }

    const items = extractOrderItems(data);
    const isCompleted = String(data?.code || "").toUpperCase() === "ORDER_COMPLETED" || items.length > 0;
    return {
      ok: true,
      status: isCompleted ? "completed" : "pending",
      items,
      supplierOrderCode: orderData?.order_code || partnerRef,
      cost: Number(orderData?.total_amount || 0),
      raw: data,
    };
  },

  async lookupOrder(supplier, orderCode) {
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(
      `${base}/api/partner/v1/orders/${encodeURIComponent(orderCode)}`,
      { headers: buildPartnerHeaders(supplier) }
    );
    if (!ok || data?.success === false) {
      return { ok: false, error: data?.message || data?.code || `HTTP ${status}` };
    }
    const order = data?.data || data || {};
    const items = extractOrderItems(data);
    const st = String(order?.status || data?.code || "").toLowerCase();
    return {
      ok: true,
      status: items.length > 0 || st.includes("completed") ? "completed" : st || "pending",
      items,
      raw: data,
    };
  },

  async listOrders(supplier) {
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(`${base}/api/partner/v1/orders`, {
      headers: buildPartnerHeaders(supplier),
    });
    if (!ok || data?.success === false) {
      return { ok: false, error: data?.message || data?.code || `HTTP ${status}`, orders: [] };
    }
    const orders = Array.isArray(data?.data) ? data.data : (data?.orders || data?.data?.orders || []);
    return { ok: true, orders, raw: data };
  },
};
