/* Extractor de productos para tiendas web (AliExpress, Temu y genéricas) */

export function detectStoreSource(rawUrl = "") {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (host.includes("aliexpress.")) return "aliexpress";
    if (host.includes("temu.")) return "temu";
    return "web_store";
  } catch {
    return "web_store";
  }
}

export function getStoreLabel(source = "web_store") {
  if (source === "aliexpress") return "AliExpress";
  if (source === "temu") return "Temu";
  return "Tienda Web";
}

function upgradeCandidateImage(url) {
  if (!url || typeof url !== "string") return "";
  let clean = url.trim();
  if (clean.startsWith("//")) clean = "https:" + clean;
  if (!/^https?:\/\//i.test(clean)) return "";

  if (clean.includes("aliexpress") || clean.includes("alicdn.com")) {
    clean = clean.replace(/_\d+x\d+[^?#]*(\.avif|\.webp|\.jpg|\.png)?/gi, "");
    clean = clean.replace(/\.jpg_\.(avif|webp)$/i, ".jpg").replace(/\.png_\.(avif|webp)$/i, ".png");
  }
  if (clean.includes("kwcdn.com")) {
    clean = clean.replace(/\?imageView2.*$/i, "");
  }
  if (clean.includes("media-amazon.com") || clean.includes("images-amazon.com")) {
    clean = clean.replace(/\._[A-Z0-9_,]+_\./i, "._AC_SL1500_.");
  }
  if (clean.includes("cdn/shop") || clean.includes("cdn.shopify.com")) {
    clean = clean.replace(/_(?:pico|icon|thumb|small|compact|medium|large|grande|1024x1024|2048x2048)(\.[a-z]+)/gi, "$1");
    clean = clean.replace(/[?&]width=\d+/gi, "");
  }
  return clean;
}

const JUNK_IMAGE_REGEX = /(avatar|favicon|logo|badge|flag|payment|visa|mastercard|paypal|sprite|loading|placeholder|blank|1x1|spacer|tracking|pixel|icon[-_]|btn[-_]|banner[-_]promo|coupon|voucher|qr[-_]?code|review[-_]?avatar|headimg|\.svg(?:$|\?)|\.gif(?:$|\?))/i;

export function normalizeStoreDraftPayload(raw = {}, sourceUrl = "", options = {}) {
  const source = detectStoreSource(sourceUrl || raw.sourceUrl || "");
  const cleanTitle = String(raw.title || "")
    .replace(/\s+/g, " ")
    .replace(/\s*[-|–—]\s*(AliExpress|Temu|Amazon(\.[a-z.]+)?|eBay).*$/i, "")
    .trim()
    .slice(0, 200);

  const rawPrice = Number(raw.priceAmount);
  const currency = String(raw.priceCurrency || "").toUpperCase();
  let priceUsd = 0;
  let priceNio = 0;

  if (Number.isFinite(rawPrice) && rawPrice > 0 && rawPrice <= 1000000) {
    if (currency === "NIO" || currency === "C$" || raw.isNio === true) {
      priceNio = Math.round(rawPrice);
      priceUsd = Number((rawPrice / 37.0).toFixed(2));
    } else {
      priceUsd = Number(rawPrice.toFixed(2));
      priceNio = Math.round(priceUsd * 37.0);
    }
  }

  const seenImgs = new Set();
  const images = [];
  const rawImgs = Array.isArray(raw.images) ? raw.images : [];
  for (const candidate of rawImgs) {
    const upgraded = upgradeCandidateImage(candidate);
    if (!upgraded || JUNK_IMAGE_REGEX.test(upgraded)) continue;
    const key = upgraded.split("#")[0];
    if (seenImgs.has(key)) continue;
    seenImgs.add(key);
    images.push(upgraded);
    if (images.length >= 20) break;
  }

  const specLines = [];
  const seenSpecs = new Set();
  const rawLines = Array.isArray(raw.specs)
    ? raw.specs
    : String(raw.rawDescription || raw.description || "").split(/\r?\n/);

  for (const line of rawLines) {
    const cleaned = String(line || "").replace(/\s+/g, " ").replace(/^[•\-\*▸✓✔]\s*/, "").trim();
    if (cleaned.length < 4 || cleaned.length > 260) continue;
    const key = cleaned.toLowerCase();
    if (seenSpecs.has(key)) continue;
    seenSpecs.add(key);
    specLines.push(cleaned);
    if (specLines.length >= 35) break;
  }

  const formattedFallback = specLines.length > 0
    ? [cleanTitle || `Producto importado desde ${getStoreLabel(source)}`, ...specLines.map(s => `• ${s}`)].join("\n").slice(0, 3500)
    : (cleanTitle || `Borrador importado desde ${getStoreLabel(source)}.`);

  const draftId = options.id || ("DRAFT-" + Math.random().toString(36).substring(2, 8).toUpperCase());
  const now = new Date().toISOString();

  return {
    id: draftId,
    reward_id: draftId,
    title: cleanTitle || `Borrador ${getStoreLabel(source)}`,
    description: formattedFallback,
    rawDescription: formattedFallback,
    status: "PENDING_APPROVAL",
    isDraft: true,
    draftSource: source,
    sourceUrl: String(sourceUrl || raw.sourceUrl || "").slice(0, 1000),
    rewardType: "PARTIAL_DISCOUNT",
    priceUsd,
    priceNio,
    maxDiscountPct: 0,
    maxDiscountUsd: 0,
    cashToPayUsd: priceUsd,
    pointsCost: 0,
    stock: 1,
    initialStock: 1,
    isUnique: true,
    images,
    imageUrl: images[0] || "",
    syncSource: "extension_store_draft",
    createdAt: now,
    updatedAt: now
  };
}

/**
 * Función autónoma inyectable vía chrome.scripting.executeScript({ func }).
 * Lee únicamente el DOM ya cargado por el usuario en su pestaña activa.
 */
export function extractStoreProductFromPage() {
  const host = (location.hostname || "").toLowerCase();
  const isAli = host.includes("aliexpress.");
  const isTemu = host.includes("temu.");

  const junkRe = /(avatar|favicon|logo|badge|flag|payment|visa|mastercard|paypal|sprite|loading|placeholder|blank|1x1|spacer|tracking|pixel|icon[-_]|btn[-_]|banner[-_]promo|coupon|voucher|qr[-_]?code|review[-_]?avatar|headimg|\.svg(?:$|\?)|\.gif(?:$|\?))/i;

  const cleanText = (val) => String(val || "").replace(/\s+/g, " ").trim();
  const normalizeUrl = (u) => {
    if (!u || typeof u !== "string") return "";
    let out = u.trim();
    if (out.startsWith("//")) out = "https:" + out;
    if (!/^https?:\/\//i.test(out)) return "";
    if (out.includes("aliexpress") || out.includes("alicdn.com")) {
      out = out.replace(/_\d+x\d+[^?#]*(\.avif|\.webp|\.jpg|\.png)?/gi, "");
      out = out.replace(/\.jpg_\.(avif|webp)$/i, ".jpg").replace(/\.png_\.(avif|webp)$/i, ".png");
    }
    if (out.includes("kwcdn.com")) {
      out = out.replace(/\?imageView2.*$/i, "");
    }
    return out;
  };

  const getMeta = (selector) => cleanText(document.querySelector(selector)?.getAttribute("content") || "");

  // 1. JSON-LD @type: Product (fuente más limpia cuando está presente)
  let ldProduct = null;
  const ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const sc of ldScripts) {
    try {
      const parsed = JSON.parse(sc.textContent || "");
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.["@graph"]) ? parsed["@graph"] : [parsed]);
      const found = list.find(item => item && (item["@type"] === "Product" || (Array.isArray(item["@type"]) && item["@type"].includes("Product"))));
      if (found) {
        ldProduct = found;
        break;
      }
    } catch (_) {}
  }

  // 2. Título
  const titleCandidates = [
    document.querySelector('h1[data-pl="product-title"]')?.textContent,
    document.querySelector('h1[class*="title"]')?.textContent,
    document.querySelector("h1")?.textContent,
    ldProduct?.name,
    getMeta('meta[property="og:title"]'),
    document.title
  ];
  const title = titleCandidates.map(cleanText).find(t => t.length >= 3) || "";

  // 3. Precio y moneda
  let priceAmount = 0;
  let priceCurrency = "";
  let isNio = false;

  const parsePriceNumber = (rawStr) => {
    const s = cleanText(rawStr);
    if (!s) return 0;
    const match = s.match(/(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})|\d+(?:[.,]\d{1,2})?)/);
    if (!match) return 0;
    let numStr = match[1];
    if (numStr.includes(",") && numStr.includes(".")) {
      numStr = numStr.lastIndexOf(",") > numStr.lastIndexOf(".")
        ? numStr.replace(/\./g, "").replace(",", ".")
        : numStr.replace(/,/g, "");
    } else if (numStr.includes(",")) {
      const parts = numStr.split(",");
      numStr = parts[parts.length - 1].length === 2 ? numStr.replace(",", ".") : numStr.replace(/,/g, "");
    }
    const val = parseFloat(numStr);
    return Number.isFinite(val) && val > 0 ? val : 0;
  };

  if (ldProduct?.offers) {
    const offer = Array.isArray(ldProduct.offers) ? ldProduct.offers[0] : ldProduct.offers;
    const p = parsePriceNumber(offer?.price ?? offer?.lowPrice ?? "");
    if (p > 0) {
      priceAmount = p;
      priceCurrency = cleanText(offer?.priceCurrency || "USD").toUpperCase();
      isNio = priceCurrency === "NIO";
    }
  }

  if (priceAmount <= 0) {
    const metaPrice = parsePriceNumber(getMeta('meta[property="product:price:amount"]') || getMeta('meta[property="og:price:amount"]'));
    if (metaPrice > 0) {
      priceAmount = metaPrice;
      priceCurrency = (getMeta('meta[property="product:price:currency"]') || getMeta('meta[property="og:price:currency"]') || "USD").toUpperCase();
      isNio = priceCurrency === "NIO";
    }
  }

  if (priceAmount <= 0) {
    const priceSelectors = isAli
      ? ['[class*="price--currentPriceText"]', '[class*="product-price-value"]', '[class*="price-default--current"]']
      : isTemu
        ? ['[data-testid*="price"]', '[class*="price"]']
        : ['[itemprop="price"]', '[class*="price--current"]', '[class*="current-price"]', '[class*="sale-price"]', '[class*="product-price"]'];

    for (const sel of priceSelectors) {
      const nodes = document.querySelectorAll(sel);
      for (const el of nodes) {
        const txt = cleanText(el.textContent);
        if (!txt || txt.length > 40) continue;
        if (/(desde|ahorra|save|off|envío|shipping|cuota|installment)/i.test(txt)) continue;
        const p = parsePriceNumber(txt);
        if (p > 0) {
          priceAmount = p;
          if (/C\$|NIO/i.test(txt)) {
            priceCurrency = "NIO";
            isNio = true;
          } else {
            priceCurrency = "USD";
          }
          break;
        }
      }
      if (priceAmount > 0) break;
    }
  }

  // 4. Imágenes HD (ordenadas: OG/JSON-LD + galería principal)
  const seen = new Set();
  const images = [];
  const pushImg = (rawUrl) => {
    const u = normalizeUrl(rawUrl);
    if (!u || junkRe.test(u)) return;
    if (seen.has(u)) return;
    seen.add(u);
    images.push(u);
  };

  if (ldProduct?.image) {
    const ldImgs = Array.isArray(ldProduct.image) ? ldProduct.image : [ldProduct.image];
    ldImgs.forEach(item => pushImg(typeof item === "string" ? item : item?.url));
  }

  const ogImg = getMeta('meta[property="og:image"]');
  if (ogImg) pushImg(ogImg);

  const gallerySelectors = isAli
    ? [
        '[class*="slider--img"] img',
        '[class*="image-view"] img',
        '[class*="images-view"] img',
        '[class*="sku-property-image"] img',
        'img[src*="alicdn.com/kf/"]'
      ]
    : isTemu
      ? [
          '[class*="gallery"] img',
          '[data-testid*="gallery"] img',
          '[class*="goods"] img[src*="kwcdn.com"]',
          'img[src*="kwcdn.com/product/"]'
        ]
      : [
          '[class*="gallery"] img',
          '[class*="product-image"] img',
          '[class*="slider"] img',
          'main img'
        ];

  for (const sel of gallerySelectors) {
    const imgs = document.querySelectorAll(sel);
    for (const img of imgs) {
      const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0 };
      const natW = img.naturalWidth || rect.width || 0;
      const natH = img.naturalHeight || rect.height || 0;
      if (natW > 0 && natW < 45 && natH > 0 && natH < 45) continue;
      if (img.closest && img.closest('[class*="review"], [class*="comment"], footer, header')) continue;

      const srcsetLast = (img.getAttribute("srcset") || "")
        .split(",")
        .map(s => s.trim().split(/\s+/)[0])
        .filter(Boolean)
        .pop();
      pushImg(img.getAttribute("data-src") || img.getAttribute("data-original") || srcsetLast || img.currentSrc || img.src);
      if (images.length >= 25) break;
    }
    if (images.length >= 25) break;
  }

  if (images.length < 3) {
    const allImgs = document.querySelectorAll("img");
    for (const img of allImgs) {
      const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0 };
      const w = Math.max(img.naturalWidth || 0, rect.width || 0);
      const h = Math.max(img.naturalHeight || 0, rect.height || 0);
      if (w < 250 || h < 250) continue;
      if (img.closest && img.closest('[class*="review"], [class*="comment"], [class*="recommend"], footer, header')) continue;
      pushImg(img.currentSrc || img.src || img.getAttribute("data-src"));
      if (images.length >= 20) break;
    }
  }

  // 5. Características / Especificaciones
  const specs = [];
  const seenSpecs = new Set();
  const pushSpec = (line) => {
    const txt = cleanText(line).replace(/^[•\-\*▸✓✔]\s*/, "");
    if (txt.length < 4 || txt.length > 260) return;
    const key = txt.toLowerCase();
    if (seenSpecs.has(key)) return;
    seenSpecs.add(key);
    specs.push(txt);
  };

  if (ldProduct?.description) {
    String(ldProduct.description).split(/[\r\n]+|\.\s+/).forEach(pushSpec);
  }

  const specRowSelectors = isAli
    ? ['[class*="specification--line"]', '[class*="specification--prop"]', '[class*="product-specs"] li']
    : isTemu
      ? ['[class*="detail-item"]', '[class*="goods-detail"] li', '[data-testid*="detail"] li']
      : ['[class*="spec"] li', '[class*="feature"] li', '[class*="description"] li', 'table tr'];

  for (const sel of specRowSelectors) {
    const nodes = document.querySelectorAll(sel);
    for (const node of nodes) {
      if (node.tagName === "TR") {
        const cells = Array.from(node.querySelectorAll("th, td")).map(c => cleanText(c.textContent)).filter(Boolean);
        if (cells.length === 2 && cells[0].length <= 60 && cells[1].length <= 160) {
          pushSpec(`${cells[0]}: ${cells[1]}`);
        }
      } else {
        pushSpec(node.textContent);
      }
      if (specs.length >= 35) break;
    }
    if (specs.length >= 35) break;
  }

  if (specs.length < 2) {
    const metaDesc = getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]');
    if (metaDesc) metaDesc.split(/[\r\n;]+|\.\s+/).forEach(pushSpec);
  }

  return {
    sourceUrl: location.href,
    title,
    priceAmount,
    priceCurrency,
    isNio,
    images: images.slice(0, 20),
    specs: specs.slice(0, 35)
  };
}
