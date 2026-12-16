// deno-lint-ignore no-explicit-any
type Row = any;

export type ItemKey = "contract" | "w9" | "coi";
export const ITEMS: ItemKey[] = ["contract", "w9", "coi"];
export type ItemState = "missing" | "waiting" | "submitted" | "returned" | "exempt";

export interface PaperworkState {
  status: "open" | "in_review" | "approved";
  items: Record<ItemKey, { state: ItemState; ref: string | null; note: string | null; decision: string | null }>;
  note: string | null;
  decided_at: string | null;
  approved_at: string | null;
}

export function paperworkState(input: {
  contract: Row | null;
  company: Row;
  coiFileId: string | null;
  review: Row | null;
}): PaperworkState {
  const { contract: k, company: c, coiFileId, review: r } = input;
  const item = (key: ItemKey, exempt: boolean, ref: string | null, returnedRef: string | null, waiting = false) => {
    let state: ItemState;
    if (exempt) state = "exempt";
    else if (ref && returnedRef && String(ref) === String(returnedRef)) state = "returned";
    else if (ref) state = "submitted";
    else state = waiting ? "waiting" : "missing";
    return {
      state,
      ref: ref ? String(ref) : null,
      note: state === "returned" ? (r?.[`${key}_note`] || null) : null,
      decision: r?.[`${key}_status`] || null,
    };
  };
  const items = {
    contract: item("contract", Boolean(k?.not_needed || c?.ContractExempt), k?.signed_file_id || null, r?.contract_returned_file_id || null, !k?.file_id),
    w9: item("w9", Boolean(c?.W9Exempt), c?.W9FilePath || null, r?.w9_returned_path || null),
    coi: item("coi", Boolean(c?.COIExempt), coiFileId || null, r?.coi_returned_file_id || null),
  };
  const allIn = ITEMS.every((key) => items[key].state === "submitted" || items[key].state === "exempt");
  const status = r?.approved_at ? "approved" : allIn ? "in_review" : "open";
  return {
    status,
    items,
    note: r?.last_decision === "returned" ? (r?.note || null) : null,
    decided_at: r?.decided_at || null,
    approved_at: r?.approved_at || null,
  };
}

export const ITEM_LABELS: Record<"en" | "es", Record<ItemKey, string>> = {
  en: { contract: "Contract", w9: "W-9", coi: "Certificate of Insurance (COI)" },
  es: { contract: "Contrato", w9: "W-9", coi: "Certificado de Seguro (COI)" },
};
