/* Cliente REST de Firestore para Extensión de Chrome (Cero dependencias) */

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCzoNf4_dMiwcb_H9Ob_kQ-bvRCn97Pyig",
  projectId: "lain-wired-club"
};

const BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents`;
const ALLOWED_COLLECTIONS = new Set(["rewards_catalog", "dev_rewards_catalog"]);

function assertAllowedCollection(col) {
  const resolved = col || "rewards_catalog";
  if (!ALLOWED_COLLECTIONS.has(resolved)) {
    throw new Error(`Colección no permitida: ${resolved}`);
  }
  return resolved;
}

/**
 * Convierte un valor de Firestore REST a un valor primitivo JS.
 */
function parseFirestoreValue(valObj) {
  if (!valObj) return null;
  if ("stringValue" in valObj) return valObj.stringValue;
  if ("integerValue" in valObj) return parseInt(valObj.integerValue, 10);
  if ("doubleValue" in valObj) return parseFloat(valObj.doubleValue);
  if ("booleanValue" in valObj) return valObj.booleanValue;
  if ("timestampValue" in valObj) return valObj.timestampValue;
  if ("nullValue" in valObj) return null;
  if ("arrayValue" in valObj) {
    const values = valObj.arrayValue.values || [];
    return values.map(parseFirestoreValue);
  }
  if ("mapValue" in valObj) {
    const fields = valObj.mapValue.fields || {};
    const res = {};
    for (const [k, v] of Object.entries(fields)) {
      res[k] = parseFirestoreValue(v);
    }
    return res;
  }
  return null;
}

/**
 * Detecta y elimina parámetros de miniaturas/compresión de proveedores (Temu/KWCDN, AliExpress, Amazon, Shopify)
 * para descargar la imagen master original en máxima resolución HD.
 */
export function upgradeImageUrlToMasterHd(url) {
  if (!url || typeof url !== "string") return url;
  let clean = url.trim();

  // 1. AliExpress / AliCDN: Sc3196318bbde40d19e0f230c1e61a725b.jpg_220x220q75.jpg_.avif -> .jpg (master 1000px+)
  if (clean.includes("aliexpress") || clean.includes("alicdn.com")) {
    clean = clean.replace(/_\d+x\d+[^?#]*(\.avif|\.webp|\.jpg)?/gi, "");
    clean = clean.replace(/\.jpg_\.(avif|webp)$/i, ".jpg").replace(/\.png_\.(avif|webp)$/i, ".png");
  }

  // 2. Temu / KWCDN: descartar assets decorativos (aimg/commimg/material-put/aftersales) y pedir master HD
  if (/(?:aimg|commimg)\.kwcdn\.com|\/(?:upload_aimg|upload_commimg|material-put|aftersales)\//i.test(clean)) {
    return "";
  }
  if (clean.includes("kwcdn.com")) {
    clean = clean.replace(/[?&](?:imageView2|imageMogr2|x-oss-process).*$/i, "");
    if (clean.includes("kwcdn.com/product/")) {
      clean = clean.replace(/\?.*$/, "");
    }
  }

  // 3. Amazon: ._AC_SL1500_.jpg / ._AC_US40_.jpg -> ._AC_SL1500_.jpg
  if (clean.includes("media-amazon.com") || clean.includes("images-amazon.com")) {
    clean = clean.replace(/\._[A-Z0-9_,]+_\./i, "._AC_SL1500_.");
  }

  // 4. Shopify / Marvo / Tiendas ecommerce: quitar sufijos de thumbnail (_small, _thumb, &width=...)
  if (clean.includes("cdn/shop") || clean.includes("cdn.shopify.com")) {
    clean = clean.replace(/_(?:pico|icon|thumb|small|compact|medium|large|grande|1024x1024|2048x2048)(\.[a-z]+)/gi, "$1");
    clean = clean.replace(/[?&]width=\d+/gi, "");
  }

  return clean;
}

/**
 * Obtiene todos los productos del catálogo web consultando la colección activa.
 * Entorno Producción: 'rewards_catalog'
 * Entorno Pruebas/Sandbox: 'dev_rewards_catalog'
 */
export async function getWebProducts(targetCollection = "rewards_catalog") {
  const col = assertAllowedCollection(targetCollection);
  let documents = [];
  let pageToken = "";
  try {
    do {
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
      const url = `${BASE_URL}/${col}?key=${FIREBASE_CONFIG.apiKey}&pageSize=300${pageParam}`;
      const res = await fetch(url);
      if (!res.ok) {
        console.warn(`[Haibane Sync] Colección ${col} respondió con estado ${res.status}`);
        break;
      }
      const data = await res.json();
      const docs = data.documents || [];
      documents.push(...docs);
      pageToken = data.nextPageToken || "";
    } while (pageToken);

    return documents.map(doc => {
      const docId = doc.name.split("/").pop();
      const fields = doc.fields || {};
      const parsed = { id: docId, _collection: col };
      for (const [k, v] of Object.entries(fields)) {
        parsed[k] = parseFirestoreValue(v);
      }
      if (parsed.priceUsd === undefined) {
        if (parsed.price_usd !== undefined) {
          parsed.priceUsd = Number(parsed.price_usd);
        } else if (parsed.cashToPayUsd !== undefined || parsed.maxDiscountUsd !== undefined) {
          parsed.priceUsd = Number(((Number(parsed.cashToPayUsd) || 0) + (Number(parsed.maxDiscountUsd) || 0)).toFixed(2));
        } else if (parsed.priceNio !== undefined || parsed.price_nio !== undefined) {
          parsed.priceUsd = Number(((Number(parsed.priceNio || parsed.price_nio) || 0) / 37.0).toFixed(2));
        } else {
          parsed.priceUsd = 0;
        }
      }
      if (parsed.priceNio === undefined) {
        if (parsed.price_nio !== undefined) {
          parsed.priceNio = Number(parsed.price_nio);
        } else if (parsed.priceUsd) {
          parsed.priceNio = Math.round(parsed.priceUsd * 37.0);
        } else {
          parsed.priceNio = 0;
        }
      }
      if (parsed.imageUrl) parsed.imageUrl = upgradeImageUrlToMasterHd(parsed.imageUrl);
      if (parsed.image) parsed.image = upgradeImageUrlToMasterHd(parsed.image);
      if (Array.isArray(parsed.images)) parsed.images = parsed.images.map(upgradeImageUrlToMasterHd);
      if (parsed.comboData && Array.isArray(parsed.comboData.items)) {
        parsed.comboData.items = parsed.comboData.items.map(it => (it && it.imageUrl ? { ...it, imageUrl: upgradeImageUrlToMasterHd(it.imageUrl) } : it));
        if (parsed.comboData.items.length >= 2 && !parsed.dissolvedFromCombo && parsed.rewardType !== "INCOMING" && parsed.status !== "INCOMING") {
          parsed.rewardType = "COMBO";
          parsed.reward_type = "COMBO";
        }
      }
      return parsed;
    });
  } catch (err) {
    console.warn(`[Haibane Sync] Error consultando colección ${col}:`, err);
    return [];
  }
}

/**
 * Obtiene un producto individual por ID buscando en la colección activa.
 */
export async function getProductById(productId, targetCollection = "rewards_catalog") {
  const col = assertAllowedCollection(targetCollection);
  const url = `${BASE_URL}/${col}/${productId}?key=${FIREBASE_CONFIG.apiKey}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const doc = await res.json();
    const docId = doc.name.split("/").pop();
    const fields = doc.fields || {};
    const parsed = { id: docId, _collection: col };
    for (const [k, v] of Object.entries(fields)) {
      parsed[k] = parseFirestoreValue(v);
    }
    if (parsed.priceUsd === undefined) {
      if (parsed.price_usd !== undefined) {
        parsed.priceUsd = Number(parsed.price_usd);
      } else if (parsed.cashToPayUsd !== undefined || parsed.maxDiscountUsd !== undefined) {
        parsed.priceUsd = Number(((Number(parsed.cashToPayUsd) || 0) + (Number(parsed.maxDiscountUsd) || 0)).toFixed(2));
      } else if (parsed.priceNio !== undefined || parsed.price_nio !== undefined) {
        parsed.priceUsd = Number(((Number(parsed.priceNio || parsed.price_nio) || 0) / 37.0).toFixed(2));
      } else {
        parsed.priceUsd = 0;
      }
    }
    if (parsed.priceNio === undefined) {
      if (parsed.price_nio !== undefined) {
        parsed.priceNio = Number(parsed.price_nio);
      } else if (parsed.priceUsd) {
        parsed.priceNio = Math.round(parsed.priceUsd * 37.0);
      } else {
        parsed.priceNio = 0;
      }
    }
    if (parsed.imageUrl) parsed.imageUrl = upgradeImageUrlToMasterHd(parsed.imageUrl);
    if (parsed.image) parsed.image = upgradeImageUrlToMasterHd(parsed.image);
    if (Array.isArray(parsed.images)) parsed.images = parsed.images.map(upgradeImageUrlToMasterHd);
    if (parsed.comboData && Array.isArray(parsed.comboData.items)) {
      parsed.comboData.items = parsed.comboData.items.map(it => (it && it.imageUrl ? { ...it, imageUrl: upgradeImageUrlToMasterHd(it.imageUrl) } : it));
      if (parsed.comboData.items.length >= 2 && !parsed.dissolvedFromCombo && parsed.rewardType !== "INCOMING" && parsed.status !== "INCOMING") {
        parsed.rewardType = "COMBO";
        parsed.reward_type = "COMBO";
      }
    }
    return parsed;
  } catch (err) {
    console.warn(`[Haibane Sync] Error buscando producto ${productId} en ${col}:`, err);
    return null;
  }
}

