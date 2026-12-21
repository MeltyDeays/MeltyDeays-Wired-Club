import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  detectStoreSource,
  getStoreLabel,
  cleanStoreTitle,
  extractOfficialBrand,
  normalizeStoreDraftPayload,
  extractStoreProductFromPage
} from "../extensions/marketplace-sync/store-scraper.js";
import { saveStoreDraft, upgradeImageUrlToMasterHd } from "../extensions/marketplace-sync/firebase-api.js";
import groqCopyHandler, * as groqCopyNs from "../api/groq-copy.js";
const {
  areAccessoriesEquivalent,
  deduplicateExtrasList,
  deduplicatePackageLines,
  ensurePackageSectionAndExtras
} = groqCopyNs;
import { setupTestEnvironment, DOMElement } from "./e2e/harness.mjs";
import searchProductImagesHandler from "../api/search-product-images.js";
import syncFacebookHandler from "../api/sync-facebook.js";
import {
  RewardModel,
  parseProductDescription,
  classifySpecLine,
  classifyProductSpecs,
  countProductSpecs,
  resolveSpecSectionTheme,
  stripSpecMarkdown
} from "../js/models/RewardModel.js";
import { parseQuickDraftPaste } from "../js/utils/PriceNormalizer.js";
import { cleanCatalogDescriptionWithMeta } from "../js/services/GroqAiService.js";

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
assert.equal(aliDraft.priceUsd, 0);
assert.equal(aliDraft.priceNio, 0);
assert.equal(aliDraft.sourcePriceUsd, 29.99);
assert.equal(aliDraft.sourcePriceNio, Math.round(29.99 * 37.0));
assert.equal(aliDraft.purchasePriceUsd, 0);
assert.equal(aliDraft.maxDiscountPct, 0);
assert.equal(aliDraft.pointsCost, 0);
assert.equal(aliDraft.cashToPayUsd, 0);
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
assert.equal(temuDraft.priceNio, 0);
assert.equal(temuDraft.priceUsd, 0);
assert.equal(temuDraft.sourcePriceNio, 740);
assert.equal(temuDraft.sourcePriceUsd, 20);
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

// 8. Regresión R1: Temu LEFINEE + limpieza de badges + marca oficial + galería estricta
const dirtyTemuTitle = "Sin cargos por importaciónAlmacén local - Entrega más rápida: 2 DÍAS HÁBILES Depiladora Láser IPL LEFINEE Sapphire Ice | Temu";
assert.equal(
  cleanStoreTitle(dirtyTemuTitle, "temu"),
  "Depiladora Láser IPL LEFINEE Sapphire Ice",
  "cleanStoreTitle debe eliminar badges pegados de importación/almacén/entrega/Temu"
);
assert.equal(
  extractOfficialBrand(["Vendido por Shop998811", "Tienda oficial de LEFINEE"], dirtyTemuTitle),
  "LEFINEE",
  "extractOfficialBrand debe extraer LEFINEE sin confundir con vendedor genérico"
);
assert.equal(
  extractOfficialBrand(["Temu", "Shop12345", "Vendido por SuperStore99"], "Producto genérico"),
  "",
  "extractOfficialBrand debe ignorar vendedores genéricos"
);

const lefineeNorm = normalizeStoreDraftPayload(
  {
    title: dirtyTemuTitle,
    brand: "Tienda oficial de LEFINEE",
    variant: "Blanco Hielo · 990K Flashes",
    priceAmount: 1480,
    priceCurrency: "NIO",
    isNio: true,
    images: [
      "https://img.kwcdn.com/product/lefinee-main.jpg?imageView2/2/w/800/q/70/format/webp",
      "https://img.kwcdn.com/product/avatar-icon.png"
    ],
    specs: ["Tecnología IPL Sapphire Ice", "5 niveles de intensidad"]
  },
  "https://www.temu.com/ni/lefinee-ipl.html",
  { id: "DRAFT-T2F508" }
);
assert.equal(lefineeNorm.title, "Depiladora Láser IPL LEFINEE Sapphire Ice");
assert.equal(lefineeNorm.detectedBrand, "LEFINEE");
assert.equal(lefineeNorm.variant, "Blanco Hielo · 990K Flashes");
assert.equal(lefineeNorm.priceNio, 0);
assert.equal(lefineeNorm.priceUsd, 0);
assert.equal(lefineeNorm.sourcePriceNio, 1480);
assert.equal(lefineeNorm.sourcePriceUsd, 40);
assert.deepEqual(lefineeNorm.images, ["https://img.kwcdn.com/product/lefinee-main.jpg"]);

// Prueba de función serializada extractStoreProductFromPage con mock mínimo de DOM (Temu LEFINEE)
{
  const makeEl = (tag, { id = "", className = "", attrs = {}, text = "", children = [], natW = 800, natH = 800 } = {}) => {
    const el = {
      tagName: tag.toUpperCase(),
      id,
      className,
      attrs: { ...attrs },
      textContent: text,
      children: [],
      parentElement: null,
      previousElementSibling: null,
      naturalWidth: natW,
      naturalHeight: natH,
      src: attrs.src || "",
      currentSrc: attrs.src || "",
      getAttribute(name) {
        if (name === "class") return this.className;
        if (name === "id") return this.id;
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      },
      getBoundingClientRect() { return { width: this.naturalWidth, height: this.naturalHeight }; },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      matches(sel) {
        return sel.split(",").map(s => s.trim()).some(part => {
          if (!part) return false;
          if (part.startsWith(":scope > ")) return false;
          const attrMatches = [...part.matchAll(/\[([^\]=*~^$]+)(?:\*=|"([^"]*)")?([*=~^$]*)"?([^"\]]*)"?\]/g)];
          const tagPart = part.replace(/\[[^\]]+\]/g, "").trim();
          const hasDescendant = /\s+/.test(tagPart);
          if (hasDescendant) {
            const parts = part.trim().split(/\s+/);
            if (!this.matches(parts[parts.length - 1])) return false;
            let p = this.parentElement;
            const ancestorSel = parts.slice(0, -1).join(" ");
            while (p) {
              if (p.matches(ancestorSel)) return true;
              p = p.parentElement;
            }
            return false;
          }
          if (tagPart && tagPart !== "*" && this.tagName.toLowerCase() !== tagPart.toLowerCase()) return false;
          for (const [, attr, , op, val] of attrMatches) {
            const actual = attr === "class" ? this.className : (this.getAttribute(attr) || "");
            if (part.includes(`"${attr}"`) && !val) continue;
            if (part.includes(`${attr}*=`) || part.includes(`${attr}*=`)) {
              const rawVal = part.match(new RegExp(`\\[${attr}\\*="([^"]+)"\\]`))?.[1] || val;
              if (!actual.toLowerCase().includes(rawVal.toLowerCase())) return false;
            } else if (part.includes(`${attr}=`)) {
              const rawVal = part.match(new RegExp(`\\[${attr}="([^"]+)"\\]`))?.[1] || val;
              if (actual !== rawVal) return false;
            } else if (!actual) {
              return false;
            }
          }
          return true;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node, directOnly = false) => {
          for (const ch of node.children) {
            if (directOnly) {
              if (sel.split(",").some(s => {
                const clean = s.trim().replace(/^:scope\s*>\s*/, "");
                if (clean.startsWith("div > ")) return false;
                return ch.matches(clean);
              })) out.push(ch);
            } else {
              if (ch.matches(sel)) out.push(ch);
              walk(ch, false);
            }
          }
        };
        walk(this, sel.includes(":scope >"));
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      }
    };
    let prev = null;
    for (const ch of children) {
      ch.parentElement = el;
      ch.previousElementSibling = prev;
      el.children.push(ch);
      prev = ch;
    }
    return el;
  };

  const h1 = makeEl("h1", { attrs: { "data-pl": "product-title" }, text: dirtyTemuTitle });
  const officialBadge = makeEl("span", { className: "mall-title", text: "Tienda oficial de LEFINEE" });
  const sellerNoise = makeEl("span", { className: "shop-name", text: "Vendido por Shop9988" });
  const skuBox = makeEl("div", {
    className: "sku-selector",
    children: [
      makeEl("button", { attrs: { "aria-checked": "true", "aria-label": "Blanco Hielo" }, text: "Blanco Hielo" }),
      makeEl("img", { attrs: { src: "https://img.kwcdn.com/product/lefinee-variant.jpg?imageView2/2/w/400" } })
    ]
  });
  const priceStrike = makeEl("del", { className: "origin-price", text: "C$ 3,700" });
  const priceReal = makeEl("span", { attrs: { "data-testid": "sale-price" }, text: "C$ 1,480" });
  const gallery = makeEl("div", {
    className: "product-gallery",
    children: [
      makeEl("img", { attrs: { src: "https://img.kwcdn.com/product/lefinee-1.jpg?imageView2/2/w/800" } }),
      makeEl("img", { attrs: { src: "https://img.kwcdn.com/product/lefinee-2.jpg" } })
    ]
  });
  const exploreSection = makeEl("section", {
    children: [
      makeEl("h2", { text: "Explora tus intereses" }),
      makeEl("div", { children: [makeEl("img", { attrs: { src: "https://img.kwcdn.com/decoy-explore.jpg" } })] })
    ]
  });
  const cartDrawer = makeEl("aside", {
    className: "mini-cart-drawer",
    children: [makeEl("img", { attrs: { src: "https://img.kwcdn.com/decoy-cart.jpg" } })]
  });
  const recommended = makeEl("div", {
    className: "recommend-grid",
    children: [makeEl("img", { attrs: { src: "https://img.kwcdn.com/decoy-recommended.jpg" } })]
  });
  const reviews = makeEl("div", {
    className: "review-list",
    children: [makeEl("img", { attrs: { src: "https://img.kwcdn.com/decoy-review.jpg" } })]
  });
  const header = makeEl("header", { children: [makeEl("img", { attrs: { src: "https://img.kwcdn.com/decoy-header.jpg" } })] });
  const footer = makeEl("footer", { children: [makeEl("img", { attrs: { src: "https://img.kwcdn.com/decoy-footer.jpg" } })] });
  const detailList = makeEl("ul", {
    className: "goods-detail",
    children: [
      makeEl("li", { text: "Tecnología de enfriamiento Sapphire Ice" }),
      makeEl("li", { text: "990,000 pulsos de luz IPL" })
    ]
  });
  const body = makeEl("body", {
    children: [header, h1, officialBadge, sellerNoise, skuBox, priceStrike, priceReal, gallery, detailList, exploreSection, cartDrawer, recommended, reviews, footer]
  });
  const mockDoc = {
    body,
    title: dirtyTemuTitle,
    querySelectorAll: (s) => body.querySelectorAll(s),
    querySelector: (s) => body.querySelector(s)
  };
  const mockLoc = { hostname: "www.temu.com", href: "https://www.temu.com/ni/lefinee-ipl.html" };
  const runExtracted = new Function("document", "location", "getComputedStyle", `return (${extractStoreProductFromPage.toString()})();`);
  const scraped = runExtracted(mockDoc, mockLoc, () => ({ textDecorationLine: "none" }));

  assert.equal(scraped.title, "Depiladora Láser IPL LEFINEE Sapphire Ice");
  assert.equal(scraped.detectedBrand, "LEFINEE");
  assert.equal(scraped.variant, "Blanco Hielo");
  assert.equal(scraped.priceAmount, 1480);
  assert.equal(scraped.isNio, true);
  assert.deepEqual(scraped.images, [
    "https://img.kwcdn.com/product/lefinee-1.jpg",
    "https://img.kwcdn.com/product/lefinee-2.jpg",
    "https://img.kwcdn.com/product/lefinee-variant.jpg"
  ], "Galería debe incluir solo fotos del producto/variante y excluir Explora tus intereses, carrito, recomendados, reseñas, header y footer");

  // D6 Regresión: extractOfficialBrand prioriza tienda oficial sobre vendedor y recorta sufijos UI
  assert.equal(
    extractOfficialBrand(["Velsa", "Tienda oficial de LEFINEE"], ""),
    "LEFINEE",
    "D6: extractOfficialBrand debe priorizar Tienda oficial de LEFINEE sobre Velsa"
  );
  assert.equal(
    extractOfficialBrand(["Tienda oficial de LEFINEE Seguir"], ""),
    "LEFINEE",
    "D6: extractOfficialBrand debe recortar sufijo UI Seguir"
  );

  // D6 Regresión: DOM realista con line-through en ancestro, spans hermanos promo/PayPal y >250 nodos antes de la marca oficial
  const noiseSpans = Array.from({ length: 280 }, (_, idx) => makeEl("span", { text: `Badge ${idx}` }));
  const realPriceParent = makeEl("div", {
    className: "price-box",
    children: [makeEl("span", { className: "price", text: "ÚLTIMO DÍA Est. $29.97" })]
  });
  const strikeAncestor = makeEl("div", {
    attrs: { style: "text-decoration-line: line-through" },
    children: [makeEl("span", { className: "price-x", text: "$160.50" })]
  });
  const dtoGroup = makeEl("div", {
    children: [makeEl("span", { className: "price-x", text: "$129.86" }), makeEl("span", { text: "DE DTO." })]
  });
  const paypalGroup = makeEl("div", {
    children: [makeEl("span", { text: "Paga" }), makeEl("span", { className: "price-x", text: "$7.49" }), makeEl("span", { text: "hoy PayPal" })]
  });
  const promoGroup = makeEl("div", {
    children: [makeEl("span", { className: "price-x", text: "$34.11" }), makeEl("span", { text: "antes de las promociones y el crédito" })]
  });
  const realisticBody = makeEl("body", {
    children: [
      makeEl("h1", { attrs: { "data-pl": "product-title" }, text: dirtyTemuTitle }),
      ...noiseSpans,
      makeEl("span", { className: "shop-name", text: "Velsa" }),
      makeEl("span", { text: "Tienda oficial de LEFINEE Seguir" }),
      strikeAncestor,
      dtoGroup,
      paypalGroup,
      promoGroup,
      realPriceParent,
      gallery
    ]
  });
  const realisticDoc = {
    body: realisticBody,
    title: dirtyTemuTitle,
    querySelectorAll: (s) => realisticBody.querySelectorAll(s),
    querySelector: (s) => realisticBody.querySelector(s)
  };
  const realisticScraped = runExtracted(realisticDoc, mockLoc, (el) => {
    const st = el?.getAttribute?.("style") || "";
    return { textDecorationLine: st.includes("line-through") ? "line-through" : "none" };
  });
  assert.equal(realisticScraped.detectedBrand, "LEFINEE", "D6: debe detectar LEFINEE tras >250 nodos y recortar Seguir");
  assert.equal(realisticScraped.priceAmount, 29.97, "D6: debe ignorar line-through en ancestro y spans hermanos de DE DTO./PayPal/promociones");
}

// 9. Regresión R2: api/groq-copy.js (clean-catalog-description + combine-combo-descriptions) y cola COMBO en extensión
{
  const prevEnv = {
    GROQ_API_KEYS: process.env.GROQ_API_KEYS,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEYS: process.env.OPENROUTER_API_KEYS,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY
  };
  delete process.env.GROQ_API_KEYS;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEYS;
  delete process.env.OPENROUTER_API_KEY;

  const invokeGroq = async (body) => {
    let statusCode = 0;
    let payload = null;
    const res = {
      setHeader: () => {},
      status: (code) => {
        statusCode = code;
        return { json: (d) => { payload = d; }, end: () => {} };
      }
    };
    await groqCopyHandler({ method: "POST", body }, res);
    return { statusCode, payload };
  };

  try {
    const cleanOut = await invokeGroq({
      action: "clean-catalog-description",
      title: "Sin cargos por importación Depiladora Láser IPL Sapphire Ice | Temu",
      brand: "Tienda oficial de LEFINEE",
      variant: "Blanco Hielo",
      description: "Sin cargos por importación\nEnvío gratis\nTecnología IPL Sapphire Ice\n990,000 pulsos de luz"
    });
    assert.equal(cleanOut.statusCode, 200);
    assert.ok(cleanOut.payload.suggestedTitle.includes("LEFINEE"), "suggestedTitle debe incluir marca LEFINEE");
    assert.ok(!/sin cargos por importaci[oó]n|temu/i.test(cleanOut.payload.suggestedTitle), "suggestedTitle sin badges de envío/tienda");
    assert.equal(cleanOut.payload.detectedBrand, "LEFINEE");
    assert.ok(cleanOut.payload.catalogDescription.includes("• "), "catalogDescription debe mantener formato con viñetas");
    assert.ok(!/sin cargos por importaci[oó]n|env[ií]o gratis/i.test(cleanOut.payload.catalogDescription), "catalogDescription sin ruido de envíos");

    const comboOut = await invokeGroq({
      action: "combine-combo-descriptions",
      title: "Combo Cuidado Personal LEFINEE",
      comboItems: [
        { title: "Depiladora Láser IPL LEFINEE", brand: "LEFINEE", variant: "Blanco", description: "Sistema IPL con enfriamiento" },
        { title: "Gel Conductor IPL 250ml", brand: "LEFINEE", variant: "Neutro", description: "Gel refrescante para sesiones IPL" }
      ]
    });
    assert.equal(comboOut.statusCode, 200);
    assert.ok(typeof comboOut.payload.combinedDescription === "string" && comboOut.payload.combinedDescription.length > 20);
  } finally {
    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  }
}

const comboNorm = normalizeStoreDraftPayload(
  {
    title: "Combo Depilación IPL LEFINEE",
    rewardType: "COMBO",
    comboData: {
      promoPriceUsd: 45,
      items: [
        { id: "it-1", title: "Depiladora Láser IPL LEFINEE | Temu", brand: "LEFINEE", variant: "Blanco", priceUsd: 40, imageUrl: "https://img.kwcdn.com/lefinee.jpg?imageView2/2/w/400" },
        { id: "it-2", title: "Gel Conductor IPL - AliExpress", brand: "LEFINEE", variant: "250ml", priceUsd: 8, imageUrl: "https://ae01.alicdn.com/kf/gel.jpg_220x220.jpg_.avif" }
      ]
    }
  },
  "https://www.temu.com/ni/combo-ipl.html",
  { id: "DRAFT-COMBO1" }
);
assert.equal(comboNorm.rewardType, "COMBO");
assert.equal(comboNorm.isCombo, true);
assert.equal(comboNorm.isDraft, true);
assert.equal(comboNorm.status, "PENDING_APPROVAL");
assert.equal(comboNorm.comboData.items.length, 2);
assert.deepEqual(comboNorm.images, ["https://img.kwcdn.com/lefinee.jpg", "https://ae01.alicdn.com/kf/gel.jpg"]);

// Validar saveStoreDraft para COMBO con mock de fetch
{
  const origFetch = globalThis.fetch;
  let capturedBody = null;
  globalThis.fetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ name: "projects/test/documents/dev_rewards_catalog/DRAFT-COMBO1" }) };
  };
  try {
    const savedCombo = await saveStoreDraft({ ...comboNorm, sourcePriceUsd: 34.11, purchasePriceUsd: 29.97, detectedBrand: "LEFINEE", variant: "Blanco" }, "dev_rewards_catalog");
    assert.equal(savedCombo.rewardType, "COMBO");
    assert.equal(savedCombo.isCombo, true);
    assert.equal(capturedBody.fields.rewardType.stringValue, "COMBO");
    assert.equal(capturedBody.fields.isDraft.booleanValue, true);
    assert.equal(capturedBody.fields.status.stringValue, "PENDING_APPROVAL");
    assert.equal(capturedBody.fields.sourcePriceUsd.doubleValue, 34.11);
    assert.equal(capturedBody.fields.purchasePriceUsd.doubleValue, 29.97);
    assert.equal(capturedBody.fields.comboData.mapValue.fields.items.arrayValue.values.length, 2);
    assert.equal(capturedBody.fields.detectedBrand.stringValue, "LEFINEE");
    assert.equal(capturedBody.fields.variant.stringValue, "Blanco");
  } finally {
    globalThis.fetch = origFetch;
  }
}

const popupJs = fs.readFileSync(path.join(root, "extensions/marketplace-sync/popup.js"), "utf8");
const backgroundJs = fs.readFileSync(path.join(root, "extensions/marketplace-sync/background.js"), "utf8");
assert.ok(popupHtml.includes('id="btn-add-to-combo-queue"'), "popup.html debe tener botón Agregar a Cola de Combo");
assert.ok(popupHtml.includes('id="btn-create-combo-draft"'), "popup.html debe tener botón Crear Borrador COMBO");
assert.ok(popupHtml.includes('id="store-combo-queue-list"'), "popup.html debe tener lista de cola de combo");
assert.ok(popupJs.includes("storeComboQueue"), "popup.js debe persistir storeComboQueue");
assert.ok(popupJs.includes("SAVE_STORE_COMBO_DRAFT_TO_FIRESTORE"), "popup.js debe enviar SAVE_STORE_COMBO_DRAFT_TO_FIRESTORE");
assert.ok(backgroundJs.includes("SAVE_STORE_COMBO_DRAFT_TO_FIRESTORE"), "background.js debe manejar SAVE_STORE_COMBO_DRAFT_TO_FIRESTORE");
assert.ok((popupJs.match(/world:\s*"MAIN"/g) || []).length >= 2, "popup.js debe ejecutar extractStoreProductFromPage en world: MAIN en ambos escaneos");

// Regresión: Temu window.rawData hidratado extrae todas las fotos, marca LEFINEE, precio en centavos, specs limpias y sin variante de carrusel
{
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origWin = globalThis.window;
  const fakeDoc = {
    title: "Depiladora IPL | Temu",
    body: {},
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes("sku") || sel.includes("radiogroup")) {
        return [{
          closest: () => null,
          querySelectorAll: () => [{
            getAttribute: (k) => k === "aria-label" ? "Imagen del producto 1 de 13" : null,
            querySelector: () => null,
            textContent: ""
          }]
        }];
      }
      return [];
    }
  };
  globalThis.document = fakeDoc;
  globalThis.location = { hostname: "www.temu.com", href: "https://www.temu.com/ni/lefinee-ipl.html" };
  globalThis.window = {
    innerWidth: 1440,
    rawData: {
      store: {
        initDataObj: {
          mall: { mallName: "Velsa" },
          goods: {
            goodsName: "Sin cargos por importación Depiladora IPL LEFINEE Sapphire Ice 999,900 pulsos",
            minOnSalePrice: 3411,
            currency: "USD",
            gallery: [
              { url: "https://img.kwcdn.com/product/lefinee-1.jpg?imageView2/2/w/800" },
              { url: "https://img.kwcdn.com/product/lefinee-2.jpg" },
              { url: "https://img.kwcdn.com/product/lefinee-3.jpg" },
              { url: "https://img.kwcdn.com/product/lefinee-video.mp4", type: 2 },
              { url: "https://img.kwcdn.com/product/lefinee-4.jpg" }
            ],
            goodsProperty: [
              { key: "Marca", values: ["LEFINEE"] },
              { key: "Pulsos", values: ["999,900"] },
              { key: "Nota", values: ["Shop this item at the lowest price at Temu"] }
            ]
          },
          sku: [{ thumbUrl: "https://img.kwcdn.com/product/lefinee-sku1.jpg", normalPrice: 3411 }]
        }
      }
    }
  };
  try {
    const out = extractStoreProductFromPage();
    assert.equal(out.detectedBrand, "LEFINEE");
    assert.equal(out.priceAmount, 34.11);
    assert.equal(out.priceCurrency, "USD");
    assert.equal(out.images.length, 5, "debe incluir 4 fotos de galería + 1 SKU y excluir el video .mp4");
    assert.ok(!out.images.some(u => u.includes(".mp4")));
    assert.notEqual(out.variant, "Imagen del producto 1 de 13");
    assert.equal(out.variant, "");
    assert.ok(out.specs.some(s => s.includes("Pulsos: 999,900")));
    assert.ok(!out.specs.some(s => /at the lowest price at temu/i.test(s)));
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.window = origWin;
  }
}

