import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {flatWhatsAppCatalogueMessage, liveWhatsAppCatalogue} from "../src/lib/whatsapp/productCatalogue.ts";
import {parseBasketList} from "../src/lib/whatsapp/basketInput.ts";
import {queueWhatsAppProductQuote} from "../src/lib/whatsapp/productQuote.ts";

const row = (id, name, basePrice, options = {}) => ({id, name, basePrice, category: "Vegetables", unit: "basket", grade: "Standard", status: "Active", availability: "Available", ...options});

test("the live list consolidates duplicates, keeps unpriced items and never exposes a disputed price for checkout", () => {
  const catalogue = liveWhatsAppCatalogue([
    row("4", "Cucumber", 900, {unit: "dozen", category: "Grains"}),
    row("2", "Cucumber", 1000, {unit: "dozen"}),
    row("7", "Tomatoes", 1200),
    row("1", "tomatoes", 1200),
    row("6", "Garlic", 0, {unit: "kg"}),
    row("8", "Cabbage", 400, {status: "Archived"}),
    row("9", "Onion", 900, {availability: "Unavailable"}),
  ]);
  assert.deepEqual(catalogue.map(({id, requiresQuote, productIds}) => [id, requiresQuote, productIds]), [
    ["2", true, ["2", "4"]], ["6", true, ["6"]], ["1", false, ["1", "7"]],
  ]);
  const message = flatWhatsAppCatalogueMessage(catalogue);
  assert.match(message, /Ready to order\ntomatoes · basket/);
  assert.match(message, /Ask for a quote\nCucumber · dozen, Garlic · kg/);
  assert.doesNotMatch(message, /Grains|Vegetables|Cabbage|Onion|900|1000/);
});

test("a buyer can request app-specific units and slash aliases in the same message", () => {
  const products = liveWhatsAppCatalogue([
    row("1", "Green beans", 900, {unit: "paint bucket"}),
    row("2", "Melon seeds / egusi", 0, {unit: "paint bucket"}),
    row("3", "Bell peppers", 1550, {unit: "kg", grade: "Grade A"}),
  ]);
  const result = parseBasketList("1 paint bucket egusi, 2 paint buckets green beans, and 3 kg bell peppers (Grade A)", products);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.items.map(({product, quantity}) => [product.id, quantity, product.requiresQuote]), [["2", 1, true], ["1", 2, false], ["3", 3, false]]);
});

test("sending a quote list twice writes one staff request and does not touch checkout", async () => {
  const requests = [];
  const tx = {
    $executeRaw: async (sql, note) => {
      assert.match(sql.join("?"), /pg_advisory_xact_lock/);
      assert.equal(JSON.parse(note).whatsAppQuoteMessageId, "wamid.test");
    },
    orderRequest: {
      findFirst: async ({where}) => requests.find((r) => r.source === where.source && r.phone === where.phone && r.adminNote.includes(where.adminNote.contains)),
      create: async ({data}) => {
        requests.push({...data, id: "quote-1"});
        return {id: "quote-1"};
      },
    },
  };
  const input = {messageId: "wamid.test", buyerName: "Buyer", buyerType: "Household", phone: "+2348000000000", items: "2 basket Tomatoes\n1 kg Garlic"};
  const db = {$transaction: async (fn) => fn(tx)};
  await queueWhatsAppProductQuote(db, input);
  await queueWhatsAppProductQuote(db, input);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].status, "New");
  assert.equal(requests[0].items, input.items);
  assert.equal(requests[0].source, "WhatsApp product quote");
});

test("Browse & Order uses the multi-product cart instead of the native catalogue", () => {
  const flow = readFileSync(new URL("../src/lib/whatsapp/interactiveOrdering.ts", import.meta.url), "utf8");
  assert.match(flow, /interactiveReplyId === "menu_browse"[\s\S]*?await sendBrowseAndShop\(from\)/);
  assert.doesNotMatch(flow, /sendShopMenu\(|numberedCatalogue\(/);
  assert.doesNotMatch(flow, /sendWhatsAppOrderFlow\(|sendWhatsAppStorefront\(/);
  assert.match(flow, /readStorefrontCart\(oneFarmStorefront/);
  assert.match(flow, /requiresQuote[\s\S]*?queueWhatsAppProductQuote\(prisma/);
});
