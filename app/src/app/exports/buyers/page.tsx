import ExportEnquiryPage from "@/components/export/ExportEnquiryPage";
import {publicPageMetadata} from "@/lib/publicSeo";

export const metadata = publicPageMetadata("/exports/buyers");

export default async function ExportBuyersPage({searchParams}: {searchParams: Promise<{received?: string; error?: string}>}) {
  return <ExportEnquiryPage role="buyer" params={await searchParams} />;
}
