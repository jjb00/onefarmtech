import {prisma} from "@/lib/prisma";
import {sendWhatsAppAdminAlertTemplate, sendWhatsAppTextMessage} from "@/lib/whatsapp/provider";
import {formatWhatsAppNaira} from "@/lib/whatsapp/productCatalogue";
import {isPickupMethod} from "@/lib/orderStatusRules.js";
import {deliveryOptionButtons, deliveryOptionsMessage} from "@/lib/deliveryOptions";
import {mainMenuButton, supportButton, trackButton, sendWithMenuButtons} from "./menuControls";

async function findOrderForWhatsApp(input: {to: string; customerId: string | null; code?: string}) {
  const guest = {customerId: null, source: "WhatsApp", phone: input.to};
  return prisma.order.findFirst({
    where: {
      ...(input.code ? {code: input.code} : {}),
      ...(input.customerId ? {OR: [{customerId: input.customerId}, guest]} : guest),
    },
    orderBy: {createdAt: "desc"},
    select: {
      code: true,
      paymentStatus: true,
      fulfilmentStatus: true,
      totalAmount: true,
      estimatedTotal: true,
      deliveryMethod: true,
      delivery: {
        select: {
          status: true,
          trackingReference: true,
          preferredDate: true,
        },
      },
      paymentRequests: {
        orderBy: {createdAt: "desc"},
        take: 1,
        select: {status: true, paymentUrl: true},
      },
    },
  });
}

function statusMessageForOrder(order: NonNullable<Awaited<ReturnType<typeof findOrderForWhatsApp>>>) {
  const amount = formatWhatsAppNaira(order.totalAmount || order.estimatedTotal);
  const lines = [
    `Order ${order.code}`,
    `Amount: ${amount}`,
    `Payment: ${order.paymentStatus}`,
    `Fulfilment: ${order.fulfilmentStatus}`,
  ];

  // Guarded on delivery method, not just the record's presence -- older
  // pickup orders can still carry a stray Delivery row from before this was
  // fixed at the source (interactiveOrdering.ts), and "Delivery: Pending
  // assignment" on an order the buyer already picked up is just wrong.
  if (order.delivery && !isPickupMethod(order.deliveryMethod)) {
    lines.push(`Delivery: ${order.delivery.status}`);
    if (order.delivery.trackingReference) {
      lines.push(`Tracking: ${order.delivery.trackingReference}`);
    }
  }

  const pendingPayment = order.paymentRequests[0];
  if (pendingPayment && pendingPayment.status !== "Paid" && pendingPayment.paymentUrl) {
    lines.push("", `Pay here: ${pendingPayment.paymentUrl}`);
  }

  return lines.join("\n");
}

/**
 * Sends a real-time, database-backed order status reply for a matched
 * customer. Returns false (does not send anything) if there is no order to
 * report on, so the caller can fall back to routing this to staff instead.
 */
export async function replyWithOrderStatus(input: {to: string; customerId: string | null; code?: string}) {
  const order = await findOrderForWhatsApp(input);
  if (!order) return {sent: false, reason: "no-recent-order" as const};

  await sendWithMenuButtons(input.to, statusMessageForOrder(order), [supportButton, mainMenuButton]);
  return {sent: true, reason: "status-sent" as const, orderCode: order.code};
}

function isPickupDeliveryMethod(deliveryMethod: string) {
  return String(deliveryMethod || "").trim().toLowerCase().includes("pickup");
}

/**
 * Sends a WhatsApp payment confirmation straight to the order's phone
 * number -- not gated on the order having a linked Customer account, since
 * a first-time WhatsApp buyer (the common case for new growth) often
 * doesn't have one yet. This is the buyer's primary channel; the portal
 * message + email in the webhook handlers are supplementary for buyers who
 * do have an account.
 */
export async function sendPaymentConfirmationWhatsApp(order: {
  code: string;
  phone: string;
  deliveryMethod: string;
  fulfilmentStatus: string;
}, amount: number) {
  const pickup = isPickupDeliveryMethod(order.deliveryMethod);
  const nextStep = pickup
    ? "The team will confirm your pickup location and timing shortly."
    : "Next, choose how your order gets to you.";

  const body = [
    `Payment received for order ${order.code} ✅`,
    `Amount: ${formatWhatsAppNaira(amount)}`,
    "",
    `Fulfilment: ${order.fulfilmentStatus}`,
    nextStep,
  ].join("\n");

  if (pickup) {
    await sendWithMenuButtons(order.phone, body, [trackButton, supportButton, mainMenuButton]);
    return;
  }
  // Delivery: goods are paid, the delivery partner is chosen now (fee not included in the payment).
  await sendWhatsAppTextMessage({to: order.phone, body});
  await sendWithMenuButtons(order.phone, deliveryOptionsMessage(), deliveryOptionButtons);
}

/**
 * Op alert to whoever is watching ADMIN_ALERT_WHATSAPP_NUMBER (unconfigured
 * by default -- silently skipped until set). Prefers the approved
 * onefarmtech_admin_payment_alert template, which isn't limited to Meta's
 * 24-hour customer-service window; falls back to plain text if that
 * template isn't configured yet, same as the buyer confirmation above,
 * which Meta will only deliver if the admin number has messaged the
 * business number recently. Callers should treat a failure here as
 * non-fatal -- it must never block settling the payment itself.
 */
export async function notifyAdminOfPaymentConfirmation(order: {
  code: string;
  buyerName: string;
  phone: string;
}, amount: number) {
  const adminNumber = process.env.ADMIN_ALERT_WHATSAPP_NUMBER?.trim();
  if (!adminNumber) return;

  if (process.env.WHATSAPP_ADMIN_ALERT_TEMPLATE_NAME?.trim()) {
    await sendWhatsAppAdminAlertTemplate({
      to: adminNumber,
      orderCode: order.code,
      buyerName: order.buyerName,
      amount: formatWhatsAppNaira(amount),
      buyerPhone: order.phone,
    });
    return;
  }

  const body = [
    `Payment confirmed ✅`,
    `Order ${order.code} -- ${order.buyerName}`,
    `Amount: ${formatWhatsAppNaira(amount)}`,
    `Buyer: ${order.phone}`,
  ].join("\n");

  await sendWhatsAppTextMessage({to: adminNumber, body});
}
