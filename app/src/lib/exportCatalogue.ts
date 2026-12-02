// Export catalogue: commodity names and typical trade forms only. No prices,
// minimum order quantities, grades or certifications are stated here — those
// are confirmed per enquiry by the export team.
export type ExportCategoryId = "grains" | "oilseeds" | "spices";

export const exportCategories: {id: ExportCategoryId; label: string; blurb: string}[] = [
  {id: "grains", label: "Grains & pulses", blurb: "Staple cereals and beans"},
  {id: "oilseeds", label: "Oilseeds & nuts", blurb: "Seeds, kernels and tree nuts"},
  {id: "spices", label: "Spices & dried crops", blurb: "Dried roots, flowers and leaf"},
];

// Photos are freely licensed images from Wikimedia Commons, resized to
// 640px WebP in public/export. Credits are shown on the export page.
export type PhotoCredit = {author: string; license: string; title: string; source: string};

export type ExportProduct = {
  id: string;
  name: string;
  category: ExportCategoryId;
  forms: string;
  photo: string;
  credit: PhotoCredit;
};

export const exportProducts: ExportProduct[] = [
  {id: "sorghum", name: "Sorghum", category: "grains", forms: "Whole grain, red or white", photo: "/export/sorghum.webp", credit: {author: "Salil Kumar Mukherjee", license: "CC BY-SA 4.0", title: "A plate of sorghum grain.jpg", source: "https://commons.wikimedia.org/wiki/File:A_plate_of_sorghum_grain.jpg"}},
  {id: "millet", name: "Millet", category: "grains", forms: "Pearl millet, whole grain", photo: "/export/millet.webp", credit: {author: "Sengai Podhuvan", license: "CC BY-SA 3.0", title: "Food grain pearl millet 1.jpg", source: "https://commons.wikimedia.org/wiki/File:Food_grain_pearl_millet_1.jpg"}},
  {id: "maize", name: "Maize", category: "grains", forms: "Yellow or white, dried", photo: "/export/maize.webp", credit: {author: "Rajani Gairshail", license: "CC BY-SA 4.0", title: "Drying maize corns (Himachal Pradesh),4.jpg", source: "https://commons.wikimedia.org/wiki/File:Drying_maize_corns_(Himachal_Pradesh),4.jpg"}},
  {id: "soybeans", name: "Soybeans", category: "grains", forms: "Whole dried beans", photo: "/export/soybeans.webp", credit: {author: "Fumikas Sagisavas", license: "CC0", title: "Dried soybeans.jpg", source: "https://commons.wikimedia.org/wiki/File:Dried_soybeans.jpg"}},
  {id: "cowpeas", name: "Cowpeas (beans)", category: "grains", forms: "Dried whole beans", photo: "/export/cowpeas.webp", credit: {author: "Fumikas Sagisavas", license: "CC0", title: "Patterned cowpea (20240714).jpg", source: "https://commons.wikimedia.org/wiki/File:Patterned_cowpea_(20240714).jpg"}},
  {id: "sesame", name: "Sesame seed", category: "oilseeds", forms: "Natural or hulled", photo: "/export/sesame.webp", credit: {author: "Sanjay ach", license: "CC BY-SA 3.0", title: "Sa white sesame seeds.jpg", source: "https://commons.wikimedia.org/wiki/File:Sa_white_sesame_seeds.jpg"}},
  {id: "groundnut", name: "Groundnuts", category: "oilseeds", forms: "In-shell or shelled", photo: "/export/groundnut.webp", credit: {author: "TorbeyCharbel", license: "CC BY 4.0", title: "Peanuts in their shells.jpg", source: "https://commons.wikimedia.org/wiki/File:Peanuts_in_their_shells.jpg"}},
  {id: "cashew", name: "Cashew nuts", category: "oilseeds", forms: "Raw in-shell or raw kernels", photo: "/export/cashew.webp", credit: {author: "Fumikas Sagisavas", license: "CC0", title: "Raw cashew.jpg", source: "https://commons.wikimedia.org/wiki/File:Raw_cashew.jpg"}},
  {id: "shea", name: "Shea nuts", category: "oilseeds", forms: "Dried nuts", photo: "/export/shea.webp", credit: {author: "Seimawu Sugri Seidu", license: "CC BY-SA 4.0", title: "Shea nuts june.jpg", source: "https://commons.wikimedia.org/wiki/File:Shea_nuts_june.jpg"}},
  {id: "cocoa", name: "Cocoa beans", category: "oilseeds", forms: "Dried, fermented beans", photo: "/export/cocoa.webp", credit: {author: "Ei'eke", license: "CC BY-SA 4.0", title: "Cocoa beans in a sack.jpg", source: "https://commons.wikimedia.org/wiki/File:Cocoa_beans_in_a_sack.jpg"}},
  {id: "ginger", name: "Dried ginger", category: "spices", forms: "Split, sliced or ground", photo: "/export/ginger.webp", credit: {author: "Fumikas Sagisavas", license: "CC0", title: "Dried ginger slices.jpg", source: "https://commons.wikimedia.org/wiki/File:Dried_ginger_slices.jpg"}},
  {id: "turmeric", name: "Turmeric", category: "spices", forms: "Dried fingers or ground", photo: "/export/turmeric.webp", credit: {author: "Shobha Tai Gaydhane", license: "CC0", title: "Waigaon Turmeric fingers in dried form.jpg", source: "https://commons.wikimedia.org/wiki/File:Waigaon_Turmeric_fingers_in_dried_form.jpg"}},
  {id: "hibiscus", name: "Hibiscus flower", category: "spices", forms: "Dried whole calyces", photo: "/export/hibiscus.webp", credit: {author: "Blossom Ozurumba", license: "CC BY-SA 4.0", title: "Zobo Leaves (Hibiscus Sabdariffa).jpg", source: "https://commons.wikimedia.org/wiki/File:Zobo_Leaves_(Hibiscus_Sabdariffa).jpg"}},
  {id: "chilli", name: "Dried chilli", category: "spices", forms: "Whole, flakes or ground", photo: "/export/chilli.webp", credit: {author: "Basile Morin", license: "CC BY-SA 4.0", title: "Red chili peppers drying on a footbridge.jpg", source: "https://commons.wikimedia.org/wiki/File:Red_chili_peppers_drying_on_a_footbridge.jpg"}},
  {id: "moringa", name: "Moringa leaf", category: "spices", forms: "Dried leaf or powder", photo: "/export/moringa.webp", credit: {author: "Satyalatha", license: "CC BY-SA 4.0", title: "Moringa leaves powder.jpg", source: "https://commons.wikimedia.org/wiki/File:Moringa_leaves_powder.jpg"}},
];

// Free-text box next to the picked products. Every product name plus this must
// stay within the 400-character `products` limit the server validates.
export const exportExtraMaxLength = 200;

export const exportProductById = new Map(exportProducts.map(product => [product.id, product]));
