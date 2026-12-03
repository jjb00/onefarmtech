import * as Sentry from "@sentry/nextjs";
import {prisma} from "@/lib/prisma";
import {issueShopAccess} from "@/lib/shopAccess";
import {MAX_BASKET_LINES, MAX_BASKET_QUANTITY} from "@/lib/whatsapp/basketInput";
import {browseOrderMenu} from "@/lib/whatsapp/catalogueJourney";
import {catalogueListPage} from "@/lib/whatsapp/catalogueNavigation";
import {browseButton, sendMainMenu, sendWithMenuButtons, supportButton} from "@/lib/whatsapp/menuControls";
import {cartTotal, getOrderSession, SESSION_TTL_MS, upsertOrderSession, type WhatsAppCartItem} from "@/lib/whatsapp/orderSession";
import {formatWhatsAppNaira, liveWhatsAppCatalogue} from "@/lib/whatsapp/productCatalogue";
import {receiveWhatsAppCatalogueOrder} from "@/lib/whatsapp/productQuote";
import {recordOperationalEvent} from "@/lib/operationalEvents";
import {sendWhatsAppListMessage, sendWhatsAppTextMessage, sendWhatsAppUrlButton} from "@/lib/whatsapp/provider";

type Basket = Awaited<ReturnType<typeof getOrderSession>>;
const view = {id: "shop_view", title: "View basket"};
const edit = {id: "shop_edit_0", title: "Remove one item"};
const amount = (cart: WhatsAppCartItem[]) => cart.reduce((n, row) => n + row.quantity, 0);
const label = (row: WhatsAppCartItem) => row.grade && row.grade !== "Standard" ? `${row.name} (${row.grade})` : row.name;
const getProducts = async () => liveWhatsAppCatalogue(await prisma.product.findMany({where: {status: "Active"}}));

export function browseOrderSubmitId(id: string | undefined) {
  return id?.match(/^shop_submit:([\w-]{1,96}):(\d{10,15})$/) || null;
}

export async function sendMultiProductShop(to: string, basket?: Basket, checkout = false): Promise<boolean> {
  if (!process.env.WHATSAPP_APP_SECRET || process.env.WHATSAPP_WEB_SHOP_ENABLED === "0") return false;
  try {
    const current = basket === undefined ? await getOrderSession(to) : basket;
    const snapshot = current?.cart.length ? {id: current.id, version: current.updatedAt.getTime()} : undefined;
    const access = issueShopAccess(to, undefined, Date.now(), snapshot);
    if (!access) throw new Error("Could not create a shop access token for this phone number");
    const url = new URL("https://onefarmtech.com/shop");
    url.searchParams.set("access", access);
    if (checkout) url.hash = "cart";
    const label = checkout ? "Review & pay" : "Add products";
    const body = checkout ? "Review your cart and total. Pay with Paystack when your total is confirmed." : "Add multiple products to one cart and see your total.";
    try {
      await sendWhatsAppUrlButton({to, body, label, url: url.href});
    } catch {
      await sendWhatsAppTextMessage({to, body: `${body}\n${url.href}`, previewUrl: false});
    }
    return true;
  } catch (error) {
    // Never swallow this silently: the buyer falls back to in-chat ordering, so staff need to see why.
    Sentry.captureException(error, {tags: {component: "whatsapp-shop-link"}});
    await recordOperationalEvent({
      category: "WhatsApp shop link", severity: "Error",
      summary: `Shop link could not be sent: ${error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 200) : "unknown error"}`,
    }).catch(() => {});
    return false;
  }
}

export async function sendBrowseAndShop(to: string) {
  if (!await sendMultiProductShop(to)) await sendBrowseOrder(to);
}

async function saveShopBasket(phone: string, customerId: string | null, previous: Basket, cart: WhatsAppCartItem[]) {
  const updatedAt = new Date(Math.max(Date.now(), (previous?.updatedAt.getTime() || 0) + 1));
  const data = {
    cart: JSON.stringify(cart), customerId, step: "cart_review", updatedAt,
    expiresAt: new Date(updatedAt.getTime() + SESSION_TTL_MS),
    pendingProductId: null, pendingDeliveryMethod: null, pendingPickupLocationId: null,
  };
  if (previous) {
    const result = await prisma.whatsAppOrderSession.updateMany({
      where: {id: previous.id, phone, updatedAt: previous.updatedAt, expiresAt: {gt: new Date()}}, data,
    });
    return result.count ? {...previous, ...data, cart} : false;
  }
  try {
    const basket = await prisma.whatsAppOrderSession.create({data: {...data, phone}});
    return {...basket, cart};
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return false;
    throw error;
  }
}

