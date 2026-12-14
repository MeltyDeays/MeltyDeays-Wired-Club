/**
 * Validation Test Suite for Explorer 2 Iteration 2
 * Tests symmetric matching, stopwords expansion, and false-collapse prevention.
 */

import assert from "node:assert";

export const EXPANDED_STOPWORDS = new Set([
  "para", "con", "del", "las", "los", "una", "uno", "por", "que", "nuevo", "nueva",
  "caja", "en", "de", "el", "la", "y", "o", "un", "edicion", "edition", "original",
  "oficial", "garantia", "retirar", "tienda", "gaming", "gamer", "bestia",
  "sellado", "sellada", "envio", "envios", "gratis", "entrega", "inmediata",
  "juigalpa", "chontales", "managua", "oferta", "super", "ganga", "promo",
  "promocion", "calidad", "remate", "barato", "precio", "disponible", "stock",
  // Expanded generic attributes and colors
  "negro", "negra", "blanco", "blanca", "azul", "rojo", "roja", "color", "colores",
  "agotado", "agotada", "temporalmente", "inalambrico", "inalambricos", "inalambrica",
  "inalambricas", "bluetooth", "portatil", "portatiles"
]);

export function normalizeTitle(str) {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function getDistinctiveTokens(title) {
  const norm = normalizeTitle(title);
  return norm.split(/\s+/).filter(w => w.length >= 2 && !EXPANDED_STOPWORDS.has(w));
}

export function extractModelCodes(tokens) {
  const models = [];
  for (const t of tokens) {
    const m = t.match(/^([a-z]+)(\d+)$/);
    if (m && m[1].length <= 4) {
      models.push({ full: t, prefix: m[1], num: m[2] });
    }
  }
  return models;
}

export function computeProductMatchScore(titleA, titleB) {
  const normA = normalizeTitle(titleA);
  const normB = normalizeTitle(titleB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;

  const tokensA = getDistinctiveTokens(titleA);
  const tokensB = getDistinctiveTokens(titleB);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const modelsA = extractModelCodes(tokensA);
  const modelsB = extractModelCodes(tokensB);
  for (const mA of modelsA) {
    for (const mB of modelsB) {
      if (mA.prefix === mB.prefix && mA.num !== mB.num) {
        return 0; // Conflicto de modelo (ej: X5 vs X6)
      }
    }
  }

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let common = 0;
  for (const t of setA) {
    if (setB.has(t)) common++;
  }

  const minTokens = Math.min(setA.size, setB.size);
  const maxTokens = Math.max(setA.size, setB.size);
  const unionLen = new Set([...setA, ...setB]).size;

  let overlap = 0;
  if (minTokens >= 2) {
    overlap = common / minTokens;
  } else if (minTokens === 1 && maxTokens === 1 && common === 1) {
    overlap = 1.0;
  }

  const jaccard = unionLen > 0 ? (common / unionLen) : 0;

  const sharedModel = modelsA.some(mA => modelsB.some(mB => mA.full === mB.full));
  const modelBoost = sharedModel && common >= 2 ? 0.92 : 0;

  return Math.max(overlap, jaccard, modelBoost);
}

export function deduplicateCatalogProducts(products) {
  if (!Array.isArray(products) || products.length === 0) return [];

  const clusters = [];

  for (const p of products) {
    const matchingClusterIndices = [];
    for (let i = 0; i < clusters.length; i++) {
      const cluster = clusters[i];
      const matches = cluster.some(item => {
        if (p.id && item.id && p.id === item.id) return true;
        if (p.facebookListingId && item.facebookListingId && String(p.facebookListingId) === String(item.facebookListingId)) {
          return true;
        }
        const score = computeProductMatchScore(p.title || p.name || "", item.title || item.name || "");
        return score >= 0.85;
      });
      if (matches) matchingClusterIndices.push(i);
    }

    if (matchingClusterIndices.length === 0) {
      clusters.push([p]);
    } else if (matchingClusterIndices.length === 1) {
      clusters[matchingClusterIndices[0]].push(p);
    } else {
      const merged = [p];
      for (let i = matchingClusterIndices.length - 1; i >= 0; i--) {
        const idx = matchingClusterIndices[i];
        merged.push(...clusters[idx]);
        clusters.splice(idx, 1);
      }
      clusters.push(merged);
    }
  }

  return clusters;
}

// -------------------------------------------------------------
// EXECUTE VERIFICATION TESTS
// -------------------------------------------------------------

console.log("==================================================================");
console.log("🧪 SUITE VALIDACIÓN: FIX PROPUESTO DE MATCH SCORE & STOPWORDS");
console.log("==================================================================");

// 1. Asymmetry Tests: Score(A, B) === Score(B, A)
const symmetryPairs = [
  ["Dell Laptop", "Lenovo Laptop"],
  ["Lenovo Laptop", "Dell Laptop"],
  ["Mouse Logitech Color Negro", "Teclado Redragon Color Negro"],
  ["GameSir X5 Lite Type-C", "GameSir X6 Bluetooth Mobile Controller"],
  ["GameSir X5 Lite Type-C", "🔥 Control Gamer GameSir X5 Lite Type-C | Para Android (Nuevo en Caja) 🎮✨"],
  ["Mini Jet Fan 2 en 1", "Mini Jet Fan 2 en 1 Soplador Turbo"],
  ["ThinkPad T14", "ThinkPad T140"],
  ["GameSir X5 Lite Type-C (Agotado Temporalmente)", "Redragon K552 Kumara RGB Teclado (Agotado Temporalmente)"],
  ["Anker PowerBank 20000mAh 65W", "Anker PowerBank 10000mAh 20W"],
  ["Samsung Galaxy S23 Ultra 256GB", "Samsung Galaxy S23 Ultra"],
  ["Turbo Fan Turbo", "Turbo Fan"]
];

console.log("\n--- [TEST 1] Conmutatividad Matemática Estricta: Score(A, B) === Score(B, A) ---");
for (const [a, b] of symmetryPairs) {
  const sAB = computeProductMatchScore(a, b);
  const sBA = computeProductMatchScore(b, a);
  assert.strictEqual(sAB, sBA, `Fallo de simetría entre '${a}' y '${b}': sAB=${sAB} !== sBA=${sBA}`);
  console.log(`  ✓ Conmutativo: Score("${a.slice(0, 25)}...", "${b.slice(0, 25)}...") === ${sAB.toFixed(4)}`);
}

console.log("\n--- [TEST 2] Inmunidad a Falsos Positivos por Atributos Genéricos Compartidos ---");
// 2.1 Dell vs Lenovo
{
  const res = deduplicateCatalogProducts([
    { id: "dell", title: "Dell Laptop" },
    { id: "lenovo", title: "Lenovo Laptop" }
  ]);
  assert.strictEqual(res.length, 2, "Dell Laptop y Lenovo Laptop NUNCA deben fusionarse");
  console.log("  ✓ Dell Laptop y Lenovo Laptop permanecen en 2 clusters separados");
}

// 2.2 Inversión de orden Dell / Lenovo (Validación de invariante de orden)
{
  const res = deduplicateCatalogProducts([
    { id: "lenovo", title: "Lenovo Laptop" },
    { id: "dell", title: "Dell Laptop" }
  ]);
  assert.strictEqual(res.length, 2, "Inversión de orden (Lenovo primero) produce idénticos 2 clusters");
  console.log("  ✓ Inversión de orden confirmada: clusters independientes del orden de inserción");
}

// 2.3 Mouse vs Teclado compartiendo 'Color Negro'
{
  const res = deduplicateCatalogProducts([
    { id: "mouse", title: "Mouse Logitech Color Negro" },
    { id: "teclado", title: "Teclado Redragon Color Negro" }
  ]);
  assert.strictEqual(res.length, 2, "Mouse y Teclado compartiendo 'Color Negro' NUNCA deben fusionarse");
  console.log("  ✓ Mouse Logitech y Teclado Redragon con 'Color Negro' no se fusionan (2 clusters)");
}

// 2.4 Caso Avalancha ('Agotado Temporalmente')
{
  const res = deduplicateCatalogProducts([
    { id: "gamesir_av", title: "GameSir X5 Lite Type-C (Agotado Temporalmente)", stock: 0, status: "SOLD_OUT" },
    { id: "redragon_av", title: "Redragon K552 Kumara RGB Teclado (Agotado Temporalmente)", stock: 0, status: "SOLD_OUT" }
  ]);
  assert.strictEqual(res.length, 2, "Productos con 'Agotado Temporalmente' NUNCA deben fusionarse");
  console.log("  ✓ Inmunidad a avalancha por 'Agotado Temporalmente' verificada (2 clusters)");
}

// 2.5 ThinkPad T14 vs T140 (Anti-colisión de prefijo numérico)
{
  const res = deduplicateCatalogProducts([
    { id: "t14", title: "ThinkPad T14" },
    { id: "t140", title: "ThinkPad T140" }
  ]);
  assert.strictEqual(res.length, 2, "ThinkPad T14 y T140 no deben fusionarse por prefijo de subcadena");
  console.log("  ✓ ThinkPad T14 y T140 no colisionan (2 clusters)");
}

console.log("\n--- [TEST 3] Preservación de Fusiones Legítimas (Verdaderos Positivos) ---");
// 3.1 Gemelo GameSir vs Clon Huérfano
{
  const res = deduplicateCatalogProducts([
    { id: "fb_twin", title: "Control Gamer GameSir X5 Lite Type-C", facebookListingId: "fb_1198" },
    { id: "orphan", title: "🔥 Control Gamer GameSir X5 Lite Type-C | Para Android (Nuevo en Caja) 🎮✨" }
  ]);
  assert.strictEqual(res.length, 1, "Gemelo y clon de GameSir X5 Lite DEBEN fusionarse");
  console.log("  ✓ GameSir X5 Lite gemelo y clon con emojis se fusionan correctamente (1 cluster)");
}

// 3.2 Transición Mini Jet Fan
{
  const res = deduplicateCatalogProducts([
    { id: "fan_1", title: "Mini Jet Fan 2 en 1" },
    { id: "fan_2", title: "Mini Jet Fan 2 en 1 Soplador Turbo" },
    { id: "fan_3", title: "Mini Jet Fan 2 en 1 Soplador Turbo y Aspiradora Portatil" }
  ]);
  assert.strictEqual(res.length, 1, "Variantes legítimas de Mini Jet Fan DEBEN fusionarse");
  console.log("  ✓ Mini Jet Fan variantes transitivas se fusionan correctamente (1 cluster)");
}

console.log("\n--- [TEST 4] Corpus Masivo Sintético (110 Productos / 11 Familias) ---");
{
  const BASE_FAMILIES = [
    { key: "gamesir_x5", canonical: "GameSir X5 Lite Type-C", twinFb: "fb_10101" },
    { key: "gamesir_x6", canonical: "GameSir X6 Bluetooth Mobile", twinFb: "fb_10102" },
    { key: "gamesir_x7", canonical: "GameSir X7 Pro Android Type-C", twinFb: "fb_10103" },
    { key: "redragon_k552", canonical: "Redragon K552 Kumara RGB Teclado", twinFb: "fb_10104" },
    { key: "redragon_k551", canonical: "Redragon K551 Mitra RGB Teclado", twinFb: "fb_10105" },
    { key: "thinkpad_t14", canonical: "Lenovo ThinkPad T14 Gen 2 Laptop", twinFb: "fb_10110" },
    { key: "thinkpad_t15", canonical: "Lenovo ThinkPad T15 Gen 2 Laptop", twinFb: "fb_10111" },
    { key: "galaxy_s23", canonical: "Samsung Galaxy S23 Ultra 256GB", twinFb: "fb_10112" },
    { key: "galaxy_s24", canonical: "Samsung Galaxy S24 Ultra 512GB", twinFb: "fb_10113" },
    { key: "anker_power", canonical: "Anker PowerBank 20000mAh 65W", twinFb: "fb_10114" },
    { key: "jetfan_turbo", canonical: "Mini Jet Fan Turbo 130000RPM", twinFb: "fb_10115" }
  ];

  const realisticCorpus = [];
  BASE_FAMILIES.forEach((fam) => {
    realisticCorpus.push({ id: fam.key + "_twin", title: fam.canonical, facebookListingId: fam.twinFb, priceNio: 1500, stock: 2, status: "ACTIVE" });
    realisticCorpus.push({ id: fam.key + "_emoji", title: "🔥 [OFERTA] ⚡ " + fam.canonical + " 🎮💎 ¡SUPER GANGA! ✨📦", priceNio: 1500, stock: 5, status: "ACTIVE" });
    realisticCorpus.push({ id: fam.key + "_unicode", title: "¡EDICIÓN ESPECIAL CON GARANTÍA! — " + fam.canonical.toUpperCase() + " NUEVO", stock: 3, status: "ACTIVE" });
    realisticCorpus.push({ id: fam.key + "_spam", title: "Nuevo Sellado en Caja Envio Gratis Managua Juigalpa Chontales Precio Oferta " + fam.canonical, stock: 1, status: "ACTIVE" });
    realisticCorpus.push({ id: fam.key + "_whitespace", title: "   ***   " + fam.canonical + "   ***   (Original)   ", stock: 4, status: "ACTIVE" });
    realisticCorpus.push({ id: "REW-DEMO-" + fam.key, title: fam.canonical, stock: 1, status: "ACTIVE" });
    realisticCorpus.push({ id: "fb_" + fam.twinFb, title: fam.canonical + " Edicion Oficial", stock: 2, status: "ACTIVE" });
    realisticCorpus.push({ id: fam.key + "_high_stock", title: fam.canonical, stock: 20, status: "ACTIVE" });
    realisticCorpus.push({ id: fam.key + "_batch", title: "Lote 1: " + fam.canonical, stock: 2, status: "ACTIVE" });
    realisticCorpus.push({ id: fam.key + "_black", title: fam.canonical + " Color Negro Mate", stock: 2, status: "ACTIVE" });
  });

  const tStart = performance.now();
  const dedup = deduplicateCatalogProducts(realisticCorpus);
  const tElapsed = (performance.now() - tStart).toFixed(2);

  assert.strictEqual(dedup.length, 11, `Se esperaban 11 clusters para 11 familias, se obtuvieron ${dedup.length}`);
  console.log(`  ✓ Corpus de ${realisticCorpus.length} productos colapsa exactamente a 11 clusters (${tElapsed} ms)`);

  let allTwinsFound = true;
  for (const fam of BASE_FAMILIES) {
    const cluster = dedup.find(c => c.some(p => p.facebookListingId === fam.twinFb));
    if (!cluster) allTwinsFound = false;
  }
  assert.strictEqual(allTwinsFound, true, "Todos los gemelos de Facebook deben conservar su asignación");
  console.log("  ✓ El 100% de los facebookListingId de cada familia fueron retenidos exitosamente");
}

console.log("\n==================================================================");
console.log("🎉 TODAS LAS VALIDACIONES DE EXPLORER 2 ITER 2 PASARON AL 100%");
console.log("==================================================================");
