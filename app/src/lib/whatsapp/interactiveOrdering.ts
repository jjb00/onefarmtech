import * as Sentry from "@sentry/nextjs";
import {prisma} from "@/lib/prisma";
import {sendWhatsAppButtonsMessage, sendWhatsAppListMessage, sendWhatsAppTextMessage} from "@/lib/whatsapp/provider";
import {formatWhatsAppNaira, isProductAvailableForWhatsApp} from "@/lib/whatsapp/productCatalogue";
import {looksLikeBasketList, matchesBasketName, MAX_BASKET_LINES, MAX_BASKET_QUANTITY, parseBasketList, parseBasketQuantity} from "@/lib/whatsapp/basketInput";
import {deliveryAddressFromMessage, queueWhatsAppDeliveryQuote} from "@/lib/whatsapp/deliveryQuote";
import {
  cartTotal,
  clearOrderSession,
  getOrderSession,
  upsertOrderSession,
  type WhatsAppCartItem,
} from "@/lib/whatsapp/orderSession";
import {fulfilmentEstimateForStockTypes} from "@/lib/commerce/fulfilmentEstimate";
import {initialFulfilmentStatus, isPickupMethod} from "@/lib/orderStatusRules.js";
import {createAuditLog} from "@/lib/auditLog";
import {replyWithOrderStatus} from "@/lib/whatsapp/statusReply";
import {createPaymentCheckout} from "@/lib/payments/provider";
import {initialisePayment, PaymentInitializationError} from "@/lib/payments/paymentInitialization.js";

const RESET_KEYWORDS = /^(hi|hello|hey|menu|start|restart|good morning|good afternoon|good evening)[!.]?$/i;
const BASKET_EXAMPLE = 'For example: 2 bags of onions and 3 kg of tomatoes.';

const MENU_BUTTONS = [
  {id: "menu_browse", title: "Browse & Order"},
  {id: "menu_track", title: "Track my order"},
  {id: "menu_support", title: "Talk to support"},
];

async function sendMainMenu(to: string) {
  await sendWhatsAppButtonsMessage({
    to,
    body: "Welcome to OneFarmTech 🌱\nWhat would you like to do?",
    buttons: MENU_BUTTONS,
  });
}

async function getOrderableProducts() {
  const products = await prisma.product.findMany({
    where: {status: "Active"},
    orderBy: [{category: "asc"}, {name: "asc"}, {unit: "asc"}, {id: "asc"}],
  });
  return products.filter(isProductAvailableForWhatsApp);
}

async function sendProductList(to: string, requestedPage = 0) {
  const available = await getOrderableProducts();

  if (!available.length) {
    await sendWhatsAppTextMessage({
      to,
      body: "Our produce list is being updated right now. Reply with what you need and the team will confirm shortly.",
    });
    return;
  }

  const pageSize = available.length > 10 ? 8 : 10;
  const pageCount = Math.ceil(available.length / pageSize);
  const page = Math.max(0, Math.min(requestedPage, pageCount - 1));
  const rows = available.slice(page * pageSize, (page + 1) * pageSize).map((product) => ({
    id: `product_${product.id}`,
    title: product.name,
    description: `${formatWhatsAppNaira(product.basePrice)} / ${product.unit}${product.grade !== "Standard" ? ` · ${product.grade}` : ""}`,
  }));
  if (page > 0) rows.push({id: `catalog_page_${page - 1}`, title: "Previous page", description: `Page ${page} of ${pageCount}`});
  if (page + 1 < pageCount) rows.push({id: `catalog_page_${page + 1}`, title: "Next page", description: `Page ${page + 2} of ${pageCount}`});

  await sendWhatsAppListMessage({
    to,
    header: "Today's produce",
    body: `Pick an item, or reply with several products and their quantities in one message. ${BASKET_EXAMPLE}`,
    buttonLabel: "View items",
    sections: [
      {
        title: pageCount > 1 ? `Produce · ${page + 1} of ${pageCount}` : "Available now",
        rows,
      },
    ],
  });
}

function cartSummary(cart: WhatsAppCartItem[]) {
  const lines = cart.map(
    (item) => `${item.quantity} ${item.unit} ${cartItemName(item)} — ${formatWhatsAppNaira(item.unitPrice * item.quantity)}`,
  );
  lines.push("", `Items subtotal: ${formatWhatsAppNaira(cartTotal(cart))}`);
  return lines.join("\n");
}

