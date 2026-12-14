import { NextResponse } from "next/server";
import { listOrders } from "@/lib/reseller/db";
import { fulfillOrder, recoverPartialToManual, refreshPendingOrder, retryOrder } from "@/lib/reseller/service";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") || 50);
    const status = url.searchParams.get("status") || "all";
    const orders = await listOrders({ limit, status });
    return NextResponse.json({ orders });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    if (body?.action === "refresh" && body?.external_order_id) {
      const res = await refreshPendingOrder(body.external_order_id, { notifyTelegram: true });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }
    if (body?.action === "retry" && body?.external_order_id) {
      const res = await retryOrder(body.external_order_id, { notifyTelegram: true });
      return NextResponse.json(res, { status: res.ok ? 200 : 409 });
    }
    if (body?.action === "recover_to_manual" && body?.external_order_id) {
      const res = await recoverPartialToManual(body.external_order_id);
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }
    if (!body?.sku_key) {
      return NextResponse.json({ error: "Missing sku_key" }, { status: 400 });
    }
    const res = await fulfillOrder({
      skuKey: body.sku_key,
      quantity: body.quantity || 1,
      orderId: body.order_id,
      channel: body.channel || "manual_dashboard",
      extra: body.extra || {},
      notifyTelegram: body.notify_telegram !== false,
    });
    return NextResponse.json(res, { status: res.ok ? 200 : 409 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
