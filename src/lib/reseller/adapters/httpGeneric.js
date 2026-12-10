function readPath(obj, dotPath) {
  if (!obj || !dotPath) return undefined;
  return String(dotPath)
    .split(".")
    .filter(Boolean)
    .reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
}

function renderTemplate(str, vars = {}) {
  return String(str || "").replace(/\{(\w+)\}/g, (_, k) =>
    vars[k] !== undefined ? encodeURIComponent(String(vars[k])) : ""
  );
}

function normalizeItems(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          return item.product || item.content || item.account || item.key || JSON.stringify(item);
        }
        return String(item || "");
      })
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

export const httpGenericAdapter = {
  type: "http_generic",
  label: "HTTP/JSON API Tùy Chỉnh",

  async getBalance(supplier) {
    const url = supplier?.config?.balanceUrl;
    if (!url) return { ok: true, balance: null, note: "Không cấu hình balanceUrl" };
    const headers = supplier?.config?.headers || {};
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const field = supplier?.config?.balanceField || "balance";
    return { ok: true, balance: readPath(data, field) ?? data, currency: supplier?.config?.currency || "VND" };
  },

  async listProducts(supplier) {
    const url = supplier?.config?.productsUrl;
    if (!url) return { ok: true, products: [] };
    const headers = supplier?.config?.headers || {};
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}`, products: [] };
    const listField = supplier?.config?.productsField || "products";
    const arr = Array.isArray(data) ? data : (readPath(data, listField) || []);
    return { ok: true, products: arr };
  },

  async getStockCount(supplier, rule) {
    const tmpl = rule?.stockUrl || supplier?.config?.stockUrl;
    if (!tmpl) return 0;
    const url = renderTemplate(tmpl, {
      product_id: rule?.productId || "",
      apiKey: supplier?.config?.apiKey || "",
    });
    const headers = supplier?.config?.headers || {};
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return 0;
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    if (typeof data === "number") return Math.max(0, data);
    if (typeof data === "string" && /^\d+$/.test(data.trim())) return Number(data.trim());
    const field = rule?.stockField || supplier?.config?.stockField || "sum";
    const val = readPath(data, field) ?? data?.stock ?? data?.available ?? data?.sum ?? 0;
    return Math.max(0, Number(val) || 0);
  },

  async purchase(supplier, rule, { quantity, orderId }) {
    const tmpl = rule?.buyUrl || supplier?.config?.buyUrl;
    if (!tmpl) {
      return { ok: false, status: "failed", items: [], error: "Thiếu buyUrl cho HTTP Generic adapter" };
    }
    const vars = {
      product_id: rule?.productId || "",
      quantity: Math.max(1, Number(quantity) || 1),
      order_id: orderId,
      apiKey: supplier?.config?.apiKey || "",
    };
    const url = renderTemplate(tmpl, vars);
    const method = String(rule?.method || supplier?.config?.method || "GET").toUpperCase();
    const headers = { ...(supplier?.config?.headers || {}) };
    let body;
    if (method !== "GET" && method !== "HEAD") {
      headers["Content-Type"] = headers["Content-Type"] || "application/json";
      body = JSON.stringify({
        product_id: rule?.productId,
        quantity: vars.quantity,
        order_id: orderId,
        ...(rule?.extra || {}),
      });
    }
    const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(20000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: "failed", items: [], error: data?.message || data?.error || `HTTP ${res.status}` };
    }
    const itemsField = rule?.itemsField || supplier?.config?.itemsField;
    const rawItems = itemsField ? readPath(data, itemsField) : (Array.isArray(data) ? data : (data?.data || data?.accounts || data?.items));
    const items = normalizeItems(rawItems);
    if (items.length === 0) {
      return { ok: false, status: "failed", items: [], error: data?.message || "Nguồn không trả về danh sách hàng" };
    }
    return {
      ok: true,
      status: "completed",
      items,
      supplierOrderCode: data?.order_code || data?.orderId || orderId,
      cost: Number(data?.total || data?.amount || 0),
      raw: data,
    };
  },
};
