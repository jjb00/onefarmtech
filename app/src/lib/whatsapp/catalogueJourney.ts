import {catalogueListPage} from "./catalogueNavigation";
import {formatWhatsAppNaira, type WhatsAppCatalogueProduct} from "./productCatalogue";
import {MAX_BASKET_LINES, parseBasketQuantity} from "./basketInput";

const categories = [
  ["vegetables", "Vegetables", ["vegetables", "vegetable"]],
  ["fruit", "Fruit", ["fruit", "fruits"]],
  ["staples", "Staples & tubers", ["tubers", "grains", "staples"]],
  ["poultry", "Poultry & eggs", ["poultry", "eggs"]],
  ["meat", "Meat", ["meat"]],
  ["seafood", "Fish & seafood", ["fish seafood", "seafood", "fish"]],
  ["herbs", "Spices & herbs", ["spices herbs", "herbs", "spices"]],
  ["seeds", "Seeds & nuts", ["seeds", "nuts"]],
  ["seasonal", "Seasonal produce", ["seasonal other", "seasonal produce", "seasonal"]],
  ["other", "Other produce", []],
] as const;

type Item = WhatsAppCatalogueProduct & {id: string; requiresQuote: boolean};
type Row = {id: string; title: string; description?: string};
const basket: Row = {id: "cart_view", title: "View basket"};
const home: Row = {id: "menu_home", title: "Main menu"};
const back: Row = {id: "catalog_categories_0", title: "All categories"};
const photo: Row = {id: "catalog_photos", title: "Photo catalogue", description: "Try WhatsApp’s photo cards and native basket"};

const key = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function categoryFor(product: Item) {
  const name = key(product.name);
  if (/^avocados?$/.test(name)) return "fruit";
  if (/\bplantains?\b/.test(name)) return "staples";
  if (/\bcucumbers?\b/.test(name)) return "vegetables";
  const input = key(product.category);
  return categories.find(([, , aliases]) => aliases.some((alias) => alias === input))?.[0] || "other";
}

type NumberedProduct = {id: string; unit: string; name: string; grade: string};

// Use the catalogue retailer ID (not Meta's object ID or our database ID).
// Split at Meta's 30-card limit without truncating any matching variants.
export function shoppingCardPages(
  products: Array<Item & {productIds: string[]}>,
  mapping: Record<string, {title: string; productId?: string; unit?: string}>,
) {
  const refs = new Map(Object.entries(mapping).filter(([,v]) => v.productId).map(([id,v]) => [v.productId!, {id, unit:v.unit}]));
  const pages: Array<Array<{title:string; retailerIds:string[]}>> = [];
  const seen = new Set<string>();
  let count = 0;
  for (const [key, title] of categories) {
    for (const p of products) {
      if (categoryFor(p) !== key) continue;
      const ref = p.productIds.map(id => refs.get(id)).find(Boolean);
      if (!ref || seen.has(ref.id) || (ref.unit && ref.unit.trim().toLowerCase() !== p.unit.trim().toLowerCase())) continue;
      if (count % 30 === 0) pages.push([]);
      const page = pages[pages.length - 1];
      if (page.at(-1)?.title !== title) page.push({title, retailerIds:[]});
      page[page.length - 1].retailerIds.push(ref.id);
      count++;
      seen.add(ref.id);
    }
  }
  return pages;
}

