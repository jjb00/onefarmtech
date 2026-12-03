import {getEmailBaseUrl, sendAdminTransactionalEmail} from "@/lib/email/service";
import {emailTemplates} from "@/lib/email/templates";
import {recordOperationalEvent} from "@/lib/operationalEvents";
import {basketButton, mainMenuButton, sendWithMenuButtons} from "./menuControls";
import {getOrderSession, upsertOrderSession} from "./orderSession";
import {isExplicitWhatsAppSupport, isExportEnquiry, supportAlertKey, supportConversationPath} from "./supportAlertRules";

type InboundSupportReference = {recordType: "BuyerMessage" | "ContactEnquiry"; recordId: string};

export async function handleWhatsAppSupport(input: {
  from: string;
  body: string;
  message: Parameters<typeof isExplicitWhatsAppSupport>[0];
  session?: Awaited<ReturnType<typeof getOrderSession>>;
  customerId: string | null;
  inbound: InboundSupportReference;
}) {
  const {from, body, message, customerId, inbound} = input;
  if (isExplicitWhatsAppSupport(message, body)) {
    const exporting = isExportEnquiry(body);
    const session = input.session === undefined ? await getOrderSession(from) : input.session;
    await upsertOrderSession({phone: from, step: "awaiting_support_details", customerId, cart: session?.cart || []});
    const url = getEmailBaseUrl() + supportConversationPath(inbound.recordType, inbound.recordId);
    const [alert, acknowledgement] = await Promise.allSettled([
      sendAdminTransactionalEmail({
        group: "support",
        deduplicationKeyPrefix: supportAlertKey(from),
        template: "whatsapp-support",
        relatedType: inbound.recordType,
        relatedId: inbound.recordId,
        content: emailTemplates.whatsappSupport(url),
      }),
      sendWithMenuButtons(from, exporting
        ? "Thanks for contacting OneFarmTech about exports. Tell us whether you’re buying or supplying, the products and quantities, and the destination or farm location. Our team will reply here."
        : "Your request is in the support queue. Tell us what you need help with, and include your order number if you have one. The team will reply here.", [mainMenuButton, ...(session?.cart.length ? [basketButton] : [])]),
    ]);
    if (alert.status === "rejected" || !alert.value.some((result) => result.ok || result.status === "RateLimited")) {
      await recordOperationalEvent({category: "WhatsApp support", summary: "The support email alert did not go through. The WhatsApp request is still in the staff queue.", relatedType: inbound.recordType, relatedId: inbound.recordId});
    }
    if (acknowledgement.status === "rejected") {
      await recordOperationalEvent({category: "WhatsApp support", summary: "The WhatsApp support acknowledgement could not be sent.", relatedType: inbound.recordType, relatedId: inbound.recordId});
    }
    return true;
  }

  const session = input.session;
  if (!session || !["awaiting_support_details", "waiting_for_support"].includes(session.step) || message.type === "interactive" ||
    /^(?:hi|hello|hey|menu|start|restart|good morning|good afternoon|good evening|browse\s*&\s*order|(?:view )?basket)[!.]?$/i.test(body)) return false;

  if (session.step === "awaiting_support_details" && message.type === "text" && body) {
    await upsertOrderSession({phone: from, step: "waiting_for_support", customerId, cart: session.cart});
    await sendWithMenuButtons(from, "Thanks. Your message has been added to the support conversation. The team can reply here.", [mainMenuButton, ...(session.cart.length ? [basketButton] : [])]);
  } else if (session.step === "awaiting_support_details") {
    await sendWithMenuButtons(from, "Please send a short description in a text message so the team knows how to help.", [mainMenuButton, ...(session.cart.length ? [basketButton] : [])]);
  }
  return true;
}
