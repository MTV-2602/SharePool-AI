import crypto from "node:crypto";
import { getAdapter } from "@/lib/db/driver";
import { parseJson, stringifyJson } from "@/lib/db/helpers/jsonCol";

const SECRET_CONFIG_FIELDS = new Set(["apiKey", "apiToken", "apiSecret", "secret", "password", "token"]);

function nowIso() {
  return new Date().toISOString();
}

export function maskSecret(value) {
  if (typeof value !== "string" || !value) return "";
  if (value.length <= 8) return "****";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export function sanitizeSupplierConfig(config = {}) {
  const out = {};
  for (const [k, v] of Object.entries(config || {})) {
    if (SECRET_CONFIG_FIELDS.has(k) && typeof v === "string" && v) {
      out[k] = maskSecret(v);
      out[`has_${k}`] = true;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function hydrateSupplier(row, includeSecrets = false) {
  if (!row) return null;
  const config = parseJson(row.config, {});
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    config: includeSecrets ? config : sanitizeSupplierConfig(config),
    active: row.active === 1 || row.active === true,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeRoutingMode(value) {
  return String(value || "").toLowerCase() === "cheapest" ? "cheapest" : "priority";
}

function hydrateProduct(row) {
  if (!row) return null;
  return {
    id: row.id,
    sku_key: row.sku_key,
    name: row.name,
    category: row.category || "",
    selling_price: Number(row.selling_price || 0),
    source_priority: parseJson(row.source_priority, []),
    datammo_product_id: row.datammo_product_id || "",
    datammo_variant_id: row.datammo_variant_id || "",
    datammo_channel: row.datammo_channel || "",
    response_format: row.response_format || "taphoammo",
    routing_mode: normalizeRoutingMode(row.routing_mode),
    max_import_price: Math.max(0, Number(row.max_import_price || 0)),
    active: row.active === 1 || row.active === true,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function hydrateOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    external_order_id: row.external_order_id,
    channel: row.channel,
    product_id: row.product_id,
    sku_key: row.sku_key,
    quantity: Number(row.quantity || 0),
    supplier_id: row.supplier_id,
    supplier_type: row.supplier_type,
    supplier_order_code: row.supplier_order_code,
    cost_amount: Number(row.cost_amount || 0),
    delivered_items: parseJson(row.delivered_items, []),
    status: row.status,
    error_message: row.error_message,
    meta: parseJson(row.meta, {}),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ── Suppliers ─────────────────────────────────────────────────────────────

export async function listSuppliers({ includeSecrets = false, activeOnly = false } = {}) {
  const db = await getAdapter();
  const sql = activeOnly
    ? "SELECT * FROM reseller_suppliers WHERE active = 1 ORDER BY created_at ASC"
    : "SELECT * FROM reseller_suppliers ORDER BY created_at ASC";
  const rows = db.all(sql) || [];
  return rows.map((r) => hydrateSupplier(r, includeSecrets));
}

export async function getSupplierById(id, { includeSecrets = false } = {}) {
  const db = await getAdapter();
  const row = db.get("SELECT * FROM reseller_suppliers WHERE id = ?", [id]);
  return hydrateSupplier(row, includeSecrets);
}

export async function createSupplier({ name, type, config = {}, active = true }) {
  const db = await getAdapter();
  const id = `sup_${crypto.randomUUID().slice(0, 12)}`;
  const ts = nowIso();
  db.run(
    `INSERT INTO reseller_suppliers (id, name, type, config, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, String(name || type).trim(), String(type).trim(), stringifyJson(config), active ? 1 : 0, ts, ts]
  );
  return getSupplierById(id);
}

export async function updateSupplier(id, updates = {}) {
  const db = await getAdapter();
  const existing = db.get("SELECT * FROM reseller_suppliers WHERE id = ?", [id]);
  if (!existing) return null;
  const oldConfig = parseJson(existing.config, {});
  let nextConfig = oldConfig;
  if (updates.config && typeof updates.config === "object") {
    nextConfig = { ...oldConfig };
    for (const [k, v] of Object.entries(updates.config)) {
      // Skip masked placeholders unless the user typed a fresh non-empty secret
      if (SECRET_CONFIG_FIELDS.has(k) && typeof v === "string" && (v === "" || v.includes("...") || v === "****")) {
        continue;
      }
      nextConfig[k] = v;
    }
  }
  const ts = nowIso();
  db.run(
    `UPDATE reseller_suppliers SET name = ?, type = ?, config = ?, active = ?, updated_at = ? WHERE id = ?`,
    [
      updates.name !== undefined ? String(updates.name).trim() : existing.name,
      updates.type !== undefined ? String(updates.type).trim() : existing.type,
      stringifyJson(nextConfig),
      updates.active !== undefined ? (updates.active ? 1 : 0) : existing.active,
      ts,
      id,
    ]
  );
  return getSupplierById(id);
}

export async function deleteSupplier(id) {
  const db = await getAdapter();
  const res = db.run("DELETE FROM reseller_suppliers WHERE id = ?", [id]);
  return (res?.changes || 0) > 0;
}

// ── Products ──────────────────────────────────────────────────────────────

export async function listProducts({ activeOnly = false } = {}) {
  const db = await getAdapter();
  const sql = activeOnly
    ? "SELECT * FROM reseller_products WHERE active = 1 ORDER BY created_at DESC"
    : "SELECT * FROM reseller_products ORDER BY created_at DESC";
  const rows = db.all(sql) || [];
  const counts = db.all(
    "SELECT product_id, COUNT(*) as available_count FROM reseller_stock_items WHERE status = 'available' GROUP BY product_id"
  ) || [];
  const countMap = new Map(counts.map((c) => [c.product_id, Number(c.available_count || 0)]));
  return rows.map((r) => ({
    ...hydrateProduct(r),
    manual_stock: countMap.get(r.id) || 0,
  }));
}

export async function getProductById(id) {
  const db = await getAdapter();
  const row = db.get("SELECT * FROM reseller_products WHERE id = ?", [id]);
  if (!row) return null;
  const countRow = db.get(
    "SELECT COUNT(*) as c FROM reseller_stock_items WHERE product_id = ? AND status = 'available'",
    [id]
  );
  return { ...hydrateProduct(row), manual_stock: Number(countRow?.c || 0) };
}

export async function getProductBySkuKey(skuKey) {
  const db = await getAdapter();
  const row = db.get("SELECT * FROM reseller_products WHERE sku_key = ?", [String(skuKey || "").trim()]);
  if (!row) return null;
  const countRow = db.get(
    "SELECT COUNT(*) as c FROM reseller_stock_items WHERE product_id = ? AND status = 'available'",
    [row.id]
  );
  return { ...hydrateProduct(row), manual_stock: Number(countRow?.c || 0) };
}

export async function createProduct({
  sku_key,
  name,
  category = "",
  selling_price = 0,
  source_priority = [{ type: "manual" }],
  datammo_product_id = "",
  datammo_variant_id = "",
  datammo_channel = "",
  response_format = "taphoammo",
  routing_mode = "priority",
  max_import_price = 0,
  active = true,
}) {
  const db = await getAdapter();
  const id = `prd_${crypto.randomUUID().slice(0, 12)}`;
  const ts = nowIso();
  const cleanSku = String(sku_key || `key_${crypto.randomBytes(6).toString("hex")}`).trim();
  db.run(
    `INSERT INTO reseller_products (id, sku_key, name, category, selling_price, source_priority, datammo_product_id, datammo_variant_id, datammo_channel, response_format, routing_mode, max_import_price, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      cleanSku,
      String(name || cleanSku).trim(),
      String(category || "").trim(),
      Number(selling_price || 0),
      stringifyJson(Array.isArray(source_priority) ? source_priority : []),
      String(datammo_product_id || "").trim(),
      String(datammo_variant_id || "").trim(),
      String(datammo_channel || "").trim(),
      response_format || "taphoammo",
      normalizeRoutingMode(routing_mode),
      Math.max(0, Number(max_import_price || 0)),
      active ? 1 : 0,
      ts,
      ts,
    ]
  );
  return getProductById(id);
}

export async function updateProduct(id, updates = {}) {
  const db = await getAdapter();
  const existing = db.get("SELECT * FROM reseller_products WHERE id = ?", [id]);
  if (!existing) return null;
  const ts = nowIso();
  db.run(
    `UPDATE reseller_products
     SET sku_key = ?, name = ?, category = ?, selling_price = ?, source_priority = ?, datammo_product_id = ?, datammo_variant_id = ?, datammo_channel = ?, response_format = ?, routing_mode = ?, max_import_price = ?, active = ?, updated_at = ?
     WHERE id = ?`,
    [
      updates.sku_key !== undefined ? String(updates.sku_key).trim() : existing.sku_key,
      updates.name !== undefined ? String(updates.name).trim() : existing.name,
      updates.category !== undefined ? String(updates.category).trim() : existing.category,
      updates.selling_price !== undefined ? Number(updates.selling_price || 0) : existing.selling_price,
      updates.source_priority !== undefined ? stringifyJson(updates.source_priority) : existing.source_priority,
      updates.datammo_product_id !== undefined ? String(updates.datammo_product_id).trim() : existing.datammo_product_id,
      updates.datammo_variant_id !== undefined ? String(updates.datammo_variant_id).trim() : existing.datammo_variant_id,
      updates.datammo_channel !== undefined ? String(updates.datammo_channel || "").trim() : (existing.datammo_channel || ""),
      updates.response_format !== undefined ? updates.response_format : existing.response_format,
      updates.routing_mode !== undefined ? normalizeRoutingMode(updates.routing_mode) : normalizeRoutingMode(existing.routing_mode),
      updates.max_import_price !== undefined ? Math.max(0, Number(updates.max_import_price || 0)) : Math.max(0, Number(existing.max_import_price || 0)),
      updates.active !== undefined ? (updates.active ? 1 : 0) : existing.active,
      ts,
      id,
    ]
  );
  return getProductById(id);
}

export async function deleteProduct(id) {
  const db = await getAdapter();
  db.transaction(() => {
    db.run("DELETE FROM reseller_stock_items WHERE product_id = ?", [id]);
    db.run("DELETE FROM reseller_products WHERE id = ?", [id]);
  });
  return true;
}

// ── Manual Stock Items ────────────────────────────────────────────────────

export async function listStockItems({ productId, status = "available", limit = 200 } = {}) {
  const db = await getAdapter();
  const params = [];
  const where = [];
  if (productId) {
    where.push("product_id = ?");
    params.push(productId);
  }
  if (status && status !== "all") {
    where.push("status = ?");
    params.push(status);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  params.push(Math.min(Math.max(Number(limit) || 100, 1), 1000));
  return db.all(
    `SELECT * FROM reseller_stock_items ${whereSql} ORDER BY CASE WHEN status = 'available' THEN 0 ELSE 1 END, rowid DESC LIMIT ?`,
    params
  ) || [];
}

export async function countStockSummary(productId) {
  const db = await getAdapter();
  const rows = db.all(
    "SELECT status, COUNT(*) as c FROM reseller_stock_items WHERE product_id = ? GROUP BY status",
    [productId]
  ) || [];
  let available = 0;
  let sold = 0;
  for (const r of rows) {
    if (r.status === "available") available = Number(r.c || 0);
    else if (r.status === "sold") sold += Number(r.c || 0);
  }
  return { available, sold, total: available + sold };
}

export async function countManualStock(productId) {
  const db = await getAdapter();
  const row = db.get(
    "SELECT COUNT(*) as c FROM reseller_stock_items WHERE product_id = ? AND status = 'available'",
    [productId]
  );
  return Number(row?.c || 0);
}

export async function addManualStockItems(productId, items = [], note = "") {
  const db = await getAdapter();
  const cleanLines = items
    .map((line) => String(line ?? "").trim())
    .filter(Boolean);
  if (cleanLines.length === 0) return { added: 0 };

  const ts = nowIso();
  db.transaction(() => {
    for (const content of cleanLines) {
      db.run(
        `INSERT INTO reseller_stock_items (id, product_id, content, note, status, created_at)
         VALUES (?, ?, ?, ?, 'available', ?)`,
        [`stk_${crypto.randomUUID().slice(0, 12)}`, productId, content, note || null, ts]
      );
    }
  });
  return { added: cleanLines.length };
}

export async function updateManualStockItem(id, { content, note, status }) {
  const db = await getAdapter();
  const existing = db.get("SELECT * FROM reseller_stock_items WHERE id = ?", [id]);
  if (!existing) return null;
  db.run(
    "UPDATE reseller_stock_items SET content = ?, note = ?, status = ? WHERE id = ?",
    [
      content !== undefined ? String(content).trim() : existing.content,
      note !== undefined ? note : existing.note,
      status !== undefined ? status : existing.status,
      id,
    ]
  );
  return db.get("SELECT * FROM reseller_stock_items WHERE id = ?", [id]);
}

export async function deleteManualStockItem(id) {
  const db = await getAdapter();
  const res = db.run("DELETE FROM reseller_stock_items WHERE id = ?", [id]);
  return (res?.changes || 0) > 0;
}

export async function bulkDeleteManualStock(productId, { mode = "available", count = 0 } = {}) {
  const db = await getAdapter();
  const pid = String(productId || "").trim();
  if (!pid) return { deleted: 0 };
  const n = Math.max(0, parseInt(count, 10) || 0);

  let changes = 0;
  if (mode === "available") {
    changes = db.run("DELETE FROM reseller_stock_items WHERE product_id = ? AND status = 'available'", [pid])?.changes || 0;
  } else if (mode === "sold") {
    changes = db.run("DELETE FROM reseller_stock_items WHERE product_id = ? AND status = 'sold'", [pid])?.changes || 0;
  } else if (mode === "all") {
    changes = db.run("DELETE FROM reseller_stock_items WHERE product_id = ?", [pid])?.changes || 0;
  } else if (mode === "trim_last" && n > 0) {
    changes = db.run(
      `DELETE FROM reseller_stock_items WHERE rowid IN (
         SELECT rowid FROM reseller_stock_items
         WHERE product_id = ? AND status = 'available'
         ORDER BY created_at DESC, rowid DESC LIMIT ?
       )`,
      [pid, n]
    )?.changes || 0;
  } else if (mode === "keep_first") {
    changes = db.run(
      `DELETE FROM reseller_stock_items
       WHERE product_id = ? AND status = 'available' AND rowid NOT IN (
         SELECT rowid FROM reseller_stock_items
         WHERE product_id = ? AND status = 'available'
         ORDER BY created_at ASC, rowid ASC LIMIT ?
       )`,
      [pid, pid, n]
    )?.changes || 0;
  }
  return { deleted: changes };
}

/**
 * Atomically claim `quantity` available stock items for an order.
 * Returns null if fewer than `quantity` items are available.
 */
export async function claimManualStockItems(productId, quantity, orderId) {
  const db = await getAdapter();
  const qty = Math.max(1, Number(quantity) || 1);
  let claimed = null;
  db.transaction(() => {
    const rows = db.all(
      `SELECT id, content FROM reseller_stock_items
       WHERE product_id = ? AND status = 'available'
       ORDER BY created_at ASC LIMIT ?`,
      [productId, qty]
    ) || [];
    if (rows.length < qty) {
      claimed = null;
      return;
    }
    const ts = nowIso();
    for (const row of rows) {
      db.run(
        `UPDATE reseller_stock_items SET status = 'sold', order_id = ?, sold_at = ? WHERE id = ?`,
        [orderId, ts, row.id]
      );
    }
    claimed = rows.map((r) => r.content);
  });
  return claimed;
}

// ── Orders (Idempotent Ledger) ────────────────────────────────────────────

export async function getOrderByExternalId(externalOrderId) {
  const db = await getAdapter();
  const row = db.get(
    "SELECT * FROM reseller_orders WHERE external_order_id = ?",
    [String(externalOrderId || "").trim()]
  );
  return hydrateOrder(row);
}

export async function listOrders({ limit = 50, status } = {}) {
  const db = await getAdapter();
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 500);
  const rows = status && status !== "all"
    ? db.all("SELECT * FROM reseller_orders WHERE status = ? ORDER BY created_at DESC LIMIT ?", [status, safeLimit])
    : db.all("SELECT * FROM reseller_orders ORDER BY created_at DESC LIMIT ?", [safeLimit]);
  return (rows || []).map(hydrateOrder);
}

export async function upsertOrder(order) {
  const db = await getAdapter();
  const ts = nowIso();
  const existing = db.get(
    "SELECT id FROM reseller_orders WHERE external_order_id = ?",
    [order.external_order_id]
  );
  const id = existing?.id || `ord_${crypto.randomUUID().slice(0, 12)}`;
  db.run(
    `INSERT INTO reseller_orders (
      id, external_order_id, channel, product_id, sku_key, quantity,
      supplier_id, supplier_type, supplier_order_code, cost_amount,
      delivered_items, status, error_message, meta, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(external_order_id) DO UPDATE SET
      supplier_id = excluded.supplier_id,
      supplier_type = excluded.supplier_type,
      supplier_order_code = excluded.supplier_order_code,
      cost_amount = excluded.cost_amount,
      delivered_items = excluded.delivered_items,
      status = excluded.status,
      error_message = excluded.error_message,
      meta = excluded.meta,
      updated_at = excluded.updated_at`,
    [
      id,
      String(order.external_order_id),
      String(order.channel || "api_bridge"),
      order.product_id || null,
      order.sku_key || null,
      Number(order.quantity || 1),
      order.supplier_id || null,
      order.supplier_type || null,
      order.supplier_order_code || null,
      Number(order.cost_amount || 0),
      stringifyJson(order.delivered_items || []),
      String(order.status || "failed"),
      order.error_message || null,
      stringifyJson(order.meta || {}),
      ts,
      ts,
    ]
  );
  return getOrderByExternalId(order.external_order_id);
}
