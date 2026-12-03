import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {registerHooks} from "node:module";
import {fileURLToPath} from "node:url";
import test from "node:test";

const root = new URL("../src/", import.meta.url);
const mocks = new Map([
  ["@/lib/prisma", "export const prisma = globalThis.__waJourney.prisma;"],
  ["@sentry/nextjs", "export const captureException = (e) => globalThis.__waJourney.errors.push(e); export const captureMessage = captureException;"],
  ["@/lib/auditLog", "export const createAuditLog = async (x) => globalThis.__waJourney.audits.push(x);"],
  ["@/lib/operationalEvents", "export const recordOperationalEvent = async (x) => globalThis.__waJourney.events.push(x);"],
  ["@/lib/whatsapp/statusReply", "export const replyWithOrderStatus = async () => ({sent:false});"],
  ["@/lib/payments/provider", "export const createPaymentCheckout = () => { throw Error('Unexpected live payment'); };"],
  ["@/lib/payments/paymentInitialization.js", "export class PaymentInitializationError extends Error {} export const initialisePayment = async ({paymentRequestId}) => {globalThis.__waJourney.payments.push(paymentRequestId);return {checkout:{paymentUrl:'https://example.invalid/pay'}};};"],
]);
registerHooks({resolve(specifier, context, next) {
  if (mocks.has(specifier)) return next(`data:text/javascript,${encodeURIComponent(mocks.get(specifier))}`, context);
  if (specifier.startsWith("@/") || (specifier.startsWith("./") && context.parentURL?.startsWith(root.href))) {
    const u = specifier.startsWith("@/") ? new URL(specifier.slice(2), root) : new URL(specifier, context.parentURL);
    if (existsSync(fileURLToPath(u) + ".ts")) return next(u.href + ".ts", context);
    if (existsSync(fileURLToPath(u))) return next(u.href, context);
  }
  return next(specifier, context);
}});

const products = [
  {id:"tomato", name:"Tomatoes", unit:"basket", category:"Vegetables", basePrice:15000},
  {id:"eggs", name:"Eggs", unit:"crate", category:"Poultry", basePrice:6500},
  {id:"plantain", name:"Plantain", unit:"bunch", category:"Fruits", basePrice:18000},
  {id:"cucumber", name:"Cucumber", unit:"dozen", category:"Grains", basePrice:5000},
  {id:"garlic", name:"Garlic", unit:"kg", category:"Spices / herbs", basePrice:0},
  {id:"hidden", name:"Hidden", unit:"kg", category:"Vegetables", basePrice:3, availability:"Unavailable"},
].map(row => ({grade:"Standard", stockType:"Fresh sourced", availability:"Available", status:"Active", ...row}));
const phone = "+2348000000012";
process.env.WHATSAPP_APP_SECRET = "fixture-shop-secret";
const state = {now:0, session:null, outbound:[], orders:[], requests:[], audits:[], errors:[], payments:[], events:[]};
const prisma = {
  product:{findMany:async () => products},
  pickupLocation:{findMany:async () => [{id:"wuse", name:"Wuse collection", area:"Abuja", fee:1000, status:"Active"}],
    findUnique:async ({where}) => where.id === "wuse" ? {name:"Wuse collection", area:"Abuja", fee:1000, status:"Active"} : null},
  whatsAppOrderSession:{
    findUnique:async () => state.session,
    create:async ({data}) => {
      if (state.session) throw Object.assign(new Error("Duplicate session"), {code:"P2002"});
      return state.session = {id:"shop-basket", ...data};
    },
    updateMany:async ({where, data}) => {
      if (!state.session || state.session.id !== where.id || +state.session.updatedAt !== +where.updatedAt) return {count:0};
      state.session = {...state.session, ...data};
      return {count:1};
    },
    upsert:async ({create,update}) => (state.session = {...(state.session || {id:"basket"}), ...(state.session ? update : create), updatedAt:new Date(++state.now)}),
    deleteMany:async ({where}) => {
      if (!state.session || state.session.id !== where.id || (where.step && state.session.step !== where.step) || +state.session.updatedAt !== +where.updatedAt) return {count:0};
      state.session = null;
      return {count:1};
    },
    delete:async () => {state.session = null;},
  },
  order:{create:async ({data}) => {
    const id = `order-${state.orders.length + 1}`;
    state.orders.push({id,...data});
    return {id, code:data.code, paymentRequests:[{id:`payment-${id}`}]};
  }},
  orderRequest:{findFirst:async ({where}) => state.requests.find(row => row.source === where.source && row.phone === where.phone && row.adminNote?.includes(where.adminNote?.contains)) || null, create:async ({data}) => {const id = `request-${state.requests.length + 1}`;state.requests.push({id,...data});return {id};}},
  $transaction:async (fn) => fn(prisma),
  $executeRaw:async () => {},
};
globalThis.__waJourney = {prisma, ...state};
for (const k of ["audits", "errors", "payments"]) globalThis.__waJourney[k] = state[k];
const {handleInteractiveOrderingMessage: handle} = await import("../src/lib/whatsapp/interactiveOrdering.ts");
const {catalogueProductMenu, shoppingCardPages} = await import("../src/lib/whatsapp/catalogueJourney.ts");
const {oneFarmStorefront} = await import("../src/lib/whatsapp/oneFarmStorefront.ts");
const {readShopAccess} = await import("../src/lib/shopAccess.ts");
const last = () => state.outbound.at(-1).interactive;
const list = () => last().action.sections.flatMap(({rows}) => rows);
const tap = async (id) => handle({from:phone, customerId:null, body:"", profileName:"Test Buyer", messageId:`test-${++state.now}`, message:{type:"interactive", interactive:{list_reply:{id}}}});
const say = async (body) => handle({from:phone, customerId:null, body, profileName:"Test Buyer", messageId:`test-${++state.now}`, message:{type:"text"}});

