import crypto from "node:crypto";
import {
  addManualStockItems,
  countManualStock,
  getOrderByExternalId,
  getProductById,
  getProductBySkuKey,
  getSupplierById,
  listStockItems,
  listSuppliers,
  upsertOrder,
} from "@/lib/reseller/db";
import { getSupplierAdapter } from "@/lib/reseller/adapters";
import { sendTelegramAlert } from "@/lib/telegramAlert";

const LOW_BALANCE_ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const lowBalanceAlertAt = new Map();
const overMaxPriceAlertAt = new Map();
const supplierLockQueues = new Map();

/**
 * Serialize concurrent purchases touching the same supplier wallet or order id
 * (deadlock-free via sorted key acquisition).
 */
async function withResourceLocks(keys = [], fn) {
  const uniqueSorted = Array.from(new Set(keys.filter(Boolean).map(String))).sort();
  if (uniqueSorted.length === 0) return fn();

  const releases = [];
  for (const key of uniqueSorted) {
    const prev = supplierLockQueues.get(key) || Promise.resolve();
    let releaseCurrent;
    const next = new Promise((resolve) => {
      releaseCurrent = resolve;
    });
    const tail = prev.then(() => next);
    supplierLockQueues.set(key, tail);
    await prev;
    releases.push(() => {
      releaseCurrent();
      if (supplierLockQueues.get(key) === tail) {
        supplierLockQueues.delete(key);
      }
    });
  }

  try {
    return await fn();
  } finally {
    for (let i = releases.length - 1; i >= 0; i -= 1) {
      releases[i]();
    }
  }
}

function getShopGroupKey(ruleOrEntry) {
  const rType = String(ruleOrEntry?.type || "").toLowerCase();
  if (rType === "manual" || ruleOrEntry?.supplierId === "manual") return "manual";
  return String(ruleOrEntry?.supplierId || rType || "unknown");
}

function buildShopRankMap(rules = []) {
  const rankMap = new Map();
  let nextRank = 0;
  for (const r of rules) {
    const key = getShopGroupKey(r);
    if (key === "manual") {
      rankMap.set("manual", -1);
    } else if (!rankMap.has(key)) {
      rankMap.set(key, nextRank++);
    }
  }
  return rankMap;
}

function compareByRoutingMode(a, b, { routingMode = "priority", shopRankMap, indexA = 0, indexB = 0 }) {
  const keyA = getShopGroupKey(a);
  const keyB = getShopGroupKey(b);
  const manualA = keyA === "manual" ? 0 : 1;
  const manualB = keyB === "manual" ? 0 : 1;
  if (manualA !== manualB) return manualA - manualB;

  const priceA = Number(a.unitPrice || 0);
  const priceB = Number(b.unitPrice || 0);
  const pricedA = priceA > 0 ? 0 : 1;
  const pricedB = priceB > 0 ? 0 : 1;

  if (routingMode === "cheapest") {
    if (pricedA !== pricedB) return pricedA - pricedB;
    if (priceA !== priceB) return priceA - priceB;
  }

  const rankA = shopRankMap?.get(keyA) ?? 9999;
  const rankB = shopRankMap?.get(keyB) ?? 9999;
  if (rankA !== rankB) return rankA - rankB;

  // Within the SAME shop, always prefer cheapest known price first!
  if (pricedA !== pricedB) return pricedA - pricedB;
  if (priceA !== priceB) return priceA - priceB;
  return indexA - indexB;
}

function isAmbiguousTimeoutError(errMsg) {
  return /timeout|timed out|etimedout|econnreset|fetch failed|abort|502|504/i.test(String(errMsg || ""));
}

function buildCostChunk({ supplier, rule, productId, productName, quantity, reportedCost, fallbackUnitPrice }) {
  const qty = Math.max(1, Number(quantity) || 1);
  const totalCost = Number(reportedCost || 0) > 0
    ? Number(reportedCost)
    : Math.max(0, Number(fallbackUnitPrice || 0)) * qty;
  const unitPrice = qty > 0 ? Math.round(totalCost / qty) : Math.max(0, Number(fallbackUnitPrice || 0));
  return {
    supplierName: supplier?.name || supplier?.type || "unknown",
    supplierType: supplier?.type || "unknown",
    productId: productId || rule?.productId || "",
    productName: productName || rule?.productName || "",
    quantity: qty,
    unitPrice,
    totalCost,
  };
}

async function settlePendingPurchase(supplier, adapter, purchaseRes, { delaysMs = [1800, 2200] } = {}) {
  if (!purchaseRes?.ok || purchaseRes.status !== "pending" || !purchaseRes.supplierOrderCode || !adapter?.lookupOrder) {
    return purchaseRes;
  }
  for (const ms of delaysMs) {
    await new Promise((r) => setTimeout(r, ms));
    try {
      const lookup = await adapter.lookupOrder(supplier, purchaseRes.supplierOrderCode);
      if (lookup?.ok) {
        const items = Array.isArray(lookup.items) ? lookup.items : [];
        const st = String(lookup.status || "").toLowerCase();
        if (items.length > 0 || st === "completed") {
          return { ...purchaseRes, status: "completed", items };
        }
        if (/fail|cancel|refund|error/i.test(st)) {
          return {
            ok: false,
            status: "failed",
            items: [],
            supplierOrderCode: purchaseRes.supplierOrderCode,
            error: `Đơn nguồn bị hủy/lỗi (${lookup.status})`,
          };
        }
      }
    } catch {}
  }
  return purchaseRes;
}

function isRuleDisabled(rule) {
  return rule?.disabled === true || rule?.enabled === false;
}

