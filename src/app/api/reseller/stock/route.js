import { NextResponse } from "next/server";
import {
  addManualStockItems,
  bulkDeleteManualStock,
  countStockSummary,
  deleteManualStockItem,
  getProductById,
  listStockItems,
  updateManualStockItem,
} from "@/lib/reseller/db";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const productId = url.searchParams.get("product_id");
    const status = url.searchParams.get("status") || "available";
    const limit = Number(url.searchParams.get("limit") || 200);
    const [items, summary] = await Promise.all([
      listStockItems({ productId, status, limit }),
      productId ? countStockSummary(productId) : Promise.resolve(null),
    ]);
    return NextResponse.json({ items, summary });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    if (!body?.product_id) {
      return NextResponse.json({ error: "Missing product_id" }, { status: 400 });
    }
    const product = await getProductById(body.product_id);
    if (!product) {
      return NextResponse.json({ error: "Sản phẩm không còn tồn tại (hãy chọn lại sản phẩm)" }, { status: 404 });
    }
    const rawLines = Array.isArray(body.items)
      ? body.items
      : String(body.text || "").split(/\r?\n/);
    const result = await addManualStockItems(body.product_id, rawLines, body.note || "");
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json();
    if (!body?.id) return NextResponse.json({ error: "Missing item id" }, { status: 400 });
    const item = await updateManualStockItem(body.id, body);
    if (!item) return NextResponse.json({ error: "Stock item not found" }, { status: 404 });
    return NextResponse.json({ item });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    const productId = url.searchParams.get("product_id");
    const mode = url.searchParams.get("mode");
    const count = Number(url.searchParams.get("count") || 0);

    if (productId && mode) {
      const res = await bulkDeleteManualStock(productId, { mode, count });
      return NextResponse.json({ ok: true, ...res });
    }
    if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
    const ok = await deleteManualStockItem(id);
    return NextResponse.json({ ok });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