/**
 * Enlaza un producto web existente con su publicación gemela en Facebook.
 */
export async function linkProductToFacebook(productId, fbListingId, fbUrl = null, collection = "rewards_catalog") {
  const options = arguments[4] || {};
  const targetCol = assertAllowedCollection(collection);
  const updateRelistDate = Boolean(options && options.updateRelistDate);
  const maskParams = [
    "updateMask.fieldPaths=facebookListingId",
    "updateMask.fieldPaths=facebook_listing_id",
    "updateMask.fieldPaths=fbUrl",
    "updateMask.fieldPaths=syncStatus",
    "updateMask.fieldPaths=syncSource",
    "updateMask.fieldPaths=lastSyncedAt"
  ];
  if (updateRelistDate) {
    maskParams.push("updateMask.fieldPaths=lastRelistedAt");
  }
  const url = `${BASE_URL}/${targetCol}/${productId}?${maskParams.join("&")}&key=${FIREBASE_CONFIG.apiKey}`;
  const now = new Date().toISOString();
  const fields = {
    facebookListingId: { stringValue: String(fbListingId) },
    facebook_listing_id: { stringValue: String(fbListingId) },
    fbUrl: { stringValue: fbUrl || `https://www.facebook.com/marketplace/item/${fbListingId}/` },
    syncStatus: { stringValue: updateRelistDate ? "RELISTED_TWIN" : "SYNCED_TWIN" },
    syncSource: { stringValue: updateRelistDate ? "haibane_relist" : "twin_matcher" },
    lastSyncedAt: { timestampValue: now }
  };
  if (updateRelistDate) {
    fields.lastRelistedAt = { timestampValue: now };
  }

  try {
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HTTP ${res.status} en [${targetCol}]: ${errText}`);
    }
    console.log(`✓ Enlace Gemelo exitoso en [${targetCol}]: Producto ${productId} vinculado a FB #${fbListingId}`);
    return await res.json();
  } catch (err) {
    console.error(`[Haibane Sync] Error al enlazar producto en ${targetCol}:`, err);
    throw err;
  }
}


