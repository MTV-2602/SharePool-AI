import { NextResponse } from "next/server";
import { getSettings, validateApiKey } from "@/lib/localDb";
import { listProducts } from "@/lib/reseller/db";
import { checkProductStock, fulfillOrder, refreshPendingOrder } from "@/lib/reseller/service";

export const dynamic = "force-dynamic";

async function isBridgeAuthorized(request, body = {}) {
  const url = new URL(request.url);
  const auth = request.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const token =
    request.headers.get("x-bridge-key") ||
    bearer ||
    url.searchParams.get("bridge_key") ||
    url.searchParams.get("api_key") ||
    body?.bridge_key ||
    "";

  if (!token) return false;

  const settings = await getSettings().catch(() => ({}));
  const configured = process.env.RESELLER_BRIDGE_KEY || settings?.RESELLER_BRIDGE_KEY || "";
  if (configured && token === configured) return true;

  // Also allow valid 9Router admin API keys
  return await validateApiKey(token).catch(() => false);
}

export async function GET(request) {
  if (!(await isBridgeAuthorized(request))) {
    return NextResponse.json({ success: false, error: "Unauthorized bridge key" }, { status: 401 });
  }
  const url = new URL(request.url);
  const skuKey = url.searchParams.get("key") || url.searchParams.get("sku_key");
  if (skuKey) {
    const check = await checkProductStock(skuKey);
    return NextResponse.json(check, { status: check.ok ? 200 : 404 });
  }
  const products = await listProducts({ activeOnly: true });
  return NextResponse.json({
    success: true,
    products: products.map((p) => ({
      sku_key: p.sku_key,
      name: p.name,
      category: p.category,
      selling_price: p.selling_price,
      manual_stock: p.manual_stock,
      sources_count: p.source_priority?.length || 0,
    })),
  });
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  if (!(await isBridgeAuthorized(request, body))) {
    return NextResponse.json({ success: false, error: "Unauthorized bridge key" }, { status: 401 });
  }

  const action = String(body.action || "order").toLowerCase();
  if (action === "lookup" && body.order_id) {
    const res = await refreshPendingOrder(body.order_id, { notifyTelegram: true });
    return NextResponse.json(res, { status: res.ok ? 200 : 400 });
  }

  if (action === "stock" && body.sku_key) {
    const check = await checkProductStock(body.sku_key);
    return NextResponse.json(check, { status: check.ok ? 200 : 404 });
  }

  const skuKey = String(body.sku_key || body.key || "").trim();
  if (!skuKey) {
    return NextResponse.json({ success: false, error: "Missing sku_key" }, { status: 400 });
  }

  const result = await fulfillOrder({
    skuKey,
    quantity: body.quantity || 1,
    orderId: body.order_id,
    channel: body.channel || "api_bridge",
    extra: body.extra || {},
    notifyTelegram: body.notify_telegram !== false,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        success: false,
        order_id: result.order?.external_order_id,
        status: result.order?.status || "failed",
        error: result.error || result.order?.error_message,
      },
      { status: result.order?.status === "pending" ? 202 : 409 }
    );
  }

  return NextResponse.json({
    success: true,
    order_id: result.order.external_order_id,
    status: result.order.status,
    supplier_type: result.order.supplier_type,
    supplier_order_code: result.order.supplier_order_code,
    items: result.order.delivered_items,
  });
}
