import { NextResponse } from "next/server";
import {
  createSupplier,
  deleteSupplier,
  getSupplierById,
  listSuppliers,
  updateSupplier,
} from "@/lib/reseller/db";
import { getSupplierAdapter, listAdapterTypes } from "@/lib/reseller/adapters";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");
    const id = url.searchParams.get("id");

    if (action === "test" && id) {
      const supplier = await getSupplierById(id, { includeSecrets: true });
      if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
      const adapter = getSupplierAdapter(supplier.type);
      if (!adapter) return NextResponse.json({ error: "Unknown adapter" }, { status: 400 });
      const balance = await adapter.getBalance(supplier);
      return NextResponse.json(balance);
    }

    if (action === "products" && id) {
      const supplier = await getSupplierById(id, { includeSecrets: true });
      if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
      const adapter = getSupplierAdapter(supplier.type);
      if (!adapter) return NextResponse.json({ error: "Unknown adapter" }, { status: 400 });
      const list = await adapter.listProducts(supplier);
      return NextResponse.json(list);
    }

    if (action === "orders" && id) {
      const supplier = await getSupplierById(id, { includeSecrets: true });
      if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
      const adapter = getSupplierAdapter(supplier.type);
      if (!adapter?.listOrders) return NextResponse.json({ error: "Adapter không hỗ trợ listOrders" }, { status: 400 });
      const res = await adapter.listOrders(supplier);
      return NextResponse.json(res);
    }

    if (action === "deposit" && id) {
      const supplier = await getSupplierById(id, { includeSecrets: true });
      if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
      const adapter = getSupplierAdapter(supplier.type);
      if (!adapter?.getDepositInfo) return NextResponse.json({ error: "Adapter không hỗ trợ getDepositInfo" }, { status: 400 });
      const res = await adapter.getDepositInfo(supplier);
      return NextResponse.json(res);
    }

    if (action === "balances") {
      const all = await listSuppliers({ includeSecrets: true, activeOnly: true });
      const hasDatammo = all.some((s) => s.type === "datammo");
      const targets = hasDatammo ? all : [{ id: "env_datammo", name: "DataMMO (.env)", type: "datammo", config: {} }, ...all];
      const results = await Promise.all(
        targets.map(async (s) => {
          const adapter = getSupplierAdapter(s.type);
          if (!adapter) return { id: s.id, name: s.name, type: s.type, ok: false, error: "No adapter" };
          try {
            const bal = await adapter.getBalance(s);
            return { id: s.id, name: s.name, type: s.type, ...bal };
          } catch (e) {
            return { id: s.id, name: s.name, type: s.type, ok: false, error: e.message };
          }
        })
      );
      return NextResponse.json({ balances: results });
    }

    if (action === "all_products") {
      const all = await listSuppliers({ includeSecrets: true, activeOnly: true });
      const sources = all.filter((s) => s.type !== "datammo" && s.type !== "manual");
      const results = await Promise.all(
        sources.map(async (s) => {
          const adapter = getSupplierAdapter(s.type);
          if (!adapter?.listProducts) return { supplierId: s.id, supplierName: s.name, type: s.type, ok: false, products: [] };
          try {
            const list = await adapter.listProducts(s);
            return {
              supplierId: s.id,
              supplierName: s.name,
              type: s.type,
              ok: !!list.ok,
              error: list.error || null,
              products: list.products || [],
            };
          } catch (e) {
            return { supplierId: s.id, supplierName: s.name, type: s.type, ok: false, error: e.message, products: [] };
          }
        })
      );
      return NextResponse.json({ sources: results });
    }

    const suppliers = await listSuppliers({ includeSecrets: false });
    return NextResponse.json({ suppliers, adapterTypes: listAdapterTypes() });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    if (!body?.type) {
      return NextResponse.json({ error: "Missing supplier type" }, { status: 400 });
    }
    const supplier = await createSupplier(body);
    return NextResponse.json({ supplier }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json();
    if (!body?.id) {
      return NextResponse.json({ error: "Missing supplier id" }, { status: 400 });
    }
    const supplier = await updateSupplier(body.id, body);
    if (!supplier) return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
    return NextResponse.json({ supplier });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
    const ok = await deleteSupplier(id);
    return NextResponse.json({ ok });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
