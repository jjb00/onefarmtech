// Last checked Commerce Manager retailer IDs (in stock, 2026-12-01).
// A cold Worker can still send the known cards if its messaging-only token
// cannot read Commerce Manager. Submitted baskets are always revalidated.
const verified = new Set<string>(["1owwi2hyjn","2wh3vu05h5","9hjmz5dekv","gd20xa0pgd","oft-prod_c4b55063a5c14c8897a52854617972e9","oft-prod_f92e09052dd64760ad619422d73ecc05","oft-prod_b5e2b06404d0472f81fb74ab408694a7","oft-prod_a1ea7c5fea934e2284293df56596ff86","oft-prod_30d28589efde45db8b66489ba05f8013","oft-prod_c8cc8cdf1fa943f5ad645b01d5fe0c8d","oft-prod_ce80c63ec1dc442ab91c801b15252320","oft-prod_515f9338d9e448b8810655122c4a9655","oft-prod_fdba27a655ea4972bd0bb61cdf24cb08","oft-prod_7ec0093219f941a6a3d3a9f57b4bdbf8","oft-prod_1eae97d228c14b379bcbe21e0a4cd29e","oft-prod_6544a169ffbd41d091b9fab3a3ea903e","oft-prod_01097d1b339f447fbef5e3aedf61f0ac","oft-prod_36fb646d63e74d509e6397be9093c9f3","oft-prod_9f896140a53a4c4e87f78b8a4667c8e6","oft-prod_044d3106c99748fc87f7ef5bcc188c6b","oft-prod_166e2d0ea9ce4fb1a0b6356e12b6d973","oft-prod_62a2a14600b2421fb5278925728f67ce","oft-prod_fa909d092b734a4aa40ab4767a5ecf7c","oft-prod_f50dd8207a524e26b7ea35f366efc809","oft-prod_c3758b95aa884606b8fa985f46822590","oft-prod_446b41892631405e8d244d81d026cccd","oft-prod_cbb89f852d6b4c17aa672c244fb9d391","oft-prod_be6d29c065774384b4960326127b6e69","oft-prod_629c6d7f320c4b33970e20f12b76976d","oft-prod_b7621a55c5894083bd19d6860d803548","oft-prod_3d66959705604e99a916cfed4a95ed41","oft-prod_ce7ce79e1b77424bb21eb1528faa9724","oft-prod_d95fa8e812364874a35d123b9f4a56e8","oft-prod_a67d13d412144dc398648b306ae59d0d","oft-prod_0dd1b4dc136e4a1badf095adc6b00791","oft-prod_f9678a1efc9042af9f271e73730b12a8","oft-prod_e325814494804b4ea5666558e4caff54","oft-prod_ab0ab1cd3a094886ad855d830fb92151","oft-prod_eaa8c455478e4b219658d5bcca2719b5","oft-prod_28e77aba40b1447ba48d90d9ed9c38ad","oft-prod_c3b26a9a8ca144e4b3baf0625a716529","oft-prod_1fd3f77d01854f039e931ecc945d9a48","w2soocy509","yn4tovbc59"]);
let cached: {ids: Set<string>; until: number} | undefined;
export async function cardInventory(catalogueId: string): Promise<ReadonlySet<string>> {
  if (cached && cached.until > Date.now()) return cached.ids;
  try {
    const token = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN;
    if (!token) throw new Error("No catalogue reader");
    const ids = new Set<string>();
    let after = "";
    for (let n = 0; n < 10; n++) {
      const url = new URL(`https://graph.facebook.com/v25.0/${catalogueId}/products`);
      url.searchParams.set("fields", "retailer_id,availability,visibility,image_url");
      url.searchParams.set("limit", "100");
      if (after) url.searchParams.set("after", after);
      const res = await fetch(url, {headers:{Authorization:`Bearer ${token}`}, redirect:"error",signal:AbortSignal.timeout(3500)});
      if (!res.ok) throw new Error("Catalogue read unavailable");
      const page = await res.json();
      if (!Array.isArray(page.data)) throw new Error("Invalid catalogue response");
      for (const item of page.data) if (item.visibility === "published" && item.availability === "in stock" && item.image_url && typeof item.retailer_id === "string") ids.add(item.retailer_id);
      if (!page.paging?.next || !page.data.length) {
        cached = {ids, until:Date.now()+300_000}; return ids;
      }
      if (!page.paging?.cursors?.after || page.paging.cursors.after === after) break;
      after = page.paging.cursors.after;
    }
    throw new Error("Incomplete catalogue");
  } catch {
    cached = {ids:cached?.ids ?? verified, until:Date.now()+60_000}; return cached.ids;
  }
}