/**
 * Actualiza el precio bimoneda (USD / NIO) y desglose de descuento de un producto en Firestore.
 * @param {string} productId ID del documento en Firestore
 * @param {number} newPriceUsd Nuevo precio en USD
 * @param {number|null} newPriceNio Nuevo precio en NIO
 * @param {string|null} fbListingId ID de la publicación en Facebook
 * @param {number} maxDiscountPct Porcentaje de descuento tope (default 10%)
 * @param {string} collection Nombre de la colección ('rewards_catalog' o 'dev_rewards_catalog')
 */
// export async function updateProductPriceFromFacebook(productId, newPriceUsd, fbListingId = null, collection = "rewards_catalog")
export async function updateProductPriceFromFacebook(productId, newPriceUsd, newPriceNio = null, fbListingId = null, maxDiscountPct = 10, collection = "rewards_catalog", rewardType = null) {
  // Compatibilidad con firma clásica (productId, newPriceUsd, fbListingId, collection)
  if (typeof newPriceNio === "string" && (typeof fbListingId === "string" || fbListingId === null) && maxDiscountPct === 10 && collection === "rewards_catalog") {
    collection = fbListingId || "rewards_catalog";
    fbListingId = newPriceNio;
    newPriceNio = null;
  }
  const targetCol = assertAllowedCollection(collection);
  const numUsd = Number(Number(newPriceUsd).toFixed(2));
  const numNio = (newPriceNio !== null && newPriceNio !== undefined && Number(newPriceNio) > 0)
    ? Math.round(Number(newPriceNio))
    : Math.round(numUsd * 37.0);
  const pct = (maxDiscountPct !== null && maxDiscountPct !== undefined && !isNaN(Number(maxDiscountPct))) ? Number(maxDiscountPct) : 10;
  const maxDiscUsd = pct > 0 ? Number((numUsd * (pct / 100)).toFixed(2)) : 0;
  const cashDueUsd = Number((numUsd - maxDiscUsd).toFixed(2));
  const ptsCost = pct > 0 ? Math.max(10, Math.round(maxDiscUsd * 50)) : 0;
  const now = new Date().toISOString();

  // Preservar estado COMBO: nunca degradar un combo a PARTIAL_DISCOUNT al sincronizar precio
  let resolvedRewardType = rewardType === "COMBO" ? "COMBO" : null;
  if (!resolvedRewardType) {
    const existing = await getProductById(productId, targetCol).catch(() => null);
    const hasComboItems = existing && existing.comboData && Array.isArray(existing.comboData.items) && existing.comboData.items.length >= 2;
    if (existing && (existing.rewardType === "COMBO" || existing.reward_type === "COMBO" || (hasComboItems && !existing.dissolvedFromCombo))) {
      resolvedRewardType = "COMBO";
    } else {
      resolvedRewardType = "PARTIAL_DISCOUNT";
    }
  }

  const maskParams = [
    "updateMask.fieldPaths=priceUsd",
    "updateMask.fieldPaths=price_usd",
    "updateMask.fieldPaths=priceNio",
    "updateMask.fieldPaths=price_nio",
    "updateMask.fieldPaths=rewardType",
    "updateMask.fieldPaths=reward_type",
    "updateMask.fieldPaths=maxDiscountPct",
    "updateMask.fieldPaths=max_discount_pct",
    "updateMask.fieldPaths=maxDiscountUsd",
    "updateMask.fieldPaths=max_discount_usd",
    "updateMask.fieldPaths=cashToPayUsd",
    "updateMask.fieldPaths=cash_to_pay_usd",
    "updateMask.fieldPaths=pointsCost",
    "updateMask.fieldPaths=points_cost",
    "updateMask.fieldPaths=status",
    "updateMask.fieldPaths=syncSource",
    "updateMask.fieldPaths=lastSyncedAt"
  ];
  if (fbListingId) {
    maskParams.push("updateMask.fieldPaths=facebookListingId");
    maskParams.push("updateMask.fieldPaths=facebook_listing_id");
  }

  const url = `${BASE_URL}/${targetCol}/${productId}?${maskParams.join("&")}&key=${FIREBASE_CONFIG.apiKey}`;

  const fields = {
    priceUsd: { doubleValue: numUsd },
    price_usd: { doubleValue: numUsd },
    priceNio: { integerValue: String(numNio) },
    price_nio: { integerValue: String(numNio) },
    rewardType: { stringValue: resolvedRewardType },
    reward_type: { stringValue: resolvedRewardType },
    maxDiscountPct: { integerValue: String(pct) },
    max_discount_pct: { integerValue: String(pct) },
    maxDiscountUsd: { doubleValue: maxDiscUsd },
    max_discount_usd: { doubleValue: maxDiscUsd },
    cashToPayUsd: { doubleValue: cashDueUsd },
    cash_to_pay_usd: { doubleValue: cashDueUsd },
    pointsCost: { integerValue: String(ptsCost) },
    points_cost: { integerValue: String(ptsCost) },
    status: { stringValue: "ACTIVE" },
    syncSource: { stringValue: "facebook" },
    lastSyncedAt: { timestampValue: now }
  };
  if (fbListingId) {
    fields.facebookListingId = { stringValue: String(fbListingId) };
    fields.facebook_listing_id = { stringValue: String(fbListingId) };
  }

  try {
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HTTP ${res.status} en [${targetCol}]: ${errText}`);
    }
    const updated = await res.json();
    console.log(`✓ Firestore actualizado desde Facebook [${targetCol}]: Producto ${productId} -> $${numUsd} USD / C$ ${numNio} NIO`);
    return updated;
  } catch (err) {
    console.error(`Fallo actualizando producto en [${targetCol}]:`, err);
    throw err;
  }
}

/**
 * Marca un producto como SOLD_OUT en Firestore (activa caducidad visual a 12h)
 */
export async function markProductSoldFromFacebook(productId, collection = "rewards_catalog") {
  const targetCol = assertAllowedCollection(collection);
  const maskParams = [
    "updateMask.fieldPaths=status",
    "updateMask.fieldPaths=stock",
    "updateMask.fieldPaths=soldOutAt",
    "updateMask.fieldPaths=sold_out_at",
    "updateMask.fieldPaths=soldOutReason",
    "updateMask.fieldPaths=syncSource",
    "updateMask.fieldPaths=lastSyncedAt"
  ];
  const url = `${BASE_URL}/${targetCol}/${productId}?${maskParams.join("&")}&key=${FIREBASE_CONFIG.apiKey}`;
  const now = new Date().toISOString();
  const fields = {
    status: { stringValue: "SOLD_OUT" },
    stock: { integerValue: "0" },
    soldOutAt: { timestampValue: now },
    sold_out_at: { timestampValue: now },
    soldOutReason: { stringValue: "Vendido en Facebook Marketplace" },
    syncSource: { stringValue: "facebook_extension_sold" },
    lastSyncedAt: { timestampValue: now }
  };

  try {
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HTTP ${res.status} en [${targetCol}]: ${errText}`);
    }
    console.log(`✓ Producto ${productId} marcado como SOLD_OUT en [${targetCol}] (regla 12h iniciada).`);
    return true;
  } catch (err) {
    console.error("Fallo marcando producto como vendido:", err);
    throw err;
  }
}

