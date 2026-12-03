import assert from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import {registerHooks} from "node:module";
import {fileURLToPath} from "node:url";
import test from "node:test";

const root = new URL("../src/", import.meta.url);
registerHooks({resolve(specifier, context, next) {
  if (specifier === "@/lib/prisma") return next(`data:text/javascript,${encodeURIComponent("export const prisma = globalThis.__shop.db")}`, context);
  if (specifier.startsWith("@/") || (specifier.startsWith("./") && context.parentURL?.startsWith(root.href))) {
    const url = specifier.startsWith("@/") ? new URL(specifier.slice(2), root) : new URL(specifier, context.parentURL);
    if (existsSync(fileURLToPath(url) + ".ts")) return next(url.href + ".ts", context);
    if (existsSync(fileURLToPath(url))) return next(url.href, context);
  }
  return next(specifier, context);
}});

const products = [
  {id:"tomatoes", name:"Tomatoes", grade:"Standard", unit:"basket", category:"Vegetables", basePrice:15000, status:"Active", availability:"Available"},
  {id:"rice", name:"Rice", grade:"Standard", unit:"bag", category:"Grains", basePrice:78000, status:"Active", availability:"Available"},
  {id:"ginger", name:"Ginger", grade:"Standard", unit:"kg", category:"Spices", basePrice:0, status:"Active", availability:"Limited"},
];
const orders = [];
const payable = [];
const providerCalls = [];
let basket = null;
const db = {
  $transaction: async fn => fn(db),
  $executeRaw: async () => {},
  product: {findMany: async () => products},
  pickupLocation: {findFirst: async ({where}) => where.id === "wuse" && where.status === "Active" && where.fee === 1000
    ? {name:"Wuse pickup", address:"Wuse, Abuja", fee:1000} : null},
  whatsAppOrderSession: {deleteMany: async ({where}) => {
    if (!basket || where.id !== basket.id || where.phone !== basket.phone || +where.updatedAt !== +basket.updatedAt) return {count:0};
    basket = null;
    return {count:1};
  }},
  order: {
    findUnique: async ({where}) => payable.find(row => row.code === where.code) || null,
    create: async ({data}) => {
      const row = {id:`order-${payable.length+1}`, ...data, paymentRequests:[{...data.paymentRequests.create}]};
      payable.push(row);
      return row;
    },
  },
  paymentRequest: {updateMany: async ({where,data}) => {
    const order = payable.find(row => row.paymentRequests[0].reference === where.reference);
    const payment = order?.paymentRequests[0];
    if (!payment || payment.status !== where.status || payment.provider !== where.provider) return {count:0};
    Object.assign(payment, data);
    return {count:1};
  }},
  orderRequest: {
    findFirst: async ({where}) => orders.find(row => row.phone === where.phone && row.source === where.source && row.adminNote.includes(where.adminNote.contains)) || null,
    create: async ({data}) => {
      const row = {id:`test-web-shop-${orders.length + 1}`, ...data};
      orders.push(row);
      return row;
    },
  },
};
globalThis.__shop = {db};
const {issueShopAccess, readShopAccess} = await import("../src/lib/shopAccess.ts");
const {shopSubtotal} = await import("../src/lib/shopCart.ts");
const {shopProducts} = await import("../src/lib/shopOrders.ts");
const {POST} = await import("../src/app/api/shop/order/route.ts");
const {isExportEnquiry, isExplicitWhatsAppSupport} = await import("../src/lib/whatsapp/supportAlertRules.ts");
const {exportChatUrl} = await import("../src/lib/shopLinks.ts");
const phone = "+2348000000012";
process.env.WHATSAPP_APP_SECRET = "fixture-shop-signed-access";