test("a typed basket still supports existing pickup checkout and payment", async () => {
  const f = globalThis.fetch;
  const envKeys = ["WHATSAPP_CLOUD_ACCESS_TOKEN","WHATSAPP_CLOUD_PHONE_NUMBER_ID","WHATSAPP_NATIVE_CATALOGUE_PILOT"];
  const old = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
  try {
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = "fixture";
    process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = "123456789";
    process.env.WHATSAPP_NATIVE_CATALOGUE_PILOT = JSON.stringify({catalogueId:"123456789012345",recipients:[phone],items:[{productId:"tomato",retailerId:"tomato-photo",section:"Vegetables",unit:"basket",priceNgn:15000}]});
    globalThis.fetch = async (_url, options) => {
      state.outbound.push(JSON.parse(options.body));
      return Response.json({messages:[{id:`wamid.${state.outbound.length}`}]});
    };
    await say("2 baskets tomatoes, 1 crate eggs");
    assert.match(last().body.text,/2 basket Tomatoes/);
    assert.match(last().body.text,/1 crate Eggs/);
    assert.match(last().body.text,/36,500/);
    assert.equal(state.orders.length,0);
    await tap("cart_checkout");
    assert.ok(last().action.buttons.some(({reply}) => reply.id === "delivery_pickup"));
    await tap("delivery_pickup");
    assert.ok(list().some(x=>x.id==="pickup_wuse"));
    await tap("pickup_wuse");
    await tap("pickup_wuse");
    const [order] = state.orders;
    assert.equal(state.orders.length,1);
    assert.equal(order.source,"WhatsApp");
    assert.equal(order.buyerName,"Test Buyer");
    assert.equal(order.totalAmount,37500);
    assert.equal(order.paymentRequests.create.amount,37500);
    assert.deepEqual(order.items.create.map(x=>[x.productId,x.quantity,x.unitPrice]), [["tomato",2,15000],["eggs",1,6500]]);
    assert.deepEqual(state.payments,["payment-order-1"]);
    assert.equal(state.session,null);

    await say("1 kg garlic");
    assert.equal(state.requests.length,0);
    assert.match(last().body.text,/Garlic — To confirm/);
    await tap("cart_quote");
    assert.equal(state.requests[0].source,"WhatsApp product quote");
    assert.match(state.requests[0].items,/1 kg Garlic/);
    assert.equal(state.payments.length,1);

    await say("2 baskets tomatoes, 1 crate eggs");
    await tap("cart_checkout");
    await tap("delivery_courier");
    await say("12 Market Road, Wuse, Abuja");
    // Delivery: items are paid at checkout, the delivery partner is chosen after payment.
    assert.equal(state.requests.length,1);
    assert.equal(state.orders.length,2);
    const courier = state.orders[1];
    assert.equal(courier.deliveryMethod,"Delivery partner");
    assert.equal(courier.totalAmount,36500);
    assert.equal(courier.deliveryFee,0);
    assert.equal(courier.delivery.create.deliveryAddress,"12 Market Road, Wuse, Abuja");
    assert.equal(state.payments.length,2);
    assert.match(last().body.text,/delivery fee not included/);
    assert.match(last().body.text,/choose a delivery partner/);
    assert.deepEqual(state.errors,[]);
  } finally {
    globalThis.fetch = f;
    for (const k of envKeys) old[k]===undefined ? delete process.env[k] : process.env[k]=old[k];
  }
});

