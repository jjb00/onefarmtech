import {deliveryOptions, deliveryRangeText} from "@/lib/deliveryOptions";

// Grounded answers to the questions buyers ask most. Only facts the app actually
// implements are stated here (Paystack checkout, free office pickup, delivery
// partners chosen after payment). Anything else goes to the team.
const naira = new Intl.NumberFormat("en-NG", {style: "currency", currency: "NGN", maximumFractionDigits: 0});

export const howToAnswer = () => [
  "Ordering is quick 🌱",
  "",
  "1. Tap Browse & Order and add everything on one page. Or just type what you need, like “2 baskets tomatoes, 1 crate eggs”.",
  "2. Choose pickup (free at our office) or a delivery partner.",
  "3. Pay securely on Paystack.",
  "",
  "You can also ask me about prices, delivery or payment any time.",
].join("\n");

export const paymentAnswer = () => [
  "You pay securely on Paystack. When you check out, in chat or on the shop page, you get a payment link. Nothing is charged before that.",
  "",
  "For delivery, you pay for your items at checkout. After that you choose a delivery partner and we confirm the delivery fee for your address.",
  "",
  "Need a different arrangement? Tap Talk to support.",
].join("\n");

export const deliveryAnswer = () => [
  "Pickup from our office is free.",
  "",
  `For delivery, you pay for your items at checkout, then choose a delivery partner (typically ${deliveryRangeText()} depending on distance):`,
  ...deliveryOptions.map(option => `• ${option.name}: ${naira.format(option.min)}–${naira.format(option.max)} · ${option.timing}`),
  "",
  "We confirm the exact fee for your address before anything is booked.",
].join("\n");

export function pickupAnswer(locations: {name: string; area: string; address: string; fee: number}[]) {
  if (!locations.length) return "Pickup from our office is free. The team will confirm the pickup address and timing after you order.";
  return [
    "You can pick up your order here:",
    "",
    ...locations.slice(0, 6).map(item => `• ${item.name} (${item.area}): ${item.address} · ${item.fee ? naira.format(item.fee) : "Free"}`),
    "",
    "Choose Pickup at checkout and we’ll confirm the timing.",
  ].join("\n");
}