// Regresión: DOM fallback sin H1 extrae solo miniaturas [aria-label*="Imagen del producto"] e ignora marcas/fotos en "Explora tus intereses"
{
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origWin = globalThis.window;
  const makeThumb = (i) => ({
    tagName: "IMG",
    src: `https://img.kwcdn.com/product/thumb-${i}.jpg`,
    currentSrc: `https://img.kwcdn.com/product/thumb-${i}.jpg`,
    naturalWidth: 100,
    naturalHeight: 100,
    parentElement: null,
    closest: () => null,
    getAttribute: (k) => (k === "aria-label" || k === "alt") ? `Imagen del producto ${i} de 4` : null,
    getBoundingClientRect: () => ({ top: 200 + i * 70, left: 60, width: 64, height: 64 })
  });
  const thumbs = [1, 2, 3, 4].map(makeThumb);
  const interestImg = {
    tagName: "IMG",
    src: "https://img.kwcdn.com/product/other-gupup.jpg",
    currentSrc: "https://img.kwcdn.com/product/other-gupup.jpg",
    naturalWidth: 300,
    naturalHeight: 300,
    parentElement: null,
    closest: (sel) => sel && (sel.includes("interest") || sel.includes("recommend")) ? {} : null,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ top: 1400, left: 100, width: 220, height: 220 })
  };
  const interestBrands = [
    {
      textContent: "Marca: GUPUP",
      children: [],
      closest: (sel) => sel && sel.includes("interest") ? {} : null,
      getBoundingClientRect: () => ({ top: 1450, left: 100, width: 120, height: 20 })
    },
    {
      textContent: "Marca: PANCERKA",
      children: [],
      closest: () => null,
      getBoundingClientRect: () => ({ top: 1550, left: 100, width: 120, height: 20 })
    }
  ];
  globalThis.document = {
    title: "Depiladora IPL",
    body: {},
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes("Imagen del producto")) return thumbs;
      if (sel === "img") return [...thumbs, interestImg];
      if (sel.includes("brand")) return interestBrands;
      return [];
    }
  };
  globalThis.location = { hostname: "www.temu.com", href: "https://www.temu.com/ni/depiladora.html" };
  globalThis.window = { innerWidth: 1440 };
  try {
    const out = extractStoreProductFromPage();
    assert.deepEqual(out.images, [1, 2, 3, 4].map(i => `https://img.kwcdn.com/product/thumb-${i}.jpg`));
    assert.notEqual(out.detectedBrand, "GUPUP");
    assert.notEqual(out.detectedBrand, "PANCERKA");
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.window = origWin;
  }
}

// Regresión UI: galería del modal de aprobación está arriba de moldes/búsqueda web y textarea tiene scroll interno
{
  const adminHtml = fs.readFileSync(path.join(root, "admin.html"), "utf8");
  const adminCss = fs.readFileSync(path.join(root, "css/admin.css"), "utf8");
  const idxGrid = adminHtml.indexOf('id="approval-images-grid"');
  const idxLens = adminHtml.indexOf('id="approval-lens-molds-container"');
  const idxWeb = adminHtml.indexOf('id="approval-web-search-box"');
  assert.ok(idxGrid > 0 && idxLens > 0 && idxWeb > 0, "admin.html debe conservar los IDs del modal de aprobación");
  assert.ok(idxGrid < idxLens && idxGrid < idxWeb, "La galería de fotos reales debe aparecer arriba de Google Lens y búsqueda web");
  assert.ok(adminHtml.includes("Importar rápido desde celular/tablet (sin extensión)"), "admin.html debe aclarar el bloque de importación móvil");
  assert.ok(/#prod-desc,\s*#approval-product-desc-input\s*\{[^}]*overflow-y:\s*auto\s*!important/i.test(adminCss), "css/admin.css debe forzar scroll interno en #prod-desc y #approval-product-desc-input");
}

// 10. Regresión Bug 1 (Temu): galería vertical con scroll + swatches SKU derecha (<img> y background-image) + og:image/ld+json + exclusión de secciones inferiores
{
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origWin = globalThis.window;
  const origFetch = globalThis.fetch;

  const makeTemuEl = (tag, { id = "", className = "", attrs = {}, text = "", children = [], natW = 800, natH = 800, rect = null } = {}) => {
    const computedRect = rect
      ? {
          top: rect.top ?? 0,
          left: rect.left ?? 0,
          width: rect.width ?? natW,
          height: rect.height ?? natH,
          right: rect.right ?? ((rect.left ?? 0) + (rect.width ?? natW)),
          bottom: rect.bottom ?? ((rect.top ?? 0) + (rect.height ?? natH))
        }
      : { top: 0, left: 0, width: natW, height: natH, right: natW, bottom: natH };

    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id,
      className,
      attrs: { ...attrs },
      textContent: text,
      children: [],
      parentElement: null,
      previousElementSibling: null,
      naturalWidth: natW,
      naturalHeight: natH,
      src: attrs.src || "",
      currentSrc: attrs.src || "",
      getAttribute(name) {
        if (name === "class") return this.className;
        if (name === "id") return this.id;
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      },
      getBoundingClientRect() { return computedRect; },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      matches(sel) {
        return sel.split(",").map(s => s.trim()).some(part => {
          if (!part) return false;
          if (part.startsWith(":scope > ")) return false;
          const attrMatches = [...part.matchAll(/\[([^\]=*~^$]+)(?:\*=|"([^"]*)")?([*=~^$]*)"?([^"\]]*)"?\]/g)];
          const tagPart = part.replace(/\[[^\]]+\]/g, "").trim();
          if (/\s+/.test(tagPart)) {
            const parts = part.trim().split(/\s+/);
            if (!this.matches(parts[parts.length - 1])) return false;
            let p = this.parentElement;
            const ancestorSel = parts.slice(0, -1).join(" ");
            while (p) {
              if (p.matches(ancestorSel)) return true;
              p = p.parentElement;
            }
            return false;
          }
          if (tagPart && tagPart !== "*" && this.tagName.toLowerCase() !== tagPart.toLowerCase()) return false;
          for (const [, attr, , , val] of attrMatches) {
            const actual = attr === "class" ? this.className : (this.getAttribute(attr) || "");
            if (part.includes(`"${attr}"`) && !val) continue;
            if (part.includes(`${attr}*=`)) {
              const rawVal = part.match(new RegExp(`\\[${attr}\\*="([^"]+)"\\]`))?.[1] || val;
              if (!actual.toLowerCase().includes(rawVal.toLowerCase())) return false;
            } else if (part.includes(`${attr}=`)) {
              const rawVal = part.match(new RegExp(`\\[${attr}="([^"]+)"\\]`))?.[1] || val;
              if (actual !== rawVal) return false;
            } else if (!actual) {
              return false;
            }
          }
          return true;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node, directOnly = false) => {
          for (const ch of node.children) {
            if (directOnly) {
              if (sel.split(",").some(s => {
                const clean = s.trim().replace(/^:scope\s*>\s*/, "");
                if (clean.startsWith("div > ")) return false;
                return ch.matches(clean);
              })) out.push(ch);
            } else {
              if (ch.matches(sel)) out.push(ch);
              walk(ch, false);
            }
          }
        };
        walk(this, sel.includes(":scope >"));
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      }
    };
    let prev = null;
    for (const ch of children) {
      ch.parentElement = el;
      ch.previousElementSibling = prev;
      el.children.push(ch);
      prev = ch;
    }
    return el;
  };

  // Fixture 10a: Temu con og:image + ld+json (1 foto), clases ofuscadas, tira vertical con scroll (rect.top < 50),
  // swatches SKU a la derecha (rect.left >= vw*0.75, 32x32, <img> + background-image), H1 en columna hermana y secciones inferiores excluidas
  const ldJsonScript = makeTemuEl("script", {
    attrs: { type: "application/ld+json" },
    text: JSON.stringify({
      "@type": "Product",
      name: "Audífonos Gamer Inalámbricos Temu X90",
      image: ["https://img.kwcdn.com/product/open/temu-x90-hero-og.jpg?imageView2/2/w/800/q/70"],
      offers: { price: "925", priceCurrency: "NIO" }
    })
  });
  const ogImageMeta = makeTemuEl("meta", {
    attrs: {
      property: "og:image",
      content: "https://img.kwcdn.com/product/open/temu-x90-hero-og.jpg?imageView2/2/w/800/q/70"
    }
  });
  const ogTitleMeta = makeTemuEl("meta", {
    attrs: {
      property: "og:title",
      content: "Sin cargos por importación Audífonos Gamer Inalámbricos Temu X90 | Temu"
    }
  });

  // Tira vertical izquierda (clases ofuscadas, algunas miniaturas scrolleadas con top < 50)
  const leftVerticalStrip = makeTemuEl("div", {
    className: "_3f8a1b _9c0d2e",
    rect: { top: -80, left: 40, width: 64, height: 420 },
    children: [
      makeTemuEl("img", {
        className: "_img_a1",
        attrs: { src: "https://img.kwcdn.com/product/open/temu-x90-thumb-1-scrolled.jpg?imageView2/2/w/120/q/70" },
        natW: 120,
        natH: 120,
        rect: { top: -60, left: 44, width: 56, height: 56 }
      }),
      makeTemuEl("img", {
        className: "_img_a2",
        attrs: { src: "https://img.kwcdn.com/product/open/temu-x90-thumb-2-top.jpg?imageMogr2/thumbnail/120x120" },
        natW: 120,
        natH: 120,
        rect: { top: 20, left: 44, width: 56, height: 56 }
      }),
      makeTemuEl("img", {
        className: "_img_a3",
        attrs: { "data-src": "https://img.kwcdn.com/product/open/temu-x90-thumb-3.jpg?imageView2/2/w/180" },
        natW: 180,
        natH: 180,
        rect: { top: 120, left: 44, width: 56, height: 56 }
      }),
      makeTemuEl("img", {
        className: "_img_a4",
        attrs: { src: "https://img.kwcdn.com/product/open/temu-x90-thumb-4.jpg?imageMogr2/format/webp" },
        natW: 180,
        natH: 180,
        rect: { top: 200, left: 44, width: 56, height: 56 }
      })
    ]
  });

  const heroMainImg = makeTemuEl("img", {
    className: "_hero_x7z",
    attrs: { src: "https://img.kwcdn.com/product/open/temu-x90-hero-og.jpg?imageView2/2/w/800/q/70" },
    natW: 800,
    natH: 800,
    rect: { top: 100, left: 130, width: 520, height: 520 }
  });

  const galleryCol = makeTemuEl("div", {
    className: "_col_left_obf",
    rect: { top: 80, left: 30, width: 650, height: 580 },
    children: [leftVerticalStrip, heroMainImg]
  });

  // Columna derecha (rect.left >= 1440 * 0.75 = 1080) con H1 hermano y swatches SKU compactos 32x32 (<img> + background-image)
  const siblingTitleH1 = makeTemuEl("h1", {
    className: "_title_obf",
    text: "Audífonos Gamer Inalámbricos Temu X90",
    rect: { top: 110, left: 720, width: 640, height: 60 }
  });

  const skuSwatchesRightCol = makeTemuEl("div", {
    className: "_sku_wrap_obf",
    attrs: { role: "radiogroup" },
    rect: { top: 280, left: 1120, width: 240, height: 90 },
    children: [
      makeTemuEl("button", {
        className: "_sw_btn",
        attrs: { "aria-checked": "true", "aria-label": "Negro Obsidiana" },
        rect: { top: 290, left: 1120, width: 32, height: 32 },
        children: [
          makeTemuEl("img", {
            className: "_sw_img",
            attrs: { src: "https://img.kwcdn.com/product/open/temu-x90-sku-negro.jpg?imageView2/2/w/100" },
            natW: 32,
            natH: 32,
            rect: { top: 290, left: 1120, width: 32, height: 32 }
          })
        ]
      }),
      makeTemuEl("div", {
        className: "_sw_bg",
        attrs: {
          role: "radio",
          style: "background-image: url('https://img.kwcdn.com/product/open/temu-x90-sku-blanco.jpg?imageMogr2/thumbnail/64x64')"
        },
        natW: 32,
        natH: 32,
        rect: { top: 290, left: 1164, width: 32, height: 32 }
      }),
      makeTemuEl("div", {
        className: "_sw_bg_2",
        attrs: {
          role: "radio",
          style: 'background-image: url("https://img.kwcdn.com/product/open/temu-x90-sku-rojo.png?imageView2/2/w/80/format/avif")'
        },
        natW: 32,
        natH: 32,
        rect: { top: 290, left: 1208, width: 32, height: 32 }
      })
    ]
  });

  const rightCol = makeTemuEl("div", {
    className: "_col_right_obf",
    rect: { top: 90, left: 700, width: 680, height: 500 },
    children: [
      siblingTitleH1,
      makeTemuEl("span", { className: "_p_obf", text: "C$ 925", rect: { top: 200, left: 720, width: 120, height: 30 } }),
      skuSwatchesRightCol
    ]
  });

  // Secciones inferiores dentro del mismo ancestro a nivel de página
  const exploreBlock = makeTemuEl("div", {
    className: "_sec_obf_1",
    rect: { top: 1250, left: 40, width: 1300, height: 400 },
    children: [
      makeTemuEl("h2", { text: "Explora tus intereses", rect: { top: 1250, left: 40, width: 400, height: 40 } }),
      makeTemuEl("img", {
        attrs: { src: "https://img.kwcdn.com/product/open/decoy-explore-99.jpg?imageView2/2/w/400" },
        natW: 300,
        natH: 300,
        rect: { top: 1320, left: 60, width: 220, height: 220 }
      })
    ]
  });
  const relatedBlock = makeTemuEl("div", {
    className: "_sec_obf_2",
    rect: { top: 1700, left: 40, width: 1300, height: 400 },
    children: [
      makeTemuEl("h2", { text: "Productos relacionados", rect: { top: 1700, left: 40, width: 400, height: 40 } }),
      makeTemuEl("img", {
        attrs: { src: "https://img.kwcdn.com/product/open/decoy-related-88.jpg" },
        natW: 300,
        natH: 300,
        rect: { top: 1760, left: 60, width: 220, height: 220 }
      })
    ]
  });
  const reviewsBlock = makeTemuEl("div", {
    className: "_sec_obf_3",
    rect: { top: 2150, left: 40, width: 1300, height: 300 },
    children: [
      makeTemuEl("h3", { text: "Reseñas", rect: { top: 2150, left: 40, width: 300, height: 36 } }),
      makeTemuEl("img", {
        attrs: { src: "https://img.kwcdn.com/product/open/decoy-review-77.jpg" },
        natW: 160,
        natH: 160,
        rect: { top: 2210, left: 60, width: 120, height: 120 }
      })
    ]
  });

  const pageShell = makeTemuEl("div", {
    className: "_page_shell_obf",
    rect: { top: 0, left: 0, width: 1400, height: 2500 },
    children: [
      makeTemuEl("div", {
        className: "_top_product_grid",
        rect: { top: 80, left: 30, width: 1360, height: 600 },
        children: [galleryCol, rightCol]
      }),
      exploreBlock,
      relatedBlock,
      reviewsBlock
    ]
  });

  const temuBody = makeTemuEl("body", {
    children: [ldJsonScript, ogImageMeta, ogTitleMeta, pageShell]
  });

  globalThis.document = {
    title: "Audífonos Gamer Inalámbricos Temu X90 | Temu",
    body: temuBody,
    querySelectorAll: (s) => temuBody.querySelectorAll(s),
    querySelector: (s) => temuBody.querySelector(s)
  };
  globalThis.location = {
    hostname: "www.temu.com",
    href: "https://www.temu.com/ni/audifonos-gamer-x90-g-601099.html"
  };
  globalThis.window = { innerWidth: 1440 };

  try {
    const rawProduct = extractStoreProductFromPage();
    const expectedTemuGalleryAndSkus = [
      "https://img.kwcdn.com/product/open/temu-x90-hero-og.jpg",
      "https://img.kwcdn.com/product/open/temu-x90-thumb-1-scrolled.jpg",
      "https://img.kwcdn.com/product/open/temu-x90-thumb-2-top.jpg",
      "https://img.kwcdn.com/product/open/temu-x90-thumb-3.jpg",
      "https://img.kwcdn.com/product/open/temu-x90-thumb-4.jpg",
      "https://img.kwcdn.com/product/open/temu-x90-sku-negro.jpg",
      "https://img.kwcdn.com/product/open/temu-x90-sku-blanco.jpg",
      "https://img.kwcdn.com/product/open/temu-x90-sku-rojo.png"
    ];

    assert.equal(rawProduct.images.length, expectedTemuGalleryAndSkus.length, "Temu debe extraer hero + 4 miniaturas verticales (incluyendo scroll top < 50) + 3 swatches SKU derecha sin truncar a 1 ni 3");
    for (const expectedImg of expectedTemuGalleryAndSkus) {
      assert.ok(rawProduct.images.includes(expectedImg), `Falta imagen esperada en HD maestro: ${expectedImg}`);
    }
    assert.ok(!rawProduct.images.some(u => /imageView2|imageMogr2/i.test(u)), "Ninguna URL debe conservar query params ?imageView2 o ?imageMogr2");
    assert.ok(!rawProduct.images.some(u => /decoy-(explore|related|review)/i.test(u)), "Debe excluir imágenes de Explora tus intereses, Productos relacionados y Reseñas");

    // Flujo sin titleNode (null): page-level ancestor compartido no debe rechazar galería/SKU
    const noTitleBody = makeTemuEl("body", {
      children: [ldJsonScript, ogImageMeta, makeTemuEl("div", {
        className: "_page_shell_no_h1",
        children: [galleryCol, skuSwatchesRightCol, exploreBlock, relatedBlock, reviewsBlock]
      })]
    });
    globalThis.document = {
      title: "Audífonos Gamer Inalámbricos Temu X90 | Temu",
      body: noTitleBody,
      querySelectorAll: (s) => noTitleBody.querySelectorAll(s),
      querySelector: (s) => noTitleBody.querySelector(s)
    };
    const rawWithoutTitleNode = extractStoreProductFromPage();
    assert.equal(rawWithoutTitleNode.images.length, expectedTemuGalleryAndSkus.length, "Sin titleNode en DOM tampoco debe truncar galería/SKU ni incluir relacionados");
    assert.ok(!rawWithoutTitleNode.images.some(u => /decoy-(explore|related|review)/i.test(u)));

    // Flujo extremo-a-extremo: rawProduct -> normalizeStoreDraftPayload -> saveStoreDraft (con fetch mock)
    const normalizedTemu = normalizeStoreDraftPayload(rawProduct, globalThis.location.href, { id: "DRAFT-TEMU-GALLERY" });
    assert.deepEqual(normalizedTemu.images, rawProduct.images, "normalizeStoreDraftPayload debe preservar el arreglo completo de imágenes Temu");

    let capturedFirestoreFields = null;
    globalThis.fetch = async (_url, opts) => {
      capturedFirestoreFields = JSON.parse(opts.body).fields;
      return { ok: true, json: async () => ({ name: "projects/test/documents/dev_rewards_catalog/DRAFT-TEMU-GALLERY" }) };
    };
    const savedTemuDraft = await saveStoreDraft(normalizedTemu, "dev_rewards_catalog");
    assert.deepEqual(savedTemuDraft.images, rawProduct.images, "saveStoreDraft debe retornar el arreglo completo de imágenes HD");
    assert.deepEqual(
      capturedFirestoreFields.images.arrayValue.values.map(v => v.stringValue),
      rawProduct.images,
      "Payload REST hacia Firestore debe conservar todas las imágenes de galería y SKU"
    );

    // Invariantes popup.js y background.js (SAVE_STORE_DRAFT_TO_FIRESTORE y storeComboQueue)
    assert.ok(popupJs.includes("action: \"SAVE_STORE_DRAFT_TO_FIRESTORE\"") && popupJs.includes("rawProduct"), "popup.js debe enviar rawProduct íntegro en SAVE_STORE_DRAFT_TO_FIRESTORE");
    assert.ok(popupJs.includes("images: normalized.images"), "popup.js debe preservar normalized.images en storeComboQueue");
    assert.ok(backgroundJs.includes("request.rawProduct") && backgroundJs.includes("saveStoreDraft(draft, col)") && backgroundJs.includes("imageCount: saved.images.length"), "background.js debe preservar imágenes completas en SAVE_STORE_DRAFT_TO_FIRESTORE");
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.window = origWin;
    globalThis.fetch = origFetch;
  }
}

// Regresión: anidamiento alternativo window.rawData (store.goods.topGallery + skuList[].specs[].hdThumbUrl) y fallback <script> inline
{
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origWin = globalThis.window;

  globalThis.document = {
    title: "Depiladora IPL LEFINEE",
    body: {},
    querySelector: () => null,
    querySelectorAll: () => []
  };
  globalThis.location = { hostname: "www.temu.com", href: "https://www.temu.com/ni/lefinee-alt.html" };
  globalThis.window = {
    innerWidth: 1440,
    rawData: {
      pageData: {
        activeGoods: {
          goodsName: "Depiladora IPL LEFINEE Pro",
          brandName: "LEFINEE",
          topGallery: [
            { url: "https://img.kwcdn.com/product/alt-1.jpg?imageView2/2/w/800" },
            { url: "https://img.kwcdn.com/product/alt-2.jpg?x-oss-process=image/resize,w_400" },
            { url: "https://img.kwcdn.com/product/alt-video.mp4", type: 2 }
          ],
          skuList: [
            { specs: [{ hdThumbUrl: "https://img.kwcdn.com/product/alt-sku-1.jpg?foo=bar" }] }
          ]
        },
        recGoods: {
          gallery: [{ url: "https://img.kwcdn.com/product/decoy-rec.jpg" }]
        }
      }
    }
  };
  try {
    const out = extractStoreProductFromPage();
    assert.deepEqual(out.images, [
      "https://img.kwcdn.com/product/alt-1.jpg",
      "https://img.kwcdn.com/product/alt-2.jpg",
      "https://img.kwcdn.com/product/alt-sku-1.jpg"
    ], "BFS debe capturar topGallery + skuList[].specs[].hdThumbUrl e ignorar recGoods/videos");
    assert.equal(out.detectedBrand, "LEFINEE");
    assert.ok(out._debug && out._debug.hydratedCount >= 3, "Debe exponer telemetría _debug compacta");

    // Fallback <script> inline cuando window.rawData no está definido
    globalThis.window = { innerWidth: 1440 };
    const inlineScript = {
      getAttribute: () => "",
      textContent: 'window.__PAYLOAD__ = {"goodsName":"Depiladora IPL","gallery":[{"url":"https://img.kwcdn.com/product/sc-1.jpg?imageView2/2/w/200"},{"url":"https://img.kwcdn.com/product/sc-2.jpg"},{"url":"https://img.kwcdn.com/product/sc-vid.mp4","type":2}],"sku":[{"thumbUrl":"https://img.kwcdn.com/product/sc-sku.jpg"}],"recommend":[{"url":"https://img.kwcdn.com/product/sc-decoy.jpg"}]};'
    };
    globalThis.document = {
      title: "Depiladora IPL",
      body: {},
      querySelector: () => null,
      querySelectorAll: (sel) => sel === "script:not([src])" ? [inlineScript] : []
    };
    const outScript = extractStoreProductFromPage();
    assert.deepEqual(outScript.images, [
      "https://img.kwcdn.com/product/sc-1.jpg",
      "https://img.kwcdn.com/product/sc-2.jpg",
      "https://img.kwcdn.com/product/sc-sku.jpg"
    ], "Fallback <script> debe extraer gallery + sku y frenar antes de recommend");
    assert.ok(outScript._debug && outScript._debug.scriptCount >= 3);
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.window = origWin;
  }
}

