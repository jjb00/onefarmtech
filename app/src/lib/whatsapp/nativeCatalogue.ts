type PilotItem = {
  productId: string;
  retailerId: string;
  section: string;
  unit: string;
  priceNgn: number;
};

export type NativeCataloguePilot = {catalogueId: string; recipients: string[]; items: PilotItem[]};

type LiveProduct = {id: string; productIds: string[]; requiresQuote: boolean; basePrice: number; availability: string; unit: string};
type StorefrontItem = {title: string; productId?: string; unit?: string; metaId?: string};
type Storefront = {catalogueId: string; items: Record<string, StorefrontItem>};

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

export function readStorefrontCart<T extends LiveProduct & {name: string}>(storefront: Storefront, raw: unknown, live: T[]) {
  const selection = raw as {catalog_id?: unknown; product_items?: unknown} | null;
  if (!selection || !Array.isArray(selection.product_items) ||
      !selection.product_items.length || selection.product_items.length > 51) return null;

  const retailerIds = new Set<string>();
  const idValue = (value: unknown) => typeof value === "string" ? value.trim()
    : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "";
  const trustedCatalogue = idValue(selection.catalog_id) === storefront.catalogueId;
  const byMetaId = new Map(Object.entries(storefront.items).filter(([, item]) => item.metaId).map(([id, item]) => [item.metaId, id]));
  const lines: Array<{key: string; label: string; unit: string | null; product?: T; quantity: number; ready: boolean}> = [];
  for (const line of selection.product_items) {
    if (!line || typeof line !== "object" || !["string", "number"].includes(typeof line.quantity) ||
      !/^[1-9][0-9]?(?:[.]0+)?$/.test(String(line.quantity).trim())) return null;
    const quantity = Number(line.quantity);
    const reference = idValue(line.product_retailer_id) || idValue(line.product_id) || idValue(line.retailer_id);
    const safeReference = /^[\w.-]{1,100}$/.test(reference) ? reference : "";
    const key = safeReference ? (byMetaId.get(safeReference) || safeReference) : `line-${lines.length + 1}`;
    const item = trustedCatalogue && Object.hasOwn(storefront.items, key) ? storefront.items[key] : undefined;
    const product = item?.productId ? live.find(row => row.productIds.includes(item.productId!)) : undefined;
    const stableUnit = item?.unit && item.unit.trim().toLowerCase() === product?.unit.trim().toLowerCase();
    const ready = Boolean(trustedCatalogue && product && stableUnit && !product.requiresQuote &&
      idValue(line.currency).toUpperCase() === "NGN" && Number.isSafeInteger(product.basePrice) && product.basePrice > 0 &&
      ["available", "in stock"].includes(product.availability.trim().toLowerCase()) && ["string", "number"].includes(typeof line.item_price) &&
      /^[0-9]+(?:[.][0-9]{1,2})?$/.test(String(line.item_price).trim()) && Number(line.item_price) === product.basePrice);
    if (retailerIds.has(key)) return null;
    retailerIds.add(key);
    lines.push({key, label: (stableUnit ? product?.name : item?.title) || (safeReference ? `Catalogue item ${safeReference}` : `Catalogue item ${lines.length + 1}`),
      unit: stableUnit ? item.unit! : null, product, quantity, ready});
  }
  if (new Set(lines.filter(line => line.product).map(line => line.product!.id)).size !== lines.filter(line => line.product).length) return null;
  return {lines, trustedCatalogue};
}
