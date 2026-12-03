import assert from "node:assert/strict";
import test from "node:test";
import {deliveryOptionButtons, deliveryOptionById, deliveryOptionPrefix, deliveryOptions, deliveryOptionsMessage, deliveryRangeText} from "../src/lib/deliveryOptions.ts";

test("delivery partner options fit WhatsApp button limits and have sane price ranges", () => {
  assert.ok(deliveryOptionButtons.length >= 1 && deliveryOptionButtons.length <= 3, "WhatsApp allows at most 3 reply buttons");
  for (const button of deliveryOptionButtons) assert.ok(button.title.length <= 20, `${button.title} exceeds 20 characters`);
  assert.equal(new Set(deliveryOptionButtons.map(button => button.id)).size, deliveryOptionButtons.length);
  for (const option of deliveryOptions) {
    assert.ok(option.min > 0 && option.max >= option.min);
    assert.equal(deliveryOptionById(option.id), option);
    assert.ok(deliveryOptionButtons.some(button => button.id === `${deliveryOptionPrefix}${option.id}`));
  }
  assert.equal(deliveryOptionById("nope"), undefined);
});

test("delivery message lists every option as a range and offers free office pickup", () => {
  const message = deliveryOptionsMessage();
  for (const option of deliveryOptions) assert.ok(message.includes(option.name));
  assert.match(message, /₦1,500/);
  assert.match(message, /free/);
  assert.match(deliveryRangeText(), /^₦1,500–₦6,000$/);
  assert.ok(message.length <= 1024, "must fit a single interactive body");
});
