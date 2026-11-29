import type {prisma} from "@/lib/prisma";

export const WHATSAPP_PRODUCT_QUOTE_SOURCE = "WhatsApp product quote";

export async function queueWhatsAppProductQuote(db: Pick<typeof prisma, "$transaction">, input: {
  messageId?: string | null;
  buyerName: string;
  buyerType: string;
  phone: string;
  items: string;
}) {
  return db.$transaction(async (tx) => {
    const note = input.messageId ? JSON.stringify({whatsAppQuoteMessageId: input.messageId}) : null;
    if (note) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${note}, 0))`;
      const existing = await tx.orderRequest.findFirst({
        where: {source: WHATSAPP_PRODUCT_QUOTE_SOURCE, phone: input.phone, adminNote: {contains: note.slice(1, -1)}},
        select: {id: true},
      });
      if (existing) return existing;
    }
    return tx.orderRequest.create({data: {
      buyerName: input.buyerName,
      buyerType: input.buyerType,
      phone: input.phone,
      items: input.items,
      deliveryPreference: "To confirm",
      message: "Confirm availability, item prices and fulfilment with the buyer before sending a payment link.",
      source: WHATSAPP_PRODUCT_QUOTE_SOURCE,
      status: "New",
      adminNote: note,
    }, select: {id: true}});
  });
}
