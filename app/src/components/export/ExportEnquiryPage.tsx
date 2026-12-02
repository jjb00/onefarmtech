import Link from "next/link";
import {submitExportEnquiry} from "@/actions/exportEnquiries";
import TurnstileWidget from "@/components/TurnstileWidget";
import {exportEnquiryRoles, exportRoutes, type ExportRole} from "@/lib/exportEnquiry";
import {publicIntakeErrorMessage} from "@/lib/publicIntakeProtection";
import {exportChatUrl} from "@/lib/shopLinks";
import ExportShell, {frame} from "./ExportShell";
import {ClearExportSelection, ExportProductsField} from "./ExportSelection";

const labelClass = "grid min-w-0 gap-1.5 text-sm font-semibold text-[#163427]";
const fieldClass = "w-full rounded-xl border border-[#aebfb0] bg-white px-3.5 py-3 text-base font-normal text-[#163427] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f7a3f]";

const copy = {
  buyer: {
    eyebrow: "For bulk buyers",
    heading: "Request a bulk export quote.",
    intro: "Importers, wholesalers and food processors: tell us what you need, where it is going and when. The export team checks supply with growers and comes back to you by email.",
    steps: ["Pick products from the catalogue or describe what you need.", "Add quantity, destination and shipment window.", "We confirm availability, grade and terms before anything is agreed."],
    other: {href: exportRoutes.supplier, label: "Are you a grower? Apply to supply →"},
    hint: "Anything else — variety, grade, specification",
  },
  supplier: {
    eyebrow: "For growers & suppliers",
    heading: "Apply to supply for export.",
    intro: "Farmers, cooperatives and aggregators: tell us what you grow, how much you can supply and when it is ready. We keep your details on file and reach out when a buyer brief matches.",
    steps: ["Pick the crops you grow, or describe them.", "Add volume, location and harvest window.", "If a buyer brief fits, the team contacts you to discuss terms."],
    other: {href: exportRoutes.buyer, label: "Looking to buy in bulk? Request a quote →"},
    hint: "Anything else — variety, processing, storage",
  },
} as const;

function Field({name, label, max, type = "text", autoComplete, required = false}: {name: string; label: string; max: number; type?: string; autoComplete?: string; required?: boolean}) {
  return <label className={labelClass}>{label}<input className={fieldClass} name={name} type={type} autoComplete={autoComplete} required={required} maxLength={max} /></label>;
}

export default function ExportEnquiryPage({role, params}: {role: ExportRole; params: {received?: string; error?: string}}) {
  const fields = exportEnquiryRoles[role];
  const page = copy[role];
  const received = typeof params.received === "string" && /^[A-Z0-9]{8}$/.test(params.received) ? params.received : "";
  const error = params.error === "validation" ? "Please check the required fields and enter a valid email address."
    : params.error === "unavailable" ? "We couldn’t save your enquiry. Please try again or contact our team on WhatsApp."
    : params.error ? publicIntakeErrorMessage(params.error) : null;

  return <ExportShell current={exportRoutes[role]}>
    <section className="relative isolate overflow-hidden bg-[#123722] text-white">
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_90%_20%,#326749,transparent_60%)]" />
      <div className={`${frame} py-12 sm:py-16`}>
        <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#f2c975]">{page.eyebrow}</p>
        <h1 className="mt-4 max-w-3xl text-4xl font-black leading-[1.06] tracking-tight sm:text-5xl">{page.heading}</h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-[#dcebdd] sm:text-lg">{page.intro}</p>
        <Link href={page.other.href} className="mt-5 inline-flex min-h-11 items-center text-sm font-bold text-[#f2c975] underline underline-offset-4">{page.other.label}</Link>
      </div>
    </section>

    <section id="enquiry" aria-labelledby="enquiry-heading" className={`${frame} grid scroll-mt-6 gap-8 py-10 sm:py-14 lg:grid-cols-[0.75fr_1.25fr] lg:gap-14`}>
      <div>
        <h2 id="enquiry-heading" className="text-2xl font-black tracking-tight sm:text-3xl">How this works</h2>
        <ol className="mt-4 grid gap-4">
          {page.steps.map((step, index) => <li key={step} className="flex gap-3">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-[#1b5a36] text-sm font-black text-white">{index + 1}</span>
            <span className="pt-1 text-[#415b4b]">{step}</span>
          </li>)}
        </ol>
        <p className="mt-6 text-sm leading-6 text-[#415b4b]">This is an enquiry, not an order or a payment.</p>
        <a href={exportChatUrl} className="mt-2 inline-flex min-h-11 items-center text-sm font-bold text-[#155c2f] underline underline-offset-4">Prefer WhatsApp? Message the export team</a>
      </div>

      <div className="min-w-0 rounded-[1.6rem] border border-[#cbd9ca] bg-white p-4 sm:p-7">
        {received ? <div role="status" className="rounded-xl bg-[#e7f3e9] p-5">
          <ClearExportSelection />
          <h3 className="text-lg font-extrabold">Enquiry received</h3>
          <p className="mt-1 text-sm">Reference: <strong>{received}</strong>. The team will use your email to follow up.</p>
          <Link href="/exports#catalogue" className="mt-3 inline-flex min-h-11 items-center text-sm font-bold text-[#155c2f] underline underline-offset-4">Back to the catalogue</Link>
        </div> : <form action={submitExportEnquiry} className="grid gap-4">
          <h3 className="text-2xl font-extrabold tracking-tight">{fields.title}</h3>
          {error && <p role="alert" className="rounded-xl bg-[#fff4ef] p-3 text-sm text-[#9b2f12]">{error}</p>}
          <input type="hidden" name="role" value={role} />
          <label className="absolute left-[-10000px] h-px w-px overflow-hidden" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
          <ExportProductsField label={fields.product} hint={page.hint} />
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field name="volume" label={fields.volume} max={140} required />
            <Field name="timing" label={fields.timing} max={140} required />
          </div>
          <Field name="location" label={fields.location} max={140} required />
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field name="name" label="Your name" max={100} autoComplete="name" required />
            <Field name="email" label="Email" max={254} type="email" autoComplete="email" required />
            <Field name="organisation" label="Company or farm (optional)" max={150} autoComplete="organization" />
            <Field name="phone" label="Phone (optional)" max={32} type="tel" autoComplete="tel" />
          </div>
          <label className={labelClass}>{fields.notes} (optional)<textarea name="notes" className={fieldClass} rows={2} maxLength={1000} /></label>
          <TurnstileWidget key={params.error || "ready"} action="export_enquiry" idleLabel={role === "buyer" ? "Send quote request" : "Send supplier enquiry"} pendingLabel="Sending…" size="flexible" />
          <p className="text-xs leading-5 text-[#415b4b]">We use your contact details to respond to this enquiry. <Link href="/privacy" className="underline">Privacy policy</Link></p>
        </form>}
      </div>
    </section>
  </ExportShell>;
}
