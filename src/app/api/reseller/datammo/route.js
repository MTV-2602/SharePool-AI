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

async function listAllDatammoAccounts() {
  const all = await listSuppliers({ includeSecrets: true, activeOnly: true });
  const dbAccounts = all.filter((s) => s.type === "datammo" && String(s.config?.apiToken || "").trim());
  const envToken = String(process.env.DATAMMO_API_TOKEN || "").trim();
  const accounts = [];
  const seenTokens = new Set();

  for (const s of dbAccounts) {
    const tok = String(s.config?.apiToken || "").trim();
    seenTokens.add(tok);
    accounts.push({ id: s.id, name: s.name || "DataMMO", supplier: s, isEnv: false });
  }
  if (envToken && !seenTokens.has(envToken)) {
    accounts.unshift({
      id: "env_datammo",
      name: "DataMMO (.env)",
      supplier: { id: "env_datammo", name: "DataMMO (.env)", type: "datammo", config: {} },
      isEnv: true,
    });
  }
  if (accounts.length === 0) {
    accounts.push({
      id: "env_datammo",
      name: "DataMMO (.env)",
      supplier: { id: "env_datammo", name: "DataMMO (.env)", type: "datammo", config: {} },
      isEnv: true,
    });
  }
  return accounts;
}

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const supplierId = url.searchParams.get("supplier_id");
    const status = url.searchParams.get("status") || "WAITING";
    const action = url.searchParams.get("action");

    const allAccounts = await listAllDatammoAccounts();
    const accountProfiles = await Promise.all(
      allAccounts.map(async (acc) => {
        try {
          const prof = await datammoAdapter.getProfile(acc.supplier);
          const p = prof.ok ? prof.data?.data : null;
          return {
            id: acc.id,
            name: acc.name,
            isEnv: acc.isEnv,
            ok: prof.ok,
            username: p?.username || "",
            email: p?.email || "",
            walletBalance: p?.walletBalance ?? 0,
            error: prof.ok ? null : (prof.data?.message || `HTTP ${prof.status}`),
          };
        } catch (err) {
          return {
            id: acc.id,
            name: acc.name,
            isEnv: acc.isEnv,
            ok: false,
            username: "",
            walletBalance: 0,
            error: err.message,
          };
        }
      })
    );

    if (action === "accounts") {
      return NextResponse.json({ ok: accountProfiles.some((a) => a.ok), accounts: accountProfiles });
    }

    const supplier = await resolveDatammoSupplier(supplierId);

    const [profileRes, productsRes, ordersRes] = await Promise.all([
      datammoAdapter.getProfile(supplier).catch((e) => ({ ok: false, data: { message: e.message } })),
      datammoAdapter.listSellerProducts(supplier).catch((e) => ({ ok: false, data: { message: e.message } })),
      datammoAdapter.listSellerServiceOrders(supplier, { status }).catch((e) => ({ ok: false, data: { message: e.message } })),
    ]);

    return NextResponse.json({
      ok: profileRes.ok || accountProfiles.some((a) => a.ok),
      profile: profileRes.ok ? profileRes.data?.data : null,
      profileError: profileRes.ok ? null : (profileRes.data?.message || "Lỗi kết nối DataMMO"),
      accounts: accountProfiles,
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
