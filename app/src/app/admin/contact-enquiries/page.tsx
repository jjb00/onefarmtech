import Link from "next/link";
import AdminPageShell from "@/components/AdminPageShell";
import ContactEnquiriesList from "@/components/admin/ContactEnquiriesList";
import {exportDeskAdminPath} from "@/lib/exportEnquiry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Params = Record<string, string | string[] | undefined>;

export default async function ContactEnquiriesPage({searchParams}: {searchParams?: Promise<Params>}) {
  const raw = await searchParams;
  return <AdminPageShell title="Contact enquiries" description="Review public enquiries and unmatched WhatsApp contacts." actionHref="/admin/buyer-messages?view=enquiries" actionLabel="Open unified Inbox" compactHeader>
    <div className="mb-4"><Link className="inline-flex min-h-10 items-center rounded-full border border-[#1f7a3f]/25 px-4 text-sm font-bold text-[#155c2f] hover:bg-[#ebf2e7]" href={exportDeskAdminPath}>Export desk enquiries</Link></div>
    <ContactEnquiriesList raw={raw || {}} pathname="/admin/contact-enquiries" showOverallTotal/>
  </AdminPageShell>;
}