function getRuleMaxPrice(rule, product) {
  const ruleType = String(rule?.type || "").toLowerCase();
  if (ruleType === "manual" || rule?.supplierId === "manual") return 0;
  const ruleMax = Number(rule?.maxPrice || 0);
  if (ruleMax > 0) return ruleMax;
  const prodMax = Number(product?.max_import_price || 0);
  return prodMax > 0 ? prodMax : 0;
}

function maybeAlertOverMaxPrice({ product, overPriceEntries, totalStock }) {
  if (!product?.id || !Array.isArray(overPriceEntries) || overPriceEntries.length === 0) return;
  const key = `${product.id}:over_max_price`;
  const last = overMaxPriceAlertAt.get(key) || 0;
  if (Date.now() - last < LOW_BALANCE_ALERT_COOLDOWN_MS) return;
  overMaxPriceAlertAt.set(key, Date.now());
  const detailLines = overPriceEntries.map((b) =>
    `   • <b>${escapeHtml(b.supplierName)}</b>: giá <code>${Number(b.unitPrice || 0).toLocaleString("vi-VN")}</code> &gt; trần <code>${Number(b.maxPrice || 0).toLocaleString("vi-VN")} ${escapeHtml(b.currency || "VND")}</code> (shop còn ${b.rawStock})`
  );
  const msg = [
    `🚨 <b>[CẢNH BÁO TẤT CẢ SHOP VƯỢT GIÁ TRẦN]</b>`,
    `• Sản phẩm: <b>${escapeHtml(product.name)}</b> (<code>${escapeHtml(product.sku_key)}</code>)`,
    ...detailLines,
    `→ <i>Đã tự đưa tồn các shop vượt giá về <b>0</b>. Tổng tồn gửi DataMMO hiện tại: <b>${totalStock}</b>.</i>`,
  ].join("\n");
  sendTelegramAlert(msg).catch(() => {});
}

