import type {prisma} from "@/lib/prisma";

export const WHATSAPP_PRODUCT_QUOTE_SOURCE = "WhatsApp product quote";
export const WHATSAPP_CATALOGUE_ORDER_SOURCE = "WhatsApp catalogue";
export const WHATSAPP_CHAT_ORDER_SOURCE = "WhatsApp chat order";
export const WHATSAPP_BROWSE_ORDER_SOURCE = "WhatsApp Browse & Order";

export function isWhatsAppChatOrder(type: string | undefined, body: string) {
  return type === "text" && /^order\s*:/i.test(body.trim());
}

export async function receiveWhatsAppChatOrder(db: Pick<typeof prisma, "$transaction">, input: {
  messageId: string;
  buyerName: string;
  buyerType: string;
  phone: string;
  items: string;
}) {
  return db.$transaction(async (tx) => {
    const note = JSON.stringify({whatsAppChatOrderMessageId: input.messageId});
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${note}, 0))`;
    const previous = await tx.orderRequest.findFirst({
      where: {source: WHATSAPP_CHAT_ORDER_SOURCE, phone: input.phone, adminNote: {contains: note.slice(1, -1)}},
      select: {id: true},
    });
    if (previous) return {id: previous.id, created: false};
    const request = await tx.orderRequest.create({data: {
      buyerName: input.buyerName,
      buyerType: input.buyerType,
      phone: input.phone,
      items: input.items,
      deliveryPreference: "To confirm",
      message: "Order sent in chat. Confirm the requested products, quantities, packing units, prices and fulfilment before payment.",
      source: WHATSAPP_CHAT_ORDER_SOURCE,
      status: "New",
      adminNote: note,
    }, select: {id: true}});
    return {id: request.id, created: true};
  });
}

export type CatalogueOrderLine = {
  retailerId?: string;
  productId: string | null;
  name: string;
  unit: string | null;
  quantity: number;
  confirmedUnitPrice: number | null;
};

// Native carts are independent of chat baskets. For a chat basket, claim
// exactly the reviewed snapshot in the same transaction as the admin request.
export async function receiveWhatsAppCatalogueOrder(db: Pick<typeof prisma, "$transaction">, input: {
  messageId: string;
  buyerName: string;
  buyerType: string;
  phone: string;
  lines: CatalogueOrderLine[];
  browseBasket?: {id: string; updatedAt: Date};
}) {
  return db.$transaction(async (tx) => {
    const source = input.browseBasket ? WHATSAPP_BROWSE_ORDER_SOURCE : WHATSAPP_CATALOGUE_ORDER_SOURCE;
    const key = JSON.stringify({whatsAppCatalogueMessageId: input.messageId}).slice(1, -1);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const previous = await tx.orderRequest.findFirst({
      where: {source, phone: input.phone, adminNote: {contains: key}},
      select: {id: true},
    });
    if (previous) return {id: previous.id, created: false};
    if (input.browseBasket) {
      const claimed = await tx.whatsAppOrderSession.deleteMany({where: {
        phone: input.phone, id: input.browseBasket.id, updatedAt: input.browseBasket.updatedAt, expiresAt: {gt: new Date()},
      }});
      if (!claimed.count) return null;
    }
    const request = await tx.orderRequest.create({data: {
      buyerName: input.buyerName,
      buyerType: input.buyerType,
      phone: input.phone,
      items: input.lines.map(line => {
        const quantity = line.unit ? `${line.quantity} ${line.unit}` : `${line.quantity} ×`;
        const detail = line.confirmedUnitPrice === null
          ? "(price, stock or unit to confirm)"
          : `(₦${line.confirmedUnitPrice.toLocaleString("en-NG")} per ${line.unit})`;
        return `${quantity} ${line.name} ${detail}`;
      }).join("\n"),
      deliveryPreference: "To confirm",
      message: "Received through WhatsApp Place order. Confirm the flagged lines, fulfilment and final total with the buyer before requesting payment.",
      source,
      status: "New",
      adminNote: JSON.stringify({whatsAppCatalogueMessageId: input.messageId, lines: input.lines}),
    }, select: {id: true}});
    return {id: request.id, created: true};
  });
}

export async function queueWhatsAppProductQuote(db: Pick<typeof prisma, "$transaction">, input: {
  messageId?: string | null;
  buyerName: string;
  buyerType: string;
  phone: string;
  items: string;
  basketSnapshot?: {id: string; updatedAt: Date};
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
    if (input.basketSnapshot) {
      const claimed = await tx.whatsAppOrderSession.deleteMany({where: {
        id: input.basketSnapshot.id, phone: input.phone, updatedAt: input.basketSnapshot.updatedAt, expiresAt: {gt: new Date()},
      }});
      if (!claimed.count) return null;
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
