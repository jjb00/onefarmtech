import * as Sentry from "@sentry/nextjs";
import {prisma} from "@/lib/prisma";
import {sendWhatsAppButtonsMessage, sendWhatsAppListMessage, sendWhatsAppNativeCatalogue, sendWhatsAppTextMessage} from "@/lib/whatsapp/provider";
import {flatWhatsAppCatalogueMessage, formatWhatsAppNaira, liveWhatsAppCatalogue} from "@/lib/whatsapp/productCatalogue";
import {catalogueListPage} from "@/lib/whatsapp/catalogueNavigation";
import {basketButton, mainMenuButton, browseButton, supportButton, sendMainMenu, sendWithMenuButtons} from "@/lib/whatsapp/menuControls";
import {looksLikeBasketList, matchesBasketName, MAX_BASKET_LINES, MAX_BASKET_QUANTITY, parseBasketList, parseBasketQuantity} from "@/lib/whatsapp/basketInput";
import {deliveryAddressFromMessage, queueWhatsAppDeliveryQuote} from "@/lib/whatsapp/deliveryQuote";
import {queueWhatsAppProductQuote} from "@/lib/whatsapp/productQuote";
import {buyerChatIntent, productsMentioned} from "@/lib/whatsapp/chatIntent";
import {nativeCataloguePilotFor, nativeCatalogueSections, readNativeCatalogueCart} from "@/lib/whatsapp/nativeCatalogue";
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

async function getLiveCatalogue() {
  return liveWhatsAppCatalogue(await prisma.product.findMany({where: {status: "Active"}}));
}

async function sendLiveCatalogue(to: string, {textOnly = false} = {}) {
  const available = await getLiveCatalogue();
  if (!available.length) return sendWithMenuButtons(to, "The produce list is empty right now. The team can check availability for you.", [supportButton, mainMenuButton]);

  const pilot = textOnly ? null : nativeCataloguePilotFor(process.env.WHATSAPP_NATIVE_CATALOGUE_PILOT, to);
  if (pilot) {
    const sections = nativeCatalogueSections(pilot, available);
    if (sections.length) {
      try {
        await sendWhatsAppNativeCatalogue({to, catalogueId: pilot.catalogueId, sections});
        return;
      } catch (error) {
        Sentry.captureException(error, {tags: {component: "whatsapp-native-catalogue-fallback"}});
      }
    }
  }

  const body = `${flatWhatsAppCatalogueMessage(available)} ${BASKET_EXAMPLE}`;
  if (body.length <= 1024) return sendWithMenuButtons(to, body, [basketButton, mainMenuButton]);
  // One message, even if the catalogue outgrows the button message format.
  await sendWhatsAppTextMessage({to, body: body.length <= 4096 ? body : `See the current produce list: https://onefarmtech.com/products\n\nSend your items and quantities together. ${BASKET_EXAMPLE}`});
}