function maybeAlertLowBalance({ supplier, rule, rawStock, unitPrice, currency, balance, effectiveStock }) {
  if (rawStock <= 0 || effectiveStock > 0) return;
  const key = `${supplier.id}:${rule.productId || ""}`;
  const last = lowBalanceAlertAt.get(key) || 0;
  if (Date.now() - last < LOW_BALANCE_ALERT_COOLDOWN_MS) return;
  lowBalanceAlertAt.set(key, Date.now());
  const msg = [
    `⚠️ <b>[CẢNH BÁO VÍ NGUỒN KHÔNG ĐỦ TIỀN]</b>`,
    `• Nguồn: <b>${escapeHtml(supplier.name)}</b> (<code>${escapeHtml(supplier.type)}</code>)`,
    `• SP nguồn: <code>${escapeHtml(rule.productName || rule.productId || "-")}</code>`,
    `• Shop còn tồn: <b>${rawStock}</b> (Giá: <code>${Number(unitPrice || 0).toLocaleString("vi-VN")} ${escapeHtml(currency || "")}</code>)`,
    `• Số dư ví hiện tại: <code>${Number(balance || 0).toLocaleString("vi-VN")} ${escapeHtml(currency || "")}</code>`,
    `→ <i>Hệ thống đã tự ẩn tồn nguồn này về <b>0</b> trên DataMMO để tránh lỗi đơn insufficient_balance.</i>`,
  ].join("\n");
  sendTelegramAlert(msg).catch(() => {});
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function summarizeItems(items = []) {
  if (!Array.isArray(items) || items.length === 0) return "(trống)";
  const shown = items.slice(0, 3).map((line) => {
    const s = String(line || "");
    return s.length > 60 ? `${s.slice(0, 57)}...` : s;
  });
  const suffix = items.length > 3 ? `\n   <i>...và ${items.length - 3} dòng khác</i>` : "";
  return shown.map((s) => `   • <code>${escapeHtml(s)}</code>`).join("\n") + suffix;
}

async function notifyOrderTelegram(order, productName) {
  const icon = order.status === "completed" ? "✅" : order.status === "pending" ? "⏳" : "❌";
  const channelLabel = {
    datammo_repo: "DataMMO Repository",
    datammo_service: "DataMMO Service",
    telegram: "Telegram Bot",
    api_bridge: "API Bridge",
  }[order.channel] || order.channel;

  const dmChannel = order.meta?.datammoChannel ? ` (Nick: ${escapeHtml(order.meta.datammoChannel)})` : "";
  const lines = [
    `${icon} <b>[RESELLER ORDER - ${escapeHtml(order.status.toUpperCase())}]</b>`,
    `• Kênh bán: <code>${escapeHtml(channelLabel)}</code>${dmChannel}`,
    `• Mã đơn: <code>${escapeHtml(order.external_order_id)}</code>`,
    `• Sản phẩm: <b>${escapeHtml(productName || order.sku_key)}</b> (<code>${escapeHtml(order.sku_key)}</code>)`,
    `• Số lượng: <code>${order.quantity}</code>`,
    `• Nguồn xuất: <code>${escapeHtml(order.supplier_type || "none")}</code>${order.supplier_order_code ? ` (Mã nguồn: <code>${escapeHtml(order.supplier_order_code)}</code>)` : ""}`,
  ];

  const breakdown = Array.isArray(order.meta?.costBreakdown) ? order.meta.costBreakdown : [];
  if (order.cost_amount > 0 || breakdown.length > 0) {
    const costDetails = breakdown
      .map((c) => `${escapeHtml(c.supplierName)}: ${Number(c.unitPrice || 0).toLocaleString("vi-VN")}đ/cái × ${c.quantity}`)
      .join(" + ");
    lines.push(
      `• Giá thu vào: <code>${Number(order.cost_amount || 0).toLocaleString("vi-VN")}đ</code>${costDetails ? ` (<i>${costDetails}</i>)` : ""}`
    );
  }
  if (order.status === "completed") {
    lines.push(`• Hàng đã giao:\n${summarizeItems(order.delivered_items)}`);
  } else {
    if (Array.isArray(order.delivered_items) && order.delivered_items.length > 0) {
      lines.push(`• Đã mua được ${order.delivered_items.length}/${order.quantity} (đã giữ lại để Làm lại phần thiếu):\n${summarizeItems(order.delivered_items)}`);
    }
    if (order.error_message) {
      lines.push(`• Chi tiết lỗi: <code>${escapeHtml(order.error_message)}</code>`);
    }
  }

  await sendTelegramAlert(lines.join("\n"));
}

async function resolveRuleTarget(rule, suppliersMap) {
  const ruleType = String(rule?.type || "").toLowerCase();
  if (ruleType === "manual" || rule?.supplierId === "manual") {
    return {
      supplier: { id: "manual", name: "Kho thủ công", type: "manual", active: true, config: {} },
      adapter: getSupplierAdapter("manual"),
    };
  }
  if (!rule?.supplierId) return null;
  const supplier = suppliersMap.get(rule.supplierId) || (await getSupplierById(rule.supplierId, { includeSecrets: true }));
  if (!supplier || !supplier.active) return null;
  const adapter = getSupplierAdapter(supplier.type);
  if (!adapter) return null;
  return { supplier, adapter };
}

export async function checkProductStock(skuKeyOrProduct, { forceRefresh = false } = {}) {
  const product = typeof skuKeyOrProduct === "string"
    ? await getProductBySkuKey(skuKeyOrProduct)
    : skuKeyOrProduct;
  if (!product || !product.active) {
    return { ok: false, error: "Sản phẩm không tồn tại hoặc đang tắt", stock: 0, breakdown: [] };
  }

  const rules = Array.isArray(product.source_priority) && product.source_priority.length > 0
    ? product.source_priority
    : [{ type: "manual" }];

  const allSuppliers = await listSuppliers({ includeSecrets: true, activeOnly: true });
  const suppliersMap = new Map(allSuppliers.map((s) => [s.id, s]));

  let totalStock = 0;
  const seenManual = new Set();
  const orderedEntries = [];
  const activeTasks = [];

  for (const rule of rules) {
    const target = await resolveRuleTarget(rule, suppliersMap);
    if (!target) continue;
    const { supplier, adapter } = target;
    if (supplier.type === "manual") {
      if (seenManual.has(product.id)) continue;
      seenManual.add(product.id);
    }
    if (isRuleDisabled(rule)) {
      orderedEntries.push({
        disabledEntry: {
          supplierId: supplier.id,
          supplierName: supplier.name,
          type: supplier.type,
          productId: rule.productId || "",
          stock: 0,
          rawStock: 0,
          unitPrice: 0,
          maxPrice: getRuleMaxPrice(rule, product),
          disabled: true,
          error: "Đang tạm tắt",
          rule,
        },
      });
      continue;
    }
    const taskIdx = activeTasks.length;
    activeTasks.push({ rule, supplier, adapter });
    orderedEntries.push({ taskIdx });
  }

  const uniqueExternalSuppliers = new Map();
  for (const { supplier, adapter } of activeTasks) {
    if (supplier.type !== "manual" && adapter?.getBalance && !uniqueExternalSuppliers.has(supplier.id)) {
      uniqueExternalSuppliers.set(supplier.id, { supplier, adapter });
    }
  }
  const balanceEntries = await Promise.all(
    Array.from(uniqueExternalSuppliers.entries()).map(async ([id, { supplier, adapter }]) => {
      try {
        const bal = await adapter.getBalance(supplier, { forceRefresh });
        return [id, bal];
      } catch (err) {
        return [id, { ok: false, error: err.message }];
      }
    })
  );
  const balanceBySupplierId = new Map(balanceEntries);

  const activeResults = await Promise.all(
    activeTasks.map(async ({ rule, supplier, adapter }) => {
      const maxPrice = getRuleMaxPrice(rule, product);
      try {
        const offer = adapter.getProductOffer
          ? await adapter.getProductOffer(supplier, rule, product, { forceRefresh })
          : { ok: true, stock: await adapter.getStockCount(supplier, rule, product, { forceRefresh }), price: 0, currency: "" };
        const rawStock = Math.max(0, Number(offer?.stock) || 0);
        const unitPrice = Number(offer?.price || 0);
        const priceCurrency = String(offer?.currency || "").toUpperCase();
        const overMaxPrice = maxPrice > 0 && unitPrice > maxPrice;
        const warning = overMaxPrice
          ? `Giá ${unitPrice.toLocaleString("vi-VN")} > trần ${maxPrice.toLocaleString("vi-VN")} ${priceCurrency || "VND"}`.trim()
          : (offer?.error || null);

        return {
          supplierId: supplier.id,
          supplierName: supplier.name,
          type: supplier.type,
          productId: rule.productId || "",
          stock: overMaxPrice ? 0 : rawStock,
          rawStock,
          unitPrice,
          priceCurrency,
          maxPrice,
          overMaxPrice,
          disabled: false,
          balance: null,
          maxAffordable: null,
          cappedByBalance: false,
          currency: priceCurrency || "",
          ...(warning ? { error: warning } : {}),
          rule,
        };
      } catch (err) {
        return {
          supplierId: supplier.id,
          supplierName: supplier.name,
          type: supplier.type,
          productId: rule.productId || "",
          stock: 0,
          rawStock: 0,
          unitPrice: 0,
          maxPrice,
          error: err.message,
          rule,
        };
      }
    })
  );

  const breakdown = orderedEntries.map((slot) =>
    slot.disabledEntry ? slot.disabledEntry : activeResults[slot.taskIdx]
  );

  // Allocate shared supplier wallet progressively so multiple products from the same shop never double-count 1 balance
  const remainingBalanceBySup = new Map();
  for (const [id, balRes] of balanceBySupplierId.entries()) {
    if (balRes?.ok && balRes.balance !== null && balRes.balance !== undefined) {
      remainingBalanceBySup.set(id, Math.max(0, Number(balRes.balance)));
    }
  }

  const shopRankMap = buildShopRankMap(rules);
  const allocationIndices = breakdown.map((_, i) => i);
  allocationIndices.sort((ia, ib) =>
    compareByRoutingMode(breakdown[ia], breakdown[ib], {
      routingMode: product.routing_mode,
      shopRankMap,
      indexA: ia,
      indexB: ib,
    })
  );

  for (const idx of allocationIndices) {
    const entry = breakdown[idx];
    if (entry.disabled || entry.overMaxPrice || entry.type === "manual" || entry.type === "http_generic") {
      continue;
    }
    const balRes = balanceBySupplierId.get(entry.supplierId);
    if (balRes && balRes.ok === false) {
      entry.stock = 0;
      entry.maxAffordable = 0;
      entry.cappedByBalance = entry.rawStock > 0;
      entry.error = `Không kiểm tra được ví: ${balRes.error}`;
      continue;
    }
    if (balRes?.ok && remainingBalanceBySup.has(entry.supplierId)) {
      const remBal = remainingBalanceBySup.get(entry.supplierId);
      const fullBal = Math.max(0, Number(balRes.balance));
      const balCurrency = String(balRes.currency || "VND").toUpperCase();
      entry.balance = remBal;
      entry.currency = balCurrency;
      if (entry.unitPrice > 0 && (!entry.priceCurrency || entry.priceCurrency === balCurrency)) {
        const maxAff = Math.max(0, Math.floor(remBal / entry.unitPrice));
        entry.maxAffordable = maxAff;
        entry.stock = Math.min(entry.rawStock, maxAff);
        entry.cappedByBalance = entry.stock < entry.rawStock;
        entry.sharedWalletDepleted = remBal < fullBal;
        remainingBalanceBySup.set(entry.supplierId, Math.max(0, remBal - entry.stock * entry.unitPrice));
        if (entry.cappedByBalance && entry.stock === 0 && fullBal < entry.unitPrice) {
          maybeAlertLowBalance({
            supplier: { id: entry.supplierId, name: entry.supplierName, type: entry.type },
            rule: entry.rule,
            rawStock: entry.rawStock,
            unitPrice: entry.unitPrice,
            currency: balCurrency,
            balance: fullBal,
            effectiveStock: entry.stock,
          });
        }
      }
    }
  }

  for (const entry of breakdown) {
    totalStock += entry.stock;
  }

  const activePaidExternal = breakdown.filter(
    (b) => !b.disabled && b.type !== "manual" && b.type !== "http_generic"
  );
  const overPriceWithStock = activePaidExternal.filter((b) => b.overMaxPrice && b.rawStock > 0);
  const totalExternalStock = activePaidExternal.reduce((s, b) => s + (b.stock || 0), 0);
  const allExternalOverPrice =
    activePaidExternal.length > 0 && overPriceWithStock.length > 0 && totalExternalStock === 0;

  if (allExternalOverPrice) {
    maybeAlertOverMaxPrice({
      product,
      overPriceEntries: overPriceWithStock,
      totalStock,
    });
  }

  return { ok: true, product, stock: totalStock, allExternalOverPrice, breakdown };
}

async function executePurchaseAttempt({ product, qty, supplierOrderPrefix, extra = {} }) {
  const rules = Array.isArray(product.source_priority) && product.source_priority.length > 0
    ? product.source_priority
    : [{ type: "manual" }];

  const allSuppliers = await listSuppliers({ includeSecrets: true, activeOnly: true });
  const suppliersMap = new Map(allSuppliers.map((s) => [s.id, s]));

  const attemptErrors = [];
  let chosenResult = null;
  let chosenSupplier = null;
  let partialResult = null;
  let timeoutWarning = false;

  const activeTargets = [];
  for (const rule of rules) {
    if (isRuleDisabled(rule)) continue;
    const target = await resolveRuleTarget(rule, suppliersMap);
    if (!target) continue;
    activeTargets.push({ rule, ...target });
  }

  const shopRankMap = buildShopRankMap(rules);

  // Always prioritize manual inventory first
  const manualTargets = activeTargets.filter((t) => t.supplier.type === "manual");
  const externalTargets = activeTargets.filter((t) => t.supplier.type !== "manual");

  for (const { rule, supplier, adapter } of manualTargets) {
    try {
      const res = await adapter.purchase(supplier, rule, {
        product,
        quantity: qty,
        orderId: supplierOrderPrefix,
        extra,
      });
      if (res.ok) {
        chosenResult = res;
        chosenSupplier = supplier;
        break;
      }
      attemptErrors.push(`${supplier.name}: ${res.error || "failed"}`);
    } catch (err) {
      attemptErrors.push(`${supplier.name}: ${err.message}`);
    }
  }

  if (!chosenResult && externalTargets.length > 0) {
    const uniqueSups = new Map();
    for (const t of externalTargets) {
      if (t.adapter?.getBalance && !uniqueSups.has(t.supplier.id)) {
        uniqueSups.set(t.supplier.id, t);
      }
    }
    const balMap = new Map(
      await Promise.all(
        Array.from(uniqueSups.entries()).map(async ([id, t]) => {
          try {
            return [id, await t.adapter.getBalance(t.supplier, { forceRefresh: true })];
          } catch (err) {
            return [id, { ok: false, error: err.message }];
          }
        })
      )
    );

    const evaluated = await Promise.all(
      externalTargets.map(async (t, idx) => {
        const maxPrice = getRuleMaxPrice(t.rule, product);
        if (!t.adapter.getProductOffer) {
          return { ...t, supplierId: t.supplier.id, type: t.supplier.type, idx, unitPrice: 0 };
        }
        try {
          const offer = await t.adapter.getProductOffer(t.supplier, t.rule, product, { forceRefresh: true });
          const unitPrice = Number(offer?.price || 0);
          const rawStock = Math.max(0, Number(offer?.stock) || 0);
          if (!offer?.ok) {
            return { ...t, idx, skipReason: `${t.supplier.name}: ${offer?.error || "Không lấy được giá/tồn"}` };
          }
          if (maxPrice > 0 && unitPrice > maxPrice) {
            return {
              ...t,
              idx,
              skipReason: `${t.supplier.name}: Giá ${unitPrice.toLocaleString("vi-VN")}đ > trần ${maxPrice.toLocaleString("vi-VN")}đ`,
            };
          }
          if (rawStock < qty) {
            return { ...t, idx, skipReason: `${t.supplier.name}: Tồn ${rawStock} < ${qty}` };
          }
          const balRes = balMap.get(t.supplier.id);
          if (balRes?.ok && unitPrice > 0 && balRes.balance !== null && balRes.balance !== undefined) {
            const bal = Number(balRes.balance);
            if (bal < unitPrice * qty) {
              return {
                ...t,
                idx,
                skipReason: `${t.supplier.name}: Ví ${bal.toLocaleString("vi-VN")}đ không đủ mua x${qty} (${(unitPrice * qty).toLocaleString("vi-VN")}đ)`,
              };
            }
          }
          return { ...t, supplierId: t.supplier.id, type: t.supplier.type, idx, unitPrice };
        } catch (err) {
          return { ...t, idx, skipReason: `${t.supplier.name}: ${err.message}` };
        }
      })
    );

    const eligible = [];
    for (const item of evaluated) {
      if (item.skipReason) {
        attemptErrors.push(item.skipReason);
      } else {
        eligible.push(item);
      }
    }

    // Sort by shop rank (priority mode) or price (cheapest mode), always cheapest within same shop
    eligible.sort((a, b) =>
      compareByRoutingMode(a, b, {
        routingMode: product.routing_mode,
        shopRankMap,
        indexA: a.idx,
        indexB: b.idx,
      })
    );

    for (const candidate of eligible) {
      const { rule, supplier, adapter, unitPrice: offerUnitPrice } = candidate;
      try {
        const rawRes = await adapter.purchase(supplier, rule, {
          product,
          quantity: qty,
          orderId: supplierOrderPrefix,
          extra,
        });
        const res = await settlePendingPurchase(supplier, adapter, rawRes);
        if (res.ok) {
          const isManual = supplier.type === "manual";
          const chunk = isManual
            ? null
            : buildCostChunk({
                supplier,
                rule,
                quantity: qty,
                reportedCost: res.cost,
                fallbackUnitPrice: offerUnitPrice,
              });
          chosenResult = {
            ...res,
            cost: chunk ? chunk.totalCost : 0,
            costBreakdown: chunk ? [chunk] : [],
          };
          chosenSupplier = supplier;
          break;
        }
        const errText = res.error || "failed";
        if (isAmbiguousTimeoutError(errText)) timeoutWarning = true;
        attemptErrors.push(`${supplier.name}: ${errText}`);
      } catch (err) {
        if (isAmbiguousTimeoutError(err.message)) timeoutWarning = true;
        attemptErrors.push(`${supplier.name}: ${err.message}`);
      }
    }
  }

  // Fallback for qty > 1: combine partial stocks across multiple account-type sources when total >= qty
  if (!chosenResult && qty > 1) {
    const stockCheck = await checkProductStock(product, { forceRefresh: true });
    const splittable = (stockCheck.breakdown || []).filter((b) => {
      const pt = String(b.rule?.productType || "").toLowerCase();
      return !b.disabled && !b.overMaxPrice && b.stock > 0 && pt !== "slot" && pt !== "upgrade_account";
    });
    splittable.sort((a, b) =>
      compareByRoutingMode(a, b, {
        routingMode: product.routing_mode,
        shopRankMap,
        indexA: 0,
        indexB: 0,
      })
    );
    const maxSplittable = splittable.reduce((sum, b) => sum + b.stock, 0);
    if (maxSplittable >= qty) {
      let remaining = qty;
      const combinedItems = [];
      const orderCodes = [];
      const usedSuppliers = [];
      const costBreakdown = [];
      let totalCost = 0;
      let splitIdx = 0;

      for (const entry of splittable) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, entry.stock);
        if (take <= 0) continue;
        const target = await resolveRuleTarget(entry.rule, suppliersMap);
        if (!target) continue;
        splitIdx += 1;
        const subOrderId = `${supplierOrderPrefix}_p${splitIdx}`.slice(0, 120);
        try {
          const rawRes = await target.adapter.purchase(target.supplier, entry.rule, {
            product,
            quantity: take,
            orderId: subOrderId,
            extra,
          });
          const res = await settlePendingPurchase(target.supplier, target.adapter, rawRes);
          if (res.ok && res.status === "completed") {
            const got = Array.isArray(res.items) ? res.items : [];
            combinedItems.push(...got);
            if (res.supplierOrderCode) orderCodes.push(res.supplierOrderCode);
            usedSuppliers.push(`${target.supplier.name}(x${take})`);
            if (target.supplier?.type !== "manual") {
              const chunk = buildCostChunk({
                supplier: target.supplier,
                rule: entry.rule,
                productId: entry.productId,
                quantity: take,
                reportedCost: res.cost,
                fallbackUnitPrice: entry.unitPrice,
              });
              costBreakdown.push(chunk);
              totalCost += chunk.totalCost;
            }
            remaining -= take;
          } else if (res.ok && res.status === "pending") {
            if (res.supplierOrderCode) orderCodes.push(`${target.supplier.name}:${res.supplierOrderCode}`);
            attemptErrors.push(`${target.supplier.name}(gộp): Đơn đang pending (${res.supplierOrderCode || "-"})`);
          } else {
            const errText = res.error || res.status || "failed";
            if (isAmbiguousTimeoutError(errText)) timeoutWarning = true;
            attemptErrors.push(`${target.supplier.name}(gộp): ${errText}`);
          }
        } catch (err) {
          if (isAmbiguousTimeoutError(err.message)) timeoutWarning = true;
          attemptErrors.push(`${target.supplier.name}(gộp): ${err.message}`);
        }
      }

      if (remaining === 0 && combinedItems.length > 0) {
        chosenResult = {
          ok: true,
          status: "completed",
          items: combinedItems,
          supplierOrderCode: orderCodes.join(", "),
          cost: totalCost,
          costBreakdown,
        };
        chosenSupplier = {
          id: "multi",
          name: usedSuppliers.join(" + "),
          type: "multi",
        };
      } else if (combinedItems.length > 0) {
        partialResult = {
          items: combinedItems,
          supplierOrderCode: orderCodes.join(", "),
          cost: totalCost,
          costBreakdown,
          supplierType: usedSuppliers.join(" + "),
        };
      }
    }
  }

  return { chosenResult, chosenSupplier, partialResult, attemptErrors, timeoutWarning };
}

