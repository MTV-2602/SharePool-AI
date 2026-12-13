"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, Button, Badge, Input, ConfirmModal } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";

const ADAPTER_LABELS = {
  manual: "Kho thủ công (SQLite)",
  canboso: "Canboso Buyer API",
  dmobot: "Dmobot Partner API",
  tuansieure: "TuanSieuRe Partner API (v1)",
  datammo: "DataMMO API (v1)",
  http_generic: "HTTP/JSON Tùy chỉnh",
};

const CATALOG_ADAPTER_TYPES = new Set(["canboso", "dmobot", "tuansieure"]);

const EMPTY_PROD_FORM = {
  id: "",
  name: "",
  sku_key: "",
  category: "",
  selling_price: 0,
  datammo_product_id: "",
  datammo_variant_id: "",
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

export default function ResellerPage() {
  const [tab, setTab] = useState("products"); // products | stock | suppliers | datammo | orders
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

  // Supplier form
  const [supForm, setSupForm] = useState({
    name: "",
    type: "canboso",
    baseUrl: "",
    apiKey: "",
    apiId: "",
    apiSecret: "",
    apiToken: "",
    stockUrl: "",
    buyUrl: "",
    stockField: "sum",
    itemsField: "data",
  });
  const [supTestResult, setSupTestResult] = useState({});
  const [supCatalog, setSupCatalog] = useState({});
  const [supOrders, setSupOrders] = useState({});
  const [supDeposit, setSupDeposit] = useState({});
  const [allBalances, setAllBalances] = useState(null);

  // Product form + visual multi-source builder
  const [prodForm, setProdForm] = useState(EMPTY_PROD_FORM);
  const [showJsonEditor, setShowJsonEditor] = useState(false);
  const [pickerSupId, setPickerSupId] = useState("manual");
  const [pickerProdId, setPickerProdId] = useState("");
  const [pickerManualId, setPickerManualId] = useState("");
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerLoading, setPickerLoading] = useState(false);
  const [quickAttachTarget, setQuickAttachTarget] = useState("");

  // DataMMO panel
  const [datammoState, setDatammoState] = useState({ loading: false, data: null });
  const [allSourceProducts, setAllSourceProducts] = useState(null);
  const [sourceFilter, setSourceFilter] = useState("");
  const [deliverModal, setDeliverModal] = useState({ orderId: "", content: "" });

  useEffect(() => {
    if (typeof window !== "undefined") setOrigin(window.location.origin);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [supRes, prodRes, ordRes] = await Promise.all([
        fetch("/api/reseller/suppliers", { cache: "no-store" }),
        fetch("/api/reseller/products", { cache: "no-store" }),
        fetch("/api/reseller/orders?limit=50", { cache: "no-store" }),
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

  const loadDatammo = useCallback(async () => {
    setDatammoState((s) => ({ ...s, loading: true }));
    try {
      const res = await fetch("/api/reseller/datammo?status=WAITING", { cache: "no-store" });
      const data = await res.json();
      setDatammoState({ loading: false, data });
    } catch (e) {
      setDatammoState({ loading: false, data: { ok: false, error: e.message } });
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (tab === "stock" && selectedProductId) loadStock(selectedProductId);
    if ((tab === "datammo" || tab === "products") && !datammoState.data && !datammoState.loading) {
      loadDatammo();
    }
  }, [tab, selectedProductId, loadStock, loadDatammo, datammoState.data, datammoState.loading]);

  const setRulesAndSync = (nextRules) => {
    const clean = Array.isArray(nextRules) ? nextRules : [];
    setProdForm((p) => ({
      ...p,
      sourceRules: clean,
      sourceRulesJson: JSON.stringify(clean, null, 2),
    }));
  };

  const openProductInEditor = (p) => {
    const rules = Array.isArray(p.source_priority) && p.source_priority.length > 0
      ? p.source_priority
      : [{ type: "manual" }];
    setProdForm({
      id: p.id,
      name: p.name,
      sku_key: p.sku_key,
      category: p.category || "",
      selling_price: p.selling_price || 0,
      datammo_product_id: p.datammo_product_id || "",
      datammo_variant_id: p.datammo_variant_id || "",
      response_format: p.response_format || "taphoammo",
      sourceRules: rules,
      sourceRulesJson: JSON.stringify(rules, null, 2),
    });
    setTab("products");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const describeRule = (rule) => {
    const rType = String(rule?.type || "").toLowerCase();
    if (rType === "manual" || rule?.supplierId === "manual") {
      return { title: "Kho thủ công (SQLite)", sub: "Xuất trực tiếp từ kho nội bộ" };
    }
    const sup = suppliers.find((s) => s.id === rule?.supplierId);
    const catList = supCatalog[rule?.supplierId]?.products || [];
    const catItem = catList.find((c) => c.id === rule?.productId);
    const supName = sup?.name || rule?.supplierName || rule?.supplierId || "Nguồn ngoài";
    const prodLabel = catItem?.name || rule?.productName || rule?.productId || "?";
    const subParts = [sup?.type || rule?.type, `Mã: ${rule?.productId || "-"}`];
    if (catItem?.stock !== undefined && catItem?.stock !== null) subParts.push(`Tồn: ${catItem.stock}`);
    if (catItem?.price) subParts.push(`Giá: ${Number(catItem.price).toLocaleString("vi-VN")}`);
    return { title: `${supName} · ${prodLabel}`, sub: subParts.filter(Boolean).join(" | ") };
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
      setStatusMsg("Vui lòng chọn hoặc nhập mã sản phẩm bên nguồn trước khi thêm.");
      return;
    }
    const catItem = (supCatalog[sup.id]?.products || []).find((c) => c.id === chosenId);
    const duplicate = prodForm.sourceRules.some((r) => r.supplierId === sup.id && r.productId === chosenId);
    if (duplicate) {
      setStatusMsg("Nguồn & sản phẩm này đã có trong danh sách ưu tiên.");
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
    setRulesAndSync([...prodForm.sourceRules, nextRule]);
    setPickerProdId("");
    setPickerManualId("");
  };

  const moveRule = (index, delta) => {
    const next = [...prodForm.sourceRules];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setRulesAndSync(next);
  };

  const removeRule = (index) => {
    const next = prodForm.sourceRules.filter((_, idx) => idx !== index);
    setRulesAndSync(next);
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
      setStatusMsg("Sản phẩm phải có ít nhất 1 nguồn lấy hàng (Kho thủ công hoặc Canboso/Dmobot).");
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
        datammo_product_id: prodForm.datammo_product_id,
        datammo_variant_id: prodForm.datammo_variant_id,
        response_format: prodForm.response_format,
        source_priority: parsedRules,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Lỗi lưu sản phẩm: ${data.error}`);
      return;
    }
    setProdForm(EMPTY_PROD_FORM);
    setStatusMsg("Đã lưu sản phẩm! Copy 2 URL bên phải gắn vào DataMMO Repository.");
    await loadAll();
  };

  const handleAddSupplier = async (e) => {
    e.preventDefault();
    setStatusMsg("");
    const config = {};
    if (supForm.baseUrl) config.baseUrl = supForm.baseUrl.trim();
    if (supForm.apiKey) config.apiKey = supForm.apiKey.trim();
    if (supForm.apiId) config.apiId = supForm.apiId.trim();
    if (supForm.apiSecret) config.apiSecret = supForm.apiSecret.trim();
    if (supForm.apiToken) config.apiToken = supForm.apiToken.trim();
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
      setStatusMsg(`Lỗi thêm nguồn: ${data.error}`);
      return;
    }
    setSupForm({
      name: "",
      type: supForm.type,
      baseUrl: "",
      apiKey: "",
      apiId: "",
      apiSecret: "",
      apiToken: "",
      stockUrl: "",
      buyUrl: "",
      stockField: "sum",
      itemsField: "data",
    });
    setStatusMsg("Đã thêm nguồn hàng mới!");
    await loadAll();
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
      setStatusMsg(`Đã nạp ${data.added} dòng hàng vào kho thủ công.`);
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

  const appendRuleToProduct = async (rule, targetProductId = "") => {
    if (targetProductId) {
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
      setStatusMsg(`Đã ghép thêm nguồn vào "${target.name}" (hiện có ${nextRules.length} nguồn ưu tiên)!`);
      await loadAll();
      return;
    }
    const current = Array.isArray(prodForm.sourceRules) ? prodForm.sourceRules : [];
    const next = [...current, rule];
    setRulesAndSync(next);
    setTab("products");
    setStatusMsg("Đã gắn nguồn vào form Sản phẩm bên dưới. Nhớ bấm Tạo/Cập nhật để lưu.");
  };

  const handleDatammoAction = async (payload) => {
    const res = await fetch("/api/reseller/datammo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    setStatusMsg(res.ok ? "Thao tác DataMMO thành công!" : `Lỗi DataMMO: ${data.error || JSON.stringify(data)}`);
    await loadDatammo();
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

  const openOrCreateDatammoProduct = ({ name, skuHint, price = 0, datammoProductId = "", datammoVariantId = "" }) => {
    const existing = products.find(
      (p) =>
        p.datammo_product_id === datammoProductId &&
        (!datammoVariantId || p.datammo_variant_id === datammoVariantId)
    );
    if (existing) {
      openProductInEditor(existing);
      setStatusMsg(`Đã mở "${existing.name}" để bạn chọn thêm / đổi thứ tự các nguồn lấy hàng.`);
      return;
    }
    setProdForm({
      ...EMPTY_PROD_FORM,
      name: name || "",
      sku_key: makeSlugSku(skuHint || name || "datammo"),
      selling_price: Number(price || 0),
      datammo_product_id: datammoProductId,
      datammo_variant_id: datammoVariantId,
      sourceRules: [{ type: "manual" }],
      sourceRulesJson: JSON.stringify([{ type: "manual" }], null, 2),
    });
    setTab("products");
    setStatusMsg(`Đã điền sẵn SP DataMMO "${name}". Giờ hãy chọn thêm các nguồn lấy hàng (Canboso/Dmobot/Kho thủ công) ở mục Nguồn lấy hàng rồi bấm Tạo sản phẩm!`);
  };

  const quickCreateProductFromSource = async ({ name, skuHint, price = 0, rule, datammoProductId = "", datammoVariantId = "" }) => {
    const skuKey = makeSlugSku(skuHint || name || "sp");
    const priority = rule ? [{ type: "manual" }, rule] : [{ type: "manual" }];
    const res = await fetch("/api/reseller/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name || skuKey,
        sku_key: skuKey,
        selling_price: Number(price || 0),
        source_priority: priority,
        datammo_product_id: datammoProductId,
        datammo_variant_id: datammoVariantId,
        response_format: "taphoammo",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Lỗi tạo nhanh SP: ${data.error}`);
      return;
    }
    setStatusMsg(`Đã tạo "${data.product.name}" (key=${data.product.sku_key}). Bạn có thể ghép thêm nguồn khác hoặc copy 2 URL gắn lên DataMMO.`);
    openProductInEditor(data.product);
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Kho Hàng &amp; Cầu Bán DataMMO / Telegram</h1>
          <p className="text-sm text-text-muted">
            Quản lý nguồn hàng đa kênh (Thủ công, Canboso, Dmobot, DataMMO, HTTP tùy chỉnh) và xuất hàng tự động kèm thông báo Telegram.
          </p>
        </div>
        <Button variant="secondary" icon="refresh" onClick={loadAll}>
          Làm mới
        </Button>
      </div>

      {statusMsg && (
        <div className="px-4 py-2 rounded-lg border border-primary/30 bg-primary/10 text-sm">
          {statusMsg}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {[
          { id: "products", label: "Sản phẩm & Link DataMMO" },
          { id: "stock", label: "Kho thủ công" },
          { id: "suppliers", label: "Nguồn API (Suppliers)" },
          { id: "datammo", label: "DataMMO Seller" },
          { id: "orders", label: "Lịch sử Đơn hàng" },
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

      {/* TAB 1: PRODUCTS */}
      {tab === "products" && (
        <div className="space-y-4">
          <Card className="p-3 bg-primary/5 border-primary/20 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="font-semibold text-sm">Hướng dẫn 3 bước: Bán trên DataMMO — Lấy hàng từ nhiều kho tự động</div>
              <p className="text-text-muted">
                <b>1)</b> Vào tab <b>Nguồn API (Suppliers)</b> thêm shop Canboso / Dmobot ·{" "}
                <b>2)</b> Tạo sản phẩm (hoặc chọn từ DataMMO Seller) và bấm chọn <b>nhiều nguồn lấy hàng</b> + sắp xếp ưu tiên <b>↑ / ↓</b> ·{" "}
                <b>3)</b> Copy <b>2 URL</b> ở sản phẩm dán lên DataMMO Repository.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {allBalances && allBalances.map((b) => (
                <Badge key={b.id} variant={b.ok ? "success" : "error"}>
                  {b.name}: {b.ok ? `${b.balance ?? "-"} ${b.currency || ""}` : "Lỗi"}
                </Badge>
              ))}
              <Button size="sm" variant="secondary" onClick={handleCheckAllBalances}>
                Xem số dư các shop
              </Button>
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="p-4 lg:col-span-1">
            <h2 className="font-semibold mb-3">
              {prodForm.id ? `Đang sửa: ${prodForm.name}` : "Tạo sản phẩm bán trên DataMMO"}
            </h2>
            <form onSubmit={handleSaveProduct} className="space-y-3">
              {(datammoState.data?.sellerProducts || []).length > 0 && !prodForm.id && (
                <div className="p-2.5 rounded-lg border border-border bg-sidebar/50 space-y-1.5">
                  <label className="block text-xs font-medium">Lấy nhanh từ DataMMO Seller (tùy chọn)</label>
                  <select
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      const [spId, vId] = val.split("::");
                      const sp = (datammoState.data?.sellerProducts || []).find((x) => x.id === spId);
                      if (!sp) return;
                      const vr = (sp.variants || []).find((v) => v.id === vId);
                      const title = vr ? `${sp.title || sp.name} - ${vr.name}` : (sp.title || sp.name);
                      setProdForm((f) => ({
                        ...f,
                        name: title,
                        sku_key: f.sku_key || makeSlugSku(vr?.name || sp.title || sp.id),
                        selling_price: Number(vr?.price ?? sp.price ?? f.selling_price ?? 0),
                        datammo_product_id: sp.id,
                        datammo_variant_id: vr?.id || "",
                      }));
                    }}
                    className="w-full rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                  >
                    <option value="">-- Chọn SP / Phân loại trên DataMMO --</option>
                    {(datammoState.data?.sellerProducts || []).map((sp) =>
                      Array.isArray(sp.variants) && sp.variants.length > 0
                        ? sp.variants.map((v) => (
                            <option key={`${sp.id}::${v.id}`} value={`${sp.id}::${v.id}`}>
                              {sp.title || sp.name} → {v.name} ({Number(v.price || 0).toLocaleString("vi-VN")}đ)
                            </option>
                          ))
                        : (
                            <option key={sp.id} value={`${sp.id}::`}>
                              {sp.title || sp.name}
                            </option>
                          )
                    )}
                  </select>
                </div>
              )}

              <Input
                label="Tên sản phẩm / Phân loại"
                value={prodForm.name}
                onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                placeholder="VD: ChatGPT Plus 1 Tháng"
                required
              />
              <Input
                label="Mã SKU / Key (?key=...)"
                value={prodForm.sku_key}
                onChange={(e) => setProdForm({ ...prodForm, sku_key: e.target.value })}
                placeholder="VD: chatgpt_plus_1m"
                required
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="Danh mục"
                  value={prodForm.category}
                  onChange={(e) => setProdForm({ ...prodForm, category: e.target.value })}
                  placeholder="chatgpt / key..."
                />
                <Input
                  label="Giá bán (VND)"
                  type="number"
                  value={prodForm.selling_price}
                  onChange={(e) => setProdForm({ ...prodForm, selling_price: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="DataMMO Product ID (tùy chọn)"
                  value={prodForm.datammo_product_id}
                  onChange={(e) => setProdForm({ ...prodForm, datammo_product_id: e.target.value })}
                  placeholder="UUID sản phẩm trên DataMMO"
                />
                <Input
                  label="DataMMO Variant ID"
                  value={prodForm.datammo_variant_id}
                  onChange={(e) => setProdForm({ ...prodForm, datammo_variant_id: e.target.value })}
                  placeholder="UUID phân loại"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Định dạng trả về API Repository</label>
                <select
                  value={prodForm.response_format}
                  onChange={(e) => setProdForm({ ...prodForm, response_format: e.target.value })}
                  className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm"
                >
                  <option value="taphoammo">DataMMO / TapHoaMMO ({`{"sum": N}`}, [{`{"product": "..."}`}])</option>
                  <option value="plain_json">Plain JSON ({`{"success": true, "items": [...]}`})</option>
                </select>
              </div>

              <div className="p-3 rounded-lg border border-border bg-sidebar/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold">
                    Nguồn lấy hàng &amp; Thứ tự ưu tiên ({prodForm.sourceRules.length})
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowJsonEditor((v) => !v)}
                    className="text-[11px] text-primary hover:underline"
                  >
                    {showJsonEditor ? "Dùng giao diện chọn" : "Sửa JSON nâng cao"}
                  </button>
                </div>

                {!showJsonEditor ? (
                  <>
                    <div className="space-y-1.5">
                      {prodForm.sourceRules.length === 0 && (
                        <p className="text-[11px] text-amber-500">
                          Chưa có nguồn nào. Hãy chọn thêm Kho thủ công hoặc Canboso/Dmobot ở bên dưới.
                        </p>
                      )}
                      {prodForm.sourceRules.map((rule, idx) => {
                        const info = describeRule(rule);
                        return (
                          <div
                            key={`${rule.supplierId || rule.type}_${rule.productId || idx}_${idx}`}
                            className="flex items-center justify-between gap-2 p-2 rounded border border-border bg-bg-secondary text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <Badge variant={idx === 0 ? "success" : "default"}>#{idx + 1}</Badge>
                                <span className="font-medium truncate">{info.title}</span>
                              </div>
                              <div className="text-[11px] text-text-muted truncate pl-7">{info.sub}</div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={idx === 0}
                                onClick={() => moveRule(idx, -1)}
                                title="Ưu tiên hơn"
                              >
                                ↑
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={idx === prodForm.sourceRules.length - 1}
                                onClick={() => moveRule(idx, 1)}
                                title="Ưu tiên sau"
                              >
                                ↓
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => removeRule(idx)}
                                title="Gỡ nguồn này"
                              >
                                ✕
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="border-t border-border/60 pt-2.5 space-y-2">
                      <label className="block text-[11px] font-medium text-text-muted">+ Thêm nguồn lấy hàng vào sản phẩm này</label>
                      <select
                        value={pickerSupId}
                        onChange={(e) => handlePickerSupplierChange(e.target.value)}
                        className="w-full rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                      >
                        <option value="manual">Kho thủ công nội bộ (SQLite)</option>
                        {suppliers.map((s) => (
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
                        const filteredCat = (cat?.products || []).filter((c) =>
                          !kw || String(c.name || "").toLowerCase().includes(kw) || String(c.id || "").toLowerCase().includes(kw)
                        );
                        return (
                          <div className="space-y-1.5">
                            {pickerLoading && <p className="text-[11px] text-text-muted">Đang tải số dư &amp; sản phẩm của shop...</p>}
                            {testBal && (
                              <p className="text-[11px]">
                                {testBal.ok
                                  ? `Ví ${chosenSup.name}: ${Number(testBal.balance ?? 0).toLocaleString("vi-VN")} ${testBal.currency || ""}`
                                  : `Lỗi kiểm tra ví: ${testBal.error}`}
                              </p>
                            )}
                            {isCatalogType ? (
                              <>
                                {!cat?.ok && cat?.error && (
                                  <p className="text-[11px] text-red-500">Không tải được DS sản phẩm: {cat.error}</p>
                                )}
                                {(cat?.products || []).length > 6 && (
                                  <Input
                                    value={pickerSearch}
                                    onChange={(e) => setPickerSearch(e.target.value)}
                                    placeholder="Lọc nhanh tên SP của shop..."
                                    className="text-xs"
                                  />
                                )}
                                <select
                                  value={pickerProdId}
                                  onChange={(e) => setPickerProdId(e.target.value)}
                                  className="w-full rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                                >
                                  <option value="">-- Chọn sản phẩm bên {chosenSup.name} ({filteredCat.length}) --</option>
                                  {filteredCat.map((cp) => (
                                    <option key={cp.id} value={cp.id}>
                                      {cp.name} | Tồn: {cp.stock ?? "N/A"} | Giá: {Number(cp.price || 0).toLocaleString("vi-VN")}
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

                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        fullWidth
                        onClick={handleAddRuleFromPicker}
                      >
                        + Thêm nguồn này vào danh sách
                      </Button>
                    </div>
                  </>
                ) : (
                  <div>
                    <textarea
                      rows={5}
                      value={prodForm.sourceRulesJson}
                      onChange={(e) => setProdForm({ ...prodForm, sourceRulesJson: e.target.value })}
                      className="w-full rounded-lg border border-border bg-bg-secondary p-2 font-mono text-xs"
                    />
                    <p className="text-[11px] text-text-muted mt-1">
                      VD: <code>{`[{"type":"manual"},{"supplierId":"sup_xxx","productId":"SP-01"}]`}</code>
                    </p>
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <Button type="submit" fullWidth>{prodForm.id ? "Cập nhật sản phẩm" : "Tạo sản phẩm"}</Button>
                {prodForm.id && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setProdForm(EMPTY_PROD_FORM)}
                  >
                    Hủy
                  </Button>
                )}
              </div>
            </form>
          </Card>

          <div className="lg:col-span-2 space-y-4">
            {products.length === 0 ? (
              <Card className="p-6 text-center text-sm text-text-muted">
                Chưa có sản phẩm nào. Tạo sản phẩm bên trái để lấy 2 URL gắn vào DataMMO Repository.
              </Card>
            ) : (
              products.map((p) => {
                const stockUrl = `${origin}/api/reseller/input?key=${encodeURIComponent(p.sku_key)}`;
                const buyUrl = `${origin}/api/reseller/input?key=${encodeURIComponent(p.sku_key)}&order_id={order_id}&quantity={so_luong}`;
                const check = stockCheckResult[p.sku_key];
                const ruleList = Array.isArray(p.source_priority) ? p.source_priority : [];
                return (
                  <Card key={p.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-base">{p.name}</span>
                          <Badge variant={p.active ? "success" : "default"}>{p.active ? "Hoạt động" : "Tạm tắt"}</Badge>
                          <code className="text-xs px-2 py-0.5 rounded bg-sidebar">{p.sku_key}</code>
                          {p.datammo_product_id && (
                            <Badge variant="default">DataMMO linked</Badge>
                          )}
                        </div>
                        <p className="text-xs text-text-muted mt-1">
                          Kho thủ công: <b>{p.manual_stock}</b> · Số nguồn: <b>{ruleList.length}</b> · Format: <code>{p.response_format}</code>
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" onClick={() => handleCheckStock(p.sku_key)}>
                          Check tồn tổng
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => openProductInEditor(p)}>
                          + Thêm / Sửa nguồn
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setSelectedProductId(p.id);
                            setTab("stock");
                          }}
                        >
                          Nạp kho tay
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            openConfirmDelete({
                              title: "Xác nhận xóa sản phẩm",
                              message: `Bạn có chắc muốn xóa sản phẩm "${p.name}" (key: ${p.sku_key})? Thao tác này cũng xóa kho thủ công của sản phẩm và không thể hoàn tác.`,
                              onConfirm: async () => {
                                await fetch(`/api/reseller/products?id=${encodeURIComponent(p.id)}`, { method: "DELETE" });
                                await loadAll();
                              },
                            })
                          }
                        >
                          Xóa
                        </Button>
                      </div>
                    </div>

                    {ruleList.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {ruleList.map((r, rIdx) => {
                          const info = describeRule(r);
                          return (
                            <span
                              key={`${p.id}_rule_${rIdx}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border bg-sidebar/60"
                            >
                              <b>#{rIdx + 1}</b> {info.title}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {check && (
                      <div className="text-xs p-2 rounded bg-sidebar/60 border border-border space-y-1">
                        <div>
                          Tổng tồn khả dụng gửi DataMMO: <b>{check.stock}</b>
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-text-muted">
                          {(check.breakdown || []).map((b, bIdx) => (
                            <span key={`${p.id}_chk_${bIdx}`}>
                              <b>{b.supplierName}</b>: <b className="text-text-primary">{b.stock}</b>
                              {b.cappedByBalance && (
                                <span className="text-amber-500">
                                  {" "}
                                  (shop còn {b.rawStock}, ví {Number(b.balance ?? 0).toLocaleString("vi-VN")}/{Number(b.unitPrice ?? 0).toLocaleString("vi-VN")} {b.currency || ""})
                                </span>
                              )}
                              {b.error ? <span className="text-red-500"> ({b.error})</span> : ""}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="w-40 shrink-0 text-text-muted">URL Tồn kho (DataMMO):</span>
                        <Input value={stockUrl} readOnly className="flex-1 font-mono text-xs" />
                        <Button size="sm" variant="secondary" onClick={() => copy(stockUrl, `stk_${p.id}`)}>
                          {copied === `stk_${p.id}` ? "Đã chép" : "Copy"}
                        </Button>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-40 shrink-0 text-text-muted">URL Mua/Thanh toán:</span>
                        <Input value={buyUrl} readOnly className="flex-1 font-mono text-xs" />
                        <Button size="sm" variant="secondary" onClick={() => copy(buyUrl, `buy_${p.id}`)}>
                          {copied === `buy_${p.id}` ? "Đã chép" : "Copy"}
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })
            )}
          </div>
          </div>
        </div>
      )}

      {/* TAB 2: MANUAL STOCK */}
      {tab === "stock" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="p-4 space-y-3">
            <h2 className="font-semibold">Nạp kho thủ công (Mọi định dạng)</h2>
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
                <h2 className="font-semibold">
                  Danh sách dòng hàng ({stockItems.length} hiển thị)
                </h2>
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
                        message: `Bạn có chắc muốn xóa sạch ${stockSummary.available.toLocaleString("vi-VN")} dòng chưa bán (available) của sản phẩm này? Lịch sử các dòng đã bán (sold) vẫn được giữ nguyên.`,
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

            <div className="space-y-2 max-h-[500px] overflow-y-auto">
              {stockItems.map((item) => (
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
              {stockItems.length === 0 && <p className="text-sm text-text-muted">Kho sản phẩm này đang trống.</p>}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: SUPPLIERS */}
      {tab === "suppliers" && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="font-semibold text-sm">Kiểm tra nhanh số dư tất cả nguồn hàng (DataMMO + Canboso + Dmobot)</div>
              {allBalances && (
                <div className="flex flex-wrap gap-2 text-xs pt-1">
                  {allBalances.map((b) => (
                    <Badge key={b.id} variant={b.ok ? "success" : "error"}>
                      {b.name}: {b.ok ? `${b.balance ?? "-"} ${b.currency || ""}` : b.error}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={handleLoadAllSourceProducts}>
                Xem tất cả SP từ Canboso / Dmobot
                Xem tất cả SP từ các Shop API
              </Button>
              <Button size="sm" variant="secondary" onClick={handleCheckAllBalances}>
                Kiểm tra tất cả số dư
              </Button>
            </div>
          </Card>

          {allSourceProducts && (
            <Card className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-sm">Kho hàng hiện có bên các nguồn (Canboso / Dmobot)</h3>
                <div className="flex flex-wrap items-center gap-2">
                  {products.length > 0 && (
                    <select
                      value={quickAttachTarget}
                      onChange={(e) => setQuickAttachTarget(e.target.value)}
                      className="rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Chọn SP muốn ghép nguồn nhanh...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          Ghép vào: {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <Input
                    value={sourceFilter}
                    onChange={(e) => setSourceFilter(e.target.value)}
                    placeholder="Lọc nhanh tên SP hoặc mã..."
                    className="w-56 text-xs"
                  />
                </div>
              </div>
              <div className="space-y-3 max-h-96 overflow-y-auto">
                {allSourceProducts.map((src) => {
                  const kw = sourceFilter.trim().toLowerCase();
                  const filtered = (src.products || []).filter((p) =>
                    !kw || String(p.name || "").toLowerCase().includes(kw) || String(p.id || "").toLowerCase().includes(kw)
                  );
                  return (
                    <div key={src.supplierId} className="space-y-1.5 border-t border-border/50 pt-2">
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <span>{src.supplierName}</span>
                        <Badge>{src.type}</Badge>
                        {!src.ok && <span className="text-red-500 font-normal">({src.error})</span>}
                        {src.ok && <span className="text-text-muted font-normal">({filtered.length} sản phẩm)</span>}
                      </div>
                      {filtered.map((cp) => {
                        const ruleObj = {
                          supplierId: src.supplierId,
                          type: src.type,
                          supplierName: src.supplierName,
                          productId: cp.id,
                          productName: cp.name,
                          ...(cp.productType ? { productType: cp.productType } : {}),
                        };
                        return (
                        <div key={`${src.supplierId}_${cp.id}`} className="flex flex-wrap items-center justify-between gap-2 py-1 pl-2 border-b border-border/30 text-xs">
                          <span>
                            <b>{cp.name}</b> · ID: <code>{cp.id}</code> · Giá: <b>{Number(cp.price || 0).toLocaleString("vi-VN")} {cp.currency || ""}</b> · Tồn: <b>{cp.stock ?? "N/A"}</b>
                          </span>
                          <div className="flex gap-1">
                            {quickAttachTarget && (
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={() => appendRuleToProduct(ruleObj, quickAttachTarget)}
                              >
                                + Ghép vào SP đã chọn
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                quickCreateProductFromSource({
                                  name: cp.name,
                                  skuHint: `${src.type}_${cp.name}`,
                                  price: cp.price,
                                  rule: ruleObj,
                                })
                              }
                            >
                              Tạo SP bán mới
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => appendRuleToProduct(ruleObj)}
                            >
                              + Thêm vào form
                            </Button>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="p-4">
              <h2 className="font-semibold mb-2">Thêm nguồn hàng API</h2>
              <div className="flex flex-wrap gap-1.5 mb-3">
                {[
                  { type: "canboso", label: "+ Canboso", name: "Canboso" },
                  { type: "dmobot", label: "+ Dmobot", name: "Dmobot" },
                  { type: "tuansieure", label: "+ TuanSieuRe", name: "TuanSieuRe" },
                  { type: "datammo", label: "+ DataMMO", name: "DataMMO" },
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
                  placeholder="VD: Canboso Chính / Dmobot / TuanSieuRe"
                />
                <div>
                  <label className="block text-xs font-medium mb-1">Loại Adapter</label>
                  <select
                    value={supForm.type}
                    onChange={(e) => setSupForm({ ...supForm, type: e.target.value })}
                    className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm"
                  >
                    <option value="canboso">Canboso Buyer API (canboso.com)</option>
                    <option value="dmobot">Dmobot Partner API (apiv2.dmobot.store)</option>
                    <option value="tuansieure">TuanSieuRe Partner API (tuansieure.online)</option>
                    <option value="datammo">DataMMO API (datammo.com/api/v1)</option>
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
                          : supForm.type === "datammo" ? "https://datammo.com/api/v1"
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
                      Tài liệu: <code>canboso.com/api/swagger/</code> · Lấy key từ bot Telegram của shop.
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
                      Mở bot Telegram của shop gửi <code>/api</code> để lấy API ID. Dùng Partner API v1 (<code>/api/partner/v1/*</code>, không cần HMAC). Tài liệu: <code>tuansieure.online/api/tele-guide</code>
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
                      Mở <code>@DMOshop_bot</code> gửi <code>/api</code> để tạo API ID &amp; Secret. Tài liệu: <code>apiv2.dmobot.store/api/guide</code>
                    </p>
                  </>
                )}

                {supForm.type === "datammo" && (
                  <Input
                    label="DataMMO Token (để trống nếu dùng DATAMMO_API_TOKEN trong .env.local)"
                    type="password"
                    value={supForm.apiToken}
                    onChange={(e) => setSupForm({ ...supForm, apiToken: e.target.value })}
                  />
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

                <Button type="submit" fullWidth>Lưu nguồn hàng</Button>
              </form>
            </Card>

            <div className="lg:col-span-2 space-y-4">
              {suppliers.map((s) => {
                const testRes = supTestResult[s.id];
                const cat = supCatalog[s.id];
                const ordRes = supOrders[s.id];
                const depRes = supDeposit[s.id];
                return (
                  <Card key={s.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">{s.name}</span>
                        <Badge className="ml-2">{s.type}</Badge>
                        <code className="ml-2 text-xs text-text-muted">{s.id}</code>
                      </div>
                      <div className="flex flex-wrap gap-2">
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
                              title: "Xác nhận xóa nguồn hàng",
                              message: `Bạn có chắc muốn xóa nguồn "${s.name}" (${ADAPTER_LABELS[s.type] || s.type})? Các sản phẩm đang gắn supplierId này sẽ không lấy được hàng từ nguồn này nữa.`,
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
                      <div className="text-xs p-2 rounded bg-sidebar border border-border space-y-1">
                        <div>
                          {testRes.ok
                            ? `✅ Kết nối OK · Số dư: ${testRes.balance ?? "-"} ${testRes.currency || ""}`
                            : `❌ Lỗi: ${testRes.error}`}
                        </div>
                        {testRes.raw && (
                          <pre className="text-[11px] text-text-muted overflow-x-auto">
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
                      <div className="text-xs p-2 rounded bg-sidebar/50 border border-border max-h-56 overflow-y-auto space-y-1">
                        {!cat.ok ? (
                          <span className="text-red-500">Lỗi tải sản phẩm: {cat.error}</span>
                        ) : (
                          (cat.products || []).map((cp) => {
                            const ruleObj = {
                              supplierId: s.id,
                              type: s.type,
                              supplierName: s.name,
                              productId: cp.id,
                              productName: cp.name,
                              ...(cp.productType ? { productType: cp.productType } : {}),
                            };
                            return (
                            <div key={cp.id} className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-border/40">
                              <span>
                                <b>{cp.name}</b> · ID: <code>{cp.id}</code> · Giá: {cp.price} · Tồn: {cp.stock ?? "N/A"}
                              </span>
                              <div className="flex gap-1">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    quickCreateProductFromSource({
                                      name: cp.name,
                                      skuHint: `${s.type}_${cp.name}`,
                                      price: cp.price,
                                      rule: ruleObj,
                                    })
                                  }
                                >
                                  Tạo nhanh SP
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => appendRuleToProduct(ruleObj)}
                                >
                                  + Gắn vào form
                                </Button>
                              </div>
                            </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </Card>
                );
              })}
              {suppliers.length === 0 && (
                <Card className="p-6 text-center text-sm text-text-muted">
                  Chưa thêm nguồn API ngoài nào. Chọn <b>+ Canboso</b> hoặc <b>+ Dmobot</b> bên trái để thêm key và test số dư / sản phẩm ngay.
                </Card>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DATAMMO SELLER */}
      {tab === "datammo" && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold">Tài khoản DataMMO Seller</h2>
              {datammoState.loading ? (
                <p className="text-xs text-text-muted">Đang đọc từ datammo.com...</p>
              ) : datammoState.data?.ok ? (
                <p className="text-sm mt-1">
                  User: <b>{datammoState.data.profile?.username}</b> · Số dư:{" "}
                  <b>{Number(datammoState.data.profile?.walletBalance || 0).toLocaleString("vi-VN")}</b>
                </p>
              ) : (
                <p className="text-xs text-red-500">{datammoState.data?.profileError || datammoState.data?.error || "Chưa kết nối"}</p>
              )}
            </div>
            <Button size="sm" variant="secondary" onClick={loadDatammo}>Làm mới DataMMO</Button>
          </Card>

          <Card className="p-4 space-y-3">
            <h3 className="font-semibold text-sm">
              Sản phẩm Seller của bạn trên DataMMO ({datammoState.data?.sellerProducts?.length || 0})
            </h3>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {(datammoState.data?.sellerProducts || []).map((sp) => (
                <div key={sp.id} className="p-2 rounded border border-border text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <b>{sp.title || sp.name}</b> · ID: <code>{sp.id}</code> · Tồn: <b>{sp.stock ?? 0}</b>
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        openOrCreateDatammoProduct({
                          name: sp.title || sp.name,
                          skuHint: sp.title || sp.id,
                          price: sp.price || 0,
                          datammoProductId: sp.id,
                          datammoVariantId: sp.variants?.[0]?.id || "",
                        })
                      }
                    >
                      Chọn nguồn lấy hàng / Link API
                    </Button>
                  </div>
                  {Array.isArray(sp.variants) && sp.variants.length > 0 && (
                    <div className="pl-3 space-y-1 text-[11px] text-text-muted">
                      {sp.variants.map((v) => (
                        <div key={v.id} className="flex items-center justify-between gap-2">
                          <span>Variant: {v.name} (<code>{v.id}</code>) · Giá: {v.price} · Tồn: {v.stock}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              openOrCreateDatammoProduct({
                                name: `${sp.title || sp.name} - ${v.name}`,
                                skuHint: v.name,
                                price: v.price || 0,
                                datammoProductId: sp.id,
                                datammoVariantId: v.id,
                              })
                            }
                          >
                            + Chọn nguồn cho Variant này
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {(datammoState.data?.sellerProducts || []).length === 0 && (
                <p className="text-xs text-text-muted">
                  Tài khoản DataMMO của bạn chưa có sản phẩm Seller nào (hoặc đang dùng hình thức DataMMO Repository URL).
                </p>
              )}
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <h3 className="font-semibold text-sm">Đẩy nhanh tồn kho thủ công lên sản phẩm DataMMO</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {products.filter((p) => p.datammo_product_id).map((p) => (
                <div key={p.id} className="flex items-center justify-between p-2 rounded border border-border text-xs">
                  <span><b>{p.name}</b> ({p.manual_stock} dòng) → <code>{p.datammo_product_id}</code></span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleDatammoAction({ action: "sync_product", local_product_id: p.id })}
                  >
                    Đẩy kho lên DataMMO
                  </Button>
                </div>
              ))}
              {products.filter((p) => p.datammo_product_id).length === 0 && (
                <p className="text-xs text-text-muted">Chưa có sản phẩm nào gắn DataMMO Product ID.</p>
              )}
            </div>
          </Card>

          <Card className="p-4 space-y-2">
            <h3 className="font-semibold text-sm">Service Orders đang WAITING trên DataMMO ({datammoState.data?.serviceOrders?.length || 0})</h3>
            {(datammoState.data?.serviceOrders || []).map((ord) => (
              <div key={ord.id} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded border border-border text-xs">
                <div>
                  <code>{ord.id}</code> · {ord.productTitle || ord.productId} x{ord.quantity} · Note: {ord.personalNote || "-"}
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleDatammoAction({ action: "accept_service_order", order_id: ord.id })}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setDeliverModal({ orderId: ord.id, content: "" })}
                  >
                    Giao hàng
                  </Button>
                </div>
              </div>
            ))}
            {deliverModal.orderId && (
              <div className="p-3 rounded border border-primary/40 bg-primary/5 space-y-2 mt-2">
                <p className="text-xs font-medium">Giao đơn dịch vụ <code>{deliverModal.orderId}</code></p>
                <textarea
                  rows={3}
                  value={deliverModal.content}
                  onChange={(e) => setDeliverModal({ ...deliverModal, content: e.target.value })}
                  placeholder="Nhập nội dung giao cho khách..."
                  className="w-full rounded border border-border bg-bg-secondary p-2 text-xs"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      await handleDatammoAction({
                        action: "deliver_service_order",
                        order_id: deliverModal.orderId,
                        content: deliverModal.content,
                      });
                      setDeliverModal({ orderId: "", content: "" });
                    }}
                  >
                    Xác nhận giao
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDeliverModal({ orderId: "", content: "" })}>
                    Hủy
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 5: ORDERS */}
      {tab === "orders" && (
        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-semibold">Lịch sử đơn hàng ({orders.length})</h2>
            <Button size="sm" variant="ghost" onClick={loadAll}>Tải lại</Button>
          </div>
          {orders.map((o) => (
            <div key={o.id} className="p-3 rounded border border-border text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Badge variant={o.status === "completed" ? "success" : o.status === "pending" ? "warning" : "error"}>
                    {o.status}
                  </Badge>
                  <code className="ml-2 font-semibold">{o.external_order_id}</code>
                  <span className="ml-2 text-text-muted">[{o.channel}] · {o.sku_key} x{o.quantity} · Nguồn: {o.supplier_type || "-"}</span>
                </div>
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
              </div>
              {o.delivered_items?.length > 0 && (
                <pre className="bg-sidebar/60 p-2 rounded overflow-x-auto text-[11px]">
                  {o.delivered_items.join("\n")}
                </pre>
              )}
              {o.error_message && <p className="text-red-500">Lỗi: {o.error_message}</p>}
            </div>
          ))}
          {orders.length === 0 && <p className="text-sm text-text-muted">Chưa có đơn hàng nào.</p>}
        </Card>
      )}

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
