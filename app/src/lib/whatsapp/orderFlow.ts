import {createHash, createHmac, randomBytes, timingSafeEqual} from "node:crypto";

export const ORDER_FLOW_ID = "2413725236030577";
export const ORDER_FLOW_MODE = "onefarm_multi_order_v1";
const ttl = 30 * 60 * 1000;
const groups = ["veg", "staples", "proteins", "herbs", "seasonal"] as const;

type Option = {id: string; title: string; description: string};
type FlowProduct = {id: string; name: string; category: string; unit: string; grade: string; basePrice: number; requiresQuote: boolean};

function groupFor(p: FlowProduct): typeof groups[number] {
  const c = p.category.toLowerCase();
  if (/plantains?/i.test(p.name)) return "staples";
  if (/cucumbers?/i.test(p.name) || /vegetab/.test(c)) return "veg";
  if (/grain|fruit|tuber|staple/.test(c)) return "staples";
  if (/poultry|fish|seafood|meat|eggs/.test(c)) return "proteins";
  if (/spice|herb|seed|nut/.test(c)) return "herbs";
  return "seasonal";
}

function unitTag(unit: string) {
  return createHash("sha256").update(unit.trim().normalize("NFKC").toLowerCase()).digest("hex").slice(0, 16);
}

function signature(secret: string, phone: string, stamp: string) {
  return createHmac("sha256", secret).update(`${ORDER_FLOW_MODE}:${phone.replace(/[^0-9]/g,"")}:${stamp}`).digest("hex");
}

export function orderFlowData(products: FlowProduct[]) {
  if (!products.length) return null;
  const buckets: Record<typeof groups[number], Option[]> = {veg: [], staples: [], proteins: [], herbs: [], seasonal: []};
  for (const p of products) {
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(p.id)) return null;
    const price = p.requiresQuote ? "Price to confirm" : `₦${p.basePrice.toLocaleString("en-NG")}`;
    const grade = p.grade && p.grade !== "Standard" ? ` · ${p.grade}` : "";
    buckets[groupFor(p)].push({id: `${p.id}.${unitTag(p.unit)}`, title: p.name.trim().slice(0, 30),
      description: `1 ${p.unit} · ${price}${grade}`.slice(0, 72)});
  }
  if (groups.some(g => buckets[g].length > 20)) return null;
  return Object.fromEntries(groups.flatMap(g => [[g,buckets[g]],[`show_${g}`,buckets[g].length > 0]]));
}

export function makeOrderFlowToken(secret: string | undefined, phone: string, now = Date.now()) {
  if (!secret || !/^[1-9][0-9]{7,14}$/.test(phone.replace(/[^0-9]/g,""))) return null;
  const stamp = `${now}.${randomBytes(8).toString("hex")}`;
  return `${stamp}.${signature(secret, phone, stamp)}`;
}

export function readOrderFlowReply(responseJson: unknown, secret: string | undefined, phone: string, now = Date.now()) {
  if (typeof responseJson !== "string" || responseJson.length > 12_000 || !secret) return null;
  try {
    const response = JSON.parse(responseJson);
    if (response?.mode !== ORDER_FLOW_MODE || typeof response.selection_token !== "string" ||
      (response.flow_token != null && response.flow_token !== response.selection_token)) return null;
    const re = response.selection_token.match(/^([0-9]{13})[.]([0-9a-f]{16})[.]([0-9a-f]{64})$/);
    if (!re || Number(re[1]) > now || now - Number(re[1]) >= ttl ||
      !timingSafeEqual(Buffer.from(re[3]), Buffer.from(signature(secret, phone, `${re[1]}.${re[2]}`)))) return null;
    const selected: Array<{productId: string; unitTag: string}> = [];
    for (const group of groups) {
      const values = response[group] ?? [];
      if (!Array.isArray(values) || values.length > 20) return null;
      for (const value of values) {
        const match = typeof value === "string" ? value.match(/^([A-Za-z0-9_-]{1,60})[.]([0-9a-f]{16})$/) : null;
        if (!match) return null;
        selected.push({productId:match[1], unitTag:match[2]});
      }
    }
    if (!selected.length || selected.length > 51 || new Set(selected.map(l=>l.productId)).size !== selected.length) return null;
    return selected;
  } catch {return null;}
}

export function sameOrderFlowUnit(unit: string, signatureFromOption: string) {
  return unitTag(unit) === signatureFromOption;
}
