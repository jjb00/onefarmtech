# WhatsApp catalogue and in-chat ordering

**Browse & Order**, **Add items**, and a typed catalogue request send WhatsApp native multi-product messages. The bot matches live admin variants to Meta retailer IDs and groups them in up to 30 photo cards per message. It checks published, in-stock Meta products with images; if a catalogue read fails it uses the last known inventory. The optional **browse list** route opens accessible, tappable categories. Only explicitly requesting **full list** opens the numbered text version. Neither the standalone storefront nor the old WhatsApp Flow is launched by default.

## Prepare Meta

1. Open [Commerce Manager](https://business.facebook.com/commerce) in the OneFarm Technologies portfolio and check for an existing OneFarmTech catalogue. Do not create a separate shop or replace a linked catalogue without reviewing it first.
2. Use a few available items with verified, single prices and real photos with permission to use them. Good initial variants are Tomatoes (basket), Eggs (crate), and Plantain (bunch). Put the unit in the item title so the buyer understands what quantity one means. Keep unknown prices and conflicting products out of the pilot; they can still be requested in chat.
3. Add or verify the item Content IDs, current NGN prices, and the catalogue ID. Suggested Content IDs for a new catalogue are `oft-tomatoes-basket`, `oft-eggs-crate`, and `oft-plantain-bunch`. Keep any existing valid Content IDs; match them exactly in the app settings.
4. Before linking a catalogue to the live WhatsApp Business Account, review its visibility and cart settings. Meta can display items independently of the bot's pilot list. Check that this is the business and number intended for the pilot.

## App settings and verification

The numbered browse path does not depend on `WHATSAPP_NATIVE_CATALOGUE_PILOT` or Meta form settings. Treat old test numbers and settings as private; do not commit the filled configuration or copy access tokens into chat.

To verify on a phone, tap **Browse & Order**, open the products, add two different products and send the native cart. Both quantities should appear in one basket review. Pickup checkout creates one admin order with a pending payment; delivery creates a request for a delivery quote. Review alone never creates an order or charges a buyer. Meta acceptance and delivery receipts do not establish that a phone rendered the products.

The signed order webhook saves a readable cart to the buyer’s basket before replying. It uses verified Content IDs or Meta item IDs and checks stock, selling units and prices against live admin data. Changed prices, unclear packs and unmatched items stay visible as **To confirm**. The buyer can send the whole basket to staff using **Request a quote**, with no checkout of a partial basket. Add new Content IDs or verified pack changes to the storefront map when publishing them; this map is not automated catalogue publishing.

The chat list reads admin directly when opened. Replies are checked against the list's saved product IDs. Item numbers aren't recycled within the session, and changed packs or grades are rejected until the list is reopened. Checkout uses the current price and stock. Items that need confirmation stay in the basket for a single quote.

The previous [published Flow definition](whatsapp-order-flow.json) is retained for diagnosis, not sent by the bot. Meta reported Flow 2413725236030577 published and sendable, but that did not verify it opened in a buyer's WhatsApp app. Do not re-enable the form without an actual device test.

## Sync the admin catalogue in bulk

The bulk sync is separate from the bot and does not use or replace its WhatsApp token. It reads every admin product, including paused and archived rows. Unavailable, paused, and archived items are sent as `out of stock` when they can be synced. Identical variants are consolidated; conflicting duplicates, missing real prices, and new products without approved photos are reported for review. No products are deleted, no existing photo is replaced, and an existing sale price must be reviewed separately. The existing tomato Content ID is preserved in the starter mapping. Confirm any other pre-existing cards in the mapping instead of matching varieties or pack sizes by name alone.

1. In [Meta Business Settings → System users](https://business.facebook.com/settings/system-users?business_id=1198748732210788), use a catalogue-only system user where available. Grant **Manage catalogue** for **OneFarm Products** and the app access needed to generate a separate token with `catalog_management`. Do not revoke or regenerate the production WhatsApp token. If Meta does not offer this scope, resolve it in the app’s permissions before trying to sync.
2. Save the separate token in a macOS Keychain password item named `OneFarmTech Meta Catalogue` (or pass it to the script privately using `--token-stdin` from a hidden prompt). Never paste it into chat, the repository, or command history.
3. From `app/`, run `node scripts/sync-meta-catalogue.mjs` for the admin-only preview, or `node scripts/sync-meta-catalogue.mjs --compare --keychain` to compare it with the existing Meta catalogue. Review the pending prices and photo matches. Approved photo URLs go in `scripts/meta-catalogue-mapping.json` under the product ID as `imageUrl`; an existing, verified Meta card goes there as `retailerId`. Do not use expiring private links or placeholders.
4. When the compared plan is approved, run `node scripts/sync-meta-catalogue.mjs --apply --keychain --confirm=<confirmation from the preview>`. If anything in the compared plan changed, the script requests a fresh preview. A submission receipt does not mean Meta has accepted every item; check it with `node scripts/sync-meta-catalogue.mjs --status=<handle> --keychain` and compare again.

This populates Commerce Manager. Linking the catalogue to WhatsApp and enabling the in-chat pilot is separate. See [Meta catalogue permissions](https://developers.facebook.com/docs/business-management-apis/business-asset-management/guides/catalog) and [the batch upload reference](https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/product-catalog/items_batch).

Optional market estimates are labelled indicative and are not checkout prices: the bot still requires a confirmed admin price for the pilot. Where an admin pack size is not defined, the market reference pack is shown in the item title and description. Disputed admin prices remain unchanged; an explicit per-item estimate can bridge them in Meta until admin resolves the conflict. On a later reviewed sync the confirmed admin price takes priority, and the importer removes its own indicative note without overwriting a manually edited description. Sync is not automatic; it uses the same preview and approval steps above.

References: [Meta product and catalogue messages](https://developers.facebook.com/docs/whatsapp/guides/commerce-guides/share-products-with-customers/) · [Meta Commerce Manager](https://en-gb.facebook.com/business/learn/lessons/how-to-set-up-a-shop-in-commerce-manager)
