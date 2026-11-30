# Native WhatsApp catalogue pilot

This is a small trial of product tiles and WhatsApp's built-in cart. The default ordering flow stays unchanged until a pilot configuration is set. Only the numbers in that configuration get the new product message from the bot. This does not control whether Meta itself displays a linked catalogue on the business profile.

## Prepare Meta

1. Open [Commerce Manager](https://business.facebook.com/commerce) in the OneFarm Technologies portfolio and check for an existing OneFarmTech catalogue. Do not create a separate shop or replace a linked catalogue without reviewing it first.
2. Use a few available items with verified, single prices and real photos with permission to use them. Good initial variants are Tomatoes (basket), Eggs (crate), and Plantain (bunch). Put the unit in the item title so the buyer understands what quantity one means. Keep unknown prices and conflicting products out of the pilot; they can still be requested in chat.
3. Add or verify the item Content IDs, current NGN prices, and the catalogue ID. Suggested Content IDs for a new catalogue are `oft-tomatoes-basket`, `oft-eggs-crate`, and `oft-plantain-bunch`. Keep any existing valid Content IDs; match them exactly in the app settings.
4. Before linking a catalogue to the live WhatsApp Business Account, review its visibility and cart settings. Meta can display items independently of the bot's pilot list. Check that this is the business and number intended for the pilot.

## App settings and trial

Set `WHATSAPP_NATIVE_CATALOGUE_PILOT` on the Worker only after verifying the link and the items. The JSON has `catalogueId` (string), `recipients` (array of test WhatsApp numbers in international format), and `items` (array of objects with `productId`, `retailerId`, `section`, `unit`, and integer `priceNgn`). Look up each `productId` in the live Product table and use the exact selling variant. Treat the test number and settings as private; do not commit the filled configuration or copy access tokens into chat.

From a test number, send **Hi**, tap **Browse & Order**, add two products, and send the native cart. Verify the photos, units, and that a single basket review appears. An edited catalogue quantity replaces the matching quantity in the basket; unrelated items are retained. Sending a cart does not make an order or take payment. Stop at review during the pilot; Paystack's hosted checkout is a separate step. Send **full list** if you need the existing text catalogue.

The featured items are checked against the live OneFarmTech catalogue when displayed and again when a cart arrives. Items with changed prices, units, or availability are not accepted from an old card. Update Meta and the pilot configuration together before advertising a changed item. If Meta rejects the message or the pilot setting is removed, the current text catalogue is used instead.

## Sync the admin catalogue in bulk

The bulk sync is separate from the bot and does not use or replace its WhatsApp token. It reads every admin product, including paused and archived rows. Unavailable, paused, and archived items are sent as `out of stock` when they can be synced. Identical variants are consolidated; conflicting duplicates, missing real prices, and new products without approved photos are reported for review. No products are deleted, no existing photo is replaced, and an existing sale price must be reviewed separately. The existing tomato Content ID is preserved in the starter mapping. Confirm any other pre-existing cards in the mapping instead of matching varieties or pack sizes by name alone.

1. In [Meta Business Settings → System users](https://business.facebook.com/settings/system-users?business_id=1198748732210788), use a catalogue-only system user where available. Grant **Manage catalogue** for **OneFarm Products** and the app access needed to generate a separate token with `catalog_management`. Do not revoke or regenerate the production WhatsApp token. If Meta does not offer this scope, resolve it in the app’s permissions before trying to sync.
2. Save the separate token in a macOS Keychain password item named `OneFarmTech Meta Catalogue` (or pass it to the script privately using `--token-stdin` from a hidden prompt). Never paste it into chat, the repository, or command history.
3. From `app/`, run `node scripts/sync-meta-catalogue.mjs` for the admin-only preview, or `node scripts/sync-meta-catalogue.mjs --compare --keychain` to compare it with the existing Meta catalogue. Review the pending prices and photo matches. Approved photo URLs go in `scripts/meta-catalogue-mapping.json` under the product ID as `imageUrl`; an existing, verified Meta card goes there as `retailerId`. Do not use expiring private links or placeholders.
4. When the compared plan is approved, run `node scripts/sync-meta-catalogue.mjs --apply --keychain --confirm=<confirmation from the preview>`. If anything in the compared plan changed, the script requests a fresh preview. A submission receipt does not mean Meta has accepted every item; check it with `node scripts/sync-meta-catalogue.mjs --status=<handle> --keychain` and compare again.

This populates Commerce Manager. Linking the catalogue to WhatsApp and enabling the in-chat pilot is separate. See [Meta catalogue permissions](https://developers.facebook.com/docs/business-management-apis/business-asset-management/guides/catalog) and [the batch upload reference](https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/product-catalog/items_batch).

References: [Meta product and catalogue messages](https://developers.facebook.com/docs/whatsapp/guides/commerce-guides/share-products-with-customers/) · [Meta Commerce Manager](https://en-gb.facebook.com/business/learn/lessons/how-to-set-up-a-shop-in-commerce-manager)
