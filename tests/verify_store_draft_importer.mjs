import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  detectStoreSource,
  getStoreLabel,
  normalizeStoreDraftPayload
} from "../extensions/marketplace-sync/store-scraper.js";
import { RewardModel } from "../js/models/RewardModel.js";
import { parseQuickDraftPaste } from "../js/utils/PriceNormalizer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// 1. Detección de fuentes
assert.equal(detectStoreSource("https://es.aliexpress.com/item/100500123.html"), "aliexpress");
assert.equal(detectStoreSource("https://www.temu.com/ni/product-123.html"), "temu");
assert.equal(detectStoreSource("https://www.amazon.com/dp/B001"), "web_store");
assert.equal(getStoreLabel("aliexpress"), "AliExpress");
assert.equal(getStoreLabel("temu"), "Temu");

// 2. Normalización de borrador AliExpress (upgrade HD, dedupe, filtro basura, precio plano)
const aliDraft = normalizeStoreDraftPayload(
  {
    title: "GameSir Nova Lite Control Inalámbrico - AliExpress",
    priceAmount: 29.99,
    priceCurrency: "USD",
    images: [
      "https://ae01.alicdn.com/kf/S12345.jpg_220x220q75.jpg_.avif",
      "https://ae01.alicdn.com/kf/S12345.jpg",
      "https://ae01.alicdn.com/kf/S67890.png_640x640.png_.webp",
      "https://ae01.alicdn.com/kf/icon-badge.svg"
    ],
    specs: ["Bluetooth 5.3", "Joysticks Hall Effect", "Bluetooth 5.3", "ab"]
  },
  "https://es.aliexpress.com/item/100500123.html",
  { id: "DRAFT-TEST01" }
);
assert.equal(aliDraft.id, "DRAFT-TEST01");
assert.equal(aliDraft.title, "GameSir Nova Lite Control Inalámbrico");
assert.equal(aliDraft.status, "PENDING_APPROVAL");
assert.equal(aliDraft.isDraft, true);
assert.equal(aliDraft.draftSource, "aliexpress");
assert.equal(aliDraft.priceUsd, 29.99);
assert.equal(aliDraft.priceNio, Math.round(29.99 * 37.0));
assert.equal(aliDraft.maxDiscountPct, 0);
assert.equal(aliDraft.pointsCost, 0);
assert.equal(aliDraft.cashToPayUsd, 29.99);
assert.deepEqual(aliDraft.images, [
  "https://ae01.alicdn.com/kf/S12345.jpg",
  "https://ae01.alicdn.com/kf/S67890.png"
]);
assert.ok(aliDraft.description.includes("• Bluetooth 5.3"));
assert.ok(aliDraft.description.includes("• Joysticks Hall Effect"));

// 3. Normalización de borrador Temu en Córdobas (NIO -> USD)
const temuDraft = normalizeStoreDraftPayload(
  {
    title: "Mini Ventilador Turbo | Temu",
    priceAmount: 740,
    priceCurrency: "NIO",
    isNio: true,
    images: ["https://img.kwcdn.com/product/abc/goods.jpeg?imageView2/2/w/800/q/70/format/avif"]
  },
  "https://www.temu.com/goods-123.html"
);
assert.equal(temuDraft.draftSource, "temu");
assert.equal(temuDraft.priceNio, 740);
assert.equal(temuDraft.priceUsd, 20);
assert.deepEqual(temuDraft.images, ["https://img.kwcdn.com/product/abc/goods.jpeg"]);

// 4. RewardModel oculta estrictamente borradores al cliente y preserva metadata
const draftModel = new RewardModel(aliDraft);
assert.equal(draftModel.isVisibleToCustomer(), false);
assert.equal(draftModel.isAvailable(), false);
assert.equal(draftModel.isDraft, true);
assert.equal(draftModel.draftSource, "aliexpress");
assert.equal(draftModel.sourceUrl, "https://es.aliexpress.com/item/100500123.html");
assert.equal(draftModel.pointsCost, 0);
assert.equal(draftModel.toJSON().isDraft, true);

// Al publicar como precio plano (ACTIVE, isDraft: false, 0% WP) sí es visible
const publishedModel = new RewardModel({ ...aliDraft, status: "ACTIVE", isDraft: false });
assert.equal(publishedModel.isVisibleToCustomer(), true);
assert.equal(publishedModel.maxDiscountPct, 0);
assert.equal(publishedModel.pointsCost, 0);

// 5. Verificar estructura mínima en popup.html y admin.html
const popupHtml = fs.readFileSync(path.join(root, "extensions/marketplace-sync/popup.html"), "utf8");
assert.ok(popupHtml.includes('id="btn-mode-facebook"'), "popup.html debe tener botón Facebook");
assert.ok(popupHtml.includes('id="btn-mode-store"'), "popup.html debe tener botón Tienda");
assert.ok(popupHtml.includes('id="btn-scan-store-product"'), "popup.html debe tener botón Escanear Tienda");

const adminHtml = fs.readFileSync(path.join(root, "admin.html"), "utf8");
assert.ok(adminHtml.includes('id="btn-disc-preset-0"'), "admin.html debe tener preset 0% Plano");
assert.ok(adminHtml.includes('id="btn-remove-excluded-images"'), "admin.html debe tener botón Quitar No Marcadas");
assert.ok(adminHtml.includes('id="btn-save-product-draft"'), "admin.html debe tener botón Guardar Borrador");