test("large categories have selectable pages with no empty or oversized lists", () => {
  const nativeRows = Array.from({length:42}, (_,i)=>({...products[0], id:"p"+i,productIds:["p"+i],requiresQuote:false}));
  const mapping = Object.fromEntries(nativeRows.map(row=>["meta-"+row.id,{title:row.name,productId:row.id,unit:row.unit}]));
  const pages = shoppingCardPages(nativeRows,mapping);
  assert.deepEqual(pages.map(page=>page.flatMap(s=>s.retailerIds).length),[30,12]);
  assert.equal(new Set(pages.flatMap(page=>page.flatMap(s=>s.retailerIds))).size,42);
  const entries = Array.from({length:20},(_,i)=>({...products[0],id:`veg-${i}`,name:`Product ${i}`,requiresQuote:false}));
  const first = catalogueProductMenu(entries,"vegetables",0);
  const second = catalogueProductMenu(entries,"vegetables",1);
  assert.ok(first.sections[0].rows.some(x=>x.id==="catalog_category_vegetables_1"));
  assert.ok(second.sections[0].rows.some(x=>x.id==="catalog_category_vegetables_0"));
  for (const m of [first,second]) assert.ok(m.sections.flatMap(s=>s.rows).length<=10);
  assert.equal(catalogueProductMenu(entries,"meat",0),null);
});