async function sendCartReview(to: string, cart: WhatsAppCartItem[]) {
  if (!cart.length) {
    await sendWhatsAppTextMessage({to, body: `Your basket is empty. Reply with the items you need. ${BASKET_EXAMPLE}`});
    return;
  }

  const summary = `Your basket:\n\n${cartSummary(cart)}`;
  if (summary.length > 1024) {
    await sendWhatsAppTextMessage({to, body: summary});
  }

  await sendWhatsAppButtonsMessage({
    to,
    body: summary.length > 1024 ? "Review your basket above, then choose what to do next." : summary,
    buttons: [
      {id: "cart_checkout", title: "Checkout"},
      {id: "cart_add_more", title: "Add items"},
      {id: "cart_edit", title: "Edit basket"},
    ],
  });
}

function cartItemName(item: WhatsAppCartItem) {
  return item.grade && item.grade !== "Standard" ? `${item.grade} ${item.name}` : item.name;
}

function makeCartItem(product: {id: string; name: string; unit: string; grade: string; basePrice: number; stockType: string}, quantity: number): WhatsAppCartItem {
  return {productId: product.id, name: product.name, grade: product.grade, unit: product.unit, unitPrice: product.basePrice, quantity, stockType: product.stockType};
}

function cartIsWithinLimits(cart: WhatsAppCartItem[]) {
  return cart.length <= MAX_BASKET_LINES && cart.every((item) => item.quantity <= MAX_BASKET_QUANTITY) && cartTotal(cart) <= 2_000_000_000;
}

async function applyBasketItems(input: {from: string; customerId: string | null; cart: WhatsAppCartItem[]; items: WhatsAppCartItem[]; replace?: boolean}) {
  const next = new Map(input.cart.map((item) => [item.productId, item]));
  for (const item of input.items) {
    next.set(item.productId, {...item, quantity: item.quantity + (input.replace ? 0 : next.get(item.productId)?.quantity || 0)});
  }
  const cart = [...next.values()];
  if (!cartIsWithinLimits(cart)) {
    await sendWhatsAppTextMessage({to: input.from, body: "This basket is too large for automated checkout. No changes were made. Please send a smaller basket or ask the team for a bulk quote."});
    return;
  }
  await upsertOrderSession({phone: input.from, step: "cart_review", cart, customerId: input.customerId});
  await sendCartReview(input.from, cart);
}

async function confirmCurrentBasket(from: string, customerId: string | null, cart: WhatsAppCartItem[]) {
  if (!cart.length) {
    await sendWhatsAppTextMessage({to: from, body: 'Your basket is empty. Reply "menu" to start an order.'});
    return false;
  }
  const products = await prisma.product.findMany({where: {id: {in: cart.map((item) => item.productId)}}});
  const available = new Map(products.filter(isProductAvailableForWhatsApp).map((product) => [product.id, product]));
  const missing = cart.filter((item) => !available.has(item.productId));
  if (missing.length) {
    await sendWhatsAppTextMessage({to: from, body: `These items are no longer available to order: ${missing.map((item) => item.name).join(", ")}. Reply “remove item name” to remove them before checkout.`});
    return false;
  }
  const current = cart.map((item) => makeCartItem(available.get(item.productId)!, item.quantity));
  if (!cartIsWithinLimits(current)) {
    await sendWhatsAppTextMessage({to: from, body: "This basket is too large for automated checkout. Please reduce it or ask the team for a bulk quote."});
    return false;
  }
  if (cart.some((item, index) => item.unit !== current[index].unit)) {
    await sendWhatsAppTextMessage({to: from, body: "A product’s selling unit has changed. Please remove it and add it again from the catalogue before checkout."});
    return false;
  }
  if (cart.some((item, index) => item.unitPrice !== current[index].unitPrice || item.name !== current[index].name ||
    (item.grade || "Standard") !== current[index].grade || item.stockType !== current[index].stockType)) {
    await upsertOrderSession({phone: from, step: "cart_review", cart: current, customerId});
    await sendWhatsAppTextMessage({to: from, body: "One or more item details changed. Please review the updated basket before continuing."});
    await sendCartReview(from, current);
    return false;
  }
  return true;
}

const DELIVERY_CHOICE_BUTTONS = [
  {id: "delivery_courier", title: "Delivery"},
  {id: "delivery_pickup", title: "Pickup"},
  {id: "delivery_self", title: "I'll arrange pickup"},
];

