export type WhatsAppCatalogueProduct = {
  id?: string;
  name: string;
  category: string;
  unit: string;
  grade: string;
  basePrice: number;
  availability: string;
};

export function formatWhatsAppNaira(amount: number | null | undefined) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function isLiveWhatsAppProduct(product: {availability: string; status?: string | null}) {
  return String(product.status || "Active").trim().toLowerCase() === "active" &&
    ["available", "in stock", "active", "limited", "seasonal"].includes(String(product.availability || "").trim().toLowerCase());
}

export function isProductAvailableForWhatsApp(product: {availability: string; status?: string | null; basePrice?: number | null}) {
  return isLiveWhatsAppProduct(product) && Number(product.basePrice || 0) > 0;
}

export function liveWhatsAppCatalogue<T extends WhatsAppCatalogueProduct & {id: string; status: string}>(products: T[]) {
  const keyPart = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const groups = new Map<string, T[]>();
  for (const product of products.filter(isLiveWhatsAppProduct)) {
    // An admin category label is not a selling variant. Two rows for the
    // same name, unit and grade must never give a buyer two different prices.
    const key = JSON.stringify([product.name, product.unit, product.grade].map(keyPart));
    const group = groups.get(key) || [];
    group.push(product);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const [product] = group.sort((a, b) => a.id.localeCompare(b.id));
    const requiresQuote = product.basePrice <= 0 || group.some((row) => row.basePrice !== product.basePrice);
    return {...product, requiresQuote, productIds: group.map((row) => row.id)};
  }).sort((a, b) => a.name.localeCompare(b.name, "en-NG") || a.unit.localeCompare(b.unit) || a.grade.localeCompare(b.grade));
}

export function flatWhatsAppCatalogueMessage(products: Array<Pick<WhatsAppCatalogueProduct, "name" | "unit" | "grade"> & {requiresQuote: boolean}>) {
  const label = (item: (typeof products)[number]) => `${item.name}${item.grade && item.grade !== "Standard" ? ` (${item.grade})` : ""} · ${item.unit}`;
  const section = (title: string, rows: typeof products) => rows.length ? [`${title}\n${rows.map(label).join(", ")}`] : [];
  return [
    "Current produce list",
    ...section("Ready to order", products.filter((item) => !item.requiresQuote)),
    ...section("Ask for a quote", products.filter((item) => item.requiresQuote)),
    "Send your items and quantities together. No payment is taken here.",
  ].join("\n\n");
}

export function buildWhatsAppProductListMessage(products: WhatsAppCatalogueProduct[]) {
  if (products.length === 0) {
    return [
      "Hello, thank you for contacting OneFarmTech 🌱",
      "",
      "Our available produce list is being updated.",
      "Please reply with what you need and the team will confirm availability shortly.",
    ].join("\n");
  }

  const grouped = products.reduce<Record<string, WhatsAppCatalogueProduct[]>>((groups, product) => {
    const category = product.category || "Produce";
    groups[category] = groups[category] || [];
    groups[category].push(product);
    return groups;
  }, {});

  const lines: string[] = [
    "Hello, thank you for contacting OneFarmTech 🌱",
    "",
    "Today's available produce:",
  ];

  let index = 1;
  for (const [category, categoryProducts] of Object.entries(grouped)) {
    lines.push("", category);
    for (const product of categoryProducts) {
      const availability =
        product.availability && !["Available", "In stock", "Active"].includes(product.availability)
          ? ` · ${product.availability}`
          : "";

      lines.push(
        `${index}. ${product.name} (${product.grade}) — ${formatWhatsAppNaira(product.basePrice)} / ${product.unit}${availability}`,
      );
      index += 1;
    }
  }

  lines.push(
    "",
    "To order, reply with the item name or number and quantity.",
    "Example: 2 baskets tomatoes and 1 bag onions",
    "",
    "Prices and availability are confirmed before payment and delivery.",
  );

  return lines.join("\n");
}
