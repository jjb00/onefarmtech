import type {prisma} from "@/lib/prisma";

export const DELIVERY_QUOTE_SOURCE = "WhatsApp delivery quote";

export function deliveryAddressFromMessage(body: string) {
  const address = body.trim().replace(/\s+/g, " ");
  return address.length >= 12 && address.length <= 300 && /\p{L}/u.test(address) ? address : null;
}

export async function queueWhatsAppDeliveryQuote(db: Pick<typeof prisma, "$transaction">, input: {
  sessionId: string;
  sessionUpdatedAt: Date;
  buyerName: string;
  buyerType: string;
  phone: string;
  address: string;
  items: string;
}) {
  return db.$transaction(async (tx) => {
    // Claim a single snapshot of the basket. Duplicate messages or an old
    // address reply racing with a basket edit must not create another request.
    const claimed = await tx.whatsAppOrderSession.deleteMany({where: {
      id: input.sessionId,
      step: "awaiting_delivery_address",
      updatedAt: input.sessionUpdatedAt,
    }});
    if (!claimed.count) return null;

    return tx.orderRequest.create({data: {
      buyerName: input.buyerName,
      buyerType: input.buyerType,
      phone: input.phone,
      location: input.address,
      deliveryPreference: "OneFarmTech arranged",
      items: input.items,
      message: `Delivery address: ${input.address}\nConfirm stock and the delivery fee with the buyer before sending a payment link.`,
      status: "New",
      source: DELIVERY_QUOTE_SOURCE,
    }});
  });
}
