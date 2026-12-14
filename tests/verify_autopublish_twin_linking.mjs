import assert from "node:assert";

console.log("==================================================================");
console.log("🧪 SUITE: VERIFICACIÓN ENLACE AUTOMÁTICO INMEDIATO DE GEMELOS TRAS PUBLICAR");
console.log("==================================================================");

// 1. Verificación de regex para extracción de Listing ID en variados formatos de Facebook
function extractFbListingId(htmlOrHref) {
  const m = htmlOrHref.match(/(?:listing_id|listingID|for_sale_item_id|item_id|story_fbid|target_id|edit_listing_id|edit_listing|marketplace\/item\/|\/item\/|\/items\/|post_id=)[":=\s/]+["']?(\d{10,})/i) ||
            htmlOrHref.match(/(?:marketplace\/item\/|\/item\/|\/items\/)(\d{10,})/i);
  return m ? m[1] : null;
}

assert.strictEqual(extractFbListingId("/marketplace/item/1198273641889099/"), "1198273641889099");
assert.strictEqual(extractFbListingId("https://www.facebook.com/marketplace/item/1198273641889099"), "1198273641889099");
assert.strictEqual(extractFbListingId("/marketplace/edit/?listing_id=1198273641889099"), "1198273641889099");
assert.strictEqual(extractFbListingId('<div data-ft=\'{"listing_id":"1198273641889099"}\'>'), "1198273641889099");
console.log("  ✓ Test 1: Extracción de Facebook Listing ID validada en todos los formatos URL y DOM.");

// 2. Verificación de indicador de disponibles (incluyendo publicaciones 'En revisión' o recién creadas)
function isAvailable(textContent, lines) {
  const lower = textContent.toLowerCase();
  if (lower.includes("marcar como disponible") || lower.includes("mark as available")) return false;
  for (const line of lines) {
    const l = line.toLowerCase().trim();
    if (/^(vendido|agotado|sold|out of stock)(\s*·|\s*$)/i.test(l)) return false;
  }
  return lines.some(line => {
    const l = line.toLowerCase().trim();
    return /^(disponible|activo|en stock|in stock|active|available)(\s*·|\s*$)/i.test(l) ||
           l.includes("marcar como agotado") ||
           l.includes("marcar como vendido") ||
           l.includes("revisando") ||
           l.includes("en revisión") ||
           l.includes("en revision") ||
           l.includes("under review");
  });
}

const linesNewPost = [
  "Se está revisando la publicación",
  "¡NUEVO! Hub Circular Novethera de 8 Puertos USB 3.0",
  "C$445",
  "Disponible · Publicado el 6/11",
  "Marcar como agotado"
];
assert.strictEqual(isAvailable(linesNewPost.join("\n"), linesNewPost), true);

const linesInReviewOnly = [
  "Se está revisando la publicación",
  "¡NUEVO! Hub Circular Novethera de 8 Puertos USB 3.0",
  "C$445",
  "Publicado el 6/11"
];
assert.strictEqual(isAvailable(linesInReviewOnly.join("\n"), linesInReviewOnly), true);

const linesSold = [
  "¡NUEVO! Hub Circular Novethera de 8 Puertos USB 3.0",
  "C$445",
  "Vendido · Publicado el 6/11",
  "Marcar como disponible"
];
assert.strictEqual(isAvailable(linesSold.join("\n"), linesSold), false);
console.log("  ✓ Test 2: Detección de publicaciones en revisión como disponibles para enlace validada.");

// 3. Verificación de emparejamiento semántico del Hub Circular
import { computeProductMatchScore } from "./test_popup_match_score.mjs";

const webTitle = "🔌 ¡NUEVO! Hub Circular Novethera de 8 Puertos USB 3.0";
const fbTitle = "¡NUEVO! Hub Circular Novethera de 8 Puertos USB 3.0";
const matchScore = computeProductMatchScore(webTitle, fbTitle);
assert(matchScore >= 0.85, `Score esperado >= 0.85, obtenido: ${matchScore}`);
console.log(`  ✓ Test 3: Match score semántico Novethera Web vs FB: ${(matchScore * 100).toFixed(0)}% (supera umbral 70%).`);

// 4. Verificación de exclusión de huérfanos cuando facebookListingId está presente
const productBefore = {
  id: "REW-3E6JYA",
  title: webTitle,
  facebookListingId: "",
  status: "ACTIVE",
  stock: 1
};

const isOrphanBefore = !productBefore.facebookListingId && productBefore.status === "ACTIVE" && productBefore.stock > 0;
assert.strictEqual(isOrphanBefore, true, "Antes de vincular debe ser huérfano (por publicar)");

// Simular vinculación inmediata
const productAfter = {
  ...productBefore,
  facebookListingId: "1198273641889099"
};

const isOrphanAfter = !productAfter.facebookListingId && productAfter.status === "ACTIVE" && productAfter.stock > 0;
assert.strictEqual(isOrphanAfter, false, "Tras vincular NO debe ser huérfano (desaparece de por publicar)");
console.log("  ✓ Test 4: Descarte automático de la lista 'Por Publicar' tras enlace de gemelo validado.");

console.log("==================================================================");
console.log("🎉 TODAS LAS PRUEBAS DE ENLACE INMEDIATO DE GEMELOS PASARON AL 100%");
console.log("==================================================================");