function getLockKeysForProduct(product, extOrderId) {
  const rules = Array.isArray(product?.source_priority) ? product.source_priority : [{ type: "manual" }];
  const keys = [`order:${extOrderId}`];
  for (const r of rules) {
    if (isRuleDisabled(r)) continue;
    keys.push(`sup:${getShopGroupKey(r)}`);
  }
  return keys;
}

export async function fulfillOrder({
  skuKey,
  quantity = 1,
  orderId,
  channel = "api_bridge",
  extra = {},
  notifyTelegram = true,
}) {
  const qty = Math.max(1, parseInt(quantity, 10) || 1);
  const extOrderId = String(orderId || `ord_${crypto.randomUUID().slice(0, 12)}`).trim();

  // Idempotency check: never purchase twice for the same external_order_id
  const existing = await getOrderByExternalId(extOrderId);
  if (existing && (existing.status === "completed" || existing.status === "pending")) {
    return { ok: existing.status === "completed", reused: true, order: existing };
  }
  if (existing && existing.status === "failed" && Array.isArray(existing.delivered_items) && existing.delivered_items.length > 0) {
    return retryOrder(extOrderId, { notifyTelegram });
  }

  const product = await getProductBySkuKey(skuKey);
  if (!product || !product.active) {
    const failedOrder = await upsertOrder({
      external_order_id: extOrderId,
      channel,
      sku_key: skuKey,
      quantity: qty,
      status: "failed",
      error_message: "Sản phẩm không tồn tại hoặc đang tắt",
      meta: extra,
    });
    if (notifyTelegram) await notifyOrderTelegram(failedOrder, skuKey);
    return { ok: false, order: failedOrder, error: failedOrder.error_message };
  }

  return withResourceLocks(getLockKeysForProduct(product, extOrderId), async () => {
    // Re-check idempotency inside lock in case an identical concurrent request just finished
    const freshExisting = await getOrderByExternalId(extOrderId);
    if (freshExisting && (freshExisting.status === "completed" || freshExisting.status === "pending")) {
      return { ok: freshExisting.status === "completed", reused: true, order: freshExisting };
    }

    const { chosenResult, chosenSupplier, partialResult, attemptErrors, timeoutWarning } = await executePurchaseAttempt({
      product,
      qty,
      supplierOrderPrefix: extOrderId,
      extra,
    });

    if (!chosenResult) {
      const errMsg = attemptErrors.length > 0
        ? attemptErrors.join(" | ")
        : "Không có nguồn hàng khả dụng hoặc đã hết tồn kho";
      const failedOrder = await upsertOrder({
        external_order_id: extOrderId,
        channel,
        product_id: product.id,
        sku_key: product.sku_key,
        quantity: qty,
        ...(partialResult ? {
          supplier_id: "partial",
          supplier_type: partialResult.supplierType,
          supplier_order_code: partialResult.supplierOrderCode,
          cost_amount: partialResult.cost,
          delivered_items: partialResult.items,
        } : {}),
        status: "failed",
        error_message: errMsg,
        meta: {
          ...extra,
          ...(product.datammo_channel ? { datammoChannel: product.datammo_channel } : {}),
          ...(Array.isArray(partialResult?.costBreakdown) && partialResult.costBreakdown.length > 0
            ? { costBreakdown: partialResult.costBreakdown }
            : {}),
          ...(timeoutWarning ? { timeoutWarning: true } : {}),
        },
      });
      if (notifyTelegram) await notifyOrderTelegram(failedOrder, product.name);
      return { ok: false, order: failedOrder, error: errMsg };
    }

    const savedOrder = await upsertOrder({
      external_order_id: extOrderId,
      channel,
      product_id: product.id,
      sku_key: product.sku_key,
      quantity: qty,
      supplier_id: chosenSupplier.id,
      supplier_type: chosenSupplier.type,
      supplier_order_code: chosenResult.supplierOrderCode || "",
      cost_amount: chosenResult.cost || 0,
      delivered_items: chosenResult.items || [],
      status: chosenResult.status || "completed",
      error_message: null,
      meta: {
        ...extra,
        ...(product.datammo_channel ? { datammoChannel: product.datammo_channel } : {}),
        ...(Array.isArray(chosenResult.costBreakdown) && chosenResult.costBreakdown.length > 0
          ? { costBreakdown: chosenResult.costBreakdown }
          : {}),
        timeoutWarning: false,
      },
    });

    if (notifyTelegram) {
      await notifyOrderTelegram(savedOrder, product.name);
    }

    return {
      ok: savedOrder.status === "completed",
      order: savedOrder,
      product,
    };
  });
}