async function answerProductQuestion(to: string, body: string, topic: "price" | "availability") {
  const products = productsMentioned(body, await getLiveCatalogue());
  if (!products.length) {
    await sendWithMenuButtons(to, "I couldn’t match a product in your message to our current list. Send its name, or ask the team to check.", [browseButton, supportButton]);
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
  await sendWithMenuButtons(to, `${rows.join("\n")}\n\n${next}`, [browseButton, supportButton]);
}

function cartSummary(cart: WhatsAppCartItem[]) {
  const lines = cart.map(
    (item) => `${item.quantity} ${item.unit} ${cartItemName(item)} — ${formatWhatsAppNaira(item.unitPrice * item.quantity)}`,
  );
  lines.push("", `Items subtotal: ${formatWhatsAppNaira(cartTotal(cart))}`);
  return lines.join("\n");
}

async function sendCartReview(to: string, cart: WhatsAppCartItem[], note?: string) {
  if (!cart.length) {
    await sendMainMenu(to, `Your basket is empty. Choose Browse & Order or send the items you need. ${BASKET_EXAMPLE}`);
    return;
  }

  const summary = `Your basket:\n\n${cartSummary(cart)}${note ? `\n\n${note}` : ""}`;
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

async function applyBasketItems(input: {from: string; customerId: string | null; cart: WhatsAppCartItem[]; items: WhatsAppCartItem[]; replace?: boolean; note?: string}) {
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
  await sendCartReview(input.from, cart, input.note);
}

async function confirmCurrentBasket(from: string, customerId: string | null, cart: WhatsAppCartItem[]) {
  if (!cart.length) {
    await sendCartReview(from, []);
    return false;
  }
  const catalogue = await getLiveCatalogue();
  const quoted = cart.filter((item) => catalogue.some((product) => product.requiresQuote && product.productIds.includes(item.productId)));
  if (quoted.length) {
    await sendWithMenuButtons(from, `These items now need a quote: ${quoted.map(cartItemName).join(", ")}. Send the items and quantities together for one quote, or edit the basket to continue. No payment was taken.`, [{id: "cart_edit", title: "Edit basket"}, browseButton, mainMenuButton]);
    return false;
  }
  const available = new Map(catalogue.filter((product) => !product.requiresQuote).flatMap((product) => product.productIds.map((id) => [id, product] as const)));
  const missing = cart.filter((item) => !available.has(item.productId));
  if (missing.length) {
    await sendWithMenuButtons(from, `These items are no longer available to order: ${missing.map((item) => item.name).join(", ")}. Remove them before checkout.`, [{id: "cart_edit", title: "Edit basket"}, browseButton, mainMenuButton]);
    return false;
  }
  const current = cart.map((item) => makeCartItem(available.get(item.productId)!, item.quantity));
  if (!cartIsWithinLimits(current)) {
    await sendWithMenuButtons(from, "This basket is too large for automated checkout. Reduce the quantity or ask the team for a bulk quote.", [{id: "cart_edit", title: "Edit basket"}, supportButton, mainMenuButton]);
    return false;
  }
  if (cart.some((item, index) => item.unit !== current[index].unit)) {
    await sendWithMenuButtons(from, "A product’s selling unit has changed. Remove it and add it again from the catalogue before checkout.", [{id: "cart_edit", title: "Edit basket"}, browseButton, mainMenuButton]);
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
      "• Delivery — we deliver to you",
      "• Pickup — choose a collection point or arrange your own transport",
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
    await sendCartReview(input.to, []);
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

  await sendMainMenu(input.to, paymentUrl
      ? [
          `Order ${order.code} received. Thank you!`,
          "",
          cartSummary(cart),
          deliveryLine,
          "",
          `Estimated fulfilment: ${label}.`,
          "",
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
        ].join("\n"));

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
  message: {type?: string; order?: unknown; interactive?: {button_reply?: {id?: string}; list_reply?: {id?: string}}};
  customerId: string | null;
  profileName?: string | null;
  messageId?: string | null;
  session?: Awaited<ReturnType<typeof getOrderSession>>;
}): Promise<{handled: boolean}> {
  const {from, message, customerId} = input;

  if (message.type === "order") {
    const pilot = nativeCataloguePilotFor(process.env.WHATSAPP_NATIVE_CATALOGUE_PILOT, from);
    const lines = pilot ? readNativeCatalogueCart(pilot, message.order, await getLiveCatalogue()) : null;
    if (!lines) {
      await sendWithMenuButtons(from, pilot
        ? "I couldn’t add this catalogue cart because some items, units or prices may have changed. Your basket is unchanged. Open Browse & Order to try again."
        : "The catalogue cart isn’t active for this chat. Choose Browse & Order for the current list. Your basket is unchanged.", [browseButton, basketButton, supportButton]);
      return {handled: true};
    }
    const session = input.session === undefined ? await getOrderSession(from) : input.session;
    await applyBasketItems({from, customerId, cart: session?.cart || [], items: lines.map(({product, quantity}) => makeCartItem(product, quantity)), replace: true,
      note: "Your catalogue quantities have been applied. Other items already in your basket are unchanged. Nothing has been charged."});
    return {handled: true};
  }

  const interactiveReplyId =
    message?.type === "interactive"
      ? message?.interactive?.button_reply?.id || message?.interactive?.list_reply?.id || null
      : null;

  if (interactiveReplyId) {
    if (interactiveReplyId === mainMenuButton.id) {
      const session = await getOrderSession(from);
      if (session) await upsertOrderSession({phone: from, step: "browsing", cart: session.cart, customerId});
      await sendMainMenu(from);
      return {handled: true};
    }

    if (interactiveReplyId === basketButton.id) {
      const session = await getOrderSession(from);
      if (session) await upsertOrderSession({phone: from, step: "cart_review", cart: session.cart, customerId});
      await sendCartReview(from, session?.cart || []);
      return {handled: true};
    }

    if (interactiveReplyId === browseButton.id || interactiveReplyId === "cart_add_more" || /^catalog_(?:page|categories|category)_/.test(interactiveReplyId)) {
      const session = await getOrderSession(from);
      await upsertOrderSession({phone: from, step: "browsing", cart: session?.cart || [], customerId});
      await sendLiveCatalogue(from);
      return {handled: true};
    }

    if (interactiveReplyId === "cart_edit") {
      const session = await getOrderSession(from);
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

    if (interactiveReplyId.startsWith("product_")) {
      const productId = interactiveReplyId.slice("product_".length);
      const product = (await getLiveCatalogue()).find((item) => item.productIds.includes(productId));

      if (!product) {
        await sendWithMenuButtons(from, "That item is no longer available. Choose another item or return to the main menu.", [browseButton, basketButton, mainMenuButton]);
        return {handled: true};
      }
      if (product.requiresQuote) {
        await sendWithMenuButtons(from, `${product.name} needs a quote. Send the name and quantity to request one. ${BASKET_EXAMPLE}`, [browseButton, basketButton, mainMenuButton]);
        return {handled: true};
      }

      const session = await getOrderSession(from);
      await upsertOrderSession({phone: from, step: "awaiting_quantity", cart: session?.cart || [], pendingProductId: product.id, customerId});
      await sendWithMenuButtons(from, `How many ${product.unit} of ${product.name} would you like? Send a whole number.`, [browseButton, basketButton, mainMenuButton]);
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
        await sendWithMenuButtons(from, "Send your delivery address with the street, area and city. The team will confirm availability and the delivery fee before sending a payment link.", [basketButton, supportButton, mainMenuButton]);
      } else if (interactiveReplyId === "delivery_pickup") {
        await upsertOrderSession({phone: from, step: "awaiting_pickup_location", customerId});
        await sendPickupLocationList(from);
      } else if (await confirmCurrentBasket(from, customerId, session.cart)) {
        await checkoutPickup({to: from, from, customerId, cart: session.cart, delivery: {method: "Self-arranged pickup"}});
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
        delivery: {
          method: `Pickup — ${location.name} (${location.area})`,
          fee: location.fee,
        },
      });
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
    else if (session) await upsertOrderSession({phone: from, step: "browsing", cart: session.cart, customerId});
    await sendMainMenu(from);
    return {handled: true};
  }

  const cart = session?.cart || [];
  if ((!message.type || message.type === "text") && /^(?:show (?:me )?(?:the )?)?(?:full list|text catalogue|text catalog)[.!?]?$/i.test(body)) {
    await sendLiveCatalogue(from, {textOnly: true});
    return {handled: true};
  }
  const chat = !message.type || message.type === "text" ? buyerChatIntent(body) : {kind: "unclear" as const};
  if (chat.kind === "catalogue") {
    await upsertOrderSession({phone: from, step: "browsing", cart, customerId});
    await sendLiveCatalogue(from);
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
    await sendWithMenuButtons(from, "Delivery availability and fees depend on your address. Send your items and quantities first, then choose Delivery so the team can confirm the fee before you pay.", [cart.length ? basketButton : browseButton, supportButton]);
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
      await sendMainMenu(from, `Your delivery request is with the team.\n\n${cartSummary(cart)}\n\nThe delivery fee is pending. We’ll confirm availability and the full total before sending a payment link.`)
        .catch((error: unknown) => Sentry.captureException(error, {tags: {component: "whatsapp-delivery-quote-reply"}, extra: {requestId: request.id}}));
    }
    return {handled: true};
  }

  if (((session && setMatch) || chat.kind === "basket") && (!message.type || message.type === "text")) {
    const requested = parseBasketList(setMatch?.[1] || (chat.kind === "basket" ? chat.list : body), await getLiveCatalogue());
    if (requested.issues.length) {
      await sendWithMenuButtons(from, `${requested.issues.slice(0, 4).join("\n")}\n\nNothing was added. ${BASKET_EXAMPLE}`, [browseButton, basketButton, mainMenuButton]);
      return {handled: true};
    }
    if (setMatch && (requested.items.length !== 1 || !cart.some((item) => item.productId === requested.items[0].product.id))) {
      await sendWithMenuButtons(from, "To change a quantity, use “set” with one item already in your basket.", [basketButton, mainMenuButton]);
      return {handled: true};
    }
    if (requested.items.some(({product}) => product.requiresQuote)) {
      if (setMatch) {
        await sendWithMenuButtons(from, "That item now needs a quote. Send the full list without “set” if you’d like the team to price it.", [basketButton, mainMenuButton]);
        return {handled: true};
      }
      const customer = customerId ? await prisma.customer.findUnique({where: {id: customerId}, select: {name: true, buyerType: true}}) : null;
      const items = requested.items.map(({product, quantity}) => `${quantity} ${product.unit} ${cartItemName(makeCartItem(product, quantity))}`).join("\n");
      const request = await queueWhatsAppProductQuote(prisma, {messageId: input.messageId, buyerName: customer?.name || input.profileName || "WhatsApp buyer", buyerType: customer?.buyerType || "WhatsApp buyer", phone: from, items});
      await sendWithMenuButtons(from, `We’ve sent your list to the team for one quote:\n\n${items}\n\nNo payment is due now.${cart.length ? " Your existing basket is unchanged." : ""}`, [basketButton, mainMenuButton])
        .catch((error: unknown) => Sentry.captureException(error, {tags: {component: "whatsapp-product-quote-reply"}, extra: {requestId: request.id}}));
      return {handled: true};
    }
    await applyBasketItems({from, customerId, cart, items: requested.items.map(({product, quantity}) => makeCartItem(product, quantity)), replace: Boolean(setMatch)});
    return {handled: true};
  }

  if (session?.step === "awaiting_quantity" && session.pendingProductId) {
    const quantity = parseBasketQuantity(body);

    if (quantity === null) {
      await sendWithMenuButtons(from, "Send a whole number, for example 2.", [browseButton, basketButton, mainMenuButton]);
      return {handled: true};
    }

    const product = (await getLiveCatalogue()).find((item) => item.productIds.includes(session.pendingProductId!));

    if (!product || product.requiresQuote) {
      await upsertOrderSession({phone: from, step: "cart_review", cart, customerId});
      await sendWithMenuButtons(from, product ? `${product.name} now needs a quote. Send its name and quantity to request one.` : "That item is no longer available. Choose another item.", [browseButton, basketButton, mainMenuButton]);
      return {handled: true};
    }

    await applyBasketItems({from, customerId, cart, items: [makeCartItem(product, quantity)]});
    return {handled: true};
  }

  return {handled: false};
}
