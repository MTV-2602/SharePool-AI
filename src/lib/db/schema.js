// ⚠️ AGENT/DEV: Bump this by +1 EVERY TIME you change the schema below
// (add/remove/alter a table, column, or index in TABLES). It drives the
// pre-change safety backup in migrate.js: when the stored version is lower,
// one lightweight DB backup is taken before applying schema changes. Forgetting
// to bump only skips that backup — it does NOT break the additive auto-sync.
export const SCHEMA_VERSION = 7;

export const PRAGMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA mmap_size = 30000000;
PRAGMA cache_size = -64000;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
`;

// Declarative current schema. Used by syncSchemaFromTables() to
// auto-add missing tables/columns/indexes after versioned migrations.
// For destructive changes (drop/rename/type-change), write a migration file.
export const TABLES = {
  _meta: {
    columns: {
      key: "TEXT PRIMARY KEY",
      value: "TEXT NOT NULL",
    },
  },
  settings: {
    columns: {
      id: "INTEGER PRIMARY KEY CHECK (id = 1)",
      data: "TEXT NOT NULL",
    },
  },
  providerConnections: {
    columns: {
      id: "TEXT PRIMARY KEY",
      provider: "TEXT NOT NULL",
      authType: "TEXT NOT NULL",
      name: "TEXT",
      email: "TEXT",
      priority: "INTEGER",
      isActive: "INTEGER DEFAULT 1",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pc_provider ON providerConnections(provider)",
      "CREATE INDEX IF NOT EXISTS idx_pc_provider_active ON providerConnections(provider, isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pc_priority ON providerConnections(provider, priority)",
    ],
  },
  providerNodes: {
    columns: {
      id: "TEXT PRIMARY KEY",
      type: "TEXT",
      name: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_pn_type ON providerNodes(type)"],
  },
  proxyPools: {
    columns: {
      id: "TEXT PRIMARY KEY",
      isActive: "INTEGER DEFAULT 1",
      testStatus: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pp_active ON proxyPools(isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pp_status ON proxyPools(testStatus)",
    ],
  },
  apiKeys: {
    columns: {
      id: "TEXT PRIMARY KEY",
      key: "TEXT UNIQUE NOT NULL",
      name: "TEXT",
      machineId: "TEXT",
      isActive: "INTEGER DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      // Per-key access control. Additive columns, picked up by
      // syncSchemaFromTables() on boot; existing rows read as unrestricted (0).
      accessRestricted: "INTEGER DEFAULT 0",
      accessAllow: "TEXT",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_ak_key ON apiKeys(key)"],
  },
  combos: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT UNIQUE NOT NULL",
      kind: "TEXT",
      models: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_combo_name ON combos(name)"],
  },
  kv: {
    columns: {
      scope: "TEXT NOT NULL",
      key: "TEXT NOT NULL",
      value: "TEXT NOT NULL",
    },
    primaryKey: "PRIMARY KEY (scope, key)",
    indexes: ["CREATE INDEX IF NOT EXISTS idx_kv_scope ON kv(scope)"],
  },
  usageHistory: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      apiKey: "TEXT",
      endpoint: "TEXT",
      promptTokens: "INTEGER DEFAULT 0",
      completionTokens: "INTEGER DEFAULT 0",
      cost: "REAL DEFAULT 0",
      status: "TEXT",
      tokens: "TEXT",
      meta: "TEXT",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_uh_ts ON usageHistory(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_uh_provider ON usageHistory(provider)",
      "CREATE INDEX IF NOT EXISTS idx_uh_model ON usageHistory(model)",
      "CREATE INDEX IF NOT EXISTS idx_uh_conn ON usageHistory(connectionId)",
    ],
  },
  usageDaily: {
    columns: {
      dateKey: "TEXT PRIMARY KEY",
      data: "TEXT NOT NULL",
    },
  },
  requestDetails: {
    columns: {
      id: "TEXT PRIMARY KEY",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      status: "TEXT",
      data: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rd_ts ON requestDetails(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_rd_provider ON requestDetails(provider)",
      "CREATE INDEX IF NOT EXISTS idx_rd_model ON requestDetails(model)",
      "CREATE INDEX IF NOT EXISTS idx_rd_conn ON requestDetails(connectionId)",
    ],
  },
  client_keys: {
    columns: {
      id: "TEXT PRIMARY KEY",
      key: "TEXT UNIQUE NOT NULL",
      label: "TEXT",
      owner_note: "TEXT",
      quota_tokens: "INTEGER DEFAULT 0",
      used_tokens: "INTEGER DEFAULT 0",
      max_concurrent: "INTEGER DEFAULT 15",
      rate_limit_per_minute: "INTEGER DEFAULT 1024",
      model_multiplier: "TEXT",
      model_allowlist: "TEXT",
      active: "INTEGER DEFAULT 1",
      expires_at: "TEXT",
      created_at: "TEXT NOT NULL",
      updated_at: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_ck_key ON client_keys(key)",
      "CREATE INDEX IF NOT EXISTS idx_ck_active ON client_keys(active)",
    ],
  },
  client_key_usage_logs: {
    columns: {
      id: "TEXT PRIMARY KEY",
      key_id: "TEXT NOT NULL",
      model: "TEXT",
      tokens: "INTEGER DEFAULT 0",
      cost: "REAL DEFAULT 0",
      created_at: "TEXT NOT NULL",
      client_key_id: "TEXT",
      prompt_tokens: "INTEGER DEFAULT 0",
      completion_tokens: "INTEGER DEFAULT 0",
      billed_tokens: "INTEGER DEFAULT 0",
      provider: "TEXT",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_ckul_key_id ON client_key_usage_logs(key_id, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_ckul_client_key_id ON client_key_usage_logs(client_key_id, created_at DESC)",
    ],
  },
  reseller_suppliers: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT NOT NULL",
      type: "TEXT NOT NULL",
      config: "TEXT NOT NULL",
      active: "INTEGER DEFAULT 1",
      created_at: "TEXT NOT NULL",
      updated_at: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rs_type_active ON reseller_suppliers(type, active)",
    ],
  },
  reseller_products: {
    columns: {
      id: "TEXT PRIMARY KEY",
      sku_key: "TEXT UNIQUE NOT NULL",
      name: "TEXT NOT NULL",
      category: "TEXT",
      selling_price: "REAL DEFAULT 0",
      source_priority: "TEXT NOT NULL",
      datammo_product_id: "TEXT",
      datammo_variant_id: "TEXT",
      datammo_channel: "TEXT DEFAULT ''",
      response_format: "TEXT DEFAULT 'taphoammo'",
      routing_mode: "TEXT DEFAULT 'priority'",
      max_import_price: "REAL DEFAULT 0",
      active: "INTEGER DEFAULT 1",
      created_at: "TEXT NOT NULL",
      updated_at: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rp_sku ON reseller_products(sku_key)",
      "CREATE INDEX IF NOT EXISTS idx_rp_active ON reseller_products(active)",
    ],
  },
  reseller_stock_items: {
    columns: {
      id: "TEXT PRIMARY KEY",
      product_id: "TEXT NOT NULL",
      content: "TEXT NOT NULL",
      note: "TEXT",
      status: "TEXT DEFAULT 'available'",
      order_id: "TEXT",
      sold_at: "TEXT",
      created_at: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rsi_prod_status ON reseller_stock_items(product_id, status, created_at ASC)",
    ],
  },
  reseller_orders: {
    columns: {
      id: "TEXT PRIMARY KEY",
      external_order_id: "TEXT UNIQUE NOT NULL",
      channel: "TEXT NOT NULL",
      product_id: "TEXT",
      sku_key: "TEXT",
      quantity: "INTEGER NOT NULL",
      supplier_id: "TEXT",
      supplier_type: "TEXT",
      supplier_order_code: "TEXT",
      cost_amount: "REAL DEFAULT 0",
      delivered_items: "TEXT",
      status: "TEXT NOT NULL",
      error_message: "TEXT",
      meta: "TEXT",
      created_at: "TEXT NOT NULL",
      updated_at: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_ro_ext ON reseller_orders(external_order_id)",
      "CREATE INDEX IF NOT EXISTS idx_ro_created ON reseller_orders(created_at DESC)",
    ],
  },
};

export function buildCreateTableSql(name, def) {
  const cols = Object.entries(def.columns).map(([k, v]) => `${k} ${v}`);
  if (def.primaryKey) cols.push(def.primaryKey);
  return `CREATE TABLE IF NOT EXISTS ${name} (${cols.join(", ")})`;
}
