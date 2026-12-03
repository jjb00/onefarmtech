import {prisma} from "@/lib/prisma";
import {createHash} from "node:crypto";
import type {ShopAccess} from "@/lib/shopAccess";
import {shopNaira, shopSubtotal, type ShopLine, type ShopProduct} from "@/lib/shopCart";
import {liveWhatsAppCatalogue} from "@/lib/whatsapp/productCatalogue";

export const SHOP_ORDER_SOURCE = "WhatsApp web shop";
export const shopOrderCode = (access: ShopAccess) => "OFT-SHOP-" + createHash("sha256")
  .update(`${access.phone}:${access.linkId}`).digest("hex").slice(0, 20).toUpperCase();
const shopReference = (id: string) => id.slice(-8).toUpperCase();
const orderLookup = (access: {phone: string; linkId: string}) => ({
  phone: access.phone,
  source: SHOP_ORDER_SOURCE,
  adminNote: {contains: JSON.stringify({shopLink: access.linkId}).slice(1, -1)},
});

export async function shopProducts(db: Pick<typeof prisma, "product"> = prisma): Promise<ShopProduct[]> {
  const rows = await db.product.findMany({where: {status: "Active"}});
  return liveWhatsAppCatalogue(rows).map(row => ({
    id: row.id, name: row.name, grade: row.grade, unit: row.unit, category: row.category,
    unitPrice: row.requiresQuote || !/^(available|in stock)$/i.test(row.availability.trim()) || !Number.isSafeInteger(row.basePrice) ? null : row.basePrice,
  }));
}

export async function priorShopOrder(access: {phone: string; linkId: string}) {
  const order = await prisma.orderRequest.findFirst({where: orderLookup(access), select: {id: true}});
  return order ? shopReference(order.id) : null;
}

export class ShopCheckoutConflict extends Error {}

export async function claimLinkedBasket(db: Pick<typeof prisma, "whatsAppOrderSession">, access: ShopAccess) {
  if (!access.basket) return;
  const claimed = await db.whatsAppOrderSession.deleteMany({where: {
    id: access.basket.id, phone: access.phone, updatedAt: new Date(access.basket.version), expiresAt: {gt: new Date()},
  }});
  if (!claimed.count) throw new ShopCheckoutConflict("Your WhatsApp basket changed. Open a new shop link to avoid sending it twice.");
}

export function lookupShopRequest(access: ShopAccess) {
  return orderLookup(access);
}

export async function saveShopOrder(input: {
  access: ShopAccess; name: string; delivery: "Delivery" | "Pickup"; area: string; pickupLabel?: string | null; lines: ShopLine[];
}) {
  const id = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"web-shop:" + input.access.linkId}, 0))`;
    const existing = await tx.orderRequest.findFirst({where: orderLookup(input.access), select: {id: true}});
    if (existing) return existing.id;
    const checkout = await tx.order.findUnique({where: {code: shopOrderCode(input.access)}, select: {id: true}});
    if (checkout) throw new ShopCheckoutConflict("An order already exists for this link. Use its payment step or open a new shop link.");
    await claimLinkedBasket(tx, input.access);
    const items = input.lines.map(row => {
      const variant = row.grade !== "Standard" ? ` (${row.grade})` : "";
      const price = row.unitPrice === null ? "Price to confirm" : `${shopNaira.format(row.unitPrice)} per ${row.unit}`;
      return `${row.quantity} ${row.unit} · ${row.name}${variant} — ${price}`;
    }).join("\n");
    const order = await tx.orderRequest.create({data: {
      buyerName: input.name, phone: input.access.phone, buyerType: "WhatsApp buyer",
      deliveryPreference: input.delivery, location: input.delivery === "Delivery" ? input.area : input.pickupLabel || null,
      items, status: "New", source: SHOP_ORDER_SOURCE,
      message: "Order placed from Browse & Order. Confirm availability, any unpriced items, fulfilment and the total, then send the buyer a payment link on WhatsApp.",
      adminNote: JSON.stringify({shopLink: input.access.linkId, estimatedSubtotal: shopSubtotal(input.lines), lines: input.lines}),
    }, select: {id: true}});
    return order.id;
  });
  return shopReference(id);
}