const batchJs = fs.readFileSync(path.join(root, "js/views/AdminInvoiceBatchView.js"), "utf8");
assert.ok(batchJs.includes("moveProductImage"), "AdminInvoiceBatchView debe soportar reordenamiento");
assert.ok(batchJs.includes("toggleProductImageKeep"), "AdminInvoiceBatchView debe soportar exclusión por foto");
assert.ok(!batchJs.includes("product.maxDiscountPct || 5"), "openEditProductModal no debe sobreescribir 0% con 5%");
assert.ok(batchJs.includes("applyQuickPasteDraft"), "AdminInvoiceBatchView debe exponer applyQuickPasteDraft");
assert.ok(batchJs.includes("cleanCatalogDescriptionWithMeta"), "AdminInvoiceBatchView debe conectar Pegar Borrador con IA (cleanCatalogDescriptionWithMeta)");

const groqServiceJs = fs.readFileSync(path.join(root, "js/services/GroqAiService.js"), "utf8");
assert.ok(groqServiceJs.includes("cleanCatalogDescriptionWithMeta"), "GroqAiService debe exportar cleanCatalogDescriptionWithMeta");

const groqCopyApiJs = fs.readFileSync(path.join(root, "api/groq-copy.js"), "utf8");
assert.ok(groqCopyApiJs.includes("Temu") && groqCopyApiJs.includes("AliExpress"), "api/groq-copy.js debe soportar limpieza de borradores Temu/AliExpress");

// 6. Pegado manual de borrador desde Admin (móvil/tablet sin extensión)
const quickPasted = parseQuickDraftPaste(`
  Mousepad Gamer XXL RGB - AliExpress
  https://es.aliexpress.com/item/100500999.html
  C$555
  https://ae01.alicdn.com/kf/S99999.jpg_220x220q75.jpg_.avif
  • Superficie microtexturizada
  • Base de goma antideslizante
`);
assert.equal(quickPasted.title, "Mousepad Gamer XXL RGB");
assert.equal(quickPasted.draftSource, "aliexpress");
assert.equal(quickPasted.priceNio, 555);
assert.equal(quickPasted.priceUsd, 15);
assert.equal(quickPasted.maxDiscountPct, 0);
assert.equal(quickPasted.pointsCost, 0);
assert.equal(quickPasted.isDraft, true);
assert.deepEqual(quickPasted.images, ["https://ae01.alicdn.com/kf/S99999.jpg"]);
assert.ok(adminHtml.includes('id="prod-quick-paste-input"'), "admin.html debe incluir bloque de pegado rápido");
assert.ok(adminHtml.includes('id="btn-quick-paste-draft"'), "admin.html debe incluir acceso rápido Pegar Borrador");

// 7. Regresiones Gate 2: transición borrador -> publicado e INCOMING en borrador
const publishedFromDraft = new RewardModel({
  id: "REW-PUB-01",
  title: "Teclado Publicado desde Borrador",
  rewardType: "PARTIAL_DISCOUNT",
  priceUsd: 20,
  maxDiscountPct: 0,
  pointsCost: 0,
  stock: 2,
  status: "ACTIVE",
  isDraft: false,
  draftSource: "aliexpress",
  syncSource: "extension_store_draft",
  imageUrl: "https://ae01.alicdn.com/kf/S12345.jpg"
});
assert.equal(publishedFromDraft.isDraft, false, "Producto publicado no debe seguir siendo isDraft");
assert.equal(publishedFromDraft.status, "ACTIVE");
assert.equal(publishedFromDraft.isVisibleToCustomer(), true, "Producto publicado desde borrador debe ser visible al cliente");
assert.equal(publishedFromDraft.isAvailable(), true, "Producto publicado desde borrador debe estar disponible");

const adminAppJs = fs.readFileSync(path.join(root, "js/admin-app.js"), "utf8");
assert.ok(!adminAppJs.includes("Boolean(p.isDraft || p.draftSource"), "admin-app no debe tratar draftSource histórico como borrador activo");
assert.ok(!batchJs.includes("Boolean(product.isDraft || product.draftSource"), "AdminInvoiceBatchView no debe tratar draftSource histórico como borrador activo");

const incomingDraft = new RewardModel({
  id: "REW-INC-DRAFT",
  title: "Preventa en Borrador",
  rewardType: "INCOMING",
  isIncoming: true,
  isDraft: true,
  status: "PENDING_APPROVAL",
  priceUsd: 40,
  stock: 1,
  estimatedArrival: new Date(Date.now() + 86400000).toISOString(),
  imageUrl: "https://img.kwcdn.com/product/open/test.jpg"
});
assert.equal(incomingDraft.status, "PENDING_APPROVAL", "INCOMING en borrador debe conservar PENDING_APPROVAL");
assert.equal(incomingDraft.isDraft, true);
assert.equal(incomingDraft.isVisibleToCustomer(), false, "INCOMING en borrador debe permanecer oculto al cliente");

console.log("PASS: store draft importer, flat price, and gallery controls verified.");