// Regresión: trampas reales de sobre-exclusión en Temu (wrapper pdp-cart-review-layout, badge Recomendado en top:180, miniatura 64x64 natW:800, <picture><source srcset>)
{
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origWin = globalThis.window;

  const makeEl = (tag, { cls = "", attrs = {}, rect = { top: 0, left: 0, width: 0, height: 0 }, natW = 0, natH = 0, text = "", children = [] } = {}) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: cls,
      id: attrs.id || "",
      textContent: text,
      naturalWidth: natW,
      naturalHeight: natH,
      src: attrs.src || "",
      currentSrc: attrs.src || "",
      children,
      parentElement: null,
      previousElementSibling: null,
      nodeType: 1,
      getAttribute: (k) => attrs[k] ?? null,
      getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }),
      contains(target) {
        if (this === target) return true;
        return this.children.some(c => c.contains?.(target));
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(",").map(s => s.trim()).filter(Boolean);
        const matchSimple = (n, p) => {
          if (p === "img") return n.tagName === "IMG";
          if (p === "h2" || p === "h3" || p === "h4") return n.tagName === p.toUpperCase();
          if (p === "source[srcset]") return n.tagName === "SOURCE" && Boolean(n.getAttribute("srcset"));
          if (p === "h1") return n.tagName === "H1";
          if (p === '[role="heading"]') return n.getAttribute("role") === "heading";
          if (p.includes("recommended") || p.includes("recommend")) return /recommend/i.test(n.className);
          if (p.includes("interest")) return /interest/i.test(n.className);
          if (p.includes("related")) return /related/i.test(n.className);
          if (p.includes("explore")) return /explore/i.test(n.className);
          return false;
        };
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (parts.some(p => matchSimple(ch, p))) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      closest(sel) {
        const parts = sel.split(",").map(s => s.trim()).filter(Boolean);
        let cur = this;
        while (cur) {
          for (const p of parts) {
            if (p === '[role="radiogroup"]' && cur.getAttribute("role") === "radiogroup") return cur;
            const mCls = p.match(/^\[class\*="([^"]+)"\]$/);
            if (mCls && String(cur.className || "").toLowerCase().includes(mCls[1].toLowerCase())) return cur;
            if (p === "footer" && cur.tagName === "FOOTER") return cur;
            if (p === "header" && cur.tagName === "HEADER") return cur;
            if (p === "nav" && cur.tagName === "NAV") return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      }
    };
    children.forEach((c, idx) => {
      c.parentElement = el;
      c.previousElementSibling = idx > 0 ? children[idx - 1] : null;
    });
    return el;
  };

  const thumb1 = makeEl("img", { attrs: { src: "https://img.kwcdn.com/product/trap-t1.jpg?imageView2/2/w/120" }, natW: 800, natH: 800, rect: { top: 120, left: 40, width: 64, height: 64 } });
  const picSource = makeEl("source", { attrs: { srcset: "https://img.kwcdn.com/product/trap-t2-pic.jpg 2x" } });
  const thumb2PicImg = makeEl("img", { attrs: {}, natW: 64, natH: 64, rect: { top: 200, left: 40, width: 64, height: 64 } });
  const pictureWrap = makeEl("picture", { children: [picSource, thumb2PicImg] });
  const heroMain = makeEl("img", { attrs: { src: "https://img.kwcdn.com/product/trap-hero.jpg?imageView2/2/w/800" }, natW: 1000, natH: 1000, rect: { top: 100, left: 130, width: 560, height: 560 } });
  const topBadge = makeEl("span", { cls: "recommended-badge", text: "Recomendado", rect: { top: 180, left: 740, width: 90, height: 22 } });
  const h1Node = makeEl("h1", { text: "Depiladora IPL LEFINEE", rect: { top: 110, left: 740, width: 480, height: 50 } });
  const skuImg = makeEl("img", { attrs: { src: "https://img.kwcdn.com/product/trap-sku1.jpg?imageMogr2/thumbnail/80x80" }, natW: 40, natH: 40, rect: { top: 320, left: 1150, width: 40, height: 40 } });
  const skuBox = makeEl("div", { attrs: { role: "radiogroup" }, rect: { top: 310, left: 1140, width: 120, height: 60 }, children: [skuImg] });
  const belowH2 = makeEl("h2", { text: "Explora tus intereses", rect: { top: 1200, left: 40, width: 400, height: 40 } });
  const belowImg = makeEl("img", { attrs: { src: "https://img.kwcdn.com/product/trap-decoy-below.jpg" }, natW: 300, natH: 300, rect: { top: 1260, left: 60, width: 220, height: 220 } });
  const belowSection = makeEl("div", { children: [belowH2, belowImg], rect: { top: 1200, left: 40, width: 1300, height: 400 } });

  // Wrapper global con nombre tramposo que envuelve hero + h1
  const pageWrap = makeEl("div", {
    cls: "pdp-cart-review-layout",
    rect: { top: 0, left: 0, width: 1440, height: 1800 },
    children: [thumb1, pictureWrap, heroMain, topBadge, h1Node, skuBox, belowSection]
  });

  globalThis.document = {
    title: "Depiladora IPL LEFINEE",
    body: pageWrap,
    querySelector: (sel) => {
      if (sel.includes("h1")) return h1Node;
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === "img") return [thumb1, thumb2PicImg, heroMain, skuImg, belowImg];
      if (sel.includes("heading") || sel.includes("recommend")) return [topBadge, belowH2];
      return [];
    }
  };
  globalThis.location = { hostname: "www.temu.com", href: "https://www.temu.com/ni/trap-test.html" };
  globalThis.window = { innerWidth: 1440 };

  try {
    const out = extractStoreProductFromPage();
    assert.deepEqual(out.images.sort(), [
      "https://img.kwcdn.com/product/trap-hero.jpg",
      "https://img.kwcdn.com/product/trap-sku1.jpg",
      "https://img.kwcdn.com/product/trap-t1.jpg",
      "https://img.kwcdn.com/product/trap-t2-pic.jpg"
    ].sort(), "Debe capturar hero, miniaturas (<picture> incluida) y SKU sin bloquearse por pdp-cart-review-layout ni badge Recomendado en top:180");
    assert.ok(!out.images.some(u => u.includes("trap-decoy-below")), "Debe excluir Explora tus intereses debajo de y=1200");
    assert.ok(out._debug.cutoffTop >= 1200, "cutoffTop no debe cortarse por un badge Recomendado en top:180");
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.window = origWin;
  }
}

// 11. Regresión M2: no-fuga de _debug, upgradeImageUrlToMasterHd (kwcdn), world:"MAIN" AliExpress/genérica y contratos API
{
  const runMainWorld = new Function(
    "document",
    "location",
    "window",
    "getComputedStyle",
    `return (${extractStoreProductFromPage.toString()})();`
  );

  // 11a. upgradeImageUrlToMasterHd limpia x-oss-process y cualquier query en kwcdn.com/product/
  assert.equal(
    upgradeImageUrlToMasterHd("https://img.kwcdn.com/product/open/x1.jpg?x-oss-process=image/resize,w_400"),
    "https://img.kwcdn.com/product/open/x1.jpg"
  );
  assert.equal(
    upgradeImageUrlToMasterHd("https://img.kwcdn.com/product/open/x2.jpg?foo=1&bar=2"),
    "https://img.kwcdn.com/product/open/x2.jpg"
  );

  // 11b. AliExpress en world:"MAIN" + no-fuga de _debug en normalizeStoreDraftPayload y saveStoreDraft
  const aliDoc = { title: "AliExpress", body: {}, querySelector: () => null, querySelectorAll: () => [] };
  const aliOut = runMainWorld(
    aliDoc,
    { hostname: "www.aliexpress.com", href: "https://www.aliexpress.com/item/100500777.html" },
    {
      innerWidth: 1440,
      runParams: {
        data: {
          titleModule: { subject: "GameSir G8 Galileo Control Móvil" },
          imageModule: {
            imagePathList: [
              "https://ae01.alicdn.com/kf/S111.jpg_220x220.jpg_.avif",
              "https://ae01.alicdn.com/kf/S222.png_640x640.png_.webp"
            ]
          },
          specsModule: {
            props: [
              { attrName: "Marca", attrValue: "GameSir" },
              { attrName: "Conexión", attrValue: "USB-C" }
            ]
          },
          priceModule: { formatedActivityPrice: "$49.99" }
        }
      }
    },
    () => ({ textDecorationLine: "none" })
  );
  assert.equal(aliOut.title, "GameSir G8 Galileo Control Móvil");
  assert.equal(aliOut.detectedBrand, "GameSir");
  assert.equal(aliOut.priceAmount, 49.99);
  assert.equal(aliOut.priceCurrency, "USD");
  assert.deepEqual(aliOut.images, ["https://ae01.alicdn.com/kf/S111.jpg", "https://ae01.alicdn.com/kf/S222.png"]);
  assert.ok(aliOut.specs.some(s => s.includes("Conexión: USB-C")));
  assert.ok(aliOut._debug && typeof aliOut._debug === "object", "extractStoreProductFromPage debe incluir _debug");

  const aliNorm = normalizeStoreDraftPayload(aliOut, aliOut.sourceUrl, { id: "DRAFT-ALI-NOLEAK" });
  assert.equal("_debug" in aliNorm, false, "normalizeStoreDraftPayload no debe incluir _debug");

  const origFetch = globalThis.fetch;
  let capturedFields = null;
  globalThis.fetch = async (_url, opts) => {
    capturedFields = JSON.parse(opts.body).fields;
    return { ok: true, json: async () => ({ name: "projects/test/documents/dev_rewards_catalog/DRAFT-ALI-NOLEAK" }) };
  };
  try {
    const saved = await saveStoreDraft({ ...aliNorm, _debug: aliOut._debug }, "dev_rewards_catalog");
    assert.equal("_debug" in capturedFields, false, "saveStoreDraft no debe enviar _debug a Firestore");
    assert.equal("_debug" in saved, false, "saveStoreDraft no debe retornar _debug");
  } finally {
    globalThis.fetch = origFetch;
  }

  // 11c. Tienda genérica (!isTemu && !isAli) en world:"MAIN" con JSON-LD, og:image y <picture><source srcset>
  const makeNode = (tag, { cls = "", attrs = {}, text = "", children = [], natW = 400, natH = 400, rect = { top: 100, left: 100, width: 400, height: 400 } } = {}) => {
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      className: cls,
      id: attrs.id || "",
      textContent: text,
      naturalWidth: natW,
      naturalHeight: natH,
      src: attrs.src || "",
      currentSrc: attrs.src || "",
      children,
      parentElement: null,
      previousElementSibling: null,
      getAttribute: (k) => (k === "class" ? cls : (attrs[k] ?? null)),
      getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }),
      contains(target) { return this === target || this.children.some(c => c.contains?.(target)); },
      closest: () => null,
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(",").map(s => s.trim()).filter(Boolean);
        const match = (n, p) => {
          if (p === "img") return n.tagName === "IMG";
          if (p === "source[srcset]") return n.tagName === "SOURCE" && Boolean(n.getAttribute("srcset"));
          if (p === 'script[type="application/ld+json"]') return n.tagName === "SCRIPT" && n.getAttribute("type") === "application/ld+json";
          if (p === 'meta[property="og:image"]') return n.tagName === "META" && n.getAttribute("property") === "og:image";
          if (p === '[class*="gallery"]') return /gallery/i.test(n.className);
          return false;
        };
        const walk = (n) => {
          for (const c of n.children || []) {
            if (parts.some(p => match(c, p))) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      }
    };
    children.forEach((c, i) => { c.parentElement = el; c.previousElementSibling = i > 0 ? children[i - 1] : null; });
    return el;
  };
  const shopBody = makeNode("body", {
    children: [
      makeNode("script", {
        attrs: { type: "application/ld+json" },
        text: JSON.stringify({
          "@type": "Product",
          name: "Teclado Mecánico Keychron K2",
          brand: { name: "Keychron" },
          image: ["https://shop.example.com/img/k2-ld.jpg"],
          offers: { price: "89.50", priceCurrency: "USD" }
        })
      }),
      makeNode("meta", { attrs: { property: "og:image", content: "https://shop.example.com/img/k2-og.jpg" } }),
      makeNode("div", {
        cls: "product-gallery",
        children: [
          makeNode("picture", {
            children: [
              makeNode("source", { attrs: { srcset: "https://shop.example.com/img/k2-pic-1x.jpg 1x, https://shop.example.com/img/k2-pic-2x.jpg 2x" } }),
              makeNode("img", { attrs: {} })
            ]
          })
        ]
      })
    ]
  });
  const shopOut = runMainWorld(
    { title: "Keychron K2", body: shopBody, querySelector: (s) => shopBody.querySelector(s), querySelectorAll: (s) => shopBody.querySelectorAll(s) },
    { hostname: "shop.example.com", href: "https://shop.example.com/products/keychron-k2" },
    { innerWidth: 1440 },
    () => ({ textDecorationLine: "none" })
  );
  assert.equal(shopOut.title, "Teclado Mecánico Keychron K2");
  assert.equal(shopOut.detectedBrand, "Keychron");
  assert.equal(shopOut.priceAmount, 89.5);
  assert.equal(shopOut.priceCurrency, "USD");
  assert.ok(shopOut.images.includes("https://shop.example.com/img/k2-ld.jpg"));
  assert.ok(shopOut.images.includes("https://shop.example.com/img/k2-og.jpg"));
  assert.ok(shopOut.images.includes("https://shop.example.com/img/k2-pic-2x.jpg"));

  // 11d. Contratos locales de los 3 endpoints sin red externa ni mutación Firestore
  const invokeEndpoint = async (handler, req) => {
    let statusCode = 0;
    let payload = null;
    const headers = {};
    const res = {
      setHeader: (k, v) => { headers[String(k).toLowerCase()] = v; },
      status: (code) => {
        statusCode = code;
        return { json: (d) => { payload = d; }, end: () => {} };
      }
    };
    await handler(req, res);
    return { statusCode, payload, headers };
  };

  globalThis.fetch = async () => ({ ok: true, json: async () => ({ documents: [] }) });
  try {
    for (const [handler, badMethod] of [
      [groqCopyHandler, "GET"],
      [searchProductImagesHandler, "DELETE"],
      [syncFacebookHandler, "DELETE"]
    ]) {
      const opt = await invokeEndpoint(handler, { method: "OPTIONS", headers: {} });
      assert.equal(opt.statusCode, 200);
      assert.equal(opt.headers["access-control-allow-origin"], "*");
      assert.ok(opt.headers["access-control-allow-methods"]);
      assert.ok(opt.headers["access-control-allow-headers"]);

      const notAllowed = await invokeEndpoint(handler, { method: badMethod, headers: {} });
      assert.equal(notAllowed.statusCode, 405);
    }

    assert.equal((await invokeEndpoint(groqCopyHandler, { method: "POST", body: "{invalid", headers: {} })).statusCode, 400);
    assert.equal((await invokeEndpoint(searchProductImagesHandler, { method: "POST", body: "{invalid", headers: {} })).statusCode, 400);

    const syncBadCol = await invokeEndpoint(syncFacebookHandler, {
      method: "POST",
      query: { collection: "invalid_probe" },
      headers: { origin: "https://meltydeays-wired-club.vercel.app" },
      body: {}
    });
    assert.equal(syncBadCol.statusCode, 400);
    assert.equal(syncBadCol.payload.error, "Colección no permitida");

    const syncBadJson = await invokeEndpoint(syncFacebookHandler, {
      method: "POST",
      query: { collection: "rewards_catalog" },
      headers: { origin: "https://meltydeays-wired-club.vercel.app" },
      body: "{invalid"
    });
    assert.equal(syncBadJson.statusCode, 400);

    const imgPostEmpty = await invokeEndpoint(searchProductImagesHandler, { method: "POST", body: {}, headers: {} });
    assert.equal(imgPostEmpty.statusCode, 400);
    assert.equal(imgPostEmpty.payload.error, "Parámetro 'query' o 'q' requerido");

    const imgGetEmpty = await invokeEndpoint(searchProductImagesHandler, { method: "GET", query: {}, headers: {} });
    assert.equal(imgGetEmpty.statusCode, 400);
    assert.equal(imgGetEmpty.payload.error, "Parámetro 'query' o 'q' requerido");

    const imgSsrf = await invokeEndpoint(searchProductImagesHandler, {
      method: "POST",
      body: { action: "proxy-base64", url: "http://127.0.0.1/test.jpg" },
      headers: {}
    });
    assert.equal(imgSsrf.statusCode, 400);
    assert.equal(imgSsrf.payload.error, "URL inválida o no permitida para proxy");
  } finally {
    globalThis.fetch = origFetch;
  }
}

// 12. Regresión: assets decorativos UI de Temu (aimg/commimg/material-put/aftersales) filtrados en scraper, normalizer y saveStoreDraft
{
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origWin = globalThis.window;
  const origFetch = globalThis.fetch;

  const mixedUrls = [
    "https://img.kwcdn.com/product/fancy/lefinee-main.jpg",
    "https://img.kwcdn.com/product/fancy/lefinee-side.jpg",
    "https://aimg.kwcdn.com/upload_aimg/pho/528f2051-88cb-4b14-938c-e33c3a1cddf8.png",
    "https://commimg.kwcdn.com/upload_commimg/frontpage/415a3faa-d212-4d68-bad3-104ec7cda894.png",
    "https://aimg.kwcdn.com/upload_aimg/aftersales/0f257800-3b95-405c-b486-bfcd2656d255.png",
    "https://aimg.kwcdn.com/material-put/21ae960d74/c19e2453-3382-40e7-83e1-be9e9302fb70.png"
  ];

  globalThis.window = {
    innerWidth: 1440,
    rawData: {
      store: {
        initDataObj: {
          goods: {
            goodsName: "Depiladora IPL LEFINEE",
            gallery: mixedUrls.map(url => ({ url }))
          }
        }
      }
    }
  };
  globalThis.document = { title: "Depiladora IPL LEFINEE", body: {}, querySelector: () => null, querySelectorAll: () => [] };
  globalThis.location = { hostname: "www.temu.com", href: "https://www.temu.com/ni/lefinee-ui-filter.html" };

  try {
    const scraped = extractStoreProductFromPage();
    assert.deepEqual(scraped.images, [
      "https://img.kwcdn.com/product/fancy/lefinee-main.jpg",
      "https://img.kwcdn.com/product/fancy/lefinee-side.jpg"
    ], "extractStoreProductFromPage debe descartar aimg/commimg/material-put/aftersales");

    const normalized = normalizeStoreDraftPayload({ title: "LEFINEE", images: mixedUrls }, globalThis.location.href, { id: "DRAFT-UIFILT" });
    assert.deepEqual(normalized.images, [
      "https://img.kwcdn.com/product/fancy/lefinee-main.jpg",
      "https://img.kwcdn.com/product/fancy/lefinee-side.jpg"
    ], "normalizeStoreDraftPayload debe descartar assets decorativos de Temu");

    let savedImgs = null;
    globalThis.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      savedImgs = body.fields.images.arrayValue.values.map(v => v.stringValue);
      return { ok: true, json: async () => ({ name: "projects/test/documents/dev_rewards_catalog/DRAFT-UIFILT" }) };
    };
    const saved = await saveStoreDraft({ id: "DRAFT-UIFILT", title: "LEFINEE", images: mixedUrls }, "dev_rewards_catalog");
    assert.deepEqual(saved.images, [
      "https://img.kwcdn.com/product/fancy/lefinee-main.jpg",
      "https://img.kwcdn.com/product/fancy/lefinee-side.jpg"
    ], "saveStoreDraft debe descartar assets decorativos de Temu");
    assert.deepEqual(savedImgs, saved.images);
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.window = origWin;
    globalThis.fetch = origFetch;
  }
}

// 13. Regresión: eliminar "Origen" / cumplimiento irrelevante e investigación web en /api/groq-copy para BEITONG KP40
{
  const kpNorm = normalizeStoreDraftPayload(
    {
      title: "Mando Inalámbrico BEITONG KP40",
      brand: "BEITONG",
      specs: [
        "Joysticks: TMR",
        "Origen: Guangdong, China",
        "País de origen: China",
        "Químico de alta preocupación: Ninguno"
      ]
    },
    "https://www.temu.com/ni/beitong-kp40.html",
    { id: "DRAFT-KP40" }
  );
  assert.ok(kpNorm.rawDescription.includes("Joysticks: TMR"), "Debe conservar specs técnicas reales");
  assert.ok(!/origen|guangdong|qu[ií]mico de alta preocupaci[oó]n/i.test(kpNorm.rawDescription), "Debe filtrar Origen y químico irrelevante");

  const origFetch = globalThis.fetch;
  const prevGroq = process.env.GROQ_API_KEYS;
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  process.env.GROQ_API_KEYS = "test-groq-key-local-mock";
  delete process.env.OPENROUTER_API_KEY;

  let yahooCalled = false;
  let capturedLlmUserPrompt = "";
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("search.yahoo.com")) {
      yahooCalled = true;
      return {
        ok: true,
        text: async () => '<div class="compText aAbs"><p>BEITONG KP40 features TMR joysticks, mechanical D-pad and buttons, Hall Effect dual-stage triggers, 1000Hz polling rate and smart charging dock support.</p></div>'
      };
    }
    if (u.includes("api.groq.com/openai/v1/chat/completions")) {
      const body = JSON.parse(opts.body);
      capturedLlmUserPrompt = body.messages?.[1]?.content || "";
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                suggestedTitle: "Mando Gamer Inalámbrico BEITONG KP40",
                detectedBrand: "BEITONG",
                catalogDescription: [
                  "Mando inalámbrico BEITONG KP40 de nivel competitivo para PC, Switch y móvil.",
                  "• Joysticks: TMR de alta precisión",
                  "• Cruceta y botones: Interruptores mecánicos",
                  "• Gatillos: Hall Effect de doble etapa",
                  "• Tasa de sondeo: 1000Hz",
                  "• Base de carga: Compatible con base de carga inteligente",
                  "• Origen: Guangdong, China"
                ].join("\n")
              })
            }
          }]
        })
      };
    }
    throw new Error(`Unexpected fetch URL in regression test: ${u}`);
  };

  try {
    let statusCode = 0;
    let payload = null;
    await groqCopyHandler(
      {
        method: "POST",
        body: {
          action: "clean-catalog-description",
          title: "Mando inalámbrico BEITONG KP40",
          brand: "BEITONG",
          description: "Conectividad: Bluetooth\nJoysticks: TMR"
        }
      },
      {
        setHeader: () => {},
        status: (code) => {
          statusCode = code;
          return { json: (d) => { payload = d; }, end: () => {} };
        }
      }
    );
    assert.equal(statusCode, 200);
    assert.equal(yahooCalled, true, "Debe consultar snippets web de Yahoo para enriquecer BEITONG KP40");
    assert.ok(capturedLlmUserPrompt.includes("1000Hz"), "El prompt enviado al LLM debe incluir las notas investigadas en la web");
    assert.equal(payload.researchUsed, true);
    assert.ok(payload.catalogDescription.includes("Cruceta y botones: Interruptores mecánicos"));
    assert.ok(payload.catalogDescription.includes("Gatillos: Hall Effect"));
    assert.ok(payload.catalogDescription.includes("1000Hz"));
    assert.ok(!/origen|guangdong/i.test(payload.catalogDescription), "Debe eliminar 'Origen: Guangdong, China' de la respuesta final");
  } finally {
    globalThis.fetch = origFetch;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEYS;
    else process.env.GROQ_API_KEYS = prevGroq;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
  }
}

