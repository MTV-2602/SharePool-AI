import crypto from "node:crypto";

const DEFAULT_BASE_URL = "https://apiv2.dmobot.store";
const CATALOG_CACHE_TTL_MS = 10_000;
const BALANCE_CACHE_TTL_MS = 15_000;
const listCache = new Map();
const balanceCache = new Map();
const stockItemCache = new Map();
const rateLimitUntil = new Map();

function supplierCacheKey(supplier) {
  return String(supplier?.id || supplier?.config?.apiId || "dmobot");
}

function normalizeBaseUrl(supplier) {
  return String(supplier?.config?.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
}

function getCredentials(supplier) {
  const apiId = String(supplier?.config?.apiId || "").trim();
  const apiSecret = String(supplier?.config?.apiSecret || "").trim();
  if (!apiId) throw new Error("Thiếu Dmobot X-Tele-API-ID");
  return { apiId, apiSecret };
}

function buildReadHeaders(supplier, extra = {}) {
  const { apiId } = getCredentials(supplier);
  return {
    "X-Tele-API-ID": apiId,
    ...extra,
  };
}

function buildSignedHeaders(supplier, rawBody = "", extra = {}) {
  const { apiId, apiSecret } = getCredentials(supplier);
  const headers = {
    "X-Tele-API-ID": apiId,
    ...extra,
  };
  if (apiSecret) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomBytes(12).toString("hex");
    const sig = crypto
      .createHmac("sha256", apiSecret)
      .update(`${timestamp}|${nonce}|${rawBody}`, "utf8")
      .digest("hex");
    headers["X-Timestamp"] = timestamp;
    headers["X-Nonce"] = nonce;
    headers["X-Signature"] = sig;
  }
  return headers;
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(Number(options.timeoutMs) || 20000),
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

function extractItems(data) {
  const list = data?.accounts || data?.items || data?.data?.accounts || [];
  if (Array.isArray(list)) {
    return list
      .map((entry) => (typeof entry === "string" ? entry : entry?.raw || entry?.account || JSON.stringify(entry)))
      .filter(Boolean);
  }
  if (typeof data?.content === "string" && data.content.trim()) {
    return data.content.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

export const dmobotAdapter = {
  type: "dmobot",
  label: "Dmobot Partner API (v1)",

  async getBalance(supplier, { forceRefresh = false } = {}) {
    const cKey = supplierCacheKey(supplier);
    const cached = balanceCache.get(cKey);
    if (!forceRefresh && cached && Date.now() - cached.at < BALANCE_CACHE_TTL_MS) {
      return cached.value;
    }
    const blockedUntil = rateLimitUntil.get(cKey) || 0;
    if (blockedUntil > Date.now()) {
      if (cached) return cached.value;
      const waitSec = Math.ceil((blockedUntil - Date.now()) / 1000);
      return { ok: false, error: `Dmobot đang giới hạn tốc độ (chờ ${waitSec}s)` };
    }
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data, retryAfterSec } = await fetchJson(`${base}/api/tele-balance`, {
      headers: buildReadHeaders(supplier),
    });
    if (status === 429) {
      rateLimitUntil.set(cKey, Date.now() + Math.max(retryAfterSec || 10, 5) * 1000);
    }
    if (!ok || data?.ok === false) {
      return { ok: false, error: data?.detail || data?.error || data?.message || `HTTP ${status}`, raw: data };
    }
    const bal =
      data?.balance ??
      data?.wallet_balance ??
      data?.data?.balance ??
      data?.data?.wallet_balance ??
      data?.wallet?.balance ??
      0;
    const value = {
      ok: true,
      balance: Number(bal),
      currency: data?.currency || data?.data?.currency || "VND",
      raw: data,
    };
    balanceCache.set(cKey, { at: Date.now(), value });
    return value;
  },

  async listProducts(supplier, { forceRefresh = false } = {}) {
    const cKey = supplierCacheKey(supplier);
    const cached = listCache.get(cKey);
    if (!forceRefresh && cached && Date.now() - cached.at < CATALOG_CACHE_TTL_MS) {
      return cached.value;
    }
    const blockedUntil = rateLimitUntil.get(cKey) || 0;
    if (blockedUntil > Date.now()) {
      if (cached) return cached.value;
      const waitSec = Math.ceil((blockedUntil - Date.now()) / 1000);
      return { ok: false, error: `Dmobot đang giới hạn tốc độ (chờ ${waitSec}s)`, products: [] };
    }

    const base = normalizeBaseUrl(supplier);
    const { ok, status, data, retryAfterSec } = await fetchJson(`${base}/api/tele-products`, {
      headers: buildReadHeaders(supplier),
    });
    if (status === 429) {
      rateLimitUntil.set(cKey, Date.now() + Math.max(retryAfterSec || 10, 5) * 1000);
    }
    if (!ok || data?.ok === false) {
      return { ok: false, error: data?.detail || data?.error || data?.message || `HTTP ${status}`, products: [] };
    }
    const rawList = Array.isArray(data) ? data : (data?.products || data?.items || data?.data || []);
    const products = rawList.map((p) => ({
      id: p.public_id || p.id || p.code,
      name: p.name || p.title || p.public_id,
      price: Number(p.price ?? p.unit_price ?? 0),
      currency: p.currency || "VND",
      stock: Number(p.stock ?? p.available ?? p.quantity ?? 0),
    }));
    const value = { ok: true, products, raw: data };
    listCache.set(cKey, { at: Date.now(), value });
    return value;
  },

  async getProductOffer(supplier, rule, _product = null, { forceRefresh = false } = {}) {
    if (!rule?.productId) return { ok: false, stock: 0, price: 0, currency: "VND" };
    const cKey = `${supplierCacheKey(supplier)}:${rule.productId}`;
    const cached = stockItemCache.get(cKey);
    if (!forceRefresh && cached && Date.now() - cached.at < CATALOG_CACHE_TTL_MS) {
      return { ok: true, stock: cached.stock, price: cached.price, currency: cached.currency };
    }
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data, retryAfterSec } = await fetchJson(
      `${base}/api/tele-products/${encodeURIComponent(rule.productId)}`,
      { headers: buildReadHeaders(supplier) }
    );
    if (status === 429) {
      rateLimitUntil.set(supplierCacheKey(supplier), Date.now() + Math.max(retryAfterSec || 10, 5) * 1000);
      if (!forceRefresh && cached) return { ok: true, stock: cached.stock, price: cached.price, currency: cached.currency };
    }
    if (ok && data) {
      const target = data?.product || data?.data || data;
      const stockVal = target?.stock ?? target?.available ?? target?.quantity;
      if (stockVal !== undefined && stockVal !== null) {
        const entry = {
          at: Date.now(),
          stock: Math.max(0, Number(stockVal) || 0),
          price: Number(target?.price ?? target?.unit_price ?? 0),
          currency: target?.currency || "VND",
        };
        stockItemCache.set(cKey, entry);
        return { ok: true, stock: entry.stock, price: entry.price, currency: entry.currency };
      }
    }
    const list = await this.listProducts(supplier, { forceRefresh });
    if (!list.ok) return { ok: false, stock: 0, price: 0, currency: "VND", error: list.error };
    const found = list.products?.find((p) => p.id === rule.productId);
    if (!found) return { ok: false, stock: 0, price: 0, currency: "VND", error: "Không thấy SP trên Dmobot" };
    const entry = {
      at: Date.now(),
      stock: Math.max(0, Number(found.stock) || 0),
      price: Number(found.price || 0),
      currency: found.currency || "VND",
    };
    stockItemCache.set(cKey, entry);
    return { ok: true, stock: entry.stock, price: entry.price, currency: entry.currency };
  },

  async getStockCount(supplier, rule, product = null, opts = {}) {
    const offer = await this.getProductOffer(supplier, rule, product, opts);
    return offer.stock;
  },

  async purchase(supplier, rule, { quantity, orderId }) {
    const base = normalizeBaseUrl(supplier);
    const { apiSecret } = getCredentials(supplier);
    if (!apiSecret) {
      return { ok: false, status: "failed", items: [], error: "Thiếu Dmobot API Secret để ký HMAC" };
    }
    const productId = String(rule?.productId || "").trim();
    if (!productId) {
      return { ok: false, status: "failed", items: [], error: "Thiếu public_id sản phẩm Dmobot" };
    }

    const rawBody = JSON.stringify({
      id: productId,
      quantity: Math.max(1, Number(quantity) || 1),
    });

    const headers = buildSignedHeaders(supplier, rawBody, {
      "Content-Type": "application/json",
      "Idempotency-Key": String(orderId).slice(0, 120),
    });

    const { ok, status, data, retryAfterSec } = await fetchJson(`${base}/api/tele-product/buy`, {
      method: "POST",
      headers,
      body: rawBody,
    });
    const cKey = supplierCacheKey(supplier);
    if (status === 429) {
      rateLimitUntil.set(cKey, Date.now() + Math.max(retryAfterSec || 10, 5) * 1000);
    }
    listCache.delete(cKey);
    balanceCache.delete(cKey);
    stockItemCache.delete(`${cKey}:${productId}`);

    if (status === 202) {
      return {
        ok: true,
        status: "pending",
        items: [],
        supplierOrderCode: data?.order_code || "",
        cost: Number(data?.total || 0),
        raw: data,
      };
    }

    if (!ok || data?.ok === false) {
      return {
        ok: false,
        status: "failed",
        items: [],
        error: data?.error || data?.detail || data?.message || `Dmobot HTTP ${status}`,
      };
    }

    const items = extractItems(data);
    return {
      ok: true,
      status: items.length > 0 ? "completed" : String(data?.status || "completed"),
      items,
      supplierOrderCode: data?.order_code || "",
      cost: Number(data?.total || 0),
      raw: data,
    };
  },

  async lookupOrder(supplier, orderCode) {
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(
      `${base}/api/tele-order/${encodeURIComponent(orderCode)}`,
      { headers: buildReadHeaders(supplier) }
    );
    if (!ok || data?.ok === false) {
      return { ok: false, error: data?.error || data?.detail || `HTTP ${status}` };
    }
    return {
      ok: true,
      status: data?.status || "unknown",
      items: extractItems(data),
      raw: data,
    };
  },

  async listOrders(supplier, { limit = 20, offset = 0, accounts = 0 } = {}) {
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(
      `${base}/api/tele-orders?limit=${limit}&offset=${offset}&accounts=${accounts}`,
      { headers: buildReadHeaders(supplier) }
    );
    if (!ok || data?.ok === false) {
      return { ok: false, error: data?.error || data?.detail || `HTTP ${status}`, orders: [] };
    }
    return { ok: true, orders: data?.orders || [], total: data?.total ?? 0, raw: data };
  },

  async getDepositInfo(supplier) {
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(`${base}/api/tele-deposit-info`, {
      headers: buildReadHeaders(supplier),
    });
    if (!ok || data?.ok === false) {
      return { ok: false, error: data?.error || data?.detail || `HTTP ${status}` };
    }
    return { ok: true, data };
  },
};
