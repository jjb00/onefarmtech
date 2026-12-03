export const maxShopLines = 15;
export const maxShopQuantity = 99;
export type ShopProduct = {
  id: string; name: string; unit: string; grade: string; category: string; unitPrice: number | null;
};
export type ShopLine = ShopProduct & {quantity: number};
export type ShopPickup = {id: string; name: string; area: string; fee: number};
export const shopNaira = new Intl.NumberFormat("en-NG", {style: "currency", currency: "NGN", maximumFractionDigits: 0});

export function shopSubtotal(lines: ShopLine[]) {
  return lines.reduce((total, line) => total + (line.unitPrice ?? 0) * line.quantity, 0);
}

export function validateShopCart(input: unknown, products: ShopProduct[]) {
  if (!Array.isArray(input) || !input.length || input.length > maxShopLines) return {ok: false as const, reason: "invalid"};
  const byId = new Map(products.map(row => [row.id, row]));
  const seen = new Set<string>();
  const lines: ShopLine[] = [];
  for (const raw of input) {
    if (!raw || typeof raw.id !== "string" || seen.has(raw.id) || !Number.isSafeInteger(raw.quantity) ||
      raw.quantity < 1 || raw.quantity > maxShopQuantity || !(raw.unitPrice === null || Number.isSafeInteger(raw.unitPrice)) ||
      typeof raw.unit !== "string" || typeof raw.name !== "string" || typeof raw.grade !== "string") return {ok: false as const, reason: "invalid"};
    const product = byId.get(raw.id);
    if (!product || raw.unitPrice !== product.unitPrice || raw.unit !== product.unit || raw.name !== product.name ||
      raw.grade !== product.grade) return {ok: false as const, reason: "changed"};
    seen.add(raw.id);
    lines.push({...product, quantity: raw.quantity});
  }
  if (shopSubtotal(lines) > 2_000_000_000) return {ok: false as const, reason: "invalid"};
  return {ok: true as const, lines};
}