// 14. Regresión: sección "Detalles del producto" debajo de y=1200, gate sin marca (genéricos) y rechazo de modelo hermano KP40 vs KP20
{
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origWin = globalThis.window;

  const makeNode = (tag, { text = "", children = [] } = {}) => {
    const n = {
      tagName: tag.toUpperCase(),
      className: "",
      id: "",
      textContent: text,
      children,
      parentElement: null,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ top: 1400, left: 40, width: 800, height: 300, right: 840, bottom: 1700 }),
      contains(target) { return this === target || this.children.some(c => c.contains?.(target)); },
      closest: () => null,
      querySelectorAll(sel) {
        const out = [];
        const tags = sel.split(",").map(s => s.trim().toUpperCase());
        const walk = (x) => {
          for (const ch of x.children || []) {
            if (tags.includes(ch.tagName)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      }
    };
    children.forEach(c => { c.parentElement = n; });
    return n;
  };

  const heading = makeNode("h3", { text: "Detalles del producto" });
  const brandCell = makeNode("div", {
    text: "Marca BEITONG",
    children: [makeNode("span", { text: "Marca" }), makeNode("span", { text: "BEITONG" })]
  });
  const powerLine = makeNode("p", { text: "Modo de alimentación: Carga USB" });
  const voltLine = makeNode("p", { text: "Voltaje: ≤36 V" });
  const idLine = makeNode("p", { text: "ID del artículo: 6GM88502W3 Copiar" });
  const copyBtnCell = makeNode("div", {
    text: "Spec Copiar",
    children: [makeNode("span", { text: "Spec" }), makeNode("span", { text: "Copiar" })]
  });
  const originLine = makeNode("p", { text: "Origen: Guangdong, China" });
  const detailsWrap = makeNode("div", {
    text: "Detalles del producto Marca BEITONG Modo de alimentación: Carga USB Voltaje: ≤36 V ID del artículo: 6GM88502W3 Copiar Spec Copiar Origen: Guangdong, China",
    children: [heading, brandCell, powerLine, voltLine, idLine, copyBtnCell, originLine]
  });
  const bodyWrap = makeNode("body", { children: [detailsWrap] });

  globalThis.document = {
    title: "Mando inalámbrico",
    body: bodyWrap,
    querySelector: () => null,
    querySelectorAll: (sel) => sel.includes("h2, h3, h4") ? [heading] : []
  };
  globalThis.location = { hostname: "www.temu.com", href: "https://www.temu.com/ni/kp20.html" };
  globalThis.window = { innerWidth: 1440 };

  try {
    const out = extractStoreProductFromPage();
    assert.equal(out.detectedBrand, "BEITONG", "Debe extraer Marca: BEITONG desde 'Detalles del producto' debajo del fold");
    assert.ok(out.specs.some(s => s.includes("Carga USB")), "Debe extraer specs de 'Detalles del producto'");
    assert.ok(out.specs.some(s => s.includes("≤36 V")), "Debe extraer voltaje desde 'Detalles del producto'");
    assert.ok(!out.specs.some(s => /id del art[ií]culo|origen|guangdong/i.test(s)), "Debe filtrar ID del artículo y Origen");
    assert.ok(!out.specs.some(s => /\bcopiar\b/i.test(s)), "No debe emitir 'Spec: Copiar' desde hijo botón Copiar");
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.window = origWin;
  }

  // Gate sin marca (genérico) + rechazo estricto de modelo hermano KP40 cuando la variante es KP20
  const origFetch = globalThis.fetch;
  const prevGroq = process.env.GROQ_API_KEYS;
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  process.env.GROQ_API_KEYS = "test-groq-key-local-mock";
  delete process.env.OPENROUTER_API_KEY;

  let yahooCalls = 0;
  let lastYahooUrl = "";
  let lastLlmPrompt = "";
  let lastGroqTools = null;

  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("search.yahoo.com")) {
      yahooCalls++;
      lastYahooUrl = u;
      return {
        ok: true,
        text: async () => [
          '<div class="compText"><p>BEITONG KP40 features optical triggers and motorized grips with 2000Hz exclusive dock.</p></div>',
          '<div class="compText"><p>BEITONG KP20 wireless controller features TMR joysticks, dual-stage Hall Effect triggers and 1000Hz polling rate.</p></div>'
        ].join("\n")
      };
    }
    if (u.includes("api.groq.com/openai/v1/chat/completions")) {
      const body = JSON.parse(opts.body);
      lastGroqTools = body.tools || null;
      lastLlmPrompt = body.messages?.[1]?.content || "";
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                suggestedTitle: "Producto Limpio",
                detectedBrand: body.messages?.[1]?.content?.includes("BEITONG") ? "BEITONG" : "",
                catalogDescription: "Resumen limpio del producto.\n• Alimentación: Carga USB\n• ID del artículo: 6GM88502W3 Copiar\n• Origen: Guangdong, China"
              })
            }
          }]
        })
      };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const invokeClean = async (reqBody) => {
    let statusCode = 0;
    let payload = null;
    await groqCopyHandler(
      { method: "POST", body: reqBody },
      { setHeader: () => {}, status: (c) => { statusCode = c; return { json: (d) => { payload = d; }, end: () => {} }; } }
    );
    return { statusCode, payload };
  };

  try {
    // Producto genérico sin marca -> NO debe buscar en la web
    const genericRes = await invokeClean({
      action: "clean-catalog-description",
      title: "Altavoz Magnético Portátil USB",
      brand: "",
      description: "Modo de alimentación: Carga USB\nVoltaje: ≤36 V"
    });
    assert.equal(genericRes.statusCode, 200);
    assert.equal(yahooCalls, 0, "No debe consultar la web para productos sin marca/genéricos");
    assert.equal(lastGroqTools, null, "No debe disparar browser_search para productos genéricos");
    assert.equal(genericRes.payload.researchUsed, false);
    assert.ok(!/id del art[ií]culo|origen|guangdong/i.test(genericRes.payload.catalogDescription), "Debe filtrar ID del artículo y Origen en salida IA");

    // Producto con marca y variante KP20 (título menciona KP20 y KP40) -> rechaza snippet KP40 y conserva solo KP20
    const kp20Res = await invokeClean({
      action: "clean-catalog-description",
      title: "Mando Inalámbrico BEITONG KP20 KP40",
      brand: "BEITONG",
      variant: "Color: KP20",
      description: "Joysticks: TMR\nConectividad: Bluetooth"
    });
    assert.equal(kp20Res.statusCode, 200);
    assert.equal(yahooCalls, 1, "Debe consultar Yahoo para marca verificada BEITONG");
    assert.ok(decodeURIComponent(lastYahooUrl).includes("KP20"), "La consulta web debe fijar el modelo exacto KP20");
    assert.ok(lastLlmPrompt.includes("KP20 wireless controller"), "Debe inyectar el snippet verificado de KP20");
    assert.ok(!lastLlmPrompt.includes("motorized grips with 2000Hz"), "Debe rechazar el snippet del modelo hermano KP40");
    assert.equal(kp20Res.payload.researchUsed, true);

    // NON_MODEL_TOKEN_RE: 2XL / 2PCS no deben tratarse como modelo; X2 sí
    const sizeRes = await invokeClean({
      action: "clean-catalog-description",
      title: "Mando BEITONG 2XL 2PCS X2",
      brand: "BEITONG",
      variant: "2XL / 2PCS",
      description: "Botones mecánicos"
    });
    assert.equal(sizeRes.statusCode, 200);
    const decodedYahoo = decodeURIComponent(lastYahooUrl);
    assert.ok(decodedYahoo.includes('"X2"'), "Debe detectar X2 como modelo real y no quedar bloqueado por NON_MODEL_TOKEN_RE");
    assert.ok(!decodedYahoo.includes('"2XL"') && !decodedYahoo.includes('"2PCS"'), "2XL y 2PCS no deben elegirse como código de modelo");
  } finally {
    globalThis.fetch = origFetch;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEYS;
    else process.env.GROQ_API_KEYS = prevGroq;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
  }

  // MODO 2 con OMNIROUTE_API_KEY sin GROQ/OPENROUTER keys
  const origFetch2 = globalThis.fetch;
  const prevEnv2 = {
    GROQ_API_KEYS: process.env.GROQ_API_KEYS,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEYS: process.env.OPENROUTER_API_KEYS,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OMNIROUTE_API_KEY: process.env.OMNIROUTE_API_KEY
  };
  delete process.env.GROQ_API_KEYS;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEYS;
  delete process.env.OPENROUTER_API_KEY;
  process.env.OMNIROUTE_API_KEY = "test-omniroute-key-mock";
  let omnirouteCalled = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("omniroute-ai-gateway-u9zh.onrender.com/v1/chat/completions")) {
      omnirouteCalled = true;
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                marketTitle: "Mando Inalámbrico BEITONG X2 Nuevo",
                marketDescription: "🎮 Mando Inalámbrico BEITONG X2\n• ⚡ Respuesta rápida",
                categorySuggestion: "Videojuegos y Consolas",
                seoTags: ["mando", "beitong", "x2", "gamer", "juigalpa", "nicaragua"]
              })
            }
          }]
        })
      };
    }
    throw new Error(`Unexpected URL in OmniRoute MODO 2 test: ${u}`);
  };
  try {
    let statusCode = 0;
    let payload = null;
    await groqCopyHandler(
      { method: "POST", body: { title: "Mando BEITONG X2", description: "Control inalámbrico", priceUsd: 25, priceNio: 925 } },
      { setHeader: () => {}, status: (c) => { statusCode = c; return { json: (d) => { payload = d; }, end: () => {} }; } }
    );
    assert.equal(statusCode, 200);
    assert.equal(omnirouteCalled, true, "MODO 2 debe invocar OmniRoute cuando solo existe OMNIROUTE_API_KEY");
    assert.equal(payload.aiProvider, "omniroute");
  } finally {
    globalThis.fetch = origFetch2;
    Object.entries(prevEnv2).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  }
}

