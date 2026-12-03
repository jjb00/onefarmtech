const tidy = (text: string) => text.normalize("NFKC").replace(/[’‘]/g, "'").trim();

export type BuyerChatIntent =
  | {kind: "basket"; list: string}
  | {kind: "catalogue"}
  | {kind: "product-enquiry"; topic: "price" | "availability"}
  | {kind: "order-status"; code?: string}
  | {kind: "delivery-enquiry"}
  | {kind: "faq"; topic: "payment" | "pickup" | "how-to"}
  | {kind: "acknowledgement"}
  | {kind: "unclear"};

export function buyerChatIntent(input: string): BuyerChatIntent {
  const text = tidy(input)
    .replace(/^(?:(?:hi|hello|hey)(?:\s+one\s*farm\s*tech)?\s*[,!.]\s+|please\s+)+/i, "")
    .replace(/(?:\s*,?\s+please)[.!?]?$/i, "");
  const key = text.toLowerCase();
  const code = text.match(/\bOFT-(?:REQ-)?[A-Z0-9]{4,16}\b/i)?.[0].toUpperCase();

  if (/^(?:thanks|thank you|ok(?:ay)?|got it)[.!]?$/i.test(key)) return {kind: "acknowledgement"};
  if ((code && (/^oft-/i.test(key) || /\b(?:track|status|where|when|paid|payment|order)\b/.test(key))) ||
      /\b(?:track my order|(?:status|update) (?:of|on) (?:my|the) order|where(?:'s| is) my (?:order|delivery)|when (?:will|does) my (?:order|delivery) (?:arrive|come)|(?:have you|did you) (?:received?|see|get) my payment|my (?:order|delivery) (?:hasn't|has not) arrived)\b/.test(key)) {
    return {kind: "order-status", ...(code ? {code} : {})};
  }
  if (/\b(?:do you deliver|can you deliver|delivery (?:charges?|costs?|fees?|areas?|prices?|options?|partners?)|how much (?:is|for) delivery|where do you deliver|how long (?:does|will|is) (?:the )?delivery|delivery (?:time|timing)|how (?:fast|soon) (?:do|can) you deliver)\b/.test(key)) return {kind: "delivery-enquiry"};
  if (/^(?:(?:i(?:'d| would) like to|i (?:want|need) to|can i|how (?:can|do) i)\s+)?(?:place (?:an?|my) order|order(?: produce)?|browse(?: produce| products)?)[.!?]?$/i.test(key) ||
      /^(?:what(?:'s| is) available(?: today)?|(?:show me |send me )?(?:the |your )?(?:catalogue|catalog|product list))[.!?]?$/i.test(key)) return {kind: "catalogue"};
  if (/^(?:pay|payment|pay now)[.!?]?$/.test(key) || /\b(?:how (?:do|can|will|should) i pay|how (?:to|do (?:you|i)) pay|payment (?:method|option|link)s?|(?:can|do) (?:i|you) (?:pay|accept)|pay on delivery|cash on delivery|where (?:do|can) i pay|which payment)\b/.test(key)) return {kind: "faq", topic: "payment"};
  if (/\b(?:pick ?up|collect(?:ion)?|office address|where (?:are you|is your (?:office|shop|hub))|your (?:office|address|location))\b/.test(key)) return {kind: "faq", topic: "pickup"};
  if (/\b(?:how (?:does|do) (?:this|it|ordering|the order(?:ing)?|you) work|how (?:do|can|to) i (?:start|get started|buy)|help me order|what can you do|what can i (?:do|order)|how to order)\b/.test(key) || /^(?:help|menu|options|info)[.!?]?$/.test(key)) return {kind: "faq", topic: "how-to"};
  if (/\b(?:how much|price(?:s| of)?|cost(?:s| of)?)\b/.test(key)) return {kind: "product-enquiry", topic: "price"};
  if (/\b(?:do you (?:have|sell|stock)|have you got|in stock|available|availability)\b/.test(key)) return {kind: "product-enquiry", topic: "availability"};

  const list = text.replace(/^(?:(?:i(?:'d| would) like|i (?:need|want))(?: to (?:buy|order))?|(?:can|could|may) i (?:get|have|buy|order)|(?:can|could) you (?:add|send me)|add|send me)\s+/i, "").replace(/[.!?]$/, "").trim();
  if (/^\d/.test(list) && /\p{L}/u.test(list)) return {kind: "basket", list};
  return {kind: "unclear"};
}

type NamedProduct = {name: string};
const words = (value: string) => tidy(value).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const comparable = (word: string) => word
  .replace(/^(tomat|potat|mang)oes$/, "$1o")
  .replace(/s$/, "");

export function productsMentioned<T extends NamedProduct>(body: string, products: T[]) {
  const input = words(body).map(comparable);
  const matches = products.flatMap((product) => [product.name, ...product.name.split("/")].flatMap((alias) => {
    const target = words(alias).map(comparable);
    if (!target.length) return [];
    return input.flatMap((_, start) => target.every((word, i) => input[start + i] === word) ? [{start, end: start + target.length, product}] : []);
  }));
  return [...new Set(matches.filter((span) => !matches.some((other) =>
    other.start <= span.start && other.end >= span.end && (other.start !== span.start || other.end !== span.end),
  )).map((match) => match.product))];
}
