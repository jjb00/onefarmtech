import * as Sentry from "@sentry/nextjs";
import {randomUUID} from "node:crypto";
import {prisma} from "@/lib/prisma";
import {sendWhatsAppButtonsMessage, sendWhatsAppListMessage, sendWhatsAppTextMessage} from "@/lib/whatsapp/provider";
import {formatWhatsAppNaira, liveWhatsAppCatalogue} from "@/lib/whatsapp/productCatalogue";
import {catalogueListPage} from "@/lib/whatsapp/catalogueNavigation";
import {readNumberedSelection} from "@/lib/whatsapp/catalogueJourney";
import {basketButton, mainMenuButton, orderInChatButton, supportButton, sendMainMenu, sendWithMenuButtons} from "@/lib/whatsapp/menuControls";
import {looksLikeBasketList, matchesBasketName, MAX_BASKET_LINES, MAX_BASKET_QUANTITY, parseBasketList} from "@/lib/whatsapp/basketInput";
import {deliveryAddressFromMessage} from "@/lib/whatsapp/deliveryQuote";
import {deliveryOptionById, deliveryOptionPrefix, deliveryRangeText} from "@/lib/deliveryOptions";
import {deliveryAnswer, howToAnswer, paymentAnswer, pickupAnswer} from "@/lib/whatsapp/faqReplies";
import {isWhatsAppChatOrder, queueWhatsAppProductQuote, receiveWhatsAppCatalogueOrder, receiveWhatsAppChatOrder} from "@/lib/whatsapp/productQuote";
import {buyerChatIntent, productsMentioned} from "@/lib/whatsapp/chatIntent";
import {readStorefrontCart} from "@/lib/whatsapp/nativeCatalogue";
import {readOrderFlowReply, sameOrderFlowUnit} from "@/lib/whatsapp/orderFlow";
import {oneFarmStorefront} from "@/lib/whatsapp/oneFarmStorefront";
import {handleBrowseOrderReply, sendBrowseAndShop, sendBrowseOrder} from "@/lib/whatsapp/browseOrder";
import {recordOperationalEvent} from "@/lib/operationalEvents";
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
const BASKET_EXAMPLE = "Example: 2 baskets tomatoes, 1 crate eggs.";
const CHAT_ORDER_PROMPT = "Send all your items and quantities in one message.\n\nExample: Order: 2 baskets of tomatoes, 1 crate of eggs.\n\nWe’ll confirm the total before payment.";

async function getLiveCatalogue() {
  return liveWhatsAppCatalogue(await prisma.product.findMany({where: {status: "Active"}}));
}

async function answerProductQuestion(to: string, body: string, topic: "price" | "availability") {
  const products = productsMentioned(body, await getLiveCatalogue());
  if (!products.length) {
    await sendWithMenuButtons(to, "I couldn’t match a product in your message to our current list. Send its name, or ask the team to check.", [orderInChatButton, supportButton]);
    return;
  }
  const rows = products.slice(0, 8).map((product) => {
    const title = product.grade === "Standard" ? product.name : `${product.name} (${product.grade})`;
    const limited = ["seasonal", "limited"].includes(product.availability.toLowerCase());
    const supply = limited ? ` · ${product.availability}; confirm availability` : "";
    return product.requiresQuote
      ? `${title} · by the ${product.unit}${supply}. The team needs to confirm the price.`
      : `${title}: ${formatWhatsAppNaira(product.basePrice)} per ${product.unit}${supply}.`;
  });
  const next = topic === "availability" ? "We’ll confirm what can be supplied when you order." : "Want to order? Send the products and quantities in one message.";
  await sendWithMenuButtons(to, `${rows.join("\n")}\n\n${next}`, [orderInChatButton, supportButton]);
}

function cartSummary(cart: WhatsAppCartItem[]) {
  const lines = cart.map(
    (item) => `${item.quantity} ${item.unit} ${cartItemName(item)} — ${item.quoteOnly ? "To confirm" : formatWhatsAppNaira(item.unitPrice * item.quantity)}`,
  );
  lines.push("", cartNeedsQuote(cart) ? "The team will confirm the basket total before payment." : `Items subtotal: ${formatWhatsAppNaira(cartTotal(cart))}`);
  return lines.join("\n");
}

