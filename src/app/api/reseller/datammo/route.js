import { NextResponse } from "next/server";
import { getSupplierById, listSuppliers } from "@/lib/reseller/db";
import { datammoAdapter } from "@/lib/reseller/adapters/datammo";
import { syncManualStockToDatammo } from "@/lib/reseller/service";

export const dynamic = "force-dynamic";

async function resolveDatammoSupplier(supplierId) {
  if (supplierId) {
    const s = await getSupplierById(supplierId, { includeSecrets: true });
    if (s) return s;
  }
  const all = await listSuppliers({ includeSecrets: true, activeOnly: true });
  return all.find((s) => s.type === "datammo") || { type: "datammo", config: {} };
}

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const supplierId = url.searchParams.get("supplier_id");
    const status = url.searchParams.get("status") || "WAITING";
    const supplier = await resolveDatammoSupplier(supplierId);

    const [profileRes, productsRes, ordersRes] = await Promise.all([
      datammoAdapter.getProfile(supplier).catch((e) => ({ ok: false, data: { message: e.message } })),
      datammoAdapter.listSellerProducts(supplier).catch((e) => ({ ok: false, data: { message: e.message } })),
      datammoAdapter.listSellerServiceOrders(supplier, { status }).catch((e) => ({ ok: false, data: { message: e.message } })),
    ]);

    return NextResponse.json({
      ok: profileRes.ok,
      profile: profileRes.ok ? profileRes.data?.data : null,
      profileError: profileRes.ok ? null : (profileRes.data?.message || "Lỗi kết nối DataMMO"),
      sellerProducts: productsRes.ok ? (productsRes.data?.data || []) : [],
      serviceOrders: ordersRes.ok ? (ordersRes.data?.data || []) : [],
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const action = String(body?.action || "");
    const supplier = await resolveDatammoSupplier(body?.supplier_id);

    if (action === "sync_product") {
      const res = await syncManualStockToDatammo(body.local_product_id, body.supplier_id);
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }
    if (action === "upload_inventory") {
      const lines = Array.isArray(body.lines) ? body.lines : String(body.content || "").split(/\r?\n/).filter(Boolean);
      const res = await datammoAdapter.uploadInventory(supplier, body.product_id, {
        variantId: body.variant_id,
        lines,
      });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }
    if (action === "delete_inventory") {
      const lines = Array.isArray(body.lines) ? body.lines : String(body.content || "").split(/\r?\n/).filter(Boolean);
      const res = await datammoAdapter.deleteInventory(supplier, body.product_id, {
        variantId: body.variant_id,
        lines,
      });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }
    if (action === "accept_service_order") {
      const res = await datammoAdapter.acceptServiceOrder(supplier, body.order_id, body.idempotency_key);
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }
    if (action === "deliver_service_order") {
      const res = await datammoAdapter.deliverServiceOrder(supplier, body.order_id, body.content, body.idempotency_key);
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }

    return NextResponse.json({ error: "Unsupported DataMMO action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
