import Link from "next/link";
import type {ReactNode} from "react";
import BrandMark from "@/components/BrandMark";
import PublicFooter from "@/components/PublicFooter";
import PublicMobileMenu from "@/components/PublicMobileMenu";
import {exportRoutes} from "@/lib/exportEnquiry";

export const frame = "mx-auto max-w-7xl px-5 sm:px-8 lg:px-10";
export const goldButton = "inline-flex min-h-12 items-center justify-center rounded-full bg-[#e6bb63] px-6 py-3 text-sm font-extrabold text-[#102918] transition hover:bg-[#f1ca7f]";
export const ghostButton = "inline-flex min-h-12 items-center justify-center rounded-full border border-white/55 px-5 py-3 text-sm font-bold text-white transition hover:bg-white/10";

const nav = [
  {href: "/exports", label: "Export desk"},
  {href: exportRoutes.buyer, label: "For buyers"},
  {href: exportRoutes.supplier, label: "For growers"},
] as const;

export default function ExportShell({current, children}: {current: string; children: ReactNode}) {
  return <main className="min-h-screen bg-[#f8faf3] text-[#102918]">
    <header className="border-b border-[#163427]/10 bg-[#fbfff8]">
      <div className={`${frame} flex items-center justify-between gap-4 py-4`}>
        <Link href="/" aria-label="OneFarmTech home"><BrandMark /></Link>
        <nav className="hidden items-center gap-7 text-sm font-bold md:flex" aria-label="Export navigation">
          <Link href="/" className="hover:underline">Home</Link>
          <Link href="/products" className="hover:underline">Retail products</Link>
          {nav.map(item => <Link key={item.href} href={item.href} aria-current={item.href === current ? "page" : undefined}
            className={item.href === current ? "text-[#1f7a3f] underline underline-offset-4" : "hover:underline"}>{item.label}</Link>)}
        </nav>
        <PublicMobileMenu />
      </div>
    </header>
    {children}
    <PublicFooter />
  </main>;
}
