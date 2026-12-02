"use client";

import Link from "next/link";
import {createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode} from "react";
import {exportExtraMaxLength, exportProductById} from "@/lib/exportCatalogue";

type Selection = {selected: string[]; toggle: (id: string) => void; remove: (id: string) => void; clear: () => void};
const SelectionContext = createContext<Selection | null>(null);

// Lives in app/exports/layout.tsx so the basket survives moving between the
// catalogue and the buyer/grower routes.
export function ExportSelectionProvider({children}: {children: ReactNode}) {
  const [selected, setSelected] = useState<string[]>([]);
  const toggle = useCallback((id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : exportProductById.has(id) ? [...current, id] : current), []);
  const remove = useCallback((id: string) => setSelected(current => current.filter(item => item !== id)), []);
  const clear = useCallback(() => setSelected([]), []);
  const value = useMemo(() => ({selected, toggle, remove, clear}), [selected, toggle, remove, clear]);
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useExportSelection() {
  const value = useContext(SelectionContext);
  if (!value) throw new Error("useExportSelection must be used inside ExportSelectionProvider");
  return value;
}

export function ClearExportSelection() {
  const {clear} = useExportSelection();
  useEffect(() => clear(), [clear]);
  return null;
}

// The enquiry form's product field: products picked in the catalogue plus any
// extra detail typed by the person. Submitted as the single `products` value
// the server action already validates.
export function ExportProductsField({label, hint}: {label: string; hint: string}) {
  const {selected, remove} = useExportSelection();
  const [extra, setExtra] = useState("");
  const names = selected.map(id => exportProductById.get(id)?.name).filter(Boolean) as string[];
  const value = [...names, extra.trim()].filter(Boolean).join(", ");
  return <div className="grid gap-2">
    <span className="text-sm font-semibold text-[#163427]" id="export-products-label">{label}</span>
    <input type="hidden" name="products" value={value} />
    <div className="flex flex-wrap items-center gap-2" aria-live="polite">
      {names.length === 0 && <span className="text-sm text-[#587063]">No products picked yet.</span>}
      {selected.map(id => <span key={id} className="inline-flex items-center gap-1 rounded-full bg-[#e7f3e9] py-1 pl-3 pr-1 text-sm font-bold text-[#155c2f]">
        {exportProductById.get(id)?.name}
        <button type="button" onClick={() => remove(id)} aria-label={`Remove ${exportProductById.get(id)?.name}`} className="grid size-6 place-items-center rounded-full hover:bg-[#cfe6d3]">×</button>
      </span>)}
      <Link href="/exports#catalogue" className="text-sm font-bold text-[#155c2f] underline underline-offset-4">{names.length ? "Add more" : "Browse the catalogue"}</Link>
    </div>
    <textarea aria-labelledby="export-products-label" value={extra} onChange={event => setExtra(event.target.value)} rows={2} maxLength={exportExtraMaxLength}
      required={names.length === 0} placeholder={hint}
      className="w-full rounded-xl border border-[#aebfb0] bg-white px-3.5 py-3 text-base font-normal text-[#163427] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f7a3f]" />
  </div>;
}
