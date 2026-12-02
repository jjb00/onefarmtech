export const exportDeskSource = "Export desk";
export const exportDeskAdminPath = "/admin/contact-enquiries?source=Export+desk";
// Separate public routes: buyers and growers each get their own page and form.
export const exportRoutes = {buyer: "/exports/buyers", supplier: "/exports/growers"} as const;
export const exportEnquiryRoles = {
  buyer: {
    title: "Request an export quote",
    type: "Export buyer",
    product: "Products required",
    volume: "Quantity and unit",
    location: "Destination country / port",
    timing: "Required shipment window",
    notes: "Grade, packaging or documentation requirements",
  },
  supplier: {
    title: "Apply to supply for export",
    type: "Export supplier",
    product: "Crops available",
    volume: "Available volume and unit",
    location: "Farm or aggregation location",
    timing: "Harvest or supply window",
    notes: "Processing, storage or quality details",
  },
} as const;

export type ExportRole = keyof typeof exportEnquiryRoles;

export function exportRole(value: unknown): ExportRole | null {
  return value === "buyer" || value === "supplier" ? value : null;
}

export function readExportEnquiry(form: FormData) {
  const role = exportRole(form.get("role"));
  const read = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" ? value.trim() : "";
  };
  const name = read("name"), email = read("email").toLowerCase(), organisation = read("organisation"), phone = read("phone");
  const products = read("products"), volume = read("volume"), location = read("location"), timing = read("timing"), notes = read("notes");
  if (!role || !name || name.length > 100 || organisation.length > 150 || email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || (phone && !/^\+?[\d ().-]{7,32}$/.test(phone)) ||
      !products || products.length > 400 || !volume || volume.length > 140 ||
      !location || location.length > 140 || !timing || timing.length > 140 || notes.length > 1000) return null;
  const fields = exportEnquiryRoles[role];
  const message = [
    `${fields.product}: ${products}`, `${fields.volume}: ${volume}`,
    `${fields.location}: ${location}`, `${fields.timing}: ${timing}`, notes && `${fields.notes}: ${notes}`,
  ].filter(Boolean).join("\n");
  return {role, name, email, phone: phone || null, organisation: organisation || null, enquiryType: fields.type, message, source: exportDeskSource};
}