export async function retryOrder(externalOrderId, { notifyTelegram = true } = {}) {
  const order = await getOrderByExternalId(externalOrderId);
  if (!order) return { ok: false, error: "Không tìm thấy đơn hàng" };
  if (order.status === "completed") return { ok: true, reused: true, order };
  if (order.status === "pending") return refreshPendingOrder(externalOrderId, { notifyTelegram });

  const product = (order.product_id ? await getProductById(order.product_id) : null)
    || (await getProductBySkuKey(order.sku_key));
  if (!product || !product.active) {
    return { ok: false, error: "Sản phẩm không tồn tại hoặc đang tắt", order };
  }

  return withResourceLocks(getLockKeysForProduct(product, order.external_order_id), async () => {
    const freshOrder = await getOrderByExternalId(externalOrderId);
    if (!freshOrder) return { ok: false, error: "Không tìm thấy đơn hàng" };
    if (freshOrder.status === "completed") return { ok: true, reused: true, order: freshOrder };

    const existingItems = Array.isArray(freshOrder.delivered_items) ? freshOrder.delivered_items : [];
    const totalQty = Math.max(1, Number(freshOrder.quantity || 1));
    const neededQty = Math.max(0, totalQty - existingItems.length);
    if (neededQty === 0 && existingItems.length > 0) {
      const completed = await upsertOrder({
        ...freshOrder,
        status: "completed",
        error_message: null,
      });
      return { ok: true, order: completed, product };
    }

    const retryCount = Number(freshOrder.meta?.retryCount || 0) + 1;
    const retryPrefix = `${freshOrder.external_order_id}_r${retryCount}`.slice(0, 100);
    const { chosenResult, chosenSupplier, partialResult, attemptErrors, timeoutWarning } = await executePurchaseAttempt({
      product,
      qty: neededQty,
      supplierOrderPrefix: retryPrefix,
      extra: freshOrder.meta || {},
    });

    if (!chosenResult) {
      const mergedItems = partialResult ? [...existingItems, ...partialResult.items] : existingItems;
      const mergedCost = Number(freshOrder.cost_amount || 0) + Number(partialResult?.cost || 0);
      const existingBreakdown = Array.isArray(freshOrder.meta?.costBreakdown) ? freshOrder.meta.costBreakdown : [];
      const mergedBreakdown = partialResult?.costBreakdown
        ? [...existingBreakdown, ...partialResult.costBreakdown]
        : existingBreakdown;
      const mergedCodes = [freshOrder.supplier_order_code, partialResult?.supplierOrderCode].filter(Boolean).join(", ");
      const mergedSupplierType = [freshOrder.supplier_type, partialResult?.supplierType].filter(Boolean).join(" + ");
      const errMsg = attemptErrors.length > 0
        ? attemptErrors.join(" | ")
        : "Không có nguồn hàng khả dụng hoặc đã hết tồn kho";

      const updatedFail = await upsertOrder({
        ...freshOrder,
        supplier_id: mergedItems.length > 0 ? (freshOrder.supplier_id || "partial") : freshOrder.supplier_id,
        supplier_type: mergedSupplierType || freshOrder.supplier_type,
        supplier_order_code: mergedCodes,
        cost_amount: mergedCost,
        delivered_items: mergedItems,
        status: "failed",
        error_message: errMsg,
        meta: {
          ...(freshOrder.meta || {}),
          ...(mergedBreakdown.length > 0 ? { costBreakdown: mergedBreakdown } : {}),
          retryCount,
          ...(timeoutWarning ? { timeoutWarning: true } : {}),
        },
      });
      if (notifyTelegram) await notifyOrderTelegram(updatedFail, product.name);
      return { ok: false, order: updatedFail, error: errMsg };
    }

    const finalItems = [...existingItems, ...(chosenResult.items || [])];
    const finalCost = Number(freshOrder.cost_amount || 0) + Number(chosenResult.cost || 0);
    const existingBreakdown = Array.isArray(freshOrder.meta?.costBreakdown) ? freshOrder.meta.costBreakdown : [];
    const finalBreakdown = Array.isArray(chosenResult.costBreakdown)
      ? [...existingBreakdown, ...chosenResult.costBreakdown]
      : existingBreakdown;
    const finalCodes = [freshOrder.supplier_order_code, chosenResult.supplierOrderCode].filter(Boolean).join(", ");
    const finalSupplierType = existingItems.length > 0 && freshOrder.supplier_type
      ? `${freshOrder.supplier_type} + ${chosenSupplier.type}`
      : chosenSupplier.type;

    const savedOrder = await upsertOrder({
      ...freshOrder,
      supplier_id: existingItems.length > 0 ? "multi" : chosenSupplier.id,
      supplier_type: finalSupplierType,
      supplier_order_code: finalCodes,
      cost_amount: finalCost,
      delivered_items: finalItems,
      status: chosenResult.status || "completed",
      error_message: null,
      meta: {
        ...(freshOrder.meta || {}),
        ...(product.datammo_channel ? { datammoChannel: product.datammo_channel } : {}),
        ...(finalBreakdown.length > 0 ? { costBreakdown: finalBreakdown } : {}),
        retryCount,
        timeoutWarning: false,
      },
    });

    if (notifyTelegram) await notifyOrderTelegram(savedOrder, product.name);
    return { ok: savedOrder.status === "completed", order: savedOrder, product };
  });
}