export function numberedCatalogue(products: Item[], previous: NumberedProduct[] = []) {
  // Don't recycle numbers within a session if admin changes the catalogue.
  const choices = [...previous];
  const keyOf = ({id, unit, name, grade}: NumberedProduct) => JSON.stringify([id, unit, name, grade]);
  const codeByVariant = new Map(choices.map((choice, i) => [keyOf(choice), i + 1]));
  const visibleCodes: number[] = [];
  const groups = categories.flatMap(([id, title]) => {
    const rows = products.filter(product => categoryFor(product) === id).map(product => {
      let code = codeByVariant.get(keyOf(product));
      if (!code) {
        code = choices.push({id: product.id, unit: product.unit, name: product.name, grade: product.grade});
        codeByVariant.set(keyOf(product), code);
      }
      visibleCodes.push(code);
      const grade = product.grade && product.grade !== "Standard" ? ` (${product.grade.slice(0, 30)})` : "";
      const price = product.requiresQuote || /^(limited|seasonal)$/i.test(product.availability) ? "Price to confirm" : formatWhatsAppNaira(product.basePrice);
      return `${code}. ${product.name.slice(0, 75)}${grade} — ${price} / ${product.unit.slice(0, 45)}`;
    });
    return rows.length ? [`*${title}*\n${rows.join("\n")}`] : [];
  });
  const [first, other] = visibleCodes;
  const example = other ? `${first}, ${other} x 2` : first || "1";
  const intro = `*Browse & Order*\nReply with the item numbers you want in one message, e.g. *${example}*. Use “x 2” for two packs. You can also type product names and quantities.`;
  return {choices, body: [intro, ...groups].join("\n\n")};
}

export function readCatalogueChoices(value: string | null | undefined): NumberedProduct[] {
  if (!value?.startsWith("codes:")) return [];
  try {
    const parsed = JSON.parse(value.slice(6));
    if (!Array.isArray(parsed) || parsed.length > 1000 || parsed.some(x =>
      !x || typeof x.id !== "string" || typeof x.unit !== "string" || typeof x.name !== "string" || typeof x.grade !== "string")) return [];
    return parsed;
  } catch { return []; }
}

export function readNumberedSelection(text: string) {
  const normalized = text.normalize("NFKC").trim().replace(/^add\s+/i, "").replace(/[.!]$/, "");
  if (!/^\d[\d\sx×,;]*$/i.test(normalized)) return null;
  const lines = normalized.split(/\s*[,;\n]\s*/);
  if (lines.length > MAX_BASKET_LINES) return [];
  const result: {code: number; quantity: number}[] = [];
  for (const line of lines) {
    const match = line.trim().match(/^(\d{1,4})(?:\s*[x×]\s*(\d{1,4}))?$/i);
    const quantity = parseBasketQuantity(match?.[2] || "1");
    if (!match || !Number(match[1]) || !quantity) return [];
    result.push({code: Number(match[1]), quantity});
  }
  return result;
}

function pageRows(prefix: string, page: number, total: number): Row[] {
  return [
    ...(page > 0 ? [{id: prefix + (page - 1), title: "Previous page", description: `Page ${page} of ${total}`}] : []),
    ...(page + 1 < total ? [{id: prefix + (page + 1), title: "Next page", description: `Page ${page + 2} of ${total}`}] : []),
  ];
}

export function catalogueCategoryMenu(products: Item[], pageNumber = 0, photosAvailable = false) {
  const footer = [...(photosAvailable ? [photo] : []), basket, home];
  const rows = categories.flatMap(([id, title]) => {
    const count = products.filter((product) => categoryFor(product) === id).length;
    if (!count) return [];
    return [{id: `catalog_category_${id}_0`, title, description: `${count} ${count === 1 ? "option" : "options"}`}];
  });
  if (!rows.length) return null;
  const {entries, page, pageCount} = catalogueListPage(rows, pageNumber, footer.length);
  return {
    header: "Browse & Order",
    body: "Choose a category below. You can also send several items and quantities in one message, e.g. 2 baskets tomatoes, 1 crate eggs.",
    buttonLabel: "Choose a category",
    sections: [{title: "Categories", rows: [...entries, ...pageRows("catalog_categories_", page, pageCount)]},
      {title: "Other options", rows: footer}],
  };
}

