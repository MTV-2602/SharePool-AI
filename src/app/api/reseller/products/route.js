import { NextResponse } from "next/server";
import {
  createProduct,
  deleteProduct,
  listProducts,
  updateProduct,
} from "@/lib/reseller/db";
import { checkProductStock } from "@/lib/reseller/service";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");
    const skuKey = url.searchParams.get("sku_key");

    if (action === "stock" && skuKey) {
      const check = await checkProductStock(skuKey);
      return NextResponse.json(check, { status: check.ok ? 200 : 404 });
    }

    const products = await listProducts();
    return NextResponse.json({ products });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    if (!body?.name && !body?.sku_key) {
      return NextResponse.json({ error: "Missing product name or sku_key" }, { status: 400 });
    }
    const product = await createProduct(body);
    return NextResponse.json({ product }, { status: 201 });
  } catch (err) {
    const status = String(err.message || "").includes("UNIQUE") ? 409 : 500;
    return NextResponse.json({ error: err.message }, { status });
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json();
    if (!body?.id) return NextResponse.json({ error: "Missing product id" }, { status: 400 });
    const product = await updateProduct(body.id, body);
    if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });
    return NextResponse.json({ product });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
    await deleteProduct(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