// 15. Aceptación R1/R2: BEITONG KP20 (extracción + browser_search + sin KP40), producto de otra categoría (Sony WH-1000XM5), genérico sin web, coherencia de timeouts y metadata admin
{
  // (a) BEITONG KP20: extracción con listado escaso (additionalProperty, goodsDesc/specList/goodsExt/sku.specs, dl dt/dd)
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origWin = globalThis.window;
  const origFetch = globalThis.fetch;

  const makeSpecNode = (tag, text = "", children = []) => ({
    tagName: tag.toUpperCase(),
    textContent: text,
    children,
    closest: () => null,
    getAttribute: () => null,
    querySelectorAll: (sel) => {
      const want = sel.split(",").map(s => s.trim().toUpperCase());
      return children.filter(c => want.includes(c.tagName));
    }
  });

  const kp20LdJson = {
    getAttribute: (k) => k === "type" ? "application/ld+json" : null,
    textContent: JSON.stringify({
      "@type": "Product",
      name: "Mando Inalámbrico BEITONG KP20 KP40",
      additionalProperty: [
        { name: "Marca", value: "BEITONG" },
        { name: "Tasa de sondeo", value: "1000", unitText: "Hz" },
        { name: "Origen", value: "Guangdong, China" },
        { name: "ID del artículo", value: "9KP20ITEM" }
      ]
    })
  };
  const kp20Dl = makeSpecNode("dl", "", [
    makeSpecNode("dt", "Gatillos:"),
    makeSpecNode("dd", "Hall Effect con bloqueo de recorrido"),
    makeSpecNode("dt", "Batería:"),
    makeSpecNode("dd", "600 mAh recargable"),
    makeSpecNode("dt", "Origen:"),
    makeSpecNode("dd", "China")
  ]);
  const kp20Feature = makeSpecNode("div", "Soporte de macros y 2 botones traseros programables");

  globalThis.document = {
    title: "Mando Inalámbrico BEITONG KP20 KP40 | Temu",
    body: { querySelectorAll: () => [], querySelector: () => null },
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel === 'script[type="application/ld+json"]') return [kp20LdJson];
      if (sel === "dl") return [kp20Dl];
      if (sel === '[data-testid*="feature"]') return [kp20Feature];
      return [];
    }
  };
  globalThis.location = { hostname: "www.temu.com", href: "https://www.temu.com/ni/beitong-kp20.html" };
  globalThis.window = {
    innerWidth: 1440,
    rawData: {
      store: {
        initDataObj: {
          goods: {
            goodsName: "Mando Inalámbrico BEITONG KP20 KP40",
            goodsDesc: "Cruceta y botones mecánicos táctiles",
            specList: [{ key: "Conectividad", value: "Tri-modo Bluetooth / 2.4G / USB-C" }],
            gallery: [{ url: "https://img.kwcdn.com/product/kp20-main.jpg" }]
          },
          goodsExt: { compatibilidad: "PC, Nintendo Switch, Android, iOS" },
          sku: [{ isSelected: true, specs: [{ specKey: "Edición", specValue: "KP20 Estándar (Sin base de carga)" }] }]
        }
      }
    }
  };

  let kp20Scraped;
  try {
    kp20Scraped = extractStoreProductFromPage();
    assert.equal(kp20Scraped.detectedBrand, "BEITONG");
    assert.equal(kp20Scraped.variant, "KP20 Estándar (Sin base de carga)");
    assert.ok(kp20Scraped.specs.some(s => /1000 Hz/i.test(s)), "Debe extraer additionalProperty con unitText");
    assert.ok(kp20Scraped.specs.some(s => /Hall Effect/i.test(s)), "Debe extraer dl dt/dd cuando detailsSpecs es escaso");
    assert.ok(kp20Scraped.specs.some(s => /2 botones traseros/i.test(s)), "Debe extraer [data-testid*=feature]");
    assert.ok(kp20Scraped.specs.some(s => /Tri-modo/i.test(s)), "Debe extraer goods.specList");
    assert.ok(!kp20Scraped.specs.some(s => /origen|guangdong|id del art[ií]culo/i.test(s)), "Debe excluir Origen e ID del artículo en scraper");
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.window = origWin;
  }

  const kp20Norm = normalizeStoreDraftPayload(kp20Scraped, kp20Scraped.sourceUrl, { id: "DRAFT-KP20-FULL" });
  assert.equal(kp20Norm.variant, "KP20 Estándar (Sin base de carga)");
  assert.ok(kp20Norm.rawDescription.includes("2 botones traseros"), "normalizeStoreDraftPayload debe preservar rawDescription rica");

  // (a), (b), (c) Backend clean-catalog-description: BEITONG KP20 (con browser_search), Sony WH-1000XM5 (otra categoría) y genérico (0 búsqueda)
  const prevGroq = process.env.GROQ_API_KEYS;
  const prevOpenRouter = process.env.OPENROUTER_API_KEY;
  process.env.GROQ_API_KEYS = "test-groq-key-local-mock";
  delete process.env.OPENROUTER_API_KEY;

  let yahooCalls = 0;
  let browserSearchCalls = 0;
  let lastYahooQuery = "";
  let lastBrowserSearchPrompt = "";
  let lastPromptSent = "";

  const invokeClean = async (reqBody) => {
    let statusCode = 0;
    let payload = null;
    await groqCopyHandler(
      { method: "POST", body: reqBody },
      { setHeader: () => {}, status: (c) => { statusCode = c; return { json: (d) => { payload = d; }, end: () => {} }; } }
    );
    return { statusCode, payload };
  };

  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("search.yahoo.com")) {
      yahooCalls++;
      lastYahooQuery = decodeURIComponent(u);
      if (lastYahooQuery.includes("KP20")) {
        return {
          ok: true,
          text: async () => [
            '<div class="compText"><p>BEITONG KP40 Pro has optical switches and motorized grips with 2000Hz dock.</p></div>',
            '<div class="compText"><p>BEITONG KP20 gamepad has TMR joysticks and dual-stage trigger locks.</p></div>'
          ].join("\n")
        };
      }
      if (lastYahooQuery.includes("WH-1000XM5")) {
        return {
          ok: true,
          text: async () => '<div class="compText"><p>Sony WH-1000XM5 wireless headphones feature 30mm drivers, HD Noise Canceling Processor QN1, LDAC, Bluetooth 5.2 multipoint and 30h battery.</p></div>'
        };
      }
      if (lastYahooQuery.includes("A2667") || lastYahooQuery.includes("CD226")) {
        const isAnker = lastYahooQuery.includes("A2667");
        return {
          ok: true,
          text: async () => isAnker
            ? '<div class="compText"><p>Anker A2667 Prime 67W GaN wall charger 3-port PD PPS.</p></div>'
            : '<div class="compText"><p>UGREEN CD226 Nexode 100W GaN charger 4-port USB-C PD 3.0.</p></div>'
        };
      }
      throw new Error(`Unexpected Yahoo query: ${lastYahooQuery}`);
    }
    if (u.includes("api.groq.com/openai/v1/chat/completions")) {
      const body = JSON.parse(opts.body);
      if (Array.isArray(body.tools) && body.tools.some(t => t.type === "browser_search")) {
        browserSearchCalls++;
        const msg = body.messages?.[0]?.content || "";
        lastBrowserSearchPrompt = msg;
        if (msg.includes("BEITONG KP20")) {
          return {
            ok: true,
            json: async () => ({
              choices: [{
                message: {
                  content: [
                    "• BEITONG KP20 verified specs:",
                    "• Macro support & 2 programmable back buttons (M1/M2)",
                    "• Mechanical micro-switch face buttons & D-pad, Hall Effect dual-stage trigger locks",
                    "• 1000Hz wired/wireless polling rate, 600mAh battery, optional charging dock (not included in standard edition)",
                    "• Compatibility: PC, Nintendo Switch, Android, iOS"
                  ].join("\n")
                }
              }]
            })
          };
        }
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: "• Sony WH-1000XM5: 30mm dynamic drivers, Dual QN1 + V1 ANC, LDAC/AAC/SBC, Bluetooth 5.2 multipoint, 30h battery with USB-C fast charge"
              }
            }]
          })
        };
      }

      lastPromptSent = body.messages?.[1]?.content || "";
      if (lastPromptSent.includes("BEITONG KP20")) {
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  suggestedTitle: "Mando Inalámbrico BEITONG KP20",
                  detectedBrand: "BEITONG",
                  catalogDescription: [
                    "Mando inalámbrico competitivo BEITONG KP20 multiplataforma.",
                    "• Joysticks: TMR Hall Effect de alta precisión",
                    "• Botones y cruceta: Interruptores mecánicos táctiles",
                    "• Gatillos: Hall Effect con bloqueo de recorrido",
                    "• Botones traseros y macro: 2 botones traseros programables con soporte de macros",
                    "• Tasa de sondeo: 1000 Hz",
                    "• Base de carga: Compatible (no incluida en variante estándar)",
                    "• Batería: 600 mAh recargable",
                    "• Compatibilidad: PC, Nintendo Switch, Android e iOS",
                    "• Origen: Guangdong, China",
                    "• ID del artículo: 9KP20ITEM"
                  ].join("\n")
                })
              }
            }]
          })
        };
      }
      if (lastPromptSent.includes("WH-1000XM5")) {
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  suggestedTitle: "Audífonos Sony WH-1000XM5 ANC",
                  detectedBrand: "Sony",
                  catalogDescription: [
                    "Audífonos inalámbricos Sony WH-1000XM5 con cancelación activa de ruido.",
                    "• Drivers: Dinámicos de 30 mm",
                    "• Cancelación de ruido: Procesadores HD QN1 + V1",
                    "• Códecs de audio: LDAC, AAC y SBC",
                    "• Conectividad: Bluetooth 5.2 multipunto",
                    "• Batería: Hasta 30 horas con carga rápida USB-C",
                    "• Origen: Malasia",
                    "• ID del artículo: XM5-001"
                  ].join("\n")
                })
              }
            }]
          })
        };
      }
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                suggestedTitle: "Soporte Genérico Ajustable de Aluminio",
                detectedBrand: "",
                catalogDescription: [
                  "Soporte plegable de aluminio para escritorio.",
                  "• Material: Aleación de aluminio",
                  "• Ajuste: Ángulo inclinable multiposición",
                  "• Origen: Guangdong, China",
                  "• ID del artículo: GEN-99"
                ].join("\n")
              })
            }
          }]
        })
      };
    }
    throw new Error(`Unexpected fetch URL in section 15: ${u}`);
  };

  try {
    // (a) BEITONG KP20 end-to-end en backend
    const kp20Out = await invokeClean({
      action: "clean-catalog-description",
      title: kp20Norm.title,
      brand: kp20Norm.detectedBrand,
      variant: kp20Norm.variant,
      description: kp20Norm.rawDescription
    });
    assert.equal(kp20Out.statusCode, 200);
    assert.equal(yahooCalls, 1, "BEITONG KP20 debe consultar Yahoo");
    assert.equal(browserSearchCalls, 1, "BEITONG KP20 debe disparar Groq browser_search cuando Yahoo devuelve poco texto");
    assert.ok(lastBrowserSearchPrompt.includes('Start your reply with "BEITONG KP20:" on the first line'), "Etapa B debe exigir prefijo exacto del producto en la primera línea");
    assert.ok(lastYahooQuery.includes("KP20") && !lastYahooQuery.includes("KP40"), "Investigación debe fijar KP20 sin incluir KP40");
    assert.ok(!lastPromptSent.includes("motorized grips with 2000Hz"), "No debe contaminar prompt con specs de KP40");
    assert.ok(/macro/i.test(kp20Out.payload.catalogDescription), "Ficha KP20 debe incluir soporte macro");
    assert.ok(/2 botones traseros/i.test(kp20Out.payload.catalogDescription), "Ficha KP20 debe incluir 2 botones traseros programables");
    assert.ok(/gatillos/i.test(kp20Out.payload.catalogDescription) && /1000\s*hz/i.test(kp20Out.payload.catalogDescription) && /base de carga/i.test(kp20Out.payload.catalogDescription) && /600\s*mah/i.test(kp20Out.payload.catalogDescription));
    assert.ok(!/origen|guangdong|id del art[ií]culo/i.test(kp20Out.payload.catalogDescription), "Debe eliminar Origen e ID del artículo en BEITONG KP20");
    assert.equal(kp20Out.payload.researchUsed, true);

    // Regresión NON_MODEL_TOKEN_RE: tokens de potencia/puerto con espacio (PD 65W, USB-C 100W) no deben ocultar A2667/CD226
    const ankerOut = await invokeClean({
      action: "clean-catalog-description",
      title: "Cargador Anker PD 65W A2667",
      brand: "Anker",
      description: "Puertos USB-C GaN"
    });
    assert.equal(ankerOut.statusCode, 200);
    assert.ok(lastYahooQuery.includes('"A2667"') && !lastYahooQuery.includes('"PD65W"'), "Debe elegir A2667 y descartar PD65W");

    const ugreenOut = await invokeClean({
      action: "clean-catalog-description",
      title: "Cargador UGREEN USB-C 100W CD226",
      brand: "UGREEN",
      description: "Carga rápida GaN"
    });
    assert.equal(ugreenOut.statusCode, 200);
    assert.ok(lastYahooQuery.includes('"CD226"') && !lastYahooQuery.includes('"C100W"'), "Debe elegir CD226 y descartar C100W");

    // (b) Otra categoría distinta a gamepads: Sony WH-1000XM5 (código con guión y marca Title-Case)
    yahooCalls = 0;
    browserSearchCalls = 0;
    const sonyOut = await invokeClean({
      action: "clean-catalog-description",
      title: "Audífonos Inalámbricos Sony WH-1000XM5 con Cancelación de Ruido",
      brand: "",
      description: "Bluetooth 5.2\nCarga USB-C"
    });
    assert.equal(sonyOut.statusCode, 200);
    assert.equal(yahooCalls, 1, "Sony WH-1000XM5 debe ejecutar búsqueda web aunque brand venga vacío");
    assert.ok(lastYahooQuery.includes('"Sony"') && lastYahooQuery.includes('"WH-1000XM5"'), "Debe detectar marca Title-Case Sony y código con guión WH-1000XM5");
    assert.equal(sonyOut.payload.detectedBrand, "Sony");
    assert.equal(sonyOut.payload.researchUsed, true);
    assert.ok(/30\s*mm/i.test(sonyOut.payload.catalogDescription) && /LDAC/i.test(sonyOut.payload.catalogDescription));
    assert.ok(!/origen|id del art[ií]culo/i.test(sonyOut.payload.catalogDescription), "Debe eliminar Origen e ID del artículo en Sony WH-1000XM5");

    // (c) Producto genérico sin marca: 0 búsquedas web
    yahooCalls = 0;
    browserSearchCalls = 0;
    const genOut = await invokeClean({
      action: "clean-catalog-description",
      title: "Soporte Ajustable de Aluminio para Laptop",
      brand: "",
      description: "Material: Aleación de aluminio\nÁngulo inclinable\nOrigen: Guangdong, China"
    });
    assert.equal(genOut.statusCode, 200);
    assert.equal(yahooCalls, 0, "Genérico sin marca no debe llamar Yahoo");
    assert.equal(browserSearchCalls, 0, "Genérico sin marca no debe llamar browser_search");
    assert.equal(genOut.payload.researchUsed, false);
    assert.ok(!/origen|guangdong|id del art[ií]culo/i.test(genOut.payload.catalogDescription));
  } finally {
    globalThis.fetch = origFetch;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEYS;
    else process.env.GROQ_API_KEYS = prevGroq;
    if (prevOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouter;
  }

  // (d) Coherencia de timeouts compatibles con Vercel Hobby (maxDuration <= 60s)
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  const maxDurationSec = Number(vercelCfg?.functions?.["api/groq-copy.js"]?.maxDuration || 0);
  const serverBudgetMatch = groqCopyApiJs.match(/const\s+SERVER_BUDGET_MS\s*=\s*(\d+)\s*;/);
  const serverBudgetMs = Number(serverBudgetMatch?.[1] || 0);
  const bgTimeouts = [...backgroundJs.matchAll(/controller\.abort\(\),\s*(\d+)/g)].map(m => Number(m[1]));
  const svcTimeouts = [...groqServiceJs.matchAll(/controller\.abort\(\),\s*(\d+)/g)].map(m => Number(m[1]));

  assert.ok(maxDurationSec > 0 && maxDurationSec <= 60, `vercel.json maxDuration debe ser <= 60s (actual: ${maxDurationSec})`);
  assert.ok(serverBudgetMs > 0 && serverBudgetMs < maxDurationSec * 1000, `SERVER_BUDGET_MS (${serverBudgetMs}) debe ser menor que maxDuration (${maxDurationSec * 1000}ms)`);
  assert.ok(bgTimeouts.length >= 2 && bgTimeouts.every(t => t > serverBudgetMs && t <= maxDurationSec * 1000), `background.js timeouts (${bgTimeouts.join(",")}) deben superar SERVER_BUDGET_MS y ser <= maxDuration`);
  assert.ok(svcTimeouts.length >= 3 && svcTimeouts.every(t => t > serverBudgetMs && t <= maxDurationSec * 1000), `GroqAiService.js timeouts (${svcTimeouts.join(",")}) deben superar SERVER_BUDGET_MS y ser <= maxDuration`);

  // (e) Reenvío de metadata (brand/variant/category) desde AdminInvoiceBatchView.js -> GroqAiService.js
  assert.ok(/regenerateApprovalDescriptionWithAi[\s\S]{0,1200}cleanCatalogDescriptionWithMeta\([\s\S]{0,300}brand:\s*p\.detectedBrand\s*\|\|\s*p\.brand[\s\S]{0,120}variant:\s*p\.variant/m.test(batchJs), "regenerateApprovalDescriptionWithAi debe reenviar brand y variant");
  assert.ok(/applyQuickPasteDraft[\s\S]{0,3200}cleanCatalogDescriptionWithMeta\([\s\S]{0,350}brand:\s*parsed\.detectedBrand\s*\|\|\s*parsed\.brand[\s\S]{0,120}variant:\s*parsed\.variant/m.test(batchJs), "applyQuickPasteDraft debe reenviar brand y variant");

  let capturedSvcReq = null;
  globalThis.fetch = async (url, opts) => {
    capturedSvcReq = { url, body: JSON.parse(opts.body) };
    return {
      ok: true,
      json: async () => ({
        catalogDescription: "Mando BEITONG KP20.\n• Macro: Soportado",
        suggestedTitle: "Mando BEITONG KP20",
        detectedBrand: "BEITONG",
        aiProvider: "groq",
        aiModel: "qwen/qwen3.8-27b",
        researchUsed: true
      })
    };
  };
  try {
    const svcOut = await cleanCatalogDescriptionWithMeta("Mando BEITONG KP20", "Joysticks TMR", {
      brand: "BEITONG",
      variant: "KP20 Estándar",
      category: "Gaming"
    });
    assert.equal(capturedSvcReq.url, "/api/groq-copy");
    assert.equal(capturedSvcReq.body.brand, "BEITONG");
    assert.equal(capturedSvcReq.body.variant, "KP20 Estándar");
    assert.equal(capturedSvcReq.body.category, "Gaming");
    assert.equal(svcOut.detectedBrand, "BEITONG");
    assert.equal(svcOut.suggestedTitle, "Mando BEITONG KP20");
    assert.equal(svcOut.researchUsed, true);
  } finally {
    globalThis.fetch = origFetch;
  }
}

// 16. Aceptación & Regresión R1–R5: Nombre opcional web_store, extracción limpia Temu/AliExpress/genérica, extras_lista, System Prompt Universal JSON y subgrupos Haibane Renmei
{
  // R1 & R3: Estructura UI en popup.html + lógica en popup.js / background.js / firebase-api.js
  assert.ok(popupHtml.includes('id="store-optional-name-wrap"'), "R1: popup.html debe incluir #store-optional-name-wrap");
  assert.ok(popupHtml.includes('id="store-optional-product-name"'), "R1: popup.html debe incluir #store-optional-product-name");
  assert.ok(popupHtml.includes("Nombre real del producto (opcional)"), "R1: etiqueta clara para nombre opcional");
  assert.ok(popupHtml.includes('placeholder="Ej: GameSir Nova 2 Lite Rocket Edition"'), "R1: placeholder esperado en nombre opcional");
  assert.ok(
    popupHtml.indexOf('id="store-optional-name-wrap"') < popupHtml.indexOf('class="store-detected-bar"'),
    "R1: cuadro opcional debe mostrarse arriba de .store-detected-bar"
  );

  assert.ok(popupHtml.includes('id="btn-toggle-store-extras"'), "R3: popup.html debe incluir botón desplegable de extras");
  assert.ok(popupHtml.includes("➕ Agregar extras / accesorios"), "R3: texto exacto del botón desplegable");
  assert.ok(/id="btn-toggle-store-extras"[^>]*aria-expanded="false"/.test(popupHtml), "R3: botón de extras colapsado por defecto");
  assert.ok(/id="store-extras-panel"[^>]*style="display:\s*none;?"/.test(popupHtml), "R3: panel de extras oculto por defecto");
  assert.ok(
    popupHtml.includes('placeholder="Separa cada extra con comas. Ej: base de carga, carcasa protectora, dongle USB"'),
    "R3: placeholder exacto en campo de extras"
  );
  assert.ok(
    popupHtml.indexOf('id="btn-toggle-store-extras"') < popupHtml.indexOf('id="btn-scan-store-product"') &&
    popupHtml.indexOf('id="store-extras-panel"') < popupHtml.indexOf('id="btn-scan-store-product"'),
    "R3: bloque de extras debe ubicarse justo antes de #btn-scan-store-product"
  );

  assert.ok(/optionalWrap\.style\.display\s*=\s*"flex";/.test(popupJs), "R1: #store-optional-name-wrap visible para todas las tiendas web (Temu, AliExpress, web_store, etc.)");
  assert.ok(!/if\s*\(resolvedSource\s*!==\s*"web_store"\)\s*return\s*""/.test(popupJs), "R1: getActiveStoreOptionalProductName aplica a todas las tiendas web");
  assert.ok(popupJs.includes("extras_lista:") && popupJs.includes("titulo:") && popupJs.includes("descripcion_cruda:"), "R3: popup.js envía extras_lista junto con titulo y descripcion_cruda");
  assert.ok(backgroundJs.includes("const effectiveTitle = productName || draft.title") && backgroundJs.includes("extras_lista: extrasList"), "R1/R3: background.js prioriza productName y reenvía extras_lista a /api/groq-copy");

  // Importar popup.js con mocks mínimos de DOM/chrome para probar parseExtrasList en ejecución real
  const prevGlobals = {
    document: globalThis.document,
    chrome: globalThis.chrome,
    localStorage: globalThis.localStorage
  };
  const noopEl = () => ({
    style: {},
    classList: { toggle: () => {}, add: () => {}, remove: () => {} },
    dataset: {},
    addEventListener: () => {},
    setAttribute: () => {},
    getAttribute: () => null,
    querySelectorAll: () => [],
    querySelector: () => null,
    focus: () => {},
    value: "",
    textContent: ""
  });
  globalThis.document = {
    getElementById: () => noopEl(),
    querySelectorAll: () => [],
    querySelector: () => null
  };
  globalThis.chrome = {
    storage: { local: { get: (_k, cb) => cb?.({}), set: (_v, cb) => cb?.() } },
    runtime: { sendMessage: () => {}, onMessage: { addListener: () => {} } },
    tabs: { query: async () => [] }
  };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };

  try {
    const { parseExtrasList } = await import("../extensions/marketplace-sync/popup.js");
    assert.deepEqual(parseExtrasList("base de carga, carcasa, dongle.", false), [], "R3: si está cerrado devuelve []");
    assert.deepEqual(parseExtrasList("   ", true), [], "R3: si está vacío devuelve []");
    assert.deepEqual(
      parseExtrasList("base de carga, carcasa, dongle.", true),
      ["base de carga", "carcasa", "dongle"],
      "R3: divide por comas, limpia espacios y punto final"
    );
    assert.deepEqual(
      parseExtrasList(" base de carga , , carcasa protectora , dongle USB. ", true),
      ["base de carga", "carcasa protectora", "dongle USB"],
      "R3: descarta elementos vacíos y recorta espacios extremos"
    );
  } finally {
    globalThis.document = prevGlobals.document;
    globalThis.chrome = prevGlobals.chrome;
    globalThis.localStorage = prevGlobals.localStorage;
  }

  // R1 & R3: Persistencia en normalizeStoreDraftPayload y saveStoreDraft
  const r1DraftNorm = normalizeStoreDraftPayload(
    {
      title: "Control Gamer Genérico Inalámbrico",
      optionalProductName: "GameSir Nova 2 Lite Rocket Edition",
      extrasList: ["base de carga", "carcasa protectora", "dongle USB"],
      images: ["https://shop.example.com/img/rocket.jpg"],
      specs: ["Bluetooth 5.3"]
    },
    "https://shop.example.com/p/controller"
  );
  assert.equal(r1DraftNorm.title, "GameSir Nova 2 Lite Rocket Edition", "R1: optionalProductName priorizado en normalizeStoreDraftPayload");
  assert.equal(r1DraftNorm.optionalProductName, "GameSir Nova 2 Lite Rocket Edition");
  assert.deepEqual(r1DraftNorm.extrasList, ["base de carga", "carcasa protectora", "dongle USB"]);

  const origFetchR1 = globalThis.fetch;
  let capturedR1Fields = null;
  globalThis.fetch = async (_u, opts) => {
    capturedR1Fields = JSON.parse(opts.body).fields;
    return { ok: true, json: async () => ({ name: "projects/test/documents/dev_rewards_catalog/DRAFT-R1" }) };
  };
  try {
    const savedR1 = await saveStoreDraft({
      ...r1DraftNorm,
      id: "DRAFT-R1",
      seoTags: ["mando gamer", "gamesir", "nova 2 lite", "base de carga", "pc", "switch"]
    }, "dev_rewards_catalog");
    assert.equal(capturedR1Fields.optionalProductName.stringValue, "GameSir Nova 2 Lite Rocket Edition");
    assert.deepEqual(capturedR1Fields.extrasList.arrayValue.values.map(v => v.stringValue), ["base de carga", "carcasa protectora", "dongle USB"]);
    assert.equal(capturedR1Fields.seoTags.arrayValue.values.length, 6);
    assert.deepEqual(savedR1.extrasList, ["base de carga", "carcasa protectora", "dongle USB"]);
  } finally {
    globalThis.fetch = origFetchR1;
  }

  // R2: Temu (nodos de texto no-heading <= 80 chars para "Explora tus intereses" + rawData markers), AliExpress (solo imageModule/skuModule, sin recommendModule) y web_store genérica
  const origDocR2 = globalThis.document;
  const origLocR2 = globalThis.location;
  const origWinR2 = globalThis.window;
  const runScraper = new Function("document", "location", "window", "getComputedStyle", `return (${extractStoreProductFromPage.toString()})();`);

  const mkNode = (tag, { cls = "", id = "", attrs = {}, text = "", children = [], natW = 600, natH = 600, rect = { top: 100, left: 100, width: 400, height: 400 } } = {}) => {
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      className: cls,
      id,
      textContent: text,
      naturalWidth: natW,
      naturalHeight: natH,
      src: attrs.src || "",
      currentSrc: attrs.src || "",
      children: [],
      parentElement: null,
      previousElementSibling: null,
      getAttribute: (k) => (k === "class" ? cls : (k === "id" ? id : (attrs[k] ?? null))),
      getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }),
      contains(target) { return this === target || this.children.some(c => c.contains?.(target)); },
      closest(sel) {
        const parts = sel.split(",").map(s => s.trim()).filter(Boolean);
        let cur = this;
        while (cur) {
          for (const p of parts) {
            if (p === cur.tagName.toLowerCase()) return cur;
            const mAttr = p.match(/^\[([a-z-]+)\*="([^"]+)"\]$/i);
            if (mAttr) {
              const val = String(cur.getAttribute(mAttr[1]) || "").toLowerCase();
              if (val.includes(mAttr[2].toLowerCase())) return cur;
            }
          }
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(",").map(s => s.trim()).filter(Boolean);
        const matchPart = (n, p) => {
          if (p === n.tagName.toLowerCase()) return true;
          if (p === 'h1[data-pl="product-title"]' && n.tagName === "H1" && n.getAttribute("data-pl") === "product-title") return true;
          if (p === '[role="heading"]' && n.getAttribute("role") === "heading") return true;
          if (p === '[role="radiogroup"]' && n.getAttribute("role") === "radiogroup") return true;
          const mAttr = p.match(/^\[([a-z-]+)\*="([^"]+)"\]$/i);
          if (mAttr) {
            return String(n.getAttribute(mAttr[1]) || "").toLowerCase().includes(mAttr[2].toLowerCase());
          }
          return false;
        };
        const walk = (node) => {
          for (const c of node.children || []) {
            if (parts.some(p => matchPart(c, p))) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      }
    };
    children.forEach((c, i) => {
      c.parentElement = el;
      c.previousElementSibling = i > 0 ? children[i - 1] : null;
      el.children.push(c);
    });
    return el;
  };

  try {
    // R2a: Temu con título "Explora tus intereses" en <div> plano (no <h2>) debajo del hero
    const temuNonHeadingBody = mkNode("body", {
      children: [
        mkNode("h1", { attrs: { "data-pl": "product-title" }, text: "Mouse Gamer Temu Pro", rect: { top: 80, left: 680, width: 500, height: 50 } }),
        mkNode("img", { attrs: { src: "https://img.kwcdn.com/product/open/temu-hero-r2.jpg" }, natW: 800, natH: 800, rect: { top: 90, left: 80, width: 500, height: 500 } }),
        mkNode("img", { attrs: { src: "https://img.kwcdn.com/product/open/temu-thumb-r2.jpg" }, natW: 120, natH: 120, rect: { top: 120, left: 10, width: 60, height: 60 } }),
        mkNode("div", {
          cls: "_obf_section_wrap",
          rect: { top: 980, left: 40, width: 1200, height: 500 },
          children: [
            mkNode("div", { cls: "_obf_title", text: "Explora tus intereses", rect: { top: 980, left: 40, width: 320, height: 32 } }),
            mkNode("img", { attrs: { src: "https://img.kwcdn.com/product/open/decoy-nonheading-interest.jpg" }, natW: 320, natH: 320, rect: { top: 1040, left: 60, width: 220, height: 220 } })
          ]
        })
      ]
    });
    const temuR2Out = runScraper(
      { title: "Mouse Gamer Temu Pro", body: temuNonHeadingBody, querySelector: (s) => temuNonHeadingBody.querySelector(s), querySelectorAll: (s) => temuNonHeadingBody.querySelectorAll(s) },
      { hostname: "www.temu.com", href: "https://www.temu.com/ni/mouse-pro.html" },
      { innerWidth: 1440 },
      () => ({ textDecorationLine: "none" })
    );
    assert.ok(temuR2Out.images.includes("https://img.kwcdn.com/product/open/temu-hero-r2.jpg"));
    assert.ok(temuR2Out.images.includes("https://img.kwcdn.com/product/open/temu-thumb-r2.jpg"));
    assert.ok(!temuR2Out.images.some(u => u.includes("decoy-nonheading-interest")), "R2: Temu debe excluir sección 'Explora tus intereses' aunque use <div> en lugar de <h2>");
    assert.ok(temuR2Out._debug.cutoffTop !== null && temuR2Out._debug.cutoffTop <= 980, "R2: cutoffTop debe fijarse en el nodo de texto no-heading");

    // R2b: AliExpress solo toma imageModule y skuModule, ignorando recommendModule / crossLinkModule
    const aliRecOut = runScraper(
      { title: "AliExpress", body: {}, querySelector: () => null, querySelectorAll: () => [] },
      { hostname: "www.aliexpress.com", href: "https://www.aliexpress.com/item/100500888.html" },
      {
        innerWidth: 1440,
        runParams: {
          data: {
            titleModule: { subject: "Teclado Mecánico Aula F75" },
            imageModule: { imagePathList: ["https://ae01.alicdn.com/kf/AulaF75-main.jpg_640x640.jpg_.webp"] },
            skuModule: { productSKUPropertyList: [{ skuPropertyValues: [{ skuPropertyImagePath: "https://ae01.alicdn.com/kf/AulaF75-sku.jpg_220x220.jpg_.avif" }] }] },
            recommendModule: { productList: [{ imageUrl: "https://ae01.alicdn.com/kf/DecoyRecommendAli.jpg" }] },
            crossLinkModule: { items: [{ imageUrl: "https://ae01.alicdn.com/kf/DecoyCrossLinkAli.jpg" }] }
          }
        }
      },
      () => ({ textDecorationLine: "none" })
    );
    assert.deepEqual(aliRecOut.images, [
      "https://ae01.alicdn.com/kf/AulaF75-main.jpg",
      "https://ae01.alicdn.com/kf/AulaF75-sku.jpg"
    ], "R2: AliExpress debe extraer solo imageModule/skuModule sin recommendModule/crossLinkModule");

    // R2c: Tienda genérica (web_store) filtra secciones recomendadas/relacionadas
    const webStoreBody = mkNode("body", {
      children: [
        mkNode("h1", { text: "GameSir Nova 2 Lite", rect: { top: 60, left: 600, width: 500, height: 48 } }),
        mkNode("div", {
          cls: "product-gallery",
          rect: { top: 80, left: 60, width: 480, height: 480 },
          children: [
            mkNode("img", { attrs: { src: "https://shop.example.com/img/main-1.jpg" }, natW: 800, natH: 800, rect: { top: 80, left: 60, width: 450, height: 450 } }),
            mkNode("img", { attrs: { src: "https://shop.example.com/img/main-2.jpg" }, natW: 800, natH: 800, rect: { top: 540, left: 60, width: 80, height: 80 } })
          ]
        }),
        mkNode("section", {
          cls: "related-products-carousel",
          rect: { top: 1100, left: 40, width: 1200, height: 350 },
          children: [
            mkNode("h2", { text: "Productos relacionados", rect: { top: 1100, left: 40, width: 400, height: 36 } }),
            mkNode("img", { attrs: { src: "https://shop.example.com/img/decoy-related-store.jpg" }, natW: 300, natH: 300, rect: { top: 1160, left: 60, width: 220, height: 220 } })
          ]
        })
      ]
    });
    const webStoreOut = runScraper(
      { title: "Tienda", body: webStoreBody, querySelector: (s) => webStoreBody.querySelector(s), querySelectorAll: (s) => webStoreBody.querySelectorAll(s) },
      { hostname: "www.tienda-ejemplo.com", href: "https://www.tienda-ejemplo.com/p/gamepad" },
      { innerWidth: 1440 },
      () => ({ textDecorationLine: "none" })
    );
    assert.ok(webStoreOut.images.includes("https://shop.example.com/img/main-1.jpg"));
    assert.ok(webStoreOut.images.includes("https://shop.example.com/img/main-2.jpg"));
    assert.ok(!webStoreOut.images.some(u => u.includes("decoy-related-store")), "R2: tienda genérica debe excluir 'Productos relacionados'");
  } finally {
    globalThis.document = origDocR2;
    globalThis.location = origLocR2;
    globalThis.window = origWinR2;
  }

  // R1 & R4: api/groq-copy.js (System Prompt Universal Adaptativo JSON, productName priority, zero-hallucination cuando vacío, extras_lista priority, alerta de imágenes y 6–10 etiquetas limpias)
  {
    const origFetch = globalThis.fetch;
    const prevEnv = {
      GROQ_API_KEYS: process.env.GROQ_API_KEYS,
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      OPENROUTER_API_KEYS: process.env.OPENROUTER_API_KEYS,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      OMNIROUTE_API_KEY: process.env.OMNIROUTE_API_KEY
    };
    process.env.GROQ_API_KEYS = "test-groq-r4-key";
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEYS;
    delete process.env.OMNIROUTE_API_KEY;

    let capturedSysPrompt = "";
    let capturedUserMsg = "";
    let yahooHits = 0;

    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("search.yahoo.com")) {
        yahooHits++;
        return {
          ok: true,
          text: async () => '<div class="compText"><p>GameSir Nova 2 Lite Rocket Edition features Hall Effect sticks, microswitch D-pad and 1000Hz polling.</p></div>'
        };
      }
      if (u.includes("api.groq.com/openai/v1/chat/completions")) {
        const body = JSON.parse(opts.body);
        if (Array.isArray(body.tools) && body.tools.some(t => t.type === "browser_search")) {
          return {
            ok: true,
            json: async () => ({
              choices: [{ message: { content: "• GameSir Nova 2 Lite: Hall Effect sticks, microswitch D-pad, tri-mode connectivity" } }]
            })
          };
        }
        capturedSysPrompt = body.messages?.[0]?.content || "";
        capturedUserMsg = body.messages?.[1]?.content || "";
        if (capturedUserMsg.includes("Rocket Edition")) {
          return {
            ok: true,
            json: async () => ({
              choices: [{
                message: {
                  content: '```json\n' + JSON.stringify({
                    titulo_limpio: "Mando Inalámbrico GameSir Nova 2 Lite Rocket Edition",
                    descripcion: [
                      "🎮 Domina cada partida con precisión profesional; incluye base de carga y dongle sin costo adicional.",
                      "**Rendimiento y Experiencia**",
                      "🎮 **Joysticks:** Hall Effect (sensores magnéticos precisos que evitan desgaste/drift)",
                      "**Diseño y Construcción**",
                      "🛡️ **Cruceta:** Microswitches táctiles de respuesta rápida",
                      "📦 **Contenido del paquete:**",
                      "• 🎮 Mando GameSir Nova 2 Lite Rocket Edition",
                      "• 🔌 Base de carga"
                    ].join("\n"),
                    etiquetas: ["Mando Gamer!", "GameSir", "Nova 2 Lite", "Base de Carga", "Dongle USB", "Control PC", "Gamepad", "Switch", "Extra 9", "Extra 10", "Extra 11"]
                  }) + '\n```'
                }
              }]
            })
          };
        }
        // Simular intento de alucinación del LLM cuando productName está vacío y el producto es genérico
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  titulo_limpio: "Lámpara LED Escritorio FakeBrand",
                  detectedBrand: "FakeBrand",
                  descripcion: "✨ Ilumina tu escritorio con luz uniforme y regulable.\n**Diseño y Materiales**\n💡 **Iluminación:** LED regulable en 3 tonos\n📏 **Estructura:** Brazo plegable compacto",
                  etiquetas: ["lampara led", "escritorio"]
                })
              }
            }]
          })
        };
      }
      throw new Error(`Unexpected fetch URL in R1/R4 test: ${u}`);
    };

    const invokeClean = async (reqBody) => {
      let statusCode = 0;
      let payload = null;
      await groqCopyHandler(
        { method: "POST", body: reqBody },
        { setHeader: () => {}, status: (c) => { statusCode = c; return { json: (d) => { payload = d; }, end: () => {} }; } }
      );
      return { statusCode, payload };
    };

    try {
      // R1/R4a: Con productName + extras_lista
      const withNameRes = await invokeClean({
        action: "clean-catalog-description",
        titulo: "Controlador inalámbrico para juegos de alta calidad",
        productName: "GameSir Nova 2 Lite Rocket Edition",
        descripcion_cruda: "Conectividad Bluetooth y USB-C",
        extras_lista: ["base de carga", "carcasa protectora", "dongle receptor"]
      });
      assert.equal(withNameRes.statusCode, 200);
      assert.ok(capturedSysPrompt.includes('"titulo_limpio"'), "R4: System Prompt debe solicitar estructura JSON exacta");
      assert.ok(capturedSysPrompt.includes("📦 **Contenido del paquete:**"), "R4: System Prompt debe instruir encabezado de paquete");
      assert.ok(capturedSysPrompt.includes("⚠️ Revisar en imágenes: [Confirmar accesorios incluidos en la caja]"), "R4: System Prompt debe incluir alerta de fallback de caja");
      assert.ok(capturedUserMsg.includes("GameSir Nova 2 Lite Rocket Edition"), "R1: productName se prioriza en contexto LLM");
      assert.ok(capturedUserMsg.includes('extras_lista: ["base de carga","carcasa protectora","dongle receptor"]'), "R4: extras_lista enviada al LLM");
      assert.equal(withNameRes.payload.titulo_limpio, "Mando Inalámbrico GameSir Nova 2 Lite Rocket Edition");
      assert.equal(withNameRes.payload.suggestedTitle, withNameRes.payload.titulo_limpio);
      assert.ok(withNameRes.payload.descripcion.includes("Carcasa protectora"), "R4: extras faltantes de extras_lista se inyectan capitalizados en Contenido del paquete");
      assert.ok(withNameRes.payload.descripcion.includes("Dongle receptor"), "R4: dongle receptor faltante se inyecta en Contenido del paquete");
      assert.ok(/base de carga/i.test(withNameRes.payload.descripcion));
      assert.ok(!withNameRes.payload.descripcion.includes("Revisar en imágenes"), "R4: no debe emitir alerta si hay extras_lista");
      assert.ok(Array.isArray(withNameRes.payload.etiquetas) && withNameRes.payload.etiquetas.length >= 6 && withNameRes.payload.etiquetas.length <= 10, "R4: etiquetas normalizadas entre 6 y 10");
      assert.ok(withNameRes.payload.etiquetas.every(t => t === t.toLowerCase() && /^[a-z0-9\s]+$/.test(t)), "R4: etiquetas en minúsculas y sin caracteres especiales");
      assert.deepEqual(withNameRes.payload.seoTags, withNameRes.payload.etiquetas);

      // R1/R4b: Sin productName y sin contenido de caja -> cero alucinaciones + alerta ⚠️ Revisar en imágenes
      yahooHits = 0;
      const noNameRes = await invokeClean({
        action: "clean-catalog-description",
        titulo: "Lámpara LED Plegable para Escritorio",
        descripcion_cruda: "Luz LED regulable en 3 tonos\nBrazo plegable compacto"
      });
      assert.equal(noNameRes.statusCode, 200);
      assert.equal(yahooHits, 0, "R1: producto genérico sin marca/productName no debe buscar en la web");
      assert.ok(capturedSysPrompt.includes("CERO ALUCINACIONES DE MODELO"), "R1: System Prompt debe activar guardia Cero Alucinaciones cuando productName está vacío");
      assert.ok(!noNameRes.payload.titulo_limpio.includes("FakeBrand"), "R1: backend debe purgar marca alucinada que no figura en los datos de entrada");
      assert.equal(noNameRes.payload.detectedBrand, "");
      assert.ok(noNameRes.payload.descripcion.includes("⚠️ Revisar en imágenes: [Confirmar accesorios incluidos en la caja]"), "R4: sin contenido en texto ni extras_lista debe agregar alerta exacta");
      assert.ok(noNameRes.payload.etiquetas.length >= 6 && noNameRes.payload.etiquetas.length <= 10, "R4: rellena determinísticamente hasta 6–10 etiquetas limpias");
    } finally {
      globalThis.fetch = origFetch;
      Object.entries(prevEnv).forEach(([k, v]) => {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      });
    }
  }

  // R4: GroqAiService + RewardModel tags/extrasList + Admin DOM/JS auto-fill
  {
    const origFetch = globalThis.fetch;
    let svcBody = null;
    globalThis.fetch = async (_u, opts) => {
      svcBody = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({
          titulo_limpio: "Taladro Percutor Deko 20V",
          descripcion: "🛠️ Potencia profesional para hogar y taller.\n**Potencia y Uso**\n⚡ **Motor:** Brushless (mayor potencia y vida útil)",
          etiquetas: ["taladro percutor", "deko", "taladro 20v", "herramienta", "bateria", "hogar"],
          detectedBrand: "Deko",
          aiProvider: "groq",
          aiModel: "qwen/qwen3.8-27b",
          researchUsed: false
        })
      };
    };
    try {
      const resSvc = await cleanCatalogDescriptionWithMeta("Taladro inalámbrico", "20V sin escobillas", {
        extras_lista: ["2 baterías", "maletín rígido"],
        productName: "Deko DKCD20FU"
      });
      assert.equal(svcBody.titulo, "Taladro inalámbrico");
      assert.equal(svcBody.descripcion_cruda, "20V sin escobillas");
      assert.deepEqual(svcBody.extras_lista, ["2 baterías", "maletín rígido"]);
      assert.equal(svcBody.productName, "Deko DKCD20FU");
      assert.equal(resSvc.titulo_limpio, "Taladro Percutor Deko 20V");
      assert.equal(resSvc.etiquetas.length, 6);
      assert.deepEqual(resSvc.seoTags, resSvc.etiquetas);
    } finally {
      globalThis.fetch = origFetch;
    }

    const rmTags = new RewardModel({
      id: "REW-TAGS-01",
      title: "Taladro Deko 20V",
      priceUsd: 55,
      stock: 1,
      status: "ACTIVE",
      seoTags: ["Taladro Percutor", "DEKO", "deko", "Herramienta"],
      extras_list: ["2 baterías", "maletín rígido"]
    });
    assert.deepEqual(rmTags.seoTags, ["taladro percutor", "deko", "herramienta"]);
    assert.deepEqual(rmTags.toJSON().tags, ["taladro percutor", "deko", "herramienta"]);
    assert.deepEqual(rmTags.toJSON().extrasList, ["2 baterías", "maletín rígido"]);
    assert.deepEqual(rmTags.toJSON().extras_list, ["2 baterías", "maletín rígido"]);

    assert.ok(adminHtml.includes('id="prod-tags"'), "R4: admin.html debe incluir campo editable #prod-tags");
    assert.ok(adminHtml.includes('id="approval-product-tags-input"'), "R4: admin.html debe incluir campo editable #approval-product-tags-input");
    assert.ok(batchJs.includes('document.getElementById("prod-tags")') && batchJs.includes('document.getElementById("approval-product-tags-input")'), "R4: AdminInvoiceBatchView.js debe auto-rellenar y leer etiquetas");
  }

  // R5: Clasificación de subgrupos dinámicos Regla D + Contenido del paquete + conteo + CSS Haibane Renmei
  {
    const sampleDesc = [
      "🎮 **Domina cualquier partida** con respuesta instantánea e incluye base de carga.",
      "**Rendimiento y Experiencia**",
      "⚡ **Tasa de sondeo:** 1000 Hz (respuesta ultrarrápida sin latencia)",
      "🎮 **Joysticks:** Hall Effect (sensores magnéticos que evitan drift)",
      "**Diseño y Construcción**",
      "📏 **Peso:** 230 g ergonómico",
      "**Conectividad y Compatibilidad**",
      "🔌 **Modos:** Tri-modo USB-C, 2.4G y Bluetooth 5.3",
      "Potencia y Batería",
      "🔋 **Autonomía:** 600 mAh recargable",
      "📦 **Contenido del paquete:**",
      "• 🎮 Mando GameSir Nova 2 Lite",
      "• 🔌 Base de carga",
      "⚠️ Revisar en imágenes: [Confirmar cable USB-C]"
    ].join("\n");

    const parsed = parseProductDescription(sampleDesc);
    const classified = classifyProductSpecs(parsed.specs);
    const sections = classified.filter(e => e.kind === "section");
    const nonSections = classified.filter(e => e.kind !== "section");

    assert.equal(sections.length, 5, "R5: debe detectar los 4 subgrupos dinámicos de Regla D + Contenido del paquete");
    assert.deepEqual(
      sections.map(s => s.label),
      ["Rendimiento y Experiencia", "Diseño y Construcción", "Conectividad y Compatibilidad", "Potencia y Batería", "Contenido del paquete"]
    );
    assert.deepEqual(
      sections.map(s => s.theme),
      ["performance", "design", "connectivity", "performance", "package"],
      "R5: cada subgrupo debe recibir su tema Haibane Renmei correspondiente"
    );
    assert.equal(parsed.specsCount, nonSections.length, "R5: specsCount NO debe contabilizar encabezados de subgrupo");
    assert.equal(countProductSpecs(parsed.specs), 8, "R5: 5 specs kv + 2 items paquete + 1 alerta = 8, excluyendo 5 encabezados");
    assert.ok(!classified.some(e => e.kind === "text" && /rendimiento|diseño|conectividad|potencia|contenido del paquete/i.test(e.text)), "R5: encabezados no deben clasificarse como tarjetas planas ▸");
    assert.equal(classified.find(e => e.kind === "alert")?.label, "Revisar en imágenes", "R5: alerta no debe clasificarse como encabezado");
    assert.ok(classified.every(e => !/\*\*/.test(e.label) && !/\*\*/.test(e.value) && !/\*\*/.test(e.text)), "R5: ningún nodo clasificado debe conservar asteriscos markdown **");
    assert.equal(stripSpecMarkdown("**Etiqueta:** Valor __limpio__"), "Etiqueta: Valor limpio");
    assert.equal(classifySpecLine("⚡ **Motor:** Brushless").kind, "kv", "R5: viñeta con Etiqueta: Valor no debe confundirse con encabezado");
    assert.equal(resolveSpecSectionTheme("Materiales y Medidas"), "design");

    const catalogViewJs = fs.readFileSync(path.join(root, "js/views/customer/CustomerCatalogView.js"), "utf8");
    const clientCss = fs.readFileSync(path.join(root, "css/client.css"), "utf8");
    const lightboxCss = fs.readFileSync(path.join(root, "css/modals/lightbox.css"), "utf8");

    assert.ok(catalogViewJs.includes("renderHaibaneSectionHeaderHtml") && catalogViewJs.includes("classifyProductSpecs") && catalogViewJs.includes("stripSpecMarkdown"), "R5: CustomerCatalogView debe usar renderHaibaneSectionHeaderHtml y limpiar markdown");
    assert.ok(catalogViewJs.includes('li:not(.spec-section-li)'), "R5: toggleRewardSpecs no debe contar encabezados de subgrupo");
    assert.ok(adminAppJs.includes("classifyProductSpecs") && adminAppJs.includes("countProductSpecs"), "R5: admin-app.js debe usar classifyProductSpecs y countProductSpecs");

    for (const cls of ["haibane-sec-performance", "haibane-sec-design", "haibane-sec-connectivity", "haibane-sec-features", "haibane-sec-package"]) {
      assert.ok(clientCss.includes(cls), `R5: css/client.css debe definir estilos para .${cls}`);
      assert.ok(lightboxCss.includes(cls), `R5: css/modals/lightbox.css debe definir estilos para .${cls}`);
    }

    // Gate 2 regresión (RewardModel): viñetas en Title Case NO se reclasifican como encabezados y **Subgrupo** conserva negrita intacta
    const bulletTitleCaseDesc = [
      "✨ Control versátil para juego diario.",
      "**Rendimiento y Experiencia**",
      "• Joysticks Hall Effect",
      "• Diseño Ergonómico",
      "📦 **Contenido del paquete:**",
      "• 🔌 Base de carga"
    ].join("\n");
    const parsedBulletTitle = parseProductDescription(bulletTitleCaseDesc);
    assert.equal(parsedBulletTitle.specsCount, 3, "Gate 2: • Joysticks Hall Effect y • Diseño Ergonómico deben contarse como specs reales junto a Base de carga");
    assert.deepEqual(
      parsedBulletTitle.classifiedSpecs.filter(e => e.kind === "section").map(e => e.label),
      ["Rendimiento y Experiencia", "Contenido del paquete"],
      "Gate 2: **Rendimiento y Experiencia** y 📦 **Contenido del paquete:** siguen detectándose sin que LEADING_BULLET_RE rompa **"
    );
    assert.ok(
      parsedBulletTitle.classifiedSpecs.some(e => e.kind === "text" && e.text === "Joysticks Hall Effect") &&
      parsedBulletTitle.classifiedSpecs.some(e => e.kind === "text" && e.text === "Diseño Ergonómico"),
      "Gate 2: viñetas Title Case deben permanecer como ítems reales"
    );
  }

  // Gate 2 regresión (store-scraper.js): top: undefined no contamina cutoffTop con NaN y <script> con recommend/goodsList <= 200 se omite
  {
    const origDocG2 = globalThis.document;
    const origLocG2 = globalThis.location;
    const origWinG2 = globalThis.window;
    const runScraperG2 = new Function("document", "location", "window", "getComputedStyle", `return (${extractStoreProductFromPage.toString()})();`);

    try {
      const mkSimple = (tag, { cls = "", attrs = {}, text = "", children = [], rect = null } = {}) => {
        const el = {
          nodeType: 1,
          tagName: tag.toUpperCase(),
          className: cls,
          id: "",
          textContent: text,
          naturalWidth: 600,
          naturalHeight: 600,
          src: attrs.src || "",
          currentSrc: attrs.src || "",
          children: [],
          parentElement: null,
          previousElementSibling: null,
          getAttribute: (k) => (k === "class" ? cls : (attrs[k] ?? null)),
          getBoundingClientRect: () => rect || { width: 200, height: 200 },
          contains(target) { return this === target || this.children.some(c => c.contains?.(target)); },
          closest: () => null,
          querySelector: (s) => el.querySelectorAll(s)[0] || null,
          querySelectorAll(sel) {
            const out = [];
            const parts = sel.split(",").map(s => s.trim()).filter(Boolean);
            const walk = (n) => {
              for (const c of n.children || []) {
                if (parts.some(p => p === c.tagName.toLowerCase())) out.push(c);
                walk(c);
              }
            };
            walk(this);
            return out;
          }
        };
        children.forEach((c, i) => {
          c.parentElement = el;
          c.previousElementSibling = i > 0 ? children[i - 1] : null;
          el.children.push(c);
        });
        return el;
      };

      const nanBody = mkSimple("body", {
        children: [
          mkSimple("h1", { text: "Control Temu Sin Top", rect: { top: 80, left: 600, width: 400, height: 40 } }),
          mkSimple("img", { attrs: { src: "https://img.kwcdn.com/product/open/temu-g2-hero.jpg" }, rect: { top: 100, left: 80, width: 480, height: 480 } }),
          mkSimple("h2", { text: "Explora tus intereses", rect: { left: 40, width: 300, height: 32 } }),
          mkSimple("script", {
            text: '{"recommend":{"gallery":[{"url":"https://img.kwcdn.com/product/open/decoy-early-rec.jpg"}]},"goodsList":[{"url":"https://img.kwcdn.com/product/open/decoy-early-list.jpg"}],"goodsName":"Control Temu Sin Top"}'
          })
        ]
      });

      const g2Out = runScraperG2(
        {
          title: "Control Temu Sin Top",
          body: nanBody,
          querySelector: (s) => nanBody.querySelector(s),
          querySelectorAll: (s) => {
            if (s === "script:not([src])") return nanBody.querySelectorAll("script");
            return nanBody.querySelectorAll(s);
          }
        },
        { hostname: "www.temu.com", href: "https://www.temu.com/ni/control-g2.html" },
        { innerWidth: 1440 },
        () => ({ textDecorationLine: "none" })
      );
      assert.equal(Number.isNaN(g2Out._debug.cutoffTop), false, "Gate 2: top: undefined no debe producir cutoffTop = NaN");
      assert.equal(g2Out._debug.cutoffTop, null, "Gate 2: cutoffTop permanece null si ningún nodo tiene top numérico");
      assert.ok(g2Out.images.includes("https://img.kwcdn.com/product/open/temu-g2-hero.jpg"));
      assert.ok(!g2Out.images.some(u => /decoy-early-(rec|list)/.test(u)), "Gate 2: script inline con recommend/goodsList en índice <= 200 debe omitirse");
    } finally {
      globalThis.document = origDocG2;
      globalThis.location = origLocG2;
      globalThis.window = origWinG2;
    }
  }

  // Gate 2 regresión (api/groq-copy.js): optionalProductName no debe contaminarse con fallbackBrand raspada
  {
    const origFetchG2 = globalThis.fetch;
    const prevEnvG2 = {
      GROQ_API_KEYS: process.env.GROQ_API_KEYS,
      OPENROUTER_API_KEYS: process.env.OPENROUTER_API_KEYS,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      OMNIROUTE_API_KEY: process.env.OMNIROUTE_API_KEY
    };
    process.env.GROQ_API_KEYS = "test-groq-g2-key";
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEYS;
    delete process.env.OMNIROUTE_API_KEY;

    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("search.yahoo.com")) {
        return { ok: true, text: async () => "" };
      }
      if (u.includes("api.groq.com/openai/v1/chat/completions")) {
        const body = JSON.parse(opts.body);
        if (Array.isArray(body.tools)) {
          return { ok: true, json: async () => ({ choices: [{ message: { content: "NO_VERIFIED_DATA" } }] }) };
        }
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  titulo_limpio: "Mando Inalámbrico Nova 2 Lite Rocket Edition",
                  descripcion: "🎮 Precisión competitiva lista para jugar.\n**Diseño**\n🎮 **Edición:** Rocket Edition",
                  etiquetas: ["mando gamer", "nova 2 lite", "rocket edition", "control pc", "bluetooth", "gamepad"]
                })
              }
            }]
          })
        };
      }
      throw new Error(`Unexpected fetch URL in Gate 2 groq test: ${u}`);
    };

    try {
      let statusCode = 0;
      let payload = null;
      await groqCopyHandler(
        {
          method: "POST",
          body: {
            action: "clean-catalog-description",
            titulo: "Controlador USB Genérico",
            brand: "Tienda oficial de LEFINEE",
            productName: "Nova 2 Lite Rocket Edition",
            descripcion_cruda: "Conectividad inalámbrica 2.4G y Bluetooth"
          }
        },
        { setHeader: () => {}, status: (c) => { statusCode = c; return { json: (d) => { payload = d; }, end: () => {} }; } }
      );
      assert.equal(statusCode, 200);
      assert.equal(payload.titulo_limpio, "Mando Inalámbrico Nova 2 Lite Rocket Edition", "Gate 2: con optionalProductName no debe añadir fallbackBrand raspada (LEFINEE)");
      assert.ok(!/lefinee/i.test(payload.titulo_limpio), "Gate 2: titulo_limpio conserva optionalProductName limpio");
    } finally {
      globalThis.fetch = origFetchG2;
      Object.entries(prevEnvG2).forEach(([k, v]) => {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      });
    }
  }
  // R1 regresión: deduplicación de accesorios en prompt, paquete y RewardModel
  {
    assert.equal(areAccessoriesEquivalent("dongle", "Dongle receptor 2.4 GHz"), true, "R1: dongle == Dongle receptor 2.4 GHz");
    assert.equal(areAccessoriesEquivalent("grips de agarre", "Grips de agarre"), true, "R1: grips de agarre == Grips de agarre");
    assert.equal(areAccessoriesEquivalent("grips de agarre", "Grips antideslizantes"), true, "R1: grips == Grips antideslizantes");
    assert.equal(areAccessoriesEquivalent("cable usb-c", "cable micro-usb"), false, "R1: interfaces distintas no colapsan");
    assert.equal(areAccessoriesEquivalent("dongle", "base de carga"), false, "R1: accesorios distintos no colapsan");

    assert.deepEqual(
      deduplicateExtrasList("dongle, Dongle receptor 2.4 GHz, grips de agarre, cable usb-c, base de carga, grips"),
      ["Dongle receptor 2.4 GHz", "grips de agarre", "cable usb-c", "base de carga"],
      "R1: deduplicateExtrasList conserva descripción más rica y preserva accesorios distintos"
    );

    // Repro 1: Attack Shark X3 Negro con extras "dongle, grips de agarre"
    const attackSharkPkg = [
      "• 🖱️ Ratón Attack Shark X3 Negro",
      "• 📡 Dongle receptor 2.4 GHz",
      "• 🎮 Grips de agarre",
      "• 📡 Dongle",
      "• 🎁 Grips de agarre"
    ];
    const dedupedAttack = deduplicatePackageLines(attackSharkPkg);
    assert.equal(dedupedAttack.length, 3, "R1: Attack Shark X3 Negro debe mantener exactamente 3 líneas sin duplicados");
    assert.equal(dedupedAttack.filter(x => /dongle|receptor/i.test(x.textOnly)).length, 1);
    assert.ok(dedupedAttack.some(x => /Dongle receptor 2\.4 GHz/i.test(x.textOnly)), "R1: conserva texto descriptivo Dongle receptor 2.4 GHz");
    assert.equal(dedupedAttack.filter(x => /grip/i.test(x.textOnly)).length, 1);

    const ensuredAttack = ensurePackageSectionAndExtras(
      "✨ Ratón ultraligero.\n**Rendimiento**\n⚡ **Sensor:** PAW3395\n📦 **Contenido del paquete:**\n" + attackSharkPkg.join("\n"),
      "Attack Shark X3 Negro",
      "Ratón Attack Shark X3 Negro con Dongle receptor 2.4 GHz y Grips de agarre",
      ["dongle", "grips de agarre"]
    );
    const pkgSliceAttack = ensuredAttack.split("📦 **Contenido del paquete:**")[1] || "";
    const pkgLinesAttack = pkgSliceAttack.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    assert.equal(pkgLinesAttack.length, 3, "R1: ensurePackageSectionAndExtras mantiene 3 líneas únicas");
    assert.equal(pkgLinesAttack.filter(l => /dongle|receptor/i.test(l)).length, 1, "R1: ensurePackageSectionAndExtras no duplica dongle");
    assert.equal(pkgLinesAttack.filter(l => /grip/i.test(l)).length, 1, "R1: ensurePackageSectionAndExtras no duplica grips");

    // Repro 2: XT3 negro con extras ["dongle", "grips de agarre"] + extra no solapado
    const ensuredXt3 = ensurePackageSectionAndExtras(
      "✨ Precisión gamer.\n📦 **Contenido del paquete:**\n• 🖱️ Ratón XT3 negro\n• 📡 Dongle receptor 2.4 GHz\n• 🎮 Grips de agarre",
      "XT3 negro",
      "XT3 negro incluye dongle receptor 2.4 GHz y grips de agarre",
      ["dongle", "grips de agarre", "estuche rígido"]
    );
    const pkgSliceXt3 = ensuredXt3.split("📦 **Contenido del paquete:**")[1] || "";
    const pkgLinesXt3 = pkgSliceXt3.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    assert.equal(pkgLinesXt3.length, 4, "R1: XT3 negro mantiene 4 líneas únicas");
    assert.equal(pkgLinesXt3.filter(l => /dongle|receptor/i.test(l)).length, 1, "R1: XT3 negro no duplica dongle");
    assert.equal(pkgLinesXt3.filter(l => /grip/i.test(l)).length, 1, "R1: XT3 negro no duplica grips");
    assert.equal(pkgLinesXt3.filter(l => /estuche/i.test(l)).length, 1, "R1: XT3 negro conserva extra nuevo una sola vez");

    // Repro en clean-catalog-description (modo fallback sin API keys) y Prompt LLM
    const prevEnvR1 = {
      GROQ_API_KEYS: process.env.GROQ_API_KEYS,
      OPENROUTER_API_KEYS: process.env.OPENROUTER_API_KEYS,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      OMNIROUTE_API_KEY: process.env.OMNIROUTE_API_KEY
    };
    delete process.env.GROQ_API_KEYS;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEYS;
    delete process.env.OMNIROUTE_API_KEY;

    try {
      let sc = 0;
      let pl = null;
      await groqCopyHandler(
        {
          method: "POST",
          body: {
            action: "clean-catalog-description",
            titulo: "XT3 negro",
            productName: "XT3 negro",
            extras_lista: ["dongle", "grips de agarre", "dongle"],
            descripcion_cruda: "Incluye Dongle receptor 2.4 GHz y Grips de agarre"
          }
        },
        { setHeader: () => {}, status: (c) => { sc = c; return { json: (d) => { pl = d; }, end: () => {} }; } }
      );
      assert.equal(sc, 200);
      const pkgPartLines = (pl.descripcion.split("Contenido del paquete:")[1] || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      assert.equal(pkgPartLines.filter(l => /dongle|receptor/i.test(l)).length, 1, "R1 fallback handler: solo 1 entrada de dongle");
      assert.equal(pkgPartLines.filter(l => /grip/i.test(l)).length, 1, "R1 fallback handler: solo 1 entrada de grips");
    } finally {
      Object.entries(prevEnvR1).forEach(([k, v]) => {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      });
    }

    // Repro en prompt LLM mockeado + verificación de reglas de no-duplicación en system prompt
    const origFetchR1 = globalThis.fetch;
    const prevEnvR1Mock = {
      GROQ_API_KEYS: process.env.GROQ_API_KEYS,
      OPENROUTER_API_KEYS: process.env.OPENROUTER_API_KEYS,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      OMNIROUTE_API_KEY: process.env.OMNIROUTE_API_KEY
    };
    process.env.GROQ_API_KEYS = "test-groq-r1-key";
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEYS;
    delete process.env.OMNIROUTE_API_KEY;

    let capturedSystemPrompt = "";
    let capturedUserPrompt = "";
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("search.yahoo.com")) return { ok: true, text: async () => "" };
      if (u.includes("api.groq.com/openai/v1/chat/completions")) {
        const body = JSON.parse(opts.body);
        if (Array.isArray(body.tools)) {
          return { ok: true, json: async () => ({ choices: [{ message: { content: "NO_VERIFIED_DATA" } }] }) };
        }
        capturedSystemPrompt = body.messages?.[0]?.content || "";
        capturedUserPrompt = body.messages?.[1]?.content || "";
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  titulo_limpio: "Mouse Gamer Attack Shark X3 Negro",
                  descripcion: "✨ Precisión inalámbrica ultraligera.\n**Rendimiento**\n⚡ **Sensor:** PAW3395\n📦 **Contenido del paquete:**\n• 🖱️ Ratón Attack Shark X3 Negro\n• 📡 Dongle receptor 2.4 GHz\n• 🎮 Grips de agarre\n• 📡 Dongle\n• 🎁 Grips de agarre",
                  etiquetas: ["mouse gamer", "attack shark x3", "dongle 2.4ghz", "grips", "paw3395", "wireless"]
                })
              }
            }]
          })
        };
      }
      throw new Error(`Unexpected fetch URL in R1 test: ${u}`);
    };

    try {
      let sc = 0;
      let pl = null;
      await groqCopyHandler(
        {
          method: "POST",
          body: {
            action: "clean-catalog-description",
            titulo: "Attack Shark X3 Negro",
            productName: "Attack Shark X3 Negro",
            extras_lista: ["dongle", "grips de agarre", "cable paracord"],
            descripcion_cruda: "Incluye Dongle receptor 2.4 GHz y Grips de agarre"
          }
        },
        { setHeader: () => {}, status: (c) => { sc = c; return { json: (d) => { pl = d; }, end: () => {} }; } }
      );
      assert.equal(sc, 200);
      assert.ok(/sin repeticiones ni sin[oó]nimos duplicados/i.test(capturedSystemPrompt), "R1: system prompt instruye no duplicar accesorios");
      assert.ok(capturedUserPrompt.includes('"cable paracord"'), "R1: user prompt conserva extra no duplicado");
      const pkgOutLines = (pl.descripcion.split("Contenido del paquete:")[1] || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      assert.equal(pkgOutLines.filter(l => /dongle|receptor/i.test(l)).length, 1, "R1 post-LLM: elimina dongle duplicado");
      assert.equal(pkgOutLines.filter(l => /grip/i.test(l)).length, 1, "R1 post-LLM: elimina grips duplicados");
      assert.equal(pkgOutLines.filter(l => /paracord/i.test(l)).length, 1, "R1 post-LLM: conserva cable paracord");
    } finally {
      globalThis.fetch = origFetchR1;
      Object.entries(prevEnvR1Mock).forEach(([k, v]) => {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      });
    }

    // RewardModel.classifyProductSpecs / parseProductDescription dedup dentro de CONTENIDO DEL PAQUETE
    const parsedSpecs = parseProductDescription(
      "Precisión inalámbrica.\n📦 Contenido del paquete:\n• Ratón Attack Shark X3 Negro\n• Dongle receptor 2.4 GHz\n• Grips de agarre\n• Dongle\n• Grips de agarre\n• Cable USB-C"
    );
    const pkgItems = parsedSpecs.classifiedSpecs.filter(e => e.kind !== "section");
    assert.equal(pkgItems.length, 4, "R1 RewardModel: paquete renderiza exactamente 4 ítems únicos");
    assert.equal(pkgItems.filter(e => /dongle|receptor/i.test(e.text)).length, 1);
    assert.ok(pkgItems.some(e => /Dongle receptor 2\.4 GHz/i.test(e.text)));
    assert.equal(pkgItems.filter(e => /grip/i.test(e.text)).length, 1);
    assert.equal(pkgItems.filter(e => /cable/i.test(e.text)).length, 1);

    // Regresión Gate 2: listas numeradas ("1. ", "2. ", "4. ", "5) ") en groq-copy y RewardModel
    const numberedPkgLines = [
      "1. Ratón Attack Shark X3 Negro",
      "2. Dongle receptor 2.4 GHz",
      "3. Grips de agarre",
      "4. Dongle",
      "5) Grips de agarre"
    ];
    const dedupedNumbered = deduplicatePackageLines(numberedPkgLines);
    assert.equal(dedupedNumbered.length, 3, "Gate 2 R1: lista numerada en deduplicatePackageLines colapsa a 3 ítems únicos");
    assert.ok(dedupedNumbered.every(x => !/^\d+[.)]\s*/.test(x.textOnly)), "Gate 2 R1: remueve prefijo numérico");
    assert.equal(dedupedNumbered.filter(x => /dongle|receptor/i.test(x.textOnly)).length, 1);
    assert.equal(dedupedNumbered.filter(x => /grip/i.test(x.textOnly)).length, 1);

    const ensuredNumbered = ensurePackageSectionAndExtras(
      "✨ Precisión inalámbrica.\n📦 **Contenido del paquete:**\n" + numberedPkgLines.join("\n"),
      "Attack Shark X3 Negro",
      "Attack Shark X3 Negro con Dongle receptor 2.4 GHz y Grips de agarre",
      ["dongle", "grips de agarre"]
    );
    const ensuredNumberedLines = (ensuredNumbered.split("📦 **Contenido del paquete:**")[1] || "")
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    assert.equal(ensuredNumberedLines.length, 3, "Gate 2 R1: ensurePackageSectionAndExtras limpia lista numerada a 3 ítems");

    const parsedNumbered = parseProductDescription(
      "Precisión inalámbrica.\n📦 Contenido del paquete:\n" + numberedPkgLines.join("\n")
    );
    const parsedNumberedItems = parsedNumbered.classifiedSpecs.filter(e => e.kind !== "section");
    assert.equal(parsedNumberedItems.length, 3, "Gate 2 R1 RewardModel: lista numerada colapsa a 3 ítems únicos");
    assert.ok(parsedNumberedItems.some(e => /Dongle receptor 2\.4 GHz/i.test(e.text)));
    assert.equal(parsedNumberedItems.filter(e => /dongle|receptor/i.test(e.text)).length, 1);
    assert.equal(parsedNumberedItems.filter(e => /grip/i.test(e.text)).length, 1);
  }
}

