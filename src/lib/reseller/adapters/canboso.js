const DEFAULT_BASE_URL = "https://canboso.com";

function normalizeBaseUrl(supplier) {
  return String(supplier?.config?.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
}

function getBuyerKey(supplier) {
  const key = String(supplier?.config?.apiKey || "").trim();
  if (!key) throw new Error("Thiếu Canboso Buyer API Key (tgb_...)");
  return key;
}

function toSafeIdempotencyKey(orderId) {
  const clean = String(orderId || "").replace(/[^a-zA-Z0-9_.-]/g, "_");
  if (clean.length >= 8) return clean.slice(0, 120);
  return `ord_${clean}_${Date.now()}`.slice(0, 120);
}

function formatAccountLine(acc) {
  if (typeof acc === "string") return acc;
  if (!acc || typeof acc !== "object") return String(acc || "");
  if (acc.raw) return String(acc.raw);
  const parts = [
    acc.user || acc.email || acc.username,
    acc.password,
    acc.verifyEmail || acc.twoFa,
    acc.expiryText,
    acc.otherInfo || acc.note,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("|") : JSON.stringify(acc);
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(Number(options.timeoutMs) || 20000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: json };
}

export const canbosoAdapter = {
  type: "canboso",
  label: "Canboso Buyer API (v2)",

  async getBalance(supplier) {
    const key = getBuyerKey(supplier);
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(
      `${base}/api/v2/telegram-buyer/balance?key=${encodeURIComponent(key)}`
    );
    if (!ok || data?.success === false) {
      return { ok: false, error: data?.message || data?.code || `HTTP ${status}` };
    }
    return {
      ok: true,
      balance: data?.balance ?? 0,
      currency: data?.currency || "VND",
      lang: data?.lang || "vi",
    };
  },

  async listProducts(supplier) {
    const key = getBuyerKey(supplier);
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(
      `${base}/api/v2/telegram-buyer/products?key=${encodeURIComponent(key)}`
    );
    if (!ok || data?.success === false) {
      return { ok: false, error: data?.message || data?.code || `HTTP ${status}`, products: [] };
    }
    const products = (data?.products || []).map((p) => ({
      id: p.productId,
      name: p.name,
      productType: p.productType,
      price: p.price?.amount ?? 0,
      currency: p.price?.currency || data?.walletCurrency || "VND",
      stock: p.availability?.available ?? null,
      purchaseRequirements: p.purchaseRequirements || {},
    }));
    return { ok: true, products };
  },

  async getStockCount(supplier, rule) {
    if (!rule?.productId) return 0;
    const list = await this.listProducts(supplier);
    if (!list.ok) return 0;
    const match = list.products.find((p) => p.id === rule.productId);
    if (!match) return 0;
    if (match.stock === null || match.stock === undefined) {
      return Number(rule.virtualStock ?? 50);
    }
    return Math.max(0, Number(match.stock) || 0);
  },

  async purchase(supplier, rule, { quantity, orderId, extra = {} }) {
    const key = getBuyerKey(supplier);
    const base = normalizeBaseUrl(supplier);
    const productId = String(rule?.productId || "").trim();
    if (!productId) {
      return { ok: false, status: "failed", items: [], error: "Thiếu productId Canboso" };
    }

    const body = {
      key,
      product_id: productId,
      quantity: Math.max(1, Number(quantity) || 1),
      ...(rule?.extra || {}),
      ...(extra || {}),
    };

    const { ok, status, data } = await fetchJson(`${base}/api/v2/telegram-buyer/purchase`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-buyer-key": key,
        "Idempotency-Key": toSafeIdempotencyKey(orderId),
      },
      body: JSON.stringify(body),
    });

    if (!ok || data?.success === false) {
      return {
        ok: false,
        status: "failed",
        items: [],
        error: data?.message || data?.code || `Canboso HTTP ${status}`,
      };
    }

    const order = data?.order || {};
    const delivery = data?.delivery || {};
    let items = [];
    if (Array.isArray(delivery.accounts)) {
      items = delivery.accounts.map(formatAccountLine).filter(Boolean);
    } else if (Array.isArray(delivery.items)) {
      items = delivery.items.map(formatAccountLine).filter(Boolean);
    } else if (typeof delivery.content === "string" && delivery.content.trim()) {
      items = delivery.content.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    }

    const orderStatus = String(order.status || "").toLowerCase();
    const isCompleted = orderStatus === "completed" || items.length > 0;
    if (!isCompleted && order.orderCode) {
      // Slot / upgrade orders stay paid until fulfilled
      items = [`ORDER:${order.orderCode}|STATUS:${order.fulfillmentStatus || order.status || "paid"}`];
    }

    return {
      ok: true,
      status: isCompleted ? "completed" : "pending",
      items,
      supplierOrderCode: order.orderCode || "",
      cost: Number(data?.payment?.amount || 0),
      raw: data,
    };
  },

  async lookupOrder(supplier, orderCode) {
    const key = getBuyerKey(supplier);
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(
      `${base}/api/v2/telegram-buyer/orders?key=${encodeURIComponent(key)}&orderCode=${encodeURIComponent(orderCode)}`
    );
    if (!ok || data?.success === false) {
      return { ok: false, error: data?.message || data?.code || `HTTP ${status}` };
    }
    return { ok: true, order: data?.orders?.[0] || null };
  },

  async listOrders(supplier) {
    const key = getBuyerKey(supplier);
    const base = normalizeBaseUrl(supplier);
    const { ok, status, data } = await fetchJson(
      `${base}/api/v2/telegram-buyer/orders?key=${encodeURIComponent(key)}`
    );
    if (!ok || data?.success === false) {
      return { ok: false, error: data?.message || data?.code || `HTTP ${status}`, orders: [] };
    }
    return { ok: true, orders: data?.orders || [] };
  },
};
