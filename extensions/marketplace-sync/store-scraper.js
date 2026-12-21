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
    clean = clean.replace(/[?&](?:imageView2|imageMogr2|x-oss-process).*$/i, "");
    if (clean.includes("kwcdn.com/product/")) {
      clean = clean.replace(/\?.*$/, "");
    }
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

const STORE_BADGE_PATTERNS = [
  /sin\s+cargos?\s+por\s+importaci[oó]n/gi,
  /no\s+import\s+charges?/gi,
  /import\s+charges?\s*(?:included|free)?/gi,
  /almac[eé]n\s+local(?:\s*[-–—:|•]\s*)?/gi,
  /local\s+warehouse(?:\s*[-–—:|•]\s*)?/gi,
  /entrega\s+m[aá]s\s+r[aá]pida\s*:?\s*\d*\s*d[ií]as?\s*h[aá]biles?/gi,
  /fastest\s+delivery\s*:?\s*\d*\s*business\s*days?/gi,
  /entrega\s+(?:r[aá]pida|gratis|estimada)\s*:?\s*[^|•\n]{0,40}/gi,
  /env[ií]o\s+(?:gratis|gratuito|r[aá]pido)(?:\s+en\s+pedidos?[^|•\n]{0,30})?/gi,
  /free\s+shipping(?:\s+on\s+orders?[^|•\n]{0,30})?/gi,
  /oferta\s+rel[aá]mpago/gi,
  /flash\s+deal/gi,
  /m[aá]s\s+vendido/gi,
  /best\s+seller/gi,
  /#\s*1\s+en\s+[^|•\n]{2,40}/gi,
  /solo\s+quedan?\s+\d+[^|•\n]{0,20}/gi,
  /only\s+\d+\s+left[^|•\n]{0,20}/gi,
  /tienda\s+oficial\s+de\s+[^\s|•,]+/gi,
  /official\s+store/gi
];

const GENERIC_SELLER_REGEX = /^(?:temu|aliexpress|amazon|ebay|shein|wish|tienda\s+web|web\s+store|official\s+store|tienda\s+oficial|shop\d+|store\d+|seller\d*|vendido\s+por.*|sold\s+by.*)$/i;

export function cleanStoreTitle(rawTitle = "", source = "") {
  let out = String(rawTitle || "").replace(/\s+/g, " ").trim();
  if (!out) return "";

  // Insertar espacio cuando badges pegados al texto vienen sin separador (ej. "...importaciónAlmacén local")
  out = out.replace(/([a-záéíóúñ0-9])(Almac[eé]n\s+local|Sin\s+cargos|Entrega\s+m[aá]s|Env[ií]o\s+gratis|Local\s+warehouse|Fastest\s+delivery|Free\s+shipping|Oferta\s+rel[aá]mpago)/gi, "$1 $2");

  for (const re of STORE_BADGE_PATTERNS) {
    out = out.replace(re, " ");
  }

  // Quitar sufijos de plataforma al final y separadores residuales
  out = out
    .replace(/\s*[-|–—]\s*(AliExpress|Temu|Amazon(\.[a-z.]+)?|eBay|SHEIN).*$/i, "")
    .replace(/^[\s\-–—:|•,.;/]+|[\s\-–—:|•,.;/]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!out && source) {
    return "";
  }
  return out.slice(0, 200);
}

