"use server";

import {revalidatePath} from "next/cache";
import {redirect} from "next/navigation";
import * as Sentry from "@sentry/nextjs";
import {prisma} from "@/lib/prisma";
import {PublicIntakeError, protectPublicIntake} from "@/lib/publicIntakeProtection";
import {exportDeskAdminPath, exportRole, exportRoutes, readExportEnquiry} from "@/lib/exportEnquiry";
import {getEmailBaseUrl, sendAdminTransactionalEmail, sendTransactionalEmail} from "@/lib/email/service";
import {emailTemplates} from "@/lib/email/templates";

export async function submitExportEnquiry(form: FormData) {
  const role = exportRole(form.get("role")) || "buyer";
  const target = exportRoutes[role];
  const parsed = readExportEnquiry(form);
  if (!parsed) redirect(`${target}?error=validation#enquiry`);
  const {role: _, ...data} = parsed;
  try {
    await protectPublicIntake({
      formType: "contact", action: "export_enquiry",
      token: String(form.get("cf-turnstile-response") || ""), honeypot: String(form.get("website") || ""),
      values: [data.source, data.enquiryType, data.name, data.email, data.organisation, data.phone, data.message],
    });
  } catch (error) {
    redirect(`${target}?error=${error instanceof PublicIntakeError ? error.code : "bot-check"}#enquiry`);
  }

  let id: string;
  try {
    ({id} = await prisma.contactEnquiry.create({data: {...data, status: "New"}, select: {id: true}}));
  } catch (error) {
    Sentry.captureException(error, {tags: {component: "export-enquiry-save"}});
    redirect(`${target}?error=unavailable#enquiry`);
  }

  const reference = id.slice(-8).toUpperCase();
  const related = {relatedType: "ContactEnquiry", relatedId: id};
  const results = await Promise.allSettled([
    sendAdminTransactionalEmail({
      ...related, group: role === "supplier" ? "supplier" : "contact",
      template: "contact-admin", deduplicationKeyPrefix: `export-admin:${id}`,
      content: emailTemplates.contactAdmin(data.name, data.enquiryType,
        `${data.message}\n\nReview export enquiries: ${getEmailBaseUrl()}${exportDeskAdminPath}`, getEmailBaseUrl()),
    }),
    sendTransactionalEmail({
      ...related, template: "contact-acknowledgement", deduplicationKey: `export-ack:${id}`,
      to: data.email, content: emailTemplates.contactAcknowledgement(data.name),
    }),
  ]);
  if (results.some(result => result.status === "rejected")) {
    Sentry.captureMessage("Saved export enquiry but an email could not be sent", {tags: {component: "export-enquiry-email"}, extra: {id}});
  }
  revalidatePath("/admin/contact-enquiries");
  redirect(`${target}?received=${encodeURIComponent(reference)}#enquiry`);
}
