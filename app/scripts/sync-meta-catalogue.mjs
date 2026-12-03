import {execFileSync} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {parseArgs, parseEnv} from "node:util";
import pg from "pg";
import {CATALOGUE_ID, CATALOGUE_NAME, prepareCataloguePlan, readMappings} from "./meta-catalogue-plan.mjs";

const VERSION = "v25.0";
const KEYCHAIN_SERVICE = "OneFarmTech Meta Catalogue";
const appEnv = new URL("../.env", import.meta.url);
const defaultMapping = new URL("./meta-catalogue-mapping.json", import.meta.url);
const inventoryQuery = 'SELECT id, name, category, unit, grade, "basePrice", availability, status FROM "Product" ORDER BY id';

export function makeMetaClient({token, fetcher = globalThis.fetch}) {
  if (!token || /\s/.test(token)) throw new Error("A separate Meta catalogue token is required. Do not send it in chat.");
  const base = `https://graph.facebook.com/${VERSION}/${CATALOGUE_ID}`;
  async function request(path = "", {query, body} = {}) {
    const url = new URL(base + path);
    for (const [name, value] of Object.entries(query || {})) url.searchParams.set(name, value);
    let response;
    try {
      response = await fetcher(url, {method: body ? "POST" : "GET", headers: {Authorization: `Bearer ${token}`}, ...(body ? {body} : {}), redirect: "error", signal: AbortSignal.timeout(15_000)});
    } catch {throw new Error("Could not reach Meta’s catalogue API.");}
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || result.error) {
      const code = Number(result?.error?.code) || "unknown";
      throw new Error(`Meta catalogue request failed (HTTP ${response.status}, Meta code ${code}). Check the Catalogue asset and catalog_management permissions.`);
    }
    return result;
  }
  return {
    async catalogue() {
      const identity = await request("", {query: {fields: "id,name"}});
      if (identity.id !== CATALOGUE_ID || identity.name !== CATALOGUE_NAME) throw new Error("Meta did not confirm the expected OneFarm Products catalogue.");
      const products = [];
      const cursorSet = new Set();
      let after;
      for (let page = 0; page < 60; page++) {
        const response = await request("/products", {query: {fields: "id,retailer_id,name,description,price,sale_price,currency,availability,image_url", limit: "100", ...(after ? {after} : {})}});
        if (!Array.isArray(response.data) || response.data.some((item) => typeof item.retailer_id !== "string" || !item.retailer_id)) throw new Error("Meta returned an incomplete product list. No upload was made.");
        products.push(...response.data);
        if (!response.paging?.next) return products;
        after = response.paging.cursors?.after;
        if (!after || cursorSet.has(after)) throw new Error("Could not read the entire Meta catalogue. No upload was made.");
        cursorSet.add(after);
      }
      throw new Error("Meta catalogue page limit exceeded. No upload was made.");
    },
    async submit(requests) {
      if (!requests.length || requests.length > 1000 || requests.some((r) => !["CREATE", "UPDATE"].includes(r.method))) throw new Error("Only reviewed creates and updates may be submitted.");
      const body = new URLSearchParams({item_type: "PRODUCT_ITEM", allow_upsert: "false", requests: JSON.stringify(requests)});
      const result = await request("/items_batch", {body});
      if (!Array.isArray(result.handles) || !result.handles.length || result.handles.some((value) => typeof value !== "string" || !value)) throw new Error("Meta returned no valid import receipt; recheck the catalogue before retrying.");
      return {handles: result.handles};
    },
    async status(handle) {
      if (!/^[\w:./+=-]{1,500}$/.test(handle)) throw new Error("Invalid Meta batch receipt.");
      const result = await request("/check_batch_request_status", {query: {handle, load_ids_of_invalid_requests: "true"}});
      return (Array.isArray(result.data) ? result.data : []).map((entry) => ({status: entry.status, errors: entry.errors_total_count, warnings: entry.warnings_total_count, invalidItems: entry.ids_of_invalid_requests}));
    },
  };
}

function readToken(options) {
  if (options["token-stdin"] && options.keychain) throw new Error("Choose one token source.");
  if (options.keychain) {
    try {return execFileSync("/usr/bin/security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"], {encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}).trim();}
    catch {throw new Error("The OneFarmTech Meta Catalogue token was not available in Keychain.");}
  }
  if (options["token-stdin"]) {
    if (process.stdin.isTTY) throw new Error("Use a hidden terminal prompt and pipe the token; do not type secrets into a visible prompt.");
    return readFileSync(0, "utf8").trim();
  }
  return process.env.META_CATALOGUE_ACCESS_TOKEN?.trim();
}

export async function runCatalogueSync({argv, fetcher, loadInventory, output}) {
  const {values} = parseArgs({args: argv, options: {compare: {type: "boolean"}, apply: {type: "boolean"}, confirm: {type: "string"}, mapping: {type: "string"}, keychain: {type: "boolean"}, "token-stdin": {type: "boolean"}, status: {type: "string"}}, strict: true});
  if (values.apply && (!values.confirm || !/^[a-f0-9]{64}$/.test(values.confirm))) throw new Error("Start with --compare and supply its exact confirmation code when applying.");
  if (values.status && (values.apply || values.compare)) throw new Error("Check a batch receipt separately.");
  const client = (values.compare || values.apply || values.status) ? makeMetaClient({token: readToken(values), fetcher}) : null;
  if (values.status) return output(await client.status(values.status));
  const mappings = readMappings(JSON.parse(readFileSync(values.mapping || defaultMapping, "utf8")));
  const rows = await loadInventory();
  const remote = client ? await client.catalogue() : null;
  const plan = prepareCataloguePlan(rows, mappings, remote);
  if (!values.apply) return output(plan);
  if (plan.confirmation !== values.confirm) throw new Error("The catalogue changed since the preview. Rerun --compare before applying.");
  if (!plan.requests.length) return output({catalogueId: CATALOGUE_ID, submitted: 0, needsReview: plan.totals.needsReview});
  const result = await client.submit(plan.requests);
  return output({catalogueId: CATALOGUE_ID, submitted: plan.requests.length, handles: result.handles, verifiedByMeta: false, needsReview: plan.totals.needsReview});
}

async function loadLiveInventory() {
  const env = existsSync(appEnv) ? parseEnv(readFileSync(appEnv, "utf8")) : {};
  const connectionString = process.env.DATABASE_URL || env.DATABASE_URL;
  if (!connectionString) throw new Error("The OneFarmTech database connection is missing.");
  const pool = new pg.Pool({connectionString, max: 1, connectionTimeoutMillis: 8_000, statement_timeout: 7_000});
  try {
    const {rows} = await pool.query(inventoryQuery);
    return rows;
  } catch (err) {
    throw new Error(`Could not read the OneFarmTech catalogue (database code ${err.code || "unknown"}).`);
  } finally {await pool.end();}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCatalogueSync({argv: process.argv.slice(2), loadInventory: loadLiveInventory, output: (result) => console.log(JSON.stringify(result, null, 2))}).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
