type PilotItem = {
  productId: string;
  retailerId: string;
  section: string;
  unit: string;
  priceNgn: number;
};

export type NativeCataloguePilot = {catalogueId: string; recipients: string[]; items: PilotItem[]};

type LiveProduct = {id: string; productIds: string[]; requiresQuote: boolean; basePrice: number; availability: string; unit: string};

function internationalDigits(value: unknown) {
  if (typeof value !== "string" || !/^\+?[1-9][\d\s()-]{7,22}$/.test(value.trim())) return "";
  const digits = value.replace(/\D/g, "");
  return /^\d{8,15}$/.test(digits) ? digits : "";
}

export function nativeCataloguePilotFor(raw: string | undefined, recipient: string): NativeCataloguePilot | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<NativeCataloguePilot>;
    if (typeof data.catalogueId !== "string" || !/^\d{5,30}$/.test(data.catalogueId)) return null;
    if (!Array.isArray(data.recipients) || data.recipients.length < 1 || data.recipients.length > 10) return null;
    const recipients = data.recipients.map(internationalDigits);
    if (recipients.includes("") || !recipients.includes(internationalDigits(recipient))) return null;
    if (!Array.isArray(data.items) || !data.items.length || data.items.length > 10) return null;
    if (data.items.some((item) => !item || typeof item.productId !== "string" || !/^[\w-]{1,96}$/.test(item.productId) ||
      typeof item.retailerId !== "string" || !/^[\w-]{1,96}$/.test(item.retailerId) ||
      typeof item.section !== "string" || !item.section.trim() || item.section.length > 24 ||
      typeof item.unit !== "string" || !item.unit.trim() || item.unit.length > 45 ||
      !Number.isSafeInteger(item.priceNgn) || item.priceNgn <= 0 || item.priceNgn > 2_000_000_000)) return null;
    if (new Set(data.items.map((item) => item.retailerId)).size !== data.items.length ||
        new Set(data.items.map((item) => item.productId)).size !== data.items.length) return null;
    return {catalogueId: data.catalogueId, recipients, items: data.items};
  } catch {
    return null;
  }
}

function matchLivePilotProduct<T extends LiveProduct>(item: PilotItem, catalogue: T[]) {
  const product = catalogue.find((row) => row.productIds.includes(item.productId));
  return product && !product.requiresQuote && product.basePrice === item.priceNgn &&
    ["available", "in stock"].includes(product.availability.trim().toLowerCase()) &&
    product.unit.trim().toLowerCase() === item.unit.trim().toLowerCase() ? product : null;
}

export function nativeCatalogueSections(pilot: NativeCataloguePilot, catalogue: LiveProduct[]) {
  const sections = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const item of pilot.items) {
    const product = matchLivePilotProduct(item, catalogue);
    if (!product || seen.has(product.id)) continue;
    const ids = sections.get(item.section) || [];
    ids.push(item.retailerId);
    sections.set(item.section, ids);
    seen.add(product.id);
  }
  return [...sections].map(([title, retailerIds]) => ({title, retailerIds}));
}

export function readNativeCatalogueCart<T extends LiveProduct>(pilot: NativeCataloguePilot, raw: unknown, catalogue: T[]) {
  const payload = raw as {catalog_id?: unknown; product_items?: unknown} | null;
  if (!payload || payload.catalog_id !== pilot.catalogueId || !Array.isArray(payload.product_items) ||
      !payload.product_items.length || payload.product_items.length > pilot.items.length) return null;

  const lines: Array<{product: T; quantity: number}> = [];
  const seen = new Set<string>();
  for (const line of payload.product_items) {
    if (!line || typeof line !== "object") return null;
    const entry = pilot.items.find((item) => item.retailerId === line.product_retailer_id);
    if (!entry || line.currency !== "NGN") return null;
    if (!(["string", "number"].includes(typeof line.quantity) && /^\d{1,2}$/.test(String(line.quantity)))) return null;
    const quantity = Number(line.quantity);
    if (quantity < 1 || quantity > 99) return null;

    // The native card is a selection, not a pricing authority or a payment.
    // Reject stale selections and show a fresh basket only at current prices.
    const product = matchLivePilotProduct(entry, catalogue);
    if (!product || seen.has(product.id) || !(["string", "number"].includes(typeof line.item_price) &&
      /^\d+(?:\.\d{1,2})?$/.test(String(line.item_price)) && Number(line.item_price) === product.basePrice)) return null;

    seen.add(product.id);
    lines.push({product, quantity});
  }
  return lines;
}
