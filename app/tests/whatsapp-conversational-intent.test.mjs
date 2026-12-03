import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {buyerChatIntent, productsMentioned} from "../src/lib/whatsapp/chatIntent.ts";
import {isExplicitWhatsAppSupport} from "../src/lib/whatsapp/supportAlertRules.ts";

test("the website's order message is recognised as a shopping request", () => {
  assert.deepEqual(buyerChatIntent("Hi OneFarmTech, I'd like to place an order."), {kind: "catalogue"});
  assert.deepEqual(buyerChatIntent("What's available today?"), {kind: "catalogue"});
});

test("requests to order recognise normal phrasing without treating price questions as orders", () => {
  assert.deepEqual(buyerChatIntent("Can I get 2 baskets tomatoes and 1 crate eggs please?"), {kind: "basket", list: "2 baskets tomatoes and 1 crate eggs"});
  assert.deepEqual(buyerChatIntent("Hi, I need 2 baskets tomatoes."), {kind: "basket", list: "2 baskets tomatoes"});
  assert.deepEqual(buyerChatIntent("How much for 2 baskets tomatoes?"), {kind: "product-enquiry", topic: "price"});
  assert.deepEqual(buyerChatIntent("Do you have plantain?"), {kind: "product-enquiry", topic: "availability"});
});

test("delivery price and existing order status are separate intents", () => {
  assert.deepEqual(buyerChatIntent("How much is delivery to Lekki?"), {kind: "delivery-enquiry"});
  assert.deepEqual(buyerChatIntent("Can you deliver to Abuja?"), {kind: "delivery-enquiry"});
  assert.deepEqual(buyerChatIntent("Where’s my order?"), {kind: "order-status"});
  assert.deepEqual(buyerChatIntent("OFT-00001"), {kind: "order-status", code: "OFT-00001"});
  assert.deepEqual(buyerChatIntent("Track oft-req-AB12CDEF please"), {kind: "order-status", code: "OFT-REQ-AB12CDEF"});
});

test("product answers recognise aliases and full names without pulling unrelated products", () => {
  const products = ["Tomatoes", "Pepper", "Scotch bonnet peppers", "Melon seeds / egusi", "Yam"].map((name) => ({name}));
  const got = (body) => productsMentioned(body, products).map((p) => p.name);
  assert.deepEqual(got("do you sell tomato and egusi"), ["Tomatoes", "Melon seeds / egusi"]);
  assert.deepEqual(got("how much are Scotch bonnet peppers"), ["Scotch bonnet peppers"]);
  assert.deepEqual(got("is yam available in Yamaguchi"), ["Yam"]);
  assert.deepEqual(got("is Yamaguchi within your delivery area"), []);
});

test("human requests and acknowledgements don't lead to unrelated menu choices", () => {
  assert.ok(isExplicitWhatsAppSupport({type: "text"}, "Please can someone help me?"));
  assert.ok(isExplicitWhatsAppSupport({type: "text"}, "I want to speak to a person."));
  assert.deepEqual(buyerChatIntent("Thanks!"), {kind: "acknowledgement"});
  const hook = readFileSync(new URL("../src/app/api/whatsapp/webhook/route.ts", import.meta.url), "utf8");
  const buyer = hook.slice(hook.indexOf("let interactiveOrderingHandled"));
  assert.doesNotMatch(buyer, /triggerMenu|maybeSendCatalogueAutoReply/);
  assert.match(buyer, /Can you share the product name, your order code/);
});

test("guest tracking is scoped to the sender and the requested code can't bypass that check", () => {
  const reply = readFileSync(new URL("../src/lib/whatsapp/statusReply.ts", import.meta.url), "utf8");
  assert.match(reply, /customerId: null, source: "WhatsApp", phone: input.to/);
  assert.match(reply, /input.code \? \{code: input.code\}/);
  assert.match(reply, /input.customerId \? \{OR: \[\{customerId: input.customerId\}, guest\]\} : guest/);
});