export async function recoverPartialToManual(externalOrderId) {
  const order = await getOrderByExternalId(externalOrderId);
  if (!order) return { ok: false, error: "Không tìm thấy đơn hàng" };
  if (order.status !== "failed") {
    return { ok: false, error: "Chỉ hỗ trợ thu hồi đơn failed còn giữ hàng dở" };
  }
  const items = Array.isArray(order.delivered_items) ? order.delivered_items : [];
  if (items.length === 0) {
    return { ok: false, error: "Đơn này không có dòng hàng mua dở nào để chuyển" };
  }
  const product = (order.product_id ? await getProductById(order.product_id) : null)
    || (await getProductBySkuKey(order.sku_key));
  if (!product) {
    return { ok: false, error: "Không tìm thấy sản phẩm đích cho đơn hàng này" };
  }

  const res = await addManualStockItems(product.id, items, `recover_${order.external_order_id}`);
  const updated = await upsertOrder({
    ...order,
    delivered_items: [],
    error_message: `${order.error_message ? `${order.error_message} | ` : ""}Đã chuyển ${res.added} dòng mua dở vào Kho thủ công (${product.sku_key})`,
    meta: { ...(order.meta || {}), recoveredToManual: res.added },
  });
  return { ok: true, added: res.added, order: updated, product };
}

