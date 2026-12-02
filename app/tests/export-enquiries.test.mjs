import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {registerHooks} from "node:module";
import test from "node:test";

const calls = {saved: [], checks: [], notified: [], revalidated: [], fail: ""};
globalThis.__exports = calls;
const mock = new Map([
  ["next/cache", "export const revalidatePath = path => globalThis.__exports.revalidated.push(path)"],
  ["next/navigation", "export const redirect = path => {throw Object.assign(new Error('redirect'), {path})}"],
  ["@sentry/nextjs", "export const captureMessage = () => {}; export const captureException = () => {}"],
  ["@/lib/publicIntakeProtection", `export class PublicIntakeError extends Error {constructor(code){super(code);this.code=code}}
    export const protectPublicIntake = async input => {const c=globalThis.__exports;c.checks.push(input);if(c.fail==="spam") throw new PublicIntakeError("spam")}`],
  ["@/lib/prisma", `export const prisma = {contactEnquiry:{create:async ({data})=>{
    const c=globalThis.__exports;if(c.fail==="db") throw new Error("Database error");c.saved.push(data);return {id:"export-REF12345"};
  }}}`],
  ["@/lib/email/service", `export const getEmailBaseUrl = () => "https://onefarmtech.com";
    const send= async data=>{const c=globalThis.__exports;c.notified.push(data);if(c.fail==="email") throw new Error("Delivery unavailable")};
    export const sendAdminTransactionalEmail = send; export const sendTransactionalEmail = send;`],
]);
registerHooks({resolve(specifier, context, next) {
  if (mock.has(specifier)) return next(`data:text/javascript,${encodeURIComponent(mock.get(specifier))}`, context);
  if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
  return next(specifier, context);
}});
const {readExportEnquiry, exportDeskSource, exportRoutes} = await import("../src/lib/exportEnquiry.ts");
const {exportProducts, exportCategories, exportExtraMaxLength} = await import("../src/lib/exportCatalogue.ts");
const {submitExportEnquiry} = await import("../src/actions/exportEnquiries.ts");
const make = (overrides = {}) => {
  const form = new FormData();
  Object.entries({role:"buyer",name:"Trade Lead",email:"TRADE@example.test",organisation:"Trade Co",products:"Dried ginger",volume:"15 tonnes",
    location:"Rotterdam, Netherlands",timing:"April shipment",notes:"20 kg bags",...overrides}).forEach(([k,v])=>form.set(k,v));
  return form;
};

test("export briefs capture different buyer and producer details and validate both", () => {
  const buyer = readExportEnquiry(make());
  assert.equal(buyer.enquiryType,"Export buyer");
  assert.equal(buyer.email,"trade@example.test");
  assert.match(buyer.message,/Destination country \/ port: Rotterdam/);
  assert.match(buyer.message,/Required shipment window: April shipment/);
  const supplier = readExportEnquiry(make({role:"supplier",location:"Farm, Kaduna",timing:"June harvest"}));
  assert.equal(supplier.enquiryType,"Export supplier");
  assert.match(supplier.message,/Farm or aggregation location: Farm, Kaduna/);
  assert.match(supplier.message,/Available volume and unit: 15 tonnes/);
  for (const overrides of [{role:"other"},{email:"bad"},{volume:""},{timing:""},{notes:"x".repeat(1001)}]) assert.equal(readExportEnquiry(make(overrides)),null);
});

test("both forms save one tagged enquiry for admin before notification; invalid, spam and failed writes do not acknowledge", async () => {
  await assert.rejects(submitExportEnquiry(make({name:""})), e => e.path==="/exports/buyers?error=validation#enquiry");
  calls.fail="spam";
  await assert.rejects(submitExportEnquiry(make({website:"bot"})), e => e.path==="/exports/buyers?error=spam#enquiry");
  calls.fail="db";
  await assert.rejects(submitExportEnquiry(make()), e => e.path==="/exports/buyers?error=unavailable#enquiry");
  assert.equal(calls.saved.length,0);
  assert.equal(calls.notified.length,0);
  calls.fail="";
  await assert.rejects(submitExportEnquiry(make()), e => e.path==="/exports/buyers?received=REF12345#enquiry");
  calls.fail="email";
  await assert.rejects(submitExportEnquiry(make({role:"supplier"})), e => e.path==="/exports/growers?received=REF12345#enquiry");
  assert.deepEqual(calls.saved.map(row=>[row.source,row.enquiryType,row.status]),[
    [exportDeskSource,"Export buyer","New"],[exportDeskSource,"Export supplier","New"],
  ]);
  assert.deepEqual(calls.notified.filter(row=>row.group).map(row=>row.group),["contact","supplier"]);
  assert.equal(calls.checks.at(-1).action,"export_enquiry");
  assert.deepEqual(calls.revalidated,["/admin/contact-enquiries","/admin/contact-enquiries"]);
});

test("export desk is discoverable without replacing the WhatsApp retail link", () => {
  const code = path => readFileSync(new URL(`../src/${path}`,import.meta.url),"utf8");
  assert.match(code("app/page.tsx"),/href="\/exports"/);
  assert.match(code("app/page.tsx"),/buildWhatsAppLink\(encodeURIComponent\("Hi OneFarmTech, I'd like to place an order\."\)\)/);
  assert.match(code("components/PublicMobileMenu.tsx"),/label: "Exports", href: "\/exports"/);
  assert.match(code("app/admin/contact-enquiries/page.tsx"),/href=\{exportDeskAdminPath\}/);
  assert.match(code("components/export/ExportEnquiryPage.tsx"),/action=\{submitExportEnquiry\}/);
});

test("buyers and growers have separate routes, and old query links redirect to them", () => {
  const code = path => readFileSync(new URL(`../src/${path}`,import.meta.url),"utf8");
  assert.equal(exportRoutes.buyer,"/exports/buyers");
  assert.equal(exportRoutes.supplier,"/exports/growers");
  assert.match(code("app/exports/buyers/page.tsx"),/role="buyer"/);
  assert.match(code("app/exports/growers/page.tsx"),/role="supplier"/);
  assert.match(code("app/exports/page.tsx"),/redirect\(exportRoutes\[legacyRole\]\)/);
  assert.match(code("app/exports/layout.tsx"),/ExportSelectionProvider/);
  for (const route of ["/exports/buyers","/exports/growers"]) {
    assert.match(code("lib/publicSeo.ts"),new RegExp(`"${route}"`));
    assert.match(code("app/sitemap.ts"),new RegExp(`"${route}"`));
  }
});

test("catalogue selections always fit the single products field the server validates", () => {
  const ids = exportProducts.map(p=>p.id);
  assert.equal(new Set(ids).size,ids.length);
  const everyName = exportProducts.map(p=>p.name).join(", ");
  // Selecting the whole catalogue plus the free-text box must stay within the 400-character server limit.
  assert.ok(everyName.length + 2 + exportExtraMaxLength <= 400, `catalogue names take ${everyName.length} chars`);
  const form = make({products: `${everyName}, ${"x".repeat(exportExtraMaxLength)}`});
  assert.ok(readExportEnquiry(form));
  for (const c of exportCategories) assert.ok(exportProducts.some(p=>p.category===c.id), c.id);
});
