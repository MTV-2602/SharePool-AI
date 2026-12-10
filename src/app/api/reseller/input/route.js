import { NextResponse } from "next/server";
import { getSettings } from "@/lib/localDb";
import { checkProductStock, fulfillOrder } from "@/lib/reseller/service";

export const dynamic = "force-dynamic";

async function verifyOptionalRepoSecret(request, searchParams, body = {}) {
  const settings = await getSettings().catch(() => ({}));
  const expected = process.env.RESELLER_REPO_SECRET || settings?.RESELLER_REPO_SECRET || "";
  if (!expected) return true;
  const provided =
    request.headers.get("x-repo-secret") ||
    searchParams.get("secret") ||
    searchParams.get("token") ||
    body?.secret ||
    "";
  return provided === expected;
}

async function handleRepoRequest(request) {
  try {
    const url = new URL(request.url);
    const sp = url.searchParams;
    let body = {};
    if (request.method === "POST") {
      body = await request.json().catch(() => ({}));
    }

    if (!(await verifyOptionalRepoSecret(request, sp, body))) {
      return NextResponse.json({ success: false, error: "Invalid repository secret" }, { status: 401 });
    }

    const skuKey = String(sp.get("key") || body.key || sp.get("sku") || body.sku || "").trim();
    if (!skuKey) {
      return NextResponse.json({ success: false, error: "Missing key parameter" }, { status: 400 });
    }

    const orderId = String(sp.get("order_id") || sp.get("orderId") || body.order_id || body.orderId || "").trim();
    const quantityRaw = sp.get("quantity") || sp.get("so_luong") || body.quantity || body.so_luong;

    // 1. Stock check mode (no order_id)
    if (!orderId) {
      const check = await checkProductStock(skuKey);
      if (!check.ok) {
        return NextResponse.json({ success: false, sum: 0, stock: 0, error: check.error }, { status: 404 });
      }
      if (check.product.response_format === "plain_json") {
        return NextResponse.json({
          success: true,
          key: skuKey,
          stock: check.stock,
          sum: check.stock,
          breakdown: check.breakdown,
        });
      }
      return NextResponse.json({ sum: check.stock });
    }

    // 2. Purchase / fulfillment mode (has order_id)
    const quantity = Math.max(1, parseInt(quantityRaw, 10) || 1);
    const extra = {};
    const customerEmail = sp.get("customer_email") || body.customer_email;
    const slotMonths = sp.get("slot_months") || body.slot_months;
    if (customerEmail) extra.customer_email = customerEmail;
    if (slotMonths) extra.slot_months = Number(slotMonths);

    const result = await fulfillOrder({
      skuKey,
      quantity,
      orderId,
      channel: "datammo_repo",
      extra,
      notifyTelegram: true,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          success: false,
          order_id: orderId,
          status: result.order?.status || "failed",
          error: result.error || result.order?.error_message || "Fulfillment failed",
        },
        { status: result.order?.status === "pending" ? 202 : 409 }
      );
    }

    const items = result.order?.delivered_items || [];
    const format = result.product?.response_format || "taphoammo";
    if (format === "plain_json") {
      return NextResponse.json({
        success: true,
        order_id: orderId,
        quantity,
        items,
      });
    }

    // Standard DataMMO / TapHoaMMO Repository response: array of { product: "..." }
    return NextResponse.json(items.map((line) => ({ product: line })));
  } catch (err) {
    console.error("[Reseller Input Error]", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function GET(request) {
  return handleRepoRequest(request);
}

export async function POST(request) {
  return handleRepoRequest(request);
}
