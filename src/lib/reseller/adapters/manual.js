import { claimManualStockItems, countManualStock } from "@/lib/reseller/db";

export const manualAdapter = {
  type: "manual",
  label: "Kho thủ công (SQLite)",

  async getBalance() {
    return { ok: true, currency: "LOCAL", balance: null, note: "Kho thủ công nội bộ" };
  },

  async listProducts() {
    return { ok: true, products: [] };
  },

  async getStockCount(_supplier, rule, product) {
    if (!product?.id) return 0;
    return await countManualStock(product.id);
  },

  async purchase(_supplier, _rule, { product, quantity, orderId }) {
    if (!product?.id) {
      return { ok: false, status: "failed", items: [], error: "Thiếu product.id cho kho thủ công" };
    }
    const claimed = await claimManualStockItems(product.id, quantity, orderId);
    if (!claimed) {
      return { ok: false, status: "failed", items: [], error: "Kho thủ công không đủ hàng" };
    }
    return {
      ok: true,
      status: "completed",
      items: claimed,
      supplierOrderCode: orderId,
      cost: 0,
    };
  },
};
