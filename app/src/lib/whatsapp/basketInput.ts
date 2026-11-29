export const MAX_BASKET_QUANTITY = 1000;
export const MAX_BASKET_LINES = 15;

type BasketProduct = {id: string; name: string; unit: string; grade: string};

function normalize(value: string) {
  return value.toLowerCase().normalize("NFKC").trim().replace(/\s+/g, " ");
}

function nameKey(value: string) {
  return normalize(value)
    .replace(/(?:tomatoes|potatoes)$/, (word) => word.slice(0, -2))
    .replace(/\b(?:onions|peppers|carrots|cucumbers|eggs|bananas|plantains|apples|oranges|mangoes|yams|beans|coconuts|avocados|limes|lemons|pineapples|watermelons|melons|cabbages|sardines|prawns)$/, (word) => word === "mangoes" ? "mango" : word.slice(0, -1));
}

export function matchesBasketName(actual: string, requested: string) {
  return nameKey(actual) === nameKey(requested);
}

const unitPatterns = [
  [/^(?:paint\s+buckets?)\b/, "paint bucket"],
  [/^(?:kg|kilos?|kilograms?)\b/, "kg"],
  [/^(?:g|grams?)\b/, "g"],
  [/^(?:pcs?|pieces?|units?)\b/, "piece"],
  [/^(?:litres?|liters?|l)\b/, "litre"],
  [/^(bags?|baskets?|bunch(?:es)?|crates?|packs?|sacks?|bundles?|tubers?|trays?|cartons?|heads?|dozen|bowls?|bottles?)\b/, ""],
] as const;

function leadingUnit(value: string) {
  for (const [pattern, canonical] of unitPatterns) {
    const match = value.match(pattern);
    if (match) return {
      unit: canonical || match[0].replace(/^bunches$/, "bunch").replace(/s$/, ""),
      rest: value.slice(match[0].length).trim().replace(/^of\s+/, ""),
    };
  }
  return null;
}

export function parseBasketQuantity(value: string): number | null {
  const input = value.trim();
  if (!/^\d{1,4}$/.test(input)) return null;
  const quantity = Number(input);
  return quantity > 0 && quantity <= MAX_BASKET_QUANTITY ? quantity : null;
}

export function looksLikeBasketList(value: string) {
  return /^(?:add\s+)?\d/i.test(value.trim());
}

export function parseBasketList<T extends BasketProduct>(value: string, products: T[]) {
  const source = value.trim().replace(/^add\s+/i, "").replace(/[.!]$/, "");
  const parts = source.split(/\s*(?:[,;\n](?:\s+and\b)?|\s+and\s+(?=\d))\s*/i).filter(Boolean);
  if (!parts.length || source.length > 600 || parts.length > MAX_BASKET_LINES) {
    return {items: [], issues: ["Send up to 15 items at a time, with a quantity for each."]};
  }

  const items: Array<{product: T; quantity: number}> = [];
  const issues: string[] = [];
  for (const part of parts) {
    const match = part.trim().match(/^(\d+)(?=\s|[a-zA-Z])\s*(.+)$/);
    const quantity = match ? parseBasketQuantity(match[1]) : null;
    if (!match || quantity === null) {
      issues.push(`Use a whole-number quantity for “${part.slice(0, 60)}”.`);
      continue;
    }

    const requested = normalize(match[2]);
    const measure = leadingUnit(requested);
    const requestedName = measure?.rest || requested;
    const namedProducts = products.filter((product) => {
      const names = [product.name, ...product.name.split(/\s*\/\s*/).filter(Boolean)];
      return names.some((name) => matchesBasketName(name, requestedName) ||
        (normalize(product.grade) !== "standard" &&
          (matchesBasketName(`${product.grade} ${name}`, requestedName) || matchesBasketName(`${name} (${product.grade})`, requestedName))));
    });
    const matches = namedProducts.filter((product) =>
      !measure || (leadingUnit(normalize(product.unit))?.unit || normalize(product.unit)) === measure.unit,
    );
    if (matches.length === 1) {
      items.push({product: matches[0], quantity});
    } else if (matches.length > 1) {
      issues.push(`“${requested}” matches more than one item. Include its unit or grade, or choose it from the catalogue.`);
    } else if (namedProducts.length) {
      const units = [...new Set(namedProducts.map((product) => product.unit))].join(", ");
      issues.push(`“${requestedName}” is sold by ${units}. Please use one of those units.`);
    } else {
      issues.push(`I couldn’t find “${requestedName.slice(0, 60)}” among the products available to order now.`);
    }
  }

  return {items: issues.length ? [] : items, issues};
}