async function sendDeliveryChoice(to: string) {
  await sendWhatsAppButtonsMessage({
    to,
    body: [
      "How would you like to receive your order?",
      "",
      "• Delivery — we deliver to you",
      "• Pickup — collect from one of our locations",
      "• I'll arrange pickup — you sort your own transport",
    ].join("\n"),
    buttons: DELIVERY_CHOICE_BUTTONS,
  });
}

async function sendPickupLocationList(to: string) {
  const locations = await prisma.pickupLocation.findMany({
    where: {status: "Active"},
    orderBy: [{area: "asc"}, {name: "asc"}],
    take: 10,
  });

  if (!locations.length) {
    await sendWhatsAppTextMessage({
      to,
      body: "No pickup locations are available right now. Reply \"menu\" to choose delivery instead, or ask the team directly.",
    });
    return;
  }

  await sendWhatsAppListMessage({
    to,
    header: "Pickup locations",
    body: "Choose where you'd like to collect your order.",
    buttonLabel: "View locations",
    sections: [
      {
        title: "Available now",
        rows: locations.map((location) => ({
          id: `pickup_${location.id}`,
          title: location.name,
          description: location.fee ? `${location.area} · ${formatWhatsAppNaira(location.fee)}` : location.area,
        })),
      },
    ],
  });
}

async function nextOrderCode() {
  const count = await prisma.order.count();
  return `OFT-${String(count + 1).padStart(5, "0")}`;
}

async function checkoutPickup(input: {
  to: string;
  from: string;
  customerId: string | null;
  cart: WhatsAppCartItem[];
  delivery: {method: string; fee?: number};
}) {
  const {cart, delivery} = input;
  if (!isPickupMethod(delivery.method)) throw new Error("Courier orders require a delivery quote before checkout.");

  if (!cart.length) {
    await sendWhatsAppTextMessage({to: input.to, body: 'Your cart is empty. Reply "menu" to start an order.'});
    return;
  }

  const deliveryFee = delivery.fee || 0;
  const subtotal = cartTotal(cart);
  const totalAmount = subtotal + deliveryFee;
  const {label} = fulfilmentEstimateForStockTypes(cart.map((item) => item.stockType));
  const customer = input.customerId ? await prisma.customer.findUnique({where: {id: input.customerId}}) : null;

  const order = await prisma.order.create({
    data: {
      code: await nextOrderCode(),
      customerId: input.customerId,
      buyerName: customer?.name || "WhatsApp buyer",
      phone: input.from,
      buyerType: customer?.buyerType || "WhatsApp buyer",
      orderType: "WhatsApp self-service",
      paymentStatus: "Payment pending",
      fulfilmentStatus: initialFulfilmentStatus(delivery.method, "WhatsApp order received"),
      deliveryMethod: delivery.method,
      deliveryFee,
      source: "WhatsApp",
      sourcePhone: input.from,
      subtotal,
      totalAmount,
      estimatedTotal: totalAmount,
      adminNote: `Created automatically from the WhatsApp ordering flow. Estimated fulfilment: ${label}.`,
      items: {
        create: cart.map((item) => ({
          productId: item.productId,
          name: item.name,
          grade: item.grade || "Standard",
          quantity: item.quantity,
          unit: item.unit,
          unitPrice: item.unitPrice,
          lineTotal: item.unitPrice * item.quantity,
        })),
      },
    },
  });

  const reference = `PAY-${order.code}-${Date.now().toString(36).toUpperCase()}`;

  const pendingRequest = await prisma.paymentRequest.create({
    data: {
      orderId: order.id,
      customerId: input.customerId,
      provider: "Manual",
      reference,
      amount: totalAmount,
      currency: "NGN",
      status: "Pending",
    },
  });

  await prisma.order.update({where: {id: order.id}, data: {paymentReference: reference}});

  await createAuditLog({
    action: "Created order from WhatsApp self-service ordering",
    entityType: "Order",
    entityId: order.id,
    entityLabel: order.code,
    actorName: "WhatsApp bot",
    actorRole: "System",
    newValue: {code: order.code, subtotal, deliveryFee, totalAmount, deliveryMethod: delivery.method, itemCount: cart.length, fulfilmentEstimate: label},
  });

  let paymentUrl: string | null = null;

  try {
    const result = await initialisePayment({
      db: prisma,
      paymentRequestId: pendingRequest.id,
      provider: "Paystack",
      createCheckout: createPaymentCheckout,
    });
    paymentUrl = result.checkout?.paymentUrl || result.paymentRequest?.paymentUrl || null;
  } catch (error) {
    const detail = error instanceof PaymentInitializationError ? `${error.code}: ${error.message}` : String((error as Error)?.message || error);
    Sentry.captureException(error, {tags: {component: "whatsapp-checkout-payment-link"}, extra: {orderCode: order.code, detail}});
  }

  const deliveryLine = deliveryFee
    ? `${delivery.method} (${formatWhatsAppNaira(deliveryFee)}) — Total: ${formatWhatsAppNaira(totalAmount)}`
    : `${delivery.method} — Total: ${formatWhatsAppNaira(totalAmount)}`;

  await sendWhatsAppTextMessage({
    to: input.to,
    body: paymentUrl
      ? [
          `Order ${order.code} received. Thank you!`,
          "",
          cartSummary(cart),
          deliveryLine,
          "",
          `Estimated fulfilment: ${label}.`,
          "",
          `Pay now: ${paymentUrl}`,
          "",
          'Reply "menu" any time for options.',
        ].join("\n")
      : [
          `Order ${order.code} received. Thank you!`,
          "",
          cartSummary(cart),
          deliveryLine,
          "",
          `Estimated fulfilment: ${label}.`,
          "",
          'The team will confirm final pricing and send a payment link shortly. Reply "menu" any time for options.',
        ].join("\n"),
  });

  await clearOrderSession(input.from);
}

