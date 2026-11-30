import {createHash} from "node:crypto";

export const CATALOGUE_ID = "1421634673019267";
export const CATALOGUE_NAME = "OneFarm Products";
export const STOREFRONT = "https://onefarmtech.com/products";
export const TOMATO_RETAILER_ID = "9hjmz5dekv";
const LIVE = new Set(["available", "in stock", "active", "limited"]);
const text = (value) => String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
const key = (value) => text(value).toLocaleLowerCase("en-NG");
const sellerId = (value) => /^[\w-]{1,100}$/.test(value);
const price = (value) => Number.isSafeInteger(value) && value > 0;

export function imageUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(url.hostname) || url.searchParams.has("access_token")) return null;
    return url.href;
  } catch {return null;}
}

export function readMappings(config) {
  if (config?.catalogueId !== CATALOGUE_ID || !config.products || Array.isArray(config.products) || typeof config.products !== "object") throw new Error("Expected the OneFarm Products catalogue mapping.");
  const entries = Object.entries(config.products);
  const used = new Set();
  for (const [productId, item] of entries) {
    if (!sellerId(productId) || !item || typeof item !== "object" || Array.isArray(item) ||
        (item.retailerId !== undefined && (typeof item.retailerId !== "string" || !sellerId(item.retailerId))) ||
        (item.imageUrl !== undefined && !imageUrl(item.imageUrl)) ||
        (item.title !== undefined && (typeof item.title !== "string" || !text(item.title) || text(item.title).length > 100))) {
      throw new Error(`Invalid mapping for ${productId}.`);
    }
    const id = item.retailerId || `oft-${productId}`;
    if (!sellerId(id) || used.has(id)) throw new Error(`Duplicate or invalid catalogue Content ID: ${id}.`);
    used.add(id);
  }
  return config.products;
}

export function stockState(row) {
  return key(row.status) === "active" && LIVE.has(key(row.availability)) ? "in stock" : "out of stock";
}

function variants(rows) {
  const map = new Map();
  for (const row of rows) {
    const groupKey = JSON.stringify([row.name, row.unit, row.grade].map(key));
    const group = map.get(groupKey) || [];
    group.push(row);
    map.set(groupKey, group);
  }
  return [...map.values()].map((group) => group.sort((a,b) => a.id.localeCompare(b.id))).sort((a,b) =>
    key(a[0].name).localeCompare(key(b[0].name)) || key(a[0].unit).localeCompare(key(b[0].unit)) || a[0].id.localeCompare(b[0].id));
}

const comparisonWords = (value) => (key(value).match(/[\p{L}\p{N}]+/gu) || []).map((word) => word.replace(/^(tomat|potat)oes$/, "$1o").replace(/s$/, ""));
function possibleOldCard(name, other) {
  const words = comparisonWords(name);
  const external = comparisonWords(other);
  return words.length && words.every((word) => external.includes(word));
}

function metaNaira(value, currency) {
  if (value === undefined || value === null || value === "" || value === 0 || value === "0") return null;
  const str = String(value).replace(/,/g, "").trim();
  const formatted = str.match(/^(?:NGN|₦)\s*(\d+(?:\.\d{1,2})?)$|^(\d+(?:\.\d{1,2})?)\s*NGN$/i);
  if (formatted) return Number(formatted[1] || formatted[2]);
  if (/^\d+\.\d{1,2}$/.test(str) && currency === "NGN") return Number(str);
  return null; // Do not guess whether an unlabelled integer is naira or kobo.
}

function hasSalePrice(value) {
  const str = String(value ?? "").trim().replace(/^(?:NGN|₦)\s*|\s*NGN$/gi, "");
  return Boolean(str && !/^0+(?:\.0+)?$/.test(str));
}