/**
 * Reactiva un producto como ACTIVE en Firestore si está disponible en Facebook
 */
export async function reactivateProductInFirestore(productId, collection = "rewards_catalog") {
  const targetCol = assertAllowedCollection(collection);
  const maskParams = [
    "updateMask.fieldPaths=status",
    "updateMask.fieldPaths=stock",
    "updateMask.fieldPaths=soldOutReason",
    "updateMask.fieldPaths=syncSource",
    "updateMask.fieldPaths=lastSyncedAt"
  ];
  const url = `${BASE_URL}/${targetCol}/${productId}?${maskParams.join("&")}&key=${FIREBASE_CONFIG.apiKey}`;
  const now = new Date().toISOString();
  const fields = {
    status: { stringValue: "ACTIVE" },
    stock: { integerValue: "1" },
    soldOutReason: { stringValue: "" },
    syncSource: { stringValue: "facebook_extension_reactivated" },
    lastSyncedAt: { timestampValue: now }
  };

  try {
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields })
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HTTP ${res.status} en [${targetCol}]: ${errText}`);
    }
    console.log(`✓ Producto ${productId} reactivado como ACTIVE en [${targetCol}].`);
    return true;
  } catch (err) {
    console.error("Fallo reactivando producto como activo:", err);
    throw err;
  }
}

/**
 * Crea o actualiza un borrador importado desde tienda web (AliExpress/Temu/etc.)
 * Usa status PENDING_APPROVAL para mantenerse oculto de clientes incluso en clientes cacheados.
 */
export async function saveStoreDraft(draftData, targetCollection = "rewards_catalog") {
  const col = assertAllowedCollection(targetCollection);
  const docId = String(draftData?.id || ("DRAFT-" + Math.random().toString(36).substring(2, 8).toUpperCase()));
  const priceUsd = Math.max(0, Math.min(1000000, Number(Number(draftData?.priceUsd || 0).toFixed(2))));
  const priceNio = Math.max(0, Math.round(Number(draftData?.priceNio || (priceUsd * 37.0))));
  const sourcePriceUsd = Math.max(0, Math.min(1000000, Number(Number(draftData?.sourcePriceUsd || 0).toFixed(2))));
  const sourcePriceNio = Math.max(0, Math.round(Number(draftData?.sourcePriceNio || (sourcePriceUsd * 37.0))));
  const purchasePriceUsd = Math.max(0, Math.min(1000000, Number(Number(draftData?.purchasePriceUsd || 0).toFixed(2))));
  const images = [];
  const seenDraftImgs = new Set();
  if (Array.isArray(draftData?.images)) {
    for (const rawUrl of draftData.images) {
      if (typeof rawUrl !== "string" || !/^https?:\/\//i.test(rawUrl.trim())) continue;
      const upgraded = upgradeImageUrlToMasterHd(rawUrl.trim());
      if (!upgraded || seenDraftImgs.has(upgraded)) continue;
      seenDraftImgs.add(upgraded);
      images.push(upgraded);
      if (images.length >= 20) break;
    }
  }
  const now = new Date().toISOString();
  const title = String(draftData?.title || "Borrador de tienda").slice(0, 200);
  const desc = String(draftData?.description || "").slice(0, 4000);
  const rawDesc = String(draftData?.rawDescription || desc).slice(0, 4000);
  const detectedBrand = String(draftData?.detectedBrand || draftData?.brand || "").trim().slice(0, 80);
  const variant = String(draftData?.variant || "").trim().slice(0, 120);
  const category = String(draftData?.category || "").trim().slice(0, 80);
  const optionalProductName = String(draftData?.optionalProductName || draftData?.productName || "").trim().slice(0, 200);
  const rawTags = Array.isArray(draftData?.seoTags)
    ? draftData.seoTags
    : (Array.isArray(draftData?.tags) ? draftData.tags : []);
  const seoTags = rawTags
    .map(t => String(t || "").toLowerCase().trim())
    .filter(Boolean)
    .slice(0, 20);
  const rawExtras = Array.isArray(draftData?.extrasList)
    ? draftData.extrasList
    : (Array.isArray(draftData?.extras_lista) ? draftData.extras_lista : []);
  const seenExtrasFb = new Set();
  const extrasList = [];
  for (const x of rawExtras) {
    const clean = String(x || "").trim().replace(/\.+$/g, "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
    if (seenExtrasFb.has(key)) continue;
    seenExtrasFb.add(key);
    extrasList.push(clean);
    if (extrasList.length >= 25) break;
  }

  const rawComboItems = Array.isArray(draftData?.comboData?.items) ? draftData.comboData.items : [];
  const isCombo = draftData?.rewardType === "COMBO" && rawComboItems.length >= 2;
  const rewardType = isCombo ? "COMBO" : "PARTIAL_DISCOUNT";
  const normalizedComboItems = isCombo
    ? rawComboItems.map((it, idx) => {
        const itPrice = Math.max(0, Number(Number(it?.priceUsd || 0).toFixed(2)));
        const itSourcePrice = Math.max(0, Number(Number(it?.sourcePriceUsd || 0).toFixed(2)));
        const itResidual = Math.max(0, Number(Number(it?.residualPriceUsd ?? itPrice).toFixed(2)));
        const itDiscPct = Math.max(0, Math.min(100, Math.round(Number(it?.residualDiscountPct ?? it?.residualMaxDiscountPct ?? 0))));
        return {
          id: String(it?.id || `item-${idx + 1}`).slice(0, 80),
          title: String(it?.title || `Producto ${idx + 1}`).slice(0, 200),
          priceUsd: itPrice,
          sourcePriceUsd: itSourcePrice,
          residualPriceUsd: itResidual,
          residualDiscountPct: itDiscPct,
          residualMaxDiscountPct: itDiscPct,
          imageUrl: String(it?.imageUrl || "").slice(0, 1000),
          description: String(it?.description || "").slice(0, 4000),
          brand: String(it?.brand || it?.detectedBrand || "").slice(0, 80),
          variant: String(it?.variant || "").slice(0, 120)
        };
      })
    : [];

  const fields = {
    id: { stringValue: docId },
    reward_id: { stringValue: docId },
    title: { stringValue: title },
    description: { stringValue: desc },
    rawDescription: { stringValue: rawDesc },
    raw_description: { stringValue: rawDesc },
    status: { stringValue: "PENDING_APPROVAL" },
    isDraft: { booleanValue: true },
    draftSource: { stringValue: String(draftData?.draftSource || "web_store").slice(0, 64) },
    sourceUrl: { stringValue: String(draftData?.sourceUrl || "").slice(0, 1000) },
    rewardType: { stringValue: rewardType },
    reward_type: { stringValue: rewardType },
    isCombo: { booleanValue: isCombo },
    priceUsd: { doubleValue: priceUsd },
    price_usd: { doubleValue: priceUsd },
    priceNio: { integerValue: String(priceNio) },
    price_nio: { integerValue: String(priceNio) },
    sourcePriceUsd: { doubleValue: sourcePriceUsd },
    sourcePriceNio: { integerValue: String(sourcePriceNio) },
    purchasePriceUsd: { doubleValue: purchasePriceUsd },
    maxDiscountPct: { integerValue: String(Math.max(0, Math.min(100, Math.round(Number(draftData?.maxDiscountPct || 0))))) },
    max_discount_pct: { integerValue: String(Math.max(0, Math.min(100, Math.round(Number(draftData?.maxDiscountPct || 0))))) },
    maxDiscountUsd: { doubleValue: 0 },
    max_discount_usd: { doubleValue: 0 },
    cashToPayUsd: { doubleValue: priceUsd },
    cash_to_pay_usd: { doubleValue: priceUsd },
    pointsCost: { integerValue: "0" },
    points_cost: { integerValue: "0" },
    stock: { integerValue: String(Math.max(0, Math.round(Number(draftData?.stock ?? 1)))) },
    initialStock: { integerValue: String(Math.max(1, Math.round(Number(draftData?.initialStock ?? 1)))) },
    isUnique: { booleanValue: true },
    imageUrl: { stringValue: images[0] || "" },
    image_url: { stringValue: images[0] || "" },
    images: {
      arrayValue: {
        values: images.map(u => ({ stringValue: u }))
      }
    },
    syncSource: { stringValue: "extension_store_draft" },
    createdAt: { timestampValue: draftData?.createdAt || now },
    updatedAt: { timestampValue: now },
    updated_at: { timestampValue: now }
  };

  if (detectedBrand) {
    fields.brand = { stringValue: detectedBrand };
    fields.detectedBrand = { stringValue: detectedBrand };
  }
  if (variant) {
    fields.variant = { stringValue: variant };
  }
  if (category) {
    fields.category = { stringValue: category };
  }
  if (optionalProductName) {
    fields.optionalProductName = { stringValue: optionalProductName };
  }
  if (seoTags.length > 0) {
    fields.seoTags = { arrayValue: { values: seoTags.map(t => ({ stringValue: t })) } };
    fields.tags = { arrayValue: { values: seoTags.map(t => ({ stringValue: t })) } };
  }
  if (extrasList.length > 0) {
    fields.extrasList = { arrayValue: { values: extrasList.map(x => ({ stringValue: x })) } };
  }
  if (isCombo) {
    const comboMapFields = {
      promoPriceUsd: { doubleValue: Number(Number(draftData?.comboData?.promoPriceUsd || priceUsd).toFixed(2)) },
      maxDiscountPct: { integerValue: String(Math.max(0, Math.min(100, Math.round(Number(draftData?.comboData?.maxDiscountPct ?? draftData?.maxDiscountPct ?? 0))))) },
      items: {
        arrayValue: {
          values: normalizedComboItems.map(it => ({
            mapValue: {
              fields: {
                id: { stringValue: it.id },
                title: { stringValue: it.title },
                priceUsd: { doubleValue: it.priceUsd },
                sourcePriceUsd: { doubleValue: it.sourcePriceUsd },
                residualPriceUsd: { doubleValue: it.residualPriceUsd },
                residualDiscountPct: { integerValue: String(it.residualDiscountPct) },
                residualMaxDiscountPct: { integerValue: String(it.residualMaxDiscountPct) },
                imageUrl: { stringValue: it.imageUrl },
                description: { stringValue: it.description },
                brand: { stringValue: it.brand },
                variant: { stringValue: it.variant }
              }
            }
          }))
        }
      }
    };
    fields.comboData = { mapValue: { fields: comboMapFields } };
    fields.combo_data = { mapValue: { fields: comboMapFields } };
  }

  const url = `${BASE_URL}/${col}/${encodeURIComponent(docId)}?key=${FIREBASE_CONFIG.apiKey}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields })
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`HTTP ${res.status} en [${col}]: ${errText}`);
  }
  const comboData = isCombo
    ? {
        promoPriceUsd: Number(Number(draftData?.comboData?.promoPriceUsd || priceUsd).toFixed(2)),
        maxDiscountPct: Math.max(0, Math.min(100, Math.round(Number(draftData?.comboData?.maxDiscountPct ?? draftData?.maxDiscountPct ?? 0)))),
        items: normalizedComboItems
      }
    : null;
  const { _debug: _ignoredDebug, ...cleanDraftData } = draftData || {};
  return {
    id: docId,
    collection: col,
    ...cleanDraftData,
    rewardType,
    isCombo,
    comboData,
    brand: detectedBrand,
    detectedBrand,
    variant,
    ...(optionalProductName ? { optionalProductName } : {}),
    ...(seoTags.length > 0 ? { seoTags, tags: seoTags } : {}),
    ...(extrasList.length > 0 ? { extrasList } : {}),
    images,
    imageUrl: images[0] || "",
    priceUsd,
    priceNio
  };
}

