import {prisma} from "@/lib/prisma";
import {createPaymentCheckout} from "@/lib/payments/provider";
import {ShopCheckoutConflict, claimLinkedBasket, lookupShopRequest, shopOrderCode, shopProducts} from "@/lib/shopOrders";
import {shopSubtotal, validateShopCart, type ShopLine, type ShopPickup} from "@/lib/shopCart";
import type {ShopAccess} from "@/lib/shopAccess";
import {initialFulfilmentStatus} from "@/lib/orderStatusRules.js";

const provider = "Paystack";
export const validShopEmail = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
export const liveShopPayments = () =>
  process.env.NODE_ENV === "test" || Boolean(process.env.PAYSTACK_SECRET_KEY?.trim().startsWith("sk_live_"));

export async function shopPickupLocations(): Promise<ShopPickup[]> {
  return prisma.pickupLocation.findMany({where: {status: "Active", fee: {gte: 0}}, orderBy: [{area: "asc"}, {name: "asc"}],
    select: {id: true, name: true, area: true, fee: true}});
}

function checkoutUrl(value: string | null) {
  try {
    const url = new URL(value || "");
    return url.protocol === "https:" && url.hostname === "checkout.paystack.com" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export async function shopPaymentStatus(access: ShopAccess) {
  const code = shopOrderCode(access);
  const order = await prisma.order.findUnique({where: {code}, select: {
    code: true, phone: true, totalAmount: true, paymentStatus: true, fulfilmentStatus: true,
    paymentRequests: {where: {reference: `PAY-${code}`, provider}, select: {id: true, status: true, amount: true, paidAt: true, paymentUrl: true}},
  }});
  if (!order || order.phone !== access.phone) return null;
  const payment = order.paymentRequests[0];
  const paid = Boolean(payment?.paidAt || payment?.status === "Paid" || /^(paid|fully paid|payment complete)$/i.test(order.paymentStatus));
  const closed = /cancel|refund/i.test(order.fulfilmentStatus + " " + order.paymentStatus) || payment?.status === "Cancelled";
  return {
    reference: order.code, amount: order.totalAmount, paid, closed: Boolean(closed),
    paymentUrl: !paid && !closed && payment?.status === "Pending" && payment.amount === order.totalAmount ? checkoutUrl(payment.paymentUrl) : null,
    retry: !paid && !closed && payment?.status === "Failed",
  };
}

export async function startShopPayment(input: {
  access: ShopAccess; name: string; email: string; pickupId: string; displayedFee: number; lines: ShopLine[];
  // Delivery: the goods are paid now; the delivery partner and fee are arranged after checkout.
  deliveryArea?: string;
}) {
  if (!liveShopPayments()) throw new ShopCheckoutConflict("Paystack checkout is temporarily unavailable. No payment was taken.");
  const code = shopOrderCode(input.access);
  const reference = `PAY-${code}`;
  const claimed = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"web-shop:" + input.access.linkId}, 0))`;
    const existing = await tx.order.findUnique({where: {code}, select: {id: true, phone: true, buyerName: true, totalAmount: true, paymentStatus: true, fulfilmentStatus: true}});
    if (existing) {
      if (existing.phone !== input.access.phone || existing.paymentStatus !== "Payment pending" || /cancel|refund/i.test(existing.fulfilmentStatus)) return null;
      const retry = await tx.paymentRequest.updateMany({where: {orderId: existing.id, provider, reference, paidAt: null,
        amount: existing.totalAmount, status: "Failed", paymentUrl: null}, data: {status: "Initialising", providerError: null}});
      return retry.count ? {buyerName:existing.buyerName, amount:existing.totalAmount} : null;
    }
    if (await tx.orderRequest.findFirst({where: lookupShopRequest(input.access), select: {id: true}})) {
      throw new ShopCheckoutConflict("This link already sent a request. Open a new shop link to start another order.");
    }
    const pickup = input.deliveryArea ? {name: "", address: input.deliveryArea, fee: 0} : await tx.pickupLocation.findFirst({
      where: {id: input.pickupId, status: "Active", fee: input.displayedFee}, select: {name: true, address:true, fee: true}});
    if (!pickup || pickup.fee < 0) throw new ShopCheckoutConflict("That pickup option changed. Reload the shop to check the current options.");
    const checked = validateShopCart(input.lines, await shopProducts(tx));
    if (!checked.ok || checked.lines.some(row => row.unitPrice === null || row.unitPrice <= 0)) {
      throw new ShopCheckoutConflict("Availability or prices changed. Review the current cart before paying.");
    }
    const subtotal = shopSubtotal(checked.lines);
    const totalAmount = subtotal + pickup.fee;
    if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0 || totalAmount > 2_000_000_000) {
      throw new ShopCheckoutConflict("This basket cannot be paid online.");
    }
    await claimLinkedBasket(tx, input.access);
    const method = input.deliveryArea ? "Delivery partner" : `Pickup: ${pickup.name}`;
    await tx.order.create({data: {
      code, phone: input.access.phone, sourcePhone: input.access.phone, buyerName: input.name, buyerType: "WhatsApp buyer",
      source: "WhatsApp web shop", orderType: "WhatsApp self-service", paymentStatus: "Payment pending",
      fulfilmentStatus: initialFulfilmentStatus(method, "New order"), deliveryMethod: method, deliveryNote: pickup.address,
      subtotal, deliveryFee: pickup.fee, totalAmount, estimatedTotal: totalAmount, paymentReference: reference,
      items: {create: checked.lines.map(row => ({productId: row.id, name: row.name, unit: row.unit, grade: row.grade,
        quantity: row.quantity, unitPrice: row.unitPrice!, lineTotal: row.unitPrice! * row.quantity}))},
      paymentRequests: {create: {provider, reference, gatewayReference: reference, amount: totalAmount, currency: "NGN", status: "Initialising"}},
      ...(input.deliveryArea ? {delivery: {create: {deliveryMethod: "Delivery partner (to be chosen)", deliveryFee: 0,
        deliveryAddress: input.deliveryArea, deliveryArea: input.deliveryArea, status: "Pending assignment"}}} : {}),
    }});
    return {buyerName: input.name, amount: totalAmount};
  });
  if (!claimed) return shopPaymentStatus(input.access);
  try {
    const checkout = await createPaymentCheckout({provider, reference, amount: claimed.amount, currency: "NGN",
      buyerEmail: input.email, buyerName: claimed.buyerName, buyerPhone: input.access.phone, orderCode: code});
    const url = checkoutUrl(checkout.paymentUrl);
    if (!url || checkout.gatewayReference !== reference) throw new Error("Invalid Paystack checkout response");
    await prisma.paymentRequest.updateMany({where: {reference, provider, status: "Initialising", paidAt: null},
      data: {paymentUrl: url, status: "Pending", providerHttpStatus: checkout.httpStatus, providerError: null}});
  } catch (error) {
    await prisma.paymentRequest.updateMany({where: {reference, provider, status: "Initialising", paidAt: null},
      data: {status: "Failed", providerError: "Could not open Paystack checkout. Try again or review from admin."}});
    console.error("Shop Paystack checkout failed", {reference, kind: error instanceof Error ? error.name : "unknown"});
  }
  return shopPaymentStatus(input.access);
}