// ============================================================================
// R1 (Temu galería exclusiva), R2 (deduplicación singular/plural ES) y R3 (?draft=)
// ============================================================================

// R1: Temu galería principal exclusiva vs #goodsRecommend, h2.MgLdDewB, .js-goods-list, .autoFitGoodsList, [data-tooltip^="goodContainer-"], [data-tooltip^="goodName-"], .doubleSideCart y scroll
{
  const origDocR1 = globalThis.document;
  const origLocR1 = globalThis.location;
  const origWinR1 = globalThis.window;
  const runScraperR1 = new Function("document", "location", "window", "getComputedStyle", `return (${extractStoreProductFromPage.toString()})();`);

  const matchCompound = (el, compound) => {
    if (!el || el.nodeType !== 1) return false;
    let rest = compound.trim();
    if (!rest || rest === "*") return Boolean(rest);
    const attrRe = /\[([^\]=*~^$]+)(?:([*^$~]?=)"([^"]*)")?\]/g;
    const attrs = [];
    rest = rest.replace(attrRe, (_, k, op, v) => {
      attrs.push({ k, op: op || "", v: v ?? "" });
      return "";
    });
    const idMatches = [...rest.matchAll(/#([A-Za-z0-9_-]+)/g)].map(m => m[1]);
    rest = rest.replace(/#[A-Za-z0-9_-]+/g, "");
    const clsMatches = [...rest.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(m => m[1]);
    rest = rest.replace(/\.[A-Za-z0-9_-]+/g, "").trim();
    if (rest && el.tagName.toLowerCase() !== rest.toLowerCase()) return false;
    for (const reqId of idMatches) {
      if (el.id !== reqId) return false;
    }
    const elClasses = String(el.className || "").split(/\s+/).filter(Boolean);
    for (const reqCls of clsMatches) {
      if (!elClasses.includes(reqCls)) return false;
    }
    for (const { k, op, v } of attrs) {
      const actual = k === "class" ? String(el.className || "") : (k === "id" ? String(el.id || "") : el.getAttribute(k));
      if (actual === null || actual === undefined) return false;
      const aStr = String(actual);
      if (op === "=") { if (aStr !== v) return false; }
      else if (op === "^=") { if (!aStr.startsWith(v)) return false; }
      else if (op === "*=") { if (!aStr.toLowerCase().includes(v.toLowerCase())) return false; }
      else if (op === "$=") { if (!aStr.endsWith(v)) return false; }
      else if (op === "~=") { if (!aStr.split(/\s+/).includes(v)) return false; }
    }
    return true;
  };

  const matchSelectorSingle = (el, sel) => {
    const clean = sel.trim();
    if (!clean) return false;
    if (clean.startsWith(":scope >")) {
      return matchSelectorSingle(el, clean.replace(/^:scope\s*>\s*/, ""));
    }
    const tokens = clean.split(/\s+/).filter(t => t !== ">");
    if (tokens.length === 1) return matchCompound(el, tokens[0]);
    if (!matchCompound(el, tokens[tokens.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (cur && !matchCompound(cur, tokens[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  };

  const mkCssEl = (tag, { id = "", cls = "", attrs = {}, text = "", children = [], natW = 800, natH = 800, rect = { top: 100, left: 100, width: 400, height: 400 } } = {}) => {
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id,
      className: cls,
      textContent: text,
      naturalWidth: natW,
      naturalHeight: natH,
      src: attrs.src || "",
      currentSrc: attrs.src || "",
      children: [],
      parentElement: null,
      previousElementSibling: null,
      getAttribute: (k) => (k === "class" ? cls : (k === "id" ? id : (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null))),
      getBoundingClientRect: () => ({
        ...rect,
        right: Number.isFinite(rect?.left) && Number.isFinite(rect?.width) ? rect.left + rect.width : undefined,
        bottom: Number.isFinite(rect?.top) && Number.isFinite(rect?.height) ? rect.top + rect.height : undefined
      }),
      contains(target) { return this === target || this.children.some(c => c.contains?.(target)); },
      matches(sel) {
        return String(sel || "").split(",").some(part => matchSelectorSingle(this, part));
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches?.(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = String(sel || "").split(",").map(s => s.trim()).filter(Boolean);
        const directScope = parts.every(p => p.startsWith(":scope >"));
        const walk = (node) => {
          for (const c of node.children || []) {
            if (parts.some(p => matchSelectorSingle(c, p))) out.push(c);
            if (!directScope) walk(c);
          }
        };
        walk(this);
        return out;
      }
    };
    children.forEach((c, idx) => {
      c.parentElement = el;
      c.previousElementSibling = idx > 0 ? children[idx - 1] : null;
      el.children.push(c);
    });
    return el;
  };

  const nestDeep = (levels, leaf, rect = { top: 1100, left: 80, width: 240, height: 240 }) => {
    let cur = leaf;
    for (let i = 0; i < levels; i++) {
      cur = mkCssEl("div", { cls: `obf_wrap_${i}`, rect, children: [cur] });
    }
    return cur;
  };

  try {
    // R1-A: >10 niveles de profundidad en #goodsRecommend, h2.MgLdDewB, .js-goods-list, .autoFitGoodsList, goodContainer-, goodName-, .doubleSideCart y otra sección
    const temuDeepBody = mkCssEl("body", {
      children: [
        mkCssEl("h1", { attrs: { "data-pl": "product-title" }, text: "Audífonos Gamer Temu Pro", rect: { top: 80, left: 680, width: 460, height: 48 } }),
        mkCssEl("div", {
          cls: "product-gallery",
          rect: { top: 90, left: 80, width: 520, height: 500 },
          children: [
            mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/temu-r1-hero.jpg" }, natW: 800, natH: 800, rect: { top: 90, left: 150, width: 440, height: 440 } }),
            mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/temu-r1-thumb1.jpg" }, natW: 120, natH: 120, rect: { top: 100, left: 84, width: 56, height: 56 } }),
            mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/temu-r1-thumb2.jpg" }, natW: 120, natH: 120, rect: { top: 170, left: 84, width: 56, height: 56 } })
          ]
        }),
        mkCssEl("div", {
          cls: "sku-selector",
          attrs: { role: "radiogroup" },
          rect: { top: 320, left: 680, width: 320, height: 80 },
          children: [
            mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/temu-r1-sku.jpg" }, natW: 100, natH: 100, rect: { top: 330, left: 690, width: 48, height: 48 } })
          ]
        }),
        mkCssEl("section", {
          cls: "promo-banner-other-section",
          rect: { top: 860, left: 80, width: 900, height: 180 },
          children: [
            mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/decoy-other-section.jpg" }, natW: 600, natH: 300, rect: { top: 870, left: 100, width: 400, height: 160 } })
          ]
        }),
        mkCssEl("div", {
          id: "goodsRecommend",
          rect: { top: 1080, left: 40, width: 1200, height: 600 },
          children: [
            mkCssEl("h2", { cls: "MgLdDewB", text: "Explora tus intereses", rect: { top: 1080, left: 40, width: 340, height: 36 } }),
            mkCssEl("div", {
              cls: "js-goods-list",
              rect: { top: 1120, left: 40, width: 1200, height: 500 },
              children: [
                mkCssEl("div", {
                  cls: "autoFitGoodsList",
                  rect: { top: 1120, left: 40, width: 1200, height: 500 },
                  children: [
                    mkCssEl("div", {
                      attrs: { "data-tooltip": "goodContainer-901" },
                      rect: { top: 1130, left: 60, width: 240, height: 300 },
                      children: [
                        nestDeep(12, mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/decoy-goods-rec.jpg" }, natW: 400, natH: 400, rect: { top: 1140, left: 70, width: 220, height: 220 } })),
                        nestDeep(12, mkCssEl("div", {
                          attrs: { "data-tooltip": "goodName-901" },
                          rect: { top: 1365, left: 70, width: 220, height: 40 },
                          children: [mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/decoy-goodname.jpg" }, natW: 200, natH: 200, rect: { top: 1370, left: 70, width: 40, height: 40 } })]
                        }))
                      ]
                    })
                  ]
                })
              ]
            })
          ]
        }),
        mkCssEl("div", {
          cls: "doubleSideCart",
          rect: { top: 180, left: 1310, width: 110, height: 480 },
          children: [
            nestDeep(12, mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/decoy-double-side-cart.jpg" }, natW: 300, natH: 300, rect: { top: 220, left: 1320, width: 80, height: 80 } }), { top: 200, left: 1310, width: 100, height: 100 })
          ]
        })
      ]
    });

    const temuDeepOut = runScraperR1(
      { title: "Audífonos Gamer Temu Pro", body: temuDeepBody, querySelector: (s) => temuDeepBody.querySelector(s), querySelectorAll: (s) => temuDeepBody.querySelectorAll(s) },
      { hostname: "www.temu.com", href: "https://www.temu.com/ni/audifonos-pro.html" },
      { innerWidth: 1440 },
      () => ({ textDecorationLine: "none" })
    );
    assert.deepEqual(
      temuDeepOut.images,
      [
        "https://img.kwcdn.com/product/open/temu-r1-hero.jpg",
        "https://img.kwcdn.com/product/open/temu-r1-thumb1.jpg",
        "https://img.kwcdn.com/product/open/temu-r1-thumb2.jpg",
        "https://img.kwcdn.com/product/open/temu-r1-sku.jpg"
      ],
      "R1: Temu debe devolver exclusivamente galería principal + SKU y 0 imágenes de #goodsRecommend, MgLdDewB, js-goods-list, autoFitGoodsList, goodContainer, goodName, doubleSideCart u otras secciones"
    );

    // R1-B: Página con scroll donde h2.MgLdDewB y recomendados tienen top < 480 mientras mainHeroRect sigue visible (bottom > 100)
    const temuScrolledBody = mkCssEl("body", {
      children: [
        mkCssEl("h1", { attrs: { "data-pl": "product-title" }, text: "Audífonos Gamer Temu Pro", rect: { top: -300, left: 680, width: 460, height: 48 } }),
        mkCssEl("div", {
          cls: "product-gallery",
          rect: { top: -320, left: 80, width: 520, height: 480 },
          children: [
            mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/temu-r1-scrolled-hero.jpg" }, natW: 800, natH: 800, rect: { top: -320, left: 150, width: 440, height: 480 } })
          ]
        }),
        mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/decoy-scrolled-other.jpg" }, natW: 500, natH: 500, rect: { top: 320, left: 420, width: 260, height: 260 } }),
        mkCssEl("div", {
          id: "goodsRecommend",
          rect: { top: 240, left: 40, width: 1200, height: 400 },
          children: [
            mkCssEl("h2", { cls: "MgLdDewB", text: "Explora tus intereses", rect: { top: 240, left: 40, width: 340, height: 32 } }),
            nestDeep(12, mkCssEl("img", { attrs: { src: "https://img.kwcdn.com/product/open/decoy-scrolled-rec.jpg" }, natW: 400, natH: 400, rect: { top: 290, left: 80, width: 220, height: 220 } }), { top: 280, left: 70, width: 240, height: 240 })
          ]
        })
      ]
    });
    const temuScrolledOut = runScraperR1(
      { title: "Audífonos Gamer Temu Pro", body: temuScrolledBody, querySelector: (s) => temuScrolledBody.querySelector(s), querySelectorAll: (s) => temuScrolledBody.querySelectorAll(s) },
      { hostname: "www.temu.com", href: "https://www.temu.com/ni/audifonos-pro.html" },
      { innerWidth: 1440 },
      () => ({ textDecorationLine: "none" })
    );
    assert.deepEqual(
      temuScrolledOut.images,
      ["https://img.kwcdn.com/product/open/temu-r1-scrolled-hero.jpg"],
      "R1: con scroll (r.top < 480) Temu debe excluir h2.MgLdDewB, #goodsRecommend y secciones fuera de galería"
    );
  } finally {
    globalThis.document = origDocR1;
    globalThis.location = origLocR1;
    globalThis.window = origWinR1;
  }
}

// R2: Deduplicación singular/plural en español en Contenido del paquete y en todas las viñetas de la descripción generada
{
  const { deduplicateDescriptionBullets } = groqCopyNs;
  assert.equal(typeof deduplicateDescriptionBullets, "function", "R2: api/groq-copy.js debe exportar deduplicateDescriptionBullets");

  // Pares singular/plural en español (-s, -es, -ces, -iones, -des, -nes, -res, -les)
  const eqPairs = [
    ["Lentes de repuesto", "Lentes de repuestos"],
    ["luz LED", "luces LED"],
    ["lápiz táctil", "lápices táctiles"],
    ["función macro", "funciones macro"],
    ["conexión USB-C", "conexiones USB-C"],
    ["cargador rápido", "cargadores rápidos"],
    ["manual de usuario", "manuales de usuario"],
    ["unidad de carga", "unidades de carga"],
    ["tapón protector", "tapones protectores"]
  ];
  for (const [a, b] of eqPairs) {
    assert.equal(areAccessoriesEquivalent(a, b), true, `R2: "${a}" y "${b}" deben considerarse equivalentes`);
  }
  assert.equal(areAccessoriesEquivalent("Lentes de repuesto", "Cable USB-C"), false, "R2: artículos distintos no colapsan");
  assert.equal(areAccessoriesEquivalent("conexión USB-C", "conexiones Micro-USB"), false, "R2: interfaces distintas no colapsan");

  const dedupedExtras = deduplicateExtrasList([
    "Lentes de repuesto",
    "Lentes de repuestos",
    "luz LED",
    "luces LED",
    "función programable",
    "funciones programables",
    "lápiz táctil",
    "lápices táctiles"
  ]);
  assert.equal(dedupedExtras.length, 4, "R2: deduplicateExtrasList colapsa variantes singular/plural en español");

  const dedupedPkg = deduplicatePackageLines([
    "• 🎁 Lentes de repuesto",
    "• 🎁 Lentes de repuestos",
    "• 💡 Luz LED",
    "• 💡 Luces LED",
    "• ⚡ Función macro",
    "• ⚡ Funciones macro",
    "• ✏️ Lápiz óptico",
    "• ✏️ Lápices ópticos"
  ]);
  assert.equal(dedupedPkg.length, 4, "R2: deduplicatePackageLines colapsa pares singular/plural a 1 entrada");

  const ensuredPkg = ensurePackageSectionAndExtras(
    "✨ Gafas deportivas con kit completo.\n📦 **Contenido del paquete:**\n• 🎁 Lentes de repuesto\n• 💡 Luz LED",
    "Gafas Deportivas",
    "Incluye Lentes de repuestos y luces LED",
    ["Lentes de repuestos", "luces LED", "funda rígida"]
  );
  const pkgLinesR2 = (ensuredPkg.split("📦 **Contenido del paquete:**")[1] || "")
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  assert.equal(pkgLinesR2.filter(l => /lente/i.test(l)).length, 1, "R2: ensurePackageSectionAndExtras conserva 1 sola línea de lentes de repuesto");
  assert.equal(pkgLinesR2.filter(l => /luz|luces/i.test(l)).length, 1, "R2: ensurePackageSectionAndExtras conserva 1 sola línea de luz/luces LED");
  assert.equal(pkgLinesR2.filter(l => /funda/i.test(l)).length, 1, "R2: conserva extra no duplicado");

  // deduplicateDescriptionBullets en toda la descripción (secciones no-paquete + paquete)
  const rawMultiSection = [
    "✨ Kit óptico profesional para uso diario.",
    "**Características principales:**",
    "• 🔍 Lentes de repuesto polarizados",
    "• 🔍 Lentes de repuestos polarizado",
    "• 💡 Luz LED regulable",
    "• 💡 Luces LED regulables",
    "• ⚡ Función macro de precisión",
    "• ⚡ Funciones macro de precisión",
    "• 🔋 Cargador rápido incluido",
    "• 🔋 Cargadores rápidos incluidos",
    "📦 **Contenido del paquete:**",
    "• 🎁 Lentes de repuesto",
    "• 🎁 Lentes de repuestos",
    "• 📄 Manual de usuario",
    "• 📄 Manuales de usuario"
  ].join("\n");
  const dedupedDesc = deduplicateDescriptionBullets(rawMultiSection);
  assert.ok(dedupedDesc.includes("✨ Kit óptico profesional para uso diario."), "R2: conserva intro");
  assert.ok(dedupedDesc.includes("**Características principales:**") && dedupedDesc.includes("📦 **Contenido del paquete:**"), "R2: conserva encabezados de sección");
  const [featuresBlock, pkgBlock] = dedupedDesc.split("📦 **Contenido del paquete:**");
  const featBullets = featuresBlock.split(/\r?\n/).filter(l => /^(?:[•\-▸]|\*(?!\*))/.test(l.trim()));
  const pkgBullets = pkgBlock.split(/\r?\n/).filter(l => /^(?:[•\-▸]|\*(?!\*))/.test(l.trim()));
  assert.equal(featBullets.length, 4, "R2: sección de características colapsa a 4 viñetas únicas");
  assert.equal(pkgBullets.length, 2, "R2: sección de paquete colapsa a 2 viñetas únicas");

  // groqCopyHandler (mocked LLM + fallback) deduplica todas las viñetas de la descripción generada
  const origFetchR2 = globalThis.fetch;
  const prevEnvR2 = {
    GROQ_API_KEYS: process.env.GROQ_API_KEYS,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEYS: process.env.OPENROUTER_API_KEYS,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OMNIROUTE_API_KEY: process.env.OMNIROUTE_API_KEY
  };

  try {
    process.env.GROQ_API_KEYS = "test-groq-r2-plural";
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEYS;
    delete process.env.OMNIROUTE_API_KEY;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("search.yahoo.com")) return { ok: true, text: async () => "" };
      if (u.includes("api.groq.com/openai/v1/chat/completions")) {
        const body = JSON.parse(opts.body);
        if (Array.isArray(body.tools)) {
          return { ok: true, json: async () => ({ choices: [{ message: { content: "NO_VERIFIED_DATA" } }] }) };
        }
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  titulo_limpio: "Gafas Tácticas con Kit Óptico",
                  descripcion: rawMultiSection,
                  etiquetas: ["gafas tacticas", "lentes de repuesto", "kit optico", "luz led", "cargador", "outdoor"]
                })
              }
            }]
          })
        };
      }
      throw new Error(`Unexpected fetch URL in R2 singular/plural test: ${u}`);
    };

    let sc = 0;
    let pl = null;
    await groqCopyHandler(
      {
        method: "POST",
        body: {
          action: "clean-catalog-description",
          titulo: "Gafas Tácticas",
          extras_lista: ["Lentes de repuesto", "Lentes de repuestos", "Manuales de usuario"],
          descripcion_cruda: "Incluye lentes de repuesto, luz LED y cargador"
        }
      },
      { setHeader: () => {}, status: (c) => { sc = c; return { json: (d) => { pl = d; }, end: () => {} }; } }
    );
    assert.equal(sc, 200);
    const [outFeat, outPkg] = String(pl.descripcion || "").split("Contenido del paquete:");
    assert.equal((outFeat.match(/lente/gi) || []).length, 1, "R2 handler LLM: solo 1 viñeta de lentes en características");
    assert.equal((outFeat.match(/luz|luces/gi) || []).length, 1, "R2 handler LLM: solo 1 viñeta de luz LED en características");
    assert.equal((outFeat.match(/funci[oó]n|funciones/gi) || []).length, 1, "R2 handler LLM: solo 1 viñeta de función en características");
    assert.equal((outPkg.match(/lente/gi) || []).length, 1, "R2 handler LLM: solo 1 entrada de lentes en Contenido del paquete");
    assert.equal((outPkg.match(/manual/gi) || []).length, 1, "R2 handler LLM: solo 1 entrada de manual en Contenido del paquete");

    // Fallback sin API keys
    delete process.env.GROQ_API_KEYS;
    let fbSc = 0;
    let fbPl = null;
    await groqCopyHandler(
      {
        method: "POST",
        body: {
          action: "clean-catalog-description",
          titulo: "Kit Iluminación",
          extras_lista: ["Lentes de repuesto", "Lentes de repuestos", "Cargador rápido", "Cargadores rápidos"],
          descripcion_cruda: "Lentes de repuesto\nLentes de repuestos\nLuz LED\nLuces LED\nConexión USB-C\nConexiones USB-C"
        }
      },
      { setHeader: () => {}, status: (c) => { fbSc = c; return { json: (d) => { fbPl = d; }, end: () => {} }; } }
    );
    assert.equal(fbSc, 200);
    const [fbMain, fbPkg] = String(fbPl.descripcion || "").split("Contenido del paquete:");
    assert.equal((fbMain.match(/lente/gi) || []).length <= 1, true, "R2 fallback: sin duplicado singular/plural de lentes en cuerpo");
    assert.equal((fbMain.match(/luz|luces/gi) || []).length, 1, "R2 fallback: solo 1 viñeta luz/luces LED en cuerpo");
    assert.equal((fbMain.match(/conexi[oó]n|conexiones/gi) || []).length, 1, "R2 fallback: solo 1 viñeta conexión/conexiones en cuerpo");
    assert.equal((fbPkg.match(/lente/gi) || []).length, 1, "R2 fallback: solo 1 entrada de lentes en paquete");
    assert.equal((fbPkg.match(/cargador/gi) || []).length, 1, "R2 fallback: solo 1 entrada de cargador en paquete");
  } finally {
    globalThis.fetch = origFetchR2;
    Object.entries(prevEnvR2).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  }

  // RewardModel parseProductDescription / classifyProductSpecs
  const parsedPluralPkg = parseProductDescription([
    "Kit profesional.",
    "**Características**",
    "• Lentes de repuesto polarizados",
    "• Lentes de repuestos polarizado",
    "• Conexión USB-C",
    "• Conexiones USB-C",
    "📦 Contenido del paquete:",
    "• Lentes de repuesto",
    "• Lentes de repuestos",
    "• Luz LED",
    "• Luces LED",
    "• Lápiz óptico",
    "• Lápices ópticos",
    "• Función macro",
    "• Funciones macro"
  ].join("\n"));
  const itemsR2 = parsedPluralPkg.classifiedSpecs.filter(e => e.kind !== "section");
  assert.equal(itemsR2.filter(e => /lente/i.test(e.text)).length <= 2, true, "R2 RewardModel: colapsa duplicados en cada sección");
  assert.equal(itemsR2.filter(e => /luz|luces/i.test(e.text)).length, 1, "R2 RewardModel: colapsa luz/luces");
  assert.equal(itemsR2.filter(e => /l[aá]piz|l[aá]pices/i.test(e.text)).length, 1, "R2 RewardModel: colapsa lápiz/lápices");
  assert.equal(itemsR2.filter(e => /funci[oó]n|funciones/i.test(e.text)).length, 1, "R2 RewardModel: colapsa función/funciones");
  assert.equal(itemsR2.filter(e => /conexi[oó]n|conexiones/i.test(e.text)).length, 1, "R2 RewardModel: colapsa conexión/conexiones");
}

// R3: Limpieza de ?draft= en admin.html y js/admin-app.js al cerrar por X, Cancelar, Escape o hide directo
{
  // Verificar botones X y Cancelar en admin.html para ambos modales de borrador
  const newProdModalMatch = adminHtml.match(/<div id="modal-new-product"[\s\S]*?<div id="modal-fb-sync-assistant"/);
  assert.ok(newProdModalMatch, "R3: debe existir #modal-new-product en admin.html");
  assert.ok(newProdModalMatch[0].includes("onclick=\"closeModal('modal-new-product')\" aria-label=\"Cerrar\""), "R3: botón X de #modal-new-product invoca closeModal('modal-new-product')");
  assert.ok(newProdModalMatch[0].includes("onclick=\"closeModal('modal-new-product')\"") && newProdModalMatch[0].includes(">CANCELAR<"), "R3: botón CANCELAR de #modal-new-product invoca closeModal('modal-new-product')");

  const fbApprovalModalMatch = adminHtml.match(/<div id="modal-fb-approval"[\s\S]*?<div id="modal-purge-all-db"/);
  assert.ok(fbApprovalModalMatch, "R3: debe existir #modal-fb-approval en admin.html");
  assert.ok(fbApprovalModalMatch[0].includes("onclick=\"closeModal('modal-fb-approval')\" aria-label=\"Cerrar\""), "R3: botón X de #modal-fb-approval invoca closeModal('modal-fb-approval')");
  assert.ok(fbApprovalModalMatch[0].includes("onclick=\"closeModal('modal-fb-approval')\"") && /Cancelar/.test(fbApprovalModalMatch[0]), "R3: botón Cancelar de #modal-fb-approval invoca closeModal('modal-fb-approval')");

  // Prueba DOM/JS real de js/admin-app.js
  const NativeURL = globalThis.URL;
  const origSetAttribute = DOMElement.prototype.setAttribute;
  const savedGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    location: globalThis.location,
    URL: globalThis.URL,
    Blob: globalThis.Blob,
    QRCode: globalThis.QRCode,
    Html5Qrcode: globalThis.Html5Qrcode,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    MutationObserver: globalThis.MutationObserver,
    fetch: globalThis.fetch
  };

  const bootAdminWithUrl = async (initialHref) => {
    const parsed = new NativeURL(initialHref);
    const { win, doc, localStorage, sessionStorage } = setupTestEnvironment("admin.html", {
      hostname: parsed.hostname,
      href: parsed.href,
      search: parsed.search,
      hash: parsed.hash
    });

    class TestURL extends NativeURL {
      static createObjectURL() { return "blob:mock-url"; }
      static revokeObjectURL() {}
    }
    globalThis.URL = TestURL;

    win.location.pathname = parsed.pathname;
    let reloadCount = 0;
    const replaceStateCalls = [];
    win.location.reload = () => { reloadCount++; };
    win.history.replaceState = (state, title, nextUrl) => {
      replaceStateCalls.push({ state, title, nextUrl });
      if (typeof nextUrl === "string") {
        const resolved = new NativeURL(nextUrl, win.location.href);
        win.location.href = resolved.href;
        win.location.pathname = resolved.pathname;
        win.location.search = resolved.search;
        win.location.hash = resolved.hash;
      }
    };

    const observerRecords = [];
    class MockMutationObserver {
      constructor(cb) {
        this._cb = cb;
        this._targets = new Set();
        observerRecords.push(this);
      }
      observe(target) { if (target) this._targets.add(target); }
      disconnect() { this._targets.clear(); }
      _notify(target, attrName) {
        if (!this._targets.has(target)) return;
        queueMicrotask(() => this._cb([{ type: "attributes", target, attributeName: attrName }]));
      }
    }
    globalThis.MutationObserver = MockMutationObserver;
    win.MutationObserver = MockMutationObserver;

    DOMElement.prototype.setAttribute = function(name, value) {
      origSetAttribute.call(this, name, value);
      const lower = String(name).toLowerCase();
      if (lower === "style" || lower === "class") {
        for (const obs of observerRecords) obs._notify(this, lower);
      }
    };

    globalThis.fetch = async () => ({ ok: true, json: async () => ({ documents: [] }) });

    const draftSeed = {
      id: "DRAFT-1H3NKC",
      title: "Borrador Temu Prueba",
      status: "PENDING_APPROVAL",
      isDraft: true,
      draftSource: "temu",
      priceUsd: 25,
      priceNio: 0,
      sourcePriceUsd: 18,
      stock: 1,
      images: ["https://img.kwcdn.com/product/open/test-draft.jpg"]
    };
    for (const dbKey of ["wired_club_mvvm_db_v2", "dev_wired_club_mvvm_db_v2"]) {
      const db = JSON.parse(localStorage.getItem(dbKey) || "{}");
      db.rewards = { ...(db.rewards || {}), "DRAFT-1H3NKC": draftSeed };
      localStorage.setItem(dbKey, JSON.stringify(db));
    }
    sessionStorage.setItem("melty_admin_auth", "110805");

    const adminMod = await import(`../js/admin-app.js?t=${Date.now()}-${Math.random()}`);
    assert.equal(new URLSearchParams(win.location.search).get("draft"), "DRAFT-1H3NKC", "R3: no debe eliminar ?draft= antes de abrir el modal");
    doc.dispatchEvent({ type: "DOMContentLoaded" });
    await new Promise(r => setTimeout(r, 0));

    return { win, doc, adminMod, getReloadCount: () => reloadCount, replaceStateCalls };
  };

  try {
    // Caso 1: Abrir admin.html?draft=DRAFT-1H3NKC&tab=catalog#panel -> cerrar con closeModal('modal-new-product') -> simulated reload no reabre
    const s1 = await bootAdminWithUrl("https://example.test/admin.html?draft=DRAFT-1H3NKC&tab=catalog#panel");
    assert.equal(typeof s1.adminMod.clearDraftUrlParam, "function", "R3: js/admin-app.js debe exportar clearDraftUrlParam");
    const newProdModal1 = s1.doc.getElementById("modal-new-product");
    assert.ok(newProdModal1 && newProdModal1.style.display !== "none" && newProdModal1.style.display !== "", "R3: ?draft=DRAFT-1H3NKC debe abrir #modal-new-product");

    s1.adminMod.closeModal("modal-new-product");
    await new Promise(r => setTimeout(r, 0));
    assert.equal(newProdModal1.style.display, "none", "R3: closeModal cierra #modal-new-product");
    assert.equal(s1.getReloadCount(), 0, "R3: no debe recargar la página");
    assert.ok(s1.replaceStateCalls.length >= 1, "R3: debe invocar history.replaceState");
    const p1 = new URLSearchParams(s1.win.location.search);
    assert.equal(p1.has("draft"), false, "R3: ?draft= eliminado de la URL tras closeModal");
    assert.equal(p1.get("tab"), "catalog", "R3: otros parámetros query se preservan");
    assert.equal(s1.win.location.hash, "#panel", "R3: hash se preserva");

    // Recarga simulada sobre la URL actualizada: NO reabre el modal
    const reloaded = await (async () => {
      const parsed = new NativeURL(s1.win.location.href);
      const { win, doc, localStorage, sessionStorage } = setupTestEnvironment("admin.html", {
        hostname: parsed.hostname,
        href: parsed.href,
        search: parsed.search,
        hash: parsed.hash
      });
      globalThis.URL = class extends NativeURL {
        static createObjectURL() { return "blob:mock-url"; }
        static revokeObjectURL() {}
      };
      win.location.pathname = parsed.pathname;
      const db = JSON.parse(localStorage.getItem("dev_wired_club_mvvm_db_v2") || "{}");
      db.rewards = { ...(db.rewards || {}), "DRAFT-1H3NKC": { id: "DRAFT-1H3NKC", title: "Borrador Temu Prueba", status: "PENDING_APPROVAL", isDraft: true, priceUsd: 25, stock: 1, images: ["https://img.kwcdn.com/product/open/test-draft.jpg"] } };
      localStorage.setItem("dev_wired_club_mvvm_db_v2", JSON.stringify(db));
      localStorage.setItem("wired_club_mvvm_db_v2", JSON.stringify(db));
      sessionStorage.setItem("melty_admin_auth", "110805");
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ documents: [] }) });
      const modReload = await import(`../js/admin-app.js?t=reload-${Date.now()}-${Math.random()}`);
      doc.dispatchEvent({ type: "DOMContentLoaded" });
      await new Promise(r => setTimeout(r, 0));
      return { doc, modReload };
    })();
    const reloadedModal = reloaded.doc.getElementById("modal-new-product");
    assert.ok(reloadedModal.style.display === "none" || reloadedModal.style.display === "", "R3: recarga tras cerrar modal NO debe reabrir #modal-new-product");

    // Caso 2: Cierre con Escape
    const s2 = await bootAdminWithUrl("https://example.test/admin.html?draft=DRAFT-1H3NKC&view=pending");
    const newProdModal2 = s2.doc.getElementById("modal-new-product");
    assert.ok(newProdModal2.style.display !== "none" && newProdModal2.style.display !== "");
    s2.doc.dispatchEvent({ type: "keydown", key: "Escape" });
    await new Promise(r => setTimeout(r, 0));
    assert.equal(newProdModal2.style.display, "none", "R3: Escape cierra #modal-new-product");
    assert.equal(s2.getReloadCount(), 0);
    const p2 = new URLSearchParams(s2.win.location.search);
    assert.equal(p2.has("draft"), false, "R3: Escape limpia ?draft= de la URL");
    assert.equal(p2.get("view"), "pending", "R3: Escape preserva otros parámetros");

    // Caso 3: Ocultamiento directo del DOM (MutationObserver) y closeModal('modal-fb-approval')
    const s3 = await bootAdminWithUrl("https://example.test/admin.html?draft=DRAFT-1H3NKC&keep=1");
    const newProdModal3 = s3.doc.getElementById("modal-new-product");
    assert.ok(newProdModal3.style.display !== "none" && newProdModal3.style.display !== "");
    newProdModal3.style.display = "none";
    await new Promise(r => setTimeout(r, 10));
    const p3 = new URLSearchParams(s3.win.location.search);
    assert.equal(p3.has("draft"), false, "R3: MutationObserver limpia ?draft= al ocultar #modal-new-product directamente");
    assert.equal(p3.get("keep"), "1");

    // Probar #modal-fb-approval con ?draft= presente
    s3.win.history.replaceState(null, "", "/admin.html?draft=DRAFT-1H3NKC&keep=1");
    const fbModal = s3.doc.getElementById("modal-fb-approval");
    fbModal.style.display = "flex";
    await new Promise(r => setTimeout(r, 10));
    s3.adminMod.closeModal("modal-fb-approval");
    await new Promise(r => setTimeout(r, 10));
    assert.equal(fbModal.style.display, "none");
    const p3Fb = new URLSearchParams(s3.win.location.search);
    assert.equal(p3Fb.has("draft"), false, "R3: closeModal('modal-fb-approval') limpia ?draft=");
    assert.equal(p3Fb.get("keep"), "1", "R3: closeModal('modal-fb-approval') preserva otros parámetros");
  } finally {
    DOMElement.prototype.setAttribute = origSetAttribute;
    globalThis.window = savedGlobals.window;
    globalThis.document = savedGlobals.document;
    globalThis.localStorage = savedGlobals.localStorage;
    globalThis.sessionStorage = savedGlobals.sessionStorage;
    globalThis.location = savedGlobals.location;
    globalThis.URL = savedGlobals.URL;
    globalThis.Blob = savedGlobals.Blob;
    globalThis.QRCode = savedGlobals.QRCode;
    globalThis.Html5Qrcode = savedGlobals.Html5Qrcode;
    globalThis.requestAnimationFrame = savedGlobals.requestAnimationFrame;
    globalThis.cancelAnimationFrame = savedGlobals.cancelAnimationFrame;
    globalThis.MutationObserver = savedGlobals.MutationObserver;
    globalThis.fetch = savedGlobals.fetch;
  }
}

console.log("PASS: store draft importer, flat price, and gallery controls verified.");
