import ExportEnquiryPage from "@/components/export/ExportEnquiryPage";
import {publicPageMetadata} from "@/lib/publicSeo";

export const metadata = publicPageMetadata("/exports/growers");

export default async function ExportGrowersPage({searchParams}: {searchParams: Promise<{received?: string; error?: string}>}) {
  return <ExportEnquiryPage role="supplier" params={await searchParams} />;
}
