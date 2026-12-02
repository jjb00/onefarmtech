import assert from "node:assert/strict";
import {existsSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";
import test from "node:test";

const publicDir = new URL("../public/", import.meta.url).pathname;
const walk = dir => readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);

test("public assets stay small enough for the Cloudflare deployment", () => {
  const files = walk(publicDir).map(file => ({file: file.replace(publicDir, ""), size: statSync(file).size}));
  const total = files.reduce((sum, f) => sum + f.size, 0);
  assert.ok(total <= 2 * 1024 * 1024, `public/ is ${(total / 1048576).toFixed(1)} MB, budget is 2 MB`);
  for (const f of files) assert.ok(f.size <= 150 * 1024, `${f.file} is ${Math.round(f.size / 1024)} KB, budget is 150 KB per file`);
  assert.deepEqual(files.filter(f => /\.(png|jpe?g|gif|bmp|tiff?)$/i.test(f.file) && f.size > 30 * 1024).map(f => f.file), [],
    "large photos and illustrations must be WebP");
});

test("every export photo exists and carries a licence credit", async () => {
  const {exportProducts} = await import("../src/lib/exportCatalogue.ts");
  for (const product of exportProducts) {
    assert.ok(existsSync(join(publicDir, product.photo)), `${product.id} photo missing: ${product.photo}`);
    const {author, license, source, title} = product.credit;
    assert.ok(author && title, `${product.id} needs an author and title`);
    assert.match(license, /^(CC0|CC BY(-SA)? [234]\.\d)$/, `${product.id} licence must allow reuse: ${license}`);
    assert.match(source, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/, `${product.id} needs its source page`);
  }
});
