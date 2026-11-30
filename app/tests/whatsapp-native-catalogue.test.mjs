import assert from "node:assert/strict";
import test from "node:test";
import {nativeCataloguePilotFor, nativeCatalogueSections, readNativeCatalogueCart} from "../src/lib/whatsapp/nativeCatalogue.ts";
import {sendWhatsAppNativeCatalogue} from "../src/lib/whatsapp/provider.ts";

const testPhone = "+2348000000010";
const config = {
  catalogueId: "123456789012345",
  recipients: [testPhone],
  items: [
    {productId: "tomatoes-duplicate", retailerId: "oft-tomatoes-basket", section: "Vegetables", unit: "basket", priceNgn: 15000},
    {productId: "eggs", retailerId: "oft-eggs-crate", section: "Eggs", unit: "crate", priceNgn: 6500},
  ],
};
const pilot = nativeCataloguePilotFor(JSON.stringify(config), testPhone);
const product = (id, unit, basePrice, options = {}) => ({id, productIds: [id], unit, basePrice, availability: "Available", requiresQuote: false, ...options});
const catalogue = [product("tomatoes", "basket", 15000, {productIds: ["tomatoes", "tomatoes-duplicate"]}), product("eggs", "crate", 6500)];
const cart = {catalog_id: config.catalogueId, product_items: [
  {product_retailer_id: "oft-tomatoes-basket", quantity: "2", item_price: "15000.00", currency: "NGN"},
  {product_retailer_id: "oft-eggs-crate", quantity: 1, item_price: 6500, currency: "NGN"},
]};

test("the native catalogue is disabled unless a valid pilot explicitly includes the sender", () => {
  assert.equal(nativeCataloguePilotFor(undefined, testPhone), null);
  assert.equal(nativeCataloguePilotFor("{invalid JSON", testPhone), null);
  assert.equal(nativeCataloguePilotFor(JSON.stringify({...config, recipients: ["*"]}), testPhone), null);
  assert.equal(nativeCataloguePilotFor(JSON.stringify(config), "+2348000000011"), null);
  assert.equal(nativeCataloguePilotFor(JSON.stringify({...config, items: [config.items[0], config.items[0]]}), testPhone), null);
  assert.equal(pilot.catalogueId, config.catalogueId);
});

test("only in-stock, priced products that match the uploaded price and selling unit are shown", () => {
  assert.deepEqual(nativeCatalogueSections(pilot, catalogue), [
    {title: "Vegetables", retailerIds: ["oft-tomatoes-basket"]},
    {title: "Eggs", retailerIds: ["oft-eggs-crate"]},
  ]);
  for (const entry of [
    {...catalogue[1], basePrice: 7000},
    {...catalogue[1], unit: "piece"},
    {...catalogue[1], availability: "Seasonal"},
    {...catalogue[1], requiresQuote: true},
  ]) assert.deepEqual(nativeCatalogueSections(pilot, [catalogue[0], entry]).map((s) => s.title), ["Vegetables"]);
});

test("two different native products become one basket at OneFarmTech's live prices", () => {
  assert.deepEqual(readNativeCatalogueCart(pilot, cart, catalogue)?.map((line) => [line.product.id, line.quantity, line.product.basePrice]), [
    ["tomatoes", 2, 15000], ["eggs", 1, 6500],
  ]);
});

test("a malformed or stale item rejects the whole cart without pricing a subset", () => {
  assert.equal(readNativeCatalogueCart(pilot, {...cart, catalog_id: "123456789000000"}, catalogue), null);
  assert.equal(readNativeCatalogueCart(pilot, cart, [catalogue[0], {...catalogue[1], basePrice: 6600}]), null);
  assert.equal(readNativeCatalogueCart(pilot, cart, [catalogue[0]]), null);
  for (const patch of [
    {quantity: 0}, {quantity: 1.5}, {quantity: "100"}, {currency: "USD"},
    {item_price: "14999"}, {product_retailer_id: "oft-eggs-crate"}, {product_retailer_id: "unknown"},
  ]) assert.equal(readNativeCatalogueCart(pilot, {...cart, product_items: [{...cart.product_items[0], ...patch}, cart.product_items[1]]}, catalogue), null);
});

test("the WhatsApp message uses Meta's native product-list format", async () => {
  const variables = ["WHATSAPP_CLOUD_ACCESS_TOKEN", "WHATSAPP_CLOUD_PHONE_NUMBER_ID", "WHATSAPP_CLOUD_API_VERSION"];
  const saved = variables.map((key) => process.env[key]);
  const fetcher = globalThis.fetch;
  try {
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = "fixture";
    process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = "123456789";
    process.env.WHATSAPP_CLOUD_API_VERSION = "v23.0";
    globalThis.fetch = async (url, init) => {
      assert.match(url, /graph\.facebook\.com\/v23\.0\/123456789\/messages/);
      const payload = JSON.parse(init.body);
      assert.equal(payload.type, "interactive");
      assert.equal(payload.interactive.type, "product_list");
      assert.deepEqual(payload.interactive.action, {
        catalog_id: config.catalogueId,
        sections: [{title: "Vegetables", product_items: [{product_retailer_id: "oft-tomatoes-basket"}]}, {title: "Eggs", product_items: [{product_retailer_id: "oft-eggs-crate"}]}],
      });
      return Response.json({messages: [{id: "wamid.fixture"}]});
    };
    assert.equal((await sendWhatsAppNativeCatalogue({to: testPhone, catalogueId: config.catalogueId, sections: nativeCatalogueSections(pilot, catalogue)})).messageId, "wamid.fixture");
  } finally {
    globalThis.fetch = fetcher;
    variables.forEach((key, index) => saved[index] === undefined ? delete process.env[key] : process.env[key] = saved[index]);
  }
});