/**
 * Routes an inbound WhatsApp message through the interactive ordering
 * flow when it's a button/list reply, a quantity reply while mid-flow, or
 * a fresh shopping-intent message that should surface the main menu.
 * Returns handled: true when this module has fully responded and the
 * webhook's generic pipeline (draft creation, catalogue text auto-reply)
 * should be skipped for this message.
 */
export async function handleInteractiveOrderingMessage(input: {
  from: string;
  body: string;
  message: {type?: string; interactive?: {button_reply?: {id?: string}; list_reply?: {id?: string}}};
  customerId: string | null;
  profileName?: string | null;
  triggerMenu: boolean;
}): Promise<{handled: boolean}> {
  const {from, message, customerId} = input;

  const interactiveReplyId =
    message?.type === "interactive"
      ? message?.interactive?.button_reply?.id || message?.interactive?.list_reply?.id || null
      : null;

  if (interactiveReplyId) {
    const cataloguePage = interactiveReplyId.match(/^catalog_page_(\d{1,5})$/);
    if (interactiveReplyId === "menu_browse" || interactiveReplyId === "cart_add_more" || cataloguePage) {
      await getOrderSession(from);
      await upsertOrderSession({phone: from, step: "browsing", customerId});
      await sendProductList(from, cataloguePage ? Number(cataloguePage[1]) : 0);
      return {handled: true};
    }

    if (interactiveReplyId === "cart_edit") {
      const session = await getOrderSession(from);
      await upsertOrderSession({phone: from, step: "cart_review", cart: session?.cart || [], customerId});
      await sendWhatsAppTextMessage({to: from, body: "Reply “set 2 bags of onions” to change a quantity, “remove onions” to remove an item, or “cancel basket” to clear the basket. You can then reply “basket” to review it."});
      return {handled: true};
    }

    if (interactiveReplyId === "menu_track") {
      const result = await replyWithOrderStatus({to: from, customerId});
      if (!result.sent) {
        await sendWhatsAppTextMessage({
          to: from,
          body: 'We could not find a recent order for this number. Reply "menu" for options or ask the team directly.',
        });
      }
      return {handled: true};
    }

    if (interactiveReplyId === "menu_support") {
      // "Talk to support" used to be a dead end -- a canned "someone will
      // reach out" reply with no routing, even though a real-time order/
      // payment answer was already one function call away. Try that first;
      // only fall back to a human handoff for buyers with nothing to check.
      const statusResult = await replyWithOrderStatus({to: from, customerId});
      if (!statusResult.sent) {
        await sendWhatsAppButtonsMessage({
          to: from,
          body: "How can we help?",
          buttons: [
            {id: "support_issue", title: "Report an issue"},
            {id: "support_other", title: "Something else"},
          ],
        });
      }
      return {handled: true};
    }

    if (interactiveReplyId === "support_issue" || interactiveReplyId === "support_other") {
      await sendWhatsAppTextMessage({
        to: from,
        body: "Got it -- describe what's going on and a team member will follow up here shortly.",
      });
      return {handled: true};
    }

    if (interactiveReplyId.startsWith("product_")) {
      const productId = interactiveReplyId.slice("product_".length);
      const product = await prisma.product.findUnique({where: {id: productId}});

      if (!product || !isProductAvailableForWhatsApp(product)) {
        await sendWhatsAppTextMessage({to: from, body: 'That item is no longer available. Reply "menu" to see current options.'});
        return {handled: true};
      }

      const session = await getOrderSession(from);
      await upsertOrderSession({phone: from, step: "awaiting_quantity", cart: session?.cart || [], pendingProductId: product.id, customerId});
      await sendWhatsAppTextMessage({
        to: from,
        body: `How many ${product.unit} of ${product.name} would you like? Just reply with a number.`,
      });
      return {handled: true};
    }

    if (interactiveReplyId === "cart_checkout") {
      const session = await getOrderSession(from);
      if (!await confirmCurrentBasket(from, customerId, session?.cart || [])) return {handled: true};
      await upsertOrderSession({phone: from, step: "awaiting_delivery_choice", customerId});
      await sendDeliveryChoice(from);
      return {handled: true};
    }

    if (DELIVERY_CHOICE_BUTTONS.some((button) => button.id === interactiveReplyId)) {
      const session = await getOrderSession(from);
      if (session?.step !== "awaiting_delivery_choice" || !session.cart.length) {
        await sendCartReview(from, session?.cart || []);
        return {handled: true};
      }

      if (interactiveReplyId === "delivery_courier") {
        await upsertOrderSession({phone: from, step: "awaiting_delivery_address", customerId});
        await sendWhatsAppTextMessage({to: from, body: "Please reply with your delivery address, including the street, area and city. The team will confirm availability and the delivery fee before sending a payment link."});
      } else if (interactiveReplyId === "delivery_pickup") {
        await upsertOrderSession({phone: from, step: "awaiting_pickup_location", customerId});
        await sendPickupLocationList(from);
      } else if (await confirmCurrentBasket(from, customerId, session.cart)) {
        await checkoutPickup({to: from, from, customerId, cart: session.cart, delivery: {method: "Self-arranged pickup"}});
      }
      return {handled: true};
    }

    if (interactiveReplyId.startsWith("pickup_")) {
      const locationId = interactiveReplyId.slice("pickup_".length);
      const location = await prisma.pickupLocation.findUnique({where: {id: locationId}});

      if (!location || location.status !== "Active") {
        await sendWhatsAppTextMessage({to: from, body: 'That pickup location is no longer available. Reply "menu" to try again.'});
        return {handled: true};
      }

      const session = await getOrderSession(from);
      if (session?.step !== "awaiting_pickup_location") {
        await sendCartReview(from, session?.cart || []);
        return {handled: true};
      }
      if (!await confirmCurrentBasket(from, customerId, session.cart)) return {handled: true};
      await checkoutPickup({
        to: from,
        from,
        customerId,
        cart: session.cart,
        delivery: {
          method: `Pickup — ${location.name} (${location.area})`,
          fee: location.fee,
        },
      });
      return {handled: true};
    }

    if (interactiveReplyId === "cart_cancel") {
      await clearOrderSession(from);
      await sendWhatsAppTextMessage({to: from, body: 'Order cancelled. Reply "menu" any time to start again.'});
      return {handled: true};
    }

    return {handled: false};
  }

  // Buyers are repeatedly told to reply "menu" to escape a stuck or
  // unwanted step (empty cart, unavailable item, cancelled order). A
  // greeting or reset word must win over whatever step an old session is
  // parked on, or that promise is a dead end and the bot looks broken.
  const body = String(input.body || "").trim();
  if (RESET_KEYWORDS.test(body)) {
    if (/^restart[!.]?$/i.test(body)) await clearOrderSession(from);
    await sendMainMenu(from);
    return {handled: true};
  }

  const session = await getOrderSession(from);
  const cart = session?.cart || [];
  if (/^cancel basket[!.]?$/i.test(body)) {
    await clearOrderSession(from);
    await sendWhatsAppTextMessage({to: from, body: 'Basket cleared. Reply "menu" to start again.'});
    return {handled: true};
  }
  if (/^(?:view )?basket[!.]?$/i.test(body)) {
    await sendCartReview(from, cart);
    return {handled: true};
  }
  const removeMatch = body.match(/^remove\s+(.+)$/i);
  if (session && removeMatch) {
    const matching = cart.filter((item) =>
      [item.name, cartItemName(item), `${item.unit} ${item.name}`, `${item.unit} ${cartItemName(item)}`]
        .some((name) => matchesBasketName(name, removeMatch[1])),
    );
    if (matching.length !== 1) {
      await sendWhatsAppTextMessage({to: from, body: matching.length ? "More than one item matches. Include the unit or grade, for example “remove bag onions”." : "I couldn't find that item in your basket. Reply “basket” to see what's there."});
      return {handled: true};
    }
    const next = cart.filter((item) => item.productId !== matching[0].productId);
    await upsertOrderSession({phone: from, step: "cart_review", cart: next, customerId});
    await sendCartReview(from, next);
    return {handled: true};
  }

  const setMatch = body.match(/^set\s+(.+)$/i);
  if (session?.step === "awaiting_delivery_address" && cart.length && body && !setMatch && (!message.type || message.type === "text")) {
    const address = deliveryAddressFromMessage(body);
    if (!address || (looksLikeBasketList(body) && /\b\d+\s*(?:kg|bags?|baskets?|pieces?)\b/i.test(body))) {
      await sendWhatsAppTextMessage({to: from, body: "Please send your delivery address as text, including the street, area and city."});
      return {handled: true};
    }
    if (!await confirmCurrentBasket(from, customerId, cart)) return {handled: true};
    const customer = customerId ? await prisma.customer.findUnique({where: {id: customerId}, select: {name: true, buyerType: true}}) : null;
    const request = await queueWhatsAppDeliveryQuote(prisma, {
      sessionId: session.id,
      sessionUpdatedAt: session.updatedAt,
      buyerName: customer?.name || input.profileName || "WhatsApp buyer",
      buyerType: customer?.buyerType || "WhatsApp buyer",
      phone: from,
      address,
      items: cart.map((item) => `${item.quantity} ${item.unit} ${cartItemName(item)}`).join("\n"),
    });
    if (request) {
      await sendWhatsAppTextMessage({to: from, body: `Your delivery request is with the team.\n\n${cartSummary(cart)}\n\nThe delivery fee is pending. We’ll confirm availability and the full total before sending a payment link.`})
        .catch((error: unknown) => Sentry.captureException(error, {tags: {component: "whatsapp-delivery-quote-reply"}, extra: {requestId: request.id}}));
    }
    return {handled: true};
  }

  if (((session && setMatch) || looksLikeBasketList(body)) && !/^\d+$/.test(body) && (!message.type || message.type === "text")) {
    const requested = parseBasketList(setMatch?.[1] || body, await getOrderableProducts());
    if (requested.issues.length) {
      await sendWhatsAppTextMessage({to: from, body: `${requested.issues.slice(0, 4).join("\n")}\n\nNothing was added. ${BASKET_EXAMPLE}`});
      return {handled: true};
    }
    if (setMatch && (requested.items.length !== 1 || !cart.some((item) => item.productId === requested.items[0].product.id))) {
      await sendWhatsAppTextMessage({to: from, body: "To change a quantity, use “set” with one item already in your basket. Reply “basket” to see your items."});
      return {handled: true};
    }
    await applyBasketItems({from, customerId, cart, items: requested.items.map(({product, quantity}) => makeCartItem(product, quantity)), replace: Boolean(setMatch)});
    return {handled: true};
  }

  if (session?.step === "awaiting_quantity" && session.pendingProductId) {
    const quantity = parseBasketQuantity(body);

    if (quantity === null) {
      await sendWhatsAppTextMessage({to: from, body: "Please reply with a whole number, for example 2."});
      return {handled: true};
    }

    const product = await prisma.product.findUnique({where: {id: session.pendingProductId}});

    if (!product || !isProductAvailableForWhatsApp(product)) {
      await upsertOrderSession({phone: from, step: "cart_review", cart, customerId});
      await sendWhatsAppTextMessage({to: from, body: 'That item is no longer available. Reply "menu" to see current options.'});
      return {handled: true};
    }

    await applyBasketItems({from, customerId, cart, items: [makeCartItem(product, quantity)]});
    return {handled: true};
  }

  if (input.triggerMenu && !session) {
    await sendMainMenu(from);
    return {handled: true};
  }

  return {handled: false};
}