export async function refreshPendingOrder(externalOrderId, { notifyTelegram = true } = {}) {
  const order = await getOrderByExternalId(externalOrderId);
  if (!order) return { ok: false, error: "Không tìm thấy đơn hàng" };
  if (order.status === "completed" || !order.supplier_id || !order.supplier_order_code) {
    return { ok: true, order };
  }

  const supplier = await getSupplierById(order.supplier_id, { includeSecrets: true });
  if (!supplier) return { ok: false, error: "Không tìm thấy cấu hình nguồn hàng" };
  const adapter = getSupplierAdapter(supplier.type);
  if (!adapter?.lookupOrder) {
    return { ok: false, error: `Nguồn ${supplier.type} không hỗ trợ tra cứu đơn` };
  }

  const lookup = await adapter.lookupOrder(supplier, order.supplier_order_code);
  if (!lookup.ok) return { ok: false, error: lookup.error };

  const items = lookup.items || [];
  const nextStatus = items.length > 0 || String(lookup.status).toLowerCase() === "completed"
    ? "completed"
    : order.status;

  const updated = await upsertOrder({
    ...order,
    delivered_items: items.length > 0 ? items : order.delivered_items,
    status: nextStatus,
  });

  if (notifyTelegram && updated.status === "completed") {
    const product = order.product_id ? await getProductById(order.product_id) : null;
    await notifyOrderTelegram(updated, product?.name || order.sku_key);
  }

  return { ok: true, order: updated };
}

