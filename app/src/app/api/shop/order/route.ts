import {readShopAccess} from "@/lib/shopAccess";
import {sendWhatsAppTextMessage} from "@/lib/whatsapp/provider";
import {validateShopCart} from "@/lib/shopCart";
import {priorShopOrder, saveShopOrder, ShopCheckoutConflict, shopProducts} from "@/lib/shopOrders";
import {liveShopPayments, shopPaymentStatus, shopPickupLocations, startShopPayment, validShopEmail} from "@/lib/shopPaystack";

export const runtime = "nodejs";
const reply = (body: object, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "no-store"}});

export async function POST(request: Request) {
  const access = readShopAccess(request.headers.get("authorization")?.match(/^Bearer ([\w-]{60,400})$/)?.[1]);
  if (!access) return reply({error: "This shop link has expired. Return to WhatsApp for a new link."}, 401);
  if (!request.headers.get("content-type")?.startsWith("application/json") || Number(request.headers.get("content-length") || 0) > 16000) {
    return reply({error: "Please review your cart and try again."}, 400);
  }
  try {
    const previous = await priorShopOrder(access);
    if (previous) return reply({reference: previous});
    const text = await request.text();
    const body = text.length <= 16000 ? JSON.parse(text) : null;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const area = typeof body?.area === "string" ? body.area.trim() : "";
    const delivery = body?.delivery;
    const email = typeof body?.email === "string" ? body.email.trim() : "";
    const payment = await shopPaymentStatus(access);
    if (payment && !payment.retry) return reply({payment});
    if (payment?.retry) {
      if (!validShopEmail(email)) return reply({error: "Enter a valid email address for Paystack."}, 400);
      return reply({payment: await startShopPayment({access, name: "", email, pickupId: "", displayedFee: 0, lines: []})});
    }
    if (!name || name.length > 100 || (delivery !== "Pickup" && delivery !== "Delivery") ||
        (delivery === "Delivery" && (!area || area.length > 150))) {
      return reply({error: "Enter your name and choose delivery or pickup. If you want delivery, enter your area and city."}, 400);
    }
    const products = await shopProducts();
    const cart = validateShopCart(body.cart, products);
    if (!cart.ok) return cart.reason === "changed"
      ? reply({error: "Prices or availability changed. Review the updated cart before sending your order.", products}, 409)
      : reply({error: "Review the products and quantities in your cart."}, 400);
    // Paystack is only offered when live payments are configured. Otherwise the
    // order is still placed and the team sends the payment link on WhatsApp,
    // so a buyer never hits a dead end at the last step.
    if (liveShopPayments() && cart.lines.every(row => row.unitPrice !== null && row.unitPrice > 0)) {
      if (delivery === "Delivery") {
        // Goods are paid now; the buyer picks a delivery partner on WhatsApp after checkout.
        if (!validShopEmail(email)) return reply({error: "Enter your email for Paystack."}, 400);
        const payment = await startShopPayment({access, name, email, pickupId: "", displayedFee: 0, lines: cart.lines, deliveryArea: area});
        return payment ? reply({payment}) : reply({error: "Paystack checkout is temporarily unavailable. No payment was taken."}, 503);
      }
      if (!validShopEmail(email) || typeof body.pickupId !== "string" || !/^[\w-]{1,96}$/.test(body.pickupId) ||
          !Number.isSafeInteger(body.pickupFee) || body.pickupFee < 0) {
        return reply({error: "Choose a pickup location and enter your email for Paystack."}, 400);
      }
      const payment = await startShopPayment({access, name, email, pickupId: body.pickupId, displayedFee: body.pickupFee, lines: cart.lines});
      return payment ? reply({payment}) : reply({error: "Paystack checkout is temporarily unavailable. No payment was taken."}, 503);
    }
    if (body.payNow) return reply({error: "This cart needs a confirmed total before you can pay."}, 409);
    const pickupLabel = delivery === "Pickup" && typeof body.pickupId === "string"
      ? await shopPickupLocations().then(rows => rows.find(item => item.id === body.pickupId)?.name ?? null, () => null) : null;
    const reference = await saveShopOrder({access, name, delivery, area, pickupLabel, lines: cart.lines});
    // Close the loop in the chat the buyer came from. Best effort: the order is already saved.
    try {
      await sendWhatsAppTextMessage({to: access.phone, body: [
        `Thanks ${name.split(" ")[0]}, your order ${reference} is in ✅`,
        "", "We’re confirming availability and your final total now. Your payment link will arrive in this chat shortly. Nothing has been charged yet.",
      ].join("\n")});
    } catch { /* WhatsApp delivery failure must not fail the order */ }
    return reply({reference});
  } catch (error) {
    if (error instanceof ShopCheckoutConflict) return reply({error: error.message}, 409);
    if (error instanceof SyntaxError) return reply({error: "Please review your cart and try again."}, 400);
    console.error("Web shop submission failed", error instanceof Error ? error.name : "unknown");
    return reply({error: "We couldn’t confirm your order. Your cart is still here. Please try again."}, 503);
  }
}
