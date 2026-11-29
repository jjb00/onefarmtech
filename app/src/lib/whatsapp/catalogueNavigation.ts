export function catalogueListPage<T>(entries: T[], request: number, fixedRows: number) {
  const pageSize = entries.length + fixedRows > 10 ? 10 - fixedRows - 2 : 10 - fixedRows;
  const pageCount = Math.max(1, Math.ceil(entries.length / pageSize));
  const page = Math.max(0, Math.min(request, pageCount - 1));
  return {page, pageCount, entries: entries.slice(page * pageSize, (page + 1) * pageSize)};
}
