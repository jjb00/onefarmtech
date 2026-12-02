import Link from "next/link";
import {redirect} from "next/navigation";
import ExportCatalogue from "@/components/export/ExportCatalogue";
import ExportShell, {frame, ghostButton, goldButton} from "@/components/export/ExportShell";
import {exportProductById, exportProducts} from "@/lib/exportCatalogue";
import {exportRole, exportRoutes} from "@/lib/exportEnquiry";
import {publicPageMetadata} from "@/lib/publicSeo";
import {exportChatUrl} from "@/lib/shopLinks";

export const metadata = publicPageMetadata("/exports");

const heroTiles = ["sesame", "hibiscus", "ginger", "cashew", "sorghum", "turmeric"].map(id => exportProductById.get(id)!);
const steps = [
  ["Browse and pick", "Choose the products you want to buy or can supply. Add as many as you like."],
  ["Send one brief", "Add volume, destination or harvest window. One short form, no account needed."],
  ["We match and confirm", "The team checks supply with growers and agrees grade, packaging, price and shipping terms with you before anything is committed."],
];

export default async function ExportPage({searchParams}: {searchParams: Promise<{role?: string}>}) {
  // Old query-string links (/exports?role=buyer) go to the dedicated routes.
  const legacyRole = exportRole((await searchParams).role);
  if (legacyRole) redirect(exportRoutes[legacyRole]);

  return <ExportShell current="/exports">
    <section className="relative isolate overflow-hidden bg-[#123722] text-white">
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_85%_25%,#326749,transparent_62%)]" />
      <div className={`${frame} grid gap-10 py-14 sm:py-20 lg:grid-cols-[1.1fr_0.9fr] lg:items-center lg:gap-14`}>
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#f2c975]">OneFarmTech Export Desk</p>
          <h1 className="mt-5 text-4xl font-black leading-[1.05] tracking-tight sm:text-6xl">Nigerian harvests, <span className="text-[#f2c975]">ready for export.</span></h1>
          <p className="mt-5 max-w-xl text-base leading-7 text-[#dcebdd] sm:text-lg">Browse the export catalogue, pick what you need or what you grow, and send one brief. We connect bulk buyers with Nigerian growers.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <a href="#catalogue" className={goldButton}>Browse the catalogue</a>
            <Link href={exportRoutes.buyer} className={ghostButton}>I’m a bulk buyer</Link>
            <Link href={exportRoutes.supplier} className={ghostButton}>I’m a grower</Link>
          </div>
        </div>
        <ul aria-label="Featured export products" className="grid grid-cols-3 gap-2.5 sm:gap-3">
          {heroTiles.map((product, index) => <li key={product.id} className={`relative overflow-hidden rounded-2xl ring-1 ring-white/25 ${index % 2 ? "translate-y-3" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={product.photo} alt="" width={640} height={427} decoding="async" className="aspect-[4/5] w-full object-cover" />
            <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2.5 pb-2 pt-6 text-xs font-extrabold sm:text-sm">{product.name}</span>
          </li>)}
        </ul>
      </div>
    </section>

    <section id="catalogue" aria-labelledby="catalogue-heading" className={`${frame} scroll-mt-4 py-12 sm:py-16`}>
      <h2 id="catalogue-heading" className="text-3xl font-black tracking-tight sm:text-4xl">Export catalogue</h2>
      <p className="mt-2 max-w-2xl text-[#415b4b]">Grains, oilseeds, spices and dried crops that ship without cold storage. Tap to add products to your enquiry, then send it as a buyer or a grower.</p>
      <div className="mt-6"><ExportCatalogue /></div>
    </section>

    <section aria-labelledby="routes-heading" className="border-y border-[#cbd9ca] bg-[#ebf2e7]">
      <div className={`${frame} py-12 sm:py-16`}>
        <h2 id="routes-heading" className="text-3xl font-black tracking-tight sm:text-4xl">Two ways to work with us</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <article className="flex flex-col rounded-3xl bg-[#123722] p-6 text-white sm:p-8">
            <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#f2c975]">Importers, wholesalers, processors</p>
            <h3 className="mt-3 text-2xl font-black sm:text-3xl">Bulk buyers</h3>
            <p className="mt-3 flex-1 leading-7 text-[#dcebdd]">Tell us the product, quantity, destination and shipment window. We check supply with growers and come back with what can be delivered.</p>
            <Link href={exportRoutes.buyer} className={`${goldButton} mt-6 self-start`}>Request a quote</Link>
          </article>
          <article className="flex flex-col rounded-3xl border border-[#b9ccb9] bg-white p-6 sm:p-8">
            <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#32734a]">Farmers, cooperatives, aggregators</p>
            <h3 className="mt-3 text-2xl font-black sm:text-3xl">Growers &amp; suppliers</h3>
            <p className="mt-3 flex-1 leading-7 text-[#415b4b]">Tell us what you grow, how much and when it is ready. When a buyer brief fits your crop and volume, the team contacts you.</p>
            <Link href={exportRoutes.supplier} className="mt-6 inline-flex min-h-12 items-center justify-center self-start rounded-full bg-[#1f7a3f] px-6 py-3 text-sm font-extrabold text-white transition hover:bg-[#155c2f]">Apply to supply</Link>
          </article>
        </div>
      </div>
    </section>

    <section aria-labelledby="process-heading" className={`${frame} py-12 sm:py-16`}>
      <h2 id="process-heading" className="text-3xl font-black tracking-tight sm:text-4xl">How it works</h2>
      <ol className="mt-6 grid gap-6 sm:grid-cols-3">
        {steps.map(([title, description], index) => <li key={title} className="border-t-2 border-[#7d9d84] pt-3">
          <h3 className="text-lg font-extrabold">{index + 1}. {title}</h3>
          <p className="mt-1.5 text-sm leading-6 text-[#415b4b]">{description}</p>
        </li>)}
      </ol>
      <details className="mt-8 text-xs text-[#587063]">
        <summary className="cursor-pointer font-bold underline underline-offset-4">Photo credits</summary>
        <p className="mt-2">Product photos are freely licensed images from Wikimedia Commons. CC0 images are public domain; CC BY and CC BY-SA images are used under those licences.</p>
        <ul className="mt-2 grid gap-1 sm:grid-cols-2">
          {exportProducts.map(product => <li key={product.id}>{product.name}: <a href={product.credit.source} rel="noopener noreferrer" className="underline">{product.credit.title.replace(/\.[a-z]+$/i, "")}</a> by {product.credit.author} ({product.credit.license})</li>)}
        </ul>
      </details>
      <p className="mt-6 text-sm text-[#415b4b]">Questions first? <a href={exportChatUrl} className="font-bold text-[#155c2f] underline underline-offset-4">Message the export team on WhatsApp</a>. Looking for fresh produce instead? <Link href="/products" className="font-bold text-[#155c2f] underline underline-offset-4">See retail products</Link>.</p>
    </section>
  </ExportShell>;
}
