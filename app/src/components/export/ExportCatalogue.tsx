"use client";

import Link from "next/link";
import {useState} from "react";
import {exportCategories, exportProductById, exportProducts, type ExportCategoryId} from "@/lib/exportCatalogue";
import {exportRoutes} from "@/lib/exportEnquiry";
import {useExportSelection} from "./ExportSelection";

const chip = "min-h-11 rounded-full px-4 text-sm font-bold transition";

export default function ExportCatalogue() {
  const [category, setCategory] = useState<ExportCategoryId | "all">("all");
  const {selected, toggle, clear} = useExportSelection();
  const visible = exportProducts.filter(product => category === "all" || product.category === category);

  return <div>
    <div role="group" aria-label="Filter by category" className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={category === "all"} onClick={() => setCategory("all")}
        className={`${chip} ${category === "all" ? "bg-[#1b5a36] text-white" : "bg-white text-[#163427] ring-1 ring-[#cbd9ca] hover:bg-[#ebf2e7]"}`}>All products ({exportProducts.length})</button>
      {exportCategories.map(item => <button key={item.id} type="button" aria-pressed={category === item.id} onClick={() => setCategory(item.id)}
        className={`${chip} ${category === item.id ? "bg-[#1b5a36] text-white" : "bg-white text-[#163427] ring-1 ring-[#cbd9ca] hover:bg-[#ebf2e7]"}`}>{item.label}</button>)}
    </div>

    <ul className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-5">
      {visible.map(product => {
        const picked = selected.includes(product.id);
        return <li key={product.id} className={`flex flex-col overflow-hidden rounded-2xl border bg-white transition ${picked ? "border-[#1f7a3f] ring-2 ring-[#1f7a3f]" : "border-[#cbd9ca]"}`}>
          {/* Pre-optimised WebP in /public/export, so no runtime image optimiser is needed. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={product.photo} alt="" width={640} height={427} loading="lazy" decoding="async" className="aspect-[3/2] w-full bg-[#ebf2e7] object-cover" />
          <div className="flex flex-1 flex-col p-3.5">
            <h3 className="text-base font-extrabold leading-tight text-[#102918]">{product.name}</h3>
            <p className="mt-1 text-xs leading-5 text-[#587063]">{product.forms}</p>
            <button type="button" aria-pressed={picked} onClick={() => toggle(product.id)}
              className={`mt-3 min-h-11 rounded-full px-3 text-sm font-extrabold transition ${picked ? "bg-[#1f7a3f] text-white" : "border border-[#1f7a3f] text-[#155c2f] hover:bg-[#e7f3e9]"}`}>
              {picked ? "✓ Added" : "+ Add to enquiry"}
            </button>
          </div>
        </li>;
      })}
    </ul>
    <p className="mt-4 text-sm text-[#587063]">Typical forms shown. Grade, volume, packaging and price are confirmed per enquiry.</p>
    {selected.length > 0 && <div aria-hidden="true" className="h-24" />}

    {selected.length > 0 && <div role="region" aria-label="Your enquiry" className="fixed inset-x-0 bottom-0 z-40 border-t border-[#163427]/15 bg-[#fbfff8]/95 shadow-[0_-8px_30px_rgba(16,41,24,0.12)] backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 sm:px-8 lg:px-10">
        <div className="min-w-0 basis-full sm:flex-1 sm:basis-0" aria-live="polite">
          <p className="text-sm font-extrabold text-[#102918]">{selected.length} product{selected.length === 1 ? "" : "s"} in your enquiry</p>
          <p className="truncate text-xs text-[#587063]">{selected.map(id => exportProductById.get(id)?.name).join(" · ")}</p>
        </div>
        <button type="button" onClick={clear} className="min-h-11 px-2 text-sm font-bold text-[#587063] underline underline-offset-4 max-sm:mr-auto">Clear</button>
        <Link href={`${exportRoutes.supplier}#enquiry`} className="inline-flex min-h-11 items-center rounded-full border border-[#1f7a3f] px-4 text-sm font-extrabold text-[#155c2f] hover:bg-[#e7f3e9]">I grow these</Link>
        <Link href={`${exportRoutes.buyer}#enquiry`} className="inline-flex min-h-11 items-center rounded-full bg-[#1f7a3f] px-5 text-sm font-extrabold text-white hover:bg-[#155c2f]">Request a quote →</Link>
      </div>
    </div>}
  </div>;
}
