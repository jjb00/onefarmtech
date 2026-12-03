import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {catalogueListPage} from "../src/lib/whatsapp/catalogueNavigation.ts";
import {isExplicitWhatsAppSupport, supportAlertKey, supportConversationPath} from "../src/lib/whatsapp/supportAlertRules.ts";
import {emailTemplates} from "../src/lib/email/templates.ts";

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("pickup pages keep every location and fit back and menu actions in WhatsApp's ten-row limit", () => {
  const entries = Array.from({length: 27}, (_, i) => i);
  for (const footer of [2, 3]) {
    const seen = [];
    const pages = catalogueListPage(entries, 0, footer).pageCount;
    for (let i = 0; i < pages; i++) {
      const {entries: visible} = catalogueListPage(entries, i, footer);
      assert.ok(visible.length + footer + Number(i > 0) + Number(i < pages - 1) <= 10);
      seen.push(...visible);
    }
    assert.deepEqual(seen, entries);
    assert.equal(catalogueListPage(entries, 100, footer).page, pages - 1);
  }
});

test("support taps and typed Help request a human, but Track my order does not", () => {
  const reply = (id, kind = "button_reply") => ({type: "interactive", interactive: {[kind]: {id}}});
  assert.equal(isExplicitWhatsAppSupport(reply("menu_support"), "Talk to support"), true);
  assert.equal(isExplicitWhatsAppSupport(reply("support_other", "list_reply"), "Something else"), true);
  assert.equal(isExplicitWhatsAppSupport({type: "text"}, " Help! "), true);
  assert.equal(isExplicitWhatsAppSupport(reply("menu_track"), "Track my order"), false);
  assert.equal(isExplicitWhatsAppSupport({type: "text"}, "Please track my order"), false);
});

test("support email deduplicates repeated taps without putting the buyer's phone in its key", () => {
  const a = supportAlertKey("+234 800 123 4567", 1000);
  assert.equal(a, supportAlertKey("2348001234567", 120_000));
  assert.notEqual(a, supportAlertKey("2348001234567", 900_000));
  assert.notEqual(a, supportAlertKey("2348001234568", 1000));
  assert.doesNotMatch(a, /2348001234567/);
});

test("support email opens the correct staff conversation without copying the chat content out", () => {
  for (const type of ["BuyerMessage", "ContactEnquiry"]) {
    const url = `https://onefarmtech.com${supportConversationPath(type, "record-test")}`;
    const alert = emailTemplates.whatsappSupport(url);
    assert.match(alert.subject, /WhatsApp customer needs support/);
    assert.ok(alert.text.includes(url));
    assert.ok(alert.html.includes(`href="${url}"`));
  }
  assert.equal(supportConversationPath("BuyerMessage", "id/part"), "/admin/buyer-messages/BuyerMessage/id%2Fpart");
});

test("the webhook routes support before order-status replies and guided ordering", () => {
  const hook = source("app/api/whatsapp/webhook/route.ts");
  const handler = hook.slice(hook.indexOf("export async function POST"));
  assert.match(handler, /if \(inboundLog.duplicate && !isDirectOrder\) continue/);
  assert.ok(handler.indexOf("if (inboundLog.duplicate && !isDirectOrder) continue") < handler.indexOf("await handleWhatsAppSupport"));
  assert.ok(handler.indexOf("await handleWhatsAppSupport") < handler.indexOf("await handleInteractiveOrderingMessage"));
  assert.match(source("lib/whatsapp/supportHandoff.ts"), /group: "support"/);
  assert.match(source("lib/whatsapp/supportHandoff.ts"), /step: "awaiting_support_details"[\s\S]*?cart: session\?\.cart/);
});

test("customer menu and recovery paths have buttons and do not ask buyers to type menu", () => {
  const orderFlow = source("lib/whatsapp/interactiveOrdering.ts");
  assert.doesNotMatch(orderFlow, /reply [^\n]{0,4}menu/i);
  assert.match(orderFlow, /interactiveReplyId === mainMenuButton.id[\s\S]{0,240}sendMainMenu\(from, undefined, Boolean\(session\?\.cart.length\)\)/);
  assert.match(orderFlow, /interactiveReplyId === "menu_track"/);
  assert.match(source("lib/whatsapp/statusReply.ts"), /\[supportButton, mainMenuButton\]/);
});