export function extractOfficialBrand(candidates = [], rawTitle = "") {
  const list = Array.isArray(candidates) ? candidates : [candidates];
  const OFFICIAL_HINT_RE = /(?:tienda\s+oficial\s+de|official\s+store\s+(?:of|by)|visita\s+la\s+tienda\s+de|visit\s+the\s+store\s+of|marca\s*:|brand\s*:|\bmall\b)/i;
  const UI_BRAND_SUFFIX_RE = /(?:\s+(?:seguir|follow|ver\s+tienda|visit\s+store|official\s+store|tienda\s+oficial|store|shop|mall))+$/i;
  const sanitizeBrandCandidate = (val) => {
    let s = String(val || "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    // Extraer marca desde frases tipo "Tienda oficial de LEFINEE" o "Visita la tienda de X"
    const officialMatch = s.match(/(?:tienda\s+oficial\s+de|official\s+store\s+(?:of|by)|visita\s+la\s+tienda\s+de|visit\s+the\s+store\s+of|marca\s*:|brand\s*:)\s*([A-Za-z0-9À-ÿ][A-Za-z0-9À-ÿ&+\-._ ]{1,45})/i);
    if (officialMatch) {
      s = officialMatch[1].replace(UI_BRAND_SUFFIX_RE, "").trim();
    } else {
      // Quitar sufijos UI o de tienda como "Seguir", "Official Store" o "Tienda Oficial"
      s = s.replace(UI_BRAND_SUFFIX_RE, "").trim();
    }
    s = s.replace(/^(?:de|by|por)\s+/i, "").replace(/[^\wÀ-ÿ&+\-.\s]/g, "").replace(UI_BRAND_SUFFIX_RE, "").trim();
    if (s.length < 2 || s.length > 40) return "";
    if (/^(?:vendido\s+por|sold\s+by|enviado\s+por|shipped\s+by)/i.test(s)) return "";
    if (GENERIC_SELLER_REGEX.test(s) || /^shop\d+$/i.test(s) || /^store\d+$/i.test(s)) return "";
    if (/^\d+$/.test(s)) return "";
    return s;
  };

  const prioritized = [
    ...list.filter(c => OFFICIAL_HINT_RE.test(String(c || ""))),
    ...list.filter(c => !OFFICIAL_HINT_RE.test(String(c || "")))
  ];
  for (const cand of prioritized) {
    const clean = sanitizeBrandCandidate(cand);
    if (clean) return clean;
  }

  // Fallback conservador desde tokens iniciales en MAYÚSCULAS o marca reconocida en rawTitle
  const cleanTitle = cleanStoreTitle(rawTitle);
  const upperTokenMatch = cleanTitle.match(/\b([A-Z]{3,16}(?:\s+[A-Z0-9]{2,10})?)\b/);
  if (upperTokenMatch) {
    const token = upperTokenMatch[1].trim();
    const stopUpper = new Set(["IPL", "LED", "USB", "RGB", "LCD", "HD", "FHD", "UHD", "PRO", "MAX", "MINI", "PLUS", "WIFI", "GPS", "SSD", "RAM", "CPU", "GPU", "NEW", "HOT", "DIY", "USA", "NIO", "USD", "PCS", "SET", "KIT"]);
    if (!stopUpper.has(token) && !GENERIC_SELLER_REGEX.test(token)) {
      return token;
    }
  }
  return "";
}

const JUNK_IMAGE_REGEX = /(avatar|favicon|logo|badge|flag|payment|visa|mastercard|paypal|sprite|loading|placeholder|blank|1x1|spacer|tracking|pixel|icon[-_]|btn[-_]|banner[-_]promo|coupon|voucher|qr[-_]?code|review[-_]?avatar|headimg|(?:aimg|commimg)\.kwcdn\.com|\/(?:upload_aimg|upload_commimg|material-put|aftersales)\/|\.svg(?:$|\?)|\.gif(?:$|\?))/i;
const SPEC_BOILERPLATE_RE = /(?:at the lowest price at temu|check reviews and see what|explore the latest arrivals|high-quality\s*&(?:amp;)?\s*affordable|ready to shop online today|part of our latest|find .* at temu)/i;
const IRRELEVANT_SPEC_RE = /^(?:origen|pa[ií]s\s+de\s+origen|lugar\s+de\s+origen|origin|place\s+of\s+origin|country(?:\s*\/\s*region)?\s+of\s+origin|qu[ií]mic[oa]\s+de\s+alta\s+preocupaci[oó]n|high[- ]concerned\s+chemical|sustancia\s+qu[ií]mica|certificaci[oó]n|certification|cn\s*\(origen\)|mainland\s+china|china\s+continental|env[ií]o\s+desde|ship\s+from|id\s+del\s+art[ií]culo|item\s+id|sku\s+id|ver\s+todos\s+los\s+detalles|manuales\s+del\s+usuario|informaci[oó]n\s+de\s+la\s+tienda|reportar\s+problema|guardar|copiar)\b/i;
const CHINA_ORIGIN_VALUE_RE = /(?:^|:\s*)(?:guangdong|zhejiang|shenzhen|fujian|jiangsu|mainland\s+china|china\s+continental)(?:,\s*china)?$/i;

export function normalizeStoreDraftPayload(raw = {}, sourceUrl = "", options = {}) {
  const source = detectStoreSource(sourceUrl || raw.sourceUrl || "");
  const optionalProductName = String(raw.optionalProductName || raw.productName || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const cleanTitle = cleanStoreTitle(optionalProductName || raw.suggestedTitle || raw.title || "", source);
  const rawExtras = Array.isArray(raw.extrasList)
    ? raw.extrasList
    : (Array.isArray(raw.extras_lista) ? raw.extras_lista : []);
  const extrasList = rawExtras
    .map(x => String(x || "").trim().replace(/\.+$/g, "").trim())
    .filter(Boolean)
    .slice(0, 25);
  const detectedBrand = extractOfficialBrand(
    [raw.detectedBrand, raw.brand, raw.officialStore, raw.brandCandidate],
    raw.title || cleanTitle
  );
  const variant = String(raw.variant || "").replace(/\s+/g, " ").trim().slice(0, 120);

  const rawPrice = Number(raw.priceAmount);
  const currency = String(raw.priceCurrency || "").toUpperCase();
  let sourcePriceUsd = 0;
  let sourcePriceNio = 0;

  if (Number.isFinite(rawPrice) && rawPrice > 0 && rawPrice <= 1000000) {
    if (currency === "NIO" || currency === "C$" || raw.isNio === true) {
      sourcePriceNio = Math.round(rawPrice);
      sourcePriceUsd = Number((rawPrice / 37.0).toFixed(2));
    } else {
      sourcePriceUsd = Number(rawPrice.toFixed(2));
      sourcePriceNio = Math.round(sourcePriceUsd * 37.0);
    }
  }
  // El precio raspado de Temu/AliExpress es solo referencia de proveedor; el precio de venta y el costo real pagado los define el usuario.
  const priceUsd = Number(raw.salePriceUsd) > 0 ? Number(Number(raw.salePriceUsd).toFixed(2)) : 0;
  const priceNio = priceUsd > 0 ? Math.round(priceUsd * 37.0) : 0;
  const purchasePriceUsd = Number(raw.purchasePriceUsd) > 0 ? Number(Number(raw.purchasePriceUsd).toFixed(2)) : 0;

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
    if (SPEC_BOILERPLATE_RE.test(cleaned)) continue;
    if (IRRELEVANT_SPEC_RE.test(cleaned) || CHINA_ORIGIN_VALUE_RE.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seenSpecs.has(key)) continue;
    seenSpecs.add(key);
    specLines.push(cleaned);
    if (specLines.length >= 45) break;
  }

  const formattedFallback = specLines.length > 0
    ? [cleanTitle || `Producto importado desde ${getStoreLabel(source)}`, ...specLines.map(s => `• ${s}`)].join("\n").slice(0, 4000)
    : (cleanTitle || `Borrador importado desde ${getStoreLabel(source)}.`);

  const draftId = options.id || ("DRAFT-" + Math.random().toString(36).substring(2, 8).toUpperCase());
  const now = new Date().toISOString();

  const rawComboItems = Array.isArray(raw?.comboData?.items) ? raw.comboData.items : [];
  const isCombo = raw?.rewardType === "COMBO" && rawComboItems.length >= 2;
  const comboItems = isCombo
    ? rawComboItems.map((it, idx) => {
        const itemTitle = cleanStoreTitle(it?.title || `Producto ${idx + 1}`, source) || `Producto ${idx + 1}`;
        const itemImg = upgradeCandidateImage(it?.imageUrl || (Array.isArray(it?.images) ? it.images[0] : "") || "");
        const itemSourcePrice = Number(Number(it?.sourcePriceUsd ?? it?.priceAmount ?? 0).toFixed(2));
        const itemPrice = Number(Number(it?.salePriceUsd ?? it?.priceUsd ?? 0).toFixed(2));
        const itemBrand = extractOfficialBrand([it?.detectedBrand, it?.brand], itemTitle);
        const itemVariant = String(it?.variant || "").replace(/\s+/g, " ").trim().slice(0, 120);
        return {
          id: String(it?.id || `item-${idx + 1}`),
          title: itemTitle,
          description: String(it?.description || "").slice(0, 2000),
          imageUrl: itemImg && !JUNK_IMAGE_REGEX.test(itemImg) ? itemImg : "",
          priceUsd: itemPrice,
          sourcePriceUsd: itemSourcePrice,
          residualPriceUsd: Number(Number(it?.residualPriceUsd ?? itemPrice).toFixed(2)),
          residualDiscountPct: Number(Number(it?.residualDiscountPct ?? it?.residualMaxDiscountPct ?? 0).toFixed(0)),
          brand: itemBrand,
          variant: itemVariant
        };
      })
    : [];

  let finalImages = images;
  if (isCombo && finalImages.length === 0) {
    const comboImgs = comboItems.map(it => it.imageUrl).filter(Boolean);
    finalImages = [...new Set(comboImgs)].slice(0, 20);
  }

  let finalPriceUsd = priceUsd;
  let finalPriceNio = priceNio;
  if (isCombo && finalPriceUsd <= 0) {
    const promo = Number(raw?.comboData?.promoPriceUsd || 0);
    const sum = comboItems.reduce((acc, it) => acc + (Number(it.priceUsd) || 0), 0);
    finalPriceUsd = Number((promo > 0 ? promo : sum).toFixed(2));
    finalPriceNio = Math.round(finalPriceUsd * 37.0);
  }

  const basePayload = {
    id: draftId,
    reward_id: draftId,
    title: cleanTitle || `Borrador ${getStoreLabel(source)}`,
    suggestedTitle: raw.suggestedTitle ? cleanStoreTitle(raw.suggestedTitle, source) : "",
    ...(optionalProductName ? { optionalProductName } : {}),
    ...(extrasList.length > 0 ? { extrasList } : {}),
    brand: detectedBrand,
    detectedBrand,
    variant,
    description: formattedFallback,
    rawDescription: formattedFallback,
    status: "PENDING_APPROVAL",
    isDraft: true,
    draftSource: source,
    sourceUrl: String(sourceUrl || raw.sourceUrl || "").slice(0, 1000),
    rewardType: isCombo ? "COMBO" : "PARTIAL_DISCOUNT",
    isCombo,
    priceUsd: finalPriceUsd,
    priceNio: finalPriceNio,
    sourcePriceUsd,
    sourcePriceNio,
    purchasePriceUsd,
    maxDiscountPct: Number(raw?.maxDiscountPct || 0) || 0,
    maxDiscountUsd: 0,
    cashToPayUsd: finalPriceUsd,
    pointsCost: 0,
    stock: 1,
    initialStock: 1,
    isUnique: true,
    images: finalImages,
    imageUrl: finalImages[0] || "",
    syncSource: "extension_store_draft",
    createdAt: now,
    updatedAt: now
  };

  if (isCombo) {
    basePayload.comboData = {
      items: comboItems,
      promoPriceUsd: Number(Number(raw?.comboData?.promoPriceUsd || finalPriceUsd).toFixed(2)),
      maxDiscountPct: Number(raw?.comboData?.maxDiscountPct ?? basePayload.maxDiscountPct) || 0
    };
  }

  return basePayload;
}

/**
 * Función autónoma inyectable vía chrome.scripting.executeScript({ func }).
 * Lee únicamente el DOM ya cargado por el usuario en su pestaña activa.
 */
export function extractStoreProductFromPage() {
  const host = (location.hostname || "").toLowerCase();
  const isAli = host.includes("aliexpress.");
  const isTemu = host.includes("temu.");

  const junkRe = /(avatar|favicon|logo|badge|flag|payment|visa|mastercard|paypal|sprite|loading|placeholder|blank|1x1|spacer|tracking|pixel|icon[-_]|btn[-_]|banner[-_]promo|coupon|voucher|qr[-_]?code|review[-_]?avatar|headimg|(?:aimg|commimg)\.kwcdn\.com|\/(?:upload_aimg|upload_commimg|material-put|aftersales)\/|\.svg(?:$|\?)|\.gif(?:$|\?))/i;

  const cleanText = (val) => String(val || "").replace(/\s+/g, " ").trim();

  const cleanTitleLocal = (rawTitle) => {
    let out = cleanText(rawTitle);
    if (!out) return "";
    out = out.replace(/([a-záéíóúñ0-9])(Almac[eé]n\s+local|Sin\s+cargos|Entrega\s+m[aá]s|Env[ií]o\s+gratis|Local\s+warehouse|Fastest\s+delivery|Free\s+shipping|Oferta\s+rel[aá]mpago)/gi, "$1 $2");
    const badgePatterns = [
      /sin\s+cargos?\s+por\s+importaci[oó]n/gi,
      /no\s+import\s+charges?/gi,
      /import\s+charges?\s*(?:included|free)?/gi,
      /almac[eé]n\s+local(?:\s*[-–—:|•]\s*)?/gi,
      /local\s+warehouse(?:\s*[-–—:|•]\s*)?/gi,
      /entrega\s+m[aá]s\s+r[aá]pida\s*:?\s*\d*\s*d[ií]as?\s*h[aá]biles?/gi,
      /fastest\s+delivery\s*:?\s*\d*\s*business\s*days?/gi,
      /entrega\s+(?:r[aá]pida|gratis|estimada)\s*:?\s*[^|•\n]{0,40}/gi,
      /env[ií]o\s+(?:gratis|gratuito|r[aá]pido)(?:\s+en\s+pedidos?[^|•\n]{0,30})?/gi,
      /free\s+shipping(?:\s+on\s+orders?[^|•\n]{0,30})?/gi,
      /oferta\s+rel[aá]mpago/gi,
      /flash\s+deal/gi,
      /m[aá]s\s+vendido/gi,
      /best\s+seller/gi,
      /#\s*1\s+en\s+[^|•\n]{2,40}/gi,
      /solo\s+quedan?\s+\d+[^|•\n]{0,20}/gi,
      /only\s+\d+\s+left[^|•\n]{0,20}/gi,
      /tienda\s+oficial\s+de\s+[^\s|•,]+/gi,
      /official\s+store/gi
    ];
    for (const re of badgePatterns) out = out.replace(re, " ");
    return out
      .replace(/\s*[-|–—]\s*(AliExpress|Temu|Amazon(\.[a-z.]+)?|eBay|SHEIN).*$/i, "")
      .replace(/^[\s\-–—:|•,.;/]+|[\s\-–—:|•,.;/]+$/g, "")
      .replace(/\s{2,}/g, " ")
      .trim()
      .slice(0, 200);
  };

  const genericSellerRe = /^(?:temu|aliexpress|amazon|ebay|shein|wish|tienda\s+web|web\s+store|official\s+store|tienda\s+oficial|tienda\s+estrella|star\s+shop|star\s+store|velsa|shop\d+|store\d+|seller\d*|vendido\s+por.*|sold\s+by.*)$/i;
  const specBoilerplateRe = /(?:at the lowest price at temu|check reviews and see what|explore the latest arrivals|high-quality\s*&(?:amp;)?\s*affordable|ready to shop online today|part of our latest|find .* at temu)/i;
  const irrelevantSpecRe = /^(?:origen|pa[ií]s\s+de\s+origen|lugar\s+de\s+origen|origin|place\s+of\s+origin|country(?:\s*\/\s*region)?\s+of\s+origin|qu[ií]mic[oa]\s+de\s+alta\s+preocupaci[oó]n|high[- ]concerned\s+chemical|sustancia\s+qu[ií]mica|certificaci[oó]n|certification|cn\s*\(origen\)|mainland\s+china|china\s+continental|env[ií]o\s+desde|ship\s+from|id\s+del\s+art[ií]culo|item\s+id|sku\s+id|ver\s+todos\s+los\s+detalles|manuales\s+del\s+usuario|informaci[oó]n\s+de\s+la\s+tienda|reportar\s+problema|guardar|copiar)\b/i;
  const chinaOriginValueRe = /(?:^|:\s*)(?:guangdong|zhejiang|shenzhen|fujian|jiangsu|mainland\s+china|china\s+continental)(?:,\s*china)?$/i;
  const carouselLabelRe = /(?:imagen\s+del\s+producto|product\s+image|foto\s+\d+|slide\s+\d+|\b\d+\s+(?:de|of)\s+\d+\b)/i;
  const videoUrlRe = /\.(?:mp4|m3u8|webm|mov)(?:$|\?)/i;
  const officialHintRe = /(?:tienda\s+oficial\s+de|official\s+store\s+(?:of|by)|visita\s+la\s+tienda\s+de|visit\s+the\s+store\s+of|marca\s*:|brand\s*:|\bmall\b)/i;
  const uiBrandSuffixRe = /(?:\s+(?:seguir|follow|ver\s+tienda|visit\s+store|official\s+store|tienda\s+oficial|store|shop|mall))+$/i;
  const extractBrandLocal = (candidates, fallbackTitle) => {
    const sanitize = (val) => {
      let s = cleanText(val);
      if (!s) return "";
      const officialMatch = s.match(/(?:tienda\s+oficial\s+de|official\s+store\s+(?:of|by)|visita\s+la\s+tienda\s+de|visit\s+the\s+store\s+of|marca\s*:|brand\s*:)\s*([A-Za-z0-9À-ÿ][A-Za-z0-9À-ÿ&+\-._ ]{1,45})/i);
      if (officialMatch) {
        s = officialMatch[1].replace(uiBrandSuffixRe, "").trim();
      } else {
        s = s.replace(uiBrandSuffixRe, "").trim();
      }
      s = s.replace(/^(?:de|by|por)\s+/i, "").replace(/[^\wÀ-ÿ&+\-.\s]/g, "").replace(uiBrandSuffixRe, "").trim();
      if (s.length < 2 || s.length > 40) return "";
      if (/^(?:vendido\s+por|sold\s+by|enviado\s+por|shipped\s+by)/i.test(s)) return "";
      if (genericSellerRe.test(s) || /^shop\d+$/i.test(s) || /^store\d+$/i.test(s) || /^\d+$/.test(s)) return "";
      return s;
    };
    const prioritized = [
      ...candidates.filter(c => officialHintRe.test(String(c || ""))),
      ...candidates.filter(c => !officialHintRe.test(String(c || "")))
    ];
    for (const c of prioritized) {
      const clean = sanitize(c);
      if (clean) return clean;
    }
    const upperMatch = cleanText(fallbackTitle).match(/\b([A-Z]{3,16}(?:\s+[A-Z0-9]{2,10})?)\b/);
    if (upperMatch) {
      const tok = upperMatch[1].trim();
      const stop = new Set(["IPL", "LED", "USB", "RGB", "LCD", "HD", "FHD", "UHD", "PRO", "MAX", "MINI", "PLUS", "WIFI", "GPS", "SSD", "RAM", "CPU", "GPU", "NEW", "HOT", "DIY", "USA", "NIO", "USD", "PCS", "SET", "KIT"]);
      if (!stop.has(tok) && !genericSellerRe.test(tok)) return tok;
    }
    return "";
  };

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
      out = out.replace(/[?&](?:imageView2|imageMogr2|x-oss-process).*$/i, "");
      if (out.includes("kwcdn.com/product/")) {
        out = out.replace(/\?.*$/, "");
      }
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

  // 1b. Lectura pasiva de estado hidratado (window.rawData en Temu / window.runParams en AliExpress)
  let hydratedTitle = "";
  let hydratedBrand = "";
  let hydratedVariant = "";
  const hydratedImages = [];
  const hydratedSpecs = [];
  let hydratedPrice = 0;
  let hydratedCurrency = "";
  let hydratedIsNio = false;
  let debugRawDataKeys = 0;
  let debugHydratedCount = 0;
  let debugScriptCount = 0;

  const parseTemuPriceValue = (val, assumeCents = false) => {
    if (val == null || val === "") return 0;
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      if (assumeCents && Number.isInteger(val) && val >= 100) return Number((val / 100).toFixed(2));
      if (Number.isInteger(val) && val > 10000) return Number((val / 100).toFixed(2));
      return Number(val.toFixed(2));
    }
    const str = cleanText(val);
    const m = str.match(/(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?(?!\d))/);
    if (!m) return 0;
    let numStr = m[1];
    if (numStr.includes(",") && numStr.includes(".")) {
      numStr = numStr.lastIndexOf(",") > numStr.lastIndexOf(".")
        ? numStr.replace(/\./g, "").replace(",", ".")
        : numStr.replace(/,/g, "");
    } else if (numStr.includes(",")) {
      const parts = numStr.split(",");
      numStr = parts[parts.length - 1].length === 2 ? numStr.replace(",", ".") : numStr.replace(/,/g, "");
    } else if (/^\d{1,3}(?:\.\d{3})+$/.test(numStr)) {
      numStr = numStr.replace(/\./g, "");
    }
    const parsed = parseFloat(numStr);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    if (assumeCents && !/[.,]/.test(str) && parsed >= 100) return Number((parsed / 100).toFixed(2));
    return parsed;
  };

  try {
    const win = typeof window !== "undefined" ? window : globalThis;
    const rawDataRoot = win?.rawData;
    if (rawDataRoot && typeof rawDataRoot === "object") {
      try { debugRawDataKeys = Object.keys(rawDataRoot).length; } catch (_) {}
    }
    const pushHydratedImg = (u) => {
      if (!u || typeof u !== "string" || videoUrlRe.test(u)) return;
      hydratedImages.push(u);
    };
    const pushHydratedMediaItem = (item) => {
      if (!item) return;
      if (typeof item === "string") {
        pushHydratedImg(item);
        return;
      }
      if (typeof item !== "object") return;
      if (item.type === 2 || item.videoUrl || item.isVideo) return;
      pushHydratedImg(
        item.url || item.imageUrl || item.hdUrl || item.src ||
        item.picUrl || item.imgUrl || item.originUrl || item.hdThumbUrl || item.thumbUrl
      );
    };
    const scanGoodsAndSku = (containerObj, primaryGoodsId = "") => {
      if (!containerObj || typeof containerObj !== "object") return;
      const g = containerObj.goods || containerObj.goodsInfo || containerObj.goodsDetail || (containerObj.goodsName || containerObj.topGallery || containerObj.galleryList ? containerObj : null);
      const candGoodsId = String(g?.goodsId || containerObj.goodsId || "").trim();
      if (primaryGoodsId && candGoodsId && candGoodsId !== primaryGoodsId) return;
      const gSources = [
        g?.gallery,
        g?.topGallery,
        g?.galleryList,
        g?.detailGallery,
        g?.viewImageData,
        g?.imageUrls,
        g?.additionalImages,
        containerObj.gallery,
        containerObj.topGallery,
        containerObj.galleryList,
        containerObj.detailGallery,
        containerObj.viewImageData,
        containerObj.imageUrls,
        containerObj.additionalImages
      ];
      for (const gList of gSources) {
        if (Array.isArray(gList)) {
          gList.forEach(pushHydratedMediaItem);
        }
      }
      if (g?.hdThumbUrl) pushHydratedImg(g.hdThumbUrl);
      if (g?.thumbUrl) pushHydratedImg(g.thumbUrl);
      const sSources = [
        containerObj.sku,
        containerObj.skus,
        containerObj.skuList,
        g?.sku,
        g?.skuList,
        g?.skus
      ];
      for (const list of sSources) {
        if (!Array.isArray(list)) continue;
        for (const sku of list) {
          if (!sku || typeof sku !== "object") continue;
          if (sku.type === 2 || sku.videoUrl || sku.isVideo) continue;
          [sku.thumbUrl, sku.skuThumbUrl, sku.picUrl, sku.imgUrl, sku.imageUrl, sku.hdThumbUrl].forEach(pushHydratedImg);
          if (Array.isArray(sku.specs)) {
            for (const sp of sku.specs) {
              if (!sp || typeof sp !== "object" || sp.type === 2 || sp.videoUrl || sp.isVideo) continue;
              [sp.hdThumbUrl, sp.thumbUrl, sp.skuThumbUrl, sp.picUrl, sp.imgUrl, sp.imageUrl].forEach(pushHydratedImg);
            }
          }
        }
      }
    };

    const pushHydratedSpecText = (val) => {
      if (!val) return;
      if (typeof val === "string") {
        val.split(/[\r\n]+|[•▸✓✔]\s*/).forEach(part => {
          const t = cleanText(part);
          if (t.length >= 4 && t.length <= 260) hydratedSpecs.push(t);
        });
        return;
      }
      if (Array.isArray(val)) {
        val.forEach(item => {
          if (typeof item === "string") pushHydratedSpecText(item);
          else if (item && typeof item === "object") {
            const k = cleanText(item.specKey || item.attrName || item.key || item.name || item.specName || "");
            const v = Array.isArray(item.values)
              ? item.values.map(x => typeof x === "string" ? x : (x?.value || x?.name || "")).filter(Boolean).join(", ")
              : cleanText(item.specValue || item.attrValue || item.value || item.text || item.desc || item.content || "");
            if (k && v) {
              if (!hydratedBrand && /^(?:marca|brand(?:\s+name)?)$/i.test(k) && !genericSellerRe.test(v)) {
                hydratedBrand = v;
              }
              hydratedSpecs.push(`${k}: ${cleanText(v)}`);
            } else if (v) {
              pushHydratedSpecText(v);
            }
          }
        });
      }
    };

    const initData = win?.rawData?.store?.initDataObj || win?.rawData?.initDataObj || win?.rawData?.store || null;
    let primaryGoodsId = "";
    if (initData && typeof initData === "object") {
      const goods = initData.goods || initData.goodsInfo || initData.goodsDetail || null;
      primaryGoodsId = String(goods?.goodsId || initData.goodsId || "").trim();
      scanGoodsAndSku(initData, primaryGoodsId);

      const skuSources = [
        initData.sku,
        initData.skus,
        initData.skuList,
        goods?.sku,
        goods?.skuList,
        goods?.skus
      ];
      const skuList = skuSources.find(arr => Array.isArray(arr) && arr.length > 0) || [];

      if (goods && typeof goods === "object") {
        if (goods.goodsName || goods.title) hydratedTitle = cleanText(goods.goodsName || goods.title);
        if (goods.brandName) hydratedBrand = cleanText(goods.brandName);
        if (!hydratedBrand && initData.mall?.mallName && !genericSellerRe.test(cleanText(initData.mall.mallName))) {
          hydratedBrand = cleanText(initData.mall.mallName);
        }
        if (Array.isArray(goods.goodsProperty)) {
          pushHydratedSpecText(goods.goodsProperty);
        }
        pushHydratedSpecText(goods.specList);
        pushHydratedSpecText(goods.goodsDesc);
        pushHydratedSpecText(goods.detailDesc);
        pushHydratedSpecText(goods.shortDesc);
        const rawCur = cleanText(goods.currency || initData.currency || initData.currencyCode || "");
        const priceCandidates = [
          [goods.minOnSalePriceStr || goods.displayPrice || goods.priceStr, false],
          [goods.minOnSalePrice, true],
          [goods.min_on_sale_price, true],
          [goods.price, false],
          [skuList[0]?.normalPriceStr || skuList[0]?.salePriceStr, false],
          [skuList[0]?.normalPrice, true],
          [skuList[0]?.groupPrice, true]
        ];
        for (const [val, assumeCents] of priceCandidates) {
          const p = parseTemuPriceValue(val, assumeCents);
          if (p > 0) {
            hydratedPrice = p;
            const valStr = String(val || "");
            if (/C\$|NIO/i.test(valStr) || /^NIO$/i.test(rawCur)) {
              hydratedCurrency = "NIO";
              hydratedIsNio = true;
            } else {
              hydratedCurrency = "USD";
            }
            break;
          }
        }
      }

      if (initData.goodsExt && typeof initData.goodsExt === "object") {
        const gExt = initData.goodsExt;
        pushHydratedSpecText(gExt.goodsProperty);
        pushHydratedSpecText(gExt.specList);
        pushHydratedSpecText(gExt.attrList || gExt.attrs || gExt.features);
        pushHydratedSpecText(gExt.goodsDesc || gExt.detailDesc || gExt.shortDesc);
        for (const [extK, extV] of Object.entries(gExt)) {
          if (/^(?:goodsId|mallId|catId|optId|skuId|spuId|id|url|link|img|thumb|video|code|token|sign|trace|is[A-Z])/i.test(extK)) continue;
          if (typeof extV === "string" || typeof extV === "number") {
            const cleanV = cleanText(extV);
            if (cleanV.length >= 2 && cleanV.length <= 140 && !/^https?:\/\//i.test(cleanV) && !/^(?:true|false|\d{8,})$/i.test(cleanV)) {
              hydratedSpecs.push(`${cleanText(extK)}: ${cleanV}`);
            }
          }
        }
      }

      const activeSku = skuList.find(s => s && (s.isSelected || s.selected || s.checked)) || (skuList.length === 1 ? skuList[0] : null);
      if (activeSku && Array.isArray(activeSku.specs)) {
        const skuVarParts = [];
        for (const sp of activeSku.specs) {
          if (!sp || typeof sp !== "object") continue;
          const k = cleanText(sp.specKey || sp.attrName || sp.key || sp.name || "");
          const v = cleanText(sp.specValue || sp.attrValue || sp.value || "");
          if (k && v) {
            hydratedSpecs.push(`${k}: ${v}`);
            if (!carouselLabelRe.test(v) && v.length <= 80) skuVarParts.push(v);
          }
        }
        if (skuVarParts.length > 0) hydratedVariant = skuVarParts.join(" · ").slice(0, 120);
      }
    }

    // BFS acotado sobre estados globales si Temu cambió la ruta de anidamiento
    if (isTemu && hydratedImages.length < 2) {
      const skipKeyRe = /recommend|recGoods|goodsList|interest|explore|similar|related|guess|feeds|moduleGoods|bottomGoods|mallRecommend|review|comment|cart|history|popup|footer|header|nav|coupon|promo/i;
      const roots = [win?.rawData, win?.__INITIAL_STATE__, win?.__NEXT_DATA__].filter(Boolean);
      const queue = roots.map(node => ({ node, depth: 0 }));
      const visited = new Set();
      let seenObjects = 0;
      while (queue.length > 0 && seenObjects < 600) {
        const { node, depth } = queue.shift();
        if (!node || typeof node !== "object" || visited.has(node)) continue;
        visited.add(node);
        seenObjects++;
        if (depth > 6) continue;
        if (!Array.isArray(node)) {
          const nodeGoodsId = String(node.goodsId || node.goods?.goodsId || "").trim();
          if (primaryGoodsId && nodeGoodsId && nodeGoodsId !== primaryGoodsId) continue;
          if (
            node.topGallery || node.galleryList || node.viewImageData ||
            node.imageUrls || node.additionalImages || node.detailGallery ||
            node.gallery || node.skuList || node.skus ||
            (node.goodsName && (node.hdThumbUrl || node.thumbUrl || node.sku))
          ) {
            scanGoodsAndSku(node, primaryGoodsId);
            if (!hydratedTitle && typeof node.goodsName === "string") {
              hydratedTitle = cleanText(node.goodsName);
            }
            if (!hydratedBrand && typeof node.brandName === "string") {
              hydratedBrand = cleanText(node.brandName);
            }
          }
          const keys = Object.keys(node);
          for (const k of keys) {
            if (skipKeyRe.test(k)) continue;
            const child = node[k];
            if (child && typeof child === "object") {
              queue.push({ node: child, depth: depth + 1 });
            }
          }
        }
      }
    }

    debugHydratedCount = hydratedImages.length;

    // Fallback: leer arrays JSON de galería/SKU en <script> inline de Temu cuando window.rawData no está expuesto
    if (isTemu && hydratedImages.length < 2) {
      const scripts = document.querySelectorAll("script:not([src])");
      const targetKeyRe = /"(?:gallery|topGallery|galleryList|viewImageData|imageUrls|detailGallery|sku|skuList)"\s*:\s*\[/g;
      const recStopRe = /"(?:recommend|recGoods|goodsList|similarItems|relatedGoods|exploreInterests|guessYouLike|bottomGoods|moduleGoods|feeds|mallRecommend)"\s*:/i;
      const extractJsonArraySlice = (text, startBracketIdx, maxLen = 60000) => {
        let depth = 0;
        let inStr = false;
        let esc = false;
        const limit = Math.min(text.length, startBracketIdx + maxLen);
        for (let i = startBracketIdx; i < limit; i++) {
          const ch = text[i];
          if (esc) { esc = false; continue; }
          if (ch === "\\" && inStr) { esc = true; continue; }
          if (ch === '"') { inStr = !inStr; continue; }
          if (inStr) continue;
          if (ch === "[") depth++;
          else if (ch === "]") {
            depth--;
            if (depth === 0) return text.slice(startBracketIdx, i + 1);
          }
        }
        return "";
      };
      for (const sc of scripts) {
        const typeAttr = (sc.getAttribute?.("type") || "").toLowerCase();
        if (typeAttr.includes("ld+json")) continue;
        const rawTxt = sc.textContent || "";
        if (!rawTxt || rawTxt.length < 40) continue;
        if (!/(?:goodsName|initDataObj|rawData|topGallery|"gallery"\s*:)/.test(rawTxt)) continue;
        const recMatch = recStopRe.exec(rawTxt);
        if (recMatch && recMatch.index <= 200) continue;
        const searchSlice = recMatch ? rawTxt.slice(0, recMatch.index) : rawTxt;
        targetKeyRe.lastIndex = 0;
        let km;
        while ((km = targetKeyRe.exec(searchSlice)) !== null) {
          const bracketIdx = searchSlice.indexOf("[", km.index);
          if (bracketIdx < 0) continue;
          const arrSlice = extractJsonArraySlice(searchSlice, bracketIdx);
          if (!arrSlice) continue;
          const beforeCount = hydratedImages.length;
          try {
            const parsedArr = JSON.parse(arrSlice);
            if (Array.isArray(parsedArr)) {
              for (const entry of parsedArr) {
                if (typeof entry === "string") pushHydratedImg(entry);
                else if (entry && typeof entry === "object") {
                  if (entry.type === 2 || entry.videoUrl || entry.isVideo) continue;
                  pushHydratedMediaItem(entry);
                  if (Array.isArray(entry.specs)) {
                    for (const sp of entry.specs) {
                      if (!sp || typeof sp !== "object" || sp.type === 2 || sp.videoUrl || sp.isVideo) continue;
                      [sp.hdThumbUrl, sp.thumbUrl, sp.skuThumbUrl, sp.picUrl, sp.imgUrl, sp.imageUrl].forEach(pushHydratedImg);
                    }
                  }
                }
              }
            }
          } catch (_) {
            const urlRe = /https?:\/\/[^"'\\\s]*kwcdn\.com\/product\/[^"'\\\s)]+/gi;
            let um;
            while ((um = urlRe.exec(arrSlice)) !== null) {
              pushHydratedImg(um[0]);
            }
          }
          debugScriptCount += Math.max(0, hydratedImages.length - beforeCount);
          if (hydratedImages.length >= 25) break;
        }
        if (hydratedImages.length >= 25) break;
      }
    }

    const aliData = win?.runParams?.data;
    if (aliData && typeof aliData === "object") {
      if (!hydratedTitle && aliData.titleModule?.subject) {
        hydratedTitle = cleanText(aliData.titleModule.subject);
      }
      if (Array.isArray(aliData.imageModule?.imagePathList)) {
        aliData.imageModule.imagePathList.forEach(u => {
          if (typeof u === "string" && !videoUrlRe.test(u)) hydratedImages.push(u);
        });
      }
      if (Array.isArray(aliData.skuModule?.productSKUPropertyList)) {
        for (const prop of aliData.skuModule.productSKUPropertyList) {
          if (!Array.isArray(prop?.skuPropertyValues)) continue;
          for (const val of prop.skuPropertyValues) {
            const skuImg = val?.skuPropertyImagePath || val?.skuPropertyImageSummPath;
            if (typeof skuImg === "string" && !videoUrlRe.test(skuImg)) hydratedImages.push(skuImg);
          }
        }
      }
      if (Array.isArray(aliData.specsModule?.props)) {
        for (const prop of aliData.specsModule.props) {
          const k = cleanText(prop?.attrName || "");
          const v = cleanText(prop?.attrValue || "");
          if (!k || !v) continue;
          if (!hydratedBrand && /^(?:marca|brand(?:\s+name)?)$/i.test(k)) {
            hydratedBrand = v;
          }
          hydratedSpecs.push(`${k}: ${v}`);
        }
      }
      if (hydratedPrice <= 0) {
        const aliPriceStr = aliData.priceModule?.formatedActivityPrice || aliData.priceModule?.formatedPrice || "";
        const p = parseTemuPriceValue(aliPriceStr, false);
        if (p > 0) {
          hydratedPrice = p;
          if (/C\$|NIO/i.test(aliPriceStr)) {
            hydratedCurrency = "NIO";
            hydratedIsNio = true;
          } else {
            hydratedCurrency = "USD";
          }
        }
      }
    }
  } catch (_) {}

  // 2. Título limpio
  const titleNode = document.querySelector('h1[data-pl="product-title"], h1[class*="title"], h1');
  const titleCandidates = [
    hydratedTitle,
    document.querySelector('h1[data-pl="product-title"]')?.textContent,
    document.querySelector('h1[class*="title"]')?.textContent,
    document.querySelector("h1")?.textContent,
    ldProduct?.name,
    getMeta('meta[property="og:title"]'),
    document.title
  ];
  const rawTitleFound = titleCandidates.map(cleanText).find(t => t.length >= 3) || "";
  const title = cleanTitleLocal(rawTitleFound) || rawTitleFound;

  // 2a. Leer sección "Detalles del producto" (vive debajo del fold en Temu, sin corte rect.top <= 1050)
  const detailsSpecs = [];
  let detailsBrand = "";
  const DETAILS_HEADING_RE = /^(?:detalles\s+del\s+producto|product\s+details|especificaciones\s+del\s+producto)$/i;
  const BRAND_KEY_RE = /^(?:marca|brand(?:\s+name)?)$/i;
  const cleanDetailValue = (v) => cleanText(String(v || "").replace(/(?:^|\s+)copiar$/i, ""));
  const detailsExcludedRe = 'footer, [class*="recommend"], [class*="interest"], [class*="explore"], [class*="review"], [class*="comment"]';
  const candidateHeaders = document.querySelectorAll("h2, h3, h4, div, span, p");
  let detailsChecked = 0;
  for (const hEl of candidateHeaders) {
    if (detailsChecked >= 2500) break;
    detailsChecked++;
    if (hEl.children && hEl.children.length > 2) continue;
    const hTxt = cleanText(hEl.textContent);
    if (!DETAILS_HEADING_RE.test(hTxt)) continue;
    if (hEl.closest && hEl.closest(detailsExcludedRe)) continue;

    let scope = hEl.parentElement;
    for (let up = 0; up < 2 && scope && scope !== document.body; up++) {
      if (cleanText(scope.textContent).length <= 5000) {
        const nodes = scope.querySelectorAll ? scope.querySelectorAll("div, li, tr, p, span") : [];
        for (const el of nodes) {
          if (el === hEl || (el.contains && el.contains(hEl))) continue;
          if (el.closest && el.closest(detailsExcludedRe)) continue;

          // Caso 1: par clave/valor de 2 hijos (ej. <div><span>Marca</span><span>BEITONG</span></div>)
          if (el.children && el.children.length === 2) {
            const k = cleanDetailValue(el.children[0].textContent).replace(/:$/, "");
            const v = cleanDetailValue(el.children[1].textContent);
            if (k && v && k.length <= 45 && v.length <= 140 && !DETAILS_HEADING_RE.test(k)) {
              if (BRAND_KEY_RE.test(k) && !genericSellerRe.test(v) && !detailsBrand) {
                detailsBrand = v;
              }
              detailsSpecs.push(`${k}: ${v}`);
              continue;
            }
          }

          // Caso 2: línea plana "Clave: Valor" (limpiando sufijo "Copiar")
          if (!el.children || el.children.length <= 1) {
            const lineTxt = cleanDetailValue(el.textContent);
            if (lineTxt.length >= 4 && lineTxt.length <= 220 && lineTxt.includes(":")) {
              const colonIdx = lineTxt.indexOf(":");
              const k = lineTxt.slice(0, colonIdx).trim();
              const v = cleanDetailValue(lineTxt.slice(colonIdx + 1));
              if (k && v && k.length <= 45 && !DETAILS_HEADING_RE.test(k)) {
                if (BRAND_KEY_RE.test(k) && !genericSellerRe.test(v) && !detailsBrand) {
                  detailsBrand = v;
                }
                detailsSpecs.push(`${k}: ${v}`);
              }
            }
          }
        }
        if (detailsSpecs.length > 0 || detailsBrand) break;
      }
      scope = scope.parentElement;
    }
    if (detailsSpecs.length > 0 || detailsBrand) break;
  }

  // 2b. Marca oficial real (sin confundir con vendedor genérico ni recomendados debajo)
  const brandCandidates = [];
  if (detailsBrand) {
    brandCandidates.push(`Marca: ${detailsBrand}`);
  }
  if (hydratedBrand) {
    brandCandidates.push(`Marca: ${hydratedBrand}`);
  }
  if (ldProduct?.brand) {
    brandCandidates.push(typeof ldProduct.brand === "string" ? ldProduct.brand : ldProduct.brand?.name);
  }
  if (Array.isArray(ldProduct?.additionalProperty)) {
    for (const prop of ldProduct.additionalProperty) {
      const k = cleanText(prop?.name || prop?.propertyID || "");
      const v = cleanText(prop?.value ?? "");
      if (k && v && BRAND_KEY_RE.test(k) && !genericSellerRe.test(v)) {
        brandCandidates.push(`Marca: ${v}`);
      }
    }
  }
  brandCandidates.push(
    getMeta('meta[property="product:brand"]'),
    getMeta('meta[name="brand"]'),
    getMeta('meta[property="og:brand"]')
  );
  const nonProductZoneSelector = 'footer, nav, header, aside, [class*="recommend"], [class*="interest"], [class*="explore"], [class*="cart"], [class*="drawer"], [class*="sidebar"], [class*="related"], [class*="similar"]';
  const isOutsideHeroZone = (el) => {
    if (!el) return true;
    if (el.closest && el.closest(nonProductZoneSelector)) return true;
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (rect && rect.top > 1050) return true;
    return false;
  };
  const brandSelectors = [
    '[data-testid*="brand"]',
    '[data-testid*="mall"]',
    '[class*="official"]',
    '[class*="mall-title"]',
    '[class*="shop-name"]',
    '[class*="store-name"]',
    '[class*="brand"]',
    'a[href*="mall"]',
    'a[href*="brand"]'
  ];
  for (const sel of brandSelectors) {
    const nodes = document.querySelectorAll(sel);
    for (const el of nodes) {
      if (isOutsideHeroZone(el)) continue;
      const txt = cleanText(el.textContent);
      if (txt && txt.length <= 80) brandCandidates.push(txt);
    }
  }
  const bodyWalk = document.querySelectorAll('[class*="mall"], [class*="official"], a, span, div, p');
  let checkedWalk = 0;
  for (const el of bodyWalk) {
    if (checkedWalk >= 4000) break;
    if (isOutsideHeroZone(el)) continue;
    if (el.children && el.children.length > 3) continue;
    const txt = cleanText(el.textContent);
    if (!txt || txt.length > 90) continue;
    checkedWalk++;
    if (/tienda\s+oficial\s+de|official\s+store|visita\s+la\s+tienda\s+de/i.test(txt)) {
      brandCandidates.unshift(txt);
    }
  }
  const detectedBrand = extractBrandLocal(brandCandidates, title);

  // 2c. Variante seleccionada (color / talla / modelo)
  const variantParts = [];
  const seenVariants = new Set();
  const variantContainers = document.querySelectorAll(
    '[class*="sku"], [class*="variant"], [class*="spec-select"], [data-testid*="sku"], [role="radiogroup"], [class*="property"]'
  );
  for (const box of variantContainers) {
    if (box.closest && box.closest("header, nav, footer")) continue;
    const selectedNodes = box.querySelectorAll('[aria-checked="true"], [aria-selected="true"], [data-selected="true"], [class*="selected"], [class*="active"]');
    for (const node of selectedNodes) {
      const txt = cleanText(
        node.getAttribute("data-sku-name") ||
        node.getAttribute("data-variant") ||
        node.getAttribute("aria-label") ||
        node.getAttribute("title") ||
        node.querySelector("img")?.getAttribute("alt") ||
        node.textContent
      );
      if (!txt || txt.length < 1 || txt.length > 80) continue;
      if (/^(?:seleccionar|choose|select|\+|-)$/i.test(txt)) continue;
      if (carouselLabelRe.test(txt)) continue;
      const key = txt.toLowerCase();
      if (seenVariants.has(key)) continue;
      seenVariants.add(key);
      variantParts.push(txt);
      if (variantParts.length >= 4) break;
    }
    if (variantParts.length >= 4) break;
  }
  const variant = (variantParts.join(" · ") || hydratedVariant || "").slice(0, 120);

  // 3. Precio real y moneda (descartando precios tachados / cuotas / descuentos)
  let priceAmount = 0;
  let priceCurrency = "";
  let isNio = false;

  const parsePriceNumber = (rawStr) => {
    const s = cleanText(rawStr);
    if (!s) return 0;
    const match = s.match(/(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?(?!\d))/);
    if (!match) return 0;
    let numStr = match[1];
    if (numStr.includes(",") && numStr.includes(".")) {
      numStr = numStr.lastIndexOf(",") > numStr.lastIndexOf(".")
        ? numStr.replace(/\./g, "").replace(",", ".")
        : numStr.replace(/,/g, "");
    } else if (numStr.includes(",")) {
      const parts = numStr.split(",");
      numStr = parts[parts.length - 1].length === 2 ? numStr.replace(",", ".") : numStr.replace(/,/g, "");
    } else if (/^\d{1,3}(?:\.\d{3})+$/.test(numStr)) {
      numStr = numStr.replace(/\./g, "");
    }
    const val = parseFloat(numStr);
    return Number.isFinite(val) && val > 0 ? val : 0;
  };

  const JUNK_SIBLING_PRICE_RE = /(de\s+dto|dto\.|paypal|afterpay|klarna|antes\s+de\s+las\s+promoci|paga\s+.*\s+hoy|cuotas?|installment|meses\s+sin|pvpr|rrp)/i;
  const isStrikethroughOrJunkPrice = (el) => {
    if (!el) return true;
    if (el.closest && el.closest('del, s, strike, [class*="origin"], [class*="line-through"], [class*="strike"], [class*="old-price"], [class*="before"], [class*="recommend"], [class*="interest"], [class*="cart"], [class*="drawer"], footer, header, nav')) {
      return true;
    }
    try {
      let cur = el;
      for (let d = 0; d < 5 && cur; d++, cur = cur.parentElement) {
        const cs = getComputedStyle(cur);
        if (cs && (cs.textDecorationLine || cs.textDecoration || "").includes("line-through")) return true;
      }
    } catch (_) {}
    const parentEl = el.parentElement;
    const rawParentTxt = cleanText(parentEl?.textContent);
    const childJoinedTxt = parentEl?.children?.length
      ? cleanText(Array.from(parentEl.children).map(ch => cleanText(ch.textContent)).filter(Boolean).join(" "))
      : "";
    const parentTxt = rawParentTxt.length >= childJoinedTxt.length ? rawParentTxt : childJoinedTxt;
    if (parentTxt && parentTxt.length <= 90 && JUNK_SIBLING_PRICE_RE.test(parentTxt)) {
      return true;
    }
    return false;
  };

  if (hydratedPrice > 0) {
    priceAmount = hydratedPrice;
    priceCurrency = hydratedCurrency || "USD";
    isNio = hydratedIsNio;
  }

  if (priceAmount <= 0 && ldProduct?.offers) {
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
        ? ['[data-testid*="sale-price"]', '[data-testid*="current-price"]', '[data-testid*="price"]', '[class*="sale-price"]', '[class*="price"]']
        : ['[itemprop="price"]', '[class*="price--current"]', '[class*="current-price"]', '[class*="sale-price"]', '[class*="product-price"]'];

    for (const sel of priceSelectors) {
      const nodes = document.querySelectorAll(sel);
      for (const el of nodes) {
        if (isStrikethroughOrJunkPrice(el)) continue;
        const txt = cleanText(el.textContent);
        if (!txt || txt.length > 40) continue;
        if (/(desde|ahorra|save|off|envío|shipping|cuota|installment|meses|months|antes|was|pvpr|rrp|de\s+dto|dto\.|paga\s+.*\s+hoy|paypal|afterpay|klarna|promoci[oó]n)/i.test(txt)) continue;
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

  // Fallback geométrico para páginas con clases ofuscadas (ej. Temu): buscar precio visible junto al H1
  if (priceAmount <= 0 && titleNode) {
    let heroScope = titleNode.parentElement;
    for (let i = 0; i < 6 && heroScope && heroScope !== document.body; i++) {
      const hTxt = cleanText(heroScope.textContent);
      if (hTxt.length > 3500) break;
      const priceNodes = heroScope.querySelectorAll ? heroScope.querySelectorAll("span, div, strong, b, p") : [];
      for (const el of priceNodes) {
        if (isStrikethroughOrJunkPrice(el)) continue;
        if (el.children && el.children.length > 4) continue;
        const txt = cleanText(el.textContent);
        if (!txt || txt.length > 45 || !/(?:US\$|C\$|\$|NIO)/i.test(txt)) continue;
        if (/(desde|ahorra|save|off|envío|shipping|cuota|installment|meses|months|antes|was|pvpr|rrp|de\s+dto|dto\.|paga\s+.*\s+hoy|paypal|afterpay|klarna|promoci[oó]n|cr[eé]dito|por\s+retraso)/i.test(txt)) continue;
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
      heroScope = heroScope.parentElement;
    }
  }

  // 4. Imágenes HD (acotadas ESTRICTAMENTE a galería principal / miniaturas / variantes del mismo producto)
  const EXCLUDED_SECTION_RE = /(explora\s+tus\s+intereses|explore\s+your\s+interests|tambi[eé]n\s+te\s+puede\s+interesar|productos\s+relacionados|art[ií]culos\s+similares|inspirado\s+en\s+tus\s+vistas|seg[uú]n\s+tus\s+intereses|recomendados(?:\s+para\s+ti)?|m[aá]s\s+para\s+amar|otras\s+personas\s+tambi[eé]n\s+vieron|comprados\s+juntos|frequently\s+bought\s+together|customers\s+who\s+(?:bought|viewed)|similar\s+items|you\s+may\s+also\s+like|related\s+products|more\s+to\s+love|guess\s+you\s+like|recommended\s+for\s+you|recently\s+viewed|vistos\s+recientemente|rese[ñn]as|comentarios|customer\s+reviews|shopping\s+cart|tu\s+carrito)/i;
  const EXPLICIT_TEMU_EXCLUDED_SELECTOR = [
    "#goodsRecommend",
    "h2.MgLdDewB",
    ".js-goods-list",
    ".autoFitGoodsList",
    '[data-tooltip^="goodContainer-"]',
    '[data-tooltip^="goodName-"]',
    ".doubleSideCart"
  ].join(", ");
  const hasClassToken = (el, clsName) => {
    if (!el) return false;
    if (el.classList?.contains) return el.classList.contains(clsName);
    const cls = String(el.className || el.getAttribute?.("class") || "");
    return cls.split(/\s+/).includes(clsName);
  };
  const isExplicitTemuExcludedEl = (el) => {
    if (!el) return false;
    const id = String(el.id || el.getAttribute?.("id") || "");
    if (id === "goodsRecommend") return true;
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "H2" && hasClassToken(el, "MgLdDewB")) return true;
    if (
      hasClassToken(el, "js-goods-list") ||
      hasClassToken(el, "autoFitGoodsList") ||
      hasClassToken(el, "doubleSideCart")
    ) {
      return true;
    }
    const tooltip = String(el.getAttribute?.("data-tooltip") || "");
    if (/^good(?:Container|Name)-/i.test(tooltip)) return true;
    return false;
  };
  const hasExplicitExcludedDescendant = (root) => {
    if (!root) return false;
    if (isExplicitTemuExcludedEl(root)) return true;
    try {
      if (root.querySelector && root.querySelector(EXPLICIT_TEMU_EXCLUDED_SELECTOR)) {
        return true;
      }
    } catch (_) {}
    // Fallback para mocks de DOM sin soporte completo de selectores CSS (#id, .cls, ^=)
    const queue = Array.isArray(root.children) ? [...root.children] : [];
    let visited = 0;
    while (queue.length > 0 && visited < 800) {
      const node = queue.shift();
      visited++;
      if (!node) continue;
      if (isExplicitTemuExcludedEl(node)) return true;
      if (node.children && node.children.length > 0) {
        for (const ch of node.children) queue.push(ch);
      }
    }
    return false;
  };
  const EXCLUDED_ANCESTOR_SELECTOR = [
    "#goodsRecommend",
    "h2.MgLdDewB",
    ".js-goods-list",
    ".autoFitGoodsList",
    '[data-tooltip^="goodContainer-"]',
    '[data-tooltip^="goodName-"]',
    ".doubleSideCart",
    "header",
    "nav",
    "footer",
    "aside",
    '[role="navigation"]',
    '[role="complementary"]',
    '[class*="review"]',
    '[class*="comment"]',
    '[class*="rating"]',
    '[class*="cart"]',
    '[id*="cart"]',
    '[class*="drawer"]',
    '[class*="sidebar"]',
    '[class*="mini-cart"]',
    '[class*="recommend"]',
    '[class*="related"]',
    '[class*="similar"]',
    '[class*="interest"]',
    '[class*="explore"]',
    '[class*="cross-sell"]',
    '[class*="cross-link"]',
    '[class*="upsell"]',
    '[class*="also-"]',
    '[class*="recently-viewed"]',
    '[class*="more-to-love"]',
    '[class*="guess-you"]',
    '[class*="p13n"]',
    '[id*="sims"]',
    '[data-cel-widget*="sims"]',
    '[data-testid*="recommend"]',
    '[data-testid*="related"]',
    '[data-testid*="interest"]',
    '[data-testid*="explore"]',
    '[data-testid*="review"]',
    '[data-testid*="cart"]'
  ].join(", ");

  const isProductCarouselHint = (node) => {
    let cur = node;
    for (let d = 0; d < 4 && cur && cur !== document.body; d++, cur = cur.parentElement) {
      const label = `${cur.getAttribute?.("aria-label") || ""} ${cur.getAttribute?.("alt") || ""}`;
      if (/(?:imagen\s+del\s+producto|product\s+image|miniatura|gallery)/i.test(label)) return true;
      const role = cur.getAttribute?.("role") || "";
      const testId = cur.getAttribute?.("data-testid") || "";
      const cls = String(cur.className || "");
      if (role === "radiogroup" || /(?:sku|variant|swatch|gallery|thumb|main-pic)/i.test(`${cls} ${testId}`)) return true;
    }
    return false;
  };

  const HARD_EXCLUDED_ANCESTOR_SELECTOR = [
    "#goodsRecommend",
    "h2.MgLdDewB",
    ".js-goods-list",
    ".autoFitGoodsList",
    '[data-tooltip^="goodContainer-"]',
    '[data-tooltip^="goodName-"]',
    ".doubleSideCart",
    "footer",
    "aside",
    '[role="complementary"]',
    '[class*="review"]',
    '[class*="comment"]',
    '[class*="cart"]',
    '[id*="cart"]',
    '[class*="drawer"]',
    '[class*="mini-cart"]',
    '[class*="recommend"]',
    '[class*="related"]',
    '[class*="similar"]',
    '[class*="interest"]',
    '[class*="explore"]',
    '[class*="cross-sell"]',
    '[class*="upsell"]',
    '[data-testid*="recommend"]',
    '[data-testid*="related"]',
    '[data-testid*="interest"]',
    '[data-testid*="review"]',
    '[data-testid*="cart"]'
  ].join(", ");

  const HARD_EXCLUDED_ATTR_RE = /(recommend|related|similar|interest|explore|more-to-love|guess-you|bottom-goods|feeds-list|cross-sell|cross-link|upsell|also-like|also-bought|also-viewed|recently-viewed|p13n|sims-|review|comment|cart|drawer|mini-cart|js-goods-list|autofitgoodslist|doublesidecart)/i;
  const isNodeHardExcludedBeforeRoot = (node, stopAtHero = true) => {
    let cur = node;
    const visited = new Set();
    while (cur && cur !== document.body && cur !== document.documentElement && !visited.has(cur)) {
      visited.add(cur);
      if (isExplicitTemuExcludedEl(cur)) {
        return true;
      }
      // No excluir wrappers globales de página que contienen el título o la foto principal (salvo que sean exclusión explícita)
      if (stopAtHero && ((titleNode && cur.contains?.(titleNode)) || (mainHeroImg && cur.contains?.(mainHeroImg)))) {
        return false;
      }
      if (!stopAtHero && titleNode && cur.contains?.(titleNode)) {
        return false;
      }
      const tag = (cur.tagName || "").toUpperCase();
      if (tag === "FOOTER" || tag === "ASIDE" || cur.getAttribute?.("role") === "complementary") {
        return true;
      }
      const attrs = `${cur.className || ""} ${cur.id || ""} ${cur.getAttribute?.("data-testid") || ""}`;
      if (HARD_EXCLUDED_ATTR_RE.test(attrs)) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const isTargetAfterHeading = (headingEl, targetEl, ancestorEl) => {
    if (!headingEl || !targetEl) return false;
    if (headingEl === targetEl || headingEl.contains?.(targetEl)) return true;
    const hRect = headingEl.getBoundingClientRect ? headingEl.getBoundingClientRect() : null;
    const tRect = targetEl.getBoundingClientRect ? targetEl.getBoundingClientRect() : null;
    if (hRect && tRect && hRect.height > 0 && tRect.height > 0 && (hRect.top || hRect.bottom) && (tRect.top || tRect.bottom)) {
      if (tRect.bottom <= hRect.top + 8) return false;
      if (tRect.top >= hRect.bottom - 8) return true;
    }
    if (typeof headingEl.compareDocumentPosition === "function") {
      const pos = headingEl.compareDocumentPosition(targetEl);
      if (pos & 2) return false;
      if (pos & 4) return true;
    }
    if (ancestorEl && ancestorEl.children) {
      let scope = ancestorEl;
      for (let d = 0; d < 12 && scope && scope.children && scope.children.length > 0; d++) {
        const children = Array.from(scope.children);
        const idxH = children.findIndex(c => c === headingEl || c.contains?.(headingEl));
        const idxT = children.findIndex(c => c === targetEl || c.contains?.(targetEl));
        if (idxH !== -1 && idxT !== -1) {
          if (idxT !== idxH) return idxT > idxH;
          scope = children[idxH];
          continue;
        }
        break;
      }
    }
    return !(titleNode && ancestorEl?.contains?.(titleNode));
  };

  const extractImgUrl = (img) => {
    const srcsetLast = (img.getAttribute?.("srcset") || "")
      .split(",")
      .map(s => s.trim().split(/\s+/)[0])
      .filter(Boolean)
      .pop();
    let pictureSrc = "";
    try {
      const pic = img.parentElement && img.parentElement.tagName === "PICTURE"
        ? img.parentElement
        : (img.closest ? img.closest("picture") : null);
      if (pic && pic.querySelectorAll) {
        const sources = Array.from(pic.querySelectorAll("source[srcset]"));
        for (const sEl of sources) {
          const candidate = (sEl.getAttribute?.("srcset") || "")
            .split(",")
            .map(s => s.trim().split(/\s+/)[0])
            .filter(Boolean)
            .pop();
          if (candidate) { pictureSrc = candidate; break; }
        }
      }
    } catch (_) {}
    return img.getAttribute?.("data-src") || img.getAttribute?.("data-original") || img.getAttribute?.("data-lazy-src") || srcsetLast || pictureSrc || img.currentSrc || img.src;
  };

  // Identificar primero el verdadero hero por tamaño renderizado (evita confundir miniatura 64x64 con naturalWidth 800)
  const allDomImgs = Array.from(document.querySelectorAll("img"));
  let mainHeroImg = null;
  let mainHeroArea = 0;
  let debugDomKwcdnCount = 0;
  let debugExcludedCount = 0;
  for (const img of allDomImgs) {
    const rawSrc = normalizeUrl(extractImgUrl(img));
    if (isTemu && /kwcdn\.com/i.test(rawSrc)) debugDomKwcdnCount++;
    if (!rawSrc || junkRe.test(rawSrc) || videoUrlRe.test(rawSrc)) continue;
    if (isTemu && !/kwcdn\.com/i.test(rawSrc)) continue;
    if (isAli && !/alicdn\.com/i.test(rawSrc)) continue;
    if (isNodeHardExcludedBeforeRoot(img, false)) continue;
    const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0, top: 0 };
    const rectBottom = Number.isFinite(rect.bottom) ? rect.bottom : ((rect.top || 0) + (rect.height || 0));
    if (rect.width >= 200 && rect.height >= 200 && rectBottom > 50 && rect.top > -900 && rect.top < 1000) {
      const area = rect.width * rect.height;
      if (area > mainHeroArea) {
        mainHeroArea = area;
        mainHeroImg = img;
      }
    }
  }
  if (!mainHeroImg) {
    mainHeroImg = allDomImgs.find(img => {
      if (isNodeHardExcludedBeforeRoot(img, false)) return false;
      const src = normalizeUrl(extractImgUrl(img));
      if (!src || junkRe.test(src) || videoUrlRe.test(src)) return false;
      const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0, top: 0 };
      const w = Math.max(img.naturalWidth || 0, rect.width || 0);
      const h = Math.max(img.naturalHeight || 0, rect.height || 0);
      return w >= 180 && h >= 180 && (!rect.top || (rect.top > -600 && rect.top < 1400)) && (isTemu ? /kwcdn\.com/i.test(src) : (isAli ? /alicdn\.com/i.test(src) : true));
    }) || null;
  }

  const isExcludedImageNode = (img) => {
    if (!img) return true;
    const protectCarousel = isProductCarouselHint(img);
    if (isNodeHardExcludedBeforeRoot(img, true)) {
      debugExcludedCount++;
      return true;
    }
    if (!protectCarousel && img.closest && img.closest('header, nav, [role="navigation"]')) {
      debugExcludedCount++;
      return true;
    }

    const getExcludedHeadings = (scope) => {
      const found = [];
      if (scope.querySelectorAll) {
        try {
          found.push(...scope.querySelectorAll(":scope > h2, :scope > h3, :scope > h4, :scope > [role='heading'], :scope > div > h2, :scope > div > h3"));
        } catch (_) {}
      }
      if (scope.children) {
        for (const ch of scope.children) {
          const chTag = (ch.tagName || "").toUpperCase();
          if (chTag === "H2" || chTag === "H3" || chTag === "H4" || ch.getAttribute?.("role") === "heading") {
            if (!found.includes(ch)) found.push(ch);
          } else if (chTag === "DIV" && ch.children) {
            for (const gch of ch.children) {
              const gTag = (gch.tagName || "").toUpperCase();
              if (gTag === "H2" || gTag === "H3" || gTag === "H4" || gch.getAttribute?.("role") === "heading") {
                if (!found.includes(gch)) found.push(gch);
              }
            }
          }
        }
      }
      return found;
    };

    let cur = img.parentElement;
    const visited = new Set();
    while (cur && cur !== document.body && cur !== document.documentElement && !visited.has(cur)) {
      visited.add(cur);
      if (isExplicitTemuExcludedEl(cur)) {
        debugExcludedCount++;
        return true;
      }
      // Verificar encabezados excluidos antes de salir por wrapper global (cubre nodos debajo de h2.MgLdDewB)
      const headings = getExcludedHeadings(cur);
      for (const h of headings) {
        if (titleNode && h === titleNode) continue;
        if ((isExplicitTemuExcludedEl(h) || EXCLUDED_SECTION_RE.test(cleanText(h.textContent))) && isTargetAfterHeading(h, img, cur)) {
          debugExcludedCount++;
          return true;
        }
      }
      // Un contenedor que envuelve el título o la foto principal es un layout global de página, nunca un widget de recomendados/carrito
      if ((titleNode && cur.contains?.(titleNode)) || (mainHeroImg && cur.contains?.(mainHeroImg))) {
        break;
      }
      const attrs = `${cur.className || ""} ${cur.id || ""} ${cur.getAttribute?.("data-testid") || ""}`;
      if (/(recommend|related|similar|interest|explore|more-to-love|cross-sell|upsell|review|comment|cart|drawer|footer|js-goods-list|autofitgoodslist|doublesidecart)/i.test(attrs)) {
        debugExcludedCount++;
        return true;
      }
      const isNavOrSiteHeader = /\b(?:navbar|site-nav|top-nav|header-nav|footer-nav)\b/i.test(attrs) ||
        (/(?:^|[\s_-])(?:site|page|top|global|main|app)?-?header(?:$|[\s_-])/i.test(attrs) && !/(?:product|goods|item|gallery|detail|sku|variant)[-_]?header/i.test(attrs));
      const isNonMediaSidebar = /sidebar/i.test(attrs) && !/(?:gallery|thumb|media|product|sku|variant)[-_]?sidebar/i.test(attrs);
      const isPureRatingNode = /rating/i.test(attrs) && !(cur.querySelector && cur.querySelector('[role="radiogroup"], [class*="sku"], [class*="variant"], [data-testid*="sku"], [class*="gallery"]'));
      if (!protectCarousel && (isNavOrSiteHeader || isNonMediaSidebar || isPureRatingNode)) {
        debugExcludedCount++;
        return true;
      }

      // Verificar hermano anterior inmediato que actúe como título de sección
      const prev = cur.previousElementSibling;
      if (prev && (!titleNode || !prev.contains(titleNode))) {
        const prevTxt = cleanText(prev.textContent);
        if (isExplicitTemuExcludedEl(prev) || (prevTxt.length <= 80 && EXCLUDED_SECTION_RE.test(prevTxt))) {
          debugExcludedCount++;
          return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const seen = new Set();
  const images = [];
  const pushImg = (rawUrl) => {
    const u = normalizeUrl(rawUrl);
    if (!u || junkRe.test(u) || videoUrlRe.test(u)) return;
    if (seen.has(u)) return;
    seen.add(u);
    images.push(u);
  };

  const extractBgUrls = (el) => {
    if (!el) return [];
    const rawValues = [];
    if (el.style?.backgroundImage) rawValues.push(el.style.backgroundImage);
    const inlineStyle = el.getAttribute?.("style");
    if (inlineStyle && inlineStyle.includes("url(")) rawValues.push(inlineStyle);
    if (typeof getComputedStyle === "function" && el.nodeType === 1) {
      try {
        const bg = getComputedStyle(el)?.backgroundImage;
        if (bg && bg !== "none" && bg.includes("url(")) rawValues.push(bg);
      } catch (_) {}
    }
    const found = [];
    const bgRe = /url\(\s*(['"]?)(https?:\/\/[^)'"\s]+|\/\/[^)'"\s]+)\1\s*\)/gi;
    for (const val of rawValues) {
      let m;
      while ((m = bgRe.exec(String(val))) !== null) {
        if (m[2]) found.push(m[2]);
      }
    }
    return found;
  };

  hydratedImages.forEach(pushImg);

  if (ldProduct?.image) {
    const ldImgs = Array.isArray(ldProduct.image) ? ldProduct.image : [ldProduct.image];
    ldImgs.forEach(item => pushImg(typeof item === "string" ? item : item?.url));
  }

  // Miniaturas explícitas por accesibilidad (sobreviven a clases CSS ofuscadas de Temu)
  const explicitCarouselNodes = document.querySelectorAll(
    '[aria-label*="Imagen del producto"] img, img[aria-label*="Imagen del producto"], img[alt*="Imagen del producto"], [aria-label*="Product image"] img, img[alt*="Product image"], [aria-label*="Imagen del producto"], [aria-label*="Product image"]'
  );
  for (const node of explicitCarouselNodes) {
    if (isExcludedImageNode(node)) continue;
    if (node.tagName === "IMG") {
      pushImg(extractImgUrl(node));
    } else {
      extractBgUrls(node).forEach(pushImg);
    }
    if (images.length >= 25) break;
  }

  const ogImg = getMeta('meta[property="og:image"]');
  if (ogImg) pushImg(ogImg);

  const galleryContainerSelectors = isAli
    ? [
        '[class*="slider--img"]',
        '[class*="image-view"]',
        '[class*="images-view"]',
        '[class*="thumb"]',
        '[class*="sku-property-image"]'
      ]
    : isTemu
      ? [
          '[class*="gallery"]',
          '[data-testid*="gallery"]',
          '[data-testid*="media"]',
          '[class*="main-pic"]',
          '[class*="thumb"]',
          '[class*="carousel"]',
          '[class*="slider"]',
          '[role="radiogroup"]',
          '[data-testid*="sku"]',
          '[data-testid*="variant"]',
          '[class*="sku"]',
          '[class*="variant"]',
          '[class*="swatch"]'
        ]
      : [
          '[class*="gallery"]',
          '[class*="product-image"]',
          '[class*="thumb"]',
          '[class*="sku"]',
          '[class*="variant"]',
          '[class*="slider"]'
        ];

  // Calcular límite vertical de secciones inferiores excluidas (Explora tus intereses / Recomendados / Relacionados / Reseñas)
  const mainHeroRect = mainHeroImg?.getBoundingClientRect ? mainHeroImg.getBoundingClientRect() : null;
  const titleRect = titleNode?.getBoundingClientRect ? titleNode.getBoundingClientRect() : null;
  const hasVisibleHeroRect = Boolean(mainHeroRect && Number.isFinite(mainHeroRect.bottom) && mainHeroRect.bottom > 100);
  const minCutoffFloor = hasVisibleHeroRect
    ? Math.max(0, mainHeroRect.bottom - 40)
    : (mainHeroRect && Number.isFinite(mainHeroRect.bottom)
      ? mainHeroRect.bottom - 40
      : (titleRect && Number.isFinite(titleRect.bottom) && titleRect.bottom > 100 ? Math.max(0, titleRect.bottom - 20) : 0));
  let excludedCutoffTop = Infinity;

  const updateCutoffFromNode = (secEl, allowNonHeadingText = false) => {
    if (!secEl || (titleNode && (secEl === titleNode || secEl.contains?.(titleNode)))) return;
    const isExplicitTemu = isExplicitTemuExcludedEl(secEl);
    if (!isExplicitTemu && isProductCarouselHint(secEl)) return;
    const tag = (secEl.tagName || "").toUpperCase();
    const isHeadingTag = tag === "H2" || tag === "H3" || tag === "H4" || (secEl.getAttribute?.("role") === "heading");
    const r = secEl.getBoundingClientRect ? secEl.getBoundingClientRect() : null;
    if (!r || !Number.isFinite(r.top) || r.top < minCutoffFloor) return;
    const txt = cleanText(secEl.textContent);
    const hasHeadingShape = isHeadingTag || (allowNonHeadingText && (!secEl.children || secEl.children.length <= 3) && txt.length > 0 && txt.length <= 80 && EXCLUDED_SECTION_RE.test(txt));
    const isExcludedCls = isExplicitTemu || /recommend|related|similar|interest|explore|also-|recently-viewed|more-to-love|guess-you|p13n|js-goods-list|autofitgoodslist|doublesidecart/i.test(`${secEl.className || ""} ${secEl.id || ""} ${secEl.getAttribute?.("data-testid") || ""}`);
    if (!hasHeadingShape && !isExcludedCls) return;
    if (!isExcludedCls && !EXCLUDED_SECTION_RE.test(txt)) return;
    excludedCutoffTop = Math.min(excludedCutoffTop, r.top);
  };

  let sectionHeadingNodes = [];
  try {
    sectionHeadingNodes = document.querySelectorAll(
      '#goodsRecommend, h2.MgLdDewB, .js-goods-list, .autoFitGoodsList, [data-tooltip^="goodContainer-"], [data-tooltip^="goodName-"], .doubleSideCart, h2, h3, h4, [role="heading"], [class*="recommend"], [class*="related"], [class*="interest"], [class*="explore"], [data-testid*="recommend"], [data-testid*="related"], [data-testid*="interest"], [data-testid*="explore"]'
    );
  } catch (_) {
    sectionHeadingNodes = document.querySelectorAll("h2, h3, h4");
  }
  for (const secEl of sectionHeadingNodes) {
    updateCutoffFromNode(secEl, true);
  }
  const textHeadingCandidates = document.querySelectorAll("h2, h3, h4, div, span, p, section, ul, aside");
  let checkedCutoffNodes = 0;
  for (const secEl of textHeadingCandidates) {
    if (checkedCutoffNodes >= 1800) break;
    checkedCutoffNodes++;
    updateCutoffFromNode(secEl, true);
  }

  const isBelowExcludedCutoff = (node) => {
    if (!Number.isFinite(excludedCutoffTop) || !node) return false;
    const r = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
    if (!r || !Number.isFinite(r.top)) return false;
    const hasLayout = r.width > 0 || r.height > 0 || r.top !== 0 || r.left !== 0;
    if (!hasLayout) return false;
    return r.top >= excludedCutoffTop - 8;
  };

  for (const sel of galleryContainerSelectors) {
    const containers = document.querySelectorAll(sel);
    for (const container of containers) {
      if (isExcludedImageNode(container) || isBelowExcludedCutoff(container) || (isTemu && hasExplicitExcludedDescendant(container))) continue;
      const imgs = container.tagName === "IMG" ? [container] : Array.from(container.querySelectorAll("img"));
      for (const img of imgs) {
        if (isExcludedImageNode(img) || isBelowExcludedCutoff(img)) continue;
        const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0 };
        const natW = img.naturalWidth || rect.width || 0;
        const natH = img.naturalHeight || rect.height || 0;
        if (natW > 0 && natW < 24 && natH > 0 && natH < 24) continue;

        pushImg(extractImgUrl(img));
        if (images.length >= 25) break;
      }

      if (images.length < 25) {
        const bgCandidates = [
          container,
          ...(container.querySelectorAll ? Array.from(container.querySelectorAll('[style*="background"], [style*="url("], [role="radio"], button, li')) : [])
        ];
        for (const bgNode of bgCandidates) {
          if (bgNode !== container && (isExcludedImageNode(bgNode) || isBelowExcludedCutoff(bgNode))) continue;
          const bgUrls = extractBgUrls(bgNode);
          if (bgUrls.length === 0) continue;
          const rect = bgNode.getBoundingClientRect ? bgNode.getBoundingClientRect() : { width: 0, height: 0 };
          if (rect.width > 0 && rect.width < 24 && rect.height > 0 && rect.height < 24) continue;
          bgUrls.forEach(pushImg);
          if (images.length >= 25) break;
        }
      }
      if (images.length >= 25) break;
    }
    if (images.length >= 25) break;
  }

  // Respaldo geométrico: en Temu restringido estrictamente a hero + contenedor principal + tiras adyacentes + SKU swatches
  if ((isTemu && images.length < 20) || (!isTemu && images.length < 3)) {
    const allImgs = allDomImgs;
    const vw = (typeof window !== "undefined" && window.innerWidth) ? window.innerWidth : 1400;

    if (isTemu) {
      // 1. Foto hero principal validada
      if (mainHeroImg && !isExcludedImageNode(mainHeroImg) && !isBelowExcludedCutoff(mainHeroImg)) {
        const heroUrl = normalizeUrl(extractImgUrl(mainHeroImg));
        if (heroUrl && /kwcdn\.com/i.test(heroUrl)) pushImg(heroUrl);
      }

      // 2. Contenedor inmediato de la galería principal (sin cruzar a título ni secciones excluidas)
      if (mainHeroImg && images.length < 20) {
        let galleryRoot = mainHeroImg.parentElement;
        let tightGalleryContainer = null;
        for (let up = 0; up < 5 && galleryRoot && galleryRoot !== document.body && galleryRoot !== document.documentElement; up++) {
          if (titleNode && galleryRoot.contains?.(titleNode)) break;
          if (isExcludedImageNode(galleryRoot) || hasExplicitExcludedDescendant(galleryRoot)) break;
          const gr = galleryRoot.getBoundingClientRect ? galleryRoot.getBoundingClientRect() : null;
          if (mainHeroRect && gr && Number.isFinite(gr.bottom) && gr.bottom > Math.min(excludedCutoffTop - 8, mainHeroRect.bottom + 240)) {
            break;
          }
          if (mainHeroRect && gr && Number.isFinite(gr.width) && gr.width > mainHeroRect.width + 320) {
            break;
          }
          tightGalleryContainer = galleryRoot;
          galleryRoot = galleryRoot.parentElement;
        }
        if (tightGalleryContainer && tightGalleryContainer.querySelectorAll) {
          for (const img of tightGalleryContainer.querySelectorAll("img")) {
            if (images.length >= 20) break;
            if (isExcludedImageNode(img) || isBelowExcludedCutoff(img)) continue;
            const r = img.getBoundingClientRect ? img.getBoundingClientRect() : null;
            if (r && (r.width > 0 || r.height > 0) && ((r.width > 0 && r.width < 24) || (r.height > 0 && r.height < 24))) continue;
            if (mainHeroRect && r && Number.isFinite(r.top)) {
              if (r.top < mainHeroRect.top - 160 || r.top > Math.min(excludedCutoffTop - 8, mainHeroRect.bottom + 240)) continue;
            }
            const candidate = normalizeUrl(extractImgUrl(img));
            if (!candidate || junkRe.test(candidate) || !/kwcdn\.com/i.test(candidate)) continue;
            pushImg(candidate);
          }
        }
      }

      // 3. Tiras verticales/inferiores de miniaturas y slides adyacentes a mainHeroRect
      if (mainHeroRect && mainHeroRect.width >= 150 && mainHeroRect.height >= 150 && images.length < 20) {
        for (const img of allImgs) {
          if (images.length >= 20) break;
          if (isExcludedImageNode(img) || isBelowExcludedCutoff(img)) continue;
          if (img.closest && img.closest('[class*="mall-logo"], [class*="shop-logo"], [class*="avatar"]')) continue;
          const r = img.getBoundingClientRect ? img.getBoundingClientRect() : null;
          if (!r || !Number.isFinite(r.top) || !Number.isFinite(r.left)) continue;
          const hasLayout = r.width > 0 && r.height > 0;
          if (!hasLayout || r.width < 24 || r.height < 24) continue;
          if (r.top >= excludedCutoffTop - 8) continue;
          if (r.right < -50 || r.left > vw + 50) continue;
          const isLeftStrip = r.right <= mainHeroRect.left + 160 && r.left >= mainHeroRect.left - 220 && r.top >= mainHeroRect.top - 120 && r.bottom <= mainHeroRect.bottom + 220;
          const isBottomStrip = r.top >= mainHeroRect.bottom - 20 && r.top <= mainHeroRect.bottom + 180 && r.left >= mainHeroRect.left - 40 && r.right <= mainHeroRect.right + 40;
          const isHeroOverlap = r.left >= mainHeroRect.left - 40 && r.right <= mainHeroRect.right + 40 && r.top >= mainHeroRect.top - 40 && r.bottom <= mainHeroRect.bottom + 40;
          if (!isLeftStrip && !isBottomStrip && !isHeroOverlap) continue;
          const candidate = normalizeUrl(extractImgUrl(img));
          if (!candidate || junkRe.test(candidate) || !/kwcdn\.com/i.test(candidate)) continue;
          pushImg(candidate);
        }
      }

      // 4. Contenedores explícitos de swatches/variantes SKU válidos fuera de secciones excluidas
      if (images.length < 20) {
        const SKU_BOX_SEL = '[role="radiogroup"], [data-testid*="sku"], [class*="sku"], [class*="swatch"], [class*="variant"]';
        for (const img of allImgs) {
          if (images.length >= 20) break;
          const skuAncestor = img.closest ? img.closest(SKU_BOX_SEL) : null;
          if (!skuAncestor) continue;
          if (isExcludedImageNode(skuAncestor) || isBelowExcludedCutoff(skuAncestor) || hasExplicitExcludedDescendant(skuAncestor)) continue;
          if (isExcludedImageNode(img) || isBelowExcludedCutoff(img)) continue;
          if (img.closest && img.closest('[class*="mall-logo"], [class*="shop-logo"], [class*="avatar"]')) continue;
          const r = img.getBoundingClientRect ? img.getBoundingClientRect() : null;
          if (r && (r.width > 0 || r.height > 0)) {
            if (Number.isFinite(r.top) && r.top >= excludedCutoffTop - 8) continue;
            if ((r.width > 0 && r.width < 24) || (r.height > 0 && r.height < 24)) continue;
          }
          const candidate = normalizeUrl(extractImgUrl(img));
          if (!candidate || junkRe.test(candidate) || !/kwcdn\.com/i.test(candidate)) continue;
          pushImg(candidate);
        }

        const skuContainers = document.querySelectorAll(SKU_BOX_SEL);
        for (const skuBox of skuContainers) {
          if (images.length >= 20) break;
          if (isExcludedImageNode(skuBox) || isBelowExcludedCutoff(skuBox) || hasExplicitExcludedDescendant(skuBox)) continue;
          const skuImgs = skuBox.querySelectorAll ? skuBox.querySelectorAll("img") : [];
          for (const img of skuImgs) {
            if (images.length >= 20) break;
            if (isExcludedImageNode(img) || isBelowExcludedCutoff(img)) continue;
            const r = img.getBoundingClientRect ? img.getBoundingClientRect() : null;
            if (r && (r.width > 0 || r.height > 0)) {
              if (Number.isFinite(r.top) && r.top >= excludedCutoffTop - 8) continue;
              if ((r.width > 0 && r.width < 24) || (r.height > 0 && r.height < 24)) continue;
            }
            const candidate = normalizeUrl(extractImgUrl(img));
            if (!candidate || junkRe.test(candidate) || !/kwcdn\.com/i.test(candidate)) continue;
            pushImg(candidate);
          }
          if (images.length < 20 && skuBox.querySelectorAll) {
            const bgNodes = [skuBox, ...Array.from(skuBox.querySelectorAll('[style*="background"], [style*="url("], [role="radio"], button, div'))];
            for (const el of bgNodes) {
              if (images.length >= 20) break;
              if (el !== skuBox && (isExcludedImageNode(el) || isBelowExcludedCutoff(el))) continue;
              if (el.closest && el.closest('[class*="mall-logo"], [class*="shop-logo"], [class*="avatar"]')) continue;
              const bgUrls = extractBgUrls(el);
              if (bgUrls.length === 0) continue;
              const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
              if (rect && (rect.width > 0 || rect.height > 0)) {
                if (Number.isFinite(rect.top) && rect.top >= excludedCutoffTop - 8) continue;
                if ((rect.width > 0 && rect.width < 24) || (rect.height > 0 && rect.height < 24)) continue;
              }
              for (const rawBg of bgUrls) {
                const candidate = normalizeUrl(rawBg);
                if (!candidate || junkRe.test(candidate) || !/kwcdn\.com/i.test(candidate)) continue;
                pushImg(candidate);
                if (images.length >= 20) break;
              }
            }
          }
        }
      }
    } else {
      // Fallback geométrico estándar para AliExpress / tiendas genéricas
      for (const img of allImgs) {
        if (images.length >= 20) break;
        if (isExcludedImageNode(img)) continue;
        if (img.closest && img.closest('[class*="mall-logo"], [class*="shop-logo"], [class*="avatar"]')) continue;
        const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0, top: 0, left: 0 };
        const hasLayout = rect.width > 0 || rect.height > 0 || rect.top !== 0 || rect.left !== 0;
        if (hasLayout) {
          if (rect.top >= excludedCutoffTop - 8) continue;
          if (rect.top < 50 || rect.top > 1050 || rect.left >= vw * 0.75 || rect.left > vw * 0.78) continue;
        }
        const w = Math.max(img.naturalWidth || 0, rect.width || 0);
        const h = Math.max(img.naturalHeight || 0, rect.height || 0);
        if (hasLayout && ((w > 0 && w < 36) || (h > 0 && h < 36))) continue;
        const candidate = normalizeUrl(extractImgUrl(img));
        if (!candidate || junkRe.test(candidate)) continue;
        if (isAli && !/alicdn\.com/i.test(candidate)) continue;
        pushImg(candidate);
      }

      if (mainHeroImg && titleNode) {
        let commonHero = mainHeroImg.parentElement;
        while (commonHero && commonHero !== document.body && !commonHero.contains(titleNode)) {
          commonHero = commonHero.parentElement;
        }
        if (commonHero && commonHero !== document.body && !isExcludedImageNode(commonHero)) {
          const heroImgs = commonHero.querySelectorAll("img");
          for (const img of heroImgs) {
            if (isExcludedImageNode(img)) continue;
            const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0 };
            const maxBottom = Math.min(excludedCutoffTop - 8, (mainHeroRect?.bottom || 900) + 260);
            if (mainHeroRect && mainHeroRect.height >= 200 && rect.top && rect.top > maxBottom) continue;
            const w = Math.max(img.naturalWidth || 0, rect.width || 0);
            const h = Math.max(img.naturalHeight || 0, rect.height || 0);
            if (w > 0 && w < 24 && h > 0 && h < 24) continue;
            const candidate = normalizeUrl(extractImgUrl(img));
            if (!candidate) continue;
            if (isAli && !/alicdn\.com/i.test(candidate)) continue;
            pushImg(candidate);
            if (images.length >= 20) break;
          }
        }
      }

      if (mainHeroRect && mainHeroRect.width >= 180) {
        for (const img of allImgs) {
          if (images.length >= 20) break;
          if (isExcludedImageNode(img)) continue;
          const r = img.getBoundingClientRect ? img.getBoundingClientRect() : null;
          if (!r || (r.width > 0 && r.width < 24 && r.height > 0 && r.height < 24)) continue;
          if (r.top >= excludedCutoffTop - 8) continue;
          const isLeftStrip = r.right <= mainHeroRect.left + 160 && r.top >= mainHeroRect.top - 120 && r.bottom <= mainHeroRect.bottom + 220;
          const isBottomStrip = r.top >= mainHeroRect.bottom - 20 && r.top <= mainHeroRect.bottom + 180 && r.left >= mainHeroRect.left - 40 && r.right <= mainHeroRect.right + 40;
          if (!isLeftStrip && !isBottomStrip) continue;
          const candidate = normalizeUrl(extractImgUrl(img));
          if (!candidate) continue;
          if (isAli && !/alicdn\.com/i.test(candidate)) continue;
          pushImg(candidate);
        }
      }
    }
  }

  // 5. Características / Especificaciones (excluyendo reseñas/recomendados/footer)
  const specs = [];
  const seenSpecs = new Set();
  const pushSpec = (line) => {
    const txt = cleanText(line).replace(/^[•\-\*▸✓✔]\s*/, "");
    if (txt.length < 4 || txt.length > 260) return;
    if (specBoilerplateRe.test(txt)) return;
    if (irrelevantSpecRe.test(txt) || chinaOriginValueRe.test(txt)) return;
    const key = txt.toLowerCase();
    if (seenSpecs.has(key)) return;
    seenSpecs.add(key);
    specs.push(txt);
  };

  detailsSpecs.forEach(pushSpec);
  hydratedSpecs.forEach(pushSpec);

  if (ldProduct?.description) {
    String(ldProduct.description).split(/[\r\n]+|\.\s+/).forEach(pushSpec);
  }
  if (Array.isArray(ldProduct?.additionalProperty)) {
    for (const prop of ldProduct.additionalProperty) {
      if (!prop || typeof prop !== "object") continue;
      const k = cleanText(prop.name || prop.propertyID || "");
      const v = cleanText(prop.value ?? "");
      const u = cleanText(prop.unitText || "");
      if (k && v) pushSpec(`${k}: ${v}${u ? ` ${u}` : ""}`);
    }
  }

  const specRowSelectors = isAli
    ? ['[class*="specification--line"]', '[class*="specification--prop"]', '[class*="product-specs"]']
    : isTemu
      ? ['[class*="detail-item"]', '[class*="goods-detail"]', '[data-testid*="detail"]']
      : ['[class*="spec"]', '[class*="feature"]', '[class*="description"]', 'table tr'];

  for (const sel of specRowSelectors) {
    const nodes = document.querySelectorAll(sel);
    for (const node of nodes) {
      if (node.closest && node.closest(EXCLUDED_ANCESTOR_SELECTOR)) continue;
      if (node.tagName === "TR") {
        const cells = Array.from(node.querySelectorAll("th, td")).map(c => cleanText(c.textContent)).filter(Boolean);
        if (cells.length === 2 && cells[0].length <= 60 && cells[1].length <= 160) {
          pushSpec(`${cells[0]}: ${cells[1]}`);
        }
      } else {
        const listItems = node.querySelectorAll ? Array.from(node.querySelectorAll("li")) : [];
        if (listItems.length > 0) {
          listItems.forEach(li => pushSpec(li.textContent));
        } else {
          pushSpec(node.textContent);
        }
      }
      if (specs.length >= 45) break;
    }
    if (specs.length >= 45) break;
  }

  // Extracción adicional en DOM cuando detailsSpecs/hydratedSpecs son escasos
  if (detailsSpecs.length + hydratedSpecs.length < 6 && specs.length < 45) {
    const dlNodes = document.querySelectorAll("dl");
    for (const dl of dlNodes) {
      if (dl.closest && dl.closest(EXCLUDED_ANCESTOR_SELECTOR)) continue;
      const dts = dl.querySelectorAll ? Array.from(dl.querySelectorAll("dt")) : [];
      const dds = dl.querySelectorAll ? Array.from(dl.querySelectorAll("dd")) : [];
      const count = Math.min(dts.length, dds.length);
      for (let i = 0; i < count; i++) {
        const k = cleanText(dts[i].textContent).replace(/:$/, "");
        const v = cleanText(dds[i].textContent);
        if (k && v && k.length <= 60 && v.length <= 200) pushSpec(`${k}: ${v}`);
      }
    }
    const extraSpecSelectors = [
      '[data-testid*="feature"]',
      '[class*="highlight"]',
      '[class*="param"]',
      '[class*="attr"]',
      '[class*="feature"] li',
      '[class*="highlight"] li',
      '[class*="param"] li',
      '[class*="attr"] li',
      '[class*="detail"] li'
    ];
    for (const sel of extraSpecSelectors) {
      if (specs.length >= 45) break;
      const nodes = document.querySelectorAll(sel);
      for (const node of nodes) {
        if (node.closest && node.closest(EXCLUDED_ANCESTOR_SELECTOR)) continue;
        if (node.children && node.children.length === 2) {
          const k = cleanText(node.children[0].textContent).replace(/:$/, "");
          const v = cleanText(node.children[1].textContent);
          if (k && v && k.length <= 60 && v.length <= 200) {
            pushSpec(`${k}: ${v}`);
            continue;
          }
        }
        const listItems = node.querySelectorAll ? Array.from(node.querySelectorAll("li")) : [];
        if (listItems.length > 0) {
          listItems.forEach(li => pushSpec(li.textContent));
        } else if (cleanText(node.textContent).length <= 260) {
          pushSpec(node.textContent);
        }
        if (specs.length >= 45) break;
      }
    }
  }

  if (specs.length < 2) {
    const metaDesc = getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]');
    if (metaDesc) metaDesc.split(/[\r\n;]+|\.\s+/).forEach(pushSpec);
  }

  return {
    sourceUrl: location.href,
    title,
    brand: detectedBrand,
    detectedBrand,
    variant,
    priceAmount,
    priceCurrency,
    isNio,
    images: images.slice(0, 20),
    specs: specs.slice(0, 45),
    _debug: {
      rawDataKeys: debugRawDataKeys,
      hydratedCount: debugHydratedCount,
      scriptCount: debugScriptCount,
      domKwcdnCount: debugDomKwcdnCount,
      excludedCount: debugExcludedCount,
      cutoffTop: Number.isFinite(excludedCutoffTop) ? Math.round(excludedCutoffTop) : null,
      finalCount: Math.min(images.length, 20)
    }
  };
}
