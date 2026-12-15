"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, Button, Badge, Input, Modal, ConfirmModal } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";

const ADAPTER_LABELS = {
  manual: "Kho thủ công (SQLite)",
  canboso: "Canboso Buyer API",
  dmobot: "Dmobot Partner API",
  tuansieure: "TuanSieuRe Partner API",
  datammo: "DataMMO API",
  http_generic: "HTTP/JSON Tùy chỉnh",
};

const CATALOG_ADAPTER_TYPES = new Set(["canboso", "dmobot", "tuansieure"]);

const EMPTY_PROD_FORM = {
  id: "",
  name: "",
  sku_key: "",
  category: "",
  selling_price: 0,
  routing_mode: "priority",
  max_import_price: "",
  datammo_product_id: "",
  datammo_variant_id: "",
  datammo_channel: "",
  response_format: "taphoammo",
  sourceRules: [{ type: "manual" }],
  sourceRulesJson: JSON.stringify([{ type: "manual" }], null, 2),
};

function makeSlugSku(hint) {
  const slug = String(hint || "sp")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return `${slug || "sp"}_${Math.random().toString(36).slice(2, 6)}`;
}

function PaginationBar({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  unitLabel = "mục",
  allowAll = false,
}) {
  if (total === 0 && !allowAll) return null;
  const isAll = allowAll && pageSize === "all";
  const numSize = isAll ? Math.max(1, total) : Math.max(1, Number(pageSize) || 20);
  const totalPages = Math.max(1, Math.ceil(total / numSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = total === 0 ? 0 : (safePage - 1) * numSize + 1;
  const end = Math.min(total, safePage * numSize);

  const pageNums = [];
  const winStart = Math.max(1, safePage - 2);
  const winEnd = Math.min(totalPages, safePage + 2);
  for (let i = winStart; i <= winEnd; i++) pageNums.push(i);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/50 text-xs">
      <div className="flex flex-wrap items-center gap-2 text-text-muted">
        <span>
          Hiển thị <b>{start}</b>–<b>{end}</b> / <b>{total.toLocaleString("vi-VN")}</b> {unitLabel}
        </span>
        <select
          value={String(pageSize)}
          onChange={(e) => {
            const v = e.target.value;
            onPageSizeChange(v === "all" ? "all" : Number(v));
            onPageChange(1);
          }}
          className="rounded border border-border bg-bg-secondary px-2 py-1 text-xs text-text-primary"
        >
          {allowAll && <option value="all">Tất cả</option>}
          {pageSizeOptions.map((n) => (
            <option key={`ps_${n}`} value={String(n)}>
              {n} / trang
            </option>
          ))}
        </select>
      </div>
      {!isAll && totalPages > 1 && (
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="ghost" disabled={safePage <= 1} onClick={() => onPageChange(1)}>
            «
          </Button>
          <Button size="sm" variant="ghost" disabled={safePage <= 1} onClick={() => onPageChange(safePage - 1)}>
            ‹ Trước
          </Button>
          {pageNums.map((n) => (
            <Button
              key={`pg_${n}`}
              size="sm"
              variant={n === safePage ? "primary" : "ghost"}
              onClick={() => onPageChange(n)}
            >
              {n}
            </Button>
          ))}
          <Button size="sm" variant="ghost" disabled={safePage >= totalPages} onClick={() => onPageChange(safePage + 1)}>
            Sau ›
          </Button>
          <Button size="sm" variant="ghost" disabled={safePage >= totalPages} onClick={() => onPageChange(totalPages)}>
            »
          </Button>
        </div>
      )}
    </div>
  );
}

export default function ResellerPage() {
  const [tab, setTab] = useState("products"); // products | stock | suppliers | orders
  const [origin, setOrigin] = useState("https://ainoname.site");
  const { copied, copy } = useCopyToClipboard(2000);

  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [stockItems, setStockItems] = useState([]);
  const [stockSummary, setStockSummary] = useState({ available: 0, sold: 0, total: 0 });
  const [stockStatusFilter, setStockStatusFilter] = useState("available");
  const [trimStockQty, setTrimStockQty] = useState("");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [stockText, setStockText] = useState("");
  const [stockCheckResult, setStockCheckResult] = useState({});
  const [statusMsg, setStatusMsg] = useState("");
  const [confirmState, setConfirmState] = useState(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  // Modal create/edit product (single focus - never edit wrong item)
  const [showProdModal, setShowProdModal] = useState(false);
  const [prodForm, setProdForm] = useState(EMPTY_PROD_FORM);
  const [showAdvancedProd, setShowAdvancedProd] = useState(false);
  const [showJsonEditor, setShowJsonEditor] = useState(false);
  const [pickerSupId, setPickerSupId] = useState("manual");
  const [pickerProdId, setPickerProdId] = useState("");
  const [pickerManualId, setPickerManualId] = useState("");
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerOnlyInStock, setPickerOnlyInStock] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);

  // Suppliers tab
  const [supForm, setSupForm] = useState({
    name: "",
    type: "canboso",
    baseUrl: "",
    apiKey: "",
    apiId: "",
    apiSecret: "",
    stockUrl: "",
    buyUrl: "",
    stockField: "sum",
    itemsField: "data",
  });
  const [supTestResult, setSupTestResult] = useState({});
  const [supCatalog, setSupCatalog] = useState({});
  const [supSearchById, setSupSearchById] = useState({});
  const [supOnlyInStockById, setSupOnlyInStockById] = useState({});
  const [supOrders, setSupOrders] = useState({});
  const [supDeposit, setSupDeposit] = useState({});
  const [supRawVisible, setSupRawVisible] = useState({});
  const [allBalances, setAllBalances] = useState(null);
  const [allSourceProducts, setAllSourceProducts] = useState(null);
  const [sourceFilter, setSourceFilter] = useState("");
  const [onlyInStockAll, setOnlyInStockAll] = useState(true);
  const [quickAttachTarget, setQuickAttachTarget] = useState("");

  // Orders compact expand & retry state
  const [expandedOrders, setExpandedOrders] = useState({});
  const [retryingOrderId, setRetryingOrderId] = useState("");
  const [ordersSubTab, setOrdersSubTab] = useState("orders"); // orders | cost_history
  const [costHistorySearch, setCostHistorySearch] = useState("");
  const [costDateFilter, setCostDateFilter] = useState("all"); // all | today | 7d | 30d
  const [costChannelFilter, setCostChannelFilter] = useState("all"); // selling channel (DataMMO acc)
  const [costShopFilter, setCostShopFilter] = useState("all"); // buying supplier shop
  const [costPage, setCostPage] = useState(1);
  const [costPageSize, setCostPageSize] = useState(20);
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("all");
  const [orderChannelFilter, setOrderChannelFilter] = useState("all");
  const [orderShopFilter, setOrderShopFilter] = useState("all");
  const [ordersCompact, setOrdersCompact] = useState(false);
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersPageSize, setOrdersPageSize] = useState(10);
  const [stockSearch, setStockSearch] = useState("");
  const [stockPage, setStockPage] = useState(1);
  const [stockPageSize, setStockPageSize] = useState(20);
  // DataMMO Selling Channels (Nơi bán — strictly separate from Shop lấy hàng)
  const [datammoAccounts, setDatammoAccounts] = useState([]);
  const [showDatammoModal, setShowDatammoModal] = useState(false);
  const [dmForm, setDmForm] = useState({ name: "", apiToken: "" });

  // Product list display, sort & hide controls (persisted in localStorage)
  const [prodSearch, setProdSearch] = useState("");
  const [prodChannelFilter, setProdChannelFilter] = useState("all");
  const [prodSort, setProdSort] = useState("custom"); // custom | newest | name | imported | active_first
  const [customProdOrder, setCustomProdOrder] = useState([]);
  const [compactCards, setCompactCards] = useState(false);
  const [hideUrls, setHideUrls] = useState(false);
  const [hideInactiveProds, setHideInactiveProds] = useState(false);
  const [hiddenProdIds, setHiddenProdIds] = useState([]);
  const [expandedCards, setExpandedCards] = useState({});
  const [showHiddenSection, setShowHiddenSection] = useState(false);
  const [prodPage, setProdPage] = useState(1);
  const [prodPageSize, setProdPageSize] = useState("all");

  const sourcingSuppliers = suppliers.filter((s) => s.type !== "datammo");

  const openConfirmDelete = ({ title, message, onConfirm }) => {
    setConfirmState({ title, message, onConfirm });
  };

  const handleConfirmOk = async () => {
    if (!confirmState?.onConfirm) return;
    setConfirmLoading(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } finally {
      setConfirmLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
      try {
        const savedOrder = JSON.parse(localStorage.getItem("reseller_prod_order") || "[]");
        if (Array.isArray(savedOrder)) setCustomProdOrder(savedOrder);
        const savedHidden = JSON.parse(localStorage.getItem("reseller_hidden_prods") || "[]");
        if (Array.isArray(savedHidden)) setHiddenProdIds(savedHidden);
        if (localStorage.getItem("reseller_compact_cards") === "1") setCompactCards(true);
        if (localStorage.getItem("reseller_hide_urls") === "1") setHideUrls(true);
        if (localStorage.getItem("reseller_hide_inactive") === "1") setHideInactiveProds(true);
        const savedSort = localStorage.getItem("reseller_prod_sort");
        if (savedSort) setProdSort(savedSort);
      } catch {}
    }
  }, []);

  const persistPref = (key, val) => {
    try {
      localStorage.setItem(key, typeof val === "string" ? val : JSON.stringify(val));
    } catch {}
  };

  const moveProductOrder = (prodId, delta, currentIds) => {
    const base = [...currentIds];
    const idx = base.indexOf(prodId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= base.length) return;
    const [moved] = base.splice(idx, 1);
    base.splice(target, 0, moved);
    setCustomProdOrder(base);
    persistPref("reseller_prod_order", base);
  };

  const toggleHideProductCard = (prodId) => {
    setHiddenProdIds((prev) => {
      const next = prev.includes(prodId) ? prev.filter((id) => id !== prodId) : [...prev, prodId];
      persistPref("reseller_hidden_prods", next);
      return next;
    });
  };

  const loadAll = useCallback(async () => {
    try {
      const [supRes, prodRes, ordRes] = await Promise.all([
        fetch("/api/reseller/suppliers", { cache: "no-store" }),
        fetch("/api/reseller/products", { cache: "no-store" }),
        fetch("/api/reseller/orders?limit=500", { cache: "no-store" }),
      ]);
      const [supData, prodData, ordData] = await Promise.all([
        supRes.json(),
        prodRes.json(),
        ordRes.json(),
      ]);
      if (supRes.ok) setSuppliers(supData.suppliers || []);
      if (prodRes.ok) {
        const list = prodData.products || [];
        setProducts(list);
        if (list.length === 0) {
          setSelectedProductId("");
        } else if (!selectedProductId || !list.some((p) => p.id === selectedProductId)) {
          setSelectedProductId(list[0].id);
        }
      }
      if (ordRes.ok) setOrders(ordData.orders || []);
    } catch (e) {
      setStatusMsg(`Lỗi tải dữ liệu: ${e.message}`);
    }
  }, [selectedProductId]);

  const loadStock = useCallback(async (productId, status = stockStatusFilter) => {
    if (!productId) {
      setStockItems([]);
      setStockSummary({ available: 0, sold: 0, total: 0 });
      return;
    }
    const res = await fetch(
      `/api/reseller/stock?product_id=${encodeURIComponent(productId)}&status=${encodeURIComponent(status)}&limit=200`,
      { cache: "no-store" }
    );
    const data = await res.json();
    if (res.ok) {
      setStockItems(data.items || []);
      if (data.summary) setStockSummary(data.summary);
    }
  }, [stockStatusFilter]);

  const loadDatammoBalance = useCallback(async () => {
    try {
      const res = await fetch("/api/reseller/datammo?action=accounts", { cache: "no-store" });
      const data = await res.json();
      if (res.ok && Array.isArray(data?.accounts)) setDatammoAccounts(data.accounts);
    } catch { }
  }, []);

  const handleAddDatammoAccount = async (e) => {
    e.preventDefault();
    if (!dmForm.apiToken.trim()) return;
    setStatusMsg("");
    const res = await fetch("/api/reseller/suppliers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: dmForm.name.trim() || "DataMMO Bán",
        type: "datammo",
        config: { apiToken: dmForm.apiToken.trim() },
        active: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Lỗi thêm tài khoản DataMMO bán: ${data.error}`);
      return;
    }
    setDmForm({ name: "", apiToken: "" });
    setStatusMsg("✅ Đã thêm tài khoản DataMMO bán mới!");
    await Promise.all([loadAll(), loadDatammoBalance()]);
  };

  useEffect(() => {
    loadAll();
    loadDatammoBalance();
  }, [loadAll, loadDatammoBalance]);

  useEffect(() => {
    if (tab === "stock" && selectedProductId) loadStock(selectedProductId);
  }, [tab, selectedProductId, loadStock]);

  const setRulesAndSync = (nextRules) => {
    const clean = Array.isArray(nextRules) ? nextRules : [];
    setProdForm((p) => ({
      ...p,
      sourceRules: clean,
      sourceRulesJson: JSON.stringify(clean, null, 2),
    }));
  };

  const openNewProductModal = () => {
    setProdForm(EMPTY_PROD_FORM);
    setShowAdvancedProd(false);
    setShowJsonEditor(false);
    setPickerSupId("manual");
    setPickerProdId("");
    setPickerManualId("");
    setPickerSearch("");
    setShowProdModal(true);
  };

  const openEditProductModal = (p) => {
    const rules = Array.isArray(p.source_priority) && p.source_priority.length > 0
      ? p.source_priority
      : [{ type: "manual" }];
    setProdForm({
      id: p.id,
      name: p.name,
      sku_key: p.sku_key,
      category: p.category || "",
      selling_price: p.selling_price || 0,
      routing_mode: p.routing_mode || "priority",
      max_import_price: Number(p.max_import_price || 0) > 0 ? Number(p.max_import_price) : "",
      datammo_product_id: p.datammo_product_id || "",
      datammo_variant_id: p.datammo_variant_id || "",
      datammo_channel: p.datammo_channel || "",
      response_format: p.response_format || "taphoammo",
      sourceRules: rules,
      sourceRulesJson: JSON.stringify(rules, null, 2),
    });
    setShowAdvancedProd(false);
    setShowJsonEditor(false);
    setPickerSupId("manual");
    setPickerProdId("");
    setPickerManualId("");
    setPickerSearch("");
    setShowProdModal(true);
  };

  const describeRule = (rule) => {
    const disabled = rule?.disabled === true || rule?.enabled === false;
    const maxP = Number(rule?.maxPrice || 0);
    const rType = String(rule?.type || "").toLowerCase();
    if (rType === "manual" || rule?.supplierId === "manual") {
      return {
        title: "Kho thủ công",
        sub: disabled ? "Đang tạm tắt · Không lấy hàng" : "Xuất trực tiếp từ kho nội bộ (luôn ưu tiên #1)",
        disabled,
      };
    }
    const sup = suppliers.find((s) => s.id === rule?.supplierId);
    const catList = supCatalog[rule?.supplierId]?.products || [];
    const catItem = catList.find((c) => c.id === rule?.productId);
    const supName = sup?.name || rule?.supplierName || rule?.supplierId || "Shop ngoài";
    const prodLabel = catItem?.name || rule?.productName || rule?.productId || "?";
    const subParts = [`Mã: ${rule?.productId || "-"}`];
    if (catItem?.stock !== undefined && catItem?.stock !== null) subParts.push(`Tồn: ${catItem.stock}`);
    if (catItem?.price) subParts.push(`Giá nhập: ${Number(catItem.price).toLocaleString("vi-VN")}đ`);
    if (maxP > 0) subParts.push(`Trần: ≤ ${maxP.toLocaleString("vi-VN")}đ`);
    if (disabled) subParts.push("Đang tạm tắt");
    return { title: `${supName} · ${prodLabel}`, sub: subParts.join(" | "), disabled };
  };

  const handleTestSupplier = async (id) => {
    const res = await fetch(`/api/reseller/suppliers?action=test&id=${encodeURIComponent(id)}`);
    const data = await res.json();
    setSupTestResult((prev) => ({ ...prev, [id]: data }));
  };

  const handleLoadSupplierProducts = async (id) => {
    const res = await fetch(`/api/reseller/suppliers?action=products&id=${encodeURIComponent(id)}`);
    const data = await res.json();
    setSupCatalog((prev) => ({ ...prev, [id]: data }));
  };

  const handleLoadSupplierOrders = async (id) => {
    const res = await fetch(`/api/reseller/suppliers?action=orders&id=${encodeURIComponent(id)}`);
    const data = await res.json();
    setSupOrders((prev) => ({ ...prev, [id]: data }));
  };

  const handleLoadSupplierDeposit = async (id) => {
    const res = await fetch(`/api/reseller/suppliers?action=deposit&id=${encodeURIComponent(id)}`);
    const data = await res.json();
    setSupDeposit((prev) => ({ ...prev, [id]: data }));
  };

  const handleCheckAllBalances = async () => {
    const res = await fetch("/api/reseller/suppliers?action=balances");
    const data = await res.json();
    if (res.ok) setAllBalances(data.balances || []);
  };

  const handleLoadAllSourceProducts = async () => {
    const res = await fetch("/api/reseller/suppliers?action=all_products");
    const data = await res.json();
    if (res.ok) {
      const list = data.sources || [];
      setAllSourceProducts(list);
      const nextCat = {};
      for (const s of list) {
        nextCat[s.supplierId] = { ok: s.ok, products: s.products, error: s.error };
      }
      setSupCatalog((prev) => ({ ...prev, ...nextCat }));
    }
  };

  const handlePickerSupplierChange = async (supId) => {
    setPickerSupId(supId);
    setPickerProdId("");
    setPickerManualId("");
    setPickerSearch("");
    if (!supId || supId === "manual") return;
    const sup = suppliers.find((s) => s.id === supId);
    if (!sup) return;
    setPickerLoading(true);
    try {
      const tasks = [];
      if (!supTestResult[supId]) tasks.push(handleTestSupplier(supId));
      if (!supCatalog[supId] && CATALOG_ADAPTER_TYPES.has(sup.type)) {
        tasks.push(handleLoadSupplierProducts(supId));
      }
      await Promise.all(tasks);
    } finally {
      setPickerLoading(false);
    }
  };

  const handleAddRuleFromPicker = () => {
    if (pickerSupId === "manual") {
      const exists = prodForm.sourceRules.some((r) => r.type === "manual" || r.supplierId === "manual");
      if (exists) {
        setStatusMsg("Kho thủ công đã có trong danh sách ưu tiên của sản phẩm này rồi.");
        return;
      }
      setRulesAndSync([...prodForm.sourceRules, { type: "manual" }]);
      return;
    }
    const sup = suppliers.find((s) => s.id === pickerSupId);
    if (!sup) return;
    const isCatalogSup = CATALOG_ADAPTER_TYPES.has(sup.type);
    const chosenId = isCatalogSup ? pickerProdId : pickerManualId.trim();
    if (!chosenId) {
      setStatusMsg("Vui lòng chọn sản phẩm bên nguồn trước khi bấm thêm.");
      return;
    }
    const catItem = (supCatalog[sup.id]?.products || []).find((c) => c.id === chosenId);
    if (prodForm.sourceRules.some((r) => r.supplierId === sup.id && r.productId === chosenId)) {
      setStatusMsg("Nguồn & sản phẩm này đã có trong danh sách rồi.");
      return;
    }
    const nextRule = {
      supplierId: sup.id,
      type: sup.type,
      supplierName: sup.name,
      productId: chosenId,
      ...(catItem?.name ? { productName: catItem.name } : {}),
      ...(catItem?.productType ? { productType: catItem.productType } : {}),
    };
    const nextList = [...prodForm.sourceRules];
    let insertAt = -1;
    for (let i = nextList.length - 1; i >= 0; i -= 1) {
      if (nextList[i]?.supplierId === sup.id) {
        insertAt = i + 1;
        break;
      }
    }
    if (insertAt >= 0) nextList.splice(insertAt, 0, nextRule);
    else nextList.push(nextRule);
    setRulesAndSync(nextList);
    setPickerProdId("");
    setPickerManualId("");
  };

  const getRuleGroupKey = (r) => {
    const rt = String(r?.type || "").toLowerCase();
    return rt === "manual" || r?.supplierId === "manual" ? "manual" : String(r?.supplierId || rt || "other");
  };

  const groupRulesByShop = (rules = []) => {
    const map = new Map();
    const groups = [];
    rules.forEach((rule, index) => {
      const key = getRuleGroupKey(rule);
      if (!map.has(key)) {
        const sup = key === "manual" ? null : suppliers.find((s) => s.id === key);
        const grp = {
          key,
          isManual: key === "manual",
          shopName: key === "manual" ? "Kho thủ công (SQLite)" : (sup?.name || rule?.supplierName || key),
          items: [],
        };
        map.set(key, grp);
        groups.push(grp);
      }
      map.get(key).items.push({ rule, index });
    });
    groups.sort((a, b) => (a.isManual ? -1 : b.isManual ? 1 : 0));
    return groups;
  };

  const moveShopGroup = (groupKey, delta) => {
    const groups = groupRulesByShop(prodForm.sourceRules);
    const extGroups = groups.filter((g) => !g.isManual);
    const manualGroups = groups.filter((g) => g.isManual);
    const idx = extGroups.findIndex((g) => g.key === groupKey);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= extGroups.length) return;
    const [moved] = extGroups.splice(idx, 1);
    extGroups.splice(target, 0, moved);
    const flattened = [...manualGroups, ...extGroups].flatMap((g) => g.items.map((it) => it.rule));
    setRulesAndSync(flattened);
  };

  const toggleShopGroupEnabled = (groupKey) => {
    const groups = groupRulesByShop(prodForm.sourceRules);
    const targetGrp = groups.find((g) => g.key === groupKey);
    if (!targetGrp) return;
    const allDisabled = targetGrp.items.every(({ rule }) => rule?.disabled === true || rule?.enabled === false);
    const next = prodForm.sourceRules.map((r) => {
      if (getRuleGroupKey(r) !== groupKey) return r;
      const copy = { ...r };
      delete copy.enabled;
      if (allDisabled) delete copy.disabled;
      else copy.disabled = true;
      return copy;
    });
    setRulesAndSync(next);
  };

  const handleToggleCardShopGroup = async (product, groupKey) => {
    const existing = Array.isArray(product.source_priority) ? product.source_priority : [];
    const matching = existing.filter((r) => getRuleGroupKey(r) === groupKey);
    if (matching.length === 0) return;
    const allDisabled = matching.every((r) => r?.disabled === true || r?.enabled === false);
    const nextRules = existing.map((r) => {
      if (getRuleGroupKey(r) !== groupKey) return r;
      const copy = { ...r };
      delete copy.enabled;
      if (allDisabled) delete copy.disabled;
      else copy.disabled = true;
      return copy;
    });
    const res = await fetch("/api/reseller/products", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: product.id, source_priority: nextRules }),
    });
    if (res.ok) {
      setStatusMsg(`${allDisabled ? "Đã bật lại" : "Đã tạm tắt"} shop nguồn trong "${product.name}".`);
      await loadAll();
    }
  };

  const removeRule = (index) => {
    setRulesAndSync(prodForm.sourceRules.filter((_, idx) => idx !== index));
  };

  const toggleRuleEnabled = (index) => {
    const next = prodForm.sourceRules.map((r, idx) => {
      if (idx !== index) return r;
      const isDisabled = r?.disabled === true || r?.enabled === false;
      const copy = { ...r };
      delete copy.enabled;
      if (isDisabled) {
        delete copy.disabled;
      } else {
        copy.disabled = true;
      }
      return copy;
    });
    setRulesAndSync(next);
  };

  const updateRuleMaxPrice = (index, rawVal) => {
    const num = Math.max(0, Number(rawVal || 0));
    const next = prodForm.sourceRules.map((r, idx) => {
      if (idx !== index) return r;
      const copy = { ...r };
      if (num > 0) copy.maxPrice = num;
      else delete copy.maxPrice;
      return copy;
    });
    setRulesAndSync(next);
  };

  const handleToggleCardRule = async (product, ruleIndex) => {
    const existing = Array.isArray(product.source_priority) ? product.source_priority : [];
    if (!existing[ruleIndex]) return;
    const nextRules = existing.map((r, idx) => {
      if (idx !== ruleIndex) return r;
      const isDisabled = r?.disabled === true || r?.enabled === false;
      const copy = { ...r };
      delete copy.enabled;
      if (isDisabled) delete copy.disabled;
      else copy.disabled = true;
      return copy;
    });
    const res = await fetch("/api/reseller/products", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: product.id, source_priority: nextRules }),
    });
    if (res.ok) {
      const toggledOff = nextRules[ruleIndex]?.disabled === true;
      setStatusMsg(`${toggledOff ? "Đã tạm tắt" : "Đã bật lại"} nguồn #${ruleIndex + 1} của "${product.name}".`);
      await loadAll();
    }
  };

  const handleSaveProduct = async (e) => {
    e.preventDefault();
    setStatusMsg("");
    let parsedRules = prodForm.sourceRules;
    if (showJsonEditor) {
      try {
        parsedRules = JSON.parse(prodForm.sourceRulesJson || "[]");
        if (!Array.isArray(parsedRules)) throw new Error("source_priority phải là mảng JSON");
      } catch (err) {
        setStatusMsg(`Lỗi JSON nguồn ưu tiên: ${err.message}`);
        return;
      }
    }
    if (!Array.isArray(parsedRules) || parsedRules.length === 0) {
      setStatusMsg("Sản phẩm phải có ít nhất 1 nguồn lấy hàng.");
      return;
    }
    const method = prodForm.id ? "PATCH" : "POST";
    const res = await fetch("/api/reseller/products", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(prodForm.id ? { id: prodForm.id } : {}),
        name: prodForm.name,
        sku_key: prodForm.sku_key,
        category: prodForm.category,
        selling_price: Number(prodForm.selling_price || 0),
        routing_mode: prodForm.routing_mode || "priority",
        max_import_price: Math.max(0, Number(prodForm.max_import_price || 0)),
        datammo_product_id: prodForm.datammo_product_id,
        datammo_variant_id: prodForm.datammo_variant_id,
        datammo_channel: prodForm.datammo_channel || "",
        response_format: prodForm.response_format,
        source_priority: parsedRules,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Lỗi lưu sản phẩm: ${data.error}`);
      return;
    }
    setShowProdModal(false);
    setProdForm(EMPTY_PROD_FORM);
    setStatusMsg(`Đã lưu "${data.product?.name}"! Copy 2 URL để dán vào DataMMO.`);
    await loadAll();
  };

  const handleToggleProductActive = async (p) => {
    const res = await fetch("/api/reseller/products", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: p.id, active: !p.active }),
    });
    if (res.ok) {
      setStatusMsg(`${!p.active ? "Đã bật bán" : "Đã tạm tắt"} "${p.name}".`);
      await loadAll();
    }
  };

  const handleAddSupplier = async (e) => {
    e.preventDefault();
    setStatusMsg("");
    const config = {};
    if (supForm.baseUrl) config.baseUrl = supForm.baseUrl.trim();
    if (supForm.apiKey) config.apiKey = supForm.apiKey.trim();
    if (supForm.apiId) config.apiId = supForm.apiId.trim();
    if (supForm.apiSecret) config.apiSecret = supForm.apiSecret.trim();
    if (supForm.stockUrl) config.stockUrl = supForm.stockUrl.trim();
    if (supForm.buyUrl) config.buyUrl = supForm.buyUrl.trim();
    if (supForm.type === "http_generic") {
      config.stockField = supForm.stockField || "sum";
      config.itemsField = supForm.itemsField || "data";
    }

    const res = await fetch("/api/reseller/suppliers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: supForm.name || ADAPTER_LABELS[supForm.type],
        type: supForm.type,
        config,
        active: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Lỗi thêm shop nguồn: ${data.error}`);
      return;
    }
    setSupForm({
      name: "",
      type: supForm.type,
      baseUrl: "",
      apiKey: "",
      apiId: "",
      apiSecret: "",
      stockUrl: "",
      buyUrl: "",
      stockField: "sum",
      itemsField: "data",
    });
    setStatusMsg("Đã thêm shop nguồn hàng mới!");
    await loadAll();
  };

  const handleAddStock = async (e) => {
    e.preventDefault();
    if (!selectedProductId || !stockText.trim()) return;
    const res = await fetch("/api/reseller/stock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_id: selectedProductId, text: stockText }),
    });
    const data = await res.json();
    if (res.ok) {
      setStockText("");
      setStatusMsg(`Đã nạp ${data.added} dòng vào kho thủ công.`);
      await Promise.all([loadStock(selectedProductId), loadAll()]);
    } else {
      setStatusMsg(`Lỗi nạp kho: ${data.error}`);
    }
  };

  const handleCheckStock = async (skuKey) => {
    const res = await fetch(`/api/reseller/products?action=stock&sku_key=${encodeURIComponent(skuKey)}`);
    const data = await res.json();
    setStockCheckResult((prev) => ({ ...prev, [skuKey]: data }));
  };

  const attachRuleToExistingProduct = async (rule, targetProductId) => {
    const target = products.find((p) => p.id === targetProductId);
    if (!target) return;
    const existing = Array.isArray(target.source_priority) ? target.source_priority : [];
    if (existing.some((r) => r.supplierId === rule.supplierId && r.productId === rule.productId)) {
      setStatusMsg(`Nguồn này đã có sẵn trong "${target.name}".`);
      return;
    }
    const nextRules = [...existing, rule];
    const res = await fetch("/api/reseller/products", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: target.id, source_priority: nextRules }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Lỗi ghép nguồn vào "${target.name}": ${data.error}`);
      return;
    }
    setStatusMsg(`Đã ghép thêm vào "${target.name}" (hiện có ${nextRules.length} nguồn).`);
    await loadAll();
  };

  const quickCreateFromCatalog = async ({ name, skuHint, price = 0, rule }) => {
    const skuKey = makeSlugSku(skuHint || name || "sp");
    const res = await fetch("/api/reseller/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name || skuKey,
        sku_key: skuKey,
        selling_price: Number(price || 0),
        source_priority: [rule],
        response_format: "taphoammo",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Lỗi tạo SP bán: ${data.error}`);
      return;
    }
    setStatusMsg(`Đã tạo SP bán "${data.product.name}" (key=${data.product.sku_key}).`);
    await loadAll();
    setTab("products");
    openEditProductModal(data.product);
  };

  const renderCatalogRows = (srcId, srcName, srcType, rawProducts, searchKw, onlyInStock) => {
    const kw = String(searchKw || "").trim().toLowerCase();
    const filtered = (rawProducts || []).filter((cp) => {
      if (onlyInStock && (cp.stock === 0 || cp.stock === "0")) return false;
      if (!kw) return true;
      return (
        String(cp.name || "").toLowerCase().includes(kw) ||
        String(cp.id || "").toLowerCase().includes(kw)
      );
    });
    if (filtered.length === 0) {
      return <p className="text-xs text-text-muted py-2">Không có sản phẩm nào khớp bộ lọc.</p>;
    }
    return filtered.map((cp) => {
      const ruleObj = {
        supplierId: srcId,
        type: srcType,
        supplierName: srcName,
        productId: cp.id,
        productName: cp.name,
        ...(cp.productType ? { productType: cp.productType } : {}),
      };
      const stockNum = Number(cp.stock ?? 0);
      return (
        <div
          key={`${srcId}_${cp.id}`}
          className="flex flex-wrap items-center justify-between gap-2 py-2 px-2 rounded hover:bg-bg-secondary/60 border-b border-border/30 text-xs"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-text-primary">{cp.name}</span>
              <Badge variant={stockNum > 0 ? "success" : "default"}>
                {cp.stock === null || cp.stock === undefined ? "Kho mở" : stockNum > 0 ? `Tồn: ${stockNum}` : "Hết hàng"}
              </Badge>
              <span className="font-semibold text-primary">
                {Number(cp.price || 0).toLocaleString("vi-VN")} {cp.currency || "đ"}
              </span>
            </div>
            <div className="text-[11px] text-text-muted font-mono">ID: {cp.id}</div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {quickAttachTarget && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => attachRuleToExistingProduct(ruleObj, quickAttachTarget)}
              >
                + Ghép vào SP đã chọn
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                quickCreateFromCatalog({
                  name: cp.name,
                  skuHint: `${srcType}_${cp.name}`,
                  price: cp.price,
                  rule: ruleObj,
                })
              }
            >
              Tạo SP bán mới
            </Button>
          </div>
        </div>
      );
    });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Kho Hàng &amp; Bán DataMMO</h1>
          <p className="text-sm text-text-muted">
            Bán trên <b>DataMMO</b> (qua 2 link API Repository) · Tự động lấy hàng theo ưu tiên từ <b>Kho thủ công</b>, <b>Canboso</b>, <b>Dmobot</b>, <b>TuanSieuRe</b>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {datammoAccounts.map((acc) => (
            <Badge key={acc.id} variant={acc.ok ? "success" : "warning"}>
              Bán · {acc.username || acc.name}: {acc.ok ? `${Number(acc.walletBalance || 0).toLocaleString("vi-VN")}đ` : "Lỗi"}
            </Badge>
          ))}
          <Button variant="secondary" size="sm" onClick={() => setShowDatammoModal(true)}>
            Kênh bán DataMMO ({datammoAccounts.length})
          </Button>
          <Button variant="secondary" size="sm" icon="refresh" onClick={() => { loadAll(); loadDatammoBalance(); }}>
            Làm mới
          </Button>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-2 rounded-lg border border-primary/30 bg-primary/10 text-sm flex items-center justify-between gap-2">
          <span>{statusMsg}</span>
          <button type="button" className="text-xs text-text-muted hover:text-text-primary" onClick={() => setStatusMsg("")}>
            ✕
          </button>
        </div>
      )}

      {/* 4 Focused Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {[
          { id: "products", label: `Sản phẩm bán DataMMO (${products.length})` },
          { id: "stock", label: "Kho thủ công" },
          { id: "suppliers", label: `Shop lấy hàng (${sourcingSuppliers.length})` },
          { id: "orders", label: `Lịch sử đơn hàng (${orders.length})` },
        ].map((t) => (
          <Button
            key={t.id}
            size="sm"
            variant={tab === t.id ? "primary" : "ghost"}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </Button>
        ))}
      </div>

      {/* TAB 1: PRODUCTS (Clean full-width list + Modal edit) */}
      {tab === "products" && (
        <div className="space-y-4">
          <Card className="p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Button size="sm" variant="primary" icon="add" onClick={openNewProductModal}>
                  Tạo sản phẩm bán mới
                </Button>
                <Button size="sm" variant="secondary" onClick={handleCheckAllBalances}>
                  Xem số dư các shop
                </Button>
                {allBalances &&
                  allBalances
                    .filter((b) => b.type !== "datammo")
                    .map((b) => (
                      <Badge key={b.id} variant={b.ok ? "success" : "error"}>
                        {b.name}: {b.ok ? `${Number(b.balance ?? 0).toLocaleString("vi-VN")} ${b.currency || ""}` : "Lỗi"}
                      </Badge>
                    ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Button
                  size="sm"
                  variant={compactCards ? "primary" : "ghost"}
                  onClick={() => {
                    const next = !compactCards;
                    setCompactCards(next);
                    persistPref("reseller_compact_cards", next ? "1" : "0");
                  }}
                >
                  {compactCards ? "Đang thu gọn (Mở hết)" : "Thu gọn tất cả"}
                </Button>
                <label className="flex items-center gap-1.5 cursor-pointer select-none px-2 py-1 rounded border border-border bg-sidebar/40">
                  <input
                    type="checkbox"
                    checked={hideUrls}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setHideUrls(next);
                      persistPref("reseller_hide_urls", next ? "1" : "0");
                    }}
                  />
                  Ẩn 2 URL
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer select-none px-2 py-1 rounded border border-border bg-sidebar/40">
                  <input
                    type="checkbox"
                    checked={hideInactiveProds}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setHideInactiveProds(next);
                      persistPref("reseller_hide_inactive", next ? "1" : "0");
                    }}
                  />
                  Ẩn SP đang tắt
                </label>
              </div>
            </div>

            {products.length > 0 && (() => {
              const channels = Array.from(
                new Set(products.map((p) => String(p.datammo_channel || "").trim()).filter(Boolean))
              );
              return (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/50 text-xs">
                  <Input
                    value={prodSearch}
                    onChange={(e) => setProdSearch(e.target.value)}
                    placeholder="Tìm tên SP, mã SKU hoặc nick bán..."
                    className="w-60 text-xs"
                  />
                  <select
                    value={prodChannelFilter}
                    onChange={(e) => setProdChannelFilter(e.target.value)}
                    className="rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                  >
                    <option value="all">Tất cả kênh bán</option>
                    <option value="__shared__">Dùng chung (chưa gắn nick)</option>
                    {channels.map((ch) => (
                      <option key={`f_ch_${ch}`} value={ch}>
                        Bán: {ch}
                      </option>
                    ))}
                  </select>
                  <select
                    value={prodSort}
                    onChange={(e) => {
                      setProdSort(e.target.value);
                      persistPref("reseller_prod_sort", e.target.value);
                      setProdPage(1);
                    }}
                    className="rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                  >
                    <option value="custom">Sắp xếp: Thứ tự tùy chỉnh (↑/↓)</option>
                    <option value="newest">Sắp xếp: Mới nhất</option>
                    <option value="active_first">Sắp xếp: Đang bán lên đầu</option>
                    <option value="imported">Sắp xếp: Nhập nhiều nhất</option>
                    <option value="name">Sắp xếp: Tên A → Z</option>
                  </select>
                  <select
                    value={String(prodPageSize)}
                    onChange={(e) => {
                      const v = e.target.value;
                      setProdPageSize(v === "all" ? "all" : Number(v));
                      setProdPage(1);
                    }}
                    className="rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                    title="Số sản phẩm hiển thị mỗi trang"
                  >
                    <option value="all">Hiển thị: Tất cả SP</option>
                    <option value="10">10 SP / trang</option>
                    <option value="20">20 SP / trang</option>
                    <option value="50">50 SP / trang</option>
                  </select>
                </div>
              );
            })()}
          </Card>

          {products.length === 0 ? (
            <Card className="p-8 text-center space-y-3">
              <p className="text-sm text-text-muted">
                Chưa có sản phẩm nào. Tạo sản phẩm để lấy 2 URL gắn lên DataMMO Repository.
              </p>
              <Button size="sm" onClick={openNewProductModal}>+ Tạo sản phẩm đầu tiên</Button>
            </Card>
          ) : (() => {
            const importCountBySku = new Map();
            orders.forEach((o) => {
              if (o.status === "completed" || Number(o.cost_amount || 0) > 0) {
                const cnt = Array.isArray(o.delivered_items) && o.delivered_items.length > 0 ? o.delivered_items.length : Number(o.quantity || 0);
                importCountBySku.set(o.sku_key, (importCountBySku.get(o.sku_key) || 0) + cnt);
              }
            });

            const pKw = prodSearch.trim().toLowerCase();
            const filteredProds = products.filter((p) => {
              if (hideInactiveProds && !p.active) return false;
              if (prodChannelFilter === "__shared__" && p.datammo_channel) return false;
              if (prodChannelFilter !== "all" && prodChannelFilter !== "__shared__" && p.datammo_channel !== prodChannelFilter) return false;
              if (!pKw) return true;
              return (
                String(p.name || "").toLowerCase().includes(pKw) ||
                String(p.sku_key || "").toLowerCase().includes(pKw) ||
                String(p.datammo_channel || "").toLowerCase().includes(pKw)
              );
            });

            const orderRank = new Map(customProdOrder.map((id, i) => [id, i]));
            const sortedProds = [...filteredProds].sort((a, b) => {
              if (prodSort === "name") return String(a.name || "").localeCompare(String(b.name || ""), "vi");
              if (prodSort === "imported") return (importCountBySku.get(b.sku_key) || 0) - (importCountBySku.get(a.sku_key) || 0);
              if (prodSort === "active_first") {
                if (a.active !== b.active) return a.active ? -1 : 1;
              }
              if (prodSort === "custom") {
                const ra = orderRank.has(a.id) ? orderRank.get(a.id) : 99999;
                const rb = orderRank.has(b.id) ? orderRank.get(b.id) : 99999;
                if (ra !== rb) return ra - rb;
              }
              return String(b.created_at || "").localeCompare(String(a.created_at || ""));
            });

            const visibleProds = sortedProds.filter((p) => !hiddenProdIds.includes(p.id));
            const hiddenList = sortedProds.filter((p) => hiddenProdIds.includes(p.id));
            const visibleIds = visibleProds.map((p) => p.id);
            const isProdAll = prodPageSize === "all";
            const prodNumSize = isProdAll ? Math.max(1, visibleProds.length) : Math.max(1, Number(prodPageSize) || 10);
            const safeProdPage = Math.min(Math.max(1, prodPage), Math.max(1, Math.ceil(visibleProds.length / prodNumSize)));
            const pagedProds = isProdAll
              ? visibleProds
              : visibleProds.slice((safeProdPage - 1) * prodNumSize, safeProdPage * prodNumSize);

            const renderProductCard = (p, pIdx, isHiddenView = false) => {
              const stockUrl = `${origin}/api/reseller/input?key=${encodeURIComponent(p.sku_key)}`;
              const buyUrl = `${origin}/api/reseller/input?key=${encodeURIComponent(p.sku_key)}&order_id={order_id}&quantity={so_luong}`;
              const check = stockCheckResult[p.sku_key];
              const ruleList = Array.isArray(p.source_priority) ? p.source_priority : [];
              const skuOrders = orders.filter((o) => o.sku_key === p.sku_key && (o.status === "completed" || Number(o.cost_amount || 0) > 0));
              const skuImportTotalQty = skuOrders.reduce((s, o) => s + (Array.isArray(o.delivered_items) && o.delivered_items.length > 0 ? o.delivered_items.length : Number(o.quantity || 0)), 0);
              const skuImportTotalCost = skuOrders.reduce((s, o) => s + Number(o.cost_amount || 0), 0);
              const shopTotalsMap = new Map();
              skuOrders.forEach((o) => {
                const chunks = Array.isArray(o.meta?.costBreakdown) ? o.meta.costBreakdown : [];
                if (chunks.length > 0) {
                  chunks.forEach((c) => {
                    const prev = shopTotalsMap.get(c.supplierName) || { qty: 0, cost: 0 };
                    shopTotalsMap.set(c.supplierName, { qty: prev.qty + Number(c.quantity || 0), cost: prev.cost + Number(c.totalCost || 0) });
                  });
                } else {
                  const sName = o.supplier_type || "-";
                  const prev = shopTotalsMap.get(sName) || { qty: 0, cost: 0 };
                  shopTotalsMap.set(sName, { qty: prev.qty + Number(o.quantity || 0), cost: prev.cost + Number(o.cost_amount || 0) });
                }
              });
              const shopTotals = Array.from(shopTotalsMap.entries());
              const isCardCompact = compactCards && !expandedCards[p.id];
              return (
                <Card key={p.id} className={`p-4 space-y-3 ${!p.active ? "opacity-70" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-base">{p.name}</span>
                        <Badge variant={p.active ? "success" : "default"}>
                          {p.active ? "Đang bán" : "Tạm tắt"}
                        </Badge>
                        {p.datammo_channel && (
                          <Badge variant="info">
                            Bán: {p.datammo_channel}
                          </Badge>
                        )}
                        <code className="text-xs px-2 py-0.5 rounded bg-sidebar">{p.sku_key}</code>
                      </div>
                      <p className="text-xs text-text-muted mt-1">
                        Kho tay: <b>{Number(p.manual_stock || 0).toLocaleString("vi-VN")}</b> · Nguồn: <b>{ruleList.length}</b>
                        {" · "}
                        {p.routing_mode === "cheapest" ? (
                          <span className="text-emerald-400 font-medium">Giá rẻ nhất mọi Shop (Kho tay #1)</span>
                        ) : (
                          <span>Theo thứ tự Shop (cùng shop lấy rẻ nhất)</span>
                        )}
                        {Number(p.max_import_price || 0) > 0 && (
                          <span className="text-amber-400"> · Giá trần: ≤ {Number(p.max_import_price).toLocaleString("vi-VN")}đ</span>
                        )}
                        {p.selling_price > 0 && ` · Giá bán: ${Number(p.selling_price).toLocaleString("vi-VN")}đ`}
                      </p>
                      {skuOrders.length > 0 && (
                        <div className="text-[11px] text-text-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>
                            Tổng đã nhập: <b className="text-text-primary">{skuImportTotalQty}</b> cái ({skuOrders.length} đơn) ·{" "}
                            <b className="text-amber-400">{skuImportTotalCost.toLocaleString("vi-VN")}đ</b>
                          </span>
                          {!isCardCompact && shopTotals.map(([sName, st]) => (
                            <span key={`${p.id}_tot_${sName}`} className="px-1.5 py-0.2 rounded bg-sidebar/80 border border-border/50">
                              {sName}: {st.qty} ({st.cost.toLocaleString("vi-VN")}đ)
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {!isHiddenView && prodSort === "custom" && visibleProds.length > 1 && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pIdx === 0}
                            onClick={() => moveProductOrder(p.id, -1, visibleIds)}
                            title="Đưa lên trước"
                          >
                            ↑
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pIdx === visibleProds.length - 1}
                            onClick={() => moveProductOrder(p.id, 1, visibleIds)}
                            title="Đưa xuống sau"
                          >
                            ↓
                          </Button>
                        </>
                      )}
                      {compactCards && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setExpandedCards((prev) => ({ ...prev, [p.id]: !prev[p.id] }))}
                        >
                          {expandedCards[p.id] ? "Thu gọn" : "Chi tiết"}
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => handleCheckStock(p.sku_key)}>
                        Check tồn
                      </Button>
                      <Button size="sm" variant="primary" onClick={() => openEditProductModal(p)}>
                        Chỉnh nguồn / Sửa
                      </Button>
                      {!isCardCompact && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setSelectedProductId(p.id);
                              setTab("stock");
                            }}
                          >
                            Kho tay
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setCostHistorySearch(p.sku_key);
                              setCostChannelFilter("all");
                              setCostShopFilter("all");
                              setCostPage(1);
                              setOrdersSubTab("cost_history");
                              setTab("orders");
                            }}
                            title="Xem lịch sử giá thu vào và tổng tiền nhập của riêng sản phẩm này"
                          >
                            Lịch sử nhập ({skuImportTotalQty})
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              const clonedRules = Array.isArray(p.source_priority) ? p.source_priority : [{ type: "manual" }];
                              setProdForm({
                                id: "",
                                name: `${p.name} (Nick 2)`,
                                sku_key: makeSlugSku(p.sku_key),
                                category: p.category || "",
                                selling_price: p.selling_price || 0,
                                routing_mode: p.routing_mode || "priority",
                                max_import_price: Number(p.max_import_price || 0) > 0 ? Number(p.max_import_price) : "",
                                datammo_product_id: "",
                                datammo_variant_id: "",
                                datammo_channel: "",
                                response_format: p.response_format || "taphoammo",
                                sourceRules: clonedRules,
                                sourceRulesJson: JSON.stringify(clonedRules, null, 2),
                              });
                              setShowAdvancedProd(false);
                              setShowJsonEditor(false);
                              setPickerSupId("manual");
                              setShowProdModal(true);
                            }}
                            title="Nhân bản bộ shop lấy hàng này sang nick DataMMO khác"
                          >
                            Nhân bản
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleToggleProductActive(p)}
                          >
                            {p.active ? "Tắt" : "Bật"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => toggleHideProductCard(p.id)}
                            title={isHiddenView ? "Hiện lại sản phẩm lên danh sách chính" : "Tạm ẩn card này cho gọn màn hình"}
                          >
                            {isHiddenView ? "Hiện lại" : "Ẩn"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              openConfirmDelete({
                                title: "Xác nhận xóa sản phẩm",
                                message: `Bạn có chắc muốn xóa sản phẩm "${p.name}" (key: ${p.sku_key})? Kho thủ công của sản phẩm này cũng sẽ bị xóa.`,
                                onConfirm: async () => {
                                  await fetch(`/api/reseller/products?id=${encodeURIComponent(p.id)}`, { method: "DELETE" });
                                  await loadAll();
                                },
                              })
                            }
                          >
                            Xóa
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {!isCardCompact && ruleList.length > 0 && (() => {
                    const shopGroups = groupRulesByShop(ruleList);
                    let shopBadgeNo = 0;
                    return (
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {shopGroups.map((grp) => {
                          const allDisabled = grp.items.every(({ rule }) => rule?.disabled === true || rule?.enabled === false);
                          const labelPrefix = grp.isManual ? "Thủ công" : `Shop #${++shopBadgeNo}`;
                          const activeCount = grp.items.filter(({ rule }) => !(rule?.disabled === true || rule?.enabled === false)).length;
                          const caps = grp.items.map(({ rule }) => Number(rule?.maxPrice || 0)).filter((v) => v > 0);
                          return (
                            <span
                              key={`${p.id}_grp_${grp.key}`}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-border bg-sidebar/60 ${
                                allDisabled ? "opacity-55 border-dashed" : ""
                              }`}
                            >
                              <b>{labelPrefix}</b>
                              <span className={allDisabled ? "line-through" : ""}>
                                {grp.isManual ? "Kho thủ công" : grp.shopName}
                                {!grp.isManual && grp.items.length > 1 ? ` (${activeCount}/${grp.items.length} mã · rẻ nhất trước)` : ""}
                              </span>
                              {caps.length > 0 && (
                                <span className="text-amber-400">(≤ {Math.min(...caps).toLocaleString("vi-VN")}đ)</span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleToggleCardShopGroup(p, grp.key)}
                                title={allDisabled ? "Bật lại shop này" : "Tạm tắt cả shop này mà không xóa"}
                                className={`ml-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium border ${
                                  allDisabled
                                    ? "border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                                    : "border-green-500/30 text-green-400 hover:bg-green-500/10"
                                }`}
                              >
                                {allDisabled ? "Đang tắt · Bật" : "Bật"}
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    );
                  })()}

                  {check && (
                    <div className="text-xs p-2 rounded bg-sidebar/60 border border-border space-y-1">
                      <div>
                        Tổng tồn gửi DataMMO: <b className="text-green-500">{check.stock}</b>
                      </div>
                      {check.allExternalOverPrice && (
                        <div className="text-[11px] text-amber-400 font-medium">
                          ⚠️ Tất cả shop ngoài đều vượt giá trần — đã tự đưa tồn các shop về 0 và gửi cảnh báo Telegram.
                        </div>
                      )}
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-text-muted">
                        {(check.breakdown || []).map((b, bIdx) => (
                          <span key={`${p.id}_chk_${bIdx}`}>
                            <b>{b.supplierName}</b>: <b className="text-text-primary">{b.stock}</b>
                            {b.unitPrice > 0 && ` (${Number(b.unitPrice).toLocaleString("vi-VN")}đ)`}
                            {b.disabled && <span className="text-text-muted"> (Đang tạm tắt)</span>}
                            {b.overMaxPrice && (
                              <span className="text-red-400">
                                {" "}
                                (shop còn {b.rawStock}, vượt trần {Number(b.maxPrice || 0).toLocaleString("vi-VN")}đ)
                              </span>
                            )}
                            {b.cappedByBalance && !b.overMaxPrice && (
                              <span className="text-amber-500">
                                {" "}
                                (shop còn {b.rawStock}, ví {b.sharedWalletDepleted ? "còn lại " : ""}{Number(b.balance ?? 0).toLocaleString("vi-VN")}/{Number(b.unitPrice ?? 0).toLocaleString("vi-VN")} {b.currency || ""})
                              </span>
                            )}
                            {b.error && !b.overMaxPrice && !b.disabled ? <span className="text-red-500"> ({b.error})</span> : ""}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {!isCardCompact && !hideUrls && (
                    <div className="space-y-1.5 text-xs pt-1 border-t border-border/40">
                      <div className="flex items-center gap-2">
                        <span className="w-32 shrink-0 text-text-muted">URL Tồn kho:</span>
                        <Input value={stockUrl} readOnly className="flex-1 font-mono text-[11px]" />
                        <Button size="sm" variant="secondary" onClick={() => copy(stockUrl, `stk_${p.id}`)}>
                          {copied === `stk_${p.id}` ? "Đã chép" : "Copy"}
                        </Button>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-32 shrink-0 text-text-muted">URL Mua hàng:</span>
                        <Input value={buyUrl} readOnly className="flex-1 font-mono text-[11px]" />
                        <Button size="sm" variant="secondary" onClick={() => copy(buyUrl, `buy_${p.id}`)}>
                          {copied === `buy_${p.id}` ? "Đã chép" : "Copy"}
                        </Button>
                      </div>
                    </div>
                  )}
                </Card>
              );
            };

            return (
              <div className="space-y-4">
                {visibleProds.length === 0 ? (
                  <Card className="p-6 text-center text-sm text-text-muted">
                    Không có sản phẩm nào đang hiển thị khớp bộ lọc.
                  </Card>
                ) : (
                  <>
                    <div className={`grid gap-4 ${compactCards ? "grid-cols-1" : "grid-cols-1 xl:grid-cols-2"}`}>
                      {pagedProds.map((p) => renderProductCard(p, visibleIds.indexOf(p.id), false))}
                    </div>
                    {(!isProdAll || visibleProds.length > 10) && (
                      <PaginationBar
                        total={visibleProds.length}
                        page={safeProdPage}
                        pageSize={prodPageSize}
                        onPageChange={setProdPage}
                        onPageSizeChange={setProdPageSize}
                        pageSizeOptions={[10, 20, 50]}
                        unitLabel="sản phẩm"
                        allowAll
                      />
                    )}
                  </>
                )}

                {hiddenList.length > 0 && (
                  <div className="border-t border-border/50 pt-3 space-y-3">
                    <button
                      type="button"
                      onClick={() => setShowHiddenSection((v) => !v)}
                      className="text-xs text-text-muted hover:text-text-primary underline"
                    >
                      {showHiddenSection
                        ? `▾ Ẩn nhóm sản phẩm đã giấu (${hiddenList.length})`
                        : `▸ Có ${hiddenList.length} sản phẩm đang tạm ẩn — bấm để xem hoặc hiện lại`}
                    </button>
                    {showHiddenSection && (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 opacity-80">
                        {hiddenList.map((p, idx) => renderProductCard(p, idx, true))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* TAB 2: MANUAL STOCK */}
      {tab === "stock" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="p-4 space-y-3">
            <h2 className="font-semibold">Nạp kho thủ công</h2>
            <div>
              <label className="block text-xs font-medium mb-1">Chọn sản phẩm</label>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku_key}) — tồn: {p.manual_stock}
                  </option>
                ))}
              </select>
            </div>
            <form onSubmit={handleAddStock} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Danh sách hàng (mỗi dòng 1 item)</label>
                <textarea
                  rows={8}
                  value={stockText}
                  onChange={(e) => setStockText(e.target.value)}
                  placeholder={"email1@domain.com|pass1|2fa\nck-key-123\nnội dung bất kỳ..."}
                  className="w-full rounded-lg border border-border bg-bg-secondary p-2 font-mono text-xs"
                />
              </div>
              <Button type="submit" fullWidth disabled={!selectedProductId || !stockText.trim()}>
                Nạp vào kho
              </Button>
            </form>
          </Card>

          <Card className="p-4 lg:col-span-2 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold">Danh sách dòng hàng ({stockItems.length} hiển thị)</h2>
                <p className="text-xs text-text-muted">
                  Chưa bán (available): <b className="text-green-500">{stockSummary.available.toLocaleString("vi-VN")}</b> ·{" "}
                  Đã bán (sold): <b>{stockSummary.sold.toLocaleString("vi-VN")}</b> ·{" "}
                  Tổng: <b>{stockSummary.total.toLocaleString("vi-VN")}</b>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "available", label: `Chưa bán (${stockSummary.available})` },
                  { id: "sold", label: `Đã bán (${stockSummary.sold})` },
                  { id: "all", label: "Tất cả" },
                ].map((f) => (
                  <Button
                    key={f.id}
                    size="sm"
                    variant={stockStatusFilter === f.id ? "primary" : "ghost"}
                    onClick={() => {
                      setStockStatusFilter(f.id);
                      loadStock(selectedProductId, f.id);
                    }}
                  >
                    {f.label}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" onClick={() => loadStock(selectedProductId, stockStatusFilter)}>
                  Tải lại
                </Button>
              </div>
            </div>

            {selectedProductId && stockSummary.total > 0 && (
              <div className="p-2.5 rounded-lg border border-border bg-sidebar/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={stockSummary.available === 0}
                    onClick={() =>
                      openConfirmDelete({
                        title: "Xóa toàn bộ hàng CHƯA BÁN",
                        message: `Bạn có chắc muốn xóa sạch ${stockSummary.available.toLocaleString("vi-VN")} dòng chưa bán (available)? Lịch sử các dòng đã bán (sold) vẫn được giữ nguyên.`,
                        onConfirm: async () => {
                          const r = await fetch(`/api/reseller/stock?product_id=${encodeURIComponent(selectedProductId)}&mode=available`, { method: "DELETE" });
                          const d = await r.json();
                          setStatusMsg(`Đã xóa nhanh ${Number(d.deleted || 0).toLocaleString("vi-VN")} dòng chưa bán.`);
                          await Promise.all([loadStock(selectedProductId, stockStatusFilter), loadAll()]);
                        },
                      })
                    }
                  >
                    Xóa hết chưa bán ({stockSummary.available})
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={stockSummary.sold === 0}
                    onClick={() =>
                      openConfirmDelete({
                        title: "Dọn các dòng ĐÃ BÁN",
                        message: `Xóa ${stockSummary.sold.toLocaleString("vi-VN")} dòng trạng thái sold khỏi danh sách kho (không ảnh hưởng lịch sử đơn hàng)?`,
                        onConfirm: async () => {
                          const r = await fetch(`/api/reseller/stock?product_id=${encodeURIComponent(selectedProductId)}&mode=sold`, { method: "DELETE" });
                          const d = await r.json();
                          setStatusMsg(`Đã dọn ${Number(d.deleted || 0).toLocaleString("vi-VN")} dòng đã bán.`);
                          await Promise.all([loadStock(selectedProductId, stockStatusFilter), loadAll()]);
                        },
                      })
                    }
                  >
                    Dọn đã bán ({stockSummary.sold})
                  </Button>
                </div>

                {stockSummary.available > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Input
                      type="number"
                      min={1}
                      value={trimStockQty}
                      onChange={(e) => setTrimStockQty(e.target.value)}
                      placeholder="Nhập số N..."
                      className="w-28 text-xs"
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!Number(trimStockQty)}
                      onClick={() => {
                        const n = Math.max(1, parseInt(trimStockQty, 10) || 0);
                        openConfirmDelete({
                          title: `Xóa ${n.toLocaleString("vi-VN")} dòng mới nạp nhất`,
                          message: `Xác nhận xóa ${n.toLocaleString("vi-VN")} dòng available mới thêm gần nhất?`,
                          onConfirm: async () => {
                            const r = await fetch(`/api/reseller/stock?product_id=${encodeURIComponent(selectedProductId)}&mode=trim_last&count=${n}`, { method: "DELETE" });
                            const d = await r.json();
                            setTrimStockQty("");
                            setStatusMsg(`Đã xóa ${Number(d.deleted || 0).toLocaleString("vi-VN")} dòng mới nhất.`);
                            await Promise.all([loadStock(selectedProductId, stockStatusFilter), loadAll()]);
                          },
                        });
                      }}
                    >
                      Xóa N dòng mới nhất
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={trimStockQty === "" || Number(trimStockQty) < 0}
                      onClick={() => {
                        const n = Math.max(0, parseInt(trimStockQty, 10) || 0);
                        openConfirmDelete({
                          title: `Chỉ giữ lại ${n.toLocaleString("vi-VN")} dòng chưa bán`,
                          message: `Giữ lại đúng ${n.toLocaleString("vi-VN")} dòng cũ nhất và xóa toàn bộ phần dư còn lại?`,
                          onConfirm: async () => {
                            const r = await fetch(`/api/reseller/stock?product_id=${encodeURIComponent(selectedProductId)}&mode=keep_first&count=${n}`, { method: "DELETE" });
                            const d = await r.json();
                            setTrimStockQty("");
                            setStatusMsg(`Đã giữ lại ${n.toLocaleString("vi-VN")} dòng và xóa ${Number(d.deleted || 0).toLocaleString("vi-VN")} dòng dư.`);
                            await Promise.all([loadStock(selectedProductId, stockStatusFilter), loadAll()]);
                          },
                        });
                      }}
                    >
                      Giữ lại N dòng
                    </Button>
                  </div>
                )}
              </div>
            )}

            {(() => {
              const sKw = stockSearch.trim().toLowerCase();
              const filteredStock = sKw
                ? stockItems.filter(
                    (it) =>
                      String(it.content || "").toLowerCase().includes(sKw) ||
                      String(it.order_id || "").toLowerCase().includes(sKw)
                  )
                : stockItems;
              const sTotalPages = Math.max(1, Math.ceil(filteredStock.length / stockPageSize));
              const sSafePage = Math.min(Math.max(1, stockPage), sTotalPages);
              const pagedStock = filteredStock.slice((sSafePage - 1) * stockPageSize, sSafePage * stockPageSize);
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Input
                      value={stockSearch}
                      onChange={(e) => {
                        setStockSearch(e.target.value);
                        setStockPage(1);
                      }}
                      placeholder="Tìm nhanh nội dung hàng hoặc mã đơn..."
                      className="w-72 text-xs"
                    />
                    <span className="text-xs text-text-muted">
                      Khớp bộ lọc: <b>{filteredStock.length}</b> dòng
                    </span>
                  </div>
                  <div className="space-y-2 max-h-[500px] overflow-y-auto">
                    {pagedStock.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 p-2 rounded border border-border text-xs">
                        <div className="min-w-0 flex-1">
                          <Badge variant={item.status === "available" ? "success" : "default"} className="mr-2">
                            {item.status}
                          </Badge>
                          <code className="break-all">{item.content}</code>
                          {item.order_id && <span className="ml-2 text-text-muted">({item.order_id})</span>}
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            openConfirmDelete({
                              title: "Xác nhận xóa dòng kho",
                              message: `Bạn có chắc muốn xóa dòng kho "${String(item.content || "").slice(0, 60)}"?`,
                              onConfirm: async () => {
                                await fetch(`/api/reseller/stock?id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
                                await loadStock(selectedProductId);
                                await loadAll();
                              },
                            })
                          }
                        >
                          Xóa
                        </Button>
                      </div>
                    ))}
                    {filteredStock.length === 0 && <p className="text-sm text-text-muted">Không có dòng nào phù hợp.</p>}
                  </div>
                  <PaginationBar
                    total={filteredStock.length}
                    page={sSafePage}
                    pageSize={stockPageSize}
                    onPageChange={setStockPage}
                    onPageSizeChange={setStockPageSize}
                    pageSizeOptions={[20, 50, 100]}
                    unitLabel="dòng kho"
                  />
                </>
              );
            })()}
          </Card>
        </div>
      )}

      {/* TAB 3: SUPPLIERS (Only sourcing shops) */}
      {tab === "suppliers" && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="font-semibold text-sm">Các shop nguồn lấy hàng &amp; Số dư ví</div>
              {allBalances && (
                <div className="flex flex-wrap gap-2 text-xs pt-1">
                  {allBalances.map((b) => (
                    <Badge key={b.id} variant={b.ok ? "success" : "error"}>
                      {b.name}: {b.ok ? `${Number(b.balance ?? 0).toLocaleString("vi-VN")} ${b.currency || ""}` : b.error}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={handleLoadAllSourceProducts}>
                Tìm nhanh SP từ tất cả shop
              </Button>
              <Button size="sm" variant="secondary" onClick={handleCheckAllBalances}>
                Kiểm tra tất cả số dư
              </Button>
            </div>
          </Card>

          {allSourceProducts && (
            <Card className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-sm">Kho hàng từ các shop đã kết nối</h3>
                <div className="flex flex-wrap items-center gap-2">
                  {products.length > 0 && (
                    <select
                      value={quickAttachTarget}
                      onChange={(e) => setQuickAttachTarget(e.target.value)}
                      className="rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                    >
                      <option value="">-- Chọn SP DataMMO để ghép thêm nguồn --</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          Ghép vào: {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={onlyInStockAll}
                      onChange={(e) => setOnlyInStockAll(e.target.checked)}
                    />
                    Chỉ hiện còn hàng
                  </label>
                  <Input
                    value={sourceFilter}
                    onChange={(e) => setSourceFilter(e.target.value)}
                    placeholder="Tìm tên SP hoặc mã..."
                    className="w-52 text-xs"
                  />
                </div>
              </div>
              <div className="space-y-3 max-h-96 overflow-y-auto">
                {allSourceProducts.map((src) => (
                  <div key={src.supplierId} className="space-y-1 border-t border-border/50 pt-2">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <span>{src.supplierName}</span>
                      <Badge>{src.type}</Badge>
                      {!src.ok && <span className="text-red-500 font-normal">({src.error})</span>}
                    </div>
                    {renderCatalogRows(src.supplierId, src.supplierName, src.type, src.products, sourceFilter, onlyInStockAll)}
                  </div>
                ))}
              </div>
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="p-4">
              <h2 className="font-semibold mb-2">Thêm shop nguồn lấy hàng</h2>
              <div className="flex flex-wrap gap-1.5 mb-3">
                {[
                  { type: "canboso", label: "+ Canboso", name: "Canboso" },
                  { type: "dmobot", label: "+ Dmobot", name: "Dmobot" },
                  { type: "tuansieure", label: "+ TuanSieuRe", name: "TuanSieuRe" },
                  { type: "http_generic", label: "+ HTTP Khác", name: "Shop HTTP" },
                ].map((preset) => (
                  <Button
                    key={preset.type}
                    size="sm"
                    type="button"
                    variant={supForm.type === preset.type ? "primary" : "secondary"}
                    onClick={() => setSupForm((f) => ({ ...f, type: preset.type, name: preset.name }))}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
              <form onSubmit={handleAddSupplier} className="space-y-3">
                <Input
                  label="Tên gợi nhớ"
                  value={supForm.name}
                  onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
                  placeholder="VD: Canboso / Dmobot / TuanSieuRe"
                />
                <div>
                  <label className="block text-xs font-medium mb-1">Loại API Shop</label>
                  <select
                    value={supForm.type}
                    onChange={(e) => setSupForm({ ...supForm, type: e.target.value })}
                    className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm"
                  >
                    <option value="canboso">Canboso Buyer API (canboso.com)</option>
                    <option value="dmobot">Dmobot Partner API (apiv2.dmobot.store)</option>
                    <option value="tuansieure">TuanSieuRe Partner API (tuansieure.online)</option>
                    <option value="http_generic">HTTP / JSON Tùy chỉnh (Mở rộng web mới)</option>
                  </select>
                </div>

                <Input
                  label="Base URL (để trống dùng mặc định)"
                  value={supForm.baseUrl}
                  onChange={(e) => setSupForm({ ...supForm, baseUrl: e.target.value })}
                  placeholder={
                    supForm.type === "canboso" ? "https://canboso.com"
                      : supForm.type === "dmobot" ? "https://apiv2.dmobot.store"
                        : supForm.type === "tuansieure" ? "https://tuansieure.online"
                          : "https://..."
                  }
                />

                {supForm.type === "canboso" && (
                  <>
                    <Input
                      label="Canboso Buyer Key (tgb_...)"
                      type="password"
                      value={supForm.apiKey}
                      onChange={(e) => setSupForm({ ...supForm, apiKey: e.target.value })}
                      required
                    />
                    <p className="text-[11px] text-text-muted">
                      Lấy key từ bot Telegram của shop · Tài liệu: <code>canboso.com/api/swagger/</code>
                    </p>
                  </>
                )}

                {supForm.type === "tuansieure" && (
                  <>
                    <Input
                      label="TuanSieuRe API ID (Partner API Key)"
                      type="password"
                      value={supForm.apiKey}
                      onChange={(e) => setSupForm({ ...supForm, apiKey: e.target.value })}
                      required
                    />
                    <p className="text-[11px] text-text-muted">
                      Mở bot Telegram shop gửi <code>/api</code> để lấy API ID · Tài liệu: <code>tuansieure.online/api/tele-guide</code>
                    </p>
                  </>
                )}

                {supForm.type === "dmobot" && (
                  <>
                    <Input
                      label="X-Tele-API-ID"
                      value={supForm.apiId}
                      onChange={(e) => setSupForm({ ...supForm, apiId: e.target.value })}
                      required
                    />
                    <Input
                      label="API Secret (ký HMAC-SHA256)"
                      type="password"
                      value={supForm.apiSecret}
                      onChange={(e) => setSupForm({ ...supForm, apiSecret: e.target.value })}
                      required
                    />
                    <p className="text-[11px] text-text-muted">
                      Mở <code>@DMOshop_bot</code> gửi <code>/api</code> để tạo API ID &amp; Secret.
                    </p>
                  </>
                )}

                {supForm.type === "http_generic" && (
                  <>
                    <Input
                      label="Stock URL Template"
                      value={supForm.stockUrl}
                      onChange={(e) => setSupForm({ ...supForm, stockUrl: e.target.value })}
                      placeholder="https://site.com/api/stock?id={product_id}&key={apiKey}"
                    />
                    <Input
                      label="Buy URL Template"
                      value={supForm.buyUrl}
                      onChange={(e) => setSupForm({ ...supForm, buyUrl: e.target.value })}
                      placeholder="https://site.com/api/buy?id={product_id}&qty={quantity}&order_id={order_id}"
                    />
                    <Input
                      label="API Key (tùy chọn)"
                      type="password"
                      value={supForm.apiKey}
                      onChange={(e) => setSupForm({ ...supForm, apiKey: e.target.value })}
                    />
                  </>
                )}

                <Button type="submit" fullWidth>Lưu shop nguồn</Button>
              </form>
            </Card>

            <div className="lg:col-span-2 space-y-4">
              {sourcingSuppliers.map((s) => {
                const testRes = supTestResult[s.id];
                const cat = supCatalog[s.id];
                const ordRes = supOrders[s.id];
                const depRes = supDeposit[s.id];
                const kw = supSearchById[s.id] || "";
                const onlyInStock = supOnlyInStockById[s.id] ?? true;
                return (
                  <Card key={s.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{s.name}</span>
                        <Badge>{s.type}</Badge>
                        {testRes?.ok && (
                          <Badge variant="success">
                            Số dư: {Number(testRes.balance ?? 0).toLocaleString("vi-VN")} {testRes.currency || "VND"}
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => handleTestSupplier(s.id)}>
                          Test / Số dư
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => handleLoadSupplierProducts(s.id)}>
                          Xem SP nguồn
                        </Button>
                        {(s.type === "canboso" || s.type === "dmobot" || s.type === "tuansieure") && (
                          <Button size="sm" variant="ghost" onClick={() => handleLoadSupplierOrders(s.id)}>
                            Đơn nguồn
                          </Button>
                        )}
                        {s.type === "dmobot" && (
                          <Button size="sm" variant="ghost" onClick={() => handleLoadSupplierDeposit(s.id)}>
                            Nạp tiền
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            openConfirmDelete({
                              title: "Xác nhận xóa shop nguồn",
                              message: `Bạn có chắc muốn xóa shop "${s.name}" (${ADAPTER_LABELS[s.type] || s.type})? Các sản phẩm đang lấy hàng từ shop này sẽ không mua được nữa.`,
                              onConfirm: async () => {
                                await fetch(`/api/reseller/suppliers?id=${encodeURIComponent(s.id)}`, { method: "DELETE" });
                                await loadAll();
                              },
                            })
                          }
                        >
                          Xóa
                        </Button>
                      </div>
                    </div>

                    {testRes && (
                      <div className="text-xs px-3 py-2 rounded bg-sidebar border border-border flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {testRes.ok
                            ? `✅ Kết nối OK · Ví hiện tại: ${Number(testRes.balance ?? 0).toLocaleString("vi-VN")} ${testRes.currency || ""}`
                            : `❌ Lỗi: ${testRes.error}`}
                        </span>
                        {testRes.raw && (
                          <button
                            type="button"
                            className="text-[11px] text-primary hover:underline"
                            onClick={() => setSupRawVisible((prev) => ({ ...prev, [s.id]: !prev[s.id] }))}
                          >
                            {supRawVisible[s.id] ? "Ẩn JSON" : "Xem JSON"}
                          </button>
                        )}
                        {supRawVisible[s.id] && testRes.raw && (
                          <pre className="w-full text-[11px] text-text-muted overflow-x-auto pt-1 border-t border-border/40">
                            {JSON.stringify(testRes.raw, null, 2)}
                          </pre>
                        )}
                      </div>
                    )}

                    {ordRes && (
                      <div className="text-xs p-2 rounded bg-sidebar/50 border border-border max-h-48 overflow-y-auto space-y-1">
                        {!ordRes.ok ? (
                          <span className="text-red-500">Lỗi tải đơn nguồn: {ordRes.error}</span>
                        ) : (ordRes.orders || []).length === 0 ? (
                          <span className="text-text-muted">Chưa có đơn nào trên nguồn này.</span>
                        ) : (
                          <pre className="text-[11px] overflow-x-auto">{JSON.stringify(ordRes.orders, null, 2)}</pre>
                        )}
                      </div>
                    )}

                    {depRes && (
                      <div className="text-xs p-2 rounded bg-sidebar/50 border border-border">
                        {depRes.ok ? (
                          <pre className="text-[11px] overflow-x-auto">{JSON.stringify(depRes.data, null, 2)}</pre>
                        ) : (
                          <span className="text-red-500">Lỗi lấy thông tin nạp: {depRes.error}</span>
                        )}
                      </div>
                    )}

                    {cat && (
                      <div className="p-2.5 rounded bg-sidebar/50 border border-border space-y-2">
                        {!cat.ok ? (
                          <span className="text-xs text-red-500">Lỗi tải sản phẩm: {cat.error}</span>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-border/40">
                              <div className="flex flex-wrap items-center gap-2">
                                <Input
                                  value={kw}
                                  onChange={(e) => setSupSearchById((p) => ({ ...p, [s.id]: e.target.value }))}
                                  placeholder="Tìm nhanh tên SP..."
                                  className="w-52 text-xs"
                                />
                                <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={onlyInStock}
                                    onChange={(e) => setSupOnlyInStockById((p) => ({ ...p, [s.id]: e.target.checked }))}
                                  />
                                  Chỉ hiện còn hàng
                                </label>
                              </div>
                              {products.length > 0 && (
                                <select
                                  value={quickAttachTarget}
                                  onChange={(e) => setQuickAttachTarget(e.target.value)}
                                  className="rounded-lg border border-border bg-bg-secondary px-2 py-1 text-xs"
                                >
                                  <option value="">-- Chọn SP để ghép thêm --</option>
                                  {products.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      Ghép vào: {p.name}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                            <div className="max-h-72 overflow-y-auto space-y-0.5">
                              {renderCatalogRows(s.id, s.name, s.type, cat.products, kw, onlyInStock)}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </Card>
                );
              })}
              {sourcingSuppliers.length === 0 && (
                <Card className="p-6 text-center text-sm text-text-muted">
                  Chưa thêm shop nguồn hàng nào. Chọn <b>+ Canboso</b>, <b>+ Dmobot</b> hoặc <b>+ TuanSieuRe</b> bên trái để thêm.
                </Card>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: COMPACT ORDERS + PURCHASE COST HISTORY */}
      {tab === "orders" && (() => {
        const prodById = new Map(products.map((p) => [p.id, p]));
        const prodBySku = new Map(products.map((p) => [p.sku_key, p]));
        const resolveSellingChannel = (o) => {
          const direct = String(o.meta?.datammoChannel || "").trim();
          if (direct) return direct;
          const prod = prodById.get(o.product_id) || prodBySku.get(o.sku_key);
          return String(prod?.datammo_channel || "").trim();
        };

        const knownSellingChannels = Array.from(
          new Set([
            ...datammoAccounts.map((a) => String(a.username || a.name || "").trim()).filter(Boolean),
            ...products.map((p) => String(p.datammo_channel || "").trim()).filter(Boolean),
            ...orders.map((o) => resolveSellingChannel(o)).filter(Boolean),
          ])
        );

        return (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={ordersSubTab === "orders" ? "primary" : "ghost"}
                onClick={() => setOrdersSubTab("orders")}
              >
                Lịch sử đơn hàng ({orders.length})
              </Button>
              <Button
                size="sm"
                variant={ordersSubTab === "cost_history" ? "primary" : "ghost"}
                onClick={() => setOrdersSubTab("cost_history")}
              >
                Lịch sử giá thu vào
              </Button>
            </div>
            <Button size="sm" variant="ghost" onClick={loadAll}>Tải lại</Button>
          </div>

          {ordersSubTab === "cost_history" ? (() => {
            const kw = costHistorySearch.trim().toLowerCase();
            const nowMs = Date.now();
            const todayStart = new Date();
            todayStart.setHours(0, 0, 0, 0);
            const rows = [];
            orders.forEach((o) => {
              const createdMs = o.created_at ? new Date(o.created_at).getTime() : 0;
              if (costDateFilter === "today" && createdMs < todayStart.getTime()) return;
              if (costDateFilter === "7d" && createdMs < nowMs - 7 * 86400_000) return;
              if (costDateFilter === "30d" && createdMs < nowMs - 30 * 86400_000) return;
              const sellingChannel = resolveSellingChannel(o);
              const chunks = Array.isArray(o.meta?.costBreakdown) ? o.meta.costBreakdown : [];
              if (chunks.length > 0) {
                chunks.forEach((c, cIdx) => {
                  rows.push({
                    key: `${o.id}_c_${cIdx}`,
                    created_at: o.created_at,
                    external_order_id: o.external_order_id,
                    status: o.status,
                    sku_key: o.sku_key,
                    datammoChannel: sellingChannel,
                    supplierName: c.supplierName || "manual",
                    productName: c.productName || c.productId || "",
                    quantity: Number(c.quantity || 1),
                    unitPrice: Number(c.unitPrice || 0),
                    totalCost: Number(c.totalCost || 0),
                  });
                });
              } else if (o.cost_amount > 0 || o.status === "completed") {
                const qtyNum = Math.max(1, Number(o.quantity || 1));
                const tot = Number(o.cost_amount || 0);
                rows.push({
                  key: `${o.id}_legacy`,
                  created_at: o.created_at,
                  external_order_id: o.external_order_id,
                  status: o.status,
                  sku_key: o.sku_key,
                  datammoChannel: sellingChannel,
                  supplierName: o.supplier_type || "-",
                  productName: "",
                  quantity: qtyNum,
                  unitPrice: Math.round(tot / qtyNum),
                  totalCost: tot,
                });
              }
            });

            const availableShops = Array.from(
              new Set([
                ...sourcingSuppliers.map((s) => s.name).filter(Boolean),
                ...rows.map((r) => r.supplierName).filter(Boolean),
              ])
            );
            const availableChannels = Array.from(
              new Set([
                ...knownSellingChannels,
                ...rows.map((r) => r.datammoChannel).filter(Boolean),
              ])
            );

            // Compute breakdown BEFORE channel/shop filter so user can always click any shop or DataMMO acc pill quickly
            const baseSearched = rows.filter((r) => {
              if (!kw) return true;
              return (
                String(r.sku_key || "").toLowerCase().includes(kw) ||
                String(r.supplierName || "").toLowerCase().includes(kw) ||
                String(r.datammoChannel || "").toLowerCase().includes(kw) ||
                String(r.productName || "").toLowerCase().includes(kw) ||
                String(r.external_order_id || "").toLowerCase().includes(kw)
              );
            });

            const filtered = baseSearched.filter((r) => {
              if (costChannelFilter === "__shared__" && r.datammoChannel) return false;
              if (costChannelFilter !== "all" && costChannelFilter !== "__shared__" && r.datammoChannel !== costChannelFilter) return false;
              if (costShopFilter !== "all" && r.supplierName !== costShopFilter) return false;
              return true;
            });

            const sumQty = filtered.reduce((s, r) => s + r.quantity, 0);
            const sumCost = filtered.reduce((s, r) => s + r.totalCost, 0);
            const avgUnit = sumQty > 0 ? Math.round(sumCost / sumQty) : 0;

            const byChannelSummary = new Map();
            const byShopSummary = new Map();
            baseSearched.forEach((r) => {
              const matchesShop = costShopFilter === "all" || r.supplierName === costShopFilter;
              if (matchesShop) {
                const chKey = r.datammoChannel || "__shared__";
                const prevCh = byChannelSummary.get(chKey) || { qty: 0, cost: 0 };
                byChannelSummary.set(chKey, { qty: prevCh.qty + r.quantity, cost: prevCh.cost + r.totalCost });
              }

              const matchesChannel =
                costChannelFilter === "all" ||
                (costChannelFilter === "__shared__" ? !r.datammoChannel : r.datammoChannel === costChannelFilter);
              if (matchesChannel) {
                const shKey = r.supplierName || "-";
                const prevSh = byShopSummary.get(shKey) || { qty: 0, cost: 0 };
                byShopSummary.set(shKey, { qty: prevSh.qty + r.quantity, cost: prevSh.cost + r.totalCost });
              }
            });

            const costTotalPages = Math.max(1, Math.ceil(filtered.length / costPageSize));
            const costSafePage = Math.min(Math.max(1, costPage), costTotalPages);
            const pagedCostRows = filtered.slice((costSafePage - 1) * costPageSize, costSafePage * costPageSize);

            return (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={costHistorySearch}
                      onChange={(e) => {
                        setCostHistorySearch(e.target.value);
                        setCostPage(1);
                      }}
                      placeholder="Tìm SKU, acc DataMMO, shop nguồn, mã đơn..."
                      className="w-72 text-xs"
                    />
                    {[
                      { id: "all", label: "Tất cả" },
                      { id: "today", label: "Hôm nay" },
                      { id: "7d", label: "7 ngày" },
                      { id: "30d", label: "30 ngày" },
                    ].map((df) => (
                      <Button
                        key={df.id}
                        size="sm"
                        variant={costDateFilter === df.id ? "primary" : "ghost"}
                        onClick={() => {
                          setCostDateFilter(df.id);
                          setCostPage(1);
                        }}
                      >
                        {df.label}
                      </Button>
                    ))}
                  </div>
                  <span className="text-xs text-text-muted">
                    <b>{filtered.length}</b> lượt thu hàng (chỉ ghi giá thu vào khi mua)
                  </span>
                </div>

                {/* Clear 2-axis quick filter: Sàn bán (Acc DataMMO) vs Shop mua vào */}
                <div className="p-2.5 rounded-lg border border-border bg-sidebar/30 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-text-muted font-medium min-w-[130px]">Sàn bán (Acc DataMMO):</span>
                    <Button
                      size="sm"
                      variant={costChannelFilter === "all" ? "primary" : "ghost"}
                      onClick={() => {
                        setCostChannelFilter("all");
                        setCostPage(1);
                      }}
                    >
                      Tất cả sàn
                    </Button>
                    {availableChannels.map((ch) => (
                      <Button
                        key={`flt_ch_${ch}`}
                        size="sm"
                        variant={costChannelFilter === ch ? "primary" : "secondary"}
                        onClick={() => {
                          setCostChannelFilter(costChannelFilter === ch ? "all" : ch);
                          setCostPage(1);
                        }}
                      >
                        {ch}
                      </Button>
                    ))}
                    <Button
                      size="sm"
                      variant={costChannelFilter === "__shared__" ? "primary" : "ghost"}
                      onClick={() => {
                        setCostChannelFilter(costChannelFilter === "__shared__" ? "all" : "__shared__");
                        setCostPage(1);
                      }}
                    >
                      Chưa gán acc
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-border/40">
                    <span className="text-text-muted font-medium min-w-[130px]">Shop mua vào (Nguồn):</span>
                    <Button
                      size="sm"
                      variant={costShopFilter === "all" ? "primary" : "ghost"}
                      onClick={() => {
                        setCostShopFilter("all");
                        setCostPage(1);
                      }}
                    >
                      Tất cả shop
                    </Button>
                    {availableShops.map((sh) => (
                      <Button
                        key={`flt_sh_${sh}`}
                        size="sm"
                        variant={costShopFilter === sh ? "primary" : "secondary"}
                        onClick={() => {
                          setCostShopFilter(costShopFilter === sh ? "all" : sh);
                          setCostPage(1);
                        }}
                      >
                        {sh}
                      </Button>
                    ))}
                    {(costChannelFilter !== "all" || costShopFilter !== "all" || costHistorySearch) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setCostChannelFilter("all");
                          setCostShopFilter("all");
                          setCostHistorySearch("");
                          setCostPage(1);
                        }}
                      >
                        Xóa lọc
                      </Button>
                    )}
                  </div>
                </div>

                {/* Totals + breakdown by DataMMO Selling Account AND by Sourcing Shop */}
                <div className="p-3 rounded-lg border border-border bg-sidebar/50 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        Tổng SL đã nhập: <b className="text-primary text-sm">{sumQty.toLocaleString("vi-VN")}</b> cái
                      </span>
                      <span>
                        Tổng tiền thu vào: <b className="text-amber-400 text-sm">{sumCost.toLocaleString("vi-VN")}đ</b>
                      </span>
                      <span>
                        Đơn giá TB: <b>{avgUnit.toLocaleString("vi-VN")}đ</b>/cái
                      </span>
                    </div>
                  </div>
                  {byChannelSummary.size > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-border/40">
                      <span className="text-[11px] text-text-muted">Theo acc bán DataMMO:</span>
                      {Array.from(byChannelSummary.entries()).map(([chKey, st]) => {
                        const label = chKey === "__shared__" ? "Chưa gán acc" : chKey;
                        const active = costChannelFilter === chKey;
                        return (
                          <button
                            key={`sum_ch_${chKey}`}
                            type="button"
                            onClick={() => {
                              setCostChannelFilter(active ? "all" : chKey);
                              setCostPage(1);
                            }}
                            className={`px-2 py-0.5 rounded border text-[11px] transition ${
                              active
                                ? "border-primary bg-primary/15 text-primary font-semibold"
                                : "border-border bg-bg-secondary hover:border-primary/50"
                            }`}
                          >
                            Sàn <b>{label}</b>: {st.qty} cái · <span className="text-amber-400">{st.cost.toLocaleString("vi-VN")}đ</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {byShopSummary.size > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-text-muted">Theo shop mua vào:</span>
                      {Array.from(byShopSummary.entries()).map(([sName, st]) => {
                        const active = costShopFilter === sName;
                        return (
                          <button
                            key={`sum_shop_${sName}`}
                            type="button"
                            onClick={() => {
                              setCostShopFilter(active ? "all" : sName);
                              setCostPage(1);
                            }}
                            className={`px-2 py-0.5 rounded border text-[11px] transition ${
                              active
                                ? "border-primary bg-primary/15 text-primary font-semibold"
                                : "border-border bg-bg-secondary hover:border-primary/50"
                            }`}
                          >
                            Mua <b>{sName}</b>: {st.qty} cái · <span className="text-amber-400">{st.cost.toLocaleString("vi-VN")}đ</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {filtered.length === 0 ? (
                  <p className="text-sm text-text-muted">Chưa có dữ liệu giá thu vào khớp bộ lọc.</p>
                ) : (
                  <>
                    <div className="overflow-x-auto border border-border rounded-lg">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-sidebar/70 text-text-muted border-b border-border">
                          <tr>
                            <th className="py-2 px-3">Thời gian</th>
                            <th className="py-2 px-3">Mã đơn</th>
                            <th className="py-2 px-3">Sàn bán (Acc DataMMO)</th>
                            <th className="py-2 px-3">SP bán (SKU)</th>
                            <th className="py-2 px-3">Shop mua vào &amp; Mã nguồn</th>
                            <th className="py-2 px-3 text-right">SL</th>
                            <th className="py-2 px-3 text-right">Giá thu / cái</th>
                            <th className="py-2 px-3 text-right">Tổng tiền thu</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/50">
                          {pagedCostRows.map((r) => (
                            <tr key={r.key} className="hover:bg-sidebar/30">
                              <td className="py-2 px-3 whitespace-nowrap text-text-muted">
                                {r.created_at ? new Date(r.created_at).toLocaleString("vi-VN") : "-"}
                              </td>
                              <td className="py-2 px-3 font-mono">{r.external_order_id}</td>
                              <td className="py-2 px-3">
                                {r.datammoChannel ? (
                                  <Badge variant="info">{r.datammoChannel}</Badge>
                                ) : (
                                  <span className="text-text-muted">Chưa gán acc</span>
                                )}
                              </td>
                              <td className="py-2 px-3 font-medium">{r.sku_key}</td>
                              <td className="py-2 px-3">
                                <b>{r.supplierName}</b>
                                {r.productName ? <span className="text-text-muted"> · {r.productName}</span> : null}
                              </td>
                              <td className="py-2 px-3 text-right font-mono">{r.quantity}</td>
                              <td className="py-2 px-3 text-right font-semibold text-amber-400">
                                {r.unitPrice.toLocaleString("vi-VN")}đ
                              </td>
                              <td className="py-2 px-3 text-right font-semibold">
                                {r.totalCost.toLocaleString("vi-VN")}đ
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <PaginationBar
                      total={filtered.length}
                      page={costSafePage}
                      pageSize={costPageSize}
                      onPageChange={setCostPage}
                      onPageSizeChange={setCostPageSize}
                      pageSizeOptions={[15, 20, 50, 100]}
                      unitLabel="lượt thu hàng"
                    />
                  </>
                )}
              </div>
            );
          })() : (() => {
            const oKw = orderSearch.trim().toLowerCase();
            const orderShops = Array.from(
              new Set([
                ...sourcingSuppliers.map((s) => s.name).filter(Boolean),
                ...orders.flatMap((o) => {
                  const chunks = Array.isArray(o.meta?.costBreakdown) ? o.meta.costBreakdown : [];
                  return chunks.length > 0
                    ? chunks.map((c) => c.supplierName).filter(Boolean)
                    : [o.supplier_type].filter(Boolean);
                }),
              ])
            );

            const filteredOrders = orders.filter((o) => {
              if (orderStatusFilter !== "all" && o.status !== orderStatusFilter) return false;
              const sellingCh = resolveSellingChannel(o);
              if (orderChannelFilter === "__shared__" && sellingCh) return false;
              if (orderChannelFilter !== "all" && orderChannelFilter !== "__shared__" && sellingCh !== orderChannelFilter) return false;
              if (orderShopFilter !== "all") {
                const chunks = Array.isArray(o.meta?.costBreakdown) ? o.meta.costBreakdown : [];
                const shopsInOrder = chunks.length > 0
                  ? chunks.map((c) => c.supplierName)
                  : [o.supplier_type];
                if (!shopsInOrder.includes(orderShopFilter)) return false;
              }
              if (!oKw) return true;
              const itemsStr = Array.isArray(o.delivered_items) ? o.delivered_items.join(" ") : "";
              return (
                String(o.external_order_id || "").toLowerCase().includes(oKw) ||
                String(o.sku_key || "").toLowerCase().includes(oKw) ||
                String(sellingCh).toLowerCase().includes(oKw) ||
                itemsStr.toLowerCase().includes(oKw)
              );
            });

            const ordTotalPages = Math.max(1, Math.ceil(filteredOrders.length / ordersPageSize));
            const ordSafePage = Math.min(Math.max(1, ordersPage), ordTotalPages);
            const pagedOrders = filteredOrders.slice((ordSafePage - 1) * ordersPageSize, ordSafePage * ordersPageSize);

            return (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/50 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={orderSearch}
                      onChange={(e) => {
                        setOrderSearch(e.target.value);
                        setOrdersPage(1);
                      }}
                      placeholder="Tìm mã đơn, SKU, acc bán, nội dung hàng..."
                      className="w-64 text-xs"
                    />
                    <select
                      value={orderStatusFilter}
                      onChange={(e) => {
                        setOrderStatusFilter(e.target.value);
                        setOrdersPage(1);
                      }}
                      className="rounded-lg border border-border bg-bg-secondary px-2 py-1.5 text-xs"
                    >
                      <option value="all">Mọi trạng thái</option>
                      <option value="completed">completed</option>
                      <option value="pending">pending</option>
                      <option value="failed">failed</option>
                    </select>
                    <select
                      value={orderChannelFilter}
                      onChange={(e) => {
                        setOrderChannelFilter(e.target.value);
                        setOrdersPage(1);
                      }}
                      className="rounded-lg border border-border bg-bg-secondary px-2 py-1.5 text-xs"
                    >
                      <option value="all">Sàn bán: Tất cả</option>
                      {knownSellingChannels.map((ch) => (
                        <option key={`ord_ch_${ch}`} value={ch}>Sàn bán: {ch}</option>
                      ))}
                      <option value="__shared__">Sàn bán: Chưa gán acc</option>
                    </select>
                    <select
                      value={orderShopFilter}
                      onChange={(e) => {
                        setOrderShopFilter(e.target.value);
                        setOrdersPage(1);
                      }}
                      className="rounded-lg border border-border bg-bg-secondary px-2 py-1.5 text-xs"
                    >
                      <option value="all">Shop mua: Tất cả</option>
                      {orderShops.map((sh) => (
                        <option key={`ord_sh_${sh}`} value={sh}>Shop mua: {sh}</option>
                      ))}
                    </select>
                  </div>
                  <Button
                    size="sm"
                    variant={ordersCompact ? "primary" : "secondary"}
                    onClick={() => setOrdersCompact((v) => !v)}
                  >
                    {ordersCompact ? "Mở chi tiết dòng hàng" : "Thu gọn danh sách"}
                  </Button>
                </div>

                {pagedOrders.map((o) => {
                  const items = Array.isArray(o.delivered_items) ? o.delivered_items : [];
                  const isExpanded = !!expandedOrders[o.id];
                  const previewText = items.slice(0, 2).join("\n");
                  const costChunks = Array.isArray(o.meta?.costBreakdown) ? o.meta.costBreakdown : [];
                  const sellingCh = resolveSellingChannel(o);
                  return (
                    <div key={o.id} className="p-3 rounded border border-border text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={o.status === "completed" ? "success" : o.status === "pending" ? "warning" : "error"}>
                            {o.status}
                          </Badge>
                          {sellingCh && (
                            <Badge variant="info">Sàn bán: {sellingCh}</Badge>
                          )}
                          <code className="font-semibold">{o.external_order_id}</code>
                          <span className="text-text-muted">
                            <b>{o.sku_key}</b> x{o.quantity} · Shop mua: <b>{o.supplier_type || "-"}</b>
                            {costChunks.length > 0 ? (
                              <>
                                {" · "}Thu vào:{" "}
                                <b className="text-amber-400">
                                  {costChunks.map((c) => `${c.supplierName}: ${Number(c.unitPrice || 0).toLocaleString("vi-VN")}đ×${c.quantity}`).join(" + ")}
                                </b>
                                {` (Tổng ${Number(o.cost_amount || 0).toLocaleString("vi-VN")}đ)`}
                              </>
                            ) : (
                              o.cost_amount > 0 && ` · Thu vào: ${Number(o.cost_amount).toLocaleString("vi-VN")}đ`
                            )}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {items.length > 0 && (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => copy(items.join("\n"), `ord_${o.id}`)}
                              >
                                {copied === `ord_${o.id}` ? "Đã chép" : `Copy (${items.length})`}
                              </Button>
                              {(!ordersCompact && items.length > 2) && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => setExpandedOrders((prev) => ({ ...prev, [o.id]: !prev[o.id] }))}
                                >
                                  {isExpanded ? "Thu gọn" : `Xem hết (${items.length} dòng)`}
                                </Button>
                              )}
                            </>
                          )}
                          {o.status === "pending" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                await fetch("/api/reseller/orders", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ action: "refresh", external_order_id: o.external_order_id }),
                                });
                                loadAll();
                              }}
                            >
                              Tra cứu lại
                            </Button>
                          )}
                          {o.status === "failed" && (
                            <>
                              {items.length > 0 && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={retryingOrderId === o.external_order_id}
                                  onClick={async () => {
                                    setRetryingOrderId(o.external_order_id);
                                    setStatusMsg("");
                                    try {
                                      const res = await fetch("/api/reseller/orders", {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ action: "recover_to_manual", external_order_id: o.external_order_id }),
                                      });
                                      const data = await res.json();
                                      if (res.ok && data.ok) {
                                        setStatusMsg(`✅ Đã chuyển ${data.added} dòng mua dở vào Kho thủ công của "${data.product?.sku_key}"!`);
                                      } else {
                                        setStatusMsg(`❌ Lỗi thu hồi: ${data.error || "failed"}`);
                                      }
                                      await loadAll();
                                    } finally {
                                      setRetryingOrderId("");
                                    }
                                  }}
                                >
                                  Lưu vào Kho tay
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="primary"
                                disabled={retryingOrderId === o.external_order_id}
                                onClick={async () => {
                                  setRetryingOrderId(o.external_order_id);
                                  setStatusMsg("");
                                  try {
                                    const res = await fetch("/api/reseller/orders", {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ action: "retry", external_order_id: o.external_order_id }),
                                    });
                                    const data = await res.json();
                                    if (res.ok && data.ok) {
                                      setStatusMsg(`✅ Đã làm lại đơn "${o.external_order_id}" thành công!`);
                                    } else {
                                      setStatusMsg(`❌ Làm lại đơn "${o.external_order_id}" thất bại: ${data.error || "Không đủ hàng/lỗi nguồn"}`);
                                    }
                                    await loadAll();
                                  } finally {
                                    setRetryingOrderId("");
                                  }
                                }}
                              >
                                {retryingOrderId === o.external_order_id
                                  ? "Đang xử lý..."
                                  : items.length > 0 && items.length < o.quantity
                                    ? `Làm lại (thiếu ${o.quantity - items.length})`
                                    : "Làm lại đơn"}
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                      {o.meta?.timeoutWarning && o.status === "failed" && (
                        <p className="text-[11px] text-red-400 font-medium">
                          ⚠️ Lỗi Timeout mạng: Hãy vào tab &quot;Shop lấy hàng&quot; → bấm &quot;Đơn nguồn&quot; kiểm tra shop đã trừ tiền chưa trước khi bấm &quot;Làm lại&quot;!
                        </p>
                      )}
                      {o.status === "failed" && items.length > 0 && (
                        <p className="text-[11px] text-amber-400">
                          ⚠️ Đã mua được trước {items.length}/{o.quantity} dòng và đang giữ lại — bấm &quot;Làm lại&quot; chỉ mua nốt {Math.max(1, o.quantity - items.length)} dòng thiếu, hoặc bấm &quot;Lưu vào Kho tay&quot; để bán lại cho khách sau.
                        </p>
                      )}
                      {!ordersCompact && items.length > 0 && (
                        <pre className="bg-sidebar/60 p-2 rounded overflow-x-auto max-h-64 overflow-y-auto text-[11px]">
                          {isExpanded ? items.join("\n") : `${previewText}${items.length > 2 ? `\n... (+${items.length - 2} dòng nữa — bấm "Xem hết" để mở)` : ""}`}
                        </pre>
                      )}
                      {o.error_message && <p className="text-red-500">Lỗi: {o.error_message}</p>}
                    </div>
                  );
                })}
                {filteredOrders.length === 0 && (
                  <p className="text-sm text-text-muted">Chưa có đơn hàng nào khớp bộ lọc.</p>
                )}
                <PaginationBar
                  total={filteredOrders.length}
                  page={ordSafePage}
                  pageSize={ordersPageSize}
                  onPageChange={setOrdersPage}
                  onPageSizeChange={setOrdersPageSize}
                  pageSizeOptions={[10, 20, 50, 100]}
                  unitLabel="đơn hàng"
                />
              </div>
            );
          })()}
        </Card>
        );
      })()}

      {/* FOCUSED CREATE/EDIT PRODUCT MODAL */}
      <Modal
        isOpen={showProdModal}
        onClose={() => setShowProdModal(false)}
        title={prodForm.id ? `Chỉnh sửa: ${prodForm.name} (${prodForm.sku_key})` : "Tạo sản phẩm bán trên DataMMO"}
        size="xl"
      >
        <form onSubmit={handleSaveProduct} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Input
              label="Tên sản phẩm *"
              value={prodForm.name}
              onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
              placeholder="VD: ChatGPT Plus 1 Tháng"
              required
            />
            <Input
              label="Mã SKU / Key (?key=...) *"
              value={prodForm.sku_key}
              onChange={(e) => setProdForm({ ...prodForm, sku_key: e.target.value })}
              placeholder="VD: chatgpt_plus_1m"
              required
            />
            <Input
              label="Giá bán (VND)"
              type="number"
              value={prodForm.selling_price}
              onChange={(e) => setProdForm({ ...prodForm, selling_price: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Chế độ chọn nguồn lấy hàng</label>
              <select
                value={prodForm.routing_mode}
                onChange={(e) => setProdForm({ ...prodForm, routing_mode: e.target.value })}
                className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-xs"
              >
                <option value="priority">Theo thứ tự Shop (#1 → #2, trong cùng shop lấy rẻ nhất)</option>
                <option value="cheapest">Giá rẻ nhất mọi Shop (luôn lấy Kho thủ công trước)</option>
              </select>
            </div>
            <Input
              label="Giá trần nhập tối đa chung (VND · 0 = không giới hạn)"
              type="number"
              min="0"
              value={prodForm.max_import_price}
              onChange={(e) => setProdForm({ ...prodForm, max_import_price: e.target.value })}
              placeholder="VD: 45000 (vượt giá này sẽ tự ẩn tồn &amp; không mua)"
            />
            <div>
              <label className="block text-xs font-medium mb-1">Kênh bán DataMMO (tùy chọn)</label>
              <select
                value={prodForm.datammo_channel}
                onChange={(e) => setProdForm({ ...prodForm, datammo_channel: e.target.value })}
                className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-xs"
              >
                <option value="">Dùng chung / Tự chọn</option>
                {datammoAccounts.map((acc) => {
                  const label = acc.username ? `${acc.name} (${acc.username})` : acc.name;
                  return (
                    <option key={acc.id} value={acc.username || acc.name}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          <div className="p-3 rounded-lg border border-border bg-sidebar/40 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold">
                Nguồn lấy hàng &amp; Thứ tự ưu tiên ({prodForm.sourceRules.length})
              </label>
              <button
                type="button"
                onClick={() => setShowJsonEditor((v) => !v)}
                className="text-[11px] text-primary hover:underline"
              >
                {showJsonEditor ? "Dùng giao diện chọn" : "Sửa JSON"}
              </button>
            </div>

            {!showJsonEditor ? (
              <>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {prodForm.sourceRules.length === 0 && (
                    <p className="text-xs text-amber-500">Chưa có nguồn nào. Hãy chọn thêm ở bên dưới.</p>
                  )}
                  {(() => {
                    const groups = groupRulesByShop(prodForm.sourceRules);
                    const extCount = groups.filter((g) => !g.isManual).length;
                    let extIdx = 0;
                    return groups.map((grp) => {
                      const myExtIdx = grp.isManual ? -1 : extIdx++;
                      const allGrpDisabled = grp.items.every(({ rule }) => rule?.disabled === true || rule?.enabled === false);
                      return (
                        <div
                          key={`grp_${grp.key}`}
                          className={`rounded-lg border border-border bg-bg-secondary p-2.5 space-y-2 ${
                            allGrpDisabled ? "opacity-65 border-dashed" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <Badge variant={allGrpDisabled ? "warning" : grp.isManual || myExtIdx === 0 ? "success" : "default"}>
                                {grp.isManual ? "Thủ công (#1)" : `Shop #${myExtIdx + 1}`}
                              </Badge>
                              <span className="font-semibold">{grp.shopName}</span>
                              {!grp.isManual && grp.items.length > 1 && (
                                <span className="text-[11px] text-emerald-400">
                                  · {grp.items.length} mã (tự ưu tiên rẻ nhất trong shop)
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                type="button"
                                size="sm"
                                variant={allGrpDisabled ? "primary" : "secondary"}
                                onClick={() => toggleShopGroupEnabled(grp.key)}
                              >
                                {allGrpDisabled ? "Bật shop" : "Tắt shop"}
                              </Button>
                              {!grp.isManual && (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={myExtIdx === 0}
                                    onClick={() => moveShopGroup(grp.key, -1)}
                                    title="Đưa cả Shop này lên ưu tiên cao hơn"
                                  >
                                    ↑
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={myExtIdx === extCount - 1}
                                    onClick={() => moveShopGroup(grp.key, 1)}
                                    title="Đưa cả Shop này xuống ưu tiên thấp hơn"
                                  >
                                    ↓
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="space-y-1.5 pl-2 border-l-2 border-border/60">
                            {grp.items.map(({ rule, index }) => {
                              const info = describeRule(rule);
                              return (
                                <div
                                  key={`${grp.key}_${rule.productId || index}_${index}`}
                                  className={`flex flex-wrap items-center justify-between gap-2 p-1.5 rounded border border-border/60 bg-sidebar/50 text-xs ${
                                    info.disabled ? "opacity-55 border-dashed" : ""
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className={`font-medium truncate ${info.disabled ? "line-through" : ""}`}>
                                      {info.title}
                                    </div>
                                    <div className="text-[11px] text-text-muted truncate">{info.sub}</div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {!grp.isManual && (
                                      <input
                                        type="number"
                                        min="0"
                                        value={rule.maxPrice || ""}
                                        onChange={(e) => updateRuleMaxPrice(index, e.target.value)}
                                        placeholder="Trần (theo SP)"
                                        title="Giá nhập tối đa riêng cho mã này (VND). Để trống sẽ dùng Giá trần chung của SP."
                                        className="w-28 rounded border border-border bg-bg-secondary px-2 py-1 text-[11px]"
                                      />
                                    )}
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant={info.disabled ? "primary" : "ghost"}
                                      onClick={() => toggleRuleEnabled(index)}
                                    >
                                      {info.disabled ? "Bật" : "Tắt"}
                                    </Button>
                                    <Button type="button" size="sm" variant="ghost" onClick={() => removeRule(index)}>✕</Button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>

                <div className="border-t border-border/60 pt-3 space-y-2">
                  <label className="block text-xs font-medium">+ Thêm nguồn lấy hàng vào sản phẩm này</label>
                  <select
                    value={pickerSupId}
                    onChange={(e) => handlePickerSupplierChange(e.target.value)}
                    className="w-full rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                  >
                    <option value="manual">Kho thủ công nội bộ (SQLite)</option>
                    {sourcingSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.type})
                      </option>
                    ))}
                  </select>

                  {pickerSupId !== "manual" && (() => {
                    const chosenSup = suppliers.find((s) => s.id === pickerSupId);
                    if (!chosenSup) return null;
                    const testBal = supTestResult[chosenSup.id];
                    const cat = supCatalog[chosenSup.id];
                    const isCatalogType = CATALOG_ADAPTER_TYPES.has(chosenSup.type);
                    const kw = pickerSearch.trim().toLowerCase();
                    const filteredCat = (cat?.products || []).filter((c) => {
                      if (pickerOnlyInStock && (c.stock === 0 || c.stock === "0")) return false;
                      return !kw || String(c.name || "").toLowerCase().includes(kw) || String(c.id || "").toLowerCase().includes(kw);
                    });
                    return (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          {pickerLoading && <span className="text-text-muted">Đang tải số dư &amp; danh sách SP...</span>}
                          {testBal && (
                            <span>
                              {testBal.ok
                                ? `Ví ${chosenSup.name}: ${Number(testBal.balance ?? 0).toLocaleString("vi-VN")} ${testBal.currency || ""}`
                                : `Lỗi kiểm tra ví: ${testBal.error}`}
                            </span>
                          )}
                          {isCatalogType && (
                            <label className="flex items-center gap-1 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={pickerOnlyInStock}
                                onChange={(e) => setPickerOnlyInStock(e.target.checked)}
                              />
                              Chỉ hiện còn hàng
                            </label>
                          )}
                        </div>
                        {isCatalogType ? (
                          <>
                            {!cat?.ok && cat?.error && (
                              <p className="text-[11px] text-red-500">Lỗi tải DS SP: {cat.error}</p>
                            )}
                            <Input
                              value={pickerSearch}
                              onChange={(e) => setPickerSearch(e.target.value)}
                              placeholder="Tìm nhanh tên SP của shop..."
                              className="text-xs"
                            />
                            <select
                              value={pickerProdId}
                              onChange={(e) => setPickerProdId(e.target.value)}
                              className="w-full rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                            >
                              <option value="">-- Chọn SP bên {chosenSup.name} ({filteredCat.length}) --</option>
                              {filteredCat.map((cp) => (
                                <option key={cp.id} value={cp.id}>
                                  {cp.name} | Tồn: {cp.stock ?? "N/A"} | Giá: {Number(cp.price || 0).toLocaleString("vi-VN")}đ
                                </option>
                              ))}
                            </select>
                          </>
                        ) : (
                          <Input
                            value={pickerManualId}
                            onChange={(e) => setPickerManualId(e.target.value)}
                            placeholder="Nhập mã productId bên nguồn này..."
                            className="text-xs"
                          />
                        )}
                      </div>
                    );
                  })()}

                  <Button type="button" size="sm" variant="secondary" fullWidth onClick={handleAddRuleFromPicker}>
                    + Thêm nguồn này vào danh sách
                  </Button>
                </div>
              </>
            ) : (
              <textarea
                rows={5}
                value={prodForm.sourceRulesJson}
                onChange={(e) => setProdForm({ ...prodForm, sourceRulesJson: e.target.value })}
                className="w-full rounded-lg border border-border bg-bg-secondary p-2 font-mono text-xs"
              />
            )}
          </div>

          <div>
            <button
              type="button"
              className="text-xs text-text-muted hover:text-text-primary"
              onClick={() => setShowAdvancedProd((v) => !v)}
            >
              {showAdvancedProd ? "▾ Ẩn tùy chọn nâng cao" : "▸ Tùy chọn nâng cao (format API, danh mục...)"}
            </button>
            {showAdvancedProd && (
              <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-3 p-3 rounded border border-border bg-sidebar/30">
                <Input
                  label="Danh mục"
                  value={prodForm.category}
                  onChange={(e) => setProdForm({ ...prodForm, category: e.target.value })}
                  placeholder="chatgpt / voucher..."
                />
                <div>
                  <label className="block text-xs font-medium mb-1">Định dạng trả về API Repository</label>
                  <select
                    value={prodForm.response_format}
                    onChange={(e) => setProdForm({ ...prodForm, response_format: e.target.value })}
                    className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-xs"
                  >
                    <option value="taphoammo">DataMMO / TapHoaMMO ({`{"sum": N}`}, [{`{"product": "..."}`}])</option>
                    <option value="plain_json">Plain JSON ({`{"success": true, "items": [...]}`})</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border/50">
            <Button type="button" variant="ghost" onClick={() => setShowProdModal(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary">
              {prodForm.id ? "Lưu thay đổi" : "Tạo sản phẩm"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: QUẢN LÝ NHIỀU KÊNH BÁN DATAMMO (TÁCH BIỆT VỚI SHOP LẤY HÀNG) */}
      <Modal
        isOpen={showDatammoModal}
        onClose={() => setShowDatammoModal(false)}
        title="Quản lý Kênh bán DataMMO (Nơi bán)"
        size="lg"
      >
        <div className="space-y-4">
          <div className="text-xs p-3 rounded-lg border border-primary/30 bg-primary/5">
            Đây là danh sách các <b>tài khoản DataMMO dùng để BÁN HÀNG</b> (tách biệt hoàn toàn với <b>Shop lấy hàng</b>). Tất cả các nick DataMMO đều có thể <b>dùng chung một kho nguồn lấy hàng</b> (Kho thủ công, Dmobot, Canboso, TuanSieuRe...).
          </div>

          <div className="space-y-2">
            {datammoAccounts.map((acc) => (
              <div key={acc.id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded border border-border text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{acc.name}</span>
                    {acc.username && <code className="px-1.5 py-0.5 rounded bg-sidebar">{acc.username}</code>}
                    <Badge variant={acc.ok ? "success" : "error"}>
                      {acc.ok ? `${Number(acc.walletBalance || 0).toLocaleString("vi-VN")}đ` : (acc.error || "Lỗi")}
                    </Badge>
                    {acc.isEnv && <Badge variant="default">Mặc định (.env)</Badge>}
                  </div>
                  {acc.email && <p className="text-[11px] text-text-muted">{acc.email}</p>}
                </div>
                {!acc.isEnv && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      openConfirmDelete({
                        title: "Xóa tài khoản DataMMO bán",
                        message: `Bạn có chắc muốn xóa kênh bán DataMMO "${acc.name}" (${acc.username || acc.id})?`,
                        onConfirm: async () => {
                          await fetch(`/api/reseller/suppliers?id=${encodeURIComponent(acc.id)}`, { method: "DELETE" });
                          await Promise.all([loadAll(), loadDatammoBalance()]);
                        },
                      })
                    }
                  >
                    Xóa
                  </Button>
                )}
              </div>
            ))}
          </div>

          <form onSubmit={handleAddDatammoAccount} className="p-3 rounded-lg border border-border bg-sidebar/40 space-y-3">
            <div className="text-xs font-semibold">+ Thêm tài khoản DataMMO bán mới (Nick 2, Nick 3...)</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Input
                label="Tên gợi nhớ *"
                value={dmForm.name}
                onChange={(e) => setDmForm({ ...dmForm, name: e.target.value })}
                placeholder="VD: DataMMO Nick 2"
                required
              />
              <Input
                label="DATAMMO API Token (sk_...) *"
                type="password"
                value={dmForm.apiToken}
                onChange={(e) => setDmForm({ ...dmForm, apiToken: e.target.value })}
                placeholder="sk_..."
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setShowDatammoModal(false)}>
                Đóng
              </Button>
              <Button type="submit" variant="primary">
                Lưu tài khoản DataMMO
              </Button>
            </div>
          </form>
        </div>
      </Modal>

      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => { if (!confirmLoading) setConfirmState(null); }}
        onConfirm={handleConfirmOk}
        title={confirmState?.title || "Xác nhận xóa"}
        message={confirmState?.message || ""}
        confirmText="Xóa"
        cancelText="Hủy"
        variant="danger"
        loading={confirmLoading}
      />
    </div>
  );
}