test("checkout links are time-limited, purpose-specific, and do not reveal phone numbers", () => {
  const now = 1700000000000;
  const token = issueShopAccess(phone, "fixture", now);
  assert.equal(readShopAccess(token,"fixture",now).phone, phone);
  assert.doesNotMatch(Buffer.from(token, "base64url").toString(), /2348000000012/);
  assert.equal(readShopAccess(token, "wrong", now), null);
  assert.equal(readShopAccess(token, "fixture", now + 2*60*60*1000), null);
  assert.equal(readShopAccess((token[0] === "A" ? "B" : "A") + token.slice(1), "fixture", now), null);
  const signed = issueShopAccess(phone, "fixture", now, {id:"basket",version:now});
  assert.deepEqual(readShopAccess(signed,"fixture",now).basket, {id:"basket",version:now});
});

test("confirmed products in one cart get an exact whole-basket Paystack link; unpriced carts cannot be charged", async () => {
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.PAYSTACK_SECRET_KEY;
  const oldUrl = process.env.APP_BASE_URL;
  try {
    process.env.PAYSTACK_SECRET_KEY = "sk_live_fixture_not_real";
    process.env.APP_BASE_URL = "https://onefarmtech.com";
    globalThis.fetch = async (url, request) => {
      assert.equal(url, "https://api.paystack.co/transaction/initialize");
      const payload = JSON.parse(request.body);
      providerCalls.push(payload);
      return Response.json({status:true, data:{reference:payload.reference, authorization_url:"https://checkout.paystack.com/fixture"}});
    };
    const version = Date.now();
    basket = {id:"whatsapp-basket", phone, updatedAt:new Date(version)};
    const token = issueShopAccess(phone, undefined, version, {id:basket.id, version});
    const all = (await shopProducts()).map(row => ({...row, quantity: row.id === "tomatoes" ? 2 : 1}));
    const cart = all.filter(row => row.unitPrice !== null);
    const orderBody = {name:"Test Buyer", delivery:"Pickup", pickupId:"wuse", pickupFee:1000, email:"buyer@example.test", payNow:true, cart};
    const post = (change={}, access=token) => POST(new Request("https://onefarmtech.com/api/shop/order", {
      method:"POST", headers:{"content-type":"application/json", authorization:`Bearer ${access}`},
      body:JSON.stringify({...orderBody,...change}),
    }));
    assert.equal((await post({pickupFee:1})).status, 409);
    assert.equal((await post({cart:all})).status, 409);
    assert.equal((await post({cart:cart.map(row=>({...row,unitPrice:1}))})).status, 409);
    products[0].availability = "Unavailable";
    try { assert.equal((await post()).status, 409); } finally { products[0].availability = "Available"; }
    assert.equal(providerCalls.length,0);
    assert.equal(payable.length,0);
    assert.ok(basket);
    const response = await post();
    assert.equal(response.status,200);
    const {payment} = await response.json();
    assert.equal(payment.paymentUrl,"https://checkout.paystack.com/fixture");
    assert.equal(payment.amount,109000);
    assert.equal(payment.paid,false);
    assert.equal(payable.length,1);
    assert.equal(payable[0].paymentRequests[0].status,"Pending");
    assert.equal(payable[0].items.create.length,2);
    assert.deepEqual(providerCalls.map(row => [row.amount,row.currency,row.email]),[[10900000,"NGN","buyer@example.test"]]);
    assert.match(providerCalls[0].callback_url,/^https:\/\/onefarmtech\.com\/api\/payments\/return\?reference=/);
    assert.equal(basket,null);
    assert.deepEqual((await (await post()).json()).payment,payment);
    assert.equal(providerCalls.length,1);
    assert.equal((await post({}, issueShopAccess(phone, undefined, version, {id:"whatsapp-basket",version}))).status,409);
    assert.equal(payable.length,1);
    payable[0].paymentRequests[0].status = "Paid";
    const paid = (await (await post()).json()).payment;
    assert.equal(paid.paid,true);
    assert.equal(paid.paymentUrl,null);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [key,value] of Object.entries({PAYSTACK_SECRET_KEY:oldKey, APP_BASE_URL:oldUrl})) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test("delivery orders pay for the goods now; the delivery partner and fee are arranged after checkout", async () => {
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.PAYSTACK_SECRET_KEY;
  const oldUrl = process.env.APP_BASE_URL;
  try {
    process.env.PAYSTACK_SECRET_KEY = "sk_live_fixture_not_real";
    process.env.APP_BASE_URL = "https://onefarmtech.com";
    const calls = [];
    globalThis.fetch = async (url, request) => {
      const payload = JSON.parse(request.body);
      calls.push(payload);
      return Response.json({status:true, data:{reference:payload.reference, authorization_url:"https://checkout.paystack.com/fixture-delivery"}});
    };
    const token = issueShopAccess(phone);
    const cart = (await shopProducts()).filter(row => row.unitPrice !== null).map(row => ({...row, quantity: 1}));
    const send = body => POST(new Request("https://onefarmtech.com/api/shop/order", {
      method:"POST", headers:{"content-type":"application/json", authorization:`Bearer ${token}`},
      body:JSON.stringify({name:"Delivery Buyer", delivery:"Delivery", area:"Wuse, Abuja", cart, payNow:true, ...body}),
    }));
    assert.equal((await send({email:"not-an-email"})).status, 400);
    assert.equal(calls.length, 0);
    const response = await send({email:"buyer@example.test"});
    assert.equal(response.status, 200);
    const {payment} = await response.json();
    assert.equal(payment.paymentUrl, "https://checkout.paystack.com/fixture-delivery");
    assert.equal(payment.amount, shopSubtotal(cart));
    const order = payable.at(-1);
    assert.equal(order.deliveryMethod, "Delivery partner");
    assert.equal(order.deliveryFee, 0);
    assert.equal(order.totalAmount, shopSubtotal(cart));
    assert.equal(order.delivery.create.deliveryAddress, "Wuse, Abuja");
    assert.equal(order.delivery.create.deliveryFee, 0);
    assert.deepEqual(calls.map(row => row.amount), [shopSubtotal(cart) * 100]);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [key,value] of Object.entries({PAYSTACK_SECRET_KEY:oldKey, APP_BASE_URL:oldUrl})) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test("one multi-product order reaches admin, with server prices and duplicate protection", async () => {
  const token = issueShopAccess(phone);
  const lines = (await shopProducts()).map(row => ({...row, quantity: row.id === "tomatoes" ? 2 : 1}));
  assert.equal(shopSubtotal(lines), 108000);
  assert.equal(lines.find(row=>row.id==="ginger").unitPrice, null);
  const send = (access, cart=lines) => POST(new Request("https://onefarmtech.com/api/shop/order", {
    method:"POST", headers:{"content-type":"application/json", authorization:`Bearer ${access}`},
    body:JSON.stringify({name:"Shop Test",delivery:"Delivery",area:"Wuse, Abuja",cart}),
  }));
  assert.equal((await send("invalid")).status, 401);
  assert.equal((await send(token, [...lines, lines[0]])).status, 400);
  const changed = await send(token, lines.map(row => row.id==="rice"?{...row, unitPrice:1}:row));
  assert.equal(changed.status,409);
  assert.equal((await changed.json()).products.find(row=>row.id==="rice").unitPrice,78000);
  assert.equal(orders.length,0);
  const first = await send(token);
  assert.equal(first.status,200);
  const {reference} = await first.json();
  assert.equal((await (await send(token)).json()).reference,reference);
  assert.equal(orders.length,1);
  assert.equal(orders[0].phone,phone);
  assert.equal(orders[0].deliveryPreference,"Delivery");
  assert.match(orders[0].items,/2 basket · Tomatoes/);
  assert.match(orders[0].items,/Ginger — Price to confirm/);
  assert.equal(JSON.parse(orders[0].adminNote).estimatedSubtotal,108000);
});

test("homepage export enquiry uses the business number and routes to staff", () => {
  const href = new URL(exportChatUrl);
  assert.equal(href.pathname,"/2348051161999");
  assert.ok(isExportEnquiry(href.searchParams.get("text")));
  assert.ok(isExplicitWhatsAppSupport({type:"text"}, href.searchParams.get("text")));
  const home = readFileSync(new URL("../src/app/page.tsx", import.meta.url),"utf8");
  assert.match(home,/id="exports"[\s\S]+Farm exports for bulk buyers[\s\S]+href="\/exports"/);
});
