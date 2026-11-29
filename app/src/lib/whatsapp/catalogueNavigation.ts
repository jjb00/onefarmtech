type CatalogueProduct = {id: string; category: string};

export function groupWhatsAppProducts<T extends CatalogueProduct>(products: T[]) {
  const categories = new Map<string, {id: string; name: string; products: T[]}>();
  for (const product of products) {
    const name = product.category.trim() || "Other produce";
    const key = name.toLocaleLowerCase("en-NG");
    const category = categories.get(key) || {id: product.id, name, products: []};
    category.products.push(product);
    categories.set(key, category);
  }
  return [...categories.values()];
}

export function catalogueListPage<T>(entries: T[], request: number, fixedRows: number) {
  const pageSize = entries.length + fixedRows > 10 ? 10 - fixedRows - 2 : 10 - fixedRows;
  const pageCount = Math.max(1, Math.ceil(entries.length / pageSize));
  const page = Math.max(0, Math.min(request, pageCount - 1));
  return {page, pageCount, entries: entries.slice(page * pageSize, (page + 1) * pageSize)};
}
