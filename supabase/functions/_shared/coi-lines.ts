// The four coverages every COI has to show, each with a start and an
// expiration date (2026-12-29). Same rules as Staff-App js/coi-coverage.js
// and the vendor portal's js/coi-status.js: keep the three in step.
// deno-lint-ignore no-explicit-any
type Row = any;

export const COI_LINES = [
  { key: "gl", label: "General Liability" },
  { key: "auto", label: "Auto" },
  { key: "umb", label: "Umbrella" },
  { key: "wc", label: "Workers' Comp" },
] as const;

export const COI_DATE_FIELDS: string[] = COI_LINES.flatMap((l) => [`${l.key}_effective_on`, `${l.key}_expires_on`]);
export const COI_DATE_COLUMNS = COI_DATE_FIELDS.join(", ");

const isDay = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));

export const pickDates = (r: Row): Row => Object.fromEntries(COI_DATE_FIELDS.map((f) => [f, r?.[f] ?? null]));

// Every date from a form: { dates, missing, bad }. All eight are required.
export function readDates(input: Row): { dates: Row; missing: string[]; bad: string[] } {
  const dates: Row = {};
  const missing: string[] = [];
  const bad: string[] = [];
  for (const f of COI_DATE_FIELDS) {
    if (isDay(input?.[f])) dates[f] = String(input[f]); else missing.push(f);
  }
  for (const l of COI_LINES) {
    const a = dates[`${l.key}_effective_on`], b = dates[`${l.key}_expires_on`];
    if (a && b && b <= a) bad.push(`${l.key}_expires_on`);
  }
  return { dates, missing, bad };
}

// COIs filed before 2026-12-29 only have General Liability dates, and those
// stand in for the other three until the next upload.
const older = (c: Row) => COI_LINES.every((l) => l.key === "gl" || (!c[`${l.key}_effective_on`] && !c[`${l.key}_expires_on`]));

// Every coverage is current on this day, across these verified certificates.
export function coversDay(certs: Row[], day: string): boolean {
  return COI_LINES.every((l) => certs.some((c) => {
    const k = older(c) ? "gl" : l.key;
    const from = c[`${k}_effective_on`], to = c[`${k}_expires_on`];
    return from && to && from <= day && to >= day;
  }));
}

// "all four coverages 2027-01-01 to 2028-01-01", or one by one.
export function describeDates(d: Row): string {
  const range = (k: string) => `${d[`${k}_effective_on`]} to ${d[`${k}_expires_on`]}`;
  if (COI_LINES.every((l) => range(l.key) === range("gl"))) return `all four coverages ${range("gl")}`;
  return COI_LINES.map((l) => `${l.label} ${range(l.key)}`).join(", ");
}
