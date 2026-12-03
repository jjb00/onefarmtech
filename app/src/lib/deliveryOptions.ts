// Delivery partner options shown to buyers AFTER they pay for their goods.
//
// PLACEHOLDER PRICES. These are indicative Lagos intra-city dispatch ranges taken
// from public price guides (roughly N1,500-N3,500 for short bike trips, up to
// N5,000-N6,000 across the city or to outlying areas). They are not quotes from
// any named company. Replace the entries below with the real partners and their
// current tariffs; nothing else in the app needs to change.
export type DeliveryOption = {id: string; name: string; button: string; min: number; max: number; timing: string};

export const deliveryOptions: DeliveryOption[] = [
  {id: "bike_nearby", name: "Bike dispatch · nearby", button: "Bike · nearby", min: 1500, max: 3500, timing: "Same day"},
  {id: "bike_city", name: "Bike or car dispatch · across the city", button: "Bike/car · citywide", min: 2500, max: 5000, timing: "Same day or next day"},
  {id: "outlying", name: "Outlying areas", button: "Outlying areas", min: 4000, max: 6000, timing: "Next day"},
];

const naira = new Intl.NumberFormat("en-NG", {style: "currency", currency: "NGN", maximumFractionDigits: 0});

export const officePickupLabel = "Pick up from our office (free)";

export function deliveryRangeText() {
  const min = Math.min(...deliveryOptions.map(option => option.min));
  const max = Math.max(...deliveryOptions.map(option => option.max));
  return `${naira.format(min)}–${naira.format(max)}`;
}

// Sent on WhatsApp once the goods are paid. Prices are ranges because the final
// fee depends on distance; the team confirms the exact fee before booking.
export function deliveryOptionsMessage() {
  return [
    "Choose how your order gets to you 🚚",
    "",
    ...deliveryOptions.map(option => `• ${option.name}: ${naira.format(option.min)}–${naira.format(option.max)} · ${option.timing}`),
    "",
    "Tap the option you prefer. We’ll confirm the exact delivery fee for your address before anything is booked.",
    "You can also collect from our office for free.",
  ].join("\n");
}

export const deliveryOptionPrefix = "delivery_opt_";
export const deliveryOptionButtons = deliveryOptions.map(option => ({id: `${deliveryOptionPrefix}${option.id}`, title: option.button}));
export const deliveryOptionById = (id: string) => deliveryOptions.find(option => option.id === id);
