const DEFAULT_BASE_URL = "https://datammo.com/api/v1";

export function resolveDatammoToken(supplier = null) {
  const fromConfig = String(supplier?.config?.apiToken || "").trim();
  if (fromConfig) return fromConfig;
  const fromEnv = String(process.env.DATAMMO_API_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  throw new Error("Thiếu DATAMMO_API_TOKEN (cấu hình trong .env.local hoặc supplier config)");
}

function normalizeBaseUrl(supplier) {
  return String(supplier?.config?.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
}

async function datammoRequest(supplier, path, { method = "GET", body, idempotencyKey } = {}) {
  const token = resolveDatammoToken(supplier);
  const base = normalizeBaseUrl(supplier);
  const headers = {
    "x-api-token": token,
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = String(idempotencyKey).slice(0, 120);

  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok && json?.success !== false, status: res.status, data: json };
}

export const datammoAdapter = {
  type: "datammo",
  label: "DataMMO REST API (v1)",

  async getProfile(supplier) {
    return datammoRequest(supplier, "/users/profile");
  },

  async getBalance(supplier) {
    const res = await datammoRequest(supplier, "/users/profile");
    if (!res.ok) return { ok: false, error: res.data?.message || `HTTP ${res.status}` };
    const p = res.data?.data || {};
    return {
      ok: true,
      username: p.username,
      email: p.email,
      balance: p.walletBalance ?? 0,
      currency: "VND",
    };
  },

  async listSellerProducts(supplier, { limit = 50, offset = 0 } = {}) {
    return datammoRequest(supplier, `/seller/products?limit=${limit}&offset=${offset}`);
  },

  async listProducts(supplier) {
    const res = await this.listSellerProducts(supplier);
    if (!res.ok) return { ok: false, error: res.data?.message || `HTTP ${res.status}`, products: [] };
    const raw = res.data?.data || [];
    return { ok: true, products: raw };
  },

  async listSellerServiceOrders(supplier, { status = "WAITING", limit = 50, offset = 0 } = {}) {
    return datammoRequest(
      supplier,
      `/seller/service-orders?status=${encodeURIComponent(status)}&limit=${limit}&offset=${offset}`
    );
  },

  async acceptServiceOrder(supplier, orderId, idempotencyKey) {
    return datammoRequest(supplier, `/seller/orders/${encodeURIComponent(orderId)}/accept`, {
      method: "POST",
      body: {},
      idempotencyKey: idempotencyKey || `accept_${orderId}`,
    });
  },

  async deliverServiceOrder(supplier, orderId, content, idempotencyKey) {
    return datammoRequest(supplier, `/seller/orders/${encodeURIComponent(orderId)}/deliver-service`, {
      method: "POST",
      body: { content: String(content || "") },
      idempotencyKey: idempotencyKey || `deliver_${orderId}`,
    });
  },

  async uploadInventory(supplier, productId, { variantId, lines }) {
    const content = Array.isArray(lines) ? lines.join("\n") : String(lines || "");
    return datammoRequest(supplier, `/products/${encodeURIComponent(productId)}/inventory`, {
      method: "POST",
      body: {
        ...(variantId ? { variantId } : {}),
        content,
      },
    });
  },

  async deleteInventory(supplier, productId, { variantId, lines }) {
    const content = Array.isArray(lines) ? lines.join("\n") : String(lines || "");
    return datammoRequest(supplier, `/products/${encodeURIComponent(productId)}/inventory/delete`, {
      method: "POST",
      body: {
        ...(variantId ? { variantId } : {}),
        content,
      },
    });
  },

  async getStockCount(supplier, rule) {
    if (!rule?.productId) return 0;
    const res = await datammoRequest(supplier, `/products/info/${encodeURIComponent(rule.productId)}`);
    if (!res.ok) return 0;
    const prod = res.data?.data || {};
    if (rule.variantId && Array.isArray(prod.variants)) {
      const v = prod.variants.find((item) => item.id === rule.variantId);
      return Math.max(0, Number(v?.stock ?? 0));
    }
    return Math.max(0, Number(prod.stock ?? 0));
  },

  async purchase(supplier, rule, { quantity, orderId }) {
    const productId = String(rule?.productId || "").trim();
    const variantId = String(rule?.variantId || "").trim();
    if (!productId || !variantId) {
      return { ok: false, status: "failed", items: [], error: "Thiếu productId hoặc variantId DataMMO" };
    }
    const res = await datammoRequest(supplier, "/orders", {
      method: "POST",
      idempotencyKey: orderId,
      body: {
        productId,
        variantId,
        quantity: Math.max(1, Number(quantity) || 1),
      },
    });
    if (!res.ok) {
      return { ok: false, status: "failed", items: [], error: res.data?.message || `DataMMO HTTP ${res.status}` };
    }
    const order = res.data?.data || {};
    const delivered = String(order.deliveredContent || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      ok: true,
      status: delivered.length > 0 ? "completed" : "pending",
      items: delivered,
      supplierOrderCode: order.id || order.orderCode || "",
      cost: Number(order.totalPrice || order.amount || 0),
      raw: res.data,
    };
  },
};