export async function sendBrowseOrder(to: string, options: {category?: string; page?: number; notice?: string; basket?: Basket} = {}) {
  try {
    const basket = options.basket === undefined ? await getOrderSession(to) : options.basket;
    const products = await getProducts();
    const count = amount(basket?.cart || []);
    const menu = browseOrderMenu(products, {...options, count}) || browseOrderMenu(products, {count, notice: options.notice});
    if (menu) {
      await sendWhatsAppListMessage({to, ...menu});
      return;
    }
  } catch (error) {
    Sentry.captureException(error, {tags: {component: "whatsapp-browse-order-menu"}});
  }
  await sendWithMenuButtons(to, "The product menu is temporarily unavailable. Our team can check what’s available.", [supportButton]);
}

async function sendShopBasket(to: string, basket: Basket, notice?: string) {
  if (!basket?.cart.length) {
    await sendMainMenu(to, notice || "Your basket is empty.");
    return;
  }
  const lines = basket.cart.map(row => `${row.quantity} ${row.unit} · ${label(row)} — ${row.quoteOnly ? "Price to confirm" : formatWhatsAppNaira(row.unitPrice * row.quantity)}`);
  const needsQuote = basket.cart.some(row => row.quoteOnly || row.unitPrice <= 0);
  const next = needsQuote
    ? "Some prices need confirming, so we’ll confirm your total with you before payment."
    : `Items subtotal: ${formatWhatsAppNaira(cartTotal(basket.cart))}\nTap Place order to choose pickup or delivery and pay.`;
  const summary = [notice, "Your basket:", lines.join("\n"), next].filter(Boolean).join("\n\n");
  const place = {id: `shop_submit:${basket.id}:${basket.updatedAt.getTime()}`, title: "Place order"};
  // Meta caps button bodies at 1024 characters.
  if (summary.length > 1024) {
    let part = "";
    for (const line of lines) {
      if (part.length + line.length > 3500 && part) {
        await sendWhatsAppTextMessage({to, body: part});
        part = "";
      }
      part += `${line}\n`;
    }
    if (part) await sendWhatsAppTextMessage({to, body: part});
  }
  await sendWithMenuButtons(to, summary.length <= 1024 ? summary : "Review your basket above. The team will confirm the total before payment.", [place, browseButton, edit]);
}