async function sendCartReview(to: string, cart: WhatsAppCartItem[], note?: string) {
  if (!cart.length) {
    await sendMainMenu(to, "Your basket is empty. Choose Browse & Order to start an order.");
    return;
  }

  const summary = `Your basket:\n\n${cartSummary(cart)}${note ? `\n\n${note}` : ""}`;
  if (summary.length > 1024) {
    for (const part of summary.match(/[\s\S]{1,3500}(?:\n|$)|[\s\S]{1,3500}/g) || []) await sendWhatsAppTextMessage({to, body: part});
  }

  await sendWhatsAppButtonsMessage({
    to,
    body: summary.length > 1024 ? "Review your basket above, then choose what to do next." : summary,
    buttons: [
      cartNeedsQuote(cart) ? {id: "cart_quote", title: "Request a quote"} : {id: "cart_checkout", title: "Checkout"},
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

function reviewItem(product: Awaited<ReturnType<typeof getLiveCatalogue>>[number], quantity: number): WhatsAppCartItem {
  const item = makeCartItem(product,quantity);
  return product.requiresQuote || /^(limited|seasonal)$/i.test(product.availability) ? {...item, unitPrice:0, quoteOnly:true} : item;
}

function cartIsWithinLimits(cart: WhatsAppCartItem[]) {
  return cart.length <= MAX_BASKET_LINES && cart.every((item) => item.quantity <= MAX_BASKET_QUANTITY) && cartTotal(cart) <= 2_000_000_000;
}

function cartNeedsQuote(cart: WhatsAppCartItem[]) {
  return cart.some(item => item.quoteOnly) || !cartIsWithinLimits(cart);
}

async function applyBasketItems(input: {from: string; customerId: string | null; cart: WhatsAppCartItem[]; items: WhatsAppCartItem[]; replace?: boolean}) {
  const next = new Map(input.cart.map((item) => [item.productId, item]));
  for (const item of input.items) {
    next.set(item.productId, {...item, quantity: item.quantity + (input.replace ? 0 : next.get(item.productId)?.quantity || 0)});
  }
  const cart = [...next.values()];
  if (!cartIsWithinLimits(cart)) {
    await sendWithMenuButtons(input.from, "This basket is too large for automated checkout. No changes were made. Try a smaller basket or ask the team for a bulk quote.", [basketButton, supportButton, mainMenuButton]);
    return;
  }
  await upsertOrderSession({phone: input.from, step: "cart_review", cart, customerId: input.customerId});
  await sendCartReview(input.from, cart);
}

async function confirmCurrentBasket(from: string, customerId: string | null, cart: WhatsAppCartItem[]) {
  if (!cart.length) {
    await sendCartReview(from, []);
    return false;
  }
  if (cartNeedsQuote(cart)) {
    await sendCartReview(from, cart);
    return false;
  }
  const catalogue = await getLiveCatalogue();
  const needsConfirmation = (p: (typeof catalogue)[number]) => p.requiresQuote || /^(limited|seasonal)$/i.test(p.availability);
  const quoted = cart.filter((item) => catalogue.some((product) => needsConfirmation(product) && product.productIds.includes(item.productId)));
  if (quoted.length) {
    const ids = new Set(quoted.map(item => item.productId));
    const updated = cart.map(item => ids.has(item.productId) ? {...item, quoteOnly:true, unitPrice:0} : item);
    await upsertOrderSession({phone:from, customerId, step:"cart_review", cart:updated});
    await sendCartReview(from, updated, "Stock or price has changed. You can request one quote for this basket. Nothing was charged.");
    return false;
  }
  const available = new Map(catalogue.filter((product) => !product.requiresQuote).flatMap((product) => product.productIds.map((id) => [id, product] as const)));
  const missing = cart.filter((item) => !available.has(item.productId));
  if (missing.length) {
    await sendWithMenuButtons(from, `These items are no longer available to order: ${missing.map((item) => item.name).join(", ")}. Remove them before checkout.`, [{id: "cart_edit", title: "Edit basket"}, orderInChatButton, mainMenuButton]);
    return false;
  }
  const current = cart.map((item) => makeCartItem(available.get(item.productId)!, item.quantity));
  if (!cartIsWithinLimits(current)) {
    await sendWithMenuButtons(from, "This basket is too large for automated checkout. Reduce the quantity or ask the team for a bulk quote.", [{id: "cart_edit", title: "Edit basket"}, supportButton, mainMenuButton]);
    return false;
  }
  if (cart.some((item, index) => item.unit !== current[index].unit)) {
    await sendWithMenuButtons(from, "A product’s selling unit has changed. Remove it and ask the team to confirm the new selling unit.", [{id: "cart_edit", title: "Edit basket"}, orderInChatButton, mainMenuButton]);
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
  mainMenuButton,
];
const SELF_PICKUP_BUTTON = {id: "delivery_self", title: "Arrange my own pickup"};

async function sendDeliveryChoice(to: string) {
  await sendWhatsAppButtonsMessage({
    to,
    body: [
      "How would you like to receive your order?",
      "",
      `• Delivery — pay for your items now, then choose a delivery partner (typically ${deliveryRangeText()}, not included in your payment)`,
      "• Pickup — collect from our office for free, or choose another collection point",
    ].join("\n"),
    buttons: DELIVERY_CHOICE_BUTTONS,
  });
}

async function sendPickupLocationList(to: string, requestedPage = 0) {
  const locations = await prisma.pickupLocation.findMany({
    where: {status: "Active"},
    orderBy: [{area: "asc"}, {name: "asc"}, {id: "asc"}],
  });

  if (!locations.length) {
    await sendWithMenuButtons(to, "No collection points are available right now. You can arrange your own pickup or go back to delivery options.", [SELF_PICKUP_BUTTON, {id: "cart_checkout", title: "Delivery options"}, mainMenuButton]);
    return;
  }

  const footer = [SELF_PICKUP_BUTTON, {id: "cart_checkout", title: "Delivery options"}, mainMenuButton];
  const {entries, page, pageCount} = catalogueListPage(locations, requestedPage, footer.length);
  const rows = entries.map((location) => ({
    id: `pickup_${location.id}`,
    title: location.name,
    description: location.fee ? `${location.area} · ${formatWhatsAppNaira(location.fee)}` : location.area,
  }));
  if (page > 0) rows.push({id: `pickup_page_${page - 1}`, title: "Previous locations", description: `Page ${page} of ${pageCount}`});
  if (page + 1 < pageCount) rows.push({id: `pickup_page_${page + 1}`, title: "More locations", description: `Page ${page + 2} of ${pageCount}`});
  await sendWhatsAppListMessage({
    to,
    header: "Pickup locations",
    body: "Choose a collection point or arrange your own pickup.",
    buttonLabel: "Pickup options",
    sections: [{title: "Available now", rows}, {title: "Other options", rows: footer}],
  });
}

async function checkoutPickup(input: {
  to: string;
  from: string;
  customerId: string | null;
  cart: WhatsAppCartItem[];
  session: Pick<NonNullable<Awaited<ReturnType<typeof getOrderSession>>>, "id" | "step" | "updatedAt">;
  profileName?: string | null;
  delivery: {method: string; fee?: number};
  // Delivery orders: items are paid now; the delivery partner is chosen on WhatsApp after payment.
  courierAddress?: string;
}) {
  const {cart, delivery} = input;
  if (!isPickupMethod(delivery.method) && !input.courierAddress) throw new Error("Courier orders need a delivery address before checkout.");

  if (!cart.length) {
    await sendCartReview(input.to, []);
    return;
  }

  const deliveryFee = delivery.fee || 0;
  const subtotal = cartTotal(cart);
  const totalAmount = subtotal + deliveryFee;
  const {label} = fulfilmentEstimateForStockTypes(cart.map((item) => item.stockType));
  const customer = input.customerId ? await prisma.customer.findUnique({where: {id: input.customerId}}) : null;

  const code = `OFT-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
  const reference = `PAY-${code}`;
  const order = await prisma.$transaction(async (tx) => {
    // Consume exactly the confirmed basket and save the admin order, its
    // lines and pending payment together. Double taps cannot create two.
    const claimed = await tx.whatsAppOrderSession.deleteMany({where: {
      id: input.session.id, phone: input.from, step: input.session.step, updatedAt: input.session.updatedAt,
      expiresAt: {gt: new Date()},
    }});
    if (!claimed.count) return null;
    return tx.order.create({data: {
      code,
      customerId: input.customerId,
      buyerName: customer?.name || input.profileName?.trim().slice(0, 100) || "WhatsApp buyer",
      phone: input.from,
      buyerType: customer?.buyerType || "WhatsApp buyer",
      orderType: "WhatsApp self-service",
      paymentStatus: "Payment pending",
      fulfilmentStatus: initialFulfilmentStatus(delivery.method, "WhatsApp order received"),
      deliveryMethod: delivery.method,
      deliveryFee,
      ...(input.courierAddress ? {deliveryNote: input.courierAddress, delivery: {create: {
        customerId: input.customerId, deliveryMethod: "Delivery partner (to be chosen)", deliveryFee: 0,
        deliveryAddress: input.courierAddress, deliveryArea: input.courierAddress, status: "Pending assignment"}}} : {}),
      source: "WhatsApp",
      sourcePhone: input.from,
      subtotal,
      totalAmount,
      estimatedTotal: totalAmount,
      paymentReference: reference,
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
      paymentRequests: {create: {customerId: input.customerId, provider: "Manual", reference, amount: totalAmount, currency: "NGN", status: "Pending"}},
    }, select: {id: true, code: true, paymentRequests: {where: {reference}, select: {id: true}}}});
  });

  if (!order) {
    await sendWithMenuButtons(input.to, "This basket was already submitted or has changed. Check your recent orders or reopen your basket.", [{id: "menu_track", title: "Track my order"}, basketButton]);
    return;
  }

  await createAuditLog({
    action: "Created order from WhatsApp self-service ordering",
    entityType: "Order",
    entityId: order.id,
    entityLabel: order.code,
    actorName: "WhatsApp bot",
    actorRole: "System",
    newValue: {code: order.code, subtotal, deliveryFee, totalAmount, deliveryMethod: delivery.method, itemCount: cart.length, fulfilmentEstimate: label},
  }).catch((error: unknown) => Sentry.captureException(error, {tags: {component: "whatsapp-checkout-audit"}, extra: {orderCode: order.code}}));

  let paymentUrl: string | null = null;

  try {
    const result = await initialisePayment({
      db: prisma,
      paymentRequestId: order.paymentRequests[0].id,
      provider: "Paystack",
      createCheckout: createPaymentCheckout,
    });
    paymentUrl = result.checkout?.paymentUrl || result.paymentRequest?.paymentUrl || null;
  } catch (error) {
    const detail = error instanceof PaymentInitializationError ? `${error.code}: ${error.message}` : String((error as Error)?.message || error);
    Sentry.captureException(error, {tags: {component: "whatsapp-checkout-payment-link"}, extra: {orderCode: order.code, detail}});
  }

  const deliveryLine = input.courierAddress
    ? `Delivery to ${input.courierAddress} — Items total: ${formatWhatsAppNaira(totalAmount)} (delivery fee not included)`
    : deliveryFee
      ? `${delivery.method} (${formatWhatsAppNaira(deliveryFee)}) — Total: ${formatWhatsAppNaira(totalAmount)}`
      : `${delivery.method} — Total: ${formatWhatsAppNaira(totalAmount)}`;
  const afterPayment = input.courierAddress
    ? [`After you pay, you’ll choose a delivery partner here (typically ${deliveryRangeText()}), or you can collect from our office for free.`, ""]
    : [];

  await sendMainMenu(input.to, paymentUrl
      ? [
          `Order ${order.code} received. Thank you!`,
          "",
          cartSummary(cart),
          deliveryLine,
          "",
          `Estimated fulfilment: ${label}.`,
          "",
          ...afterPayment,
          `Pay now: ${paymentUrl}`,
        ].join("\n")
      : [
          `Order ${order.code} received. Thank you!`,
          "",
          cartSummary(cart),
          deliveryLine,
          "",
          `Estimated fulfilment: ${label}.`,
          "",
          "The team will confirm final pricing and send a payment link shortly.",
        ].join("\n"))
    .catch((error: unknown) => Sentry.captureException(error, {tags: {component: "whatsapp-checkout-confirmation"}, extra: {orderCode: order.code}}));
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
  message: {type?: string; order?: unknown; interactive?: {button_reply?: {id?: string}; list_reply?: {id?: string}; nfm_reply?: {response_json?: string}}};
  customerId: string | null;
  profileName?: string | null;
  messageId?: string | null;
  replayed?: boolean;
  session?: Awaited<ReturnType<typeof getOrderSession>>;
}): Promise<{handled: boolean}> {
  const {from, message, customerId} = input;

  if (isWhatsAppChatOrder(message.type, input.body)) {
    const items = input.body.trim().replace(/^order\s*:\s*/i, "").trim();
    if (!/[\p{L}]/u.test(items) || items.length > 1800) {
      if (!input.replayed) await sendWithMenuButtons(from, CHAT_ORDER_PROMPT, [supportButton]);
      return {handled: true};
    }
    if (!input.messageId) throw new Error("WhatsApp chat order is missing its message ID.");
    const customer = customerId ? await prisma.customer.findUnique({where: {id: customerId}, select: {name: true, buyerType: true}}) : null;
    const request = await receiveWhatsAppChatOrder(prisma, {
      messageId: input.messageId, phone: from, buyerName: customer?.name || input.profileName || "WhatsApp buyer",
      buyerType: customer?.buyerType || "WhatsApp buyer", items,
    });
    if (request.created) await sendWhatsAppTextMessage({
      to: from,
      body: `We received your order request (ref: ${request.id.slice(-8).toUpperCase()}). Our team will confirm availability, delivery or pickup, and the total before payment. Nothing has been charged.`,
    }).catch(error => Sentry.captureException(error, {tags: {component: "whatsapp-chat-order-receipt"}, extra: {requestId: request.id}}));
    return {handled: true};
  }

  if (message.type === "interactive" && message.interactive?.nfm_reply) {
    const selected = readOrderFlowReply(message.interactive.nfm_reply.response_json, process.env.WHATSAPP_APP_SECRET, from);
    if (!selected) {
      await sendWithMenuButtons(from, "That form is no longer in use. Your basket is unchanged. Choose Browse & Order to start a new order.", [orderInChatButton, basketButton]);
      return {handled: true};
    }
    const session = input.session === undefined ? await getOrderSession(from) : input.session;
    const live = await getLiveCatalogue();
    const byId = new Map(live.flatMap(p => p.productIds.map(id => [id, p] as const)));
    const merged = new Map((session?.cart || []).map(item => [item.productId, item]));
    for (const pick of selected) {
      const product = byId.get(pick.productId);
      const productId = product?.id || pick.productId;
      const sameUnit = product && sameOrderFlowUnit(product.unit, pick.unitTag);
      const quantity = sameUnit ? Math.max(merged.get(productId)?.quantity || 1, 1) : 1;
      const ready = product && sameUnit && !product.requiresQuote && product.basePrice > 0 && /^(available|in stock)$/i.test(product.availability);
      const item: WhatsAppCartItem = ready ? makeCartItem(product, quantity) : {
        productId, name: product?.name || `Catalogue item ${pick.productId}`, unit: sameUnit ? product.unit : "×",
        quantity, unitPrice: 0, quoteOnly: true, stockType: product?.stockType || "Fresh sourced",
      };
      merged.set(productId, item);
    }
    if (merged.size > MAX_BASKET_LINES) {
      await sendWithMenuButtons(from, `Your basket can hold up to ${MAX_BASKET_LINES} lines. Nothing was changed. Send a smaller selection or ask the team for a larger order.`, [basketButton, supportButton]);
      return {handled: true};
    }
    const cart = [...merged.values()];
    await upsertOrderSession({phone: from, step: "cart_review", cart, customerId});
    await recordOperationalEvent({category: "WhatsApp order form", severity: "Info", summary: "Order form saved to buyer basket",
      metadata: {rowCount: selected.length, needsQuote: cartNeedsQuote(cart)}});
    await sendCartReview(from, cart, cartNeedsQuote(cart)
      ? "Your selections are saved. Tap Request a quote to send one basket to the team. Nothing has been charged."
      : "Your selections are saved together. If you need to change quantities, choose Edit basket. Nothing has been charged.");
    return {handled: true};
  }

  if (message.type === "order") {
    const selection = readStorefrontCart(oneFarmStorefront, message.order, await getLiveCatalogue());
    if (!selection) {
      const raw = message.order as {product_items?: unknown} | null;
      await recordOperationalEvent({category: "WhatsApp native cart", severity: "Warning", summary: "Received cart could not be read", metadata: {rowCount: Array.isArray(raw?.product_items) ? raw.product_items.length : null, hasOrder: !!raw}});
      if (!input.replayed) await sendWithMenuButtons(from, "I couldn’t read that WhatsApp cart. No order was recorded or payment taken. Tap Talk to support for help.", [supportButton]);
      return {handled: true};
    }
    if (!input.messageId) throw new Error("Native WhatsApp order is missing its message ID.");
    const customer = customerId ? await prisma.customer.findUnique({where: {id: customerId}, select: {name: true, buyerType: true}}) : null;
    const request = await receiveWhatsAppCatalogueOrder(prisma, {
      messageId: input.messageId, phone: from, buyerName: customer?.name || input.profileName || "WhatsApp buyer",
      buyerType: customer?.buyerType || "WhatsApp buyer",
      lines: selection.lines.map(line => ({
        retailerId: line.key, name: line.label, unit: line.unit, quantity: line.quantity,
        productId: selection.trustedCatalogue && line.unit ? line.product?.id || null : null,
        confirmedUnitPrice: line.ready && line.product ? line.product.basePrice : null,
      })),
    });
    if (!request?.created) return {handled: true};
    const count = selection.lines.reduce((sum, line) => sum + line.quantity, 0);
    const reference = request.id.slice(-8).toUpperCase();
    await sendWhatsAppTextMessage({to: from, body: `We received your order for ${count} ${count === 1 ? "item" : "items"} (ref: ${reference}). We’ll confirm availability, delivery or pickup, and the final total before payment. Nothing has been charged.`})
      .catch(error => Sentry.captureException(error, {tags: {component: "whatsapp-catalogue-order-receipt"}, extra: {requestId: request.id}}));
    await recordOperationalEvent({category: "WhatsApp native cart", severity: "Info", summary: "Native cart received in admin",
      relatedType: "OrderRequest", relatedId: request.id,
      metadata: {rowCount: selection.lines.length, readyCount: selection.lines.filter(line => line.ready).length, catalogueMatched: selection.trustedCatalogue}});
    return {handled: true};
  }

  const interactiveReplyId =
    message?.type === "interactive"
      ? message?.interactive?.button_reply?.id || message?.interactive?.list_reply?.id || null
      : null;

  if (interactiveReplyId) {
    if (await handleBrowseOrderReply({...input, id: interactiveReplyId})) return {handled: true};
    if (interactiveReplyId === "order_in_chat") {
      await sendBrowseOrder(from);
      return {handled: true};
    }

    if (interactiveReplyId === mainMenuButton.id) {
      const session = await getOrderSession(from);
      await sendMainMenu(from, undefined, Boolean(session?.cart.length));
      return {handled: true};
    }

    if (interactiveReplyId === basketButton.id) {
      const session = await getOrderSession(from);
      if (!session?.cart.length) {
        await sendMainMenu(from, "There’s no active basket. To check a submitted order, tap Track my order or Talk to support.");
        return {handled: true};
      }
      if (session) await upsertOrderSession({phone: from, step: "cart_review", cart: session.cart, customerId});
      await sendCartReview(from, session?.cart || []);
      return {handled: true};
    }

    if (interactiveReplyId === "menu_browse" || /^(?:catalog_|product_)/.test(interactiveReplyId)) {
      await sendBrowseAndShop(from);
      return {handled: true};
    }

    if (interactiveReplyId === "cart_add_more") {
      await sendBrowseAndShop(from);
      return {handled: true};
    }

    if (interactiveReplyId === "cart_edit") {
      const session = await getOrderSession(from);
      if (!session?.cart.length) {
        await sendWithMenuButtons(from, "To change an order you already sent, talk to the team so they can update the right order.", [supportButton]);
        return {handled: true};
      }
      await upsertOrderSession({phone: from, step: "cart_review", cart: session?.cart || [], customerId});
      await sendWithMenuButtons(from, "Send “set 2 bags of onions” to change a quantity or “remove onions” to remove an item.", [basketButton, {id: "cart_cancel_confirm", title: "Clear basket"}, mainMenuButton]);
      return {handled: true};
    }

    if (interactiveReplyId === "menu_track") {
      const result = await replyWithOrderStatus({to: from, customerId});
      if (!result.sent) {
        await sendWithMenuButtons(from, "We couldn’t find a recent order for this number. If you ordered on another number, the team can help.", [supportButton, mainMenuButton]);
      }
      return {handled: true};
    }

    if (interactiveReplyId === "cart_quote") {
      const session = await getOrderSession(from);
      if (!session?.cart.length || !cartNeedsQuote(session.cart)) {
        await sendCartReview(from, session?.cart || []);
        return {handled: true};
      }
      const customer = customerId ? await prisma.customer.findUnique({where: {id: customerId}, select: {name: true, buyerType: true}}) : null;
      const items = session.cart.map(item => `${item.quantity} ${item.unit} ${cartItemName(item)}${item.quoteOnly ? " (price, stock or unit to confirm)" : ""}`);
      const request = await queueWhatsAppProductQuote(prisma, {messageId: input.messageId, buyerName: customer?.name || input.profileName || "WhatsApp buyer",
        buyerType: customer?.buyerType || "WhatsApp buyer", phone: from, items: items.join("\n"), basketSnapshot: {id: session.id, updatedAt: session.updatedAt}});
      await sendWithMenuButtons(from, request
        ? "Your whole basket was sent to the team as one quote request. Nothing has been charged."
        : "This basket was already submitted or changed. Check your current basket before trying again.", [orderInChatButton, basketButton, supportButton]);
      return {handled: true};
    }

    if (interactiveReplyId === "cart_checkout") {
      const session = await getOrderSession(from);
      if (!await confirmCurrentBasket(from, customerId, session?.cart || [])) return {handled: true};
      await upsertOrderSession({phone: from, step: "awaiting_delivery_choice", customerId});
      await sendDeliveryChoice(from);
      return {handled: true};
    }

    if (interactiveReplyId === "delivery_courier" || interactiveReplyId === "delivery_pickup" || interactiveReplyId === SELF_PICKUP_BUTTON.id) {
      const session = await getOrderSession(from);
      const selfPickup = interactiveReplyId === SELF_PICKUP_BUTTON.id;
      if (!session?.cart.length || (session.step !== "awaiting_delivery_choice" && !(selfPickup && session.step === "awaiting_pickup_location"))) {
        await sendCartReview(from, session?.cart || []);
        return {handled: true};
      }

      if (interactiveReplyId === "delivery_courier") {
        await upsertOrderSession({phone: from, step: "awaiting_delivery_address", customerId});
        await sendWithMenuButtons(from, `Send your delivery address with the street, area and city. You’ll pay for your items next, then choose a delivery partner (typically ${deliveryRangeText()}, paid separately).`, [basketButton, supportButton, mainMenuButton]);
      } else if (interactiveReplyId === "delivery_pickup") {
        await upsertOrderSession({phone: from, step: "awaiting_pickup_location", customerId});
        await sendPickupLocationList(from);
      } else if (await confirmCurrentBasket(from, customerId, session.cart)) {
        await checkoutPickup({to: from, from, customerId, cart: session.cart, session, profileName: input.profileName, delivery: {method: "Self-arranged pickup"}});
      }
      return {handled: true};
    }

    const pickupPage = interactiveReplyId.match(/^pickup_page_(\d{1,5})$/);
    if (pickupPage) {
      const session = await getOrderSession(from);
      if (session?.step === "awaiting_pickup_location") await sendPickupLocationList(from, Number(pickupPage[1]));
      else await sendCartReview(from, session?.cart || []);
      return {handled: true};
    }

    if (interactiveReplyId.startsWith("pickup_")) {
      const locationId = interactiveReplyId.slice("pickup_".length);
      const location = await prisma.pickupLocation.findUnique({where: {id: locationId}});

      if (!location || location.status !== "Active") {
        await sendWithMenuButtons(from, "That pickup location is no longer available. Choose another delivery option.", [{id: "cart_checkout", title: "Delivery options"}, supportButton, mainMenuButton]);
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
        session,
        profileName: input.profileName,
        delivery: {
          method: `Pickup — ${location.name} (${location.area})`,
          fee: location.fee,
        },
      });
      return {handled: true};
    }

    if (interactiveReplyId.startsWith(deliveryOptionPrefix)) {
      const option = deliveryOptionById(interactiveReplyId.slice(deliveryOptionPrefix.length));
      const awaiting = option ? await prisma.order.findFirst({
        where: {phone: from, paymentStatus: {not: "Payment pending"}, delivery: {is: {deliveryMethod: {startsWith: "Delivery partner"}}}},
        orderBy: {createdAt: "desc"}, select: {code: true, delivery: {select: {id: true}}},
      }) : null;
      if (!option || !awaiting?.delivery) {
        await sendWithMenuButtons(from, "I couldn’t find a paid delivery order waiting for a delivery partner. The team can help.", [supportButton, mainMenuButton]);
        return {handled: true};
      }
      await prisma.delivery.update({where: {id: awaiting.delivery.id}, data: {deliveryMethod: `Delivery partner: ${option.name}`}});
      await sendWithMenuButtons(from, [
        `Noted for order ${awaiting.code}: ${option.name}.`,
        "",
        `Typical fee ${formatWhatsAppNaira(option.min)}–${formatWhatsAppNaira(option.max)} (${option.timing}). We’ll confirm the exact fee for your address here before booking.`,
      ].join("\n"), [{id: "menu_track", title: "Track my order"}, supportButton, mainMenuButton]);
      return {handled: true};
    }

    if (interactiveReplyId === "cart_cancel_confirm") {
      await sendWithMenuButtons(from, "Clear all items from your basket?", [{id: "cart_cancel", title: "Yes, clear basket"}, basketButton, mainMenuButton]);
      return {handled: true};
    }

    if (interactiveReplyId === "cart_cancel") {
      await clearOrderSession(from);
      await sendMainMenu(from, "Your basket is cleared.");
      return {handled: true};
    }

    return {handled: false};
  }

  const body = String(input.body || "").trim();
  const session = input.session === undefined ? await getOrderSession(from) : input.session;
  if (RESET_KEYWORDS.test(body)) {
    if (/^restart[!.]?$/i.test(body)) await clearOrderSession(from);
    await sendMainMenu(from, undefined, !/^restart[!.]?$/i.test(body) && Boolean(session?.cart.length));
    return {handled: true};
  }

  const cart = session?.cart || [];
  if ((!message.type || message.type === "text") && (readNumberedSelection(body) ||
      /^(?:browse list|(?:show (?:me )?(?:the )?)?(?:full list|text catalogue|text catalog))[.!?]?$/i.test(body))) {
    await sendBrowseOrder(from);
    return {handled: true};
  }
  if ((!message.type || message.type === "text") && (/^order in chat[.!?]?$/i.test(body) || /(?:catalog(?:ue)?|photos?|products?|items?).{0,28}(?:not (?:working|loading|opening)|won['’]?t (?:load|open)|blank|empty)|(?:can['’]?t|cannot|couldn['’]?t) (?:see|load|open) (?:the |any )?(?:products?|items?|catalog(?:ue)?)/i.test(body))) {
    await sendBrowseOrder(from);
    return {handled: true};
  }
  const chat = !message.type || message.type === "text" ? buyerChatIntent(body) : {kind: "unclear" as const};
  if (chat.kind === "catalogue" || /^(?:browse & order|view (?:products|items|catalogue)|shop now|choose products)[.!?]?$/i.test(body)) {
    await sendBrowseAndShop(from);
    return {handled: true};
  }
  if (chat.kind === "product-enquiry") {
    await answerProductQuestion(from, body, chat.topic);
    return {handled: true};
  }
  if (chat.kind === "order-status") {
    const result = await replyWithOrderStatus({to: from, customerId, code: chat.code});
    if (!result.sent) await sendWithMenuButtons(from, chat.code ? `I couldn’t find ${chat.code} for this WhatsApp number. Check the number on your confirmation or ask the team.` : "I couldn’t find an order for this WhatsApp number. If you have an order code, send it here or ask the team.", [supportButton, mainMenuButton]);
    return {handled: true};
  }
  if (chat.kind === "delivery-enquiry") {
    await sendWithMenuButtons(from, deliveryAnswer(), [cart.length ? basketButton : orderInChatButton, supportButton]);
    return {handled: true};
  }
  if (chat.kind === "faq") {
    const answer = chat.topic === "payment" ? paymentAnswer()
      : chat.topic === "how-to" ? howToAnswer()
      : pickupAnswer(await prisma.pickupLocation.findMany({where: {status: "Active"}, orderBy: [{area: "asc"}, {name: "asc"}],
        select: {name: true, area: true, address: true, fee: true}}).catch(() => []));
    await sendWithMenuButtons(from, answer, [cart.length ? basketButton : orderInChatButton, supportButton]);
    return {handled: true};
  }
  if (chat.kind === "acknowledgement") return {handled: true};
  if (/^cancel basket[!.]?$/i.test(body)) {
    await clearOrderSession(from);
    await sendMainMenu(from, "Your basket is cleared.");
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
      await sendWithMenuButtons(from, matching.length ? "More than one item matches. Include the unit or grade, for example “remove bag onions”." : "I couldn’t find that item in your basket.", [basketButton, mainMenuButton]);
      return {handled: true};
    }
    const next = cart.filter((item) => item.productId !== matching[0].productId);
    await upsertOrderSession({phone: from, step: "cart_review", cart: next, customerId});
    await sendCartReview(from, next);
    return {handled: true};
  }

  const setMatch = body.match(/^set\s+(.+)$/i);
  if (session?.step === "awaiting_delivery_address" && message.type && message.type !== "text") {
    await sendWithMenuButtons(from, "Send your delivery address as text, including the street, area and city.", [basketButton, supportButton, mainMenuButton]);
    return {handled: true};
  }
  if (session?.step === "awaiting_delivery_address" && cart.length && body && !setMatch && (!message.type || message.type === "text")) {
    const address = deliveryAddressFromMessage(body);
    if (!address || (looksLikeBasketList(body) && /\b\d+\s*(?:kg|bags?|baskets?|pieces?)\b/i.test(body))) {
      await sendWithMenuButtons(from, "Send your delivery address as text, including the street, area and city.", [basketButton, supportButton, mainMenuButton]);
      return {handled: true};
    }
    if (!await confirmCurrentBasket(from, customerId, cart)) return {handled: true};
    await checkoutPickup({to: from, from, customerId, cart, session, profileName: input.profileName, delivery: {method: "Delivery partner"}, courierAddress: address});
    return {handled: true};
  }

  if (((session && setMatch) || chat.kind === "basket") && (!message.type || message.type === "text")) {
    const requested = parseBasketList(setMatch?.[1] || (chat.kind === "basket" ? chat.list : body), await getLiveCatalogue());
    if (requested.issues.length) {
      await sendWithMenuButtons(from, `${requested.issues.slice(0, 4).join("\n")}\n\nNothing was added. ${BASKET_EXAMPLE}`, [orderInChatButton, basketButton, mainMenuButton]);
      return {handled: true};
    }
    if (setMatch && (!requested.items.length || requested.items.some(({product}) => !cart.some(item => item.productId === product.id)))) {
      await sendWithMenuButtons(from, `Use “set” with items already in your basket. ${BASKET_EXAMPLE.replace("Example: ", "Example: set ")}`, [basketButton, mainMenuButton]);
      return {handled: true};
    }
    await applyBasketItems({from, customerId, cart, items: requested.items.map(({product, quantity}) => reviewItem(product,quantity)), replace:Boolean(setMatch)});
    return {handled: true};
  }

  return {handled: false};
}
