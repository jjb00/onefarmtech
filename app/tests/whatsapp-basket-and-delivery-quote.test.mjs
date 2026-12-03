import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {parseBasketList, parseBasketQuantity} from "../src/lib/whatsapp/basketInput.ts";
import {deliveryAddressFromMessage, queueWhatsAppDeliveryQuote} from "../src/lib/whatsapp/deliveryQuote.ts";

const product = (id, name, unit, grade = "Standard") => ({id, name, unit, grade});
const catalogue = [
  product("onion-bag", "Onions", "Bag"),
  product("onion-kg", "Onions", "kg"),
  product("tomato-kg", "Tomato", "kg"),
  product("pepper-bag", "Pepper and spice mix", "Bag"),
];
const lines = (result) => result.items.map(({product, quantity}) => [product.id, quantity]);

test("a buyer can send several products and catalogue units in one message", () => {
  const result = parseBasketList("2 bags of onions and 3 kg of tomatoes.", catalogue);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(lines(result), [["onion-bag", 2], ["tomato-kg", 3]]);

  const alternatives = parseBasketList("ADD 2 bags of pepper and spice mix, 1 bag onions, and 3kg tomato", catalogue);
  assert.deepEqual(alternatives.issues, []);
  assert.deepEqual(lines(alternatives), [["pepper-bag", 2], ["onion-bag", 1], ["tomato-kg", 3]]);
});

test("an ambiguous, unavailable or wrong-unit line leaves the whole basket unchanged", () => {
  for (const [text, issue] of [
    ["2 onions\n3 kg tomato", /more than one/],
    ["2 crates of onions and 3 kg tomatoes", /sold by/],
    ["2 bags onions and 3 kg unlisted produce", /couldn’t find/],
    ["2 bags onions and 1.5kg tomatoes", /whole-number/],
  ]) {
    const result = parseBasketList(text, catalogue);
    assert.deepEqual(result.items, []);
    assert.match(result.issues[0], issue);
  }
});

test("a grade or unit can resolve catalogue variants without guessing", () => {
  const tomatoes = [product("regular", "Tomatoes", "kg"), product("premium", "Tomato", "kg", "Premium")];
  assert.deepEqual(lines(parseBasketList("2 kilos premium tomatoes", tomatoes)), [["premium", 2]]);
  assert.deepEqual(parseBasketList("2 kg tomato", tomatoes).items, []);
});

test("single-item quantities reject decimals, ranges, words and oversized orders", () => {
  assert.equal(parseBasketQuantity(" 2 "), 2);
  for (const input of ["2.5", "2 or 3", "2kg", "1 000", "+4", "1001", "0"]) {
    assert.equal(parseBasketQuantity(input), null);
  }
});

test("delivery requires a plausible bounded address and normalises whitespace", () => {
  assert.equal(deliveryAddressFromMessage("  12 Market Road,\n Utako, Abuja  "), "12 Market Road, Utako, Abuja");
  for (const address of ["", "yes", "123456789012345", "Abuja ".repeat(51)]) {
    assert.equal(deliveryAddressFromMessage(address), null);
  }
});

test("a delivery quote claims the basket once and queues a staff request without creating a payment", async () => {
  let claims = 0;
  const requests = [];
  const now = new Date("2026-11-29T20:00:00Z");
  const db = {$transaction: async (callback) => callback({
    whatsAppOrderSession: {deleteMany: async ({where}) => {
      assert.deepEqual(where, {id: "session-1", step: "awaiting_delivery_address", updatedAt: now});
      return {count: claims++ === 0 ? 1 : 0};
    }},
    orderRequest: {create: async ({data}) => {
      requests.push(data);
      return {id: "request-1"};
    }},
  })};
  const input = {sessionId: "session-1", sessionUpdatedAt: now, buyerName: "Buyer", buyerType: "Household", phone: "+2348000000000", address: "12 Market Road, Abuja", items: "2 bag Onions\n3 kg Tomato"};
  assert.deepEqual(await queueWhatsAppDeliveryQuote(db, input), {id: "request-1"});
  assert.equal(await queueWhatsAppDeliveryQuote(db, input), null);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].status, "New");
  assert.equal(requests[0].source, "WhatsApp delivery quote");
  assert.equal(requests[0].location, input.address);
  assert.equal(requests[0].items, input.items);
  assert.match(requests[0].message, /Confirm stock and the delivery fee/);
});

test("the interactive delivery branch asks for the address and the checkout function allows pickup only", () => {
  const ordering = fs.readFileSync(new URL("../src/lib/whatsapp/interactiveOrdering.ts", import.meta.url), "utf8");
  const courierBranch = ordering.split('if (interactiveReplyId === "delivery_courier") {')[1].split('} else if')[0];
  assert.match(courierBranch, /awaiting_delivery_address/);
  assert.doesNotMatch(courierBranch, /checkoutPickup|initialisePayment/);
  assert.match(ordering, /if \(!isPickupMethod\(delivery.method\) && !input.courierAddress\) throw/);
  // Items are paid at checkout; the delivery partner is chosen after payment.
  assert.match(ordering, /delivery: \{method: "Delivery partner"\}, courierAddress: address/);
});