export function catalogueProductMenu(products: Item[], categoryKey: string, pageNumber = 0) {
  const category = categories.find(([id]) => id === categoryKey);
  if (!category) return null;
  const [id, title] = category;
  const footer = [back, basket];
  const rows = products.filter((product) => categoryFor(product) === id).map((product) => {
    const grade = product.grade && product.grade !== "Standard" ? ` · ${product.grade}` : "";
    const price = product.requiresQuote ? "Ask for price" : formatWhatsAppNaira(product.basePrice);
    // Keep grade and pack visible even if WhatsApp truncates the product name.
    return {id: `product_${product.id}`, title: product.name, description: `${price} / ${product.unit}${grade}`};
  });
  if (!rows.length) return null;
  const {entries, page, pageCount} = catalogueListPage(rows, pageNumber, footer.length);
  return {
    header: title,
    body: `Choose a product to add to your basket.${pageCount > 1 ? ` Page ${page + 1} of ${pageCount}.` : ""} You can also send multiple items with quantities in one message.`,
    buttonLabel: "View products",
    sections: [{title, rows: [...entries, ...pageRows(`catalog_category_${id}_`, page, pageCount)]},
      {title: "Other options", rows: footer}],
  };
}

export function catalogueNavigationReply(id: string) {
  const category = id.match(/^catalog_category_([a-z]+)_(\d{1,5})$/);
  if (category) return {kind: "products" as const, category: category[1], page: Number(category[2])};
  const page = id.match(/^catalog_categories_(\d{1,5})$/);
  if (page) return {kind: "categories" as const, page: Number(page[1])};
  if (/^catalog_(?:page|category|categories)_/.test(id)) return {kind: "categories" as const, page: 0};
  return null;
}

export function catalogueQuantityButtons(productId: string, _requiresQuote: boolean) {
  return [1, 2, 3].map((n) => ({id: `catalog_qty:${productId}:${n}`, title: `Add ${n}`}));
}

export function browseOrderMenu(products: Item[], input: {category?: string; page?: number; count: number; notice?: string}) {
  const group = categories.find(([id]) => id === input.category);
  const view = {id: "shop_view", title: `View basket (${input.count})`};
  const footer = group
    ? [{id: "shop_categories_0", title: "All categories"}, ...(input.count ? [view] : [])]
    : [...(input.count ? [view] : []), {id: "menu_track", title: "Track my order"}, {id: "menu_support", title: "Talk to support"}];
  const rows: Row[] = group ? products.filter(p => categoryFor(p) === group[0]).map(p => ({
    id: p.id, title: p.name,
    description: `${p.requiresQuote || /^(limited|seasonal)$/i.test(p.availability) ? "Price to confirm" : formatWhatsAppNaira(p.basePrice)} / ${p.unit}${p.grade && p.grade !== "Standard" ? ` · ${p.grade}` : ""}`,
  })) : categories.flatMap(([id,title]) => {
    const count = products.filter(p => categoryFor(p) === id).length;
    return count ? [{id: `shop_category_${id}_0`, title, description: `${count} ${count === 1 ? "product" : "products"}`}] : [];
  });
  if (!rows.length) return null;
  const {entries, page, pageCount} = catalogueListPage(rows, input.page || 0, footer.length);
  const title = group?.[1] || "Categories";
  const productRows = group ? entries.map(row => ({...row, id: `shop_add:${group[0]}:${page}:${row.id}`})) : entries;
  const action = group
    ? "Choose a product to add one pack. Choose it again for another, or open View basket when you’re ready. Faster: type your whole list, like “2 baskets tomatoes, 1 crate eggs”."
    : "Choose a category, then add products from any category to one basket. Faster: type your whole list, like “2 baskets tomatoes, 1 crate eggs”.";
  return {
    header: group?.[1] || "OneFarmTech",
    body: [input.notice, action].filter(Boolean).join("\n\n"),
    buttonLabel: group ? "Add products" : "Browse & Order",
    sections: [
      {title, rows: [...productRows, ...pageRows(group ? `shop_category_${group[0]}_` : "shop_categories_", page, pageCount)]},
      {title: "Other options", rows: footer},
    ],
  };
}
