import assert from "node:assert/strict";
import test from "node:test";
import {CATALOGUE_ID, CATALOGUE_NAME, prepareCataloguePlan, readMappings} from "../scripts/meta-catalogue-plan.mjs";
import {makeMetaClient, runCatalogueSync} from "../scripts/sync-meta-catalogue.mjs";

const row = (id, name, props = {}) => ({id, name, unit: "basket", category: "Vegetables", grade: "Standard", basePrice: 15000, status: "Active", availability: "Available", ...props});
const rows = [row("live", "Tomatoes"), row("paused", "Peppers", {status: "Paused"}), row("archived", "Tilapia", {status: "Archived"}), row("zero", "Spinach", {basePrice: 0})];
const photo = "https://example.invalid/produce.jpg";
const mappings = readMappings({catalogueId: CATALOGUE_ID, products: {live: {retailerId: "old-meta-tomatoes"}, paused: {imageUrl: photo}, archived: {imageUrl: photo}, zero: {imageUrl: photo}}});

test("ordinary preview includes unavailable admin rows and never prepares a blind upload", () => {
  const plan = prepareCataloguePlan(rows, mappings);
  assert.equal(plan.totals.adminRows, 4);
  assert.equal(plan.totals.available, 2);
  assert.equal(plan.totals.unavailable, 2);
  assert.equal(plan.totals.needsPrice, 1);
  assert.deepEqual(plan.requests, []);
  assert.equal(plan.confirmation, null);
});

test("existing photos stay; paused and archived items are imported out of stock", () => {
  const existing = {id: "meta-1", retailer_id: "old-meta-tomatoes", name: "UTC Tomatoes", price: "NGN 10,000.00", currency: "NGN", availability: "in stock", image_url: photo};
  const plan = prepareCataloguePlan(rows, mappings, [existing]);
  assert.deepEqual(plan.requests.find((r) => r.method === "UPDATE"), {method: "UPDATE", data: {id: existing.retailer_id, price: "15000 NGN"}});
  const created = plan.requests.filter((r) => r.method === "CREATE");
  assert.deepEqual(created.map(({data}) => [data.id, data.availability]), [["oft-paused", "out of stock"], ["oft-archived", "out of stock"]]);
  assert.ok(created.every(({data}) => data.image?.[0]?.url === photo));
  assert.ok(!plan.requests.find((r) => r.data.id.includes("zero")));
  assert.ok(plan.confirmation);
  assert.notEqual(prepareCataloguePlan(rows, mappings, [{...existing, price: "9000 NGN"}]).confirmation, plan.confirmation);
});

test("conflicting variants, missing photos, and possible duplicates are held back", () => {
  const samples = [row("a", "Cucumber", {category: "Grains"}), row("b", "Cucumber", {basePrice: 9000}), row("c", "Cabbage"), row("d", "Carrots")];
  const mappings = {c: {imageUrl: photo}};
  const plan = prepareCataloguePlan(samples, mappings, [{retailer_id: "old-cabbage", name: "Red Cabbage — 1 piece"}]);
  assert.equal(plan.review.length, 3);
  assert.equal(plan.requests.length, 0);
  assert.deepEqual(plan.review.find((v) => v.productId === "a").sourceIds, ["a", "b"]);
  assert.ok(plan.review.find((v) => v.productId === "a").issues.includes("conflicting admin prices"));
  assert.ok(plan.review.find((v) => v.productId === "c").issues.some((i) => i.startsWith("possible existing")));
  assert.ok(plan.review.find((v) => v.productId === "d").issues.includes("missing approved product photo"));
});

test("a sale price on an explicitly mapped card is reported, not silently overwritten", () => {
  const plan = prepareCataloguePlan([rows[0]], mappings, [{retailer_id: "old-meta-tomatoes", name: "UTC Tomatoes", price: "10000 NGN", sale_price: "8000 NGN", image_url: photo}]);
  assert.deepEqual(plan.requests, []);
  assert.match(plan.review[0].issues.join(" "), /sale price/);
});

test("new listings label and credit representative photos without replacing existing descriptions", () => {
  const representativePhoto = {credit: "Photographer", license: "CC BY 4.0", source: "https://example.invalid/source", licenseUrl: "https://creativecommons.org/licenses/by/4.0/"};
  const config = readMappings({catalogueId: CATALOGUE_ID, products: {live: {imageUrl: photo, representativePhoto}}});
  const plan = prepareCataloguePlan([rows[0]], config, []);
  assert.match(plan.requests[0].data.description, /Representative photo; actual produce may vary/);
  assert.match(plan.requests[0].data.description, /Photographer \(CC BY 4\.0\)/);
  assert.match(plan.requests[0].data.description, /creativecommons\.org/);
  const seen = {retailer_id: "oft-live", name: "Tomatoes", price: "15000 NGN"};
  assert.deepEqual(prepareCataloguePlan([rows[0]], config, [seen]).requests, []);
  assert.throws(() => readMappings({catalogueId: CATALOGUE_ID, products: {live: {imageUrl: photo, representativePhoto: {...representativePhoto, licenseUrl: undefined}}}}), /Invalid mapping/);
});