export function prepareCataloguePlan(rows, mappings, remote = null) {
  const remoteById = new Map((remote || []).map((row) => [row.retailer_id, row]));
  const requests = [];
  const review = [];
  const claimed = new Set();
  for (const group of variants(rows)) {
    const row = group[0];
    const configured = group.filter((item) => mappings[item.id]);
    const match = configured.length === 1 ? mappings[configured[0].id] : null;
    const id = match?.retailerId || `oft-${configured[0]?.id || row.id}`;
    const seen = remoteById.get(id);
    const stock = stockState(row);
    const title = text(match?.title) || `${text(row.name)} — 1 ${text(row.unit)}${key(row.grade) && key(row.grade) !== "standard" ? ` (${text(row.grade)})` : ""}`;
    const priceOptions = [...new Set(group.map((p) => p.basePrice))];
    const result = {productId: row.id, sourceIds: group.map((r) => r.id), title, category: text(row.category), sourceStatus: row.status, sourceAvailability: row.availability, stock, priceNgn: priceOptions.length === 1 && price(row.basePrice) ? row.basePrice : null, retailerId: id, existing: Boolean(seen), issues: [], ...(priceOptions.length > 1 ? {priceOptions} : {})};
    const issues = result.issues;
    review.push(result);
    if (configured.length > 1 || claimed.has(id)) issues.push("multiple mappings for the same variant or Meta card");
    claimed.add(id);
    if (!sellerId(id) || !text(row.name) || !text(row.unit) || title.length > 100) issues.push("missing or invalid title, selling unit, or Content ID");
    if (priceOptions.length > 1) issues.push("conflicting admin prices");
    else if (!price(row.basePrice)) issues.push("missing confirmed price");
    if (new Set(group.map(stockState)).size > 1) issues.push("conflicting stock status");
    if (new Set(group.map((r) => key(r.category))).size > 1) issues.push("conflicting admin categories");
    if (!match?.retailerId && !seen && remote && remote.some((other) => possibleOldCard(row.name, other.name))) issues.push("possible existing Meta card; match it before creating a duplicate");
    if (match?.retailerId && remote && !seen) issues.push("mapped Meta card does not exist");
    if (!seen && !imageUrl(match?.imageUrl)) issues.push(match?.retailerId && !remote ? "check existing Meta photo after connecting" : "missing approved product photo");
    if (seen && !imageUrl(seen.image_url) && !imageUrl(match?.imageUrl)) issues.push("missing approved product photo");
    if (seen && hasSalePrice(seen.sale_price)) issues.push("existing Meta sale price must be reviewed before syncing");
    if (issues.length || !remote) continue;

    if (!seen) {
      requests.push({method: "CREATE", data: {id, title, description: `${text(row.name)}. Sold as one ${text(row.unit)} per quantity selected.`, brand: "OneFarmTech", condition: "new", availability: stock, price: `${row.basePrice} NGN`, link: STOREFRONT, product_type: text(row.category), image: [{url: imageUrl(match.imageUrl)}]}});
      continue;
    }

    const data = {id};
    const remoteStock = key(seen.availability).replace(/_/g, " ");
    if (remoteStock !== stock) data.availability = stock;
    if (metaNaira(seen.price, seen.currency) !== row.basePrice) data.price = `${row.basePrice} NGN`;
    if (match?.title && text(seen.name) !== title) data.title = title;
    if (!imageUrl(seen.image_url) && imageUrl(match?.imageUrl)) data.image = [{url: imageUrl(match.imageUrl)}];
    if (Object.keys(data).length > 1) requests.push({method: "UPDATE", data});
    result.remoteState = {id: seen.id, price: seen.price, currency: seen.currency, availability: seen.availability, salePrice: seen.sale_price, imagePresent: Boolean(imageUrl(seen.image_url))};
  }

  const totals = {adminRows: rows.length, variants: review.length, available: review.filter((r) => r.stock === "in stock").length,
    unavailable: review.filter((r) => r.stock === "out of stock").length, needsPrice: review.filter((r) => r.issues.some((x) => /admin prices|confirmed price/.test(x))).length,
    needsPhoto: review.filter((r) => r.issues.includes("missing approved product photo")).length,
    needsReview: review.filter((r) => r.issues.length).length, creates: requests.filter((r) => r.method === "CREATE").length,
    updates: requests.filter((r) => r.method === "UPDATE").length};
  const confirmation = remote ? createHash("sha256").update(JSON.stringify({catalogueId: CATALOGUE_ID, requests, review})).digest("hex") : null;
  return {catalogueId: CATALOGUE_ID, compared: Boolean(remote), totals, review, requests, confirmation};
}
