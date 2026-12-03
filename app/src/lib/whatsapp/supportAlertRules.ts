import {createHash} from "node:crypto";

type ReplyMessage = {type?: string; interactive?: {button_reply?: {id?: string}; list_reply?: {id?: string}}};
const SUPPORT_BUTTONS = new Set(["menu_support", "support_issue", "support_other"]);

export const isExportEnquiry = (body: string) => /^export enquiry(?:\s*:|[.!?]?\s*$)/i.test(body.trim());

export function isExplicitWhatsAppSupport(message: ReplyMessage, body: string) {
  if (message.type === "interactive") {
    return SUPPORT_BUTTONS.has(message.interactive?.button_reply?.id || message.interactive?.list_reply?.id || "");
  }
  return (!message.type || message.type === "text") && (isExportEnquiry(body) ||
    /^(?:please\s+)?(?:help(?: me)?|support|(?:i (?:need|want) to )?(?:talk|speak) to (?:support|the team|(?:a )?(?:person|human|agent))|(?:can|could) (?:someone|you) help(?: me)?)[.!?]?$/i.test(body.trim().replace(/[’‘]/g, "'")));
}

export function supportAlertKey(phone: string, now = Date.now()) {
  const recipientKey = createHash("sha256").update(phone.replace(/\D/g, "")).digest("hex");
  return `whatsapp-support:${recipientKey}:${Math.floor(now / (15 * 60 * 1000))}`;
}

export function supportConversationPath(recordType: "BuyerMessage" | "ContactEnquiry", recordId: string) {
  return `/admin/buyer-messages/${recordType}/${encodeURIComponent(recordId)}`;
}