test("public estimates never override admin prices or conflicting variants", () => {
  const unpriced = row("unknown", "Pineapples", {unit: "piece", basePrice: 0});
  const config = readMappings({catalogueId: CATALOGUE_ID, products: {unknown: {imageUrl: photo,
    marketEstimate: {amountNgn: 3000, unit: "piece", checkedOn: "2026-11-30", source: "https://example.invalid/market"}}}});
  const plan = prepareCataloguePlan([unpriced], config, []);
  const provisional = plan.requests[0].data;
  assert.equal(provisional.price, "3000 NGN");
  assert.equal(plan.review[0].priceSource, "market-estimate");
  assert.match(provisional.description, /Indicative market price only/);
  assert.deepEqual(prepareCataloguePlan([{...unpriced, unit: "box"}], config, []).requests, []);
  assert.deepEqual(prepareCataloguePlan([unpriced, {...unpriced, id: "other", basePrice: 9000}], config, []).requests, []);
  const published = {retailer_id: provisional.id, name: provisional.title, description: provisional.description, price: "3000 NGN", availability: "in stock", image_url: photo};
  const adminConfirmed = {...unpriced, basePrice: 3300};
  const updated = prepareCataloguePlan([adminConfirmed], config, [published]).requests[0];
  assert.equal(updated.method, "UPDATE");
  assert.equal(updated.data.price, "3300 NGN");
  assert.doesNotMatch(updated.data.description, /Indicative market price/);
  assert.equal(prepareCataloguePlan([adminConfirmed], config, [{...published, description: "manual copy"}]).requests[0].data.description, undefined);
});

test("an opted-in catalogue estimate can represent a disputed pack without updating admin or an older listing", () => {
  const existing = {retailer_id: "legacy", name: "Red Cabbage", price: "3000 NGN", image_url: photo};
  const records = [row("one", "Cabbage", {basePrice: 2000}), row("two", "Cabbage", {basePrice: 5000})];
  const config = readMappings({catalogueId: CATALOGUE_ID, products: {one: {imageUrl: photo, separateFromLegacyTitle: "Red Cabbage", marketEstimate: {amountNgn: 3500, unit: "basket", referencePack: "5 kg basket", allowConflictingAdmin: true, source: "https://example.invalid/market", checkedOn: "2026-11-30"}}}});
  const plan = prepareCataloguePlan(records, config, [existing]);
  assert.deepEqual(plan.requests.map(({method,data}) => [method,data.id,data.price]), [["CREATE", "oft-one", "3500 NGN"]]);
  assert.match(plan.requests[0].data.title, /5 kg basket price reference/);
  assert.match(plan.requests[0].data.description, /confirms the actual selling unit before payment/);
  assert.deepEqual(prepareCataloguePlan(records, config, [existing, {...existing, retailer_id: "unknown", name: "Imported Cabbage"}]).requests, []);
  assert.equal(prepareCataloguePlan([{...records[0], basePrice: 4000}], config, []).requests[0].data.price, "4000 NGN");
});

test("Meta preview follows only its own endpoint and the writer disallows deletion and upsert", async () => {
  const calls = [];
  const client = makeMetaClient({token: "mock-secret", fetcher: async (url, init) => {
    assert.equal(url.hostname, "graph.facebook.com");
    assert.equal(url.searchParams.has("access_token"), false);
    assert.equal(init.headers.Authorization, "Bearer mock-secret");
    calls.push({method: init.method, path: url.pathname, query: url.searchParams, body: init.body});
    if (url.pathname.endsWith("/products")) return Response.json(url.searchParams.has("after") ? {data: [{retailer_id: "b"}]} : {data: [{retailer_id: "a"}], paging: {next: "https://elsewhere.invalid/?access_token=ignore-me", cursors: {after: "p2"}}});
    if (url.pathname.endsWith("/items_batch")) return Response.json({handles: ["mock-receipt"]});
    return Response.json({id: CATALOGUE_ID, name: CATALOGUE_NAME});
  }});
  assert.deepEqual((await client.catalogue()).map((r) => r.retailer_id), ["a", "b"]);
  assert.ok(calls.every((call) => call.method === "GET"));
  await assert.rejects(client.submit([{method: "DELETE", data: {id: "a"}}]), /creates and updates/);
  await client.submit([{method: "UPDATE", data: {id: "a", availability: "out of stock"}}]);
  const last = calls.at(-1);
  assert.equal(last.method, "POST");
  assert.equal(last.body.get("allow_upsert"), "false");
  assert.equal(last.body.get("item_type"), "PRODUCT_ITEM");
});

test("apply refuses a missing or stale confirmation instead of sending changes", async () => {
  await assert.rejects(runCatalogueSync({argv: ["--apply"], loadInventory: () => {throw Error("should not be called");}}), /exact confirmation/);
  const env = process.env.META_CATALOGUE_ACCESS_TOKEN;
  process.env.META_CATALOGUE_ACCESS_TOKEN = "mock-secret";
  try {
    await assert.rejects(runCatalogueSync({argv: ["--apply", "--confirm", "0".repeat(64)], loadInventory: () => rows,
      output: () => {throw Error("must not be called");}, fetcher: async (url, init) => {
        assert.equal(init.method, "GET");
        return Response.json(url.pathname.endsWith("/products") ? {data: []} : {id: CATALOGUE_ID, name: CATALOGUE_NAME});
      }}), /changed since the preview/);
  } finally {if (env === undefined) delete process.env.META_CATALOGUE_ACCESS_TOKEN; else process.env.META_CATALOGUE_ACCESS_TOKEN = env;}
});