test("the WhatsApp storefront saves the eight-item cart once with its admin matches and no second checkout", async () => {
  const keys = ["WHATSAPP_CLOUD_ACCESS_TOKEN", "WHATSAPP_CLOUD_PHONE_NUMBER_ID"];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const prevFetch = globalThis.fetch;
  const entries = Object.entries(oneFarmStorefront.items);
  const names = [/^Beetroots$/, /^Broccoli$/, /^UTC Tomatoes$/, /^red cabbage$/, /^Mangoes/, /^Cucumber/, /^Scent leaves/, /^Rice —/];
  const prices = [3000, 4500, 15000, 2500, 12000, 8000, 500, 78000];
  const rows = names.map((name, index) => ({
    product_retailer_id: entries.find(([, entry]) => name.test(entry.title))[0],
    quantity: index === 2 ? "2.0" : "1", item_price: String(prices[index]), currency: "NGN",
  }));
  const tomato = oneFarmStorefront.items[rows[2].product_retailer_id];
  const rice = oneFarmStorefront.items[rows[7].product_retailer_id];
  const n = products.length;
  products.push({...products[0], id: tomato.productId}, {...products[0], id: rice.productId, name: "Rice", unit: "bag", basePrice: 78000});
  const {length: quoteCount} = state.requests;
  const orderCount = state.orders.length, payCount = state.payments.length;
  state.session = null;
  try {
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = "fixture";
    process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = "123456789";
    globalThis.fetch = async (_url, options) => {
      state.outbound.push(JSON.parse(options.body));
      return Response.json({messages: [{id: "wamid.test"}]});
    };
    const native = (product_items, messageId, catalog_id = oneFarmStorefront.catalogueId) => handle({
      from: phone, customerId: null, body: "", profileName: "Test Buyer", messageId,
      message: {type: "order", order: {catalog_id, product_items}},
    });
    await say("Hi");
    assert.equal(last().type, "button");
    assert.equal(last().action.buttons[0].reply.title, "Browse & Order");
    assert.doesNotMatch(last().body.text, /wa\.me\/c\//);
    for (const open of [() => tap("menu_browse"), () => tap("cart_add_more"), () => say("view products")]) {
      const before = state.outbound.length;
      await open();
      assert.equal(state.outbound.length, before + 1);
      assert.equal(last().type, "cta_url");
      assert.equal(last().action.parameters.display_text, "Add products");
      const url = new URL(last().action.parameters.url);
      assert.equal(url.origin + url.pathname, "https://onefarmtech.com/shop");
      assert.equal(readShopAccess(url.searchParams.get("access")).phone, phone);
      assert.doesNotMatch(last().body.text, /wa\.me\/c\//);
    }
    await say("catalogue not loading");
    assert.equal(last().action.button, "Browse & Order");
    // A cart left over from assisted ordering must never leak into a native order.
    await say("1 crate eggs");
    const unrelated = state.session;
    assert.match(unrelated.cart, /Eggs/);
    await assert.rejects(native(rows, null), /missing its message ID/);
    const before = state.outbound.length;
    await native(rows, "native-eight-items", Number(oneFarmStorefront.catalogueId));
    assert.equal(state.requests.length, quoteCount + 1);
    assert.equal(state.outbound.length, before + 1);
    assert.match(state.outbound.at(-1).text.body, /received your order for 9 items.*Nothing has been charged/);
    const savedRequest = state.requests.at(-1);
    assert.equal(savedRequest.source, "WhatsApp catalogue");
    assert.equal(savedRequest.status, "New");
    assert.equal(savedRequest.items.split("\n").length, 8);
    assert.equal(savedRequest.items.split("to confirm").length - 1, 6);
    assert.doesNotMatch(savedRequest.items, /Eggs/);
    assert.match(savedRequest.items, /2 basket Tomatoes \(₦15,000 per basket\)/);
    const savedLines = JSON.parse(savedRequest.adminNote).lines;
    assert.equal(savedLines[2].productId, tomato.productId);
    assert.equal(savedLines[2].quantity, 2);
    assert.equal(savedLines[7].productId, rice.productId);
    assert.equal(savedLines[0].productId, null);
    assert.equal(state.session, unrelated);
    await native(rows, "native-eight-items");
    assert.equal(state.requests.length, quoteCount + 1);
    assert.equal(state.outbound.length, before + 1);
    // Known IDs from another catalogue must not be treated as confirmed.
    await native(rows.slice(2, 3), "native-other-catalogue", "not-the-confirmed-catalogue");
    const unmatched = JSON.parse(state.requests.at(-1).adminNote).lines[0];
    assert.equal(unmatched.confirmedUnitPrice, null);
    assert.equal(unmatched.productId, null);
    await native([], "native-empty");
    assert.match(last().body.text, /No order was recorded or payment taken/);
    assert.equal(state.requests.length, quoteCount + 2);
    state.session = null;
    await tap("cart_edit");
    assert.match(last().body.text, /talk to the team/);
    await tap("cart_view");
    assert.match(last().body.text, /no active basket/);
    assert.equal(state.session, null);
    assert.equal(state.orders.length, orderCount);
    assert.equal(state.payments.length, payCount);
  } finally {
    products.splice(n);
    state.session = null;
    globalThis.fetch = prevFetch;
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test("customers can send a multi-item order to admin in one message without browsing", async () => {
  const keys = ["WHATSAPP_CLOUD_ACCESS_TOKEN", "WHATSAPP_CLOUD_PHONE_NUMBER_ID"];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const prevFetch = globalThis.fetch;
  const {length: requestCount} = state.requests;
  const {length: orderCount} = state.orders;
  const {length: payCount} = state.payments;
  state.session = null;
  try {
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = "fixture";
    process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = "123456789";
    globalThis.fetch = async (_url, options) => {
      state.outbound.push(JSON.parse(options.body));
      return Response.json({messages: [{id: "wamid.test"}]});
    };
    await say("Hi");
    assert.equal(last().type, "button");
    assert.equal(last().action.buttons[0].reply.title, "Browse & Order");
    await tap("order_in_chat");
    assert.equal(last().type, "list");
    await say("couldnt load catalog");
    assert.equal(last().type, "list");
    await say("Order:");
    await say("Order: 123");
    assert.equal(state.requests.length, requestCount);
    const data = {from: phone, customerId: null, profileName: "Test Buyer", messageId: "chat-order-1",
      body: "Order: 2 baskets tomatoes\n1 crate eggs\n1 Christmas turkey", message: {type: "text"}};
    const before = state.outbound.length;
    await handle(data);
    await handle({...data, replayed: true});
    assert.equal(state.requests.length, requestCount + 1);
    assert.equal(state.requests.at(-1).items, "2 baskets tomatoes\n1 crate eggs\n1 Christmas turkey");
    assert.equal(state.requests.at(-1).source, "WhatsApp chat order");
    assert.equal(state.requests.at(-1).status, "New");
    assert.equal(state.outbound.length, before + 1);
    assert.match(state.outbound.at(-1).text.body, /received your order request.*Nothing has been charged/);
    assert.equal(state.orders.length, orderCount);
    assert.equal(state.payments.length, payCount);
    assert.equal(state.session, null);
  } finally {
    globalThis.fetch = prevFetch;
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test("a previously selected basket opens checkout without submitting a staff request", async () => {
  const keys = ["WHATSAPP_CLOUD_ACCESS_TOKEN", "WHATSAPP_CLOUD_PHONE_NUMBER_ID"];
  const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const prevFetch = globalThis.fetch;
  const requestCount = state.requests.length;
  const version = Date.now();
  state.session = {id:"saved-basket", phone, step:"cart_review", updatedAt:new Date(version),
    expiresAt:new Date(version + 30000), cart:JSON.stringify([{productId:"eggs",name:"Eggs",unit:"crate",quantity:1,unitPrice:6500}])};
  try {
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = "fixture";
    process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = "123456789";
    globalThis.fetch = async (_url, options) => {
      state.outbound.push(JSON.parse(options.body));
      return Response.json({messages: [{id: "wamid.test"}]});
    };
    await tap(`shop_submit:saved-basket:${version}`);
    assert.equal(last().action.parameters.display_text,"Review & pay");
    const url = new URL(last().action.parameters.url);
    assert.equal(url.hash,"#cart");
    assert.deepEqual(readShopAccess(url.searchParams.get("access")).basket,{id:"saved-basket",version});
    assert.equal(state.requests.length,requestCount);
    assert.ok(state.session);
    globalThis.fetch = async (_url, options) => {
      const msg = JSON.parse(options.body);
      if (msg.interactive?.type === "cta_url") return Response.json({error:{code:100}},{status:400});
      state.outbound.push(msg);
      return Response.json({messages: [{id: "wamid.text"}]});
    };
    await tap("menu_browse");
    assert.match(state.outbound.at(-1).text.body,/https:\/\/onefarmtech\.com\/shop\?access=/);
    assert.equal(state.outbound.at(-1).text.preview_url,false);
  } finally {
    state.session = null;
    globalThis.fetch = prevFetch;
    for (const [key,value] of Object.entries(old)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test("Hi opens the in-chat fallback without a shop key; several selections submit once", async () => {
  const keys = ["WHATSAPP_CLOUD_ACCESS_TOKEN", "WHATSAPP_CLOUD_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET"];
  const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const prevFetch = globalThis.fetch;
  const requestCount = state.requests.length, orderCount = state.orders.length, payCount = state.payments.length;
  state.session = null;
  try {
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = "fixture";
    process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = "123456789";
    delete process.env.WHATSAPP_APP_SECRET;
    globalThis.fetch = async (_url, options) => {
      state.outbound.push(JSON.parse(options.body));
      return Response.json({messages: [{id: "wamid.test"}]});
    };
    await say("Hi");
    assert.equal(last().type,"button");
    assert.deepEqual(last().action.buttons.map(({reply})=>reply.title),["Browse & Order","Track my order","Talk to support"]);
    await tap("menu_browse");
    assert.equal(last().type,"list");
    assert.ok(list().some(row=>row.id==="shop_category_vegetables_0"));
    assert.doesNotMatch(JSON.stringify(last()), /wa\.me\/c\/|Order in chat|onefarmtech\.com\/shop/);
    await tap("shop_category_vegetables_0");
    assert.ok(list().some(row=>row.id==="shop_add:vegetables:0:tomato"));
    await tap("shop_add:vegetables:0:tomato");
    await tap("shop_add:vegetables:0:tomato");
    await tap("shop_categories_0");
    await tap("shop_category_poultry_0");
    await tap("shop_add:poultry:0:eggs");
    const basket = state.session;
    await say("Hi");
    assert.ok(last().action.buttons.some(({reply}) => reply.id === "shop_view"));
    assert.equal(state.session, basket);
    await tap("shop_view");
    const placeId = () => last().action.buttons.find(({reply}) => reply.title === "Place order").reply.id;
    const stale = placeId();
    assert.match(last().body.text, /2 basket · Tomatoes[\s\S]*1 crate · Eggs/);
    await tap("shop_edit_0");
    assert.ok(list().some(row => row.id === "shop_remove:tomato"));
    await tap("shop_remove:tomato");
    assert.match(last().body.text, /Removed one pack/);
    assert.match(last().body.text, /1 basket · Tomatoes[\s\S]*1 crate · Eggs/);
    await tap(stale);
    assert.equal(state.requests.length, requestCount);
    const submit = placeId();
    await tap(submit);
    assert.match(state.outbound.at(-1).text.body, /received your order for 2 items/);
    assert.equal(state.requests.length, requestCount + 1);
    assert.equal(state.requests.at(-1).source, "WhatsApp Browse & Order");
    assert.deepEqual(JSON.parse(state.requests.at(-1).adminNote).lines.map(x => [x.productId, x.quantity]), [["tomato", 1], ["eggs", 1]]);
    assert.equal(state.session, null);
    await tap(submit);
    assert.equal(state.requests.length, requestCount + 1);
    assert.equal(state.orders.length, orderCount);
    assert.equal(state.payments.length, payCount);
  } finally {
    state.session = null;
    globalThis.fetch = prevFetch;
    for (const [key, value] of Object.entries(old)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});