export async function handleBrowseOrderReply(input: {
  id: string; from: string; customerId: string | null; profileName?: string | null;
  messageId?: string | null; replayed?: boolean;
}): Promise<boolean> {
  const {id, from, customerId} = input;

  const category = id.match(/^shop_category_([a-z]+)_(\d{1,5})$/);
  const categories = id.match(/^shop_categories_(\d{1,5})$/);
  if (category || categories) {
    await sendBrowseOrder(from, {category: category?.[1], page: Number(category?.[2] ?? categories?.[1] ?? 0)});
    return true;
  }

  const add = id.match(/^shop_add:([a-z]+):(\d{1,5}):([\w-]{1,96})$/);
  if (add) {
    const [, category, page, productId] = add;
    const basket = await getOrderSession(from);
    const product = (await getProducts()).find(p => p.id === productId);
    if (!product) {
      await sendBrowseOrder(from, {category, page: Number(page), basket, notice: "That product is no longer available."});
      return true;
    }
    const existing = basket?.cart.find(row => product.productIds.includes(row.productId));
    const quoteOnly = product.requiresQuote || /^(limited|seasonal)$/i.test(product.availability);
    const row: WhatsAppCartItem = {
      productId: product.id, name: product.name, grade: product.grade, unit: product.unit,
      unitPrice: quoteOnly ? 0 : product.basePrice, quoteOnly, quantity: (existing?.quantity || 0) + 1, stockType: product.stockType,
    };
    const cart = [...(basket?.cart || []).filter(row => row.productId !== existing?.productId), row];
    if (row.quantity > MAX_BASKET_QUANTITY || cart.length > MAX_BASKET_LINES || cartTotal(cart) > 2_000_000_000) {
      await sendShopBasket(from, basket, "This basket has reached its limit. No item was added.");
      return true;
    }
    const next = await saveShopBasket(from, customerId, basket, cart);
    if (!next) {
      await sendBrowseOrder(from, {category, page: Number(page), notice: "Your basket changed. No item was added; use this menu to try again."});
      return true;
    }
    await sendBrowseOrder(from, {category, page: Number(page), basket: next, notice: `Added ${label(row)}. You have ${row.quantity} in your basket.`});
    return true;
  }

  if (id === view.id) {
    await sendShopBasket(from, await getOrderSession(from));
    return true;
  }

  const editPage = id.match(/^shop_edit_(\d{1,5})$/);
  if (editPage) {
    const basket = await getOrderSession(from);
    if (!basket?.cart.length) {
      await sendShopBasket(from, basket);
      return true;
    }
    const {page, pageCount, entries} = catalogueListPage(basket.cart, Number(editPage[1]), 1);
    await sendWhatsAppListMessage({to: from, header: "Edit basket", body: "Choose a product to remove one pack.", buttonLabel: "Choose item",
      sections: [{title: "Your items", rows: [
        ...entries.map(row => ({id: `shop_remove:${row.productId}`, title: label(row), description: `${row.quantity} in basket`})),
        ...(page ? [{id: `shop_edit_${page - 1}`, title: "Previous page"}] : []),
        ...(page + 1 < pageCount ? [{id: `shop_edit_${page + 1}`, title: "Next page"}] : []),
        view,
      ]}],
    });
    return true;
  }
  const remove = id.match(/^shop_remove:([\w-]{1,96})$/);
  if (remove) {
    const basket = await getOrderSession(from);
    if (!basket?.cart.some(row => row.productId === remove[1])) {
      await sendShopBasket(from, basket, "This item is no longer in your basket.");
      return true;
    }
    const cart = basket.cart.flatMap(row => row.productId === remove[1] ? (row.quantity > 1 ? [{...row, quantity: row.quantity - 1}] : []) : [row]);
    const next = await saveShopBasket(from, customerId, basket, cart);
    await sendShopBasket(from, next || await getOrderSession(from), next ? "Removed one pack." : "Your basket changed. No item was removed.");
    return true;
  }

  const submit = browseOrderSubmitId(id);
  if (submit) {
    if (input.replayed && process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_WEB_SHOP_ENABLED !== "0") return true;
    const basket = await getOrderSession(from);
    if (!basket?.cart.length || basket.id !== submit[1] || basket.updatedAt.getTime() !== Number(submit[2])) {
      if (!input.replayed) await sendShopBasket(from, basket, "This basket has changed or was already sent.");
      return true;
    }
    if (await sendMultiProductShop(from, basket, true)) return true;
    // The shop page could not be sent. Do not dead-end: finish the order right here in chat.
    // (cart_checkout and cart_quote are handled by the in-chat ordering flow.)
    if (process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_WEB_SHOP_ENABLED !== "0") {
      const needsQuote = basket.cart.some(row => row.quoteOnly || row.unitPrice <= 0);
      await upsertOrderSession({phone: from, step: "cart_review", cart: basket.cart, customerId});
      await sendWithMenuButtons(from, needsQuote
        ? "The shop page didn’t open, so let’s finish here in chat. Some prices need confirming, so tap Request a quote and the team will come back with your total."
        : "The shop page didn’t open, so let’s finish here in chat. Tap Checkout to choose pickup or delivery and get your payment link.", [
        needsQuote ? {id: "cart_quote", title: "Request a quote"} : {id: "cart_checkout", title: "Checkout"}, browseButton, supportButton,
      ]);
      return true;
    }
    if (!input.messageId) throw new Error("WhatsApp basket submission is missing its message ID.");
    const customer = customerId ? await prisma.customer.findUnique({where: {id: customerId}, select: {name: true, buyerType: true}}) : null;
    const products = await getProducts();
    const request = await receiveWhatsAppCatalogueOrder(prisma, {
      messageId: input.messageId, phone: from,
      buyerName: customer?.name || input.profileName || "WhatsApp buyer",
      buyerType: customer?.buyerType || "WhatsApp buyer", browseBasket: {id: basket.id, updatedAt: basket.updatedAt},
      lines: basket.cart.map(row => {
        const product = products.find(p => p.productIds.includes(row.productId) && p.unit === row.unit);
        const ready = product && !row.quoteOnly && !product.requiresQuote && /^(available|in stock)$/i.test(product.availability) && product.basePrice === row.unitPrice;
        return {productId: product?.id || null, name: label(row), quantity: row.quantity, unit: row.unit, confirmedUnitPrice: ready ? row.unitPrice : null};
      }),
    });
    if (request?.created) {
      const count = amount(basket.cart);
      await sendWhatsAppTextMessage({to: from, body: `We received your order for ${count} ${count === 1 ? "item" : "items"} (ref: ${request.id.slice(-8).toUpperCase()}). We’ll confirm availability, delivery or pickup, and the final total before payment. Nothing has been charged.`})
        .catch(error => Sentry.captureException(error, {tags: {component: "whatsapp-browse-order-receipt"}, extra: {requestId: request.id}}));
    } else if (!request && !input.replayed) {
      await sendShopBasket(from, await getOrderSession(from), "This basket changed before it could be sent.");
    }
    return true;
  }
  return false;
}
