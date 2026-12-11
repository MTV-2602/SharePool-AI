import { manualAdapter } from "./manual";
import { canbosoAdapter } from "./canboso";
import { dmobotAdapter } from "./dmobot";
import { datammoAdapter } from "./datammo";
import { tuansieureAdapter } from "./tuansieure";
import { httpGenericAdapter } from "./httpGeneric";

const ADAPTERS = {
  manual: manualAdapter,
  canboso: canbosoAdapter,
  dmobot: dmobotAdapter,
  tuansieure: tuansieureAdapter,
  datammo: datammoAdapter,
  http_generic: httpGenericAdapter,
};

export function getSupplierAdapter(type) {
  return ADAPTERS[String(type || "").toLowerCase()] || null;
}

export function listAdapterTypes() {
  return Object.values(ADAPTERS).map((a) => ({ type: a.type, label: a.label }));
}