export async function syncManualStockToDatammo(productId, supplierId = null) {
  const product = await getProductById(productId);
  if (!product) return { ok: false, error: "Không tìm thấy sản phẩm" };
  if (!product.datammo_product_id) {
    return { ok: false, error: "Sản phẩm chưa gắn datammo_product_id" };
  }

  const available = await listStockItems({ productId: product.id, status: "available", limit: 500 });
  if (available.length === 0) {
    return { ok: false, error: "Kho thủ công đang trống (0 dòng)" };
  }

  let supplier = supplierId ? await getSupplierById(supplierId, { includeSecrets: true }) : null;
  if (!supplier) {
    const all = await listSuppliers({ includeSecrets: true, activeOnly: true });
    supplier = all.find((s) => s.type === "datammo") || { type: "datammo", config: {} };
  }

  const adapter = getSupplierAdapter("datammo");
  const lines = available.map((row) => row.content);
  const res = await adapter.uploadInventory(supplier, product.datammo_product_id, {
    variantId: product.datammo_variant_id || undefined,
    lines,
  });

  if (!res.ok) {
    return { ok: false, error: res.data?.message || `DataMMO HTTP ${res.status}`, data: res.data };
  }

  await sendTelegramAlert(
    `📤 <b>[DataMMO Inventory Sync]</b>\n` +
    `• Sản phẩm: <b>${escapeHtml(product.name)}</b>\n` +
    `• Đã đẩy: <code>${lines.length}</code> dòng lên DataMMO (<code>${escapeHtml(product.datammo_product_id)}</code>)`
  );

  return { ok: true, pushedCount: lines.length, data: res.data };
}

export { countManualStock };
