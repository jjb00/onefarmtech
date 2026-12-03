import assert from "node:assert/strict";
import test from "node:test";
import {buyerChatIntent} from "../src/lib/whatsapp/chatIntent.ts";
import {issueShopAccess, readShopAccess} from "../src/lib/shopAccess.ts";

const kind = text => buyerChatIntent(text);

test("buyers get answers to payment, pickup, delivery and how-to questions", () => {
  for (const text of ["How do I pay?", "pay", "Can I pay on delivery?", "what payment methods do you accept", "where do I pay"]) {
    assert.deepEqual(kind(text), {kind: "faq", topic: "payment"}, text);
  }
  for (const text of ["Can I pick up my order?", "where is your office", "what's your office address", "collection"]) {
    assert.deepEqual(kind(text), {kind: "faq", topic: "pickup"}, text);
  }
  for (const text of ["how does this work", "help", "what can you do", "how to order"]) {
    assert.equal(kind(text).kind === "faq" || kind(text).kind === "catalogue", true, text);
  }
  for (const text of ["do you deliver to Lekki?", "how much is delivery", "how long does delivery take", "delivery fees"]) {
    assert.equal(kind(text).kind, "delivery-enquiry", text);
  }
});

test("ordering intents and existing answers are unchanged", () => {
  assert.equal(kind("2 baskets tomatoes, 1 crate eggs").kind, "basket");
  assert.equal(kind("how much are tomatoes").kind, "product-enquiry");
  assert.equal(kind("where is my order").kind, "order-status");
  assert.equal(kind("do you have yam").kind, "product-enquiry");
  assert.equal(kind("thanks").kind, "acknowledgement");
});

test("shop links work for WhatsApp ids with or without the leading plus", () => {
  const secret = "fixture-secret-fixture-secret";
  const withPlus = issueShopAccess("+2348012345678", secret);
  const digitsOnly = issueShopAccess("2348012345678", secret);
  assert.ok(withPlus && digitsOnly);
  assert.equal(readShopAccess(digitsOnly, secret).phone, "+2348012345678");
  assert.equal(issueShopAccess("not-a-number", secret), null);
});
