/* Content Script inyectado en Facebook Marketplace (Haibane Sync Engine) */
console.log("✦ Haibane Marketplace Sync activo en la pestaña.");

function isExtensionValid() {
  try {
    return typeof chrome !== "undefined" && chrome !== null && Boolean(chrome.runtime && chrome.runtime.id);
  } catch {
    return false;
  }
}

function safeSendMessage(message, callback) {
  try {
    if (!isExtensionValid()) {
      if (typeof callback === "function") {
        callback({ success: false, error: "Contexto de extensión no disponible" });
      }
      return;
    }
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime?.lastError;
      if (err) {
        console.warn("[Haibane Sync] safeSendMessage lastError:", err.message);
        if (typeof callback === "function") {
          callback({ success: false, error: err.message || "Fallo de conexión" });
        }
        return;
      }
      if (typeof callback === "function") {
        callback(response !== undefined ? response : { success: false, error: "Respuesta vacía del Service Worker" });
      }
    });
  } catch (e) {
    console.warn("[Haibane Sync] safeSendMessage excepción:", e?.message);
    if (typeof callback === "function") {
      callback({ success: false, error: e?.message || "Excepción de conexión" });
    }
  }
}

/**
 * Envía un mensaje con temporizador de seguridad de 5000ms mediante Promise.race
 * garantizando que ninguna llamada de red colgada bloquee el bucle de sincronización.
 */
function safeSendMessageWithTimeout(message, timeoutMs = 5000) {
  let timerId;
  const messagePromise = new Promise((resolve) => {
    safeSendMessage(message, resolve);
  });
  const timeoutPromise = new Promise((resolve) => {
    timerId = setTimeout(() => {
      console.warn(`[Haibane Sync] Timeout de seguridad (${timeoutMs}ms) excedido para acción:`, message?.action);
      resolve({ success: false, error: `Timeout de conexión (${timeoutMs}ms)` });
    }, timeoutMs);
  });

  return Promise.race([messagePromise, timeoutPromise]).finally(() => {
    clearTimeout(timerId);
  });
}

let cachedWebProducts = [];
let activeSyncEnv = "PROD";
let activeSyncCollection = "rewards_catalog";
let extensionPowerEnabled = false;
let urlWatcherInterval = null;
let activeWidgetResizeHandler = null;

function teardownHaibaneUIAndTimers() {
  if (activeGroupSharingObserver) {
    activeGroupSharingObserver.disconnect();
    activeGroupSharingObserver = null;
  }
  if (urlWatcherInterval) {
    clearInterval(urlWatcherInterval);
    urlWatcherInterval = null;
  }
  if (activeWidgetResizeHandler && typeof window !== "undefined") {
    window.removeEventListener("resize", activeWidgetResizeHandler);
    activeWidgetResizeHandler = null;
  }
  [
    "haibane-sync-widget",
    "haibane-sync-pill",
    "haibane-floating-toast",
    "haibane-publish-hud",
    "haibane-group-sharer-banner"
  ].forEach((id) => {
    document.getElementById(id)?.remove();
  });
}

// Helper para React Controlled Inputs
function setNativeInputValue(element, value) {
  if (!element) return;
  const valueSetter = Object.getOwnPropertyDescriptor(element, 'value')?.set;
  const prototype = Object.getPrototypeOf(element);
  const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;

  if (prototypeValueSetter && valueSetter !== prototypeValueSetter) {
    prototypeValueSetter.call(element, value);
  } else if (valueSetter) {
    valueSetter.call(element, value);
  } else {
    element.value = value;
  }
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * Normaliza cadenas de texto para comparar títulos de productos
 */
function normalizeTitle(str) {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS = new Set([
  "para", "con", "del", "las", "los", "una", "uno", "por", "que", "nuevo", "nueva",
  "caja", "en", "de", "el", "la", "y", "o", "un", "edicion", "edition", "original",
  "oficial", "garantia", "retirar", "tienda", "gaming", "gamer", "bestia",
  "sellado", "sellada", "envio", "envios", "gratis", "entrega", "inmediata",
  "juigalpa", "chontales", "managua", "oferta", "super", "ganga", "promo",
  "promocion", "calidad", "remate", "barato", "precio", "disponible", "stock",
  "agotado", "agotada", "temporalmente", "inalambrico", "inalambricos", "inalambrica", "inalambricas",
  "bluetooth", "portatil", "portatiles"
]);

const NON_MODEL_PREFIXES = new Set([
  "lote", "combo", "pack", "paquete", "kit", "set", "caja", "top", "paso", "opcion",
  "parte", "item", "articulo", "numero", "no", "nro", "dia", "dias",
  "mes", "meses", "ano", "anos", "hora", "horas", "cuota", "cuotas",
  "par", "pares", "pieza", "piezas",
  "metros", "metro", "cm", "mm", "dpi", "hz", "gb", "tb", "mah", "teclas", "keys", "botones", "en", "edition", "edicion"
]);

function getDistinctiveTokens(title) {
  const norm = normalizeTitle(title);
  return norm.split(/\s+/).filter(w => (w.length >= 2 || /\d/.test(w)) && !STOPWORDS.has(w));
}

function extractModelCodes(tokens) {
  const models = [];
  if (!Array.isArray(tokens)) return models;

  // 1. Modelos adheridos e invertidos en tokens individuales (ej: x5, k552, t14, 1000xm4, wh1000xm4, s23)
  for (const t of tokens) {
    const m = t.match(/^([a-z0-9]*[a-z]+)(\d+)$/);
    if (m) {
      const prefix = m[1];
      const num = m[2];
      if (!NON_MODEL_PREFIXES.has(prefix) && prefix.length <= 12) {
        models.push({ full: t, prefix, num });
      }
    }
  }

  // 2. Modelos separados por espacio: palabra/letra seguida de número puro (ej: 'flip' + '5', 'iphone' + '15', 's' + '23')
  for (let i = 0; i < tokens.length - 1; i++) {
    const cur = tokens[i];
    const next = tokens[i + 1];
    if (/^[a-z0-9]*[a-z]+$/.test(cur) && /^\d+$/.test(next)) {
      if (!NON_MODEL_PREFIXES.has(cur) && cur.length <= 12) {
        models.push({
          full: cur + next,
          prefix: cur,
          num: next
        });
      }
    }
  }

  return models;
}

/**
 * Calcula similitud léxica y coincidencia semántica de modelo entre dos títulos (0.0 a 1.0)
 */
function computeProductMatchScore(titleA, titleB) {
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
        return 0; // Conflicto de modelo estricto (ej: X5 vs X6, Flip 5 vs Flip 6, XM4 vs XM5)
      }
    }
  }

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);

  // Conflicto explícito de variantes de color (ej: Rojos vs Negros)
  const COLOR_WORDS = new Set(["negro", "negra", "negros", "negras", "blanco", "blanca", "blancos", "blancas", "rojo", "roja", "rojos", "rojas", "azul", "azules", "verde", "verdes", "rosa", "rosado", "morado", "gris", "plateado", "dorado", "amarillo"]);
  const colorsA = tokensA.filter(t => COLOR_WORDS.has(t));
  const colorsB = tokensB.filter(t => COLOR_WORDS.has(t));
  if (colorsA.length > 0 && colorsB.length > 0) {
    const setBColors = new Set(colorsB);
    if (!colorsA.some(c => setBColors.has(c))) {
      return 0; // Conflicto de variante de color estricto
    }
  }

  // Conflicto de tipo Combo vs Accesorio individual
  const COMBO_WORDS = new Set(["combo", "pack", "paquete", "kit"]);
  const isComboA = tokensA.some(t => COMBO_WORDS.has(t));
  const isComboB = tokensB.some(t => COMBO_WORDS.has(t));
  if (isComboA !== isComboB) {
    return 0; // Un combo no se fusiona con un componente individual
  }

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

function computeTitleSimilarity(strA, strB) {
  return computeProductMatchScore(strA, strB);
}

/**
 * Extrae valor numérico real descartando precios tachados y resolviendo miles latinos.
 * Soporta "C$850 C$1.000" -> 850, "C$1.350" -> 1350, "$25.50" -> 25.5, "$1100" -> 1100
 */
function parseMarketplacePrice(text) {
  if (text === null || text === undefined) return null;
  if (typeof text === "number") return Number.isFinite(text) ? text : null;
  const trimmed = String(text).trim();
  if (!trimmed) return null;

  const match = trimmed.match(/(?:C\$|\$|US\$|NIO)?\s*(\d+(?:[.,]\d+)*)/i);
  if (!match || !match[1]) return null;

  const rawNumStr = match[1].trim();
  const isNio = /C\$/i.test(trimmed) || /NIO/i.test(trimmed);

  if (!/[.,]/.test(rawNumStr)) {
    const n = parseInt(rawNumStr, 10);
    return isNaN(n) ? null : n;
  }

  const parts = rawNumStr.split(/[.,]/);
  if (parts.length === 2 && parts[1].length === 3) {
    const val = parseInt(parts[0] + parts[1], 10);
    return isNaN(val) ? null : val;
  }

  if (parts.length > 2) {
    const lastPart = parts[parts.length - 1];
    if (lastPart.length === 3) {
      return parseInt(parts.join(""), 10);
    }
    if (lastPart.length <= 2) {
      const intPart = parts.slice(0, -1).join("");
      return parseFloat(`${intPart}.${lastPart}`);
    }
  }

  if (isNio) {
    const val = parseInt(parts.join(""), 10);
    return isNaN(val) ? null : val;
  }

  if (parts.length === 2 && parts[1].length <= 2) {
    return parseFloat(`${parts[0]}.${parts[1]}`);
  }

  const clean = rawNumStr.replace(/,/g, "");
  const res = parseFloat(clean);
  return isNaN(res) ? null : res;
}

function parsePriceFromText(text) {
  return parseMarketplacePrice(text);
}

/**
 * Consulta la lista de productos del catálogo web desde Firestore
 */
function loadCatalogProducts(callback) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (prods) => {
      if (settled) return;
      settled = true;
      resolve(prods);
    };
    const timer = setTimeout(() => finish(cachedWebProducts), 6000);
    safeSendMessage({ action: "GET_CATALOG_PRODUCTS" }, (response) => {
      clearTimeout(timer);
      if (response && response.success) {
        cachedWebProducts = response.products || [];
        activeSyncEnv = response.env || "PROD";
        activeSyncCollection = response.collection || "rewards_catalog";
        const info = document.getElementById("haibane-sync-info");
        const badge = document.getElementById("haibane-env-badge");
        if (badge) {
          const isProd = activeSyncEnv === "PROD";
          badge.textContent = isProd ? "PROD" : "SANDBOX";
          badge.style.background = isProd ? "rgba(16,185,129,0.2)" : "rgba(245,158,11,0.2)";
          badge.style.color = isProd ? "#34d399" : "#fbbf24";
          badge.style.borderColor = isProd ? "#059669" : "#d97706";
          badge.title = `Conectado a Firestore: ${activeSyncCollection}`;
        }
        if (info) {
          const linkedCount = cachedWebProducts.filter(p => p.facebookListingId).length;
          info.textContent = `[${activeSyncEnv}] ${cachedWebProducts.length} prod. web (${linkedCount} gemelos).`;
        }
        console.log(`✦ [Haibane ${activeSyncEnv}] ${cachedWebProducts.length} productos sincronizados desde ${activeSyncCollection}.`);
        if (typeof callback === "function") callback(cachedWebProducts);
      }
      finish(cachedWebProducts);
    });
  });
}

/**
 * Extrae de forma exhaustiva las publicaciones visibles en /marketplace/you/selling o feeds de Marketplace.
 * Soporta tanto enlaces nativos (/marketplace/item/) como tarjetas visuales de React.
 */
/**
 * Extrae de forma exhaustiva las publicaciones visibles en /marketplace/you/selling o feeds de Marketplace.
 * Soporta tanto la vista de lista completa (todas las publicaciones) como el modal individual.
 */
/**
 * Extrae y normaliza el precio activo de una publicación descartando precios anteriores/tachados.
 */
function extractCleanPrice(rawText) {
  if (!rawText) return "";
  const m = rawText.match(/(?:C\$|\$|US\$|NIO)?\s*\d+(?:[.,]\d+)*/i);
  if (m) {
    return m[0].trim();
  }
  return rawText.trim();
}

function isNoiseLine(line) {
  if (!line) return true;
  const l = line.toLowerCase().trim();
  if (l.length < 3) return true;
  if (l.includes("$") || l.includes("c$") || l.includes("nio")) return true;
  if (/^\d+(\.\d+)?$/.test(l)) return true;
  return (
    l.includes("marcar como") ||
    l.includes("mark as") ||
    l.includes("promocionar") ||
    l.includes("boost") ||
    l.includes("compartir") ||
    l.includes("share") ||
    l.includes("publicado") ||
    l.includes("publicada") ||
    l.includes("publicaciones") ||
    l.includes("publicacion") ||
    l.includes("clics en") ||
    l.includes("activo") ||
    l.includes("disponible") ||
    l.includes("agotado") ||
    l.includes("vendido") ||
    l.includes("revisando") ||
    l.includes("sugerencia") ||
    l.includes("renovar") ||
    l.includes("mensajes") ||
    l.includes("comentarios") ||
    l.includes("estadísticas") ||
    l.includes("estadisticas") ||
    l.includes("editar") ||
    l.includes("eliminar") ||
    l.includes("más información") ||
    l.includes("mas informacion") ||
    l.includes("vendedores") ||
    l.includes("mantén") ||
    l.includes("manten") ||
    l.includes("buscar en") ||
    l.includes("no se publicó") ||
    l.includes("no se publico") ||
    l.includes("parece un duplicado") ||
    l.includes("elimínala y vuelve") ||
    l.includes("eliminala y vuelve") ||
    l.includes("requieren atención") ||
    l.includes("requieren atencion") ||
    l.includes("requiere atención") ||
    l.includes("requiere atencion") ||
    l.includes("necesita atención") ||
    l.includes("necesita atencion") ||
    l.includes("publicación rechazada") ||
    l.includes("publicacion rechazada") ||
    l.includes("delete and try again") ||
    l.includes("looks like a duplicate") ||
    l.includes("wasn't published")
  );
}

function isListingAvailable(textContent, lines) {
  if (!textContent) return false;
  const lower = textContent.toLowerCase();

  // 1. Si el botón dice "marcar como disponible", la publicación actualmente ESTÁ VENDIDA / AGOTADA
  if (lower.includes("marcar como disponible") || lower.includes("mark as available")) {
    return false;
  }

  // 2. Si alguna línea o segmento de estado indica vendido, agotado o pendiente
  const statusRe = /^(vendid[oa]|agotad[oa]|pendiente|borrador|caducad[oa]|sold|out of stock|pending|draft|expired|marcado como vendid[oa]|marcado como agotad[oa]|marcado como pendiente|marked as sold|marked as out of stock|marked as pending)$/i;
  for (const line of lines) {
    const l = line.toLowerCase().trim();
    if (/^(vendid[oa]|agotad[oa]|pendiente|borrador|caducad[oa]|sold|out of stock|pending|draft|expired|marcado como vendid[oa]|marcado como agotad[oa]|marcado como pendiente|marked as sold|marked as out of stock|marked as pending)(\s*·|\s*$)/i.test(l)) {
      return false;
    }
    if (l.includes("·") && l.split("·").some(seg => statusRe.test(seg.trim()))) {
      return false;
    }
    if (l === "vendido fuera de facebook" || l === "vendido en facebook") {
      return false;
    }
  }

  // 3. Confirmar que tenga indicador de disponible/activo o que tenga botón para marcarlo como vendido/agotado o esté en revisión
  const hasAvailableIndicator = lines.some(line => {
    const l = line.toLowerCase().trim();
    return /^(disponible|activo|en stock|in stock|active|available)(\s*·|\s*$)/i.test(l) ||
           l.includes("marcar como agotado") ||
           l.includes("marcar como vendido") ||
           l.includes("mark as sold") ||
           l.includes("mark as out of stock") ||
           l.includes("revisando") ||
           l.includes("en revisión") ||
           l.includes("en revision") ||
           l.includes("under review");
  });

  return hasAvailableIndicator || isListingDuplicateRejected(textContent);
}

/**
 * Determina de forma estricta e infalible si una publicación en Marketplace está VENDIDA.
 * NUNCA clasifica como vendida una publicación que tenga botones de acción ("Marcar como vendido/agotado").
 */
function isListingSold(textContent, lines) {
  if (!textContent) return false;
  const lower = textContent.toLowerCase();

  // Si tiene botones de publicación activa en Marketplace, NO está vendida bajo ninguna circunstancia
  if (
    lower.includes("marcar como vendido") ||
    lower.includes("marcar como agotado") ||
    lower.includes("mark as sold") ||
    lower.includes("mark as out of stock") ||
    lower.includes("marcar como pendiente") ||
    lower.includes("mark as pending")
  ) {
    return false;
  }

  // 1. Si el botón dice "marcar como disponible", significa que YA fue marcada como vendida
  if (lower.includes("marcar como disponible") || lower.includes("mark as available")) {
    return true;
  }

  // 2. Líneas explícitas de estado de venta consumada (descartando botones de acción)
  const soldSegRe = /^(vendid[oa]|agotad[oa]|sold|out of stock|marcado como vendid[oa]|marcado como agotad[oa]|marked as sold|marked as out of stock)$/i;
  for (const line of lines) {
    const l = line.toLowerCase().trim();
    if (/^(vendid[oa]|agotad[oa]|sold|out of stock)(\s*·|\s*$)/i.test(l) && !l.includes("marcar como")) {
      return true;
    }
    if (l.includes("·") && !l.includes("marcar como") && l.split("·").some(seg => soldSegRe.test(seg.trim()))) {
      return true;
    }
    if (l === "vendido fuera de facebook" || l === "vendido en facebook" || l === "marcado como vendido" || l === "marcado como agotado") {
      return true;
    }
  }

  return false;
}


/**
 * Extrae de forma exhaustiva la URL de la imagen real del producto en Facebook Marketplace.
 * Prioriza CDN de Facebook (scontent / fbcdn) y descarta iconos, emojis o avatares.
 */
function extractFacebookProductImageUrl(container, preferredImg = null) {
  const getSrcFromImg = (img) => {
    if (!img) return "";
    if (img.srcset) {
      const candidates = img.srcset.split(",").map(s => s.trim().split(" ")[0]).filter(Boolean);
      if (candidates.length > 0) return candidates[candidates.length - 1];
    }
    return img.currentSrc || img.src || img.getAttribute?.("data-src") || img.getAttribute?.("data-orig-src") || "";
  };

  const isGarbage = (src, alt = "") => {
    if (!src || typeof src !== "string") return true;
    const s = src.toLowerCase();
    const a = (alt || "").toLowerCase();
    if (s.includes("emoji") || s.includes("static.xx") || s.includes("rsrc.php") || s.includes("/rsrc/")) return true;
    if (a.includes("perfil") || a.includes("profile") || a.includes("avatar")) return true;
    return false;
  };

  if (preferredImg) {
    const src = getSrcFromImg(preferredImg);
    if (src && !isGarbage(src, preferredImg.alt)) return src;
  }

  if (!container) return "";

  if (container.tagName === "IMG") {
    const src = getSrcFromImg(container);
    if (src && !isGarbage(src, container.alt)) return src;
  }

  const allImgs = Array.from(container.querySelectorAll("img")).filter(img => {
    const src = getSrcFromImg(img);
    if (isGarbage(src, img.alt)) return false;
    const w = img.offsetWidth || img.naturalWidth || 0;
    const h = img.offsetHeight || img.naturalHeight || 0;
    if (w > 0 && h > 0 && (w < 40 || h < 40)) return false;
    return true;
  });

  if (allImgs.length > 0) {
    const fbCdn = allImgs.filter(img => {
      const s = getSrcFromImg(img);
      return s.includes("scontent") || s.includes("fbcdn.net");
    });
    const pool = fbCdn.length > 0 ? fbCdn : allImgs;
    pool.sort((a, b) => {
      const areaA = (a.offsetWidth || a.naturalWidth || 100) * (a.offsetHeight || a.naturalHeight || 100);
      const areaB = (b.offsetWidth || b.naturalWidth || 100) * (b.offsetHeight || b.naturalHeight || 100);
      return areaB - areaA;
    });
    const best = getSrcFromImg(pool[0]);
    if (best) return best;
  }

  const svgImgs = Array.from(container.querySelectorAll("image"));
  for (const simg of svgImgs) {
    const href = simg.getAttribute("href") || simg.getAttribute("xlink:href") || "";
    if (href && (href.includes("scontent") || href.includes("fbcdn.net")) && !isGarbage(href)) {
      return href;
    }
  }

  const bgEls = Array.from(container.querySelectorAll('[style*="background-image"], [style*="background:"]'));
  for (const el of bgEls) {
    const styleBg = el.style?.backgroundImage || el.style?.background || "";
    const m = styleBg.match(/url\(["']?(https?:\/\/[^"')]+)["']?\)/i);
    if (m && m[1] && (m[1].includes("scontent") || m[1].includes("fbcdn.net")) && !isGarbage(m[1])) {
      return m[1];
    }
  }

  return "";
}

function isDragMovement(dx, dy, threshold = 5) {
  return Math.hypot(Number(dx) || 0, Number(dy) || 0) > threshold;
}

function clampWidgetPosition(x, y, elWidth, elHeight, viewportW, viewportH, margin = 8) {
  const w = Number(elWidth) || 40;
  const h = Number(elHeight) || 40;
  const vw = Number(viewportW) || 1280;
  const vh = Number(viewportH) || 720;
  const maxX = Math.max(margin, vw - w - margin);
  const maxY = Math.max(margin, vh - h - margin);
  return {
    x: Math.min(Math.max(margin, Number(x) || 0), maxX),
    y: Math.min(Math.max(margin, Number(y) || 0), maxY)
  };
}

function isListingPending(textContent, lines = []) {
  if (!textContent) return false;
  const safeLines = Array.isArray(lines) && lines.length > 0
    ? lines
    : String(textContent).split("\n").map(l => l.trim()).filter(Boolean);
  const pendingSegRe = /^(pendiente|pending|marcado como pendiente|marked as pending)$/i;
  for (const line of safeLines) {
    const l = line.toLowerCase().trim();
    if (l.includes("marcar como pendiente") || l.includes("mark as pending")) continue;
    if (/^(pendiente|pending|marcado como pendiente|marked as pending)(\s*·|\s*$)/i.test(l)) {
      return true;
    }
    if (l.includes("·") && l.split("·").some(seg => pendingSegRe.test(seg.trim()))) {
      return true;
    }
  }
  return false;
}

function isListingDuplicateRejected(textContent) {
  return /no\s+se\s+public[oó]\s+porque\s+parece\s+un\s+duplicado|parece\s+un\s+duplicado|elim[ií]nala\s+y\s+vuelve\s+a\s+intentarlo|looks\s+like\s+a\s+duplicate|wasn't\s+published.*duplicate/i.test(String(textContent || ""));
}

function parseMarketplaceListingMeta(textContent, lines = [], now = new Date()) {
  const rawText = String(textContent || "")
    .replace(/[\u200e\u200f\u200b\ufeff]/g, "")
    .replace(/\u00a0/g, " ");
  const safeLines = Array.isArray(lines) && lines.length > 0
    ? lines.map(l => String(l || "").replace(/[\u200e\u200f\u200b\ufeff]/g, "").replace(/\u00a0/g, " ").trim()).filter(Boolean)
    : rawText.split("\n").map(l => l.trim()).filter(Boolean);

  const isDuplicateRejected = isListingDuplicateRejected(rawText);
  const listingStatus = isListingSold(rawText, safeLines)
    ? "Agotado"
    : (isListingPending(rawText, safeLines) ? "Pendiente" : "Disponible");

  let clicksCount = 0;
  const clicksMatch = rawText.match(/(\d+)\s*(?:clics?|clicks?)(?:\s+en\s+la\s+publicaci[oó]n)?/i);
  if (clicksMatch && clicksMatch[1]) {
    clicksCount = parseInt(clicksMatch[1], 10) || 0;
  }

  let publishedDateLabel = null;
  let daysElapsed = null;

  const computeElapsedFromParts = (day, month, explicitYear = null) => {
    let year = now.getFullYear();
    if (explicitYear !== null && !isNaN(explicitYear)) {
      year = explicitYear < 100 ? 2000 + explicitYear : explicitYear;
    } else {
      const candidate = new Date(year, month - 1, day);
      if (candidate.getTime() - now.getTime() > 86400000) {
        year -= 1;
      }
    }
    const pubDate = new Date(year, month - 1, day);
    if (pubDate.getMonth() === month - 1 && pubDate.getDate() === day) {
      const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const pubUtc = Date.UTC(pubDate.getFullYear(), pubDate.getMonth(), pubDate.getDate());
      daysElapsed = Math.max(0, Math.floor((todayUtc - pubUtc) / 86400000));
      publishedDateLabel = `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}`;
    }
  };

  const MONTH_MAP = {
    ene: 1, enero: 1, jan: 1, january: 1,
    feb: 2, febrero: 2, february: 2,
    mar: 3, marzo: 3, march: 3,
    abr: 4, abril: 4, apr: 4, april: 4,
    may: 5, mayo: 5,
    jun: 6, junio: 6, june: 6,
    jul: 7, julio: 7, july: 7,
    ago: 8, agosto: 8, aug: 8, august: 8,
    sep: 9, sept: 9, septiembre: 9, setiembre: 9, september: 9,
    oct: 10, octubre: 10, october: 10,
    nov: 11, noviembre: 11, november: 11,
    dic: 12, diciembre: 12, dec: 12, december: 12
  };

  const dateMatch = rawText.match(/(publicado|listed)\s+(?:el\s+|on\s+)?(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/i);
  const namedMonthEsMatch = !dateMatch && rawText.match(/(?:publicado|listed)\s+(?:el\s+|on\s+)?(\d{1,2})\s+(?:de\s+)?([a-záéíóúñ]+)\.?(?:\s+(?:de\s+)?(\d{2,4}))?/i);
  const namedMonthEnMatch = !dateMatch && !namedMonthEsMatch && rawText.match(/(?:publicado|listed)\s+(?:el\s+|on\s+)?([a-z]+)\.?\s+(\d{1,2})(?:,?\s+(\d{2,4}))?/i);

  if (dateMatch) {
    const verb = (dateMatch[1] || "").toLowerCase();
    let day = parseInt(dateMatch[2], 10);
    let month = parseInt(dateMatch[3], 10);
    if (verb === "listed" && month > 12 && day <= 12) {
      const tmp = day;
      day = month;
      month = tmp;
    }
    const yr = dateMatch[4] ? parseInt(dateMatch[4], 10) : null;
    computeElapsedFromParts(day, month, yr);
  } else if (namedMonthEsMatch && MONTH_MAP[namedMonthEsMatch[2].toLowerCase().replace(/\./g, "")]) {
    const day = parseInt(namedMonthEsMatch[1], 10);
    const month = MONTH_MAP[namedMonthEsMatch[2].toLowerCase().replace(/\./g, "")];
    const yr = namedMonthEsMatch[3] ? parseInt(namedMonthEsMatch[3], 10) : null;
    computeElapsedFromParts(day, month, yr);
  } else if (namedMonthEnMatch && MONTH_MAP[namedMonthEnMatch[1].toLowerCase().replace(/\./g, "")]) {
    const month = MONTH_MAP[namedMonthEnMatch[1].toLowerCase().replace(/\./g, "")];
    const day = parseInt(namedMonthEnMatch[2], 10);
    const yr = namedMonthEnMatch[3] ? parseInt(namedMonthEnMatch[3], 10) : null;
    computeElapsedFromParts(day, month, yr);
  } else {
    const agoDaysMatch = rawText.match(/(?:publicado\s+hace|listed)\s+(\d+)\s*(?:d[ií]as?|days?)/i);
    const agoWeeksMatch = rawText.match(/(?:publicado\s+hace|listed)\s+(\d+)\s*(?:semanas?|weeks?)/i);
    const agoMonthsMatch = rawText.match(/(?:publicado\s+hace|listed)\s+(\d+)\s*(?:mes(?:es)?|months?)/i);
    if (agoDaysMatch && agoDaysMatch[1]) {
      daysElapsed = parseInt(agoDaysMatch[1], 10);
    } else if (agoWeeksMatch && agoWeeksMatch[1]) {
      daysElapsed = parseInt(agoWeeksMatch[1], 10) * 7;
    } else if (agoMonthsMatch && agoMonthsMatch[1]) {
      daysElapsed = parseInt(agoMonthsMatch[1], 10) * 30;
    } else if (/(?:publicado|listed)\s+(?:hoy|today)/i.test(rawText)) {
      daysElapsed = 0;
    } else if (/(?:publicado|listed)\s+(?:ayer|yesterday)/i.test(rawText)) {
      daysElapsed = 1;
    }
  }

  return { publishedDateLabel, daysElapsed, listingStatus, clicksCount, isDuplicateRejected };
}

function isListingEligibleForRelist(l) {
  if (!l || typeof l !== "object") return false;
  const status = String(l.listingStatus || l.status || "").trim().toLowerCase();
  if (
    status === "agotado" ||
    status === "agotada" ||
    status === "vendido" ||
    status === "vendida" ||
    status === "pendiente" ||
    status === "borrador" ||
    status === "caducado" ||
    status === "caducada" ||
    status === "sold" ||
    status === "sold_out" ||
    status === "out of stock" ||
    status === "pending" ||
    status === "draft" ||
    status === "expired" ||
    /agotad|vendid|pendient|borrador|caducad|sold_out|out of stock|\bsold\b|\bpending\b|\bdraft\b/i.test(status)
  ) {
    return false;
  }
  if (l.twinStatus === "SOLD_OUT") return false;
  if (l.stock !== undefined && l.stock !== null && String(l.stock).trim() !== "") {
    const rawStock = typeof l.stock === "object" ? l.stock?.integerValue : l.stock;
    if (rawStock !== undefined && rawStock !== null && String(rawStock).trim() !== "") {
      const stockNum = Number(rawStock);
      if (Number.isFinite(stockNum) && stockNum <= 0) return false;
    }
  }
  if (l.twinStock !== undefined && l.twinStock !== null && String(l.twinStock).trim() !== "") {
    const twinStockNum = Number(l.twinStock);
    if (Number.isFinite(twinStockNum) && twinStockNum <= 0) return false;
  }
  if (l.priceLine && /agotad|vendid|pendient/i.test(String(l.priceLine))) return false;
  if (l.textContent && /marcar como disponible|mark as available/i.test(String(l.textContent))) return false;
  return true;
}

function filterMarketplaceListings(listings, filterKey = "all") {
  if (!Array.isArray(listings)) return [];
  const eligible = listings.filter(isListingEligibleForRelist);
  switch (filterKey) {
    case "7d":
      return eligible.filter(l => l.daysElapsed !== null && l.daysElapsed !== undefined && l.daysElapsed >= 7);
    case "14d":
      return eligible.filter(l => l.daysElapsed !== null && l.daysElapsed !== undefined && l.daysElapsed >= 14);
    case "20d":
      return eligible.filter(l => l.daysElapsed !== null && l.daysElapsed !== undefined && l.daysElapsed >= 20);
    case "stagnant":
      return eligible.filter(l => (l.clicksCount ?? 0) < 5);
    case "duplicate_blocked":
      return eligible.filter(l => Boolean(l.isDuplicateRejected));
    case "sold_out":
      return [];
    case "all":
    default:
      return eligible;
  }
}

function canDeleteOldListing(state) {
  if (!state || !state.oldListingId) return false;
  if (!state.newListingId || !/^\d{8,}$/.test(String(state.newListingId))) return false;
  if (String(state.newListingId) === String(state.oldListingId)) return false;
  if (state.requiresFirestoreUpdate && !state.firestoreUpdated) return false;
  return true;
}

function enqueuePendingTwinLink(queue, entry) {
  const list = Array.isArray(queue) ? queue.map(item => ({ ...item })) : [];
  if (!entry || !entry.productId) return list;
  const normalizedEntry = {
    productId: String(entry.productId),
    title: entry.title || "",
    collection: entry.collection || "rewards_catalog",
    oldListingId: entry.oldListingId ? String(entry.oldListingId) : "",
    priceNio: Number(entry.priceNio) || 0,
    publishedAt: entry.publishedAt || Date.now()
  };
  const idx = list.findIndex(item => item && String(item.productId) === normalizedEntry.productId);
  if (idx >= 0) {
    const prev = list[idx];
    list[idx] = {
      ...prev,
      ...normalizedEntry,
      title: normalizedEntry.title || prev.title || "",
      collection: entry.collection ? normalizedEntry.collection : (prev.collection || normalizedEntry.collection),
      oldListingId: normalizedEntry.oldListingId || prev.oldListingId || "",
      priceNio: normalizedEntry.priceNio > 0 ? normalizedEntry.priceNio : (Number(prev.priceNio) || 0)
    };
  } else {
    list.push(normalizedEntry);
  }
  return list;
}

function matchPendingTwinToListing(entry, listings, usedListingIds = new Set()) {
  if (!entry || !Array.isArray(listings) || listings.length === 0) return null;
  const used = usedListingIds instanceof Set ? usedListingIds : new Set(usedListingIds || []);
  const oldId = entry.oldListingId ? String(entry.oldListingId) : "";
  const candidates = listings.filter(l => {
    if (!l || !l.fbListingId) return false;
    const lid = String(l.fbListingId);
    if (used.has(lid)) return false;
    if (oldId && lid === oldId) return false;
    return true;
  });
  if (candidates.length === 0) return null;

  const entryNorm = normalizeTitle(entry.title || "");
  const entryPrice = Number(entry.priceNio) || 0;
  const isPriceMatch = (listing) => {
    if (!entryPrice) return true;
    const fbPrice = parseMarketplacePrice(listing.priceLine || listing.textContent || "");
    if (!fbPrice) return true;
    return Math.abs(fbPrice - entryPrice) <= Math.max(20, entryPrice * 0.08);
  };

  const exactMatch = candidates.find(l => normalizeTitle(l.fbTitle || "") === entryNorm && isPriceMatch(l));
  if (exactMatch) return exactMatch;

  let bestPass2 = null;
  let bestScore2 = 0;
  for (const l of candidates) {
    if (!isPriceMatch(l)) continue;
    const s = computeProductMatchScore(entry.title || "", l.fbTitle || "");
    if (s >= 0.70 && s > bestScore2) {
      bestScore2 = s;
      bestPass2 = l;
    }
  }
  if (bestPass2) return bestPass2;

  let bestPass3 = null;
  let bestScore3 = 0;
  for (const l of candidates) {
    const s = computeProductMatchScore(entry.title || "", l.fbTitle || "");
    if (s >= 0.55) {
      const effective = isPriceMatch(l) ? s + 0.05 : s;
      if (effective > bestScore3) {
        bestScore3 = effective;
        bestPass3 = l;
      }
    }
  }
  return bestPass3 || null;
}

function getScannableListings(allowDuplicates = false, includeSold = false) {
  const listings = [];
  const seenTitles = new Set();
  const seenIds = new Set();

  function extractListingDataFromElement(container, defaultId = null) {
    if (!container) return null;
    const textContent = container.innerText || "";
    if (textContent.length < 15 || textContent.length > 3000) return null;

    const rawLines = textContent.split("\n").map(l => l.trim()).filter(Boolean);

    // FILTRO VITAL: Solo procesar publicaciones disponibles en stock (salvo si se solicita auditar vendidas)
    if (!includeSold && !isListingAvailable(textContent, rawLines)) {
      return null;
    }

    const rawPriceLine = rawLines.find(l => l.includes("$") || l.includes("C$") || l.includes("NIO") || /^\d{2,}\.?\d{0,3}$/.test(l)) || "";
    const priceLine = extractCleanPrice(rawPriceLine);

    // Extraer candidatos a título descartando ruido
    const titleCandidates = rawLines.filter(l => !isNoiseLine(l));
    let fbTitle = titleCandidates[0] || "";
    if (!fbTitle || fbTitle.length < 4) return null;

    const normKey = normalizeTitle(fbTitle);
    const isDuplicateCard = isListingDuplicateRejected(textContent);
    if (!allowDuplicates && !isDuplicateCard && seenTitles.has(normKey)) return null;

    // Buscar ID de publicación exclusivo de Marketplace sin invadir tarjetas hermanas
    let fbListingId = defaultId;
    if (!fbListingId) {
      let searchScope = container;
      const isSingleCardScope = (el) => {
        if (!el) return false;
        const txt = (el.innerText || el.textContent || "").toLowerCase();
        const actionCount = (txt.match(/\b(?:marcar como|mark as|promocionar|boost listing)\b/g) || []).length;
        return actionCount <= 2;
      };
      if (container.parentElement && container.parentElement !== document.body && isSingleCardScope(container.parentElement)) {
        searchScope = container.parentElement;
      }

      const allLinks = [
        ...Array.from(container.querySelectorAll("a[href]")),
        container.closest("a[href]"),
        ...(searchScope !== container ? Array.from(searchScope.querySelectorAll("a[href]")) : [])
      ].filter(Boolean);

      for (const a of allLinks) {
        const href = a.getAttribute?.("href") || a.href || "";
        const m = href.match(/(?:listing_id|listingID|for_sale_item_id|item_id|story_fbid|target_id|edit_listing_id|edit_listing|marketplace\/item\/|\/item\/|\/items\/|post_id=)[":=\s/]+["']?(\d{10,})/i) ||
                  href.match(/(?:marketplace\/item\/|\/item\/|\/items\/)(\d{10,})/i);
        if (m && m[1]) {
          fbListingId = m[1];
          break;
        }
      }

      if (!fbListingId && (container.innerHTML || searchScope.innerHTML)) {
        const combinedHtml = (container.innerHTML || "") + (searchScope !== container ? (" " + (searchScope.innerHTML || "")) : "");
        const htmlMatch = combinedHtml.match(/(?:listing_id|listingID|for_sale_item_id|item_id|story_fbid|target_id|edit_listing_id|edit_listing)[":=\s]+["']?(\d{10,})/i) ||
                          combinedHtml.match(/(?:marketplace\/item\/|\/item\/|\/items\/)(\d{10,})/i);
        if (htmlMatch && htmlMatch[1]) {
          fbListingId = htmlMatch[1];
        }
      }
    }

    // Resolver con gemelos web en Firestore si ya fue enlazado previamente (solo en escaneo único; en duplicados podría confundir tarjeta nueva vs vieja)
    if (!fbListingId && !allowDuplicates && !isDuplicateCard && Array.isArray(cachedWebProducts)) {
      let bestMatch = null;
      let bestScore = 0;
      for (const p of cachedWebProducts) {
        if (!p || !p.facebookListingId || seenIds.has(String(p.facebookListingId))) continue;
        const score = computeProductMatchScore(p.title, fbTitle);
        if (score >= 0.70 && score > bestScore) {
          bestScore = score;
          bestMatch = p;
        }
      }
      if (bestMatch) {
        fbListingId = String(bestMatch.facebookListingId);
      }
    }

    if (fbListingId && seenIds.has(fbListingId)) return null;
    if (fbListingId) seenIds.add(fbListingId);
    if (!allowDuplicates && !isDuplicateCard) {
      seenTitles.add(normKey);
    }

    const imgEl = container.querySelector("img");
    const fbImg = extractFacebookProductImageUrl(container, imgEl);
    const meta = parseMarketplaceListingMeta(textContent, rawLines);

    return {
      element: container,
      link: container.querySelector("a"),
      fbListingId,
      fbTitle,
      textContent,
      lines: rawLines,
      priceLine,
      imgEl,
      fbImg,
      publishedDateLabel: meta.publishedDateLabel,
      daysElapsed: meta.daysElapsed,
      listingStatus: meta.listingStatus,
      clicksCount: meta.clicksCount,
      isDuplicateRejected: Boolean(meta.isDuplicateRejected)
    };
  }

  const processedCards = new Set();
  const isCardAlreadyProcessed = (el) => {
    if (!el) return true;
    if (processedCards.has(el)) return true;
    for (const p of processedCards) {
      if (p && ((typeof p.contains === "function" && p.contains(el)) || (typeof el.contains === "function" && el.contains(p)))) {
        return true;
      }
    }
    return false;
  };

  // ESTRATEGIA 1 (INFALIBLE): Anclaje por Fotos de Producto (img)
  // Cada fila de producto en /marketplace/you/selling contiene su miniatura
  const allImages = Array.from(document.querySelectorAll("img")).filter(img => {
    const w = img.offsetWidth || img.naturalWidth || 80;
    const h = img.offsetHeight || img.naturalHeight || 80;
    const src = img.src || "";
    // Descartar avatares de perfil diminutos e iconos de navegación
    if (src.includes("emoji") || src.includes("static.xx") || (w < 40 && h < 40)) return false;
    return true;
  });

  for (const img of allImages) {
    let curr = img;
    while (curr && curr !== document.body) {
      curr = curr.parentElement;
      if (!curr) break;
      if (curr.getAttribute?.("role") === "dialog" || curr.closest?.('div[role="dialog"]')) break;

      const txt = curr.textContent || curr.innerText || "";
      const txtLower = txt.toLowerCase();
      const hasPrice = txt.includes("$") || txtLower.includes("c$") || txtLower.includes("nio") || txtLower.includes("vendido") || txtLower.includes("agotado") || txtLower.includes("sold");
      const hasMeta = txtLower.includes("publicado") || txtLower.includes("clics") || txtLower.includes("marcar como") || txtLower.includes("promocionar") || txtLower.includes("disponible") || txtLower.includes("activo") || txtLower.includes("vendido") || txtLower.includes("agotado") || txtLower.includes("sold") || isListingDuplicateRejected(txtLower);

      const multiCardMarkerCount = (txtLower.match(/\b(?:marcar como|mark as)\b/g) || []).length;
      if (hasPrice && hasMeta && txt.length >= 30 && txt.length < 1500 && multiCardMarkerCount <= 1) {
        if (!isCardAlreadyProcessed(curr)) {
          processedCards.add(curr);
          const data = extractListingDataFromElement(curr);
          if (data) {
            data.imgEl = img;
            data.fbImg = extractFacebookProductImageUrl(curr, img) || data.fbImg;
            listings.push(data);
          }
        }
        break; // Detener ascenso en la tarjeta de fila individual
      }
    }
  }

  // ESTRATEGIA 2: Fallback por Botones de Acción de Fila
  const actionButtons = Array.from(document.querySelectorAll('div[role="button"], button')).filter(el => {
    const txt = (el.textContent || el.innerText || el.getAttribute("aria-label") || "").trim().toLowerCase();
    return txt.includes("marcar como") || txt.includes("mark as") || txt.includes("promocionar") || txt.includes("boost") || txt.includes("vendido") || txt.includes("agotado");
  });

  for (const btn of actionButtons) {
    let curr = btn;
    while (curr && curr !== document.body) {
      curr = curr.parentElement;
      if (!curr) break;

      const txt = curr.textContent || curr.innerText || "";
      const hasPrice = txt.includes("$") || txt.includes("C$") || txt.includes("NIO");
      const hasImg = Boolean(curr.querySelector("img"));

      if (hasPrice && hasImg && txt.length >= 30 && txt.length < 1500) {
        if (!isCardAlreadyProcessed(curr)) {
          processedCards.add(curr);
          const data = extractListingDataFromElement(curr);
          if (data) {
            data.imgEl = curr.querySelector("img");
            data.fbImg = extractFacebookProductImageUrl(curr, data.imgEl) || data.fbImg;
            listings.push(data);
          }
        }
        break;
      }
    }
  }

  // ESTRATEGIA 3: Si hay un modal abierto (div[role="dialog"])
  const dialog = document.querySelector('div[role="dialog"]');
  if (dialog) {
    const dialogTxt = dialog.innerText || "";
    if (dialogTxt.includes("Tu publicación") || dialogTxt.includes("Editar publicación") || dialogTxt.includes("Eliminar publicación")) {
      const data = extractListingDataFromElement(dialog);
      if (data && !seenTitles.has(normalizeTitle(data.fbTitle))) {
        data.imgEl = dialog.querySelector("img");
        data.fbImg = extractFacebookProductImageUrl(dialog, data.imgEl) || data.fbImg;
        listings.push(data);
      }
    }
  }

  // ESTRATEGIA 4: Enlaces individuales directos (/marketplace/item/)
  const links = Array.from(document.querySelectorAll('a[href*="/marketplace/item/"], a[href*="/item/"], a[href*="listing_id="]'));
  for (const a of links) {
    const href = a.getAttribute("href") || "";
    const idMatch = href.match(/(?:listing_id=|item\/|\/items\/|item_id=)(\d{10,})/i);
    const fbListingId = idMatch ? idMatch[1] : null;

    const parent = a.closest('div[role="article"]') || a.closest('div[role="row"]') || a.closest('div[role="listitem"]') || a.parentElement?.parentElement || a.parentElement;
    if (parent && !isCardAlreadyProcessed(parent)) {
      processedCards.add(parent);
      const data = extractListingDataFromElement(parent, fbListingId);
      if (data) {
        data.imgEl = parent.querySelector("img");
        data.fbImg = extractFacebookProductImageUrl(parent, data.imgEl) || data.fbImg;
        listings.push(data);
      }
    }
  }

  return listings;
}

/**
 * Recopila todas las publicaciones en /marketplace/you/selling haciendo scroll progresivo
 * (soporta listas virtualizadas donde Facebook monta/desmonta tarjetas al desplazar).
 */
async function collectScannableListingsWithScroll(allowDuplicates = false, includeSold = false, maxSteps = 8) {
  const merged = [];
  const seenKeys = new Set();

  const mergeBatch = (batch) => {
    for (const item of batch) {
      if (!item) continue;
      const key = item.fbListingId
        ? `id:${item.fbListingId}`
        : `t:${normalizeTitle(item.fbTitle)}|p:${item.priceLine || ""}|d:${item.publishedDateLabel || ""}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        merged.push(item);
      }
    }
  };

  mergeBatch(getScannableListings(allowDuplicates, includeSold));

  const isSelling = typeof window !== "undefined" && String(window.location?.href || "").includes("/marketplace/you/selling");
  const docHeight = typeof document !== "undefined" ? (document.body?.scrollHeight || 0) : 0;
  const viewH = typeof window !== "undefined" ? (window.innerHeight || 720) : 720;

  if (isSelling && docHeight > viewH + 100 && typeof window.scrollTo === "function") {
    let prevHeight = docHeight;
    let y = 0;
    const stepPx = Math.max(450, Math.round(viewH * 0.8));
    for (let i = 0; i < maxSteps; i++) {
      y += stepPx;
      window.scrollTo(0, y);
      await new Promise(r => setTimeout(r, 480));
      mergeBatch(getScannableListings(allowDuplicates, includeSold));
      const newHeight = document.body?.scrollHeight || prevHeight;
      if (y >= newHeight && newHeight <= prevHeight) break;
      prevHeight = newHeight;
    }
    window.scrollTo(0, 0);
    await new Promise(r => setTimeout(r, 200));
    mergeBatch(getScannableListings(allowDuplicates, includeSold));
  }

  return merged;
}

/**
 * Localiza y elimina una publicación de Facebook Marketplace en /marketplace/you/selling
 * usando el menú contextual (...) de la tarjeta de producto y confirmando el modal.
 * @param {string} targetId ID numérico o fb_ID de la publicación
 * @param {string} targetTitle Título del producto
 * @returns {Promise<{success: boolean, error?: string}>}
 */
/**
 * Dispara una secuencia completa de interacción humana (ratón, puntero y teclado accesible) para React / Meta
 */
async function triggerFacebookClick(el) {
  if (!el) return false;
  try {
    el.scrollIntoView?.({ block: "center", inline: "center" });
    el.focus?.();
    await new Promise(r => setTimeout(r, 40));

    const rect = el.getBoundingClientRect();
    const cx = Math.floor(rect.left + rect.width / 2);
    const cy = Math.floor(rect.top + rect.height / 2);

    const rawHitEl = (cx > 0 && cy > 0) ? (document.elementFromPoint(cx, cy) || el) : el;
    const isSafeHit = rawHitEl === el || (typeof el.contains === "function" && el.contains(rawHitEl));
    const hitEl = isSafeHit ? rawHitEl : el;

    const pointerOpts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: cx,
      clientY: cy,
      screenX: cx + (window.screenX || 0),
      screenY: cy + (window.screenY || 0),
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true
    };

    const mouseOpts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: cx,
      clientY: cy,
      screenX: cx + (window.screenX || 0),
      screenY: cy + (window.screenY || 0),
      button: 0
    };

    hitEl.dispatchEvent(new PointerEvent("pointerover", pointerOpts));
    hitEl.dispatchEvent(new PointerEvent("pointerenter", pointerOpts));
    hitEl.dispatchEvent(new PointerEvent("pointerdown", { ...pointerOpts, buttons: 1 }));
    hitEl.dispatchEvent(new MouseEvent("mouseover", mouseOpts));
    hitEl.dispatchEvent(new MouseEvent("mousedown", { ...mouseOpts, buttons: 1 }));
    await new Promise(r => setTimeout(r, 40));

    hitEl.dispatchEvent(new PointerEvent("pointerup", { ...pointerOpts, buttons: 0 }));
    hitEl.dispatchEvent(new MouseEvent("mouseup", { ...mouseOpts, buttons: 0 }));

    if (typeof hitEl.click === "function") {
      hitEl.click();
    } else if (typeof el.click === "function") {
      el.click();
    } else {
      hitEl.dispatchEvent(new MouseEvent("click", { ...mouseOpts, buttons: 0 }));
    }

    return true;
  } catch (err) {
    console.warn("Haibane: Error en triggerFacebookClick:", err);
    try { el.click(); } catch (_) {}
    return false;
  }
}

const performClickOnFacebookElement = triggerFacebookClick;

function isDeleteSurveyDialog(dialogEl) {
  if (!dialogEl) return false;
  const txt = (dialogEl.innerText || dialogEl.textContent || "").toLowerCase();
  return (
    txt.includes("vendiste este art") ||
    txt.includes("prefiero no responder") ||
    txt.includes("did you sell") ||
    txt.includes("rather not answer") ||
    txt.includes("prefer not to answer")
  );
}

function findPreferNotToAnswerOption(dialogEl) {
  if (!dialogEl) return null;
  const candidates = Array.from(dialogEl.querySelectorAll('div[role="radio"], input[type="radio"], label, div[role="button"], span'));
  const exact = candidates.find(el => {
    const inner = normalizeActionText(el.innerText || el.textContent || "");
    const aria = normalizeActionText(el.getAttribute("aria-label") || "");
    return (
      inner === "prefiero no responder" ||
      aria === "prefiero no responder" ||
      inner === "rather not answer" ||
      aria === "rather not answer" ||
      inner === "prefer not to answer" ||
      aria === "prefer not to answer"
    );
  });
  if (exact) {
    return exact.closest?.('div[role="radio"], label, div[role="button"]') || exact;
  }
  const partial = candidates.find(el => {
    const inner = normalizeActionText(el.innerText || el.textContent || "");
    const aria = normalizeActionText(el.getAttribute("aria-label") || "");
    return inner.includes("prefiero no responder") || aria.includes("prefiero no responder") ||
           inner.includes("rather not answer") || inner.includes("prefer not to answer");
  });
  return partial ? (partial.closest?.('div[role="radio"], label, div[role="button"]') || partial) : null;
}

function findSurveyNextButton(dialogEl) {
  if (!dialogEl) return null;
  const allBtns = Array.from(dialogEl.querySelectorAll('div[role="button"], button, [role="button"], a'));
  return allBtns.find(b => {
    if (isElementDisabledOrInactive(b, { ignoreTabIndex: true })) return false;
    if (isForbiddenNavigationOrEditTarget(b)) return false;
    const inner = normalizeActionText(b.innerText || b.textContent || "");
    const aria = normalizeActionText(b.getAttribute("aria-label") || "");
    if (inner.includes("cancelar") || aria.includes("cancelar") || inner.includes("cerrar") || aria.includes("cerrar") || inner.includes("publicaci")) return false;
    return (
      inner === "siguiente" ||
      aria === "siguiente" ||
      inner === "next" ||
      aria === "next" ||
      inner === "enviar" ||
      aria === "enviar" ||
      inner === "listo" ||
      aria === "listo"
    );
  }) || null;
}

function isSurveyOptionSelected(el) {
  if (!el) return false;
  const ariaChecked = String(el.getAttribute?.("aria-checked") || "").trim().toLowerCase();
  const ariaSelected = String(el.getAttribute?.("aria-selected") || "").trim().toLowerCase();
  if (ariaChecked === "true" || ariaSelected === "true" || el.checked === true) return true;
  const nestedRadio = el.querySelector?.('input[type="radio"], [role="radio"]');
  if (nestedRadio && (nestedRadio.checked === true || String(nestedRadio.getAttribute?.("aria-checked") || "").trim().toLowerCase() === "true")) {
    return true;
  }
  return false;
}

async function completeDeleteSurveyDialog(dialogEl) {
  if (!dialogEl || !isDeleteSurveyDialog(dialogEl)) return false;
  const opt = findPreferNotToAnswerOption(dialogEl);
  if (opt && !isSurveyOptionSelected(opt)) {
    await triggerFacebookClick(opt);
    if (opt.tagName === "INPUT" || opt.querySelector?.('input[type="radio"]')) {
      try {
        const inputEl = opt.tagName === "INPUT" ? opt : opt.querySelector('input[type="radio"]');
        if (inputEl && !inputEl.checked) {
          inputEl.checked = true;
          inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        }
      } catch (_) {}
    }
    await new Promise(r => setTimeout(r, 250));
  }
  let mwRes = null;
  try {
    mwRes = await chrome.runtime?.sendMessage({ action: "EXECUTE_CONFIRM_DELETE_IN_MAIN_WORLD" });
  } catch (_) {}
  if (mwRes?.success && mwRes?.result?.nextClicked) {
    return true;
  }
  if (typeof document !== "undefined" && document.body && typeof document.body.contains === "function" && !document.body.contains(dialogEl)) {
    return Boolean(opt);
  }
  const nextBtn = findSurveyNextButton(dialogEl);
  if (nextBtn) {
    await triggerFacebookClick(nextBtn);
    return true;
  }
  return Boolean(opt);
}

/**
 * Obtiene el diálogo modal activo de confirmación o encuesta de eliminación de Facebook más reciente en el DOM,
 * descartando widgets propios de la extensión.
 */
function getActiveConfirmationDialog() {
  const dialogs = Array.from(document.querySelectorAll('div[role="dialog"], [role="dialog"], [aria-modal="true"]'));
  const visible = dialogs.filter(d => {
    if (!document.body.contains(d)) return false;
    if (d.closest('#haibane-floating-widget') || d.id === 'haibane-floating-widget' || d.classList.contains('haibane-floating-widget')) return false;
    const txt = (d.innerText || d.textContent || "").toLowerCase();
    return (
      txt.includes("eliminar") ||
      txt.includes("delete") ||
      txt.includes("cancelar") ||
      txt.includes("cerrar") ||
      isDeleteSurveyDialog(d)
    );
  });
  return visible[visible.length - 1] || null;
}

/**
 * Cierra de forma segura cualquier diálogo modal de Facebook abierto, pulsando Cancelar
 * o el botón Cerrar (X) para evitar que los diálogos se acumulen en pantalla.
 */
async function closeDialogSafely(dialogEl = null) {
  let target = dialogEl && document.body.contains(dialogEl) ? dialogEl : getActiveConfirmationDialog();
  if (!target) return true;

  console.log("Haibane: Cerrando modal de confirmación de forma segura...");
  for (let attempt = 0; attempt < 5; attempt++) {
    target = dialogEl && document.body.contains(dialogEl) ? dialogEl : getActiveConfirmationDialog();
    if (!target) return true;

    const allBtns = Array.from(target.querySelectorAll('div[role="button"], button, [role="button"], a'));

    // 1. Botón Cancelar (prioridad máxima)
    const cancelBtn = allBtns.find(b => {
      const t = (b.innerText || b.textContent || b.getAttribute("aria-label") || "").trim().toLowerCase();
      return t === "cancelar" || t === "cancel";
    });
    if (cancelBtn) {
      if (typeof cancelBtn.click === "function") cancelBtn.click();
      await triggerFacebookClick(cancelBtn);
      await new Promise(r => setTimeout(r, 350));
      if (!getActiveConfirmationDialog()) return true;
    }

    // 2. Botón Cerrar (X)
    const closeBtn = allBtns.find(b => {
      const t = (b.getAttribute("aria-label") || b.innerText || "").trim().toLowerCase();
      return t === "cerrar" || t === "close" || t.includes("cerrar");
    });
    if (closeBtn) {
      if (typeof closeBtn.click === "function") closeBtn.click();
      await triggerFacebookClick(closeBtn);
      await new Promise(r => setTimeout(r, 350));
      if (!getActiveConfirmationDialog()) return true;
    }

    // Fallback: clic fuera
    document.body.click();
    await new Promise(r => setTimeout(r, 300));
  }
  return !getActiveConfirmationDialog();
}

function isSafeDeletionTarget(listing, cleanId, excludeListingId = "", targetTitle = "") {
  if (!listing || listing.element?.getAttribute?.("data-haibane-deleted") === "true") return false;
  const cardId = listing.fbListingId ? String(listing.fbListingId).replace(/^fb_/, "").trim() : "";
  const targetCleanId = cleanId ? String(cleanId).replace(/^fb_/, "").trim() : "";
  const cleanExcludeId = excludeListingId ? String(excludeListingId).replace(/^fb_/, "").trim() : "";

  if (cleanExcludeId && cardId && cardId === cleanExcludeId) return false;
  if (targetCleanId && cardId) return cardId === targetCleanId;

  const normTarget = normalizeTitle(targetTitle || "");
  const norm = normalizeTitle(listing.fbTitle || "");
  if (norm && normTarget && norm === normTarget) return true;
  if (targetTitle && computeTitleSimilarity(listing.fbTitle, targetTitle) >= 0.55) return true;
  if (norm && normTarget && (norm.includes(normTarget) || normTarget.includes(norm))) return true;
  return false;
}

async function deleteListingFromSellingPage(targetId, targetTitle, targetCardElement = null, options = {}) {
  if (targetCardElement && typeof targetCardElement === "object" && !("nodeType" in targetCardElement) && !targetCardElement.querySelectorAll) {
    options = targetCardElement;
    targetCardElement = options?.targetCardElement || null;
  }
  const excludeListingId = options?.excludeListingId ? String(options.excludeListingId).replace(/^fb_/, "").trim() : "";
  console.log(`🗑️ Haibane: Iniciando eliminación de publicación: "${targetTitle}" (ID: ${targetId || "N/A"})...`);

  // Asegurarnos de que no haya un modal previo abierto de otra operación
  if (getActiveConfirmationDialog()) {
    console.log("Haibane: Diálogo modal residual detectado al iniciar. Cerrándolo de forma segura...");
    await closeDialogSafely();
    await new Promise(r => setTimeout(r, 400));
  }

  let cardEl = targetCardElement;

  if (!cardEl || !document.body.contains(cardEl)) {
    const allListings = getScannableListings(true);
    const cleanId = targetId ? String(targetId).replace(/^fb_/, "").trim() : "";

    let candidates = allListings.filter(l => isSafeDeletionTarget(l, cleanId, excludeListingId, targetTitle));
    let hasExactIdMatch = false;
    if (cleanId) {
      const exactIdMatches = candidates.filter(c => c.fbListingId && String(c.fbListingId).replace(/^fb_/, "").trim() === cleanId);
      if (exactIdMatches.length > 0) {
        candidates = exactIdMatches;
        hasExactIdMatch = true;
      }
    }

    if (candidates.length === 0) {
      console.warn(`Haibane: No se encontró tarjeta para eliminar: "${targetTitle}".`);
      return { success: false, error: "Tarjeta no encontrada en pantalla" };
    }

    // Priorizar la tarjeta ANTIGUA:
    // 1. Filtrar las que NO están en revisión (la recién publicada suele estar en revisión)
    const notInReview = candidates.filter(c => !/revisando|revisi[oó]n|under review|pendiente/i.test(c.textContent));
    if (excludeListingId && !hasExactIdMatch && notInReview.length === 0) {
      console.warn(`Haibane: Se bloqueó borrado porque solo se halló tarjeta en revisión sin ID antiguo confirmado ("${targetTitle}").`);
      return { success: false, error: "Tarjeta antigua no confirmada (solo tarjeta nueva en revisión)" };
    }
    const pool = notInReview.length > 0 ? notInReview : candidates;

    // 2. Facebook ordena de más nuevo (arriba) a más viejo (abajo).
    // Tomamos la última de la lista (la más antigua en el DOM).
    cardEl = pool[pool.length - 1].element;
  }

  if (!cardEl || !document.body.contains(cardEl)) {
    return { success: false, error: "Elemento de tarjeta no disponible en el DOM" };
  }

  await closeOpenMenusWithEscape();

  cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
  await new Promise(r => setTimeout(r, 500));

  // Localizar botón de 3 puntos (...) de forma segura (sin tocar enlaces ni 'Publicar en más lugares' / 'Editar')
  const menuBtn = findCardMenuButton(cardEl);

  if (!menuBtn) {
    return { success: false, error: "Botón de menú (...) no localizado en la tarjeta" };
  }

  await triggerFacebookClick(menuBtn);

  // Esperar a que el menú contextual se renderice
  let deleteItem = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    await new Promise(r => setTimeout(r, 200));
    const menuEls = Array.from(document.querySelectorAll(
      'div[role="menu"] div[role="menuitem"], ' +
      'div[role="menu"] div[role="button"], ' +
      'div[role="menu"] span, ' +
      'div[role="menuitem"], ' +
      'div[role="dialog"] div[role="menuitem"], ' +
      'div[data-pagelet*="menu"] div[role="button"], ' +
      'div[data-pagelet*="menu"] span'
    ));

    deleteItem = menuEls.find(el => isSafeDeleteMenuItem(el));

    if (deleteItem) break;
  }

  if (!deleteItem) {
    await closeOpenMenusWithEscape(menuBtn);
    console.warn(`Haibane: Opción 'Eliminar publicación' no visible en menú para "${targetTitle}".`);
    return { success: false, error: "Opción 'Eliminar publicación' no visible en menú" };
  }

  const clickTarget = deleteItem.closest('div[role="menuitem"], div[role="button"]') || deleteItem;
  if (!isSafeDeleteMenuItem(clickTarget) || isForbiddenNavigationOrEditTarget(clickTarget)) {
    await closeOpenMenusWithEscape(menuBtn);
    return { success: false, error: "Destino de menú bloqueado por seguridad" };
  }
  await triggerFacebookClick(clickTarget);

  // Esperar a que el diálogo modal de confirmación aparezca
  let dialog = null;
  for (let attempt = 0; attempt < 15; attempt++) {
    await new Promise(r => setTimeout(r, 250));
    dialog = getActiveConfirmationDialog();
    if (dialog) break;
  }

  if (!dialog) {
    await closeOpenMenusWithEscape(menuBtn);
    console.warn(`Haibane: Diálogo modal de confirmación no apareció para "${targetTitle}".`);
    return { success: false, error: "Diálogo modal no apareció" };
  }

  // Dejar que el modal complete su renderizado y eventos de React
  await new Promise(r => setTimeout(r, 350));

  // Localizar con máxima precisión el botón de confirmación "Eliminar" (azul) en el modal
  const findConfirmDeleteButton = (dialogEl) => {
    if (!dialogEl) return null;
    const allBtns = Array.from(dialogEl.querySelectorAll('div[role="button"], button, [role="button"], a'));

    // 1. Coincidencia EXACTA en el texto o aria-label: "eliminar" o "delete" (descarta el header "Eliminar publicación")
    let btn = allBtns.find(b => {
      if (isElementDisabledOrInactive(b, { ignoreTabIndex: true })) return false;
      if (isForbiddenNavigationOrEditTarget(b)) return false;
      const inner = (b.innerText || b.textContent || "").trim().toLowerCase();
      const aria = (b.getAttribute("aria-label") || "").trim().toLowerCase();
      if (inner.includes("cancelar") || aria.includes("cancelar") || inner.includes("cerrar") || aria.includes("cerrar")) return false;
      return inner === "eliminar" || aria === "eliminar" || inner === "delete" || aria === "delete";
    });

    // 2. Si no es exacto, buscar botón que termine en "eliminar" o tenga "eliminar definitivamente"
    if (!btn) {
      btn = allBtns.find(b => {
        if (isElementDisabledOrInactive(b, { ignoreTabIndex: true })) return false;
        if (isForbiddenNavigationOrEditTarget(b)) return false;
        const inner = (b.innerText || b.textContent || "").trim().toLowerCase();
        const aria = (b.getAttribute("aria-label") || "").trim().toLowerCase();
        if (inner.includes("cancelar") || aria.includes("cancelar") || inner.includes("cerrar") || aria.includes("cerrar") || inner.includes("publicaci")) return false;
        return inner.includes("eliminar definitivamente") || inner.includes("delete listing") || inner.endsWith("eliminar");
      });
    }

    // 3. Fallback: El último botón del diálogo que no sea Cancelar ni Cerrar ni Editar/Publicar ni enlace
    if (!btn) {
      const candidates = allBtns.filter(b => {
        if (isElementDisabledOrInactive(b, { ignoreTabIndex: true })) return false;
        if (isForbiddenNavigationOrEditTarget(b)) return false;
        const inner = (b.innerText || b.textContent || "").trim().toLowerCase();
        const aria = (b.getAttribute("aria-label") || "").trim().toLowerCase();
        return !inner.includes("cancelar") && !aria.includes("cancelar") &&
               !inner.includes("cerrar") && !aria.includes("cerrar") &&
               !inner.includes("publicaci") && !inner.includes("editar") && !aria.includes("editar") &&
               !/\bedit\b/i.test(inner) && !/\bedit\b/i.test(aria) &&
               !inner.includes("publicar en más") && !aria.includes("publicar en más") &&
               !inner.includes("publicar en mas") && !aria.includes("publicar en mas") &&
               !inner.includes("más información") && !inner.includes("mas informacion") &&
               (inner.length > 0 || aria.length > 0);
      });
      if (candidates.length > 0) {
        btn = candidates[candidates.length - 1];
      }
    }

    return btn;
  };

  const processSingleDeleteDialog = async (dlg) => {
    if (!dlg) return { ok: false, error: "Sin diálogo" };
    if (isDeleteSurveyDialog(dlg)) {
      console.log("Haibane: Encuesta '¿Vendiste este artículo?' detectada. Eligiendo 'Prefiero no responder' → 'Siguiente'...");
      await completeDeleteSurveyDialog(dlg);
    } else {
      const confirmBtn = findConfirmDeleteButton(dlg);
      if (!confirmBtn) {
        console.warn("Haibane: No se localizó el botón 'Eliminar' en el diálogo modal.");
        await closeDialogSafely(dlg);
        return { ok: false, error: "Botón Eliminar no localizado en el modal" };
      }

      console.log(`Haibane: Confirmando eliminación en modal con botón '${confirmBtn.innerText || confirmBtn.getAttribute("aria-label")}'...`);
      try {
        await chrome.runtime?.sendMessage({ action: "EXECUTE_CONFIRM_DELETE_IN_MAIN_WORLD" });
      } catch (mwErr) {
        console.warn("Haibane: Aviso en MAIN WORLD:", mwErr);
      }
      await triggerFacebookClick(confirmBtn);
    }

    for (let attempt = 0; attempt < 16; attempt++) {
      await new Promise(r => setTimeout(r, 250));
      const activeDialog = getActiveConfirmationDialog();
      if (!activeDialog) {
        return { ok: true };
      }
      // Si el modal cambió de Confirmación → Encuesta (o viceversa), procesarlo en la siguiente vuelta
      if (activeDialog !== dlg || isDeleteSurveyDialog(activeDialog) !== isDeleteSurveyDialog(dlg)) {
        return { ok: true, nextDialog: activeDialog };
      }
      const shouldRetry = isDeleteSurveyDialog(activeDialog)
        ? (attempt === 6 || attempt === 12)
        : (attempt === 3 || attempt === 7 || attempt === 11);
      if (shouldRetry) {
        if (isDeleteSurveyDialog(activeDialog)) {
          await completeDeleteSurveyDialog(activeDialog);
        } else {
          const retryBtn = findConfirmDeleteButton(activeDialog);
          if (retryBtn) {
            console.log("Haibane: Reintentando clic en botón Eliminar del modal...");
            try {
              await chrome.runtime?.sendMessage({ action: "EXECUTE_CONFIRM_DELETE_IN_MAIN_WORLD" });
            } catch (_) {}
            await triggerFacebookClick(retryBtn);
          }
        }
      }
    }
    return { ok: false, error: "Modal de confirmación no respondió" };
  };

  let currentDialog = dialog;
  for (let stage = 0; stage < 3 && currentDialog; stage++) {
    const stageRes = await processSingleDeleteDialog(currentDialog);
    if (!stageRes.ok) {
      await closeDialogSafely();
      await new Promise(r => setTimeout(r, 400));
      return { success: false, error: stageRes.error };
    }
    if (stageRes.nextDialog) {
      currentDialog = stageRes.nextDialog;
      await new Promise(r => setTimeout(r, 250));
      continue;
    }
    // Esperar brevemente por si Facebook abre un 2.º diálogo (ej. Confirmación → "¿Vendiste este artículo?")
    for (let waitPoll = 0; waitPoll < 4; waitPoll++) {
      await new Promise(r => setTimeout(r, 300));
      currentDialog = getActiveConfirmationDialog();
      if (currentDialog) break;
    }
  }

  if (getActiveConfirmationDialog()) {
    console.warn(`Haibane: Modal de eliminación no se cerró para "${targetTitle}". Forzando cierre seguro del modal.`);
    await closeDialogSafely();
    await new Promise(r => setTimeout(r, 400));
    return { success: false, error: "Modal de confirmación no respondió al botón Eliminar" };
  }

  // Atenuar y marcar la tarjeta en el DOM localmente ÚNICAMENTE si la eliminación fue confirmada
  if (cardEl && document.body.contains(cardEl)) {
    cardEl.style.opacity = "0.25";
    cardEl.style.filter = "grayscale(1)";
    cardEl.style.pointerEvents = "none";
    cardEl.setAttribute("data-haibane-deleted", "true");
  }

  showHaibaneToast(`🗑️ Publicación anterior eliminada: "${targetTitle}"`);
  console.log(`✓ Publicación anterior eliminada con éxito: "${targetTitle}"`);
  return { success: true };
}

async function deleteAllCopiesOfProductOnSellingPage(targetId, targetTitle) {
  const cleanId = targetId ? String(targetId).replace(/^fb_/, "").trim() : "";
  const findMatches = (listings) => listings.filter(l => {
    if (!l || l.element?.getAttribute?.("data-haibane-deleted") === "true") return false;
    const lid = l.fbListingId ? String(l.fbListingId).replace(/^fb_/, "").trim() : "";
    if (cleanId && lid && lid === cleanId) return true;
    if (targetTitle) {
      const normA = normalizeTitle(l.fbTitle || "");
      const normB = normalizeTitle(targetTitle);
      if (normA && normB && (normA === normB || computeTitleSimilarity(l.fbTitle, targetTitle) >= 0.72)) {
        return true;
      }
    }
    return false;
  });

  // Esperar hasta ~4s si /marketplace/you/selling aún está montando tarjetas en React
  let allListings = getScannableListings(true, false);
  for (let w = 0; w < 8 && allListings.length === 0; w++) {
    await new Promise(r => setTimeout(r, 500));
    allListings = getScannableListings(true, false);
  }

  let matches = findMatches(allListings);
  if (matches.length === 0 && typeof scrollSellingPageProgressively === "function") {
    await scrollSellingPageProgressively(6);
    allListings = getScannableListings(true, false);
    matches = findMatches(allListings);
  }

  let deletedCount = 0;
  for (const match of matches) {
    const res = await deleteListingFromSellingPage(match.fbListingId || cleanId, match.fbTitle || targetTitle, match.element);
    if (res && res.success) {
      deletedCount++;
      await new Promise(r => setTimeout(r, 800));
    }
  }
  return deletedCount;
}

let isBatchSellingCheckActive = false;

/**
 * Revisa si hay un lote de renovación activo al ingresar a /marketplace/you/selling:
 * - Si step === "DELETING_OLD" y el ítem aún no tiene preDeleted, elimina primero las copias anteriores/duplicadas
 *   (respaldando antes las fotos de FB si hacen falta) y luego lanza la creación limpia.
 * - Si vuelve de crear una publicación, enlaza gemelos y avanza al siguiente ítem del lote.
 */
async function checkActiveBatchOnSellingPage() {
  if (!extensionPowerEnabled) return;
  if (!window.location.href.includes("/marketplace/you/selling")) return;
  if (isBatchSellingCheckActive) return;
  isBatchSellingCheckActive = true;

  try {
    const data = await chrome.storage?.local?.get(["activeRelistBatch", "pendingSafeDeletion"]);
    let batch = data?.activeRelistBatch;
    const safeDeletion = data?.pendingSafeDeletion;

    if (batch && Date.now() - (batch.startedAt || 0) > 20 * 60 * 1000) {
      await chrome.storage?.local?.set({ activeRelistBatch: null, activeCreateContext: null, pendingDeletions: [], pendingSafeDeletion: null });
      return;
    }

    if (batch && batch.status === "PROCESSING" && batch.step === "DELETING_OLD" && Array.isArray(batch.queue)) {
      const currentItem = batch.queue[batch.currentIndex];
      if (currentItem && !currentItem.preDeleted) {
        if ((currentItem.preferRealPhotos || String(currentItem.productId || "").startsWith("fb_")) && currentItem.oldListingId) {
          try {
            const fetched = await fetchAllListingPhotosFromFacebook(currentItem.oldListingId);
            if (Array.isArray(fetched) && fetched.length > 0) {
              currentItem.prefetchedFbPhotos = fetched;
            }
          } catch (_) {}
        }

        showHaibaneToast(`🗑️ Paso 1/2: Eliminando anuncio anterior ("${currentItem.title || currentItem.oldListingId}") para evitar duplicado...`);
        const deletedCount = await deleteAllCopiesOfProductOnSellingPage(currentItem.oldListingId, currentItem.title || "");
        await new Promise(r => setTimeout(r, deletedCount > 0 ? 2000 : 600));

        if (deletedCount > 0) {
          currentItem.preDeleted = true;
        }
        batch.step = "NAVIGATING_NEXT";
        await chrome.storage?.local?.set({ activeRelistBatch: batch });
        chrome.runtime?.sendMessage?.({ action: "PROCESS_NEXT_BATCH_ITEM" });
        return;
      }
    }

    if (safeDeletion && canDeleteOldListing(safeDeletion)) {
      if (batch && batch.status === "PROCESSING") {
        batch.step = "DELETING_OLD";
        await chrome.storage?.local?.set({ activeRelistBatch: batch });
      }
      await new Promise(r => setTimeout(r, 800));
      showHaibaneToast(`🗑️ Eliminando publicación anterior #${safeDeletion.oldListingId}...`);
      await chrome.storage?.local?.set({ pendingSafeDeletion: null });
      await deleteListingFromSellingPage(safeDeletion.oldListingId, safeDeletion.title || "", {
        excludeListingId: safeDeletion.newListingId
      });
    }

    await autoLinkSellingPageTwins();

    const latest = await chrome.storage?.local?.get(["activeRelistBatch"]);
    batch = latest?.activeRelistBatch;

    const readyToAdvance = Boolean(safeDeletion) || batch?.step === "CONFIRMING_TWIN" || batch?.step === "PUBLISHING" || batch?.step === "DELETING_OLD";
    if (batch && batch.status === "PROCESSING" && batch.step !== "NAVIGATING_NEXT" && readyToAdvance && Array.isArray(batch.queue)) {
      const nextIdx = (batch.currentIndex || 0) + 1;
      if (nextIdx < batch.queue.length) {
        const nextItem = batch.queue[nextIdx];
        const nextNeedsDelete = Boolean(nextItem && nextItem.deleteFirst && !nextItem.preDeleted && (nextItem.oldListingId || nextItem.isDuplicateRejected));
        batch.currentIndex = nextIdx;
        batch.step = nextNeedsDelete ? "DELETING_OLD" : "NAVIGATING_NEXT";
        await chrome.storage.local.set({ activeRelistBatch: batch });

        if (nextNeedsDelete) {
          showHaibaneToast(`🚀 [${nextIdx + 1}/${batch.queue.length}] Limpiando anuncio viejo antes de crear "${nextItem.title}"...`);
          isBatchSellingCheckActive = false;
          await checkActiveBatchOnSellingPage();
          return;
        }

        showHaibaneToast(`🚀 Avanzando a publicación [${nextIdx + 1}/${batch.queue.length}]: "${nextItem.title}"...`);
        await new Promise(r => setTimeout(r, 1200));
        chrome.runtime.sendMessage({ action: "PROCESS_NEXT_BATCH_ITEM" });
      } else {
        batch.status = "COMPLETED";
        await chrome.storage.local.set({ activeRelistBatch: null, activeCreateContext: null, pendingDeletions: [] });
        showHaibaneToast(`🎉 ¡Lote de renovación completado! Se publicaron las ${batch.queue.length} publicaciones.`);
      }
    }
  } catch (err) {
    console.warn("Haibane: Error en selling page:", err);
  } finally {
    isBatchSellingCheckActive = false;
  }
}

/**
 * Detecta y elimina automáticamente:
 * 1) Tarjetas rechazadas por Facebook ("No se publicó porque parece un duplicado")
 * 2) Publicaciones antiguas duplicadas que ya tienen una versión más reciente en /marketplace/you/selling.
 */
async function cleanAllOldDuplicates() {
  showHaibaneToast("🔍 Escaneando duplicados y avisos bloqueados en pantalla...");
  // allowDuplicates = true para capturar todas las tarjetas incluyendo duplicados
  const listings = getScannableListings(true);

  if (!listings || listings.length === 0) {
    showHaibaneToast("✓ No se encontraron publicaciones en pantalla.");
    return { success: true, count: 0 };
  }

  // Paso 1: Eliminar tarjetas marcadas con "No se publicó porque parece un duplicado"
  const blockedDuplicates = listings.filter(item => item.isDuplicateRejected);
  for (const blocked of blockedDuplicates) {
    if (getActiveConfirmationDialog()) {
      await closeDialogSafely();
      await new Promise(r => setTimeout(r, 400));
    }
    showHaibaneToast(`🗑️ Eliminando publicación rechazada por duplicado: "${blocked.fbTitle}"...`);
    try {
      await deleteListingFromSellingPage(blocked.fbListingId, blocked.fbTitle, blocked.element);
    } catch (e) {
      console.warn("Error eliminando duplicado bloqueado:", e);
    }
    await new Promise(r => setTimeout(r, 1200));
  }

  const remainingListings = listings.filter(item => item.element?.getAttribute?.("data-haibane-deleted") !== "true");
  const groups = new Map();
  for (const item of remainingListings) {
    const key = normalizeTitle(item.fbTitle);
    if (!groups.has(key)) groups.set(key, []);
    const isReview = /revisando|revisi[oó]n|under review|pendiente/i.test(item.textContent);
    groups.get(key).push({ ...item, isReview });
  }

  // Matching difuso secundario para fusionar grupos con pequeñas variaciones de título (ej: emojis o muletillas)
  const groupKeys = Array.from(groups.keys());
  for (let i = 0; i < groupKeys.length; i++) {
    const k1 = groupKeys[i];
    const items1 = groups.get(k1);
    if (!items1) continue;

    for (let j = i + 1; j < groupKeys.length; j++) {
      const k2 = groupKeys[j];
      const items2 = groups.get(k2);
      if (!items2) continue;

      if (computeTitleSimilarity(k1, k2) >= 0.65 || k1.includes(k2) || k2.includes(k1)) {
        items1.push(...items2);
        groups.delete(k2);
      }
    }
  }

  let totalDuplicatesDetected = blockedDuplicates.length;
  let removedCount = blockedDuplicates.filter(b => b.element?.getAttribute?.("data-haibane-deleted") === "true").length;

  for (const [key, items] of groups.entries()) {
    if (items.length > 1) {
      totalDuplicatesDetected += (items.length - 1);
      // Si hay ítems marcados en revisión, esos son los nuevos. Los demás son los viejos.
      let oldItems = items.filter(x => !x.isReview);
      // Si ninguno tiene texto de revisión (ambos activos), el primero es el nuevo y los siguientes son viejos.
      if (oldItems.length === items.length) {
        oldItems = items.slice(1);
      }
      for (const old of oldItems) {
        if (getActiveConfirmationDialog()) {
          await closeDialogSafely();
          await new Promise(r => setTimeout(r, 400));
        }

        showHaibaneToast(`🗑️ Eliminando duplicado anterior: "${old.fbTitle}"...`);
        try {
          const res = await deleteListingFromSellingPage(old.fbListingId, old.fbTitle, old.element);
          if (res && res.success) {
            removedCount++;
          }
        } catch (e) {
          console.warn("Error eliminando duplicado:", e);
        }

        if (getActiveConfirmationDialog()) {
          await closeDialogSafely();
          await new Promise(r => setTimeout(r, 400));
        }

        await new Promise(r => setTimeout(r, 1500));
      }
    }
  }

  if (removedCount > 0) {
    showHaibaneToast(`✓ Limpieza completa: ${removedCount} publicaciones anteriores eliminadas.`);
  } else if (totalDuplicatesDetected > 0) {
    showHaibaneToast(`⚠️ Se detectaron ${totalDuplicatesDetected} duplicados pero no se pudieron eliminar automáticamente.`);
  } else {
    showHaibaneToast("✓ No se detectaron duplicados anteriores en pantalla.");
  }
  return { success: true, count: removedCount, detected: totalDuplicatesDetected };
}

async function scrollSellingPageProgressively(maxSteps = 10) {
  let prevHeight = document.body?.scrollHeight || 0;
  let stableChecks = 0;
  for (let step = 0; step < maxSteps; step++) {
    window.scrollTo?.(0, document.body?.scrollHeight || 0);
    await new Promise(r => setTimeout(r, 650));
    const currentHeight = document.body?.scrollHeight || 0;
    if (currentHeight <= prevHeight) {
      stableChecks++;
      if (stableChecks >= 2) break;
    } else {
      stableChecks = 0;
      prevHeight = currentHeight;
    }
  }
  window.scrollTo?.(0, 0);
  await new Promise(r => setTimeout(r, 300));
}

const DIRECT_RENEW_ACTION_LABELS = new Set([
  "renovar",
  "renovar publicación",
  "renovar publicacion",
  "renovar en marketplace",
  "renew",
  "renew listing"
]);

const RELIST_RENEW_ACTION_LABELS = new Set([
  "volver a publicar este artículo",
  "volver a publicar este articulo",
  "volver a publicar",
  "relist this item",
  "relist"
]);

function normalizeActionText(rawText) {
  return String(rawText || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function hasCooldownIndicator(rawText) {
  const txt = normalizeActionText(rawText);
  if (!txt) return false;
  return (
    /\(\s*\d+\s*(?:d[ií]as?|days?|horas?|hours?)\s*\)/i.test(txt) ||
    /\ben\s+\d+\s*(?:d[ií]as?|horas?)\b/i.test(txt) ||
    /\bin\s+\d+\s*(?:days?|hours?)\b/i.test(txt) ||
    /\b\d+\s*(?:d[ií]as?|days?)\s*(?:restantes?|left|remaining)?\b/i.test(txt)
  );
}

function hasForbiddenRenewText(rawText) {
  const txt = normalizeActionText(rawText);
  if (!txt) return false;
  return (
    txt.includes("editar") ||
    /\bedit\b/i.test(txt) ||
    txt.includes("publicar en más") ||
    txt.includes("publicar en mas") ||
    txt.includes("list in more") ||
    txt.includes("eliminar") ||
    /\bdelete\b/i.test(txt) ||
    txt.includes("marcar como") ||
    txt.includes("mark as") ||
    txt.includes("promocionar") ||
    txt.includes("boost") ||
    txt.includes("compartir") ||
    txt.includes("share") ||
    txt.includes("ver publicación") ||
    txt.includes("ver publicacion") ||
    txt.includes("ver mensajes") ||
    txt.includes("marketplace/edit")
  );
}

function isElementDisabledOrInactive(el, { ignoreTabIndex = false } = {}) {
  if (!el) return true;
  const checkNode = (node, checkTabIndex = !ignoreTabIndex) => {
    if (!node) return false;
    if (node.disabled === true) return true;
    const ariaDisabled = typeof node.getAttribute === "function" ? node.getAttribute("aria-disabled") : node.ariaDisabled;
    if (String(ariaDisabled || "").trim().toLowerCase() === "true") return true;
    const disabledAttr = typeof node.getAttribute === "function" ? node.getAttribute("disabled") : undefined;
    if (disabledAttr !== null && disabledAttr !== undefined && String(disabledAttr).toLowerCase() !== "false") return true;
    if (checkTabIndex) {
      const tabIdx = typeof node.getAttribute === "function" ? node.getAttribute("tabindex") : node.tabIndex;
      if (String(tabIdx ?? "").trim() === "-1") return true;
    }
    const ariaHidden = typeof node.getAttribute === "function" ? node.getAttribute("aria-hidden") : node.ariaHidden;
    if (String(ariaHidden || "").trim().toLowerCase() === "true") return true;
    if (node.style) {
      if (node.style.pointerEvents === "none" || node.style.display === "none" || node.style.visibility === "hidden" || node.style.cursor === "not-allowed") return true;
      const op = parseFloat(node.style.opacity);
      if (Number.isFinite(op) && op < 0.65) return true;
    }
    return false;
  };
  if (checkNode(el, !ignoreTabIndex)) return true;
  if (typeof el.closest === "function") {
    const disabledAncestor = el.closest('[aria-disabled="true"], [disabled]');
    if (disabledAncestor && disabledAncestor !== el) return true;
    const interactiveOwner = el.closest('[role="menuitem"], [role="button"], button');
    if (interactiveOwner && interactiveOwner !== el && checkNode(interactiveOwner, !ignoreTabIndex)) return true;
  }
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    try {
      const cs = window.getComputedStyle(el);
      if (cs) {
        if (cs.pointerEvents === "none" || cs.display === "none" || cs.visibility === "hidden" || cs.cursor === "not-allowed") return true;
        const op = parseFloat(cs.opacity);
        if (Number.isFinite(op) && op < 0.65) return true;
      }
    } catch (_) {}
  }
  return false;
}

function isForbiddenNavigationOrEditTarget(el) {
  if (!el) return true;
  const tag = String(el.tagName || "").toUpperCase();
  const getHref = (node) => (typeof node?.getAttribute === "function" ? node.getAttribute("href") : node?.href) || "";
  const href = String(getHref(el) || "").toLowerCase();
  if (tag === "A" && href) return true;
  if (/\/marketplace\/edit|listing_id=|\/marketplace\/item/i.test(href)) return true;
  if (typeof el.closest === "function") {
    const linkAncestor = el.closest("a[href]");
    if (linkAncestor) return true;
  }
  if (typeof el.querySelector === "function") {
    const childLink = el.querySelector('a[href*="/marketplace/edit"], a[href*="listing_id="], a[href*="/marketplace/item"]');
    if (childLink) return true;
  }
  return false;
}

function isRenewActionLabel(rawText, includeRelist = false) {
  const txt = normalizeActionText(rawText);
  if (!txt) return false;
  if (hasForbiddenRenewText(txt)) return false;
  if (hasCooldownIndicator(txt)) return false;
  if (DIRECT_RENEW_ACTION_LABELS.has(txt)) return true;
  if (includeRelist && RELIST_RENEW_ACTION_LABELS.has(txt)) return true;
  return false;
}

function isSafeRenewElement(el, includeRelist = false) {
  if (!el) return false;
  if (el.id && String(el.id).includes("haibane")) return false;
  if (typeof el.closest === "function") {
    if (el.closest("#haibane-sync-widget, #haibane-sync-pill, #haibane-floating-toast, #haibane-publish-hud, #haibane-group-sharer-banner")) {
      return false;
    }
    const dialog = el.closest('div[role="dialog"]');
    if (dialog && !el.closest('div[role="menu"], [role="menu"]')) {
      const dlgTxt = normalizeActionText(dialog.innerText || dialog.textContent || "");
      if (dlgTxt.includes("publicar en más lugares") || dlgTxt.includes("publicar en mas lugares") || dlgTxt.includes("editar publicación") || dlgTxt.includes("editar publicacion")) {
        return false;
      }
    }
  }
  if (typeof el.querySelector === "function" && el.querySelector('[aria-disabled="true"], [disabled]')) return false;
  if (isForbiddenNavigationOrEditTarget(el)) return false;
  if (isElementDisabledOrInactive(el)) return false;
  const txt = normalizeActionText(el.innerText || el.textContent || "");
  const aria = normalizeActionText(typeof el.getAttribute === "function" ? el.getAttribute("aria-label") : (el.ariaLabel || ""));
  if (hasForbiddenRenewText(txt) || hasForbiddenRenewText(aria)) return false;
  if (hasCooldownIndicator(txt) || hasCooldownIndicator(aria)) return false;
  return (txt ? isRenewActionLabel(txt, includeRelist) : false) || (aria ? isRenewActionLabel(aria, includeRelist) : false);
}

function isSafeDeleteMenuItem(el) {
  if (!el) return false;
  if (isForbiddenNavigationOrEditTarget(el)) return false;
  if (isElementDisabledOrInactive(el, { ignoreTabIndex: true })) return false;
  const txt = normalizeActionText(el.innerText || el.textContent || (typeof el.getAttribute === "function" ? el.getAttribute("aria-label") : "") || "");
  if (!txt) return false;
  if (
    txt.includes("cancelar") ||
    txt.includes("cancel") ||
    txt.includes("cerrar") ||
    txt.includes("editar") ||
    /\bedit\b/i.test(txt) ||
    txt.includes("publicar en más") ||
    txt.includes("publicar en mas") ||
    txt.includes("list in more") ||
    txt.includes("marcar como") ||
    txt.includes("mark as") ||
    txt.includes("renovar") ||
    txt.includes("renew")
  ) {
    return false;
  }
  return (
    txt === "eliminar publicación" ||
    txt === "eliminar publicacion" ||
    txt === "eliminar artículo" ||
    txt === "eliminar articulo" ||
    txt === "delete listing" ||
    txt === "eliminar" ||
    txt === "delete"
  );
}

function findCardMenuButton(cardEl) {
  if (!cardEl || typeof cardEl.querySelectorAll !== "function") return null;
  if (cardEl.getAttribute?.("role") === "dialog" || cardEl.closest?.('div[role="dialog"]')) return null;
  const buttons = Array.from(cardEl.querySelectorAll('div[role="button"], button'));
  const safeButtons = buttons.filter(b => {
    if (!b || (b.id && String(b.id).includes("haibane"))) return false;
    if (b.closest?.('div[role="dialog"]')) return false;
    if (isElementDisabledOrInactive(b, { ignoreTabIndex: true })) return false;
    if (isForbiddenNavigationOrEditTarget(b)) return false;
    const aria = normalizeActionText(typeof b.getAttribute === "function" ? b.getAttribute("aria-label") : (b.ariaLabel || ""));
    const txt = normalizeActionText(b.innerText || b.textContent || "");
    const combined = `${aria} ${txt}`.trim();
    if (
      combined.includes("publicar en más") ||
      combined.includes("publicar en mas") ||
      combined.includes("list in more") ||
      combined.includes("editar") ||
      /\bedit\b/i.test(combined) ||
      combined.includes("eliminar") ||
      /\bdelete\b/i.test(combined) ||
      combined.includes("marcar como") ||
      combined.includes("mark as") ||
      combined.includes("promocionar") ||
      combined.includes("boost") ||
      combined.includes("compartir") ||
      combined.includes("share") ||
      combined.includes("ver publicación") ||
      combined.includes("ver publicacion") ||
      combined.includes("ver mensajes") ||
      combined.includes("más información") ||
      combined.includes("mas informacion") ||
      /\b(?:informaci[oó]n|info|ayuda|help)\b/i.test(combined) ||
      combined.includes("agotado") ||
      combined.includes("vendido") ||
      combined.includes("disponible") ||
      combined.includes("renovar") ||
      /\brenew\b/i.test(combined)
    ) {
      return false;
    }
    return true;
  });

  const popupBtn = safeButtons.find(b => {
    const hp = typeof b.getAttribute === "function" ? b.getAttribute("aria-haspopup") : b.ariaHasPopup;
    return hp === "menu" || hp === "true";
  });
  if (popupBtn) return popupBtn;

  const exactLabelBtn = safeButtons.find(b => {
    const aria = normalizeActionText(typeof b.getAttribute === "function" ? b.getAttribute("aria-label") : (b.ariaLabel || ""));
    const txt = normalizeActionText(b.innerText || b.textContent || "");
    const re = /^(?:m[aá]s(?:\s+opciones(?:\s+para\b.*)?)?|opciones(?:\s+de\b.*)?|acciones(?:\s+de\b.*)?|more(?:\s+options(?:\s+for\b.*)?)?|\.\.\.|…)$/i;
    return re.test(aria) || re.test(txt);
  });
  if (exactLabelBtn) return exactLabelBtn;

  const iconOnlyBtns = safeButtons.filter(b => {
    const txt = normalizeActionText(b.innerText || b.textContent || "");
    if (txt && txt !== "..." && txt !== "…") return false;
    return Boolean(b.querySelector?.("svg") || b.querySelector?.("i") || txt === "..." || txt === "…");
  });
  return iconOnlyBtns[iconOnlyBtns.length - 1] || null;
}

async function closeOpenMenusWithEscape(menuBtn = null) {
  const keyInit = { key: "Escape", bubbles: true, cancelable: true, composed: true };
  const dispatchEsc = (target) => {
    try {
      if (target && typeof target.dispatchEvent === "function") {
        target.dispatchEvent(new KeyboardEvent("keydown", keyInit));
        target.dispatchEvent(new KeyboardEvent("keyup", keyInit));
      }
    } catch (_) {}
  };

  const openMenus = Array.from(document.querySelectorAll('div[role="menu"]'));
  for (const m of openMenus) dispatchEsc(m);
  if (document.activeElement && document.activeElement !== document.body) {
    dispatchEsc(document.activeElement);
  }
  if (menuBtn) dispatchEsc(menuBtn);
  dispatchEsc(document);
  if (typeof window !== "undefined") dispatchEsc(window);

  for (let attempt = 0; attempt < 6; attempt++) {
    await new Promise(r => setTimeout(r, 80));
    const remaining = Array.from(document.querySelectorAll('div[role="menu"]')).filter(m => {
      if (typeof document.body?.contains === "function" && !document.body.contains(m)) return false;
      return m.style?.display !== "none" && m.style?.visibility !== "hidden";
    });
    if (remaining.length === 0) return true;
    dispatchEsc(remaining[0]);
    dispatchEsc(document);
  }
  return Array.from(document.querySelectorAll('div[role="menu"]')).length === 0;
}

/**
 * Auto-renovación rápida de visibilidad en Facebook Marketplace (Bump nativo de 1-clic).
 * Incluye auto-scroll progresivo, detección dentro del menú ⋯, opción "Volver a publicar este artículo",
 * pre-conteo seguro sin clics erróneos y pausa humana aleatoria (1.2s–2.2s) entre clics.
 */
async function autoClickFacebookRenewButtons(options = {}) {
  const { includeRelist = false, dryRunCountOnly = false } = options || {};
  if (!window.location.href.includes("/marketplace/you/selling")) {
    showHaibaneToast("⚠️ Debes estar en facebook.com/marketplace/you/selling");
    return {
      success: false,
      availableCount: 0,
      count: 0,
      error: "Abre la sección 'Tus publicaciones' en Facebook Marketplace para renovar."
    };
  }

  showHaibaneToast(dryRunCountOnly
    ? "🔍 Cargando y contando publicaciones disponibles para renovar..."
    : "🔍 Cargando publicaciones en pantalla antes de renovar...");
  await scrollSellingPageProgressively(10);
  await closeOpenMenusWithEscape();

  // 1. Localizar botones directos visibles y habilitados en la página (evitar duplicados anidados)
  const allActionEls = Array.from(document.querySelectorAll('div[role="button"], button, span[role="button"]'));
  const rawRenewButtons = allActionEls.filter(btn => isSafeRenewElement(btn, includeRelist));
  const renewButtons = rawRenewButtons.filter((btn, i) =>
    !rawRenewButtons.some((other, j) => j !== i && typeof other.contains === "function" && other.contains(btn))
  );

  // 2. Identificar tarjetas disponibles sin botón directo ni duplicadas para revisar menú contextual ⋯
  const cards = getScannableListings(true, false);
  const seenMenuBtns = new Set();
  const cardsForMenuCheck = cards.filter(card => {
    if (!card.element) return false;
    if (card.element.getAttribute?.("role") === "dialog" || card.element.closest?.('div[role="dialog"]')) return false;
    if (renewButtons.some(btn => card.element.contains(btn))) return false;
    const menuBtn = findCardMenuButton(card.element);
    if (!menuBtn || seenMenuBtns.has(menuBtn)) return false;
    seenMenuBtns.add(menuBtn);
    return true;
  });

  let availableCount = renewButtons.length;
  let renewedCount = 0;

  if (dryRunCountOnly) {
    let menuMatches = 0;
    for (const card of cardsForMenuCheck) {
      const menuBtn = findCardMenuButton(card.element);
      if (!menuBtn) continue;
      try {
        await closeOpenMenusWithEscape();
        if (getActiveConfirmationDialog()) continue;
        menuBtn.scrollIntoView?.({ block: "center", inline: "nearest" });
        await new Promise(r => setTimeout(r, 150));
        await triggerFacebookClick(menuBtn);
        let foundInMenu = false;
        for (let attempt = 0; attempt < 4; attempt++) {
          await new Promise(r => setTimeout(r, 180));
          const menuEls = Array.from(document.querySelectorAll('div[role="menu"] div[role="menuitem"], div[role="menu"] [role="menuitem"], div[role="menu"] div[role="button"]'));
          if (menuEls.some(el => isSafeRenewElement(el, includeRelist))) {
            foundInMenu = true;
            break;
          }
        }
        if (foundInMenu) menuMatches++;
      } catch (_) {
      } finally {
        await closeOpenMenusWithEscape(menuBtn);
      }
    }
    availableCount += menuMatches;
    showHaibaneToast(`⚡ Detectadas ${availableCount} publicación(es) listas para renovar.`);
    return {
      success: true,
      availableCount,
      count: 0,
      message: `${availableCount} publicación(es) disponibles para renovar.`
    };
  }

  if (renewButtons.length > 0) {
    showHaibaneToast(`⚡ Detectadas ${renewButtons.length} publicaciones directas para renovar. Procesando...`);
    for (let i = 0; i < renewButtons.length; i++) {
      const btn = renewButtons[i];
      if (!isSafeRenewElement(btn, includeRelist)) continue;
      try {
        btn.scrollIntoView({ behavior: "smooth", block: "center" });
        await new Promise(r => setTimeout(r, 450));
        if (!isSafeRenewElement(btn, includeRelist)) continue;
        await triggerFacebookClick(btn);
        renewedCount++;
        showHaibaneToast(`✓ [${renewedCount}/${renewButtons.length}] Publicación renovada con éxito.`);
        const delayMs = 1200 + Math.floor(Math.random() * 1001);
        await new Promise(r => setTimeout(r, delayMs));

        const confirmDialog = getActiveConfirmationDialog();
        if (confirmDialog) {
          await closeDialogSafely(confirmDialog);
          await new Promise(r => setTimeout(r, 350));
        }
      } catch (err) {
        console.warn("[Haibane Sync] Error pulsando botón renovar:", err);
      }
    }
  }

  // 3. Revisar menú ⋯ de tarjetas sin botón directo
  for (const card of cardsForMenuCheck) {
    const menuBtn = findCardMenuButton(card.element);
    if (!menuBtn) continue;

    try {
      await closeOpenMenusWithEscape();
      menuBtn.scrollIntoView({ behavior: "smooth", block: "center" });
      await new Promise(r => setTimeout(r, 300));
      await triggerFacebookClick(menuBtn);
      let targetItem = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        await new Promise(r => setTimeout(r, 200));
        const menuEls = Array.from(document.querySelectorAll('div[role="menu"] div[role="menuitem"], div[role="menu"] [role="menuitem"], div[role="menu"] div[role="button"]'));
        targetItem = menuEls.find(el => isSafeRenewElement(el, includeRelist));
        if (targetItem) break;
      }

      if (targetItem && isSafeRenewElement(targetItem, includeRelist)) {
        availableCount++;
        await triggerFacebookClick(targetItem);
        renewedCount++;
        showHaibaneToast(`✓ Renovada desde menú ⋯ (${renewedCount}): "${card.fbTitle}"`);
        const delayMs = 1200 + Math.floor(Math.random() * 1001);
        await new Promise(r => setTimeout(r, delayMs));
        const confirmDialog = getActiveConfirmationDialog();
        if (confirmDialog) {
          await closeDialogSafely(confirmDialog);
          await new Promise(r => setTimeout(r, 350));
        }
      }
    } catch (err) {
      console.warn("[Haibane Sync] Error revisando menú ⋯ para renovar:", err);
    } finally {
      await closeOpenMenusWithEscape(menuBtn);
    }
  }

  if (renewedCount > 0) {
    showHaibaneToast(`🎉 ¡Éxito! Se renovaron ${renewedCount} de ${availableCount} publicaciones en Facebook Marketplace.`);
    return {
      success: true,
      availableCount,
      count: renewedCount,
      message: `Se renovaron ${renewedCount} publicaciones exitosamente.`
    };
  }

  showHaibaneToast("✓ No hay botones de 'Renovar' pendientes en este momento (FB habilita cada 7 días).");
  return {
    success: true,
    availableCount,
    count: 0,
    message: "No se encontraron botones de renovación pendientes en este momento. Facebook permite renovar cada 7 días. Para anuncios estancados o sin visitas, usa 'Re-publicar de cero'."
  };
}

/**
 * FASE 1: Enlace Preventivo y Anti-Duplicados
 * Escanea las publicaciones en pantalla y las empareja con el catálogo web sin duplicar.
 */
async function linkExistingMarketplaceTwins() {
  const info = document.getElementById("haibane-sync-info");
  if (info) info.textContent = "Escaneando publicaciones para enlazar gemelos...";

  if (!cachedWebProducts || cachedWebProducts.length === 0) {
    await loadCatalogProducts();
  }

  const isSellingPage = window.location.href.includes("/marketplace/you/selling");
  const listings = await collectScannableListingsWithScroll(false, false, 8);

  if (listings.length === 0) {
    if (info) {
      info.textContent = isSellingPage 
        ? "No se encontraron publicaciones en pantalla." 
        : "💡 Abre 'Tus publicaciones' (/marketplace/you/selling) para enlazar todo.";
    }
    return;
  }

  let newlyLinked = 0;
  let alreadyLinked = 0;
  const activeFbListingIds = new Set(listings.map(l => String(l.fbListingId)).filter(Boolean));

  for (const item of listings) {
    const { fbListingId, fbTitle, lines } = item;

    // 1. Verificar si ya está enlazado directamente
    const existingTwin = cachedWebProducts.find(p => fbListingId && String(p.facebookListingId) === String(fbListingId));
    if (existingTwin) {
      alreadyLinked++;
      continue;
    }

    // 2. Matching por similitud de producto (desacoplado de discrepancias de precio previo)
    let bestMatch = null;
    let highestScore = 0;

    for (const prod of cachedWebProducts) {
      // Si ya tiene otro ID de Facebook que aún está activo en pantalla, no robar el enlace
      if (prod.facebookListingId && fbListingId && String(prod.facebookListingId) !== String(fbListingId)) {
        if (activeFbListingIds.has(String(prod.facebookListingId))) {
          continue;
        }
      }

      const score = Math.max(
        computeProductMatchScore(prod.title, fbTitle || ""),
        ...lines.map(l => computeProductMatchScore(prod.title, l))
      );

      if (score > highestScore && score >= 0.70) {
        highestScore = score;
        bestMatch = prod;
      }
    }

    if (bestMatch && fbListingId) {
      const isRelink = Boolean(bestMatch.facebookListingId && String(bestMatch.facebookListingId) !== String(fbListingId));
      console.log(`🔗 Emparejamiento Gemelo ${isRelink ? 'Actualizado' : 'Detectado'}: Web "${bestMatch.title}" <==> FB "${fbTitle}" (#${fbListingId})`);
      const res = await safeSendMessageWithTimeout({
        action: "LINK_PRODUCT_TO_FB",
        productId: bestMatch.id,
        fbListingId: fbListingId,
        fbUrl: `https://www.facebook.com/marketplace/item/${fbListingId}/`,
        collection: bestMatch._collection || activeSyncCollection || "rewards_catalog"
      }, 5000);
      if (res && res.success) {
        bestMatch.facebookListingId = fbListingId;
        newlyLinked++;
        if (info) info.textContent = isRelink ? `✓ Re-vinculado: "${bestMatch.title}" con nuevo FB #${fbListingId}` : `✓ Enlazado: "${bestMatch.title}" con FB #${fbListingId}`;
        chrome.runtime?.sendMessage({ action: "CATALOG_UPDATED", productId: bestMatch.id, fbListingId });
      }
    }
  }

  if (newlyLinked > 0) {
    loadCatalogProducts(() => {
      chrome.runtime?.sendMessage({ action: "CATALOG_UPDATED" });
    });
  }

  if (info) {
    if (newlyLinked > 0) {
      info.textContent = `✓ ${newlyLinked} nuevo(s) gemelo(s) enlazado(s). (${alreadyLinked} ya estaban al día).`;
    } else {
      info.textContent = alreadyLinked > 0 
        ? `✓ ${alreadyLinked} gemelos confirmados (${listings.length} detectados en pantalla).` 
        : `✓ ${listings.length} publicaciones activas detectadas en Facebook.`;
    }
  }
}

/**
 * FASE 2: Detecta productos en la Web que no están en Facebook y ofrece publicarlos
 */
async function checkOrphanWebProducts() {
  if (!cachedWebProducts || cachedWebProducts.length === 0) {
    await loadCatalogProducts();
  }
  const orphans = cachedWebProducts.filter(p => !p.facebookListingId && p.status === "ACTIVE");
  const info = document.getElementById("haibane-sync-info");
  if (orphans.length === 0) {
    if (info) info.textContent = "Todos los productos activos ya están en Facebook.";
    return;
  }
  const target = orphans[0];
  if (confirm(`Tienes ${orphans.length} producto(s) en la web sin publicar en Facebook.\n\n¿Deseas abrir el creador asistido para "${target.title}"?`)) {
    safeSendMessage({
      action: "OPEN_FB_CREATE_TAB",
      productId: target.id
    });
  }
}

/**
 * Audita las publicaciones visibles en la pantalla de Marketplace.
 * Detecta si se cambiaron precios desde el teléfono y actualiza Firestore.
 */
async function auditMarketplaceListings() {
  const scanBtn = document.getElementById("haibane-btn-scan-now");
  if (scanBtn?.disabled) return;
  const originalBtnText = scanBtn ? scanBtn.textContent : "";
  if (scanBtn) {
    scanBtn.disabled = true;
    scanBtn.textContent = "⏳ Auditando...";
  }

  const info = document.getElementById("haibane-sync-info");
  if (info) info.textContent = "Escaneando precios y estado en pantalla...";

  let updatedCount = 0;
  let listings = [];
  const auditedProductIds = new Set();
  const auditedFbListingIds = new Set();

  try {
    if (!cachedWebProducts || cachedWebProducts.length === 0) {
      await loadCatalogProducts();
    }
    listings = await collectScannableListingsWithScroll(false, true, 8);

    if (listings.length === 0) {
      if (info) info.textContent = "No hay publicaciones visibles para auditar.";
      return;
    }

    const HIGH_END_REGEX = /(laptop|computadora|notebook|predator|helios|rtx\s*\d+|gtx\s*\d+|radeon|intel\s*(core\s*)?ultra|core\s*i[79]|ryzen\s*[79]|macbook|torre\s*gamer|pc\s*gamer)/i;
    const ACCESSORY_REGEX = /(auricular|audifono|audífono|headset|earphone|headphone|earbuds|mouse|raton|ratón|teclado|keyboard|pad|alfombrilla|fan|soplador|aspiradora|turbina|cable|adaptador|cargador|charger|funda|case|stand|soporte|mando|control|gamepad|grip|powerbank|power\s*bank|bateria|batería|repetidor|extender|hub|dock|limpiador|protector|mica|vidrio)/i;

    for (const { fbListingId, fbTitle, lines, priceLine, textContent } of listings) {
      if (fbListingId && auditedFbListingIds.has(String(fbListingId))) continue;

      const isSoldOnFb = isListingSold(textContent, lines);
      const rawPrice = parseMarketplacePrice(priceLine || textContent);

      // Si NO está vendido en Facebook, requerir precio válido mayor a 10
      if (!isSoldOnFb) {
        if (rawPrice === null || rawPrice <= 0) continue;
        if (rawPrice <= 10) {
          console.log(`[Haibane Sync] Precio simbólico/gancho en FB (${rawPrice}) para "${fbTitle}". Omitiendo sincronización.`);
          continue;
        }
      }

      for (const prod of cachedWebProducts) {
        if (auditedProductIds.has(prod.id)) continue;

        const isDirectTwin = Boolean(fbListingId && prod.facebookListingId && String(prod.facebookListingId) === String(fbListingId));
        const matchScore = Math.max(
          computeProductMatchScore(prod.title, fbTitle || ""),
          ...lines.map(l => computeProductMatchScore(prod.title, l))
        );
        const isMatch = isDirectTwin || matchScore >= 0.70;

        if (isMatch) {
          auditedProductIds.add(prod.id);
          if (fbListingId) auditedFbListingIds.add(String(fbListingId));

          if (isSoldOnFb && prod.status !== "SOLD_OUT") {
            console.log(`✦ "${prod.title}" marcada como VENDIDA en Facebook. Sincronizando...`);
            const res = await safeSendMessageWithTimeout({
              action: "MARK_SOLD_IN_FIRESTORE",
              productId: prod.id,
              collection: prod._collection || activeSyncCollection
            }, 8000);
            if (res && res.success && res.result !== false) {
              prod.status = "SOLD_OUT";
              prod.stock = 0;
              updatedCount++;
              if (info) info.textContent = `✓ "${prod.title}" marcado como AGOTADO`;
              chrome.runtime?.sendMessage({ action: "CATALOG_UPDATED", productId: prod.id, status: "SOLD_OUT", stock: 0 });
            }
          } else if (!isSoldOnFb) {
            // Publicación ACTIVA en Facebook: Si en la tienda web estaba erróneamente como SOLD_OUT, restaurarla
            if (prod.status === "SOLD_OUT") {
              console.log(`✦ "${prod.title}" está ACTIVA en Facebook. Restaurando a ACTIVE en tienda web...`);
              const reactRes = await safeSendMessageWithTimeout({
                action: "REACTIVATE_PRODUCT_IN_FIRESTORE",
                productId: prod.id,
                collection: prod._collection || activeSyncCollection
              }, 8000);
              if (reactRes && reactRes.success && reactRes.result !== false) {
                prod.status = "ACTIVE";
                if (typeof prod.stock === "number" && prod.stock <= 0) prod.stock = 1;
                updatedCount++;
                if (info) info.textContent = `✓ "${prod.title}" reactivado a DISPONIBLE`;
                chrome.runtime?.sendMessage({ action: "CATALOG_UPDATED", productId: prod.id, status: "ACTIVE" });
              }
            }

            if (rawPrice !== null && rawPrice > 10) {
              // Normalización bimoneda de precios canónicos de Facebook
              const isAccessory = ACCESSORY_REGEX.test(prod.title || fbTitle || "");
              const isHighEnd = !isAccessory && HIGH_END_REGEX.test(prod.title || fbTitle || "");

              let newUsd = 0;
              let newNio = 0;

              if (isHighEnd && rawPrice >= 250 && rawPrice < 5000) {
                // Hardware de alto valor publicado en Dólares ($1,100 USD -> C$ 40,700 NIO)
                newUsd = Number(rawPrice.toFixed(2));
                newNio = Math.round(newUsd * 37.0);
              } else if (isHighEnd && rawPrice >= 5000) {
                newNio = Math.round(rawPrice);
                newUsd = Number((newNio / 37.0).toFixed(2));
              } else {
                // Catálogo general publicado en Córdobas (C$ 850, C$ 1350, C$ 650, etc.)
                newNio = Math.round(rawPrice);
                newUsd = Number((newNio / 37.0).toFixed(2));
              }

              const currentNio = Number(prod.priceNio || Math.round((prod.priceUsd || 0) * 37.0));
              const currentUsd = Number(prod.priceUsd || (currentNio / 37.0));
              const diffNio = Math.abs(newNio - currentNio);
              const diffUsd = Math.abs(newUsd - currentUsd);

              // Protección contra caídas extremas artificiales (> 80% de desplome no autorizado)
              if (currentNio >= 200 && newNio < currentNio * 0.2) {
                console.warn(`[Haibane Sync] Desplome anormal descartado para "${prod.title}": FB=C$${newNio} vs Web=C$${currentNio}.`);
                continue;
              }

              if (diffNio >= 5 || diffUsd >= 0.20) {
                console.log(`✦ Desfase detectado para "${prod.title}": Web=C$${currentNio} ($${currentUsd}) vs FB=C$${newNio} ($${newUsd})`);
                const res = await safeSendMessageWithTimeout({
                  action: "SYNC_PRICE_TO_FIRESTORE",
                  productId: prod.id,
                  newPriceUsd: newUsd,
                  newPriceNio: newNio,
                  fbListingId: fbListingId || prod.facebookListingId || "",
                  maxDiscountPct: prod.maxDiscountPct !== undefined ? prod.maxDiscountPct : 10,
                  rewardType: isComboProduct(prod) ? "COMBO" : (prod.rewardType || null),
                  collection: prod._collection || activeSyncCollection
                }, 8000);
                if (res && res.success) {
                  prod.priceUsd = newUsd;
                  prod.priceNio = newNio;
                  if (fbListingId) prod.facebookListingId = fbListingId;
                  updatedCount++;
                  if (info) info.textContent = `✓ Actualizado "${prod.title}" -> C$ ${newNio.toLocaleString()} ($${newUsd} USD)`;
                  chrome.runtime?.sendMessage({ action: "CATALOG_UPDATED", productId: prod.id, priceNio: newNio, priceUsd: newUsd, fbListingId });
                }
              }
            }
          }
          break; // Coincidencia procesada para esta publicación
        }
      }
    }

    if (updatedCount > 0) {
      loadCatalogProducts(() => {
        chrome.runtime?.sendMessage({ action: "CATALOG_UPDATED" });
      });
    }
  } catch (err) {
    console.error("[Haibane Sync] Error en auditMarketplaceListings:", err);
    if (info) info.textContent = `⚠️ Error en auditoría: ${err?.message || "Desconocido"}`;
  } finally {
    if (scanBtn) {
      scanBtn.disabled = false;
      scanBtn.textContent = originalBtnText || "🔄 Auditar Precios";
    }
    if (info && !info.textContent.startsWith("⚠️")) {
      info.textContent = updatedCount > 0 
        ? `✓ ${updatedCount} precio(s)/estado(s) sincronizado(s) con éxito.` 
        : `✓ Todo sincronizado (${listings.length} publicaciones analizadas).`;
    }
  }
}

/**
 * Extrae las publicaciones visibles en la pestaña y las envía hacia la API web
 */
function exportMarketplaceListingsToWeb() {
  const info = document.getElementById("haibane-sync-info");
  if (info) info.textContent = "Extrayendo publicaciones en pantalla...";

  const listingLinks = Array.from(document.querySelectorAll('a[href*="/marketplace/item/"]'));
  const foundListings = [];
  const seenIds = new Set();

  listingLinks.forEach(link => {
    const parent = link.closest('div[role="article"]') || link.parentElement;
    if (!parent) return;

    const href = link.getAttribute("href") || "";
    const idMatch = href.match(/\/marketplace\/item\/(\d+)/);
    const fbListingId = idMatch ? idMatch[1] : null;
    if (!fbListingId || seenIds.has(fbListingId)) return;
    seenIds.add(fbListingId);

    const textContent = parent.innerText || "";
    const lines = textContent.split("\n").map(l => l.trim()).filter(Boolean);

    const allImgs = Array.from(parent.querySelectorAll("img"));
    const fbPhotos = [];
    allImgs.forEach(img => {
      const src = img.src || img.getAttribute("data-src") || "";
      if (!src || !src.startsWith("http")) return;
      if (src.includes("rsrc.php") || src.includes("/emoji.php") || src.includes("data:image/svg")) return;
      if (img.naturalWidth > 0 && img.naturalWidth < 45) return;
      if (!fbPhotos.includes(src)) fbPhotos.push(src);
    });

    const priceLine = lines.find(l => l.includes("$") || l.includes("C$") || /^\d+(\.\d+)?$/.test(l));
    const rawPrice = parsePriceFromText(priceLine) || 0;
    const isUsd = (priceLine || "").includes("$") && !(priceLine || "").includes("C$");

    const titleCandidates = lines.filter(l => l !== priceLine && !l.toLowerCase().includes("vendid") && !l.toLowerCase().includes("agotad") && l.length > 3);
    const title = titleCandidates[0] || "Producto de Facebook Marketplace";

    foundListings.push({
      listingId: fbListingId,
      title: title,
      rawPrice: rawPrice,
      currency: isUsd ? "USD" : (rawPrice <= 200 ? "USD" : "NIO"),
      imageUrl: fbPhotos[0] || "",
      images: fbPhotos,
      fbPhotos: fbPhotos,
      description: textContent
    });
  });

  if (foundListings.length === 0) {
    if (info) info.textContent = "No se detectaron publicaciones en esta vista.";
    return;
  }

  if (info) info.textContent = `Enviando ${foundListings.length} a la web con IA...`;

  safeSendMessage({
    action: "EXPORT_LISTINGS_TO_WEB",
    listings: foundListings
  }, (res) => {
    if (res && res.success) {
      if (info) info.textContent = `✓ ${foundListings.length} exportados con éxito a la web.`;
    } else {
      if (info) info.textContent = `Aviso: ${res?.error || "Revisa la consola"}`;
    }
  });
}

function dataUrlToBlob(dataUrl) {
  if (!dataUrl || !dataUrl.startsWith("data:")) return null;
  try {
    const parts = dataUrl.split(",");
    const mime = parts[0].match(/:(.*?);/)?.[1] || "image/jpeg";
    const bstr = atob(parts[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    return new Blob([u8arr], { type: mime });
  } catch {
    return null;
  }
}

let photosInjectedForProduct = null;
let photosInjectedLock = false;

/**
 * Genera un slide HD 800x800 con código QR oficial para el catálogo web
 */
async function generateQrCardDataUrl() {
  return new Promise((resolve) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 800;
      const ctx = canvas.getContext("2d");

      // Fondo oscuro cyberpunk
      const grad = ctx.createLinearGradient(0, 0, 800, 800);
      grad.addColorStop(0, "#090d16");
      grad.addColorStop(1, "#1e1035");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 800, 800);

      // Marco neón
      ctx.strokeStyle = "#a855f7";
      ctx.lineWidth = 6;
      ctx.strokeRect(20, 20, 760, 760);

      // Encabezado
      ctx.fillStyle = "#c084fc";
      ctx.font = "bold 24px -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("✦ THE WIRED CLUB // MELTYDEAYS ✦", 400, 75);

      ctx.fillStyle = "#ffffff";
      ctx.font = "900 34px -apple-system, sans-serif";
      ctx.fillText("TIENDA WEB OFICIAL", 400, 125);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 20px -apple-system, sans-serif";
      ctx.fillText("Escanea con tu celular para explorar el catálogo completo", 400, 160);

      // Marco blanco del QR
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(190, 195, 420, 420, 16);
      } else {
        ctx.rect(190, 195, 420, 420);
      }
      ctx.fill();

      const qrImg = new Image();
      qrImg.crossOrigin = "anonymous";
      qrImg.onload = () => {
        ctx.drawImage(qrImg, 210, 215, 380, 380);

        ctx.fillStyle = "#fbbf24";
        ctx.font = "bold 24px -apple-system, sans-serif";
        ctx.fillText("🎁 BONO DE BIENVENIDA: $5 USD (250 WP)", 400, 665);

        ctx.fillStyle = "#38bdf8";
        ctx.font = "bold 20px monospace";
        ctx.fillText("https://meltydeays-wired-club.vercel.app", 400, 705);

        ctx.fillStyle = "#cbd5e1";
        ctx.font = "18px -apple-system, sans-serif";
        ctx.fillText("📲 WhatsApp: 5843-8412 · Entregas y envíos nacionales", 400, 745);

        resolve(canvas.toDataURL("image/jpeg", 0.92));
      };
      qrImg.onerror = () => {
        ctx.fillStyle = "#0f172a";
        ctx.font = "bold 20px monospace";
        ctx.fillText("meltydeays-wired-club.vercel.app", 400, 410);
        resolve(canvas.toDataURL("image/jpeg", 0.92));
      };
      qrImg.src = "https://api.qrserver.com/v1/create-qr-code/?size=380x380&data=https%3A%2F%2Fmeltydeays-wired-club.vercel.app&margin=10";
    } catch (e) {
      resolve(null);
    }
  });
}

const _fbListingPhotosCache = new Map();

/**
 * Obtiene todas las fotografías originales en alta resolución y sin recorte
 * de una publicación de Facebook Marketplace consultando su página nativa /marketplace/item/<id>/
 * @param {string} listingId ID numérico de la publicación
 * @returns {Promise<string[]>} Lista de URLs de fotos HD sin recorte
 */
async function fetchAllListingPhotosFromFacebook(listingId) {
  const cleanId = String(listingId || "").replace(/\D/g, "");
  if (!cleanId || cleanId.length < 5) return [];

  if (_fbListingPhotosCache.has(cleanId)) {
    return _fbListingPhotosCache.get(cleanId);
  }

  try {
    const res = await fetch(`https://www.facebook.com/marketplace/item/${cleanId}/`, {
      credentials: "include",
      headers: {
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      }
    });
    if (!res.ok) {
      console.warn(`Haibane: Respuesta ${res.status} al consultar fotos de /marketplace/item/${cleanId}/`);
      return [];
    }
    const html = await res.text();
    const photos = extractHighResPhotosFromFacebookHtml(html, cleanId);
    if (photos.length > 0) {
      _fbListingPhotosCache.set(cleanId, photos);
    }
    return photos;
  } catch (err) {
    console.warn("Haibane: Error de red al consultar fotos completas en Facebook:", err);
    return [];
  }
}

/**
 * Extrae URLs de fotos en alta resolución desde el HTML / GraphQL inicial de una publicación de Facebook.
 * Soporta estructuras Relay connection (edges/node), primary_listing_photo y aislamiento por ID numérico.
 * @param {string} html Contenido HTML de la página del producto
 * @param {string} [listingId] ID numérico de la publicación para delimitar el contexto
 * @returns {string[]} Lista de URLs de imágenes HD ordenadas y deduplicadas (máximo 5)
 */
function extractHighResPhotosFromFacebookHtml(html, listingId = "") {
  if (!html || typeof html !== "string") return [];
  // 1. Decodificar barras invertidas y entidades HTML de query strings (&amp; -> &)
  const unescaped = html.replaceAll("\\/", "/").replaceAll("&amp;", "&");
  const cleanId = String(listingId || "").replace(/\D/g, "");

  const photos = [];
  const seenUrls = new Set();

  function addPhoto(url) {
    if (!url || typeof url !== "string") return;
    let clean = url.replaceAll("&amp;", "&").replace(/["'\\].*$/, "").trim();
    // REGLA FUNDAMENTAL DE FACEBOOK:
    // /t39.30808-1/ = Avatares y fotos de perfil (DESCARTAR SIEMPRE)
    // /t39.30808-6/ = Fotografías de publicaciones y Marketplace (ACEPTAR)
    if (clean.includes("/t39.30808-1/") || clean.includes("avatar") || clean.includes("profile")) return;
    if (!clean.includes("/t39.30808-6/")) return;
    if (clean.includes("rsrc.php") || clean.includes("static.xx") || clean.includes("emoji")) return;

    if (!seenUrls.has(clean)) {
      seenUrls.add(clean);
      photos.push(clean);
    }
  }

  // 1. Portada principal OpenGraph / Meta / Link
  const ogMatches = [
    ...unescaped.matchAll(/<meta\s+[^>]*property=["'](?:og:image|image)["'][^>]*content=["'](https:\/\/[^"'\s]+)["']/gi),
    ...unescaped.matchAll(/<meta\s+[^>]*content=["'](https:\/\/[^"'\s]+)["'][^>]*property=["'](?:og:image|image)["']/gi),
    ...unescaped.matchAll(/<link\s+[^>]*rel=["'](?:image_src|preload)["'][^>]*href=["'](https:\/\/[^"'\s]+)["']/gi)
  ];
  for (const m of ogMatches) {
    if (m && m[1]) addPhoto(m[1]);
  }

  // 2. Extracción desde bloques de Relay / GraphQL
  const candidateBlocks = [];

  const photoBlockRegexes = [
    /"listing_photos":\s*(\{[^}]*"edges":\s*\[[\s\S]*?\]\s*\}|\{[\s\S]*?"nodes":\s*\[[\s\S]*?\]\s*\}|\[[\s\S]*?\])/g,
    /"primary_listing_photo":\s*(\{[^}]*"image":\s*\{[\s\S]*?\}\s*\})/g,
    /"viewer_image":\s*(\{[^}]*"uri":\s*"https:[^"]+?"\s*\})/g
  ];

  for (const rx of photoBlockRegexes) {
    const matches = unescaped.matchAll(rx);
    for (const m of matches) {
      if (m && m[1]) candidateBlocks.push(m[1]);
    }
  }

  // Delimitar por cleanId para aislar la publicación principal y descartar 100% las recomendaciones/memes
  if (cleanId) {
    let pos = unescaped.indexOf(`"${cleanId}"`);
    let count = 0;
    while (pos !== -1 && count < 3) {
      const sliceStart = Math.max(0, pos - 1500);
      const sliceEnd = Math.min(unescaped.length, pos + 4500);
      candidateBlocks.push(unescaped.slice(sliceStart, sliceEnd));
      pos = unescaped.indexOf(`"${cleanId}"`, pos + 1);
      count++;
    }
  }

  // Extraer todas las URIs de fotos /t39.30808-6/ dentro de los bloques candidatos identificados
  for (const block of candidateBlocks) {
    const uriMatches = block.matchAll(/(https:\/\/scontent[^\s"'<>]+\/t39\.30808-6\/[^\s"'<>]+)/g);
    for (const m of uriMatches) {
      addPhoto(m[1]);
    }
  }

  // 3. Agrupación por ID de foto y preferencia de máxima resolución sin recorte
  const bestByPhotoId = new Map();
  for (const u of photos) {
    const idMatch = u.match(/\/t39\.30808-6\/(\d+)_/);
    const photoId = idMatch ? idMatch[1] : u;

    let score = 0;
    if (u.includes("_n.jpg")) score += 50;
    if (u.includes("s2048") || u.includes("s1440") || u.includes("s1080") || u.includes("p960")) score += 40;
    if (u.includes("p720") || u.includes("dst-jpg")) score += 20;
    if (u.includes("c0.") || u.includes("c0.0.") || u.includes("c87.")) score -= 100;
    if (u.includes("p100") || u.includes("s150")) score -= 50;

    const existing = bestByPhotoId.get(photoId);
    if (!existing || score > existing.score) {
      bestByPhotoId.set(photoId, { url: u, score });
    }
  }

  const sortedCandidates = Array.from(bestByPhotoId.values());
  const uncroppedOnly = sortedCandidates.filter(x => x.score > -50);
  const pool = uncroppedOnly.length > 0 ? uncroppedOnly : sortedCandidates;

  const finalPhotos = pool.map(x => x.url).filter(Boolean);

  // Límite estricto de seguridad: máximo 5 fotos legítimas del producto
  return finalPhotos.slice(0, 5);
}

/**
 * Detecta y elimina parámetros de miniaturas/compresión de proveedores (Temu/KWCDN, AliExpress, Amazon, Shopify)
 * para descargar la imagen master original en máxima resolución HD.
 */
function upgradeImageUrlToMasterHd(url) {
  if (!url || typeof url !== "string") return url;
  let clean = url.trim();

  // 1. AliExpress / AliCDN: Sc3196318bbde40d19e0f230c1e61a725b.jpg_220x220q75.jpg_.avif -> .jpg (master 1000px+)
  if (clean.includes("aliexpress") || clean.includes("alicdn.com")) {
    clean = clean.replace(/_\d+x\d+[^?#]*(\.avif|\.webp|\.jpg)?/gi, "");
    clean = clean.replace(/\.jpg_\.(avif|webp)$/i, ".jpg").replace(/\.png_\.(avif|webp)$/i, ".png");
  }

  // 2. Temu / KWCDN: goods.jpeg?imageView2/2/w/800/q/70/format/avif -> .jpeg (master 1600px+ sin comprimir)
  if (clean.includes("kwcdn.com")) {
    clean = clean.replace(/\?imageView2.*$/i, "");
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
 * Optimiza y garantiza la máxima fidelidad y nitidez de una imagen para Facebook Marketplace.
 * - Si la imagen ya tiene dimensiones HD (>=600px) y formato estándar (JPEG/PNG/WebP), PRESERVA
 *   el archivo original intacto para evitar pérdida generacional (generation loss) y sin marcos blancos.
 * - Si la imagen es formato AVIF (incompatible con la carga directa en Facebook) o es pequeña (<600px),
 *   la convierte/escala limpiamente en Canvas a JPEG 0.96 conservando su relación de aspecto original.
 */
async function enhanceImageWithCanvasHD(blob) {
  if (!blob || !blob.type || !blob.type.includes("image")) return blob;
  return new Promise((resolve) => {
    try {
      const img = new Image();
      const url = URL.createObjectURL(blob);
      img.onload = () => {
        URL.revokeObjectURL(url);
        try {
          const origW = img.naturalWidth || img.width;
          const origH = img.naturalHeight || img.height;
          if (origW < 10 || origH < 10) return resolve(blob);

          const isStandardFormat = blob.type === "image/jpeg" || blob.type === "image/png" || blob.type === "image/webp";

          // 1. Preservar archivos originales HD que ya son estándar (CERO degradación o recompresión)
          if (origW >= 600 && origH >= 600 && isStandardFormat) {
            console.log(`✓ Haibane HD: Imagen nativa de alta fidelidad (${origW}x${origH}, ${(blob.size/1024).toFixed(1)} KB). Preservando master original sin recompresión.`);
            return resolve(blob);
          }

          // 2. Si es AVIF o miniatura pequeña, escalar suavemente a resolución nítida sin recortar ni rellenar con barras
          const maxDim = Math.max(origW, origH);
          const scale = maxDim < 600 ? Math.min(2.0, 960 / maxDim) : 1.0;
          const targetW = Math.round(origW * scale);
          const targetH = Math.round(origH * scale);

          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(blob);

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, 0, 0, targetW, targetH);

          canvas.toBlob((enhancedBlob) => {
            if (enhancedBlob && enhancedBlob.size > 1000) {
              console.log(`✓ Haibane HD: Imagen convertida a master JPEG (${targetW}x${targetH}, ${(enhancedBlob.size/1024).toFixed(1)} KB).`);
              resolve(enhancedBlob);
            } else {
              resolve(blob);
            }
          }, "image/jpeg", 0.96);
        } catch (err) {
          console.warn("Haibane: Fallo en optimización de imagen HD:", err);
          resolve(blob);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(blob);
      };
      img.src = url;
    } catch {
      resolve(blob);
    }
  });
}

/**
 * Descarga una foto desde CDN garantizando que los parámetros de consulta (&amp; -> &)
 * y miniaturas de proveedores se reemplacen por el master original en alta resolución HD.
 */
async function fetchCleanFbPhotoBlob(url) {
  if (!url || typeof url !== "string") return null;

  // 1. Mejorar URL a master de alta resolución HD eliminando restricciones de miniaturas
  const upgradedUrl = upgradeImageUrlToMasterHd(url);

  // 2. Limpieza rigurosa de entidades HTML en URL (&amp; -> &) y caracteres de escape
  const cleanUrl = upgradedUrl.replaceAll("&amp;", "&").replaceAll("\\/", "/").trim();

  // 3. Descarga con URL limpia manteniendo la firma original intacta
  try {
    const res = await fetch(cleanUrl);
    if (res.ok) {
      const blob = await res.blob();
      if (blob && blob.size > 500 && blob.type.includes("image")) {
        return blob;
      }
    } else {
      console.warn(`Haibane: Respuesta HTTP ${res.status} al descargar foto master:`, cleanUrl);
    }
  } catch (err) {
    console.warn("Haibane: Error de red en content-script al descargar foto master:", err);
  }

  // 4. Fallback con URL original si la master diera error
  if (cleanUrl !== url) {
    try {
      const fallbackUrl = url.replaceAll("&amp;", "&").replaceAll("\\/", "/").trim();
      const resFallback = await fetch(fallbackUrl);
      if (resFallback.ok) {
        const blob = await resFallback.blob();
        if (blob && blob.size > 500 && blob.type.includes("image")) {
          return blob;
        }
      }
    } catch {}
  }

  // 5. Fallback seguro mediante Service Worker para sortear posibles restricciones CORS
  if (typeof chrome?.runtime?.sendMessage === "function") {
    try {
      const bgRes = await safeSendMessageWithTimeout({ action: "FETCH_IMAGE_BLOB", url: cleanUrl }, 8000);
      if (bgRes && bgRes.success && bgRes.dataUrl) {
        return dataUrlToBlob(bgRes.dataUrl);
      }
    } catch (bgErr) {
      console.warn("Haibane: Fallback de Service Worker no disponible:", bgErr);
    }
  }

  return null;
}

/**
 * Inyecta fotografías de alta resolución en el formulario nativo de Marketplace evitando duplicados
 */
async function injectProductPhotosToForm(photoUrls, productId = "") {
  if (photosInjectedLock || (photosInjectedForProduct && photosInjectedForProduct === productId)) {
    console.log("Haibane: Fotos ya inyectadas para este producto, omitiendo duplicados.");
    return true;
  }

  // Comprobar si Facebook ya tiene miniaturas de fotos añadidas en pantalla
  const existingPreviews = document.querySelectorAll(
    'div[role="button"][aria-label*="Eliminar" i], ' +
    'div[aria-label*="Eliminar foto" i]'
  );
  if (existingPreviews.length >= 2) {
    console.log("Haibane: El formulario ya contiene fotos cargadas en el DOM, omitiendo duplicados.");
    photosInjectedLock = true;
    photosInjectedForProduct = productId;
    return true;
  }

  // Candado síncrono inmediato para bloquear ejecuciones concurrentes
  photosInjectedLock = true;

  if (!photoUrls || photoUrls.length === 0) return false;
  const fileInput = document.querySelector('input[type="file"][accept*="image"]');
  if (!fileInput) {
    console.warn("No se encontró el input file de fotos en Facebook");
    photosInjectedLock = false;
    return false;
  }

  // Deduplicación estricta de URLs permitiendo hasta 9 fotos de producto para reservar espacio al slide QR (máximo 10 de Facebook)
  const uniqueUrls = Array.from(new Set(photoUrls.filter(Boolean))).slice(0, 9);

  // Generar y agregar slide con código QR oficial al final de la galería (solo 1 vez, si hay cupo dentro del límite de 10)
  let qrSlide = null;
  try {
    if (uniqueUrls.length < 10) {
      qrSlide = await generateQrCardDataUrl();
      if (qrSlide && !uniqueUrls.includes(qrSlide)) {
        uniqueUrls.push(qrSlide);
      }
    }
  } catch (err) {
    console.warn("Aviso: No se pudo generar slide QR:", err);
  }

  const dt = new DataTransfer();
  for (let i = 0; i < uniqueUrls.length; i++) {
    const url = uniqueUrls[i];
    if (!url) continue;
    try {
      let blob = null;
      if (url.startsWith("data:")) {
        blob = dataUrlToBlob(url);
      } else {
        blob = await fetchCleanFbPhotoBlob(url);
      }
      if (blob) {
        const isQrCard = (qrSlide && url === qrSlide);
        if (!isQrCard) {
          try {
            blob = await enhanceImageWithCanvasHD(blob);
          } catch (enhErr) {
            console.warn("Aviso: Remasterización omitida para foto:", enhErr);
          }
        }
        const file = new File([blob], `haibane_hd_${productId || 'item'}_${i}.jpg`, { type: blob.type || "image/jpeg" });
        dt.items.add(file);
      }
    } catch (e) {
      console.warn(`Error al preparar foto ${url}:`, e);
    }
  }

  if (dt.files.length > 0) {
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    console.log(`✓ Haibane: Inyectadas exitosamente ${dt.files.length} fotos en Facebook Marketplace.`);
    photosInjectedForProduct = productId;
    return true;
  }
  return false;
}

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

async function fetchProductDirectFromFirestore(productId) {
  const apiKey = "AIzaSyCzoNf4_dMiwcb_H9Ob_kQ-bvRCn97Pyig";
  const col = activeSyncCollection || "rewards_catalog";
  try {
    const url = `https://firestore.googleapis.com/v1/projects/lain-wired-club/databases/(default)/documents/${col}/${productId}?key=${apiKey}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const doc = await res.json();
    const docId = doc.name.split("/").pop();
    const fields = doc.fields || {};
    const parsed = { id: docId, _collection: col };
    for (const [k, v] of Object.entries(fields)) {
      parsed[k] = parseFirestoreValue(v);
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

function findFacebookMarketplaceInputs() {
  let titleInput = document.querySelector('input[aria-label*="Título" i], input[aria-label*="Title" i], input[name*="title" i], input[placeholder*="Título" i]');
  if (!titleInput) {
    const textInputs = Array.from(document.querySelectorAll('input[type="text"]:not([aria-hidden="true"]), input:not([type]):not([aria-hidden="true"])'));
    titleInput = textInputs.find(i => {
      const label = (i.closest('label')?.innerText || i.getAttribute('aria-label') || '').toLowerCase();
      return label.includes("título") || label.includes("title");
    });
  }

  let priceInput = document.querySelector('input[aria-label*="Precio" i], input[aria-label*="Price" i], input[name*="price" i], input[placeholder*="Precio" i]');
  if (!priceInput) {
    const allInputs = Array.from(document.querySelectorAll('input:not([aria-hidden="true"])'));
    priceInput = allInputs.find(i => {
      const label = (i.closest('label')?.innerText || i.getAttribute('aria-label') || '').toLowerCase();
      return label.includes("precio") || label.includes("price");
    });
  }

  let descInput = document.querySelector('textarea[aria-label*="Descripción" i], textarea[aria-label*="Description" i], div[aria-label*="Descripción" i][role="textbox"], div[aria-label*="Description" i][role="textbox"]');
  if (!descInput) {
    const allTextareas = Array.from(document.querySelectorAll('textarea, div[role="textbox"]'));
    descInput = allTextareas.find(t => {
      const label = (t.closest('label')?.innerText || t.getAttribute('aria-label') || '').toLowerCase();
      return label.includes("descrip");
    }) || allTextareas[0];
  }

  const fileInput = document.querySelector('input[type="file"][accept*="image"]');

  return { titleInput, priceInput, descInput, fileInput };
}

function scrollFormContainer(distance = 450) {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  if (typeof window.getComputedStyle === "function") {
    const scrollables = Array.from(document.querySelectorAll('div, form, main')).filter(el => {
      const style = window.getComputedStyle(el);
      return style && (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
    });
    scrollables.forEach(s => {
      s.scrollTop += distance;
    });
  }
  window.scrollBy?.(0, distance);
}

async function autoSelectCategory(product) {
  const title = (product.title || "").toLowerCase();
  
  // Palabras clave prioritarias según el producto
  let targetKeywords = [];
  if (title.includes("mando") || title.includes("control") || title.includes("gamepad") || title.includes("switch") || title.includes("consola")) {
    targetKeywords = [
      "videojuegos y consolas", "videojuegos", "consolas", "electrónica y computadoras", "electrónica"
    ];
  } else if (title.includes("teclado") || title.includes("mouse") || title.includes("pantalla") || title.includes("laptop") || title.includes("monitor") || title.includes("computador") || title.includes("pc")) {
    targetKeywords = [
      "electrónica y computadoras", "computadoras", "electrónica", "accesorios de computadora", "videojuegos y consolas", "videojuegos"
    ];
  } else {
    targetKeywords = [
      "electrónica y computadoras", "computadoras", "electrónica", "videojuegos", "artículos de oficina"
    ];
  }

  // 1. Localizar el botón disparador de "Categoría"
  const allTriggers = Array.from(document.querySelectorAll('label, div[role="combobox"], div[aria-haspopup="listbox"], div[role="button"]'));
  const catTrigger = allTriggers.find(el => {
    const aria = (el.getAttribute("aria-label") || "").toLowerCase();
    const txt = (el.innerText || "").toLowerCase();
    return (aria.includes("categoría") || aria.includes("categoria") || txt.includes("categoría") || txt.includes("categoria")) &&
           !txt.includes("publicar") && !txt.includes("siguiente") && !txt.includes("guardar");
  });

  if (!catTrigger) {
    console.warn("Haibane: No se encontró el selector de Categoría en el DOM.");
    return false;
  }

  catTrigger.scrollIntoView({ block: "center" });
  catTrigger.click();
  catTrigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  catTrigger.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await new Promise(r => setTimeout(r, 650));

  // 2. Buscar opciones interactivas en el menú emergente
  const popoverOptions = Array.from(document.querySelectorAll('div[role="button"], div[role="menuitem"], div[role="option"], div[tabindex="0"], div[role="listitem"]'))
    .filter(el => {
      const txt = (el.innerText || "").trim().toLowerCase();
      return txt && txt.length < 50 && el.querySelectorAll('div[role="button"], div[role="option"]').length === 0;
    });

  let matchedOption = null;
  for (const kw of targetKeywords) {
    matchedOption = popoverOptions.find(opt => {
      const t = (opt.innerText || "").trim().toLowerCase();
      return t === kw || t.startsWith(kw) || t.includes(kw);
    });
    if (matchedOption) break;
  }

  if (matchedOption) {
    console.log("✓ Categoría seleccionada:", matchedOption.innerText);
    matchedOption.scrollIntoView({ block: "center" });
    matchedOption.click();
    matchedOption.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    matchedOption.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await new Promise(r => setTimeout(r, 600));

    // Si abrió un submenú de subcategorías, buscar y pulsar coincidencia
    const subOptions = Array.from(document.querySelectorAll('div[role="button"], div[role="menuitem"], div[role="option"], div[tabindex="0"]'))
      .filter(el => {
        const txt = (el.innerText || "").trim().toLowerCase();
        return txt && txt.length < 50 && el.querySelectorAll('div[role="button"]').length === 0;
      });

    const matchedSub = subOptions.find(opt => {
      const t = (opt.innerText || "").trim().toLowerCase();
      return targetKeywords.some(kw => t.includes(kw) || kw.includes(t));
    });

    if (matchedSub && matchedSub !== matchedOption) {
      console.log("✓ Subcategoría seleccionada:", matchedSub.innerText);
      matchedSub.scrollIntoView({ block: "center" });
      matchedSub.click();
      matchedSub.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      matchedSub.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      await new Promise(r => setTimeout(r, 600));
    }

    return true;
  }

  return false;
}

async function autoSelectCondition(preferred = "Nuevo") {
  scrollFormContainer(250);
  await new Promise(r => setTimeout(r, 300));

  const allTriggers = Array.from(document.querySelectorAll('label, div[role="combobox"], div[aria-haspopup="listbox"], div[role="button"]'));
  const conditionTrigger = allTriggers.find(el => {
    const aria = (el.getAttribute("aria-label") || "").toLowerCase();
    const txt = (el.innerText || "").toLowerCase();
    return (aria.includes("estado") || txt.includes("estado") || aria.includes("condition") || txt.includes("condition")) &&
           !txt.includes("publicar") && !txt.includes("siguiente") && !txt.includes("guardar");
  });

  if (!conditionTrigger) {
    console.warn("Haibane: No se encontró el selector de Estado.");
    return false;
  }

  conditionTrigger.scrollIntoView({ block: "center" });
  conditionTrigger.click();
  conditionTrigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  conditionTrigger.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await new Promise(r => setTimeout(r, 600));

  const optionElements = Array.from(document.querySelectorAll('div[role="button"], div[role="menuitem"], div[role="option"], div[tabindex="0"], div[role="listitem"]'))
    .filter(el => {
      const txt = (el.innerText || "").trim().toLowerCase();
      return txt && txt.length < 35 && el.querySelectorAll('div[role="button"]').length === 0;
    });

  const newOption = optionElements.find(el => {
    const t = (el.innerText || "").trim().toLowerCase();
    return t === "nuevo" || t.startsWith("nuevo") || t === "new";
  });

  if (newOption) {
    console.log("✓ Estado 'Nuevo' seleccionado con éxito.");
    newOption.scrollIntoView({ block: "center" });
    newOption.click();
    newOption.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    newOption.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await new Promise(r => setTimeout(r, 500));
    return true;
  }

  return false;
}

async function expandAndFillDescription(product) {
  scrollFormContainer(600);
  await new Promise(r => setTimeout(r, 400));

  // 1. Desplegar acordeón de "Más detalles" si existe
  const clickables = Array.from(document.querySelectorAll('div[role="button"], span, div, label'));
  const moreDetailsBtn = clickables.find(el => {
    const txt = (el.innerText || "").trim().toLowerCase();
    return (txt === "más detalles" || txt.includes("más detalles") || txt.includes("incluye otros detalles") || txt.includes("more details")) &&
           el.children.length <= 4 && !txt.includes("publicar") && !txt.includes("siguiente");
  });

  if (moreDetailsBtn) {
    console.log("Desplegando 'Más detalles'...");
    moreDetailsBtn.scrollIntoView({ block: "center" });
    moreDetailsBtn.click();
    await new Promise(r => setTimeout(r, 500));
    scrollFormContainer(400);
  }

  // 2. Localizar campo de descripción
  let descInput = document.querySelector('textarea[aria-label*="Descripción" i], textarea[aria-label*="Description" i], textarea[placeholder*="Descripción" i], textarea[placeholder*="Description" i]');
  if (!descInput) {
    descInput = document.querySelector('div[role="textbox"][aria-label*="Descripción" i], div[role="textbox"][aria-label*="Description" i]');
  }
  if (!descInput) {
    const allTextareas = Array.from(document.querySelectorAll('textarea'));
    descInput = allTextareas[0];
  }
  if (!descInput) {
    const contentEditables = Array.from(document.querySelectorAll('div[contenteditable="true"]'));
    descInput = contentEditables.find(c => {
      const parentTxt = (c.closest('label')?.innerText || c.parentElement?.innerText || "").toLowerCase();
      return parentTxt.includes("descrip");
    }) || contentEditables[0];
  }

  if (descInput) {
    console.log("✓ Campo de descripción localizado:", descInput.tagName);
    descInput.scrollIntoView({ block: "center" });

    const comboProduct = isComboProduct(product);
    const comboItemsList = comboProduct ? getComboItemsList(product) : [];

    let formattedDesc = "";
    try {
      const aiResponse = await new Promise((resolve) => {
        const timeout = setTimeout(() => resolve(null), 5000);
        safeSendMessage({
          action: "GENERATE_AI_DESCRIPTION",
          title: product.title || "",
          description: product.description || product.rawDescription || "",
          category: product.category || "",
          brand: detectProductBrand(product),
          isCombo: comboProduct,
          comboItems: comboItemsList,
          priceUsd: Number(product.priceUsd) || 0,
          priceNio: Number(product.priceNio) || 0
        }, (res) => {
          clearTimeout(timeout);
          resolve(res);
        });
      });
      if (aiResponse && aiResponse.success) {
        if (aiResponse.description) {
          const candidateDesc = compactMarketplaceDescription(aiResponse.description);
          if (!comboProduct || isValidComboMarketplaceDescription(candidateDesc, comboItemsList)) {
            formattedDesc = candidateDesc;
            console.log("✓ Descripción generada con LLM.");
          }
        }
        if (Array.isArray(aiResponse.tags) && aiResponse.tags.length > 0) {
          product._aiTags = sanitizeSeoTags(aiResponse.tags, product, 20);
          console.log(`✓ Retenidas ${product._aiTags.length} etiquetas generadas con IA para el paso de tags.`);
        }
      }
    } catch (e) {
      console.warn("Fallo en solicitud IA, usando motor semántico local:", e);
    }

    if (!formattedDesc) {
      formattedDesc = comboProduct ? formatComboMarketplaceCopy(product) : formatAiMarketplaceCopy(product);
    }

    if (descInput.tagName.toLowerCase() === 'textarea') {
      setNativeInputValue(descInput, formattedDesc);
      descInput.focus();
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, formattedDesc);
      descInput.dispatchEvent(new Event('input', { bubbles: true }));
      descInput.dispatchEvent(new Event('change', { bubbles: true }));
      descInput.dispatchEvent(new Event('blur', { bubbles: true }));
    } else {
      descInput.focus();
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, formattedDesc);
      descInput.dispatchEvent(new InputEvent('input', { bubbles: true }));
      descInput.dispatchEvent(new Event('change', { bubbles: true }));
      descInput.dispatchEvent(new Event('blur', { bubbles: true }));
    }
    return true;
  }

  console.warn("Haibane: No se localizó campo de descripción tras scroll.");
  return false;
}

/**
 * Redondea inteligentemente el precio en Córdobas (NIO) al valor comercial más atractivo y amigable
 */
function getSmartRoundedPrice(rawNio) {
  if (!rawNio || rawNio <= 0) return 0;
  const num = Math.round(rawNio);
  // Si ya es un precio comercial entero en córdobas (terminado en 0 o en 5 para < 500)
  if (num % 10 === 0) return num;
  if (num < 500 && num % 5 === 0) return num;

  if (num < 150) {
    return Math.round(num / 10) * 10;
  } else if (num < 500) {
    return Math.round(num / 25) * 25;
  } else {
    // Para montos >= 500 (ej: 1776 -> 1800, 925 -> 950, 555 -> 550, 370 -> 375/400)
    return Math.round(num / 50) * 50;
  }
}

function normalizeTagKey(tag) {
  return String(tag || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSeoTag(tag) {
  return String(tag || "")
    .toLowerCase()
    .replace(/[#,\n\r\t]+/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 30);
}

function sanitizeSeoTags(rawTags, product = null, maxTags = 20) {
  const comboTitles = product && isComboProduct(product)
    ? getComboItemsList(product).map(it => it.title || it.name || "").join(" ")
    : "";
  const titleOnlyNorm = product
    ? normalizeTagKey(`${product.title || ""} ${comboTitles} ${product.category || ""} ${product.brand || product.marca || ""}`)
    : "";
  const out = [];
  const seen = new Set();
  const isAccessoryForDevice = /\b(?:para|soporte|base|cooler|cargador|cable|adaptador|funda|estuche|hub|multipuerto)\s+(?:laptop|notebook|pc|computadora|monitor)\b/i.test(titleOnlyNorm);
  const hasGamingContext = /\b(?:gamer|gaming|rgb|fps|teclado|mouse|raton|mousepad|alfombrilla|mando|gamepad|joystick|auricular|audifono|headset|consola|switch|xbox|playstation)\b/i.test(titleOnlyNorm);

  for (const raw of Array.isArray(rawTags) ? rawTags : []) {
    const clean = normalizeSeoTag(raw);
    if (clean.length < 2) continue;
    if (clean.split(/\s+/).length > 4) continue;
    const key = normalizeTagKey(clean);
    if (!key || key.length < 2 || seen.has(key)) continue;

    if (titleOnlyNorm) {
      if (/\b(?:hub|multipuerto|divisor)\b/i.test(key) && !/\b(?:hub|dock|multipuerto|divisor)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:power\s*bank|powerbank|bateria\s*externa)\b/i.test(key) && !/\b(?:power\s*bank|powerbank|bateria\s*externa|cargador\s*portatil)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:gamer|gaming|setup|perifericos)\b/i.test(key) && !hasGamingContext) continue;
      if (/\b(?:mando|gamepad|joystick)\b/i.test(key) && !/\b(?:mando|gamepad|joystick|control)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:auricular|audifono|headset|earphone|headphone|earbud)\b/i.test(key) && !/\b(?:auricular|audifono|headset|earphone|headphone|earbud|airpod)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:teclado|keyboard)\b/i.test(key) && !/\b(?:teclado|keyboard)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:mousepad|alfombrilla|tapete)\b/i.test(key) && !/\b(?:mousepad|alfombrilla|tapete)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:mouse|raton)\b/i.test(key) && !/\b(?:mouse|raton)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:smartwatch|reloj)\b/i.test(key) && !/\b(?:smartwatch|reloj)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:parlante|bocina|altavoz)\b/i.test(key) && !/\b(?:parlante|bocina|speaker|altavoz)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:router|repetidor|extensor)\b/i.test(key) && !/\b(?:router|repetidor|extensor|wifi)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:soplador|jet\s*fan|aire\s*comprimido|aspiradora)\b/i.test(key) && !/\b(?:soplador|jet\s*fan|turbina|aspiradora|duster)\b/i.test(titleOnlyNorm)) continue;
      if (/^(?:laptop|computadora|notebook|monitor)$/i.test(key) && (isAccessoryForDevice || !/\b(?:laptop|notebook|computadora|monitor|pc\s*gamer)\b/i.test(titleOnlyNorm))) continue;
    }

    seen.add(key);
    out.push(clean);
    if (out.length >= maxTags) break;
  }

  return out;
}

/**
 * Genera hasta 20 etiquetas SEO estratégicas, priorizando IA/endpoint configurado y con fallback local basado en el producto
 */
async function generateProductSeoTags(product) {
  if (!product || typeof product !== "object") return [];

  // 1. Si el catálogo trae etiquetas explícitas o ya se obtuvieron tags válidas en el paso de descripción
  const presetTags = sanitizeSeoTags(
    [
      ...(Array.isArray(product._aiTags) ? product._aiTags : []),
      ...(Array.isArray(product.seoTags) ? product.seoTags : []),
      ...(Array.isArray(product.tags) ? product.tags : [])
    ],
    product,
    20
  );
  if (Array.isArray(product._aiTags) && presetTags.length >= 8) {
    console.log(`✓ Usando ${presetTags.length} etiquetas contextuales generadas previamente con IA.`);
    return presetTags.slice(0, 20);
  }

  // 2. Solicitar al servicio de IA / endpoint configurado generación basada en los datos del producto
  try {
    const comboFlag = isComboProduct(product);
    const comboList = comboFlag ? getComboItemsList(product) : [];
    const res = await safeSendMessageWithTimeout({
      action: "GENERATE_AI_TAGS",
      title: product.title || "",
      description: product.description || product.rawDescription || "",
      category: product.category || "",
      brand: detectProductBrand(product),
      isCombo: comboFlag,
      comboItems: comboList
    }, 6000);

    if (res && res.success && Array.isArray(res.tags) && res.tags.length > 0) {
      const cleanTags = sanitizeSeoTags([...res.tags, ...presetTags], product, 20);
      if (cleanTags.length >= 5) {
        console.log(`✓ IA generó ${cleanTags.length} etiquetas contextuales exclusivas del producto.`);
        product._aiTags = cleanTags.slice(0, 20);
        return product._aiTags;
      }
    }
  } catch (err) {
    console.warn("[Haibane Sync] Fallo solicitando tags por IA, usando fallback contextual:", err);
  }

  // 3. Fallback local estricto basado en los datos del producto (SIN cruce de categorías)
  const localTags = generateContextualFallbackTags(product);
  if (presetTags.length > 0) {
    return sanitizeSeoTags([...presetTags, ...localTags], product, 20);
  }
  return localTags;
}

function generateContextualFallbackTags(product) {
  const comboItems = isComboProduct(product) ? getComboItemsList(product) : [];
  const comboExtraTitle = comboItems.map(it => it.title || it.name || "").join(" ");
  const title = `${product?.title || ""} ${comboExtraTitle}`.trim();
  const titleLower = title.toLowerCase();
  const titleNorm = normalizeTagKey(title);
  const brand = detectProductBrand(product);
  const candidates = [];

  const isPowerBank = /\bpower\s*bank\b|\bpowerbank\b|\bbater[ií]a\s+externa\b|\bcargador\s+port[aá]til\b/i.test(titleLower);
  const isCharger = !isPowerBank && /\bcargador(?:es)?\b|\bcharger\b|\bgan\b/i.test(titleLower);
  const isCable = /\bcable\b/i.test(titleLower);
  const isCoolingPad = /base.*refriger|cooler|refrigerac|cooling|enfriad|disipad|soporte.*laptop/i.test(titleLower);
  const isHub = /\bhub\b|\bdock\b|\bmultipuerto\b|\bdivisor\s+usb\b|\badaptador\s+(?:usb|multipuerto|ethernet|hdmi|otg|hub)\b/i.test(titleLower);
  const isJetFan = /jet\s*fan|soplador|turbina|aspiradora|aire\s*comprimido|duster/i.test(titleLower);
  const isController = /\b(mando|gamepad|joystick)\b/i.test(titleLower) || /\bcontrol\s+(gamer|inalambrico|para|bluetooth|hall|type-c|gamesir|xbox|ps4|ps5|switch)\b/i.test(titleLower);
  const isHeadphones = /auricular|aud[ií]fono|headset|earphone|headphone|earbud|airpod/i.test(titleLower);
  const isMousepad = /mousepad|mouse\s*pad|alfombrilla/i.test(titleLower);
  const isKeyboard = /\bteclado\b|\bkeyboard\b/i.test(titleLower);
  const isMouse = /\b(mouse|rat[oó]n)\b/i.test(titleLower) && !isMousepad;
  const isWifi = /repetidor|extensor|router|wi-?fi/i.test(titleLower);
  const isSpeaker = /parlante|bocina|speaker|altavoz/i.test(titleLower);
  const isWatch = /smartwatch|reloj/i.test(titleLower);
  const isAccessoryForDevice = /\b(?:para|soporte|base|cooler|cargador|cable|adaptador|funda|estuche|hub|multipuerto)\s+(?:laptop|notebook|pc|computadora|monitor)\b/i.test(titleNorm);
  const isLaptop = !isAccessoryForDevice && /\b(?:laptop|notebook|computadora|pc\s*gamer|monitor)\b/i.test(titleLower);
  const isCombo = /\bcombo\b|\bpack\b|\bpaquete\b|\bkit\b/i.test(titleLower) || isComboProduct(product);
  const isGaming = /\bgamer\b|\bgaming\b|\brgb\b/i.test(titleLower) || isKeyboard || isMouse || isController || isMousepad || isHeadphones;

  if (isCombo) {
    if (isGaming) candidates.push("combo gamer", "kit gamer", "setup gamer");
    else if (isCharger || isCable) candidates.push("combo carga rapida", "cargador y cable");
    else candidates.push("combo oferta", "pack oferta");
  }
  if (isCoolingPad) candidates.push("base refrigeradora", "cooler laptop", "soporte laptop", "refrigeracion laptop", "cooler pad", "enfriador laptop", "ventilador laptop");
  if (isHub) candidates.push("hub usb", "hub multipuerto", "adaptador usb", "divisor usb", "puertos usb", "accesorios laptop");
  if (isJetFan) candidates.push("soplador de aire", "jet fan", "mini soplador", "limpiador pc", "aspiradora portatil", "aire comprimido");
  if (isController) candidates.push("mando gamer", "control gamer", "control inalambrico", "gamepad pc", "joystick", "control android");
  if (isHeadphones) candidates.push("audifonos gamer", "auriculares", "audifonos inalambricos", "headset gamer", "accesorios audio");
  if (isMousepad) candidates.push("mousepad gamer", "alfombrilla mouse", "tapete gamer", "accesorios setup");
  if (isKeyboard) {
    if (/gamer|gaming|rgb/i.test(titleLower)) candidates.push("teclado gamer");
    if (/60\s*%|\b60\b|compacto/i.test(titleLower)) candidates.push("teclado 60", "teclado compacto");
    if (/rgb/i.test(titleLower)) candidates.push("teclado rgb");
    if (/mec[aá]nic/i.test(titleLower)) candidates.push("teclado mecanico");
    candidates.push("teclado pc", "perifericos pc");
  }
  if (isMouse) {
    if (/gamer|gaming|dpi|rgb/i.test(titleLower)) candidates.push("mouse gamer");
    if (/ergon[oó]m/i.test(titleLower)) candidates.push("mouse ergonomico");
    if (/rgb/i.test(titleLower)) candidates.push("mouse rgb");
    if (/inal[aá]mbric|wireless/i.test(titleLower)) candidates.push("mouse inalambrico");
    candidates.push("mouse optico", "mouse pc");
  }
  if (isCharger) {
    const wattMatch = titleNorm.match(/\b(\d{2,3}w)\b/);
    candidates.push("cargador rapido", "cargador usb c", "carga rapida", "cubo cargador");
    if (wattMatch) candidates.push(`cargador ${wattMatch[1]}`);
    candidates.push("cargador celular", "cargador tipo c");
  }
  if (isCable) {
    if (/usb[\s-]*c|tipo[\s-]*c|type[\s-]*c/i.test(titleLower)) candidates.push("cable usb c", "cable tipo c");
    candidates.push("cable carga rapida");
    const lenMatch = titleNorm.match(/\b(\d+\s*(?:m|metros?))\b/);
    if (lenMatch) candidates.push(`cable ${lenMatch[1].replace(/\s+/g, " ")}`);
    candidates.push("cable celular");
  }
  if (isPowerBank) candidates.push("power bank", "bateria externa", "cargador portatil", "carga rapida", "accesorios celular");
  if (isWifi) candidates.push("repetidor wifi", "router wifi", "extensor wifi", "redes internet", "accesorios red");
  if (isSpeaker) candidates.push("parlante bluetooth", "bocina portatil", "altavoz", "audio portatil");
  if (isWatch) candidates.push("smartwatch", "reloj inteligente", "reloj deportivo", "accesorios celular");
  if (isLaptop) candidates.push("laptop", "computadora", "pc gamer", "computacion");

  if (brand) {
    candidates.push(brand.toLowerCase());
  }

  const stop = new Set(["con", "para", "por", "las", "los", "una", "uno", "este", "nuevo", "nueva", "caja", "del", "que", "original", "garantia", "combo", "pack", "edition", "white", "black", "mini", "rapido", "rapida"]);
  const titleTokens = titleNorm
    .split(/\s+/)
    .filter(w => w.length >= 3 && !stop.has(w));

  candidates.push(...titleTokens);
  for (let i = 0; i < titleTokens.length - 1; i++) {
    candidates.push(`${titleTokens[i]} ${titleTokens[i + 1]}`);
  }

  if (isCharger || isCable || isPowerBank || isWatch) candidates.push("accesorios celular");
  if (isGaming) {
    candidates.push("gamer", "gaming");
  }
  candidates.push("nuevo en caja", "juigalpa", "nicaragua");

  return sanitizeSeoTags(candidates, product, 20);
}

let isAutofillPipelineActive = false;
let isAutofillPipelineCompleted = false;
let assistantInitializedForUrl = null;

function isBrandInputElement(el) {
  if (!el) return false;
  const aria = (el.getAttribute('aria-label') || '').toLowerCase().trim();
  const placeholder = (el.getAttribute('placeholder') || '').toLowerCase().trim();
  const name = (el.getAttribute('name') || '').toLowerCase().trim();
  const labelTxt = (el.closest('label')?.innerText || el.parentElement?.innerText || '').toLowerCase().trim();
  return aria === 'marca' || aria.startsWith('marca') ||
         placeholder === 'marca' || placeholder.startsWith('marca') ||
         name === 'brand' || name === 'marca' ||
         labelTxt.startsWith('marca') || labelTxt === 'marca';
}

function findBrandInput() {
  const inputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="file"])'));
  return inputs.find(i => isBrandInputElement(i)) || null;
}

/**
 * Detecta si el producto cuenta con una marca formal configurada o mencionada en su título/descripción.
 * Limpia menciones de compatibilidad ("para Nintendo", "compatible con Xbox", "funda para...")
 * para no confundir compatibilidad con la marca del fabricante.
 * Si es genérico, chino o no menciona marca, devuelve "".
 */
function detectProductBrand(product) {
  if (!product) return "";

  // 1. Marca explícita en los campos del catálogo
  if (product.brand && typeof product.brand === "string" && product.brand.trim()) {
    return product.brand.trim();
  }
  if (product.marca && typeof product.marca === "string" && product.marca.trim()) {
    return product.marca.trim();
  }
  if (product.brandVerified && product.brandName && typeof product.brandName === "string" && product.brandName.trim()) {
    return product.brandName.trim();
  }

  // 2. Extracción inteligente desde el título y descripción descartando compatibilidades
  const rawTitle = String(product.title || "");
  const rawDesc = String(product.description || product.rawDescription || "");

  // Limpiar compatibilidades del título para evitar falsos positivos
  const cleanTitle = rawTitle
    .replace(/\b(para|for|compatible(\s+con)?|diseñado\s+para|soporte\s+para|funda\s+para|estuche\s+para)\s+[a-z0-9\-\s]+/gi, "")
    .trim();

  // Catálogo de marcas oficiales con capitalización de fábrica precompilado
  const BRAND_MAP = [
    { regex: /\b(tp-?link)\b/i, name: "TP-Link" },
    { regex: /\b(gamesir)\b/i, name: "GameSir" },
    { regex: /\b(windchaser)\b/i, name: "Windchaser" },
    { regex: /\b(acer|predator|helios)\b/i, name: "Acer" },
    { regex: /\b(anker|soundcore|powercore)\b/i, name: "Anker" },
    { regex: /\b(logitech|logi)\b/i, name: "Logitech" },
    { regex: /\b(razer)\b/i, name: "Razer" },
    { regex: /\b(redragon)\b/i, name: "Redragon" },
    { regex: /\b(asus|rog|strix)\b/i, name: "Asus" },
    { regex: /\b(lenovo|legion)\b/i, name: "Lenovo" },
    { regex: /\b(dell|alienware)\b/i, name: "Dell" },
    { regex: /\b(hp|omen|victus)\b/i, name: "HP" },
    { regex: /\b(hyperx)\b/i, name: "HyperX" },
    { regex: /\b(corsair)\b/i, name: "Corsair" },
    { regex: /\b(steelseries)\b/i, name: "SteelSeries" },
    { regex: /\b(sony|dualsense|playstation)\b/i, name: "Sony" },
    { regex: /\b(microsoft|xbox)\b/i, name: "Microsoft" },
    { regex: /\b(nintendo|switch)\b/i, name: "Nintendo" },
    { regex: /\b(samsung|galaxy)\b/i, name: "Samsung" },
    { regex: /\b(apple|ipad|macbook|iphone)\b/i, name: "Apple" },
    { regex: /\b(xiaomi|redmi|poco)\b/i, name: "Xiaomi" },
    { regex: /\b(jbl)\b/i, name: "JBL" },
    { regex: /\b(ugreen)\b/i, name: "UGREEN" },
    { regex: /\b(baseus)\b/i, name: "Baseus" },
    { regex: /\b(fantech)\b/i, name: "Fantech" },
    { regex: /\b(machenike|machkeike)\b/i, name: "Machenike" },
    { regex: /\b(glorious)\b/i, name: "Glorious" },
    { regex: /\b(epomaker)\b/i, name: "Epomaker" },
    { regex: /\b(keychron)\b/i, name: "Keychron" },
    { regex: /\b(8bitdo)\b/i, name: "8BitDo" },
    { regex: /\b(dareu)\b/i, name: "Dareu" },
    { regex: /\b(thunderobot)\b/i, name: "Thunderobot" },
    { regex: /\b(ajazz)\b/i, name: "Ajazz" },
    { regex: /\b(attack shark)\b/i, name: "Attack Shark" },
    { regex: /\b(flydigi)\b/i, name: "Flydigi" },
    { regex: /\b(gulikit)\b/i, name: "GuliKit" },
    { regex: /\b(dobe)\b/i, name: "Dobe" },
    { regex: /\b(ipega)\b/i, name: "Ipega" },
    { regex: /\b(easysmx)\b/i, name: "EasySMX" }
  ];

  // Primero buscar en el título limpio (máxima certeza)
  for (const b of BRAND_MAP) {
    if (b.regex.test(cleanTitle)) {
      return b.name;
    }
  }

  // Si no se encontró en el título, verificar si la descripción hace mención explícita a la marca
  // Limpiar menciones de compatibilidad en descripción ("compatible con Nintendo Switch", "sirve para PS5", etc.)
  const cleanDesc = rawDesc
    .replace(/\b(para|for|compatible(\s+con)?|diseñado\s+para|soporte\s+para|funda\s+para|estuche\s+para|funciona\s+en|sirve\s+para|plataformas?:?)\s+[a-z0-9\-\s,]+/gi, "")
    .trim();

  // Marcas de ecosistema/consola que NUNCA deben inferirse desde la descripción para evitar falsos positivos
  const PLATFORM_BRANDS = ["Nintendo", "Sony", "Microsoft", "Apple"];

  for (const b of BRAND_MAP) {
    if (PLATFORM_BRANDS.includes(b.name)) continue;
    if (b.regex.test(cleanDesc)) {
      return b.name;
    }
  }

  // 3. Si no hay marca legítima (es genérico, chino o no especificada)
  return "";
}

/**
 * Inyecta la marca legítima del producto si fue configurada o mencionada en la publicación.
 * Si es marca china sin mención o producto sin marca, deja el campo completamente vacío.
 */
async function injectProductBrand(product) {
  const brandInput = findBrandInput();
  if (!brandInput) {
    console.log("Haibane: No se detectó campo de Marca en Facebook.");
    return false;
  }

  const legitimateBrand = detectProductBrand(product);

  if (legitimateBrand) {
    console.log(`✓ Haibane: Inyectando marca legítima del producto: "${legitimateBrand}"`);
    brandInput.scrollIntoView({ block: "center", behavior: "instant" });
    brandInput.focus();
    setNativeInputValue(brandInput, legitimateBrand);
    brandInput.dispatchEvent(new Event('input', { bubbles: true }));
    brandInput.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 200));
    return true;
  } else {
    // Si no tiene marca o no se hace mención, garantizar que el campo quede completamente vacío
    if (brandInput.value && brandInput.value !== "") {
      setNativeInputValue(brandInput, "");
      brandInput.dispatchEvent(new Event('input', { bubbles: true }));
      brandInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
    console.log("✓ Haibane: Campo Marca dejado vacío (artículo genérico o sin mención de marca).");
    return true;
  }
}

function isEligibleTagInputElement(el) {
  if (!el || isBrandInputElement(el)) return false;
  const type = (el.getAttribute?.('type') || '').toLowerCase();
  if (type === 'hidden' || type === 'file' || type === 'checkbox' || type === 'radio' || type === 'button' || type === 'submit') {
    return false;
  }
  const aria = (el.getAttribute?.('aria-label') || '').toLowerCase();
  const placeholder = (el.getAttribute?.('placeholder') || '').toLowerCase();
  if (aria.includes('descrip') || placeholder.includes('descrip') || aria.includes('título') || aria.includes('title') || aria.includes('precio') || aria.includes('price')) {
    return false;
  }
  return true;
}

function findProductTagsInput() {
  // 1. Selector directo por aria-label o placeholder excluyendo explícitamente el campo Marca
  const directCandidates = Array.from(document.querySelectorAll(
    'input[aria-label*="etiquetas de productos" i], ' +
    'input[aria-label*="product tags" i], ' +
    'input[aria-label*="etiquetas" i], ' +
    'input[placeholder*="etiquetas de productos" i], ' +
    'input[placeholder*="product tags" i], ' +
    'input[placeholder*="etiquetas" i], ' +
    'textarea[aria-label*="etiquetas de productos" i], ' +
    'textarea[aria-label*="product tags" i], ' +
    'textarea[aria-label*="etiquetas" i], ' +
    'div[role="textbox"][aria-label*="etiquetas" i], ' +
    'div[role="textbox"][aria-label*="product tags" i]'
  )).filter(isEligibleTagInputElement);
  if (directCandidates.length > 0) return directCandidates[0];

  // 2. Buscar por label específico de texto "Etiquetas de productos" / "Product tags"
  const tagLabels = Array.from(document.querySelectorAll('label, div, span, p')).filter(el => {
    const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
    return (txt === 'etiquetas de productos' || txt === 'product tags' || txt.startsWith('etiquetas de productos') || txt.startsWith('product tags')) && (el.children?.length || 0) <= 2;
  });

  for (const tagLabel of tagLabels) {
    if (tagLabel.tagName === 'LABEL' && tagLabel.htmlFor) {
      const linked = document.getElementById(tagLabel.htmlFor);
      if (isEligibleTagInputElement(linked)) return linked;
    }
    const candidates = [
      tagLabel.closest?.('label'),
      tagLabel.closest?.('div[role="none"]'),
      tagLabel.parentElement,
      tagLabel.parentElement?.parentElement,
      tagLabel.parentElement?.parentElement?.parentElement
    ].filter(Boolean);
    for (const container of candidates) {
      const inputs = Array.from(container.querySelectorAll?.('input:not([type="hidden"]):not([type="file"]), textarea, div[contenteditable="true"]') || [])
        .filter(isEligibleTagInputElement);
      if (inputs.length === 1) return inputs[0];
    }
  }

  // 3. Buscar por el texto descriptivo "Opcional. Límite: 20"
  const limitGuide = Array.from(document.querySelectorAll('span, div, p')).find(el => {
    const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
    return /(?:l[ií]mite|limit)\s*:\s*20/i.test(txt) && (el.children?.length || 0) === 0;
  });
  if (limitGuide) {
    const boxes = [
      limitGuide.previousElementSibling,
      limitGuide.parentElement?.querySelector?.('label'),
      limitGuide.parentElement?.previousElementSibling,
      limitGuide.parentElement,
      limitGuide.parentElement?.parentElement
    ].filter(Boolean);
    for (const box of boxes) {
      const inputs = Array.from(box.querySelectorAll?.('input:not([type="hidden"]):not([type="file"]), textarea, div[contenteditable="true"]') || [])
        .filter(isEligibleTagInputElement);
      if (inputs.length === 1) return inputs[0];
    }
  }

  return null;
}

function findProductTagsContainer(tagInput) {
  if (!tagInput) return null;
  const labelWrap = tagInput.closest?.('label');
  let cur = labelWrap || tagInput.parentElement;
  let fallbackMatch = labelWrap || null;

  for (let depth = 0; cur && depth < 5; depth++) {
    const tag = String(cur.tagName || '').toUpperCase();
    if (tag === 'FORM' || tag === 'BODY' || cur.getAttribute?.('role') === 'main') break;
    const txt = (cur.innerText || cur.textContent || '').toLowerCase();
    if (/(?:l[ií]mite|limit)\s*:\s*20/i.test(txt) && !txt.includes('descrip') && !txt.includes('título')) {
      return cur;
    }
    if (!fallbackMatch && (txt.includes('etiquetas de productos') || txt.includes('product tags'))) {
      fallbackMatch = cur;
    }
    cur = cur.parentElement;
  }
  return fallbackMatch || tagInput.parentElement || null;
}

function extractRawChipText(chipEl) {
  if (!chipEl) return '';
  const dataVal = chipEl.getAttribute?.('data-tag-value');
  if (dataVal) return String(dataVal).trim();

  const labelChild = chipEl.querySelector?.('[data-tag-label], .tag-label, span');
  const removeBtn = chipEl.querySelector?.('button, [role="button"], [aria-label*="eliminar" i], [aria-label*="quitar" i], [aria-label*="remove" i], [aria-label*="delete" i]');
  let raw = '';
  if (labelChild && labelChild !== removeBtn && !removeBtn?.contains?.(labelChild)) {
    raw = labelChild.innerText || labelChild.textContent || '';
  } else {
    raw = chipEl.innerText || chipEl.textContent || '';
    if (removeBtn) {
      const btnTxt = (removeBtn.innerText || removeBtn.textContent || '').trim();
      if (btnTxt && raw.endsWith(btnTxt)) {
        raw = raw.slice(0, raw.length - btnTxt.length);
      }
    }
  }
  return String(raw).replace(/^[\u00d7\u2715\u2716]+|[\u00d7\u2715\u2716]+$/g, '').trim();
}

function extractChipLabelText(chipEl) {
  return normalizeSeoTag(extractRawChipText(chipEl));
}

function getConfirmedProductTagChips(container, tagInput) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  const rawNodes = Array.from(container.querySelectorAll(
    '[data-haibane-tag-chip], [data-tag-value], [data-testid*="tag" i], [role="listitem"], [role="option"], [class*="chip" i], [class*="pill" i], [class*="token" i], span, div'
  ));

  const seenEl = new Set();
  const candidates = [];
  for (const el of rawNodes) {
    if (!el || seenEl.has(el) || el === tagInput || el.contains?.(tagInput)) continue;
    if (tagInput?.contains?.(el)) continue;
    if (el.tagName === 'BUTTON' || el.getAttribute?.('role') === 'button') continue;

    const cls = String(el.className || '');
    const isLabelClass = /(chip|pill|token|tag)[_-]?label/i.test(cls);
    const hasChipClass = !isLabelClass && /(?:^|[\s_-])(chip|pill|token)(?:$|[\s_-])/i.test(cls);
    const hasSemanticAttr = (
      el.getAttribute?.('data-haibane-tag-chip') !== null ||
      el.getAttribute?.('data-tag-value') !== null ||
      el.getAttribute?.('role') === 'listitem' ||
      el.getAttribute?.('role') === 'option' ||
      hasChipClass
    );

    const btns = Array.from(el.querySelectorAll?.('button, [role="button"], [aria-label*="eliminar" i], [aria-label*="quitar" i], [aria-label*="remove" i], [aria-label*="delete" i]') || []);
    const hasSingleRemoveBtn = btns.length === 1 && !/(informaci[oó]n|help|ayuda|info|agregar|a[nñ]adir|add)/i.test(btns[0].getAttribute?.('aria-label') || '');

    if (!hasSemanticAttr && !hasSingleRemoveBtn) continue;

    const rawText = extractRawChipText(el);
    if (!rawText || rawText.length < 2 || rawText.length > 45) continue;

    const text = normalizeSeoTag(rawText);
    const key = normalizeTagKey(text);
    if (!key || key.length < 2) continue;
    if (key === 'etiquetas de productos' || key === 'product tags' || key.startsWith('opcional') || key.startsWith('limite 20') || key.startsWith('limit 20')) {
      continue;
    }

    seenEl.add(el);
    candidates.push({ element: el, text, key });
  }

  // Conservar únicamente los nodos chip más internos (evita contar wrappers de fila StyleX como chips extra)
  return candidates.filter((cand, idx) =>
    !candidates.some((other, oIdx) => oIdx !== idx && cand.element.contains?.(other.element))
  );
}

function readTagInputValue(el) {
  if (!el) return '';
  if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true') {
    return String(el.innerText || el.textContent || '');
  }
  return String(el.value ?? '');
}

function writeTagInputValue(el, value) {
  if (!el) return;
  if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true') {
    el.textContent = value;
  } else {
    setNativeInputValue(el, value);
  }
  if (typeof InputEvent === 'function') {
    el.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      cancelable: false,
      data: value,
      inputType: value ? 'insertText' : 'deleteContentBackward'
    }));
  }
}

function dispatchTagKeySequence(el, key, code, keyCode) {
  const init = {
    key,
    code,
    keyCode,
    which: keyCode,
    charCode: keyCode,
    bubbles: true,
    cancelable: true,
    composed: true
  };
  const makeEvt = (type) => (typeof KeyboardEvent === 'function' ? new KeyboardEvent(type, init) : { type, ...init });
  el.dispatchEvent(makeEvt('keydown'));
  el.dispatchEvent(makeEvt('keypress'));
  el.dispatchEvent(makeEvt('keyup'));
}

function trySelectMatchingTagSuggestion(tagInput, tag) {
  if (typeof document === 'undefined' || !tagInput) return false;
  const targetKey = normalizeTagKey(tag);
  const controlledId = tagInput.getAttribute?.('aria-controls') || tagInput.getAttribute?.('aria-owns');
  const listboxes = controlledId && document.getElementById?.(controlledId)
    ? [document.getElementById(controlledId)]
    : Array.from(document.querySelectorAll('div[role="listbox"], ul[role="listbox"]'));

  for (const lb of listboxes) {
    const opts = Array.from(lb.querySelectorAll?.('[role="option"], li, div[role="button"]') || []);
    const match = opts.find(opt => {
      const txtKey = normalizeTagKey(opt.innerText || opt.textContent || '');
      return txtKey === targetKey || txtKey === `agregar ${targetKey}` || txtKey === `add ${targetKey}` || txtKey === `crear ${targetKey}`;
    });
    if (match) {
      match.click?.();
      return true;
    }
  }
  return false;
}

function findProductTagAddButton(container, tagInput) {
  if (!container || typeof container.querySelectorAll !== 'function') return null;
  const chipEls = getConfirmedProductTagChips(container, tagInput).map(c => c.element);
  const buttons = Array.from(container.querySelectorAll('button, [role="button"]')).filter(btn => {
    if (!btn || btn === tagInput || btn.disabled || btn.getAttribute?.('aria-disabled') === 'true') return false;
    if (chipEls.some(ch => ch.contains?.(btn))) return false;
    const aria = (btn.getAttribute?.('aria-label') || '').toLowerCase();
    if (/(eliminar|quitar|remove|delete|cerrar|close|informaci[oó]n|help|ayuda|info)/i.test(aria)) return false;
    const rect = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
    if (rect && (rect.width === 0 || rect.height === 0)) return false;
    return true;
  });
  if (!buttons.length) return null;
  return buttons.find(btn => /(agregar|a[nñ]adir|add|crear|etiqueta|tag)/i.test(btn.getAttribute?.('aria-label') || ''))
    || buttons.find(btn => (btn.innerText || btn.textContent || '').trim() === '+')
    || buttons.find(btn => Boolean(btn.querySelector?.('svg, i')))
    || null;
}

async function activateTagInputField(tagInput, container) {
  if (!tagInput) return tagInput;
  if (typeof document !== 'undefined' && document.activeElement && document.activeElement !== tagInput && typeof document.activeElement.blur === 'function') {
    try { document.activeElement.blur(); } catch (_) {}
  }
  tagInput.scrollIntoView?.({ block: "center", behavior: "instant" });

  const dispatchClickSeq = (target) => {
    if (!target) return;
    const r = typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
    const cx = r && r.width > 0 ? Math.round(r.left + r.width / 2) : 0;
    const cy = r && r.height > 0 ? Math.round(r.top + r.height / 2) : 0;
    const mouseOpts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0, buttons: 1 };
    if (typeof PointerEvent === 'function') {
      try { target.dispatchEvent(new PointerEvent('pointerdown', { ...mouseOpts, pointerId: 1, pointerType: 'mouse' })); } catch (_) {}
    }
    if (typeof MouseEvent === 'function') {
      try { target.dispatchEvent(new MouseEvent('mousedown', mouseOpts)); } catch (_) {}
    }
    try { target.focus?.({ preventScroll: true }); } catch (_) { try { target.focus?.(); } catch (__) {} }
    if (typeof FocusEvent === 'function') {
      try { target.dispatchEvent(new FocusEvent('focus', { bubbles: false })); } catch (_) {}
      try { target.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); } catch (_) {}
    }
    if (typeof PointerEvent === 'function') {
      try { target.dispatchEvent(new PointerEvent('pointerup', { ...mouseOpts, buttons: 0, pointerId: 1, pointerType: 'mouse' })); } catch (_) {}
    }
    if (typeof MouseEvent === 'function') {
      try { target.dispatchEvent(new MouseEvent('mouseup', { ...mouseOpts, buttons: 0 })); } catch (_) {}
    }
    target.click?.();
  };

  const labelTarget = tagInput.closest?.('label') || container || tagInput.parentElement;
  if (labelTarget && labelTarget !== tagInput) {
    dispatchClickSeq(labelTarget);
  }
  dispatchClickSeq(tagInput);
  await new Promise(r => setTimeout(r, 220));

  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (active && active !== tagInput && isEligibleTagInputElement(active) && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable) && (!container || container.contains?.(active))) {
    return active;
  }
  return tagInput;
}

/**
 * Inyecta y confirma hasta 20 etiquetas SEO individuales como chips/píldoras en el campo nativo de Marketplace
 */
async function injectProductTags(tags) {
  const MAX_TAGS = 20;
  if (!Array.isArray(tags) || tags.length === 0) return false;

  scrollFormContainer(650);
  await new Promise(r => setTimeout(r, 250));

  let tagInput = findProductTagsInput();
  if (!tagInput) {
    // Si aún no está en foco, buscar el contenedor de texto y hacer clic para montar el input
    const tagLabel = Array.from(document.querySelectorAll('label, div, span')).find(el => {
      const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
      return (txt === 'etiquetas de productos' || txt === 'product tags' || txt.startsWith('etiquetas de productos')) && (el.children?.length || 0) <= 2;
    });
    if (tagLabel) {
      tagLabel.scrollIntoView?.({ block: "center", behavior: "instant" });
      tagLabel.click?.();
      await new Promise(r => setTimeout(r, 150));
      if (isEligibleTagInputElement(document.activeElement) && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA' || document.activeElement.isContentEditable)) {
        tagInput = document.activeElement;
      }
    }
  }

  if (!tagInput) {
    tagInput = findProductTagsInput();
  }

  if (!tagInput) {
    console.warn("Haibane: No se encontró el campo exclusivo de Etiquetas de productos tras scroll.");
    return false;
  }

  let container = findProductTagsContainer(tagInput);
  tagInput = await activateTagInputField(tagInput, container);
  container = findProductTagsContainer(tagInput) || container;

  const existingChips = getConfirmedProductTagChips(container, tagInput);
  const seenKeys = new Set(existingChips.map(c => c.key));
  let totalChipsCount = existingChips.length;

  const cleanQueue = sanitizeSeoTags(tags, null, MAX_TAGS);
  if (totalChipsCount >= MAX_TAGS) {
    if (readTagInputValue(tagInput).trim() !== '') {
      writeTagInputValue(tagInput, '');
    }
    return true;
  }

  const refreshRefs = () => {
    if (!tagInput || tagInput.isConnected === false) {
      const refound = findProductTagsInput();
      if (refound) tagInput = refound;
    }
    container = findProductTagsContainer(tagInput) || container;
    tagInput?.setAttribute?.('data-haibane-tag-input', '1');
    container?.setAttribute?.('data-haibane-tag-container', '1');
  };

  // Nunca asumir confirmación por input vacío: exigir incremento o presencia real del chip
  const isTagConfirmed = (expectedKey, prevChipCount) => {
    refreshRefs();
    const currentChips = getConfirmedProductTagChips(container, tagInput);
    return currentChips.length > prevChipCount || currentChips.some(c => c.key === expectedKey);
  };

  let insertedCount = 0;
  let tagIndex = 0;
  refreshRefs();
  try {
    for (const tag of cleanQueue) {
      if (totalChipsCount >= MAX_TAGS) break;
      const tagKey = normalizeTagKey(tag);
      if (!tagKey || seenKeys.has(tagKey)) continue;

      try {
        refreshRefs();
        const prevChips = getConfirmedProductTagChips(container, tagInput);
        const prevChipCount = prevChips.length;
        let confirmed = false;

        // 1. Extensión Chrome real: ejecutar en MAIN world (activación clic/foco -> etiqueta -> flush React -> Enter -> botón '+')
        if (isExtensionValid()) {
          const needsActivation = tagIndex === 0 || (typeof document !== 'undefined' && document.activeElement !== tagInput);
          const mwRes = await safeSendMessageWithTimeout({ action: "CONFIRM_TAG_IN_MAIN_WORLD", tag, needsActivation }, 3500);
          await new Promise(r => setTimeout(r, 70));
          confirmed = isTagConfirmed(tagKey, prevChipCount) || Boolean(mwRes?.success && mwRes?.result?.success);
        }

        // 2. Respaldo / DOM local: asegurar activación -> escribir etiqueta + esperar + Enter (sin usar coma)
        if (!confirmed) {
          refreshRefs();
          if (typeof document !== 'undefined' && document.activeElement !== tagInput) {
            tagInput = await activateTagInputField(tagInput, container);
            refreshRefs();
          }
          if (readTagInputValue(tagInput).trim() !== '') {
            writeTagInputValue(tagInput, '');
          }
          tagInput.focus?.();
          tagInput.click?.();

          writeTagInputValue(tagInput, tag);
          await new Promise(r => setTimeout(r, 90));
          dispatchTagKeySequence(tagInput, 'Enter', 'Enter', 13);
          await new Promise(r => setTimeout(r, 120));
          confirmed = isTagConfirmed(tagKey, prevChipCount);
        }

        // 3. Respaldo B: botón circular '+' dentro del contenedor si Enter no convirtió el chip
        if (!confirmed) {
          refreshRefs();
          if (readTagInputValue(tagInput).trim() !== tag) {
            writeTagInputValue(tagInput, tag);
            await new Promise(r => setTimeout(r, 90));
          }
          const addBtn = findProductTagAddButton(container, tagInput);
          if (addBtn) {
            addBtn.click?.();
            await new Promise(r => setTimeout(r, 100));
            confirmed = isTagConfirmed(tagKey, prevChipCount);
          }
        }

        // 4. Respaldo C: sugerencia/opción en listbox desplegable si existe
        if (!confirmed) {
          if (trySelectMatchingTagSuggestion(tagInput, tag)) {
            await new Promise(r => setTimeout(r, 80));
            confirmed = isTagConfirmed(tagKey, prevChipCount);
          }
        }

        // 5. Limpiar cualquier texto plano residual sin confirmar para evitar estados como "meltydeays"
        refreshRefs();
        if (readTagInputValue(tagInput).trim() !== '') {
          writeTagInputValue(tagInput, '');
        }

        if (confirmed) {
          seenKeys.add(tagKey);
          insertedCount++;
          const updatedChipsCount = getConfirmedProductTagChips(container, tagInput).length;
          totalChipsCount = Math.max(totalChipsCount + 1, updatedChipsCount);
        }
        tagIndex++;
        await new Promise(r => setTimeout(r, 60));
      } catch (e) {
        console.warn(`Error al inyectar etiqueta '${tag}':`, e);
        try {
          if (readTagInputValue(tagInput).trim() !== '') {
            writeTagInputValue(tagInput, '');
          }
        } catch (_) {}
      }
    }
  } finally {
    try {
      tagInput?.removeAttribute?.('data-haibane-tag-input');
      container?.removeAttribute?.('data-haibane-tag-container');
      document.querySelectorAll?.('[data-haibane-tag-input]').forEach(n => n.removeAttribute('data-haibane-tag-input'));
      document.querySelectorAll?.('[data-haibane-tag-container]').forEach(n => n.removeAttribute('data-haibane-tag-container'));
    } catch (_) {}
  }

  // Limpieza final defensiva de cualquier texto residual sin confirmar
  refreshRefs();
  try {
    tagInput?.removeAttribute?.('data-haibane-tag-input');
    container?.removeAttribute?.('data-haibane-tag-container');
  } catch (_) {}
  if (tagInput && readTagInputValue(tagInput).trim() !== '') {
    writeTagInputValue(tagInput, '');
  }

  console.log(`✓ Haibane: ${insertedCount} etiquetas confirmadas como chips en Etiquetas de productos (total: ${totalChipsCount}/20).`);
  return insertedCount > 0 || existingChips.length > 0;
}

/**
 * Marca automáticamente las preferencias de entrega: Encuentro en lugar público, Retiro en la puerta y Entrega en la puerta
 */
async function autoSelectDeliveryPreferences() {
  scrollFormContainer(650);
  await new Promise(r => setTimeout(r, 450));

  const preferences = [
    { name: "Encuentro en un lugar público", keywords: ["encuentro en un lugar público", "lugar público", "lugar publico"] },
    { name: "Retiro en la puerta", keywords: ["retiro en la puerta", "retira el artículo en tu puerta", "retira el articulo en tu puerta"] },
    { name: "Entrega en la puerta", keywords: ["entrega en la puerta", "entrega en la puerta del comprador"] }
  ];

  for (const pref of preferences) {
    try {
      // 1. Buscar elementos de texto hoja
      const textNodes = Array.from(document.querySelectorAll('div, span, label, p')).filter(el => {
        const txt = (el.innerText || "").trim().toLowerCase();
        return pref.keywords.some(k => txt.includes(k)) && txt.length < 100 && el.children.length <= 3;
      });

      if (textNodes.length === 0) {
        console.warn(`Haibane: No se encontró texto para preferencia '${pref.name}'`);
        continue;
      }

      textNodes.sort((a, b) => (a.innerText || "").length - (b.innerText || "").length);
      const textEl = textNodes[0];

      // 2. Localizar el contenedor de la fila
      const row = textEl.closest('div[role="listitem"]') || 
                  textEl.closest('label') || 
                  textEl.closest('div[role="button"]') ||
                  textEl.parentElement?.parentElement || 
                  textEl.parentElement;

      if (!row) continue;

      // 3. Localizar el checkbox dentro de la fila o en el propio row
      const box = row.querySelector('div[role="checkbox"], input[type="checkbox"], div[aria-checked]') || row;

      const isChecked = (
        box.checked === true ||
        box.getAttribute('aria-checked') === 'true' ||
        box.getAttribute('aria-pressed') === 'true' ||
        row.getAttribute('aria-checked') === 'true'
      );

      if (!isChecked) {
        box.scrollIntoView({ block: "center", behavior: "instant" });
        await new Promise(r => setTimeout(r, 80));

        const targetToClick = box !== row ? box : (row.querySelector('label') || row);
        targetToClick.click();
        targetToClick.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        targetToClick.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
        targetToClick.dispatchEvent(new Event("change", { bubbles: true }));

        console.log(`✓ Haibane: Preferencia activada -> ${pref.name}`);
        await new Promise(r => setTimeout(r, 200));

        // Respaldo secundario si aún no cambió el estado
        const stillChecked = (
          box.checked === true ||
          box.getAttribute('aria-checked') === 'true' ||
          row.getAttribute('aria-checked') === 'true'
        );
        if (!stillChecked && row !== targetToClick) {
          row.click();
          row.dispatchEvent(new Event("change", { bubbles: true }));
          await new Promise(r => setTimeout(r, 150));
        }
      } else {
        console.log(`Haibane: Preferencia ya estaba activa -> ${pref.name}`);
      }
    } catch (err) {
      console.warn(`Haibane: Error al marcar preferencia '${pref.name}':`, err);
    }
  }
}

/**
 * Aplica formato llamativo y profesional con emojis sutiles y balanceados ("tranquis sin exagerar")
 * a los títulos de Facebook Marketplace según el tipo de producto.
 */
function formatCatchyMarketplaceTitle(rawTitle = "", category = "", description = "") {
  let title = String(rawTitle || "")
    .replace(/(\$|c\$|\busd\b)\s*\d+/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!title) return "Artículo en Venta";

  // Si el título ya contiene 2 o más emojis, respetarlo tal cual
  const emojiMatches = title.match(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{27BF}\u{1FA70}-\u{1FAFF}]/gu) || [];
  if (emojiMatches.length >= 2) {
    return title.slice(0, 80).trim();
  }

  const norm = (title + " " + (category || "") + " " + (description || "")).toLowerCase();

  let prefix = "✨";
  let suffix = "🚀";

  if (/mando|control|gamepad|joystick|gamesir|windchaser|8bitdo|flydigi|switch|ps4|ps5|xbox/i.test(norm)) {
    prefix = "🎮";
    suffix = "🕹️✨";
  } else if (/fan|turbina|soplador|aspiradora|jet fan|turbo fan|cooler|aire/i.test(norm)) {
    prefix = "🔥";
    suffix = "🌪️✨";
  } else if (/power bank|powerbank|bater[ií]a|cargador|charging|grip|anker/i.test(norm)) {
    prefix = "🔋";
    suffix = "⚡";
  } else if (/laptop|pc gamer|computadora|rtx|intel|ryzen|predator|helios|asus|legion|bestia/i.test(norm)) {
    prefix = "⚡";
    suffix = "⚡";
  } else if (/repetidor|extensor|wifi|wi-fi|router|tp-?link|\bred(es)?\b|antena/i.test(norm)) {
    prefix = "📶";
    suffix = "🌐⚡";
  } else if (/aud[ií]fono|auricular|headset|headphone|earbud|airpod|sonido|parlante|bocina|soundcore|jbl/i.test(norm)) {
    prefix = "🎧";
    suffix = "🎵✨";
  } else if (/teclado|keyboard|keychron|epomaker|redragon|ajazz/i.test(norm)) {
    prefix = "⌨️";
    suffix = "✨";
  } else if (/mouse|rat[oó]n|attack shark|logitech|glorious/i.test(norm)) {
    prefix = "🖱️";
    suffix = "✨";
  } else if (/smartwatch|reloj|band/i.test(norm)) {
    prefix = "⌚";
    suffix = "✨";
  } else if (/celular|tel[eé]fono|smartphone|iphone|galaxy|xiaomi|redmi/i.test(norm)) {
    prefix = "📱";
    suffix = "✨";
  }

  let cleanCore = title
    .replace(/^[\u{1F300}-\u{1F9FF}\u{2600}-\u{27BF}\u{1FA70}-\u{1FAFF}\s]+/gu, "")
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{27BF}\u{1FA70}-\u{1FAFF}\s]+$/gu, "")
    .trim();

  let catchy = `${prefix} ${cleanCore} ${suffix}`.trim();

  if (catchy.length > 80) {
    const maxCoreLen = 80 - prefix.length - suffix.length - 2;
    cleanCore = cleanCore.slice(0, maxCoreLen).trim();
    catchy = `${prefix} ${cleanCore} ${suffix}`.trim();
  }

  return catchy;
}

function findFacebookNextButton() {
  const byAria = Array.from(document.querySelectorAll('div[aria-label="Siguiente"], div[aria-label="Next"], button[aria-label="Siguiente"], button[aria-label="Next"], [role="button"][aria-label*="Siguiente" i], [role="button"][aria-label*="Next" i]'));
  const validAria = byAria.find(b => !b.disabled && b.getAttribute("aria-disabled") !== "true" && b.offsetParent !== null && (!b.id || !b.id.startsWith("haibane")));
  if (validAria) return validAria;

  const buttons = Array.from(document.querySelectorAll('div[role="button"], button'));
  return buttons.find(b => {
    if (b.disabled || b.getAttribute("aria-disabled") === "true") return false;
    if (b.offsetParent === null) return false;
    if (b.id && b.id.startsWith("haibane")) return false;
    const txt = (b.innerText || b.textContent || "").trim().toLowerCase();
    return (txt === "siguiente" || txt === "next" || txt === "continuar" || txt === "continue");
  }) || null;
}

function triggerAutoFillPipeline(product) {
  if (isAutofillPipelineActive || isAutofillPipelineCompleted) {
    console.log("Haibane: Pipeline de auto-rellenado ya en curso o finalizado, omitiendo ejecución redundante.");
    return;
  }
  isAutofillPipelineActive = true;

  let attempts = 0;
  const maxAttempts = 30; // 30 intentos x 350ms = ~10.5 segundos
  const interval = setInterval(async () => {
    attempts++;
    const { titleInput, priceInput, fileInput } = findFacebookMarketplaceInputs();

    if (titleInput || priceInput || fileInput) {
      clearInterval(interval);
      const statusEl = document.getElementById("haibane-autofill-status");
      if (statusEl) statusEl.textContent = "⏳ Paso 1/7: Inyectando fotos HD y slide QR...";

      const rawPriceNio = product.priceNio || Math.round((product.priceUsd || 0) * 37.0);
      const roundedPrice = getSmartRoundedPrice(rawPriceNio);
      const images = Array.isArray(product.images) && product.images.length > 0 
        ? product.images 
        : (product.imageUrl ? [product.imageUrl] : []);

      // 1. Fotos HD deduplicadas + Slide con Código QR oficial (solo 1 vez con lock)
      if (images.length > 0 && fileInput) {
        try {
          await injectProductPhotosToForm(images, product.id);
          await new Promise(r => setTimeout(r, 600));
        } catch (e) {
          console.warn("Error en fotos:", e);
        }
      }

      // 2. Título llamativo con emojis balanceados
      if (statusEl) statusEl.textContent = "⏳ Paso 2/7: Inyectando título con estilo llamativo...";
      if (titleInput) {
        const catchyTitle = formatCatchyMarketplaceTitle(product.title, product.category, product.description);
        setNativeInputValue(titleInput, catchyTitle.slice(0, 80));
      }

      // 3. Precio Redondo Inteligente
      if (priceInput) {
        setNativeInputValue(priceInput, String(roundedPrice));
      }

      await new Promise(r => setTimeout(r, 500));

      // 4. Categoría (Secuencial)
      if (statusEl) statusEl.textContent = "⏳ Paso 3/7: Seleccionando categoría óptima...";
      try {
        await autoSelectCategory(product);
        await new Promise(r => setTimeout(r, 700));
      } catch (e) {
        console.warn("Error en categoría:", e);
      }

      // 5. Estado "Nuevo" (Secuencial tras cierre de categoría)
      if (statusEl) statusEl.textContent = "⏳ Paso 4/8: Estableciendo estado 'Nuevo'...";
      try {
        await autoSelectCondition("Nuevo");
        await new Promise(r => setTimeout(r, 600));
      } catch (e) {
        console.warn("Error en estado:", e);
      }

      // 6. Marca de Producto (solo si está en catálogo web, si no se deja limpia/vacía)
      if (statusEl) statusEl.textContent = "⏳ Paso 5/8: Configurando campo Marca...";
      try {
        await injectProductBrand(product);
        await new Promise(r => setTimeout(r, 400));
      } catch (e) {
        console.warn("Error en marca:", e);
      }

      // 7. Descripción con enlace oficial y mención del QR
      if (statusEl) statusEl.textContent = "⏳ Paso 6/8: Rellenando ficha técnica con link web y QR...";
      try {
        await expandAndFillDescription(product);
        await new Promise(r => setTimeout(r, 500));
      } catch (e) {
        console.warn("Error en descripción:", e);
      }

      // 8. Etiquetas de Producto (hasta 20 tags SEO exclusivas en su campo)
      if (statusEl) statusEl.textContent = "⏳ Paso 7/8: Inyectando 20 etiquetas SEO con IA en Etiquetas de productos...";
      try {
        const tags = await generateProductSeoTags(product);
        await injectProductTags(tags);
        await new Promise(r => setTimeout(r, 500));
      } catch (e) {
        console.warn("Error en etiquetas:", e);
      }

      // 9. Preferencias de Entrega (Encuentro público, Retiro en puerta, Entrega en puerta)
      if (statusEl) statusEl.textContent = "⏳ Paso 8/8: Marcando preferencias de entrega y retiro...";
      try {
        await autoSelectDeliveryPreferences();
      } catch (e) {
        console.warn("Error en preferencias:", e);
      }

      isAutofillPipelineCompleted = true;
      isAutofillPipelineActive = false;

      const urlParams = getHaibaneCreateParams();
      const isAutoPublish = urlParams.get("auto_publish") !== "false";

      if (statusEl) {
        statusEl.innerHTML = `<span style="color:#10b981; font-weight:700;">✓ Ficha y fotos inyectadas al 100%.</span> ${isAutoPublish ? 'Avanzando a grupos automáticamente...' : "Pulsa 'Siguiente'."}`;
      }
      const nextBtn = document.getElementById("haibane-hud-btn-next");
      if (nextBtn) {
        nextBtn.style.background = "#059669";
        nextBtn.style.boxShadow = "0 0 12px rgba(16, 185, 129, 0.45)";
      }

      // Auto-avance continuo hacia la pantalla de grupos si autoPublish está activo
      if (isAutoPublish) {
        setTimeout(async () => {
          const fbNextBtn = findFacebookNextButton();
          if (fbNextBtn) {
            console.log("Haibane: Avanzando automáticamente al paso de grupos (Siguiente)...");
            await triggerFacebookClick(fbNextBtn);
          }
        }, 900);
      }
    } else if (attempts >= maxAttempts) {
      clearInterval(interval);
      isAutofillPipelineActive = false;
      const statusEl = document.getElementById("haibane-autofill-status");
      if (statusEl) {
        statusEl.innerHTML = `<span style="color:#f59e0b;">Pulsa '⚡ Inyectar' cuando el formulario cargue.</span>`;
      }
    }
  }, 350);
}

/**
 * HUD Flotante Unificado para Asistente de Publicación y Lotes IA (/marketplace/create/item)
 */
function injectPublishAssistantHud(product, batchMeta = null) {
  document.getElementById("haibane-publish-hud")?.remove();
  document.getElementById("haibane-batch-hud")?.remove();
  document.getElementById("haibane-publish-banner")?.remove();

  if (!product) return;

  const hud = document.createElement("div");
  hud.id = "haibane-publish-hud";
  hud.style.cssText = `
    position: fixed;
    top: 16px;
    right: 20px;
    width: 320px;
    max-width: calc(100vw - 32px);
    box-sizing: border-box;
    background: rgba(11, 17, 32, 0.95);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border: 1px solid rgba(56, 189, 248, 0.35);
    border-radius: 12px;
    padding: 12px 14px;
    color: #f8fafc;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 11.5px;
    z-index: 2147483647;
    box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.75), 0 0 18px rgba(56, 189, 248, 0.12);
    display: flex;
    flex-direction: column;
    gap: 8px;
    user-select: none;
    transition: all 0.2s ease;
  `;

  const isBatch = !!batchMeta;
  const priceNio = product.priceNio || Math.round((product.priceUsd || 0) * 37.0);
  const images = Array.isArray(product.images) && product.images.length > 0 
    ? product.images 
    : (product.imageUrl ? [product.imageUrl] : []);

  const headerBadge = isBatch
    ? `<span style="font-size: 9.5px; background: rgba(2, 132, 199, 0.25); border: 1px solid rgba(56, 189, 248, 0.4); color: #38bdf8; padding: 2px 7px; border-radius: 9999px; font-weight: 800;">${(batchMeta.batchIndex || 0) + 1} de ${batchMeta.batchTotal || 1}</span>`
    : `<span style="font-size: 9.5px; background: rgba(168, 85, 247, 0.2); border: 1px solid rgba(168, 85, 247, 0.4); color: #d8b4fe; padding: 2px 7px; border-radius: 9999px; font-weight: 800;">GEMELO WEB</span>`;

  const headerTitle = isBatch
    ? `<strong style="color: #38bdf8; font-size: 11.5px; letter-spacing: 0.3px; display: flex; align-items: center; gap: 6px;">
        <span style="display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #38bdf8; box-shadow: 0 0 6px #38bdf8;"></span>
        LOTE DE RENOVACIÓN
       </strong>`
    : `<strong style="color: #c084fc; font-size: 11.5px; letter-spacing: 0.3px; display: flex; align-items: center; gap: 6px;">
        <span style="display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #c084fc; box-shadow: 0 0 6px #c084fc;"></span>
        HAIBANE ASISTENTE
       </strong>`;

  const isLastBatchItem = isBatch && ((batchMeta.batchIndex || 0) + 1 >= (batchMeta.batchTotal || 1));
  const nextBtnLabel = isLastBatchItem ? "🏁 Finalizar Lote" : "⏭ Siguiente";
  const nextBtnBg = isLastBatchItem ? "#059669" : "#0284c7";

  const actionButtons = isBatch
    ? `
      <button id="haibane-hud-btn-next" style="flex: 1; background: ${nextBtnBg}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 10px; font-weight: 700; cursor: pointer; font-size: 11px; transition: all 0.2s ease; display: flex; align-items: center; justify-content: center; gap: 5px;" title="${isLastBatchItem ? 'Concluir lote de publicaciones' : 'Avanzar a la siguiente publicación'}">
        ${nextBtnLabel}
      </button>
      <button id="haibane-btn-do-autofill" style="background: rgba(30, 41, 59, 0.8); color: #94a3b8; border: 1px solid #334155; border-radius: 6px; padding: 6px 10px; font-weight: 700; cursor: pointer; font-size: 11px; transition: all 0.15s ease;" title="Re-inyectar fotos y datos">
        ⚡ Re-inyectar
      </button>
      <button id="haibane-hud-btn-cancel" style="background: rgba(30, 41, 59, 0.8); color: #f87171; border: 1px solid #334155; border-radius: 6px; padding: 6px 10px; font-weight: 700; cursor: pointer; font-size: 11px;" title="Detener el lote de renovación">
        ✕
      </button>
    `
    : `
      <button id="haibane-btn-do-autofill" style="flex: 1; background: #7e22ce; color: #ffffff; border: none; border-radius: 6px; padding: 6px 12px; font-weight: 700; cursor: pointer; font-size: 11px; transition: all 0.2s ease;">
        ⚡ Re-inyectar Formulario & Fotos
      </button>
      <button id="haibane-btn-close-banner" style="background: rgba(30, 41, 59, 0.8); color: #94a3b8; border: 1px solid #334155; border-radius: 6px; padding: 6px 10px; font-weight: 700; cursor: pointer; font-size: 11px;" title="Cerrar panel">
        ✕
      </button>
    `;

  hud.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(51, 65, 85, 0.6); padding-bottom: 6px;">
      ${headerTitle}
      ${headerBadge}
    </div>
    <div style="display: flex; flex-direction: column; gap: 2px;">
      <div style="color: #f1f5f9; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11.5px;" title="${product.title || ''}">
        ${product.title || "Publicación"}
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; font-size: 10.5px; margin-top: 1px;">
        <span style="color: #38bdf8; font-weight: 700;">C$ ${priceNio.toLocaleString()} <span style="color: #64748b; font-weight: 500;">($${product.priceUsd || 0})</span></span>
        <span style="color: #94a3b8; background: rgba(30, 41, 59, 0.6); padding: 1px 6px; border-radius: 4px; font-size: 10px;">📷 ${images.length} fotos + QR</span>
      </div>
    </div>
    <div id="haibane-autofill-status" style="font-size: 10.5px; color: #94a3b8; line-height: 1.35; padding: 6px 8px; background: rgba(15, 23, 42, 0.65); border-radius: 6px; border: 1px solid rgba(51, 65, 85, 0.5); min-height: 18px;">
      <span id="haibane-batch-hud-status">Inyectando fotos HD, ficha y datos...</span>
    </div>
    <div style="display: flex; gap: 6px; margin-top: 2px;">
      ${actionButtons}
    </div>
  `;

  document.body.appendChild(hud);

  document.getElementById("haibane-hud-btn-next")?.addEventListener("click", async () => {
    if (isLastBatchItem) {
      await chrome.storage?.local?.set({ activeRelistBatch: null, pendingDeletions: [] });
      showHaibaneToast("🎉 ¡Lote completado con éxito! Todas las publicaciones han sido subidas.");
      setTimeout(() => {
        window.location.href = "https://www.facebook.com/marketplace/you/selling";
      }, 700);
    } else {
      chrome.runtime?.sendMessage({ action: "FORCE_NEXT_BATCH_ITEM" });
    }
  });

  document.getElementById("haibane-hud-btn-cancel")?.addEventListener("click", () => {
    chrome.runtime?.sendMessage({ action: "CANCEL_BATCH_RELIST" });
    hud.remove();
  });

  document.getElementById("haibane-btn-close-banner")?.addEventListener("click", () => {
    hud.remove();
  });

  document.getElementById("haibane-btn-do-autofill")?.addEventListener("click", () => {
    isAutofillPipelineActive = false;
    isAutofillPipelineCompleted = false;
    const statusEl = document.getElementById("haibane-autofill-status");
    if (statusEl) statusEl.textContent = "⏳ Reiniciando inyección de ficha y fotos...";
    triggerAutoFillPipeline(product);
    watchForPublishCompletion(product.id || "", product._collection || activeSyncCollection || "rewards_catalog", batchMeta?.oldListingId || "", product.title || "");
  });
}

function injectBatchHud(batchIndex, batchTotal, itemTitle, oldListingId) {
  injectPublishAssistantHud({ title: itemTitle }, { batchIndex, batchTotal, oldListingId });
}

let cachedCreateContext = null;

function getHaibaneCreateParams() {
  const merged = new URLSearchParams();
  const rawHash = typeof window !== "undefined" ? (window.location?.hash || "") : "";
  const hashQuery = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
  if (hashQuery) {
    const hashParams = new URLSearchParams(hashQuery);
    hashParams.forEach((v, k) => merged.set(k, v));
  }
  const rawSearch = typeof window !== "undefined" ? (window.location?.search || "") : "";
  if (rawSearch) {
    const searchParams = new URLSearchParams(rawSearch);
    searchParams.forEach((v, k) => merged.set(k, v));
  }
  return merged;
}

function isFacebookHttpErrorPage() {
  if (typeof document === "undefined") return false;
  const bodyText = (document.body?.innerText || document.body?.textContent || "").toLowerCase();
  const hasErrorText =
    bodyText.includes("4xx client error") ||
    bodyText.includes("the request could not be processed") ||
    bodyText.includes("5xx server error");
  if (!hasErrorText) return false;
  const hasInputs = Boolean(document.querySelector('input, textarea, [contenteditable="true"]'));
  return !hasInputs;
}

/**
 * Asistente de Creación Automática Web ➔ Facebook Marketplace (/marketplace/create/item)
 */
function initAutoPublishAssistant() {
  const urlParams = getHaibaneCreateParams();
  const haibaneId = urlParams.get("haibane_id");
  if (!haibaneId) return;

  if (isFacebookHttpErrorPage()) {
    const rawSearch = window.location?.search || "";
    const retryKey = `haibane_4xx_retry_${haibaneId}`;
    let alreadyRetried = false;
    try {
      alreadyRetried = sessionStorage.getItem(retryKey) === "1";
    } catch (_) {}

    if (!alreadyRetried) {
      try { sessionStorage.setItem(retryKey, "1"); } catch (_) {}
      if (rawSearch) {
        const cleanParams = new URLSearchParams();
        ["haibane_id", "auto_publish", "auto_relist", "old_listing_id", "batch_active", "batch_index", "batch_total", "override_price", "prefer_real_photos"].forEach((k) => {
          const v = urlParams.get(k);
          if (v !== null && v !== "") cleanParams.set(k, v);
        });
        window.location.replace(`https://www.facebook.com/marketplace/create/item#${cleanParams.toString()}`);
        return;
      }
      if (typeof window.location?.reload === "function") {
        window.location.reload();
        return;
      }
    }

    const isBatchErr = urlParams.get("batch_active") === "true";
    const batchIdxErr = parseInt(urlParams.get("batch_index") ?? "0", 10);
    const batchTotalErr = parseInt(urlParams.get("batch_total") ?? "1", 10);
    const oldIdErr = urlParams.get("old_listing_id") || "";
    if (isBatchErr && typeof document.body?.appendChild === "function") {
      injectBatchHud(batchIdxErr, batchTotalErr, urlParams.get("title") || "Error 4xx de Facebook", oldIdErr);
      const st = document.getElementById("haibane-autofill-status");
      if (st) st.textContent = "⚠️ Facebook devolvió error 4xx. Espera unos segundos o pulsa Siguiente.";
    } else if (typeof document.body?.appendChild === "function" && !document.getElementById("haibane-4xx-retry-hud")) {
      const retryHud = document.createElement("div");
      retryHud.id = "haibane-4xx-retry-hud";
      retryHud.style.cssText = "position:fixed;top:16px;right:20px;z-index:2147483647;background:#0f172a;color:#f8fafc;border:1px solid #f59e0b;border-radius:10px;padding:10px 14px;font-family:sans-serif;font-size:12px;display:flex;align-items:center;gap:10px;box-shadow:0 8px 24px rgba(0,0,0,0.6);";
      retryHud.innerHTML = `<span>⚠️ Facebook devolvió error 4xx.</span><button id="haibane-btn-retry-4xx" style="background:#0284c7;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;">🔄 Reintentar</button>`;
      document.body.appendChild(retryHud);
      document.getElementById("haibane-btn-retry-4xx")?.addEventListener?.("click", () => {
        try { sessionStorage.removeItem(retryKey); } catch (_) {}
        window.location.reload?.();
      });
    }
    showHaibaneToast("⚠️ Facebook devolvió error 4xx. Usa el botón Reintentar o Siguiente.");
    return;
  }

  const startAssistant = (ctx) => {
    const urlOldListingId = urlParams.get("old_listing_id") || "";
    const activeCtx = (
      ctx &&
      ctx.productId === haibaneId &&
      String(ctx.oldListingId || "") === String(urlOldListingId) &&
      (Date.now() - (ctx.createdAt || 0)) < 20 * 60 * 1000
    )
      ? ctx
      : null;
    if (activeCtx) cachedCreateContext = activeCtx;

    const overridePrice = urlParams.get("override_price") || (activeCtx?.overridePrice ? String(activeCtx.overridePrice) : "");
    const isBatch = urlParams.get("batch_active") === "true" || Boolean(activeCtx?.isBatch);
    const batchIndex = parseInt(urlParams.get("batch_index") ?? String(activeCtx?.batchIndex ?? 0), 10);
    const batchTotal = parseInt(urlParams.get("batch_total") ?? String(activeCtx?.batchTotal ?? 1), 10);
    const oldListingId = urlParams.get("old_listing_id") || activeCtx?.oldListingId || "";
    const preferRealPhotos = urlParams.get("prefer_real_photos") === "true" || Boolean(activeCtx?.preferRealPhotos);
    const thumbUrl = urlParams.get("thumb_url") || activeCtx?.thumb || "";
    const ctxTitle = urlParams.get("title") || activeCtx?.title || "";

    const currentSignature = `${window.location.pathname}?haibane_id=${haibaneId}&old=${oldListingId}&b=${batchIndex}`;
    if (assistantInitializedForUrl === currentSignature) {
      return; // Ya inicializado para esta URL exacta
    }
    assistantInitializedForUrl = currentSignature;
    isAutofillPipelineActive = false;
    isAutofillPipelineCompleted = false;
    lastPublishClickedAt = 0;

    // Descarga anticipada cuando es item de Facebook o cuando el usuario eligió "Mismas fotos de FB"
    const prefetchedPhotos = Array.isArray(activeCtx?.prefetchedFbPhotos) ? activeCtx.prefetchedFbPhotos : [];
    const fbPhotosPromise = (prefetchedPhotos.length === 0 && oldListingId && (!haibaneId || haibaneId.startsWith("fb_") || preferRealPhotos))
      ? fetchAllListingPhotosFromFacebook(oldListingId)
      : Promise.resolve(prefetchedPhotos);

    let loaded = false;
    async function onProductLoaded(prod) {
      if (loaded) return;
      loaded = true;
      let isFbFallbackProd = false;
      if (!prod) {
        if (haibaneId && haibaneId.startsWith("fb_")) {
          isFbFallbackProd = true;
          const urlTitle = ctxTitle || "Artículo en Venta";
          prod = {
            id: haibaneId,
            title: urlTitle,
            priceNio: Number(overridePrice) || 0,
            images: thumbUrl ? [thumbUrl] : [],
            description: `Artículo verificado disponible para entrega inmediata en Juigalpa.\n• Estado: Excelente\n• Garantía física y revisión presencial`,
            category: "electronics",
            _collection: "products"
          };
        } else {
          console.warn("No se pudo obtener el producto para auto-publicar:", haibaneId);
          return;
        }
      }
      if (overridePrice && !isNaN(Number(overridePrice)) && Number(overridePrice) > 0) {
        prod.priceNio = Number(overridePrice);
      }

      // Prioridad 1: Recopilar exhaustivamente TODAS las fotos oficiales del catálogo web sin omitir ninguna
      const candidateWebImages = [];

      // Portada principal del producto
      const mainCover = (typeof prod.imageUrl === "string" && prod.imageUrl.trim())
        ? upgradeImageUrlToMasterHd(prod.imageUrl.replaceAll("&amp;", "&").trim())
        : ((typeof prod.image === "string" && prod.image.trim()) ? upgradeImageUrlToMasterHd(prod.image.replaceAll("&amp;", "&").trim()) : null);

      if (mainCover) {
        candidateWebImages.push(mainCover);
      }

      // Todas las fotos de galería registradas en el catálogo web (images, image_urls, gallery, photos)
      const rawGalleries = [prod.images, prod.image_urls, prod.gallery, prod.photos];
      for (const gal of rawGalleries) {
        if (Array.isArray(gal)) {
          for (const item of gal) {
            if (typeof item === "string" && item.trim()) {
              const clean = upgradeImageUrlToMasterHd(item.replaceAll("&amp;", "&").trim());
              if (!candidateWebImages.includes(clean)) {
                candidateWebImages.push(clean);
              }
            }
          }
        }
      }

      let resolvedFbPhotos = [];
      const shouldResolveFbPhotos = preferRealPhotos || (isFbFallbackProd && (prefetchedPhotos.length > 0 || Boolean(oldListingId)));
      if (shouldResolveFbPhotos) {
        let hdPhotos = [];
        try {
          hdPhotos = await fbPhotosPromise;
        } catch (err) {
          console.warn("Aviso al esperar fotos HD de Facebook:", err);
        }

        if (Array.isArray(hdPhotos) && hdPhotos.length > 0) {
          console.log(`✓ Haibane: ${hdPhotos.length} fotos originales en HD y sin recorte recuperadas de Facebook.`);
          resolvedFbPhotos = hdPhotos.map(u => u.replaceAll("&amp;", "&").trim());
        } else if (Array.isArray(prod.fbPhotos) && prod.fbPhotos.length > 0) {
          console.log(`✓ Haibane: Usando ${prod.fbPhotos.length} fotos reales de Facebook preservadas en catálogo.`);
          resolvedFbPhotos = prod.fbPhotos.map(u => u.replaceAll("&amp;", "&").trim());
        } else if (thumbUrl) {
          console.log("✓ Haibane: Usando foto real de publicación de Facebook capturada en escaneo.");
          resolvedFbPhotos = [thumbUrl.replaceAll("&amp;", "&").trim()];
        }
      }

      const isCombo = isComboProduct(prod);
      const comboItems = isCombo ? getComboItemsList(prod) : [];
      if (isCombo) {
        for (const cIt of comboItems) {
          if (cIt.imageUrl && !candidateWebImages.includes(cIt.imageUrl)) {
            candidateWebImages.push(cIt.imageUrl);
          }
        }
      }

      if ((preferRealPhotos || isFbFallbackProd) && resolvedFbPhotos.length > 0) {
        prod.images = resolvedFbPhotos.slice(0, 9);
      } else if (candidateWebImages.length > 0) {
        console.log(`✓ Haibane: Usando ${candidateWebImages.length} fotos oficiales en alta resolución del catálogo web.`);
        prod.images = candidateWebImages.slice(0, 9);
      } else if (thumbUrl) {
        console.log("✓ Haibane: Sin fotos en catálogo web; usando foto disponible como contingencia.");
        prod.images = [thumbUrl.replaceAll("&amp;", "&").trim()];
      }

      if (isCombo && comboItems.length >= 2) {
        try {
          const collageDataUrl = await generateComboCollageDataUrl(prod, candidateWebImages);
          if (collageDataUrl) {
            const baseList = Array.isArray(prod.images) ? prod.images.filter(u => u && u !== collageDataUrl) : [];
            prod.images = [collageDataUrl, ...baseList].slice(0, 9);
            console.log(`✓ Haibane Combo: Portada collage estética generada para ${comboItems.length} artículos.`);
          }
        } catch (collageErr) {
          console.warn("Aviso generando collage de combo:", collageErr);
        }
      }

      if (Array.isArray(prod.images)) {
        prod.images = prod.images.slice(0, 9);
      }
      chrome.storage?.local?.get(["pendingTwinLinks"], (stored) => {
        const nextQueue = enqueuePendingTwinLink(stored?.pendingTwinLinks, {
          productId: prod.id,
          title: prod.title || "",
          collection: prod._collection || activeSyncCollection || "rewards_catalog",
          oldListingId: oldListingId || "",
          priceNio: Number(prod.priceNio || Math.round((prod.priceUsd || 0) * 37)) || 0,
          publishedAt: Date.now()
        });
        chrome.storage?.local?.set({ pendingTwinLinks: nextQueue });
      });
      injectPublishAssistantHud(prod, isBatch ? { batchIndex, batchTotal, oldListingId } : null);
      triggerAutoFillPipeline(prod);
      watchForPublishCompletion(prod.id, prod._collection, oldListingId, prod.title || "");
    }

    try {
      chrome.runtime?.sendMessage({ action: "GET_PRODUCT_BY_ID", productId: haibaneId }, (response) => {
        if (response && response.success && response.product) {
          onProductLoaded(response.product);
        } else {
          fetchProductDirectFromFirestore(haibaneId).then(onProductLoaded);
        }
      });
    } catch {
      fetchProductDirectFromFirestore(haibaneId).then(onProductLoaded);
    }

    // Fallback de contingencia solo si aún no cargó
    setTimeout(() => {
      if (!loaded) {
        fetchProductDirectFromFirestore(haibaneId).then(onProductLoaded);
      }
    }, 1200);
  };

  if (chrome?.storage?.local?.get) {
    chrome.storage.local.get(["activeCreateContext"], (stored) => {
      startAssistant(stored?.activeCreateContext || null);
    });
  } else {
    startAssistant(null);
  }
}

function getContextualEmojiForFeature(text) {
  const t = text.toLowerCase();
  if (/viento|soplador|turbo|flujo|aspirador|aire|enfriad|disipad|ventilad|fan|disipaci[oó]n|refrigeraci[oó]n/.test(t)) return "🌪️";
  if (/dpi|sensor|polling|anti-ghosting|precisi[oó]n|e-?sports/.test(t)) return "🎯";
  if (/teclado|teclas|switch|mec[aá]nic|membrana/.test(t)) return "⌨️";
  if (/compacto|tama[ñn]o|medidas|dimensi|ultraport[aá]til|\bcm\b|\bmm\b/.test(t)) return "📐";
  if (/rgb|chroma|arco[ií]ris/.test(t)) return "🌈";
  if (/motor|brushless|rpm|potencia|velocidad|fuerza|watts|vatios/.test(t)) return "⚡";
  if (/bater[ií]a|mah|recargable|autonom[ií]a|carga|duraci[oó]n|pila/.test(t)) return "🔋";
  if (/boquilla|magn[eé]tica|filtro|lavable|dep[oó]sito|accesorio|cepillo|im[aá]n/.test(t)) return "🧲";
  if (/inal[aá]mbrico|bluetooth|wifi|wi-fi|conexi[oó]n|type-c|usb|puerto|cable|dongle/.test(t)) return "🔌";
  if (/laptop|notebook|computador|pc|consola|celular|auto|compatible|mantenimiento|playstation|xbox|nintendo/.test(t)) return "💻";
  if (/linterna|luz|led|ilumina|alumbra|faro/.test(t)) return "💡";
  if (/silencio|silencioso|ruido|db|decibelios|sonido/.test(t)) return "🔇";
  if (/ergon[oó]mico|agarre|diseño|aluminio|port[aá]til|bolsillo|peso|ligero|antideslizante/.test(t)) return "🖐️";
  if (/2 en 1|3 en 1|multifunci[oó]n|funci[oó]n|vers[aá]til/.test(t)) return "🔄";
  if (/hall|joystick|gatillo|palanca|anti-drift|drift/.test(t)) return "🕹️";
  if (/garant|segur|protecci[oó]n|resistente/.test(t)) return "🛡️";
  if (/caja|nuevo|sellado|original|accesorios|incluye/.test(t)) return "📦";
  return "⚡";
}

function compactMarketplaceDescription(desc) {
  if (!desc || typeof desc !== "string") return desc;
  return desc.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function getComboItemsList(product) {
  if (!product || typeof product !== "object") return [];
  const rawCombo = product.comboData || product.combo_data || null;
  let items = [];
  if (rawCombo) {
    if (Array.isArray(rawCombo.items)) {
      items = rawCombo.items;
    } else if (rawCombo.itemA && rawCombo.itemB) {
      items = [rawCombo.itemA, rawCombo.itemB];
    }
  }
  return items
    .filter(it => it && typeof it === "object")
    .map(it => ({
      ...it,
      imageUrl: it.imageUrl ? upgradeImageUrlToMasterHd(String(it.imageUrl).replaceAll("&amp;", "&").trim()) : ""
    }));
}

function isComboProduct(product) {
  if (!product || typeof product !== "object") return false;
  if (product.dissolvedFromCombo || product.dissolved_from_combo) return false;
  const items = getComboItemsList(product);
  if (items.length >= 2 && product.rewardType !== "INCOMING" && product.status !== "INCOMING") {
    return true;
  }
  return product.rewardType === "COMBO" && items.length >= 2;
}

function stripDecorEmojisForLabel(str = "") {
  return String(str || "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function loadImageFromBlobOrUrl(src) {
  return new Promise(async (resolve) => {
    try {
      let blob = null;
      if (String(src).startsWith("data:")) {
        blob = dataUrlToBlob(src);
      } else {
        blob = await fetchCleanFbPhotoBlob(src);
      }
      if (!blob) return resolve(null);
      const objUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      img.src = objUrl;
    } catch {
      resolve(null);
    }
  });
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
  }
  ctx.closePath();
}

/**
 * Genera una portada collage estética 1080x1080 que muestra juntos los artículos del combo.
 */
async function generateComboCollageDataUrl(product, fallbackPool = []) {
  const items = getComboItemsList(product);
  if (items.length < 2 || typeof document === "undefined") return null;

  const displayItems = items.slice(0, 4);
  const loadedImgs = await Promise.all(
    displayItems.map((it, idx) => {
      const candidate = it.imageUrl || fallbackPool[idx] || (Array.isArray(product.images) ? product.images[idx] : "") || "";
      return candidate ? loadImageFromBlobOrUrl(candidate) : Promise.resolve(null);
    })
  );

  if (loadedImgs.filter(Boolean).length < 2) {
    return null;
  }

  try {
    const W = 1080;
    const H = 1080;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Fondo estudio oscuro elegante con degradado sutil
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, "#090d16");
    bgGrad.addColorStop(0.55, "#0f172a");
    bgGrad.addColorStop(1, "#1e1b4b");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Marco perimetral dorado sutil
    ctx.strokeStyle = "rgba(245, 158, 11, 0.55)";
    ctx.lineWidth = 4;
    drawRoundedRectPath(ctx, 18, 18, W - 36, H - 36, 28);
    ctx.stroke();

    // Encabezado superior con insignia COMBO N EN 1
    const pillW = 480;
    const pillH = 54;
    const pillX = (W - pillW) / 2;
    const pillY = 38;
    const pillGrad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY);
    pillGrad.addColorStop(0, "#d97706");
    pillGrad.addColorStop(1, "#f59e0b");
    ctx.fillStyle = pillGrad;
    drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 27);
    ctx.fill();

    ctx.fillStyle = "#090d16";
    ctx.font = "900 26px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`✦ COMBO ${items.length} EN 1 · PACK ESPECIAL ✦`, W / 2, pillY + pillH / 2 + 1);

    // Subtítulo corto del combo
    const cleanComboTitle = stripDecorEmojisForLabel(product.title || "Combo Especial");
    const shortHeader = cleanComboTitle.length > 52 ? cleanComboTitle.slice(0, 49) + "..." : cleanComboTitle;
    ctx.fillStyle = "#f8fafc";
    ctx.font = "700 24px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillText(shortHeader, W / 2, 118);

    // Calcular celdas para 2, 3 o 4 artículos
    const padX = 44;
    const topY = 148;
    const botPad = 42;
    const gap = 24;
    const availW = W - padX * 2;
    const availH = H - topY - botPad;
    const cells = [];

    if (displayItems.length === 2) {
      const cellW = (availW - gap) / 2;
      cells.push({ x: padX, y: topY, w: cellW, h: availH });
      cells.push({ x: padX + cellW + gap, y: topY, w: cellW, h: availH });
    } else if (displayItems.length === 3) {
      const topH = (availH - gap) * 0.52;
      const botH = availH - gap - topH;
      const cellW = (availW - gap) / 2;
      cells.push({ x: padX, y: topY, w: cellW, h: topH });
      cells.push({ x: padX + cellW + gap, y: topY, w: cellW, h: topH });
      cells.push({ x: padX + availW * 0.12, y: topY + topH + gap, w: availW * 0.76, h: botH });
    } else {
      const cellW = (availW - gap) / 2;
      const cellH = (availH - gap) / 2;
      cells.push({ x: padX, y: topY, w: cellW, h: cellH });
      cells.push({ x: padX + cellW + gap, y: topY, w: cellW, h: cellH });
      cells.push({ x: padX, y: topY + cellH + gap, w: cellW, h: cellH });
      cells.push({ x: padX + cellW + gap, y: topY + cellH + gap, w: cellW, h: cellH });
    }

    // Dibujar tarjetas blancas de estudio para cada artículo
    for (let i = 0; i < displayItems.length; i++) {
      const cell = cells[i];
      const item = displayItems[i];
      const img = loadedImgs[i];
      const footerH = 66;

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = "#ffffff";
      drawRoundedRectPath(ctx, cell.x, cell.y, cell.w, cell.h, 22);
      ctx.fill();
      ctx.restore();

      ctx.save();
      drawRoundedRectPath(ctx, cell.x, cell.y, cell.w, cell.h, 22);
      ctx.clip();

      if (img) {
        const imgPad = 18;
        const boxW = cell.w - imgPad * 2;
        const boxH = cell.h - footerH - imgPad * 2;
        const iw = img.naturalWidth || img.width || 1;
        const ih = img.naturalHeight || img.height || 1;
        const scale = Math.min(boxW / iw, boxH / ih);
        const drawW = iw * scale;
        const drawH = ih * scale;
        const dx = cell.x + (cell.w - drawW) / 2;
        const dy = cell.y + imgPad + (boxH - drawH) / 2;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, dx, dy, drawW, drawH);
      }

      // Banda inferior oscura con nombre limpio del artículo
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(cell.x, cell.y + cell.h - footerH, cell.w, footerH);
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(cell.x, cell.y + cell.h - footerH, cell.w, 3);

      const cleanItemName = stripDecorEmojisForLabel(item.title || item.name || `Artículo ${i + 1}`);
      const maxChars = displayItems.length <= 2 ? 28 : 26;
      const labelText = cleanItemName.length > maxChars ? cleanItemName.slice(0, maxChars - 3) + "..." : cleanItemName;

      ctx.fillStyle = "#fef08a";
      ctx.font = "800 20px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(labelText, cell.x + cell.w / 2, cell.y + cell.h - footerH / 2 + 2);
      ctx.restore();

      // Borde dorado sutil sobre la tarjeta
      ctx.strokeStyle = "rgba(217, 119, 6, 0.7)";
      ctx.lineWidth = 3;
      drawRoundedRectPath(ctx, cell.x, cell.y, cell.w, cell.h, 22);
      ctx.stroke();
    }

    // Insignia '+' central entre tarjetas
    const drawPlusBadge = (cx, cy) => {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.5)";
      ctx.shadowBlur = 12;
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(cx, cy, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, 32, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "#090d16";
      ctx.font = "900 38px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("+", cx, cy + 2);
    };

    if (displayItems.length === 2) {
      drawPlusBadge(W / 2, topY + (availH - 66) / 2);
    } else if (displayItems.length === 3) {
      drawPlusBadge(W / 2, topY + (availH - gap) * 0.24);
      drawPlusBadge(W / 2, topY + (availH - gap) * 0.52 + gap / 2);
    } else {
      drawPlusBadge(W / 2, topY + availH / 2);
    }

    return canvas.toDataURL("image/jpeg", 0.94);
  } catch (err) {
    console.warn("Haibane: Error dibujando collage de combo:", err);
    return null;
  }
}

function isComboNoiseLine(line) {
  if (!line) return true;
  const low = line.toLowerCase();
  if (low.includes("precio") || low.includes("$") || low.includes("c$") || /\bnio\b/i.test(low)) return true;
  if (low.includes("whatsapp") || low.includes("contacto:") || low.includes("5843") || low.includes("teléfono") || low.includes("pedidos")) return true;
  if (low.includes("entrega gratis") || low.includes("cargotrans") || low.includes("envíos a todo") || low.includes("entregas personales") || low.includes("puntos céntricos") || low.includes("entregas y envíos")) return true;
  if (low.includes("30 días de garantía") || low.includes("garantía:") || low.includes("garantía directa") || low.includes("garantía & respaldo") || low.includes("cobertura oficial")) return true;
  if (low.includes("características principales") || low.includes("lo que incluye y") || low.includes("the wired club")) return true;
  if (low.includes("especificaciones técnicas") || low.includes("especificaciones:") || low.includes("¿qué incluye") || low.includes("contenido del paquete") || low.includes("paquete incluye")) return true;
  if (/^(¡?olvídate|¡?dile adiós|¡?despídete|bienvenido|disfruta de|excelente para|este paquete especial)/i.test(low)) return true;
  if (/manual de usuario|manual de fábrica|manual del usuario/i.test(low)) return true;
  return false;
}

function condenseComboBulletSentence(rawLine) {
  let clean = String(rawLine || "")
    .replace(/^[•\-\*–—●▪▫‣◦▸►]\s*(?:🚀\s*)?/g, "")
    .replace(/^\d+[\.\)]\s*/, "")
    .replace(/¡(?:[dD]ile adiós|[oO]lvídate|[dD]espídete|adiós)[^!]+!\s*/gi, "")
    .replace(/\bVelocidad de Transferencia\s+Blazing Fast\b/gi, "Alta Velocidad")
    .replace(/\bBlazing Fast\b/gi, "Alta Velocidad")
    .replace(/\bExpansión Masiva de\s*/gi, "")
    .replace(/¡([^!]+)!/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length < 5) return "";

  // Conservar oraciones completas en viñetas largas sin cortar palabras ni usar "..."
  const sentences = clean
    .replace(/([.!?])(\s+)(?=[A-ZÁÉÍÓÚÑ])/g, "$1\n")
    .split("\n")
    .map(s => s.trim())
    .filter(Boolean);
  if (sentences.length > 1) {
    clean = (sentences[0].length < 40 && (sentences[0].length + 1 + sentences[1].length) <= 115)
      ? `${sentences[0]} ${sentences[1]}`
      : sentences[0];
  }

  if (clean.length > 120) {
    clean = clean.replace(/,?\s+(?:ideal|perfecto|diseñado|pensado)\s+para\s+(?:que\s+)?(?:disfrutes|eleves|lleves|aproveches|obtener)\b[^.]*(\.?)$/i, "$1").trim();
  }
  return clean;
}

function stripLeadingEmojis(str = "") {
  return String(str || "")
    .replace(/^(?:\p{Extended_Pictographic}|\uFE0F|\u200D|\u20E3|\s)+/u, "")
    .trim();
}

function cleanBulletLinesFromText(rawText = "", maxBullets = 4) {
  let lines = String(rawText || "")
    .split("\n")
    .map(l => l.trim())
    .filter(l => l && !isComboNoiseLine(l));

  if (lines.length === 1) {
    const splitParagraph = lines[0]
      .replace(/\s+(?=[•▸►]\s*\S)/g, "\n")
      .replace(/\.(\s+)(?=[A-ZÁÉÍÓÚÑ0-9•])/g, ".\n")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean);
    if (splitParagraph.length > 1) lines = splitParagraph;
  }

  const EMOJI_START_RE = /^(\u00a9|\u00ae|[\u2100-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/;
  const isFeatureLine = (l) => /^[•\-\*–—●▪▫‣◦▸►]/.test(l) || EMOJI_START_RE.test(l) || /^[^:]{3,45}:\s+\S/.test(l);
  if (lines.length > 2 && lines.filter(isFeatureLine).length >= 2 && !isFeatureLine(lines[0])) {
    lines = lines.slice(1);
  }

  const cleaned = [];
  const seen = new Set();
  for (const line of lines) {
    const clean = condenseComboBulletSentence(line);
    if (clean.length < 5 || /\.{3}\s*$|…\s*$/.test(clean)) continue;
    const key = clean.replace(EMOJI_START_RE, "").toLowerCase().trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    cleaned.push(clean);
    if (cleaned.length >= maxBullets) break;
  }

  if (cleaned.length === 0) {
    return [
      "✅ Producto original verificado y probado físicamente en tienda",
      "⚡ Alto rendimiento y compatibilidad garantizada"
    ];
  }

  return cleaned.map(line => {
    if (EMOJI_START_RE.test(line)) return line;
    return `${getContextualEmojiForFeature(line)} ${line}`;
  });
}

function isValidComboMarketplaceDescription(text, comboItems = []) {
  if (!text || typeof text !== "string") return false;
  const low = text.toLowerCase();
  const hasComparison = low.includes("comparativa") || (low.includes("separado") && low.includes("combo"));
  const hasIndividualPrices = (text.match(/(?:C\$|\$)\s*\d+/g) || []).length >= (comboItems.length + 1);
  const lines = text.split("\n");
  const hasTruncatedBullets = lines.some(l => /(?:\.{3}|…)\s*$/.test(l.trim()));
  const hasDoubleBulletEmoji = lines.some(l => /^\s*•\s*(?:\p{Extended_Pictographic})/u.test(l));
  return hasComparison && hasIndividualPrices && !hasTruncatedBullets && !hasDoubleBulletEmoji;
}

/**
 * Formatea la ficha comercial exclusiva para COMBOS en Facebook Marketplace:
 * - Desglosa por separado cada artículo con sus puntos positivos y precio individual
 * - Cierra con la comparativa entre el precio individual acumulado y el precio del combo
 */
function formatComboMarketplaceCopy(product) {
  const comboItems = getComboItemsList(product);
  if (comboItems.length < 2) {
    return formatAiMarketplaceCopy(product);
  }

  const NUMBER_EMOJIS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣"];
  const maxBulletsPerItem = comboItems.length >= 3 ? 3 : 4;

  let sumUsd = 0;
  let sumNio = 0;

  const itemSections = comboItems.map((it, idx) => {
    const numEmoji = NUMBER_EMOJIS[idx] || `${idx + 1}.`;
    const rawItemTitle = String(it.title || it.name || `Artículo ${idx + 1}`).trim();
    const itemTitle = stripLeadingEmojis(rawItemTitle) || rawItemTitle;
    const rawUsd = Number(
      it.residualPriceUsd !== undefined && it.residualPriceUsd !== null && it.residualPriceUsd !== "" && Number(it.residualPriceUsd) > 0
        ? it.residualPriceUsd
        : (it.priceUsd || 0)
    );
    const itemUsd = Number.isFinite(rawUsd) ? Number(rawUsd.toFixed(2)) : 0;
    const itemNio = (it.residualPriceNio != null && Number(it.residualPriceNio) > 0)
      ? Math.round(Number(it.residualPriceNio))
      : Math.round(itemUsd * 37.0);

    sumUsd += itemUsd;
    sumNio += itemNio;

    const bullets = cleanBulletLinesFromText(it.description || "", maxBulletsPerItem).join("\n");
    const priceLine = itemUsd > 0
      ? `💵 Precio individual por separado: C$ ${itemNio.toLocaleString("en-US")} ($${itemUsd.toFixed(2)} USD)`
      : `💵 Producto incluido en el paquete`;

    return `${numEmoji} ${itemTitle}\n\n${bullets}\n\n${priceLine}`;
  });

  sumUsd = Number(sumUsd.toFixed(2));
  const rawComboNio = Number(product.priceNio || Math.round((Number(product.priceUsd) || 0) * 37.0));
  const comboNio = rawComboNio > 0 ? Math.round(rawComboNio) : 0;
  const rawComboUsd = Number(product.priceUsd || (comboNio > 0 ? comboNio / 37.0 : 0));
  const comboUsd = Number(rawComboUsd.toFixed(2));

  const savingsNio = Math.max(0, sumNio - comboNio);
  const savingsUsd = Math.max(0, Number((sumUsd - comboUsd).toFixed(2)));
  const savingsPct = sumNio > 0 ? Math.round((savingsNio / sumNio) * 100) : 0;

  const comparisonLines = [
    `• Precio individual acumulado: C$ ${sumNio.toLocaleString("en-US")} ($${sumUsd.toFixed(2)} USD)`,
    `• Precio especial en COMBO: C$ ${comboNio.toLocaleString("en-US")} ($${comboUsd.toFixed(2)} USD)`
  ];
  if (savingsNio > 0) {
    comparisonLines.push("", `🔥 ¡Ahorras C$ ${savingsNio.toLocaleString("en-US")} ($${savingsUsd.toFixed(2)} USD · ${savingsPct}% OFF) llevando el combo completo!`);
  }

  return `📦 PACK COMBO ${comboItems.length} EN 1 — ${comboItems.length} ARTÍCULOS INCLUIDOS:

${itemSections.join("\n\n")}

💰 COMPARATIVA DE PRECIO:
${comparisonLines.join("\n")}

🛡️ GARANTÍA & RESPALDO:
• Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
• Visita https://meltydeays-wired-club.vercel.app · Bono de Bienvenida: $5 USD en puntos (250 WP) al registrarte desde tu celular.
• Escanea el código QR en la última fotografía de esta publicación para ingresar directo a la tienda web.

📲 PEDIDOS Y ATENCIÓN DIRECTA:
• WhatsApp / Teléfono: 5843-8412
📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses`;
}

/**
 * Formatea la ficha comercial para Facebook Marketplace con iconos contextuales, link web, garantía y WhatsApp
 */
function formatAiMarketplaceCopy(product) {
  if (isComboProduct(product)) {
    return formatComboMarketplaceCopy(product);
  }
  const raw = product.description || product.rawDescription || "";
  const lines = raw
    .split("\n")
    .map(l => l.trim())
    .filter(l => {
      if (!l) return false;
      const low = l.toLowerCase();
      // Filtrar precios
      if (low.includes("precio") || low.includes("$") || low.includes("c$") || /\bnio\b/i.test(low)) return false;
      // Filtrar WhatsApp / Contacto (se añade en la sección dedicada al final)
      if (low.includes("whatsapp") || low.includes("contacto:") || low.includes("5843") || low.includes("teléfono") || low.includes("pedidos")) return false;
      // Filtrar Envíos / Entregas (se añade en la sección dedicada al final)
      if (low.includes("entrega gratis") || low.includes("cargotrans") || low.includes("envíos a todo") || low.includes("entregas personales") || low.includes("puntos céntricos") || low.includes("entregas y envíos")) return false;
      // Filtrar Garantía duplicada (se añade en la sección dedicada al final)
      if (low.includes("30 días de garantía") || low.includes("garantía:") || low.includes("garantía directa") || low.includes("garantía & respaldo") || low.includes("cobertura oficial")) return false;
      // Filtrar títulos/subencabezados redundantes
      if (low.includes("características principales") || low.includes("lo que incluye y") || low.includes("the wired club")) return false;
      if (low.includes("especificaciones técnicas") || low.includes("especificaciones:") || low.includes("¿qué incluye") || low.includes("contenido del paquete") || low.includes("paquete incluye")) return false;
      if (/^(¡?olvídate|¡?dile adiós|¡?despídete|bienvenido|disfruta de|excelente para)/i.test(low)) return false;
      if (/manual de usuario|manual de fábrica|manual del usuario/i.test(low)) return false;
      return true;
    });

  // Limpiar frases de relleno publicitario dentro de cada línea
  const cleaned = [];
  for (const line of lines) {
    let clean = line
      .replace(/^[•\-\*]\s*(?:🚀\s*)?/g, "")
      .replace(/¡(?:[dD]ile adiós|[oO]lvídate|[dD]espídete|adiós)[^!]+!\s*/gi, "")
      .replace(/\bVelocidad de Transferencia\s+Blazing Fast\b/gi, "Alta Velocidad")
      .replace(/\bBlazing Fast\b/gi, "Alta Velocidad")
      .replace(/\bExpansión Masiva de\s*/gi, "")
      .trim();
    if (clean.length < 5) continue;
    clean = clean.replace(/¡([^!]+)!/g, "$1");
    if (clean.length > 95) {
      clean = clean.slice(0, 92).replace(/[,;.\s]+$/, "") + "...";
    }
    cleaned.push(clean);
  }

  // Limitar estrictamente a 4-5 viñetas esenciales
  const topLines = cleaned.slice(0, 5);
  const featureBullets = topLines.length > 0
    ? topLines.map(line => {
        const hasInitialEmoji = /^(\u00a9|\u00ae|[\u2000-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/.test(line);
        if (hasInitialEmoji) {
          return `• ${line}`;
        }
        const emoji = getContextualEmojiForFeature(line);
        return `• ${emoji} ${line}`;
      }).join("\n")
    : `• 🕹️ Condición: Artículo original verificado y garantizado físicamente\n• ⚡ Rendimiento: Alto desempeño y compatibilidad garantizada\n• 📦 Entrega: Disponible para retiro o entrega inmediata`;

  const cleanHeaderTitle = formatCatchyMarketplaceTitle(product.title || "", product.category, product.description);

  return `${cleanHeaderTitle}

⚡ CARACTERÍSTICAS PRINCIPALES:
${featureBullets}

🛡️ GARANTÍA & RESPALDO:
• Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
• Visita https://meltydeays-wired-club.vercel.app · Bono de Bienvenida: $5 USD en puntos (250 WP) al registrarte desde tu celular.
• Escanea el código QR en la última fotografía de esta publicación para ingresar directo a la tienda web.

📲 PEDIDOS Y ATENCIÓN DIRECTA:
• WhatsApp / Teléfono: 5843-8412
• 📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses`;
}

function injectPublishAssistantBanner(product) {
  injectPublishAssistantHud(product, null);
}

let lastPublishClickedAt = 0;
let activePublishWatcherInterval = null;

function watchForPublishCompletion(productId, collection, oldListingId = "", productTitle = "") {
  if (activePublishWatcherInterval) {
    clearInterval(activePublishWatcherInterval);
    activePublishWatcherInterval = null;
  }
  let attempts = 0;
  const createParams = getHaibaneCreateParams();
  const resolvedOldId = oldListingId || createParams.get("old_listing_id") || cachedCreateContext?.oldListingId || "";
  const isBatch = createParams.get("batch_active") === "true" || Boolean(cachedCreateContext?.isBatch);
  const interval = setInterval(async () => {
    if (!isExtensionValid()) {
      clearInterval(interval);
      if (activePublishWatcherInterval === interval) activePublishWatcherInterval = null;
      return;
    }
    attempts++;
    const href = window.location.href;
    const match = href.match(/\/marketplace\/item\/(\d+)/);
    if (match && match[1]) {
      clearInterval(interval);
      if (activePublishWatcherInterval === interval) activePublishWatcherInterval = null;
      if (!isBatch) {
        cachedCreateContext = null;
        chrome.storage?.local?.set?.({ activeCreateContext: null });
      }
      const newListingId = match[1];
      console.log(`✓ Detectada publicación creada: ID #${newListingId}. Confirmando Gemelo...`);
      await safeSendMessageWithTimeout({
        action: "UPDATE_BATCH_STEP",
        step: "CONFIRMING_TWIN",
        newListingId
      }, 4000);

      const requiresFirestoreUpdate = !String(productId).startsWith("fb_");
      let firestoreUpdated = false;
      if (requiresFirestoreUpdate) {
        const linkRes = await safeSendMessageWithTimeout({
          action: "LINK_PRODUCT_TO_FB",
          productId: productId,
          fbListingId: newListingId,
          fbUrl: href,
          updateRelistDate: true,
          collection: collection || activeSyncCollection || "rewards_catalog"
        }, 8000);
        firestoreUpdated = Boolean(linkRes && linkRes.success);
      }

      if (!requiresFirestoreUpdate || firestoreUpdated) {
        const storedLinks = await chrome.storage?.local?.get(["pendingTwinLinks"]);
        if (Array.isArray(storedLinks?.pendingTwinLinks) && storedLinks.pendingTwinLinks.length > 0) {
          const filteredLinks = storedLinks.pendingTwinLinks.filter(item => {
            if (!item) return false;
            if (productId && String(item.productId) === String(productId)) return false;
            if (resolvedOldId && item.oldListingId && String(item.oldListingId) === String(resolvedOldId)) return false;
            return true;
          });
          await chrome.storage?.local?.set({ pendingTwinLinks: filteredLinks });
        }
      }

      let isAlreadyPreDeleted = false;
      if (isBatch) {
        try {
          const bData = await chrome.storage?.local?.get(["activeRelistBatch"]);
          const curItem = bData?.activeRelistBatch?.queue?.[bData?.activeRelistBatch?.currentIndex];
          isAlreadyPreDeleted = Boolean(curItem?.preDeleted);
        } catch (_) {}
      }

      if (resolvedOldId && !isAlreadyPreDeleted) {
        if (canDeleteOldListing({ oldListingId: resolvedOldId, newListingId, requiresFirestoreUpdate, firestoreUpdated })) {
          await safeSendMessageWithTimeout({
            action: "UPDATE_BATCH_STEP",
            step: "DELETING_OLD",
            newListingId,
            firestoreUpdated
          }, 4000);
          await chrome.storage?.local?.set({
            pendingSafeDeletion: {
              oldListingId: resolvedOldId,
              newListingId,
              title: productTitle,
              requiresFirestoreUpdate,
              firestoreUpdated
            }
          });
          showHaibaneToast(`✓ Nuevo ID #${newListingId} confirmado. Yendo a borrar anterior #${resolvedOldId}...`);
          window.location.href = "https://www.facebook.com/marketplace/you/selling";
        } else {
          showHaibaneToast(`⚠️ Publicado #${newListingId}, pero NO se borró #${resolvedOldId} por fallo al confirmar gemelo en Firestore.`);
          if (isBatch) {
            window.location.href = "https://www.facebook.com/marketplace/you/selling";
          }
        }
      } else {
        showHaibaneToast(`✓ Publicación gemela sellada (#${newListingId}). Sincronizado con la web.`);
        if (isBatch) {
          window.location.href = "https://www.facebook.com/marketplace/you/selling";
        }
      }
    } else if (href.includes("/marketplace/you/selling")) {
      clearInterval(interval);
      if (activePublishWatcherInterval === interval) activePublishWatcherInterval = null;
      lastKnownUrl = href;
      console.log(`✓ Detectado retorno a Tus Publicaciones tras creación. Auto-enlazando gemelo en pantalla...`);
      checkActiveBatchOnSellingPage();
    } else if (isBatch && lastPublishClickedAt > 0 && (Date.now() - lastPublishClickedAt > 25000)) {
      clearInterval(interval);
      if (activePublishWatcherInterval === interval) activePublishWatcherInterval = null;
      showHaibaneToast("⏳ Verificando publicación en Tus Publicaciones...");
      window.location.href = "https://www.facebook.com/marketplace/you/selling";
    } else if (attempts > 80) {
      clearInterval(interval); // Dejar de buscar a los 2 minutos
      if (activePublishWatcherInterval === interval) activePublishWatcherInterval = null;
    }
  }, 1500);
  activePublishWatcherInterval = interval;
}

/**
 * =======================================================================
 * MOTOR DE AUTO-COMPARTIR EN GRUPOS DE FACEBOOK MARKETPLACE (12 GRUPOS)
 * =======================================================================
 */

/**
 * Puntuación de afinidad IA para grupos de Facebook con priorización territorial
 * 1. Juigalpa y Chontales ventas/tech/negocios (96-99 pts)
 * 2. Juigalpa local (90 pts)
 * 3. Lugares cercanos a Juigalpa (Acoyapa, Santo Tomás, Villa Sandino, Lovago, La Libertad, etc.) (78-88 pts)
 * 4. Tech / Gaming nacional (62-68 pts)
 * 5. Ventas nacional / Managua (52 pts)
 * 6. Baja afinidad / descarte (10 pts)
 */
function scoreGroupRelevance(groupName) {
  const norm = (groupName || "").toLowerCase().trim();

  // 1. Detección de grupos opuestos / baja afinidad
  const isOpposite = /ropa|calzado|zapatos|vestidos|moda|belleza|cosm[eé]ticos|bienes ra[ií]ces|casas|terrenos|alquiler|autos|carros|motos|veh[ií]culos|animales|mascotas/.test(norm);
  if (isOpposite) {
    return { score: 10, badge: "⚪ Baja Afinidad" };
  }

  // 2. Detección geográfica: Juigalpa y Chontales
  const isJuigalpa = /juigalpa|chontales/.test(norm);

  // 3. Detección geográfica: Lugares cercanos a la ciudad de Juigalpa
  const isNearby = /acoyapa|santo tom[aá]s|villa sandino|san pedro de l[oó]vago|la libertad|comalapa|cuapa|el coral|boaco|camoapa|teustepe|san lorenzo|el rama|nueva guinea|r[ií]o san juan|san carlos/.test(norm);

  // 4. Detección comercial (vender / compras / negocios / clasificados)
  const isCommerce = /ventas?|compras?|negocios?|comercio|bazar|gangas?|clasificados?|tienda|mercado|feria|cambalache|baratillo/.test(norm);

  // 5. Detección tecnológica / gaming
  const isTechGaming = /gamer|gaming|videojuegos?|consolas?|playstation|xbox|nintendo|pc gamer|setup|geek|computador|laptop|pc|hardware|inform[aá]tica|tecnolog[ií]a|electr[oó]nica|celular|smartphone|gadgets?/.test(norm);

  // CATEGORÍA 1: JUIGALPA (Máxima Prioridad)
  if (isJuigalpa) {
    if (isCommerce && isTechGaming) return { score: 99, badge: "🔥 Juigalpa Tech" };
    if (isCommerce) return { score: 96, badge: "📍 Juigalpa Ventas" };
    if (isTechGaming) return { score: 94, badge: "⚡ Juigalpa Tech" };
    return { score: 90, badge: "📍 Juigalpa Local" };
  }

  // CATEGORÍA 2: LUGARES CERCANOS A JUIGALPA (Segunda Prioridad)
  if (isNearby) {
    if (isCommerce && isTechGaming) return { score: 88, badge: "🏘️ Cercano Tech" };
    if (isCommerce) return { score: 85, badge: "🏘️ Cercano Ventas" };
    if (isTechGaming) return { score: 82, badge: "🏘️ Cercano Tech" };
    return { score: 78, badge: "🏘️ Zona Cercana" };
  }

  // CATEGORÍA 3: GAMING Y TECH GENERAL (Nacional)
  if (isTechGaming) {
    if (isCommerce) return { score: 68, badge: "⚡ Tech Ventas Nal" };
    return { score: 62, badge: "⚡ Gaming/PC Nal" };
  }

  // CATEGORÍA 4: VENTAS GENERALES (Nacional / Managua)
  if (isCommerce) {
    return { score: 52, badge: "🏷️ Ventas Nal" };
  }

  return { score: 40, badge: "🏷️ General" };
}

/**
 * Localiza el contenedor de grupos en Facebook Marketplace:
 * - Soporta tanto diálogos modales (role="dialog")
 * - Como la pantalla de Paso 2 de publicación (/marketplace/create/item?step=audience)
 * - Garantiza CERO efectos secundarios sobre el visor nativo de publicaciones.
 */
function findGroupSharingContainer() {
  // 1. Modales abiertos con opciones de grupos específicas
  const dialogs = Array.from(document.querySelectorAll('div[role="dialog"]'));
  for (const d of dialogs) {
    const txt = (d.innerText || "").toLowerCase();
    // Omitir si es visor de detalles de la publicación ("Tu publicación" o "Esta publicación está en revisión")
    if (txt.includes("esta publicación está en revisión") || (txt.includes("tu publicación") && !txt.includes("en tus grupos"))) {
      continue;
    }
    // Verificar que sea un diálogo con casillas de grupos reales
    const hasBoxes = d.querySelectorAll('div[role="checkbox"], input[type="checkbox"]').length > 0;
    if (
      hasBoxes &&
      (txt.includes("en tus grupos") || txt.includes("tus grupos de compra") || txt.includes("publicar en hasta 20 grupos") || txt.includes("share to groups"))
    ) {
      return { container: d, type: "dialog" };
    }
  }

  // 2. Pantalla de Creación de Publicación Paso 2 (ÚNICAMENTE si la URL es de creación de item)
  const isCreateUrl = window.location.href.includes("/marketplace/create");
  const isAudienceUrl = window.location.href.includes("step=audience");

  if (isCreateUrl || isAudienceUrl) {
    const audienceHeadings = Array.from(document.querySelectorAll('h1, h2, h3, span, div')).filter(el => {
      const txt = (el.innerText || "").trim().toLowerCase();
      return (txt === "publicar en más lugares" || txt === "en tus grupos" || txt === "list in more places") && el.children.length === 0;
    });

    if (isAudienceUrl || audienceHeadings.length > 0) {
      let root = null;
      if (audienceHeadings.length > 0) {
        root = audienceHeadings[0].closest('div[role="main"]') ||
               audienceHeadings[0].closest('form') ||
               audienceHeadings[0].closest('div[style*="max-width"]') ||
               audienceHeadings[0].parentElement?.parentElement?.parentElement;
      }
      if (!root) {
        root = document.querySelector('div[role="main"]') || document.querySelector('form');
      }
      if (root) {
        return { container: root, type: "audience_page" };
      }
    }
  }

  return null;
}

/**
 * Extrae casillas de grupos descartando la opción de Marketplace público
 */
function getValidGroupItems(rootContainer) {
  if (!rootContainer) return [];

  const allBoxes = Array.from(
    rootContainer.querySelectorAll('div[role="checkbox"], div[aria-checked], input[type="checkbox"]')
  );

  const groupItems = [];

  for (const box of allBoxes) {
    const row = box.closest('div[role="listitem"]') || 
                box.closest('div[role="button"]') || 
                box.closest('label') ||
                box.parentElement?.parentElement || 
                box.parentElement;
    const rowText = (row?.innerText || "").trim();
    const rowTextLower = rowText.toLowerCase();

    // Descartar si es la opción de Marketplace público
    if (
      rowTextLower.includes("los artículos de marketplace son públicos") ||
      rowTextLower.includes("marketplace son públicos") ||
      rowTextLower.includes("públicamente\nmarketplace") ||
      (rowTextLower.includes("marketplace") && !rowTextLower.includes("miembros") && !rowTextLower.includes("members"))
    ) {
      continue;
    }

    const lines = rowText.split("\n").map(l => l.trim()).filter(Boolean);
    let groupName = lines[0] || "";
    if (groupName.length <= 2 && lines.length > 1) {
      groupName = lines[1];
    }

    groupItems.push({
      box,
      row,
      name: groupName,
      fullText: rowText,
      isChecked: box.getAttribute("aria-checked") === "true" || box.checked === true
    });
  }

  return groupItems;
}

/**
 * Simula clic robusto en una casilla de grupo compatible con React de Facebook
 */
async function toggleGroupCheckbox(groupItem) {
  if (groupItem.isChecked) return true;

  const { box, row } = groupItem;
  box.scrollIntoView({ block: "nearest", behavior: "instant" });
  await new Promise(r => setTimeout(r, 40));

  const evtDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window });
  const evtUp = new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window });

  box.dispatchEvent(evtDown);
  box.dispatchEvent(evtUp);
  box.click();
  box.dispatchEvent(new Event("change", { bubbles: true }));

  await new Promise(r => setTimeout(r, 60));

  const stillUnchecked = box.getAttribute("aria-checked") === "false" || box.checked === false;
  if (stillUnchecked && row && row !== box) {
    row.dispatchEvent(evtDown);
    row.dispatchEvent(evtUp);
    row.click();
    await new Promise(r => setTimeout(r, 60));
  }

  groupItem.isChecked = box.getAttribute("aria-checked") === "true" || box.checked === true;
  return groupItem.isChecked;
}

/**
 * Localiza el botón de publicar / compartir ÚNICAMENTE dentro del contenedor de grupos
 */
function findPublishButton(rootContainer) {
  if (!rootContainer) return null;
  const candidates = Array.from(
    rootContainer.querySelectorAll('div[role="button"], button')
  );
  return candidates.find(b => {
    const txt = (b.innerText || b.getAttribute("aria-label") || "").trim().toLowerCase();
    return (
      (txt === "publicar" || txt === "publish" || txt === "listo" || txt === "done") &&
      !b.disabled &&
      b.getAttribute("aria-disabled") !== "true" &&
      b.offsetParent !== null
    );
  });
}

/**
 * Selecciona automáticamente N grupos en Facebook (Paso 2 o Diálogo modal) y publica.
 * Prioriza Juigalpa y zonas cercanas con IA o la lista de grupos fijos guardados.
 * @param {number} targetCount Cantidad de grupos a marcar (default: 12)
 * @param {string[]} keywords Filtro opcional de palabras clave
 * @param {string[]} selectedNames Lista de nombres exactos de grupos favoritos guardados
 * @param {string} mode Modo de selección ('ai' | 'custom')
 * @returns {Promise<{success: boolean, count: number, error?: string}>}
 */
async function autoSelectAndShareGroups(targetCount = 12, keywords = [], selectedNames = [], mode = "ai") {
  let containerInfo = findGroupSharingContainer();

  // Si no se detecta de inmediato, reintentar durante hasta 2 segundos
  if (!containerInfo) {
    for (let i = 0; i < 5; i++) {
      await new Promise(r => setTimeout(r, 400));
      containerInfo = findGroupSharingContainer();
      if (containerInfo) break;
    }
  }

  if (!containerInfo || !containerInfo.container) {
    console.warn("Haibane: No se detectó ningún contenedor de grupos ni paso de audiencia en pantalla.");
    return { success: false, error: "Contenedor de grupos no detectado en el DOM" };
  }

  // Si no se pasaron grupos explícitamente, intentar leer del storage local
  if ((!selectedNames || selectedNames.length === 0 || !mode) && chrome.storage?.local) {
    try {
      const stored = await new Promise(r => chrome.storage.local.get(["selectedGroupNames", "groupSelectionMode"], r));
      if (Array.isArray(stored?.selectedGroupNames) && stored.selectedGroupNames.length > 0) {
        selectedNames = stored.selectedGroupNames;
      }
      if (stored?.groupSelectionMode) {
        mode = stored.groupSelectionMode;
      }
    } catch (e) {}
  }

  let groupItems = getValidGroupItems(containerInfo.container);

  if (groupItems.length === 0) {
    console.warn("Haibane: No se detectaron casillas de grupos en el contenedor.");
    return { success: false, error: "No se encontraron casillas de grupos" };
  }

  let groupsToSelect = [];

  if (mode === "custom" && selectedNames && selectedNames.length > 0) {
    // Modo Mis Fijos: Prioridad a favoritos exactos del usuario
    for (const item of groupItems) {
      const matches = selectedNames.some(name => item.fullText.toLowerCase().includes(name.trim().toLowerCase()));
      if (matches) {
        groupsToSelect.push(item);
        if (groupsToSelect.length >= targetCount) break;
      }
    }
    // Si faltan grupos para completar targetCount, rellenar con los mejor puntuados por IA
    if (groupsToSelect.length < targetCount) {
      const remaining = groupItems.filter(item => !groupsToSelect.includes(item));
      const scored = remaining.map(item => ({ item, ai: scoreGroupRelevance(item.name) }))
                              .sort((a, b) => b.ai.score - a.ai.score);
      for (const { item } of scored) {
        groupsToSelect.push(item);
        if (groupsToSelect.length >= targetCount) break;
      }
    }
  } else {
    // Modo IA: Clasificación estricta (1. Juigalpa Ventas -> 2. Zonas cercanas -> 3. General)
    const scored = groupItems.map(item => ({
      item,
      ai: scoreGroupRelevance(item.name)
    })).sort((a, b) => b.ai.score - a.ai.score);

    groupsToSelect = scored.slice(0, targetCount).map(s => s.item);
  }

  let selectedCount = 0;
  for (const item of groupsToSelect) {
    const ok = await toggleGroupCheckbox(item);
    if (ok) selectedCount++;
    await new Promise(r => setTimeout(r, 100)); // Delay escalonado compatible con React
  }

  // 2. Localizar y presionar el botón de publicar ÚNICAMENTE dentro del contenedor
  const submitBtn = findPublishButton(containerInfo.container);
  if (submitBtn) {
    const urlParams = getHaibaneCreateParams();
    let activeCtx = (cachedCreateContext && (Date.now() - (cachedCreateContext.createdAt || 0)) < 20 * 60 * 1000) ? cachedCreateContext : null;
    if (!activeCtx && chrome?.storage?.local?.get) {
      const storedCtx = await new Promise((resolve) => {
        let done = false;
        const finish = (v) => { if (!done) { done = true; resolve(v); } };
        try {
          const maybePromise = chrome.storage.local.get(["activeCreateContext"], (d) => finish(d?.activeCreateContext || null));
          if (maybePromise && typeof maybePromise.then === "function") {
            maybePromise.then((d) => finish(d?.activeCreateContext || null)).catch(() => finish(null));
          }
        } catch (_) { finish(null); }
      });
      if (storedCtx && (Date.now() - (storedCtx.createdAt || 0)) < 20 * 60 * 1000) {
        cachedCreateContext = storedCtx;
        activeCtx = storedCtx;
      }
    }
    const pubId = urlParams.get("haibane_id") || activeCtx?.productId || "";
    const oldListingId = urlParams.get("old_listing_id") || activeCtx?.oldListingId || "";
    const urlTitle = urlParams.get("title") || activeCtx?.title || "";
    if (pubId) {
      chrome.storage?.local?.get(["pendingTwinLinks"], (stored) => {
        const nextQueue = enqueuePendingTwinLink(stored?.pendingTwinLinks, {
          productId: pubId,
          title: urlTitle,
          collection: activeSyncCollection || "rewards_catalog",
          oldListingId,
          priceNio: Number(urlParams.get("override_price") || activeCtx?.overridePrice || 0) || 0,
          publishedAt: Date.now()
        });
        chrome.storage?.local?.set({ pendingTwinLinks: nextQueue });
      });
    }
    await new Promise(r => setTimeout(r, 350));
    lastPublishClickedAt = Date.now();
    submitBtn.click();
    console.log(`✓ Publicación enviada con éxito a ${selectedCount} grupos de Facebook.`);

    const isBatch = urlParams.get("batch_active") === "true" || Boolean(activeCtx?.isBatch);
    if (isBatch) {
      safeSendMessage({ action: "UPDATE_BATCH_STEP", step: "PUBLISHING" });
      const hudStatus = document.getElementById("haibane-batch-hud-status");
      if (hudStatus) hudStatus.innerHTML = `<span style="color:#10b981; font-weight:700;">⏳ Publicación enviada. Esperando confirmación de Facebook...</span>`;
    }

    return { success: true, count: selectedCount };
  }

  return { success: true, count: selectedCount, note: "Grupos marcados. Esperando confirmación manual." };
}

/**
 * Inyecta un banner de control visual dentro del diálogo o pantalla de audiencia de Facebook
 */
function attachGroupSharerToDialog(dialogOrContainer) {
  if (document.getElementById("haibane-group-auto-banner")) return;
  const target = dialogOrContainer || document.body;

  // Extraer grupos visibles y sincronizarlos con storage
  const groupItems = getValidGroupItems(target);
  const foundGroups = groupItems.map(g => g.name).filter(n => n && n.length > 2);

  if (foundGroups.length > 0) {
    chrome.storage?.local?.get(["scannedFacebookGroups"], (d) => {
      const existing = Array.isArray(d?.scannedFacebookGroups) ? d.scannedFacebookGroups : [];
      const merged = Array.from(new Set([...existing, ...foundGroups]));
      chrome.storage?.local?.set({ scannedFacebookGroups: merged });
    });
  }

  const banner = document.createElement("div");
  banner.id = "haibane-group-auto-banner";
  banner.style.cssText = `
    background: #0f172a;
    border: 1.5px solid #a855f7;
    border-radius: 8px;
    padding: 10px 14px;
    margin: 8px 12px;
    color: #f8fafc;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 11.5px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-shadow: 0 4px 15px rgba(0, 0, 0, 0.4);
    z-index: 999999;
  `;

  banner.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center;">
      <strong style="color: #c084fc; font-size: 12px;">⚡ Haibane Group Auto-Sharer</strong>
      <span style="font-size: 10px; background: #581c87; color: #f3e8ff; padding: 1px 6px; border-radius: 4px;">AUTOMÁTICO</span>
    </div>
    <div id="haibane-group-banner-desc" style="color: #94a3b8; font-size: 11px; line-height: 1.35;">
      Cargando configuración de grupos de Facebook...
    </div>
    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
      <button id="haibane-btn-share-12-groups" style="flex: 2; background: #7e22ce; color: #ffffff; border: none; border-radius: 4px; padding: 6px 10px; font-weight: 800; cursor: pointer; font-size: 11px;">
        🚀 Enviar a Mis 12 Grupos Fijos
      </button>
      <button id="haibane-btn-share-ai-groups" style="flex: 2; background: #2563eb; color: #ffffff; border: none; border-radius: 4px; padding: 6px 10px; font-weight: 800; cursor: pointer; font-size: 11px;" title="Prioriza grupos de venta y negocios en Juigalpa y zonas cercanas">
        🎯 12 Grupos IA (Juigalpa)
      </button>
      <button id="haibane-btn-save-as-fixed" style="flex: 1; background: #059669; color: #ffffff; border: none; border-radius: 4px; padding: 6px 8px; font-weight: 700; cursor: pointer; font-size: 10.5px;" title="Memoriza los grupos marcados actualmente como tu lista fija de por vida">
        💾 Fijar
      </button>
      <button id="haibane-btn-select-all-groups" style="background: #334155; color: #f1f5f9; border: none; border-radius: 4px; padding: 6px 8px; font-weight: 700; cursor: pointer; font-size: 10.5px;">
        ✓ Todos
      </button>
    </div>
    <div id="haibane-group-share-status" style="font-size: 10.5px; color: #38bdf8;"></div>
  `;

  // Insertar estratégicamente en la cabecera del diálogo o panel lateral de audiencia
  const header = target.querySelector('h1, h2, [role="heading"]') || target.firstChild;
  if (header && header.parentElement) {
    header.parentElement.insertBefore(banner, header.nextSibling);
  } else {
    target.prepend(banner);
  }

  // Leer configuración desde almacenamiento
  chrome.storage?.local?.get(["groupShareCount", "groupShareAuto", "groupKeywords", "selectedGroupNames", "groupSelectionMode"], (config) => {
    const selectedNames = Array.isArray(config?.selectedGroupNames) ? config.selectedGroupNames : [];
    const targetCount = selectedNames.length > 0 ? selectedNames.length : (config?.groupShareCount || 12);
    const isAuto = config?.groupShareAuto !== false;
    const mode = config?.groupSelectionMode || "ai";
    const keywords = (config?.groupKeywords || "").split(",").map(k => k.trim()).filter(Boolean);

    const descEl = document.getElementById("haibane-group-banner-desc");
    if (descEl) {
      if (mode === "custom" && selectedNames.length > 0) {
        descEl.textContent = `Tienes ${selectedNames.length} grupos fijos memorizados. Se marcarán exactamente esos.`;
      } else {
        descEl.textContent = `Modo IA activo: Priorizando grupos de ventas en Juigalpa y zonas cercanas (hasta ${targetCount}).`;
      }
    }

    const btn12 = document.getElementById("haibane-btn-share-12-groups");
    if (btn12 && selectedNames.length > 0) {
      btn12.textContent = `🚀 Enviar a Mis ${selectedNames.length} Grupos Fijos`;
    }

    const statusEl = document.getElementById("haibane-group-share-status");

    // Botón para fijar la selección actual
    document.getElementById("haibane-btn-save-as-fixed")?.addEventListener("click", () => {
      const currentItems = getValidGroupItems(target);
      const userSelected = currentItems.filter(i => i.isChecked).map(i => i.name).filter(Boolean);
      if (userSelected.length > 0) {
        chrome.storage?.local?.set({ selectedGroupNames: userSelected, groupShareCount: userSelected.length, groupSelectionMode: "custom" }, () => {
          if (statusEl) statusEl.innerHTML = `<span style="color:#10b981; font-weight:700;">✓ ${userSelected.length} grupos memorizados de por vida.</span>`;
          if (descEl) descEl.textContent = `${userSelected.length} grupos guardados como tu lista fija.`;
        });
      } else {
        if (statusEl) statusEl.textContent = "Marca primero las casillas de los grupos que deseas memorizar.";
      }
    });

    btn12?.addEventListener("click", async () => {
      if (statusEl) statusEl.textContent = `⏳ Seleccionando ${targetCount} grupos favoritos...`;
      const res = await autoSelectAndShareGroups(targetCount, keywords, selectedNames, "custom");
      if (res.success && statusEl) {
        statusEl.innerHTML = `<span style="color:#10b981; font-weight:700;">✓ ${res.count} grupos seleccionados y compartidos.</span>`;
      } else if (statusEl) {
        statusEl.textContent = `Aviso: ${res.error}`;
      }
    });

    document.getElementById("haibane-btn-share-ai-groups")?.addEventListener("click", async () => {
      if (statusEl) statusEl.textContent = `🎯 Seleccionando 12 grupos con IA territorial (Juigalpa)...`;
      const res = await autoSelectAndShareGroups(12, [], [], "ai");
      if (res.success && statusEl) {
        statusEl.innerHTML = `<span style="color:#10b981; font-weight:700;">✓ ${res.count} grupos de Juigalpa y zonas cercanas seleccionados.</span>`;
      }
    });

    document.getElementById("haibane-btn-select-all-groups")?.addEventListener("click", async () => {
      if (statusEl) statusEl.textContent = "⏳ Seleccionando todos los grupos disponibles (máx 20)...";
      const res = await autoSelectAndShareGroups(20, [], [], "ai");
      if (res.success && statusEl) {
        statusEl.innerHTML = `<span style="color:#10b981; font-weight:700;">✓ ${res.count} grupos seleccionados.</span>`;
      }
    });

    // Auto-ejecución si está habilitado con countdown (solo en flujo de creación paso 2 o diálogo con casillas)
    const isCreateOrAudience = window.location.href.includes("/marketplace/create") || window.location.href.includes("step=audience");
    if (isAuto && isCreateOrAudience) {
      let countdown = 2;
      if (statusEl) statusEl.innerHTML = `⏳ Auto-compartiendo en ${targetCount} grupos en <strong>${countdown}s</strong>...`;
      const timer = setInterval(async () => {
        countdown--;
        if (countdown > 0) {
          if (statusEl) statusEl.innerHTML = `⏳ Auto-compartiendo en ${targetCount} grupos en <strong>${countdown}s</strong>...`;
        } else {
          clearInterval(timer);
          if (statusEl) statusEl.textContent = `⏳ Marcando ${targetCount} grupos y publicando...`;
          const res = await autoSelectAndShareGroups(targetCount, keywords, selectedNames, mode);
          if (res.success && statusEl) {
            statusEl.innerHTML = `<span style="color:#10b981; font-weight:700;">✓ ${res.count} grupos compartidos automáticamente.</span>`;
          }
        }
      }, 1000);
    }
  });
}


/**
 * =======================================================================
 * MOTOR DE AUTO-RELIST SEMANAL (BORRADO + RE-PUBLICACIÓN CON IA)
 * =======================================================================
 */

/**
 * Revisa el catálogo y re-publica publicaciones activas que tengan más de maxDays sin venderse
 * @param {number} maxDays Días de antigüedad para caducidad (default: 7)
 */
async function runAutoRelistCycle(maxDays = 7) {
  const info = document.getElementById("haibane-sync-info");
  if (info) info.textContent = `Comprobando publicaciones de más de ${maxDays} días para re-publicar...`;

  loadCatalogProducts(async (products) => {
    const now = Date.now();
    const thresholdMs = maxDays * 24 * 60 * 60 * 1000;

    const expiredListings = products.filter(p => {
      if (!p.facebookListingId || p.status !== "ACTIVE") return false;
      const stockNum = typeof p.stock === "object" ? Number(p.stock?.integerValue ?? 0) : Number(p.stock ?? 1);
      if (Number.isFinite(stockNum) && stockNum <= 0) return false;
      const rawDate = (p.syncSource !== "twin_matcher" && p.lastRelistedAt) ? p.lastRelistedAt : (p.createdAt || p.lastRelistedAt || 0);
      const pubDate = new Date(rawDate).getTime();
      if (!Number.isFinite(pubDate) || pubDate <= 0) return false;
      return (now - pubDate) >= thresholdMs;
    });

    if (expiredListings.length === 0) {
      if (info) info.textContent = `✓ Todas las publicaciones están al día (< ${maxDays} días).`;
      return;
    }

    if (expiredListings.length === 1) {
      const target = expiredListings[0];
      if (info) info.textContent = `🔄 Re-publicando: "${target.title}" (> ${maxDays}d sin ventas)...`;
      safeSendMessage({
        action: "RELIST_EXPIRED_PRODUCT",
        productId: target.id,
        oldListingId: target.facebookListingId,
        title: target.title || "",
        thumb: target.imageUrl || (Array.isArray(target.images) && target.images[0]) || ""
      }, () => {
        console.log(`✓ Iniciando re-publicación limpia para ${target.title}`);
      });
    } else {
      const queue = expiredListings.map(p => ({
        productId: p.id,
        oldListingId: String(p.facebookListingId),
        title: p.title || "",
        thumb: p.imageUrl || (Array.isArray(p.images) && p.images[0]) || "",
        preferRealPhotos: false,
        overridePrice: String(p.priceNio || Math.round((p.priceUsd || 0) * 37) || ""),
        deleteFirst: true
      }));
      if (info) info.textContent = `🔄 Re-publicando ${queue.length} publicaciones (> ${maxDays}d)...`;
      safeSendMessage({
        action: "START_BATCH_RELIST",
        queue
      }, () => {
        console.log(`✓ Lote de auto-relist iniciado para ${queue.length} publicaciones.`);
      });
    }
  });
}

let activeGroupSharingObserver = null;

/**
 * Observa mutaciones en el DOM para detectar el diálogo de compartir en grupos de Facebook
 * Activación EXCLUSIVA en flujos de creación (/marketplace/create o step=audience) con desconexión total en el dashboard
 */
function setupGroupSharingObserver() {
  const isCreateFlow = window.location.href.includes("/marketplace/create") || window.location.href.includes("step=audience");

  // Si no es flujo de creación, desconectar observer para no interferir con modales de visualización
  if (!isCreateFlow) {
    if (activeGroupSharingObserver) {
      activeGroupSharingObserver.disconnect();
      activeGroupSharingObserver = null;
    }
    return;
  }

  if (activeGroupSharingObserver) return; // Ya está activo

  const checkDialogs = () => {
    const containerInfo = findGroupSharingContainer();
    if (containerInfo && containerInfo.container) {
      attachGroupSharerToDialog(containerInfo.container);
      return;
    }

    const dialogs = document.querySelectorAll('div[role="dialog"]');
    dialogs.forEach(dialog => {
      const text = (dialog.innerText || "").toLowerCase();
      if (text.includes("esta publicación está en revisión") || (text.includes("tu publicación") && !text.includes("en tus grupos"))) {
        return;
      }
      if (
        (text.includes("publicar en más lugares") ||
        text.includes("compartir en grupos") ||
        text.includes("publicar en grupos") ||
        text.includes("tus grupos de compra") ||
        text.includes("list in more places") ||
        text.includes("share to groups")) &&
        dialog.querySelectorAll('div[role="checkbox"], input[type="checkbox"]').length > 0
      ) {
        attachGroupSharerToDialog(dialog);
      }
    });
  };

  let debounceTimer = null;
  activeGroupSharingObserver = new MutationObserver(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      checkDialogs();
    }, 350);
  });

  activeGroupSharingObserver.observe(document.body, { childList: true, subtree: true });
  checkDialogs();
}

function updateShareGroupsWidgetButtonVisibility() {
  const btn = document.getElementById("haibane-btn-share-groups-wgt");
  if (!btn) return;
  const href = window.location.href || "";
  const inCreateOrAudience = href.includes("/marketplace/create") || href.includes("step=audience") || findGroupSharingContainer() !== null;
  btn.style.display = inCreateOrAudience ? "flex" : "none";
  btn.disabled = !inCreateOrAudience;
}

// Crear widget flotante de control Haibane (inicia minimizado en píldora y es movible por drag & drop)
function injectHaibaneFloatingWidget() {
  if (document.getElementById("haibane-sync-widget")) {
    updateShareGroupsWidgetButtonVisibility();
    return;
  }

  let hasCustomPos = false;
  let suppressNextPillClick = false;

  const applyElementPosition = (el, x, y) => {
    if (!el) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const w = el.offsetWidth || (el.id === "haibane-sync-pill" ? 130 : 280);
    const h = el.offsetHeight || (el.id === "haibane-sync-pill" ? 32 : 210);
    const clamped = clampWidgetPosition(x, y, w, h, vw, vh);
    el.style.left = `${clamped.x}px`;
    el.style.top = `${clamped.y}px`;
    el.style.right = "auto";
    el.style.bottom = "auto";
    return clamped;
  };

  // 1. Píldora de reapertura minimizada (estado inicial por defecto)
  let pill = document.getElementById("haibane-sync-pill");
  if (!pill) {
    pill = document.createElement("button");
    pill.id = "haibane-sync-pill";
    pill.title = "Clic para abrir Haibane Sync · Arrastra para mover";
    pill.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 999999;
      background: rgba(8, 12, 22, 0.92);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid rgba(168, 85, 247, 0.5);
      border-radius: 9999px;
      padding: 6px 14px;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 11px;
      font-weight: 800;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6), 0 0 16px rgba(168, 85, 247, 0.25);
      cursor: grab;
      display: flex;
      align-items: center;
      gap: 7px;
      user-select: none;
      touch-action: none;
    `;
    pill.innerHTML = `
      <span style="width: 7px; height: 7px; border-radius: 50%; background: #10b981; box-shadow: 0 0 8px #10b981; display: inline-block;"></span>
      <span style="color: #c084fc; letter-spacing: 0.3px;">✦ Haibane Sync</span>
    `;
    document.body.appendChild(pill);
  }

  // 2. Widget desplegado (oculto por defecto hasta clic en píldora)
  const widget = document.createElement("div");
  widget.id = "haibane-sync-widget";
  widget.style.cssText = `
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: 999999;
    background: rgba(7, 11, 20, 0.92);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border: 1px solid rgba(168, 85, 247, 0.35);
    border-radius: 12px;
    padding: 11px 13px;
    color: #f8fafc;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 11.5px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.75), 0 0 25px rgba(168, 85, 247, 0.15);
    display: none;
    flex-direction: column;
    gap: 8px;
    width: 280px;
    max-width: 290px;
    box-sizing: border-box;
    user-select: none;
  `;

  widget.innerHTML = `
    <div id="haibane-widget-drag-handle" style="display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #1e293b; padding-bottom: 5px; cursor: grab; touch-action: none;">
      <div style="display: flex; align-items: center; gap: 6px; pointer-events: none;">
        <span style="width: 7px; height: 7px; border-radius: 50%; background: #10b981; box-shadow: 0 0 5px #10b981; display: inline-block;"></span>
        <span style="font-weight: 800; color: #c084fc; font-size: 11px;">✦ Haibane Sync</span>
        <span id="haibane-env-badge" style="font-size: 8px; font-weight: 800; padding: 1px 5px; border-radius: 4px; background: ${activeSyncEnv === 'PROD' ? 'rgba(16,185,129,0.2)' : 'rgba(245,158,11,0.2)'}; color: ${activeSyncEnv === 'PROD' ? '#34d399' : '#fbbf24'}; border: 1px solid ${activeSyncEnv === 'PROD' ? '#059669' : '#d97706'};" title="Colección: ${activeSyncCollection}">${activeSyncEnv === 'PROD' ? 'PROD' : 'SANDBOX'}</span>
      </div>
      <div style="display: flex; align-items: center; gap: 4px;">
        <button id="haibane-btn-power-off" style="background: rgba(239,68,68,0.18); color: #fca5a5; border: 1px solid rgba(239,68,68,0.35); border-radius: 4px; cursor: pointer; font-size: 9px; font-weight: 800; padding: 2px 5px; line-height: 1.2;" title="Apagar Haibane Sync">⏻ Apagar</button>
        <button id="haibane-btn-minimize" style="background: transparent; color: #94a3b8; border: none; cursor: pointer; font-size: 10px; font-weight: 700; padding: 2px 4px; line-height: 1.2;" title="Minimizar a píldora">✕ Minimizar</button>
      </div>
    </div>
    <div id="haibane-sync-info" style="font-size: 10px; color: #94a3b8; line-height: 1.3;">
      Panel rápido · Arrastra la barra superior para mover.
    </div>
    <div style="display: flex; flex-direction: column; gap: 5px;">
      <button id="haibane-btn-auto-renew" style="width: 100%; background: #0369a1; color: #ffffff; border: 1px solid #0284c7; border-radius: 6px; padding: 6px 8px; font-weight: 800; cursor: pointer; font-size: 10px; text-align: left;" title="Sube tus publicaciones activas usando los botones 'Renovar' nativos sin borrarlas">
        ⚡ Renovar pendientes
      </button>
      <button id="haibane-btn-check-orphans" style="width: 100%; background: #1d4ed8; color: #ffffff; border: 1px solid #2563eb; border-radius: 6px; padding: 6px 8px; font-weight: 800; cursor: pointer; font-size: 10px; text-align: left;" title="Detecta productos web que aún no están en Facebook para publicarlos">
        🚀 Publicar faltantes
      </button>
      <button id="haibane-btn-scan-now" style="width: 100%; background: #6b21a8; color: #ffffff; border: 1px solid #9333ea; border-radius: 6px; padding: 6px 8px; font-weight: 800; cursor: pointer; font-size: 10px; text-align: left;" title="Enlaza gemelos con el catálogo web y audita precios/agotados en 1 clic">
        🔗 Sincronizar Gemelos & Precios
      </button>
      <button id="haibane-btn-share-groups-wgt" style="width: 100%; background: #047857; color: #ffffff; border: 1px solid #059669; border-radius: 6px; padding: 6px 8px; font-weight: 800; cursor: pointer; font-size: 10px; text-align: left; display: none;" title="Marca y comparte automáticamente en 12 grupos de Facebook">
        📢 Compartir en 12 grupos
      </button>
    </div>
  `;

  document.body.appendChild(widget);
  updateShareGroupsWidgetButtonVisibility();

  // Restaurar posición guardada y mantenerla confinada al viewport
  chrome.storage?.local?.get(["haibaneWidgetPos"], (d) => {
    const pos = d?.haibaneWidgetPos;
    if (pos && typeof pos.x === "number" && typeof pos.y === "number") {
      hasCustomPos = true;
      const activeEl = widget.style.display !== "none" ? widget : pill;
      const clamped = applyElementPosition(activeEl, pos.x, pos.y);
      if (clamped) {
        applyElementPosition(pill, clamped.x, clamped.y);
      }
    }
  });

  const attachDragBehavior = (handleEl, targetEl, options = {}) => {
    if (!handleEl || !targetEl) return;
    let isDragging = false;
    let hasMoved = false;
    let startX = 0;
    let startY = 0;
    let initialX = 0;
    let initialY = 0;

    handleEl.addEventListener("pointerdown", (e) => {
      if (options.ignoreButtons && e.target.closest("button")) return;
      isDragging = true;
      hasMoved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = targetEl.getBoundingClientRect();
      initialX = rect.left;
      initialY = rect.top;
      handleEl.style.cursor = "grabbing";
      try { handleEl.setPointerCapture(e.pointerId); } catch (_) {}
    });

    handleEl.addEventListener("pointermove", (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (isDragMovement(dx, dy, 5)) {
        hasMoved = true;
      }
      if (hasMoved) {
        hasCustomPos = true;
        applyElementPosition(targetEl, initialX + dx, initialY + dy);
      }
    });

    const endDrag = (e) => {
      if (!isDragging) return;
      isDragging = false;
      handleEl.style.cursor = "grab";
      try { handleEl.releasePointerCapture(e.pointerId); } catch (_) {}
      if (hasMoved) {
        if (options.suppressClickOnMove) {
          suppressNextPillClick = true;
          setTimeout(() => { suppressNextPillClick = false; }, 120);
        }
        const rect = targetEl.getBoundingClientRect();
        const saved = applyElementPosition(targetEl, rect.left, rect.top);
        if (saved) {
          chrome.storage?.local?.set({ haibaneWidgetPos: saved });
        }
      }
    };

    handleEl.addEventListener("pointerup", endDrag);
    handleEl.addEventListener("pointercancel", endDrag);
  };

  attachDragBehavior(pill, pill, { suppressClickOnMove: true });
  attachDragBehavior(document.getElementById("haibane-widget-drag-handle"), widget, { ignoreButtons: true });

  if (activeWidgetResizeHandler) {
    window.removeEventListener("resize", activeWidgetResizeHandler);
  }
  activeWidgetResizeHandler = () => {
    if (!hasCustomPos) return;
    const activeEl = widget.style.display !== "none" ? widget : pill;
    if (!activeEl || activeEl.style.display === "none") return;
    const rect = activeEl.getBoundingClientRect();
    applyElementPosition(activeEl, rect.left, rect.top);
  };
  window.addEventListener("resize", activeWidgetResizeHandler);

  pill.addEventListener("click", () => {
    if (suppressNextPillClick) {
      suppressNextPillClick = false;
      return;
    }
    const pillRect = pill.getBoundingClientRect();
    pill.style.display = "none";
    widget.style.display = "flex";
    updateShareGroupsWidgetButtonVisibility();
    if (hasCustomPos) {
      applyElementPosition(widget, pillRect.left, pillRect.top);
    }
  });

  document.getElementById("haibane-btn-power-off")?.addEventListener("click", () => {
    safeSendMessage({ action: "SET_EXTENSION_POWER", enabled: false });
  });

  document.getElementById("haibane-btn-auto-renew")?.addEventListener("click", () => {
    autoClickFacebookRenewButtons({ includeRelist: false });
  });

  document.getElementById("haibane-btn-check-orphans")?.addEventListener("click", () => {
    checkOrphanWebProducts();
  });

  document.getElementById("haibane-btn-share-groups-wgt")?.addEventListener("click", () => {
    chrome.storage?.local?.get(["groupShareCount", "groupKeywords", "selectedGroupNames", "groupSelectionMode"], (config) => {
      const targetCount = config?.groupShareCount || 12;
      const keywords = (config?.groupKeywords || "").split(",").map(k => k.trim()).filter(Boolean);
      const selectedNames = Array.isArray(config?.selectedGroupNames) ? config.selectedGroupNames : [];
      const mode = config?.groupSelectionMode || "ai";
      autoSelectAndShareGroups(targetCount, keywords, selectedNames, mode);
    });
  });

  document.getElementById("haibane-btn-scan-now")?.addEventListener("click", async () => {
    await linkExistingMarketplaceTwins();
    await auditMarketplaceListings();
  });

  document.getElementById("haibane-btn-minimize")?.addEventListener("click", () => {
    const widgetRect = widget.getBoundingClientRect();
    widget.style.display = "none";
    pill.style.display = "flex";
    if (hasCustomPos) {
      applyElementPosition(pill, widgetRect.left, widgetRect.top);
    }
  });
}

// Escuchar peticiones del background service worker o popup
chrome?.runtime?.onMessage?.addListener((msg, sender, sendResponse) => {
  if (msg.action === "EXTENSION_POWER_CHANGED") {
    extensionPowerEnabled = Boolean(msg.enabled);
    if (!extensionPowerEnabled) {
      teardownHaibaneUIAndTimers();
    } else {
      checkPageAndInit();
      ensureUrlWatcher();
    }
    sendResponse({ success: true, enabled: extensionPowerEnabled });
    return true;
  }

  if (msg.action === "ENV_CHANGED") {
    activeSyncEnv = msg.env || "PROD";
    activeSyncCollection = msg.collection || "rewards_catalog";
    if (extensionPowerEnabled) {
      loadCatalogProducts(() => {
        showHaibaneToast(`🔄 Entorno conmutado a ${activeSyncEnv} (${activeSyncCollection})`);
      });
    }
    sendResponse({ success: true, env: activeSyncEnv, collection: activeSyncCollection });
    return true;
  }

  const POWER_GUARDED_ACTIONS = new Set([
    "AUDIT_LISTINGS",
    "LINK_TWINS",
    "AUTO_SHARE_GROUPS",
    "SCAN_MY_GROUPS",
    "RUN_AUTO_RELIST",
    "SCAN_MY_LISTINGS",
    "DELETE_LISTING_BY_ID_OR_TITLE",
    "CLEAN_OLD_DUPLICATES",
    "AUTO_RENEW_FB_LISTINGS",
    "COUNT_RENEWABLE_LISTINGS",
    "RETRY_PENDING_TWIN_LINKS",
    "EXPORT_LISTINGS_TO_WEB_FROM_PAGE"
  ]);
  if (POWER_GUARDED_ACTIONS.has(msg.action) && !extensionPowerEnabled) {
    sendResponse({ success: false, error: "Extensión apagada. Enciéndela desde Haibane Sync." });
    return true;
  }

  if (msg.action === "AUDIT_LISTINGS") {
    (async () => {
      try {
        await auditMarketplaceListings();
        sendResponse({ success: true, message: "Auditoría completada." });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true; // Mantener canal abierto para respuesta asíncrona
  }

  if (msg.action === "LINK_TWINS") {
    (async () => {
      try {
        await linkExistingMarketplaceTwins();
        sendResponse({ success: true, message: "Enlace de gemelos completado." });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "AUTO_SHARE_GROUPS") {
    (async () => {
      try {
        const res = await autoSelectAndShareGroups(
          msg.targetCount || 12,
          msg.keywords || [],
          msg.selectedNames || [],
          msg.mode || "ai"
        );
        sendResponse(res || { success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "SCAN_MY_GROUPS") {
    const scanned = scanGroupsFromCurrentPage();
    if (scanned.length > 0) {
      chrome.storage?.local?.get(["scannedFacebookGroups"], (d) => {
        const existing = Array.isArray(d?.scannedFacebookGroups) ? d.scannedFacebookGroups : [];
        const merged = Array.from(new Set([...existing, ...scanned]));
        chrome.storage?.local?.set({ scannedFacebookGroups: merged }, () => {
          sendResponse({ success: true, groups: merged });
        });
      });
    } else {
      chrome.storage?.local?.get(["scannedFacebookGroups"], (d) => {
        sendResponse({ success: true, groups: d?.scannedFacebookGroups || [] });
      });
    }
    return true;
  }

  if (msg.action === "RUN_AUTO_RELIST") {
    (async () => {
      try {
        await runAutoRelistCycle(msg.maxDays || 7);
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "SCAN_MY_LISTINGS") {
    (async () => {
      try {
        const isSellingPage = window.location.href.includes("/marketplace/you/selling");

        const processListings = async (prods) => {
          const listings = await collectScannableListingsWithScroll(true, false, 8);
          console.log(`✦ Haibane Scan: ${listings.length} publicaciones disponibles detectadas en pantalla.`);
          const items = listings.map(l => {
            let twin = (l.fbListingId && prods.find(p => p.facebookListingId && String(p.facebookListingId) === String(l.fbListingId))) || null;
            if (!twin) {
              let bestScore = 0;
              for (const p of prods) {
                const score = computeProductMatchScore(p.title, l.fbTitle);
                if (score >= 0.70 && score > bestScore) {
                  bestScore = score;
                  twin = p;
                }
              }
            }

            const twinStock = twin && twin.stock !== undefined && twin.stock !== null
              ? (typeof twin.stock === "object" ? Number(twin.stock?.integerValue ?? 0) : Number(twin.stock))
              : null;

            const fbImg = l.fbImg || extractFacebookProductImageUrl(l.element, l.imgEl);
            const webImg = (twin && (twin.imageUrl || (Array.isArray(twin.images) && twin.images[0]) || twin.image_url || twin.rewardImageUrl || (Array.isArray(twin.photos) && twin.photos[0]))) 
              ? (twin.imageUrl || (Array.isArray(twin.images) && twin.images[0]) || twin.image_url || twin.rewardImageUrl || twin.photos[0]) 
              : "";
            // Prioridad a la imagen del catálogo web oficial
            const thumb = webImg || fbImg;
            const canonicalFbId = l.fbListingId || (twin?.facebookListingId ? String(twin.facebookListingId) : null);

            let resolvedDaysElapsed = (l.daysElapsed !== undefined && l.daysElapsed !== null) ? l.daysElapsed : null;
            let resolvedDateLabel = l.publishedDateLabel || null;
            if (resolvedDaysElapsed === null && twin?.lastRelistedAt && twin.syncSource !== "twin_matcher") {
              const relistMs = new Date(twin.lastRelistedAt).getTime();
              if (Number.isFinite(relistMs) && relistMs > 0) {
                const nowD = new Date();
                const pubD = new Date(relistMs);
                const todayUtc = Date.UTC(nowD.getFullYear(), nowD.getMonth(), nowD.getDate());
                const pubUtc = Date.UTC(pubD.getFullYear(), pubD.getMonth(), pubD.getDate());
                resolvedDaysElapsed = Math.max(0, Math.floor((todayUtc - pubUtc) / 86400000));
                if (!resolvedDateLabel) {
                  resolvedDateLabel = `${String(pubD.getDate()).padStart(2, "0")}/${String(pubD.getMonth() + 1).padStart(2, "0")}`;
                }
              }
            }

            return {
              fbListingId: canonicalFbId,
              fbTitle: l.fbTitle,
              priceLine: l.priceLine || (twin ? `C$ ${twin.priceNio || Math.round((twin.priceUsd || 0) * 37)}` : ""),
              thumb: thumb,
              fbThumb: fbImg,
              webThumb: webImg,
              twinId: twin ? twin.id : null,
              twinTitle: twin ? twin.title : null,
              twinPriceUsd: twin ? twin.priceUsd : null,
              twinPriceNio: twin ? (twin.priceNio || Math.round((twin.priceUsd || 0) * 37)) : null,
              twinStatus: twin ? (twin.status || null) : null,
              twinStock: twinStock,
              twinIsCombo: Boolean(twin && isComboProduct(twin)),
              isTwinLinked: Boolean(twin),
              publishedDateLabel: resolvedDateLabel,
              daysElapsed: resolvedDaysElapsed,
              listingStatus: l.listingStatus || "Disponible",
              clicksCount: l.clicksCount !== undefined ? l.clicksCount : 0,
              isDuplicateRejected: Boolean(l.isDuplicateRejected)
            };
          }).filter(isListingEligibleForRelist);

          sendResponse({
            success: true,
            isSellingPage,
            listings: items,
            count: items.length
          });
        };

        if (Array.isArray(cachedWebProducts) && cachedWebProducts.length > 0) {
          await processListings(cachedWebProducts);
        } else {
          loadCatalogProducts(async (products) => {
            const prods = (Array.isArray(products) && products.length > 0) ? products : cachedWebProducts;
            await processListings(prods);
          });
        }
      } catch (err) {
        sendResponse({ success: false, error: err.message, listings: [] });
      }
    })();
    return true;
  }

  if (msg.action === "DELETE_LISTING_BY_ID_OR_TITLE") {
    (async () => {
      try {
        const res = await deleteListingFromSellingPage(msg.targetId, msg.targetTitle);
        sendResponse(res || { success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "CLEAN_OLD_DUPLICATES") {
    (async () => {
      try {
        const res = await cleanAllOldDuplicates();
        sendResponse(res || { success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "COUNT_RENEWABLE_LISTINGS") {
    (async () => {
      try {
        const res = await autoClickFacebookRenewButtons({
          includeRelist: Boolean(msg.includeRelist),
          dryRunCountOnly: true
        });
        sendResponse(res || { success: true, availableCount: 0, count: 0 });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "AUTO_RENEW_FB_LISTINGS") {
    (async () => {
      try {
        const res = await autoClickFacebookRenewButtons({
          includeRelist: Boolean(msg.includeRelist),
          dryRunCountOnly: Boolean(msg.dryRunCountOnly)
        });
        sendResponse(res || { success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "RUN_BATCH_PRE_DELETE") {
    (async () => {
      try {
        await checkActiveBatchOnSellingPage();
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "RETRY_PENDING_TWIN_LINKS") {
    (async () => {
      try {
        const report = await autoLinkSellingPageTwins(true);
        sendResponse({ success: true, report });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === "EXPORT_LISTINGS_TO_WEB_FROM_PAGE") {
    try {
      exportMarketplaceListingsToWeb();
      sendResponse({ success: true, message: "Exportación hacia la web iniciada desde Facebook." });
    } catch (err) {
      sendResponse({ success: false, error: err.message });
    }
    return true;
  }
});

/**
 * Extrae inteligentemente nombres de grupos visibles en la página actual de Facebook
 * (modales de diálogo, página /groups/joins, feed y barra de accesos directos)
 */
function scanGroupsFromCurrentPage() {
  const scanned = [];
  const seen = new Set();

  // 1. Si hay un diálogo modal de grupos abierto
  const dialog = document.querySelector('div[role="dialog"]');
  if (dialog) {
    const allBoxes = Array.from(dialog.querySelectorAll('div[role="checkbox"], div[aria-checked], input[type="checkbox"]'));
    allBoxes.forEach(box => {
      const containerRow = box.closest('div[role="listitem"]') || box.parentElement?.parentElement || box.parentElement;
      const rowTitle = (containerRow?.innerText || "").split("\n")[0]?.trim();
      if (rowTitle && rowTitle.length > 2 && !seen.has(rowTitle.toLowerCase())) {
        seen.add(rowTitle.toLowerCase());
        scanned.push(rowTitle);
      }
    });
  }

  // 2. Extraer enlaces a grupos de Facebook
  const links = Array.from(document.querySelectorAll('a[href*="/groups/"]'));
  const ignoreSubstrings = [
    '/groups/feed', '/groups/discover', '/groups/create', '/groups/joins',
    '/groups/search', '/groups/chats', '/groups/notifications', '/groups/categories',
    '/groups/membership_questions'
  ];

  links.forEach(a => {
    const href = (a.getAttribute('href') || '').toLowerCase();
    if (ignoreSubstrings.some(sub => href.includes(sub))) return;

    const match = href.match(/\/groups\/([a-zA-Z0-9._-]+)/);
    if (!match || !match[1]) return;
    const groupSlug = match[1];
    if (['feed', 'discover', 'create', 'joins', 'search', 'chats', 'notifications'].includes(groupSlug)) return;

    const rawText = (a.innerText || a.getAttribute('aria-label') || '').trim();
    if (!rawText) return;

    const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);
    const candidateName = lines[0];

    const invalidKeywords = [
      'grupos', 'tus grupos', 'grupos a los que te has unido', 'ver más', 'ver todos',
      'crear nuevo grupo', 'descubrir', 'tu feed', 'configuración', 'invitar',
      'notificaciones', 'mensajes', 'administrar', 'unirte', 'grupo público', 'grupo privado'
    ];

    if (
      candidateName &&
      candidateName.length >= 3 &&
      candidateName.length <= 100 &&
      !invalidKeywords.includes(candidateName.toLowerCase()) &&
      !candidateName.toLowerCase().startsWith('última actividad') &&
      !candidateName.toLowerCase().startsWith('miembro') &&
      !seen.has(candidateName.toLowerCase())
    ) {
      seen.add(candidateName.toLowerCase());
      scanned.push(candidateName);
    }
  });

  return scanned;
}

function showHaibaneToast(msg) {
  const existing = document.getElementById("haibane-floating-toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.id = "haibane-floating-toast";
  toast.style.cssText = `
    position: fixed;
    bottom: 25px;
    left: 25px;
    z-index: 9999999;
    background: #0f172a;
    border: 1.5px solid #a855f7;
    color: #f8fafc;
    padding: 10px 16px;
    border-radius: 8px;
    font-size: 11.5px;
    font-weight: 700;
    box-shadow: 0 8px 24px rgba(0,0,0,0.6);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    transition: opacity 0.3s;
  `;
  toast.textContent = msg;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 350);
  }, 4000);
}

function autoSyncGroupsFromPage() {
  if (window.location.href.includes("/groups")) {
    const found = scanGroupsFromCurrentPage();
    if (found.length > 0) {
      chrome.storage?.local?.get(["scannedFacebookGroups"], (d) => {
        const existing = Array.isArray(d?.scannedFacebookGroups) ? d.scannedFacebookGroups : [];
        const merged = Array.from(new Set([...existing, ...found]));
        if (merged.length > existing.length) {
          chrome.storage.local.set({ scannedFacebookGroups: merged }, () => {
            console.log(`✓ Haibane: ${found.length} grupos sincronizados desde Facebook.`);
            showHaibaneToast(`✓ Haibane: ${found.length} grupos sincronizados con la extensión.`);
          });
        }
      });
    }
  }
}

/**
 * Auto-enlaza gemelos en /marketplace/you/selling usando cola persistente pendingTwinLinks[]
 * con match exacto título normalizado + precio, reintentos automáticos y reporte visual.
 */
async function autoLinkSellingPageTwins(isManualRetry = false) {
  if (!extensionPowerEnabled || !isExtensionValid() || !window.location.href.includes("/marketplace/you/selling")) {
    return null;
  }

  const initialStored = await chrome.storage?.local?.get(["pendingTwinLinks", "pendingTwinCreation", "justPublishedTwin"]);
  let queue = Array.isArray(initialStored?.pendingTwinLinks) ? [...initialStored.pendingTwinLinks] : [];

  const legacyPending = initialStored?.justPublishedTwin || initialStored?.pendingTwinCreation;
  if (legacyPending && legacyPending.productId) {
    queue = enqueuePendingTwinLink(queue, {
      productId: legacyPending.productId,
      title: legacyPending.title || "",
      collection: legacyPending.collection || activeSyncCollection || "rewards_catalog",
      oldListingId: legacyPending.oldListingId || "",
      priceNio: legacyPending.priceNio || 0,
      publishedAt: legacyPending.timestamp || legacyPending.publishedAt || Date.now()
    });
    await chrome.storage?.local?.set({ pendingTwinLinks: queue });
    await chrome.storage?.local?.remove(["pendingTwinCreation", "justPublishedTwin"]);
  }

  const cutoff = 30 * 60 * 1000;
  queue = queue.filter(item => item && item.productId && (isManualRetry || (Date.now() - (item.publishedAt || 0)) < cutoff));
  if (queue.length === 0) return null;

  const totalCount = queue.length;
  let linkedCount = 0;
  const usedListingIds = new Set();
  const remainingFailed = [];

  for (let attempt = 0; attempt < 3; attempt++) {
    if (!extensionPowerEnabled || !isExtensionValid() || !window.location.href.includes("/marketplace/you/selling")) break;
    await new Promise(r => setTimeout(r, attempt === 0 ? 900 : attempt * 1500));

    const storedNow = await chrome.storage?.local?.get(["pendingTwinLinks"]);
    const currentQueue = (attempt === 0 ? queue : (Array.isArray(storedNow?.pendingTwinLinks) ? storedNow.pendingTwinLinks : []))
      .filter(item => item && item.productId);
    if (currentQueue.length === 0) break;

    const listings = getScannableListings(true, true);
    if (listings.length === 0) continue;

    const stillPending = [];
    for (const entry of currentQueue) {
      const match = matchPendingTwinToListing(entry, listings, usedListingIds);
      if (!match || !match.fbListingId) {
        stillPending.push(entry);
        continue;
      }

      usedListingIds.add(String(match.fbListingId));
      const newListingId = String(match.fbListingId);
      const requiresFirestoreUpdate = !String(entry.productId).startsWith("fb_");
      let firestoreUpdated = false;

      if (requiresFirestoreUpdate) {
        const res = await safeSendMessageWithTimeout({
          action: "LINK_PRODUCT_TO_FB",
          productId: entry.productId,
          fbListingId: newListingId,
          fbUrl: `https://www.facebook.com/marketplace/item/${newListingId}/`,
          collection: entry.collection || activeSyncCollection || "rewards_catalog"
        }, 6000);
        firestoreUpdated = Boolean(res && res.success);
      }

      if (!requiresFirestoreUpdate || firestoreUpdated) {
        linkedCount++;
        if (entry.oldListingId && canDeleteOldListing({
          oldListingId: entry.oldListingId,
          newListingId,
          requiresFirestoreUpdate,
          firestoreUpdated
        })) {
          await safeSendMessageWithTimeout({
            action: "UPDATE_BATCH_STEP",
            step: "DELETING_OLD",
            newListingId,
            firestoreUpdated
          }, 4000);
          await deleteListingFromSellingPage(entry.oldListingId, entry.title || match.fbTitle || "", {
            excludeListingId: newListingId
          });
        }
      } else {
        stillPending.push(entry);
      }
    }

    await chrome.storage?.local?.set({ pendingTwinLinks: stillPending });
    remainingFailed.length = 0;
    remainingFailed.push(...stillPending);
    if (stillPending.length === 0) break;
  }

  const report = {
    linkedCount,
    totalCount,
    failedItems: remainingFailed,
    updatedAt: Date.now()
  };
  await chrome.storage?.local?.set({ lastTwinSyncReport: report });

  if (linkedCount > 0 || remainingFailed.length > 0) {
    const summaryMsg = remainingFailed.length > 0
      ? `⚠️ ${linkedCount}/${totalCount} gemelos vinculados (${remainingFailed.length} pendiente(s) por reintentar)`
      : `✓ ${linkedCount}/${totalCount} gemelos vinculados correctamente.`;
    showHaibaneToast(summaryMsg);
    loadCatalogProducts(() => {
      chrome.runtime?.sendMessage({ action: "CATALOG_UPDATED", twinSyncReport: report });
    });
  }
  return report;
}

// Inicialización robusta para SPA (Facebook React Navigation)
function checkPageAndInit() {
  if (!isExtensionValid() || !extensionPowerEnabled) {
    teardownHaibaneUIAndTimers();
    return;
  }

  const href = window.location.href;
  const isMarketplace = href.includes("/marketplace");
  if (!isMarketplace) {
    if (activeGroupSharingObserver) {
      activeGroupSharingObserver.disconnect();
      activeGroupSharingObserver = null;
    }
    document.getElementById("haibane-sync-widget")?.remove();
    document.getElementById("haibane-sync-pill")?.remove();
    return;
  }

  if (href.includes("/marketplace/create/item") || href.includes("step=audience")) {
    const createParams = getHaibaneCreateParams();
    initAutoPublishAssistant();
    const hasCreateParam = Boolean(createParams.get("haibane_id") || createParams.get("auto_publish") === "true");
    const hasMemoryCreateCtx = Boolean(cachedCreateContext?.productId && (Date.now() - (cachedCreateContext.createdAt || 0)) < 20 * 60 * 1000);
    if (hasCreateParam || hasMemoryCreateCtx) {
      setupGroupSharingObserver();
    } else if (chrome?.storage?.local?.get) {
      chrome.storage.local.get(["activeCreateContext"], (stored) => {
        const ctx = stored?.activeCreateContext;
        const isFreshCtx = Boolean(ctx?.productId && (Date.now() - (ctx.createdAt || 0)) < 20 * 60 * 1000);
        if (isFreshCtx) {
          cachedCreateContext = ctx;
          if (window.location.href.includes("/marketplace/create") || window.location.href.includes("step=audience")) {
            setupGroupSharingObserver();
          }
        } else if (activeGroupSharingObserver) {
          activeGroupSharingObserver.disconnect();
          activeGroupSharingObserver = null;
        }
      });
    } else if (activeGroupSharingObserver) {
      activeGroupSharingObserver.disconnect();
      activeGroupSharingObserver = null;
    }
    injectHaibaneFloatingWidget();
    loadCatalogProducts();
    updateShareGroupsWidgetButtonVisibility();
  } else {
    if (activeGroupSharingObserver) {
      activeGroupSharingObserver.disconnect();
      activeGroupSharingObserver = null;
    }
    injectHaibaneFloatingWidget();
    loadCatalogProducts();
    updateShareGroupsWidgetButtonVisibility();
    if (href.includes("/marketplace/you/selling")) {
      checkActiveBatchOnSellingPage();
    }
  }
}

let lastKnownUrl = typeof window !== "undefined" ? (window.location?.href || "") : "";
const handleUrlChange = () => {
  if (!isExtensionValid() || !extensionPowerEnabled) return;
  if (window.location.href !== lastKnownUrl) {
    lastKnownUrl = window.location.href;
    checkPageAndInit();
  }
};

function ensureUrlWatcher() {
  if (!extensionPowerEnabled || urlWatcherInterval) return;
  urlWatcherInterval = setInterval(() => {
    if (!isExtensionValid() || !extensionPowerEnabled) {
      clearInterval(urlWatcherInterval);
      urlWatcherInterval = null;
      return;
    }
    handleUrlChange();
  }, 1500);
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.addEventListener?.("popstate", handleUrlChange);
  window.addEventListener?.("hashchange", handleUrlChange);
}

if (typeof chrome !== "undefined" && chrome?.storage?.local) {
  chrome.storage.local.get(["haibaneEnabled"], (d) => {
    extensionPowerEnabled = d?.haibaneEnabled === true;
    if (extensionPowerEnabled) {
      checkPageAndInit();
      setTimeout(checkPageAndInit, 800);
      ensureUrlWatcher();
    }
  });
}

if (typeof chrome !== "undefined" && chrome?.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes.haibaneEnabled) {
      extensionPowerEnabled = changes.haibaneEnabled.newValue === true;
      if (!extensionPowerEnabled) {
        teardownHaibaneUIAndTimers();
      } else {
        checkPageAndInit();
        ensureUrlWatcher();
      }
    }
  });
}

globalThis.__haibaneHelpers = {
  clampWidgetPosition,
  isDragMovement,
  parseMarketplaceListingMeta,
  filterMarketplaceListings,
  isListingEligibleForRelist,
  isListingAvailable,
  isListingSold,
  isListingPending,
  canDeleteOldListing,
  isSafeDeletionTarget,
  enqueuePendingTwinLink,
  matchPendingTwinToListing,
  hasCooldownIndicator,
  isElementDisabledOrInactive,
  isForbiddenNavigationOrEditTarget,
  isRenewActionLabel,
  isSafeRenewElement,
  isSafeDeleteMenuItem,
  findCardMenuButton,
  closeOpenMenusWithEscape,
  autoClickFacebookRenewButtons,
  deleteListingFromSellingPage,
  triggerFacebookClick,
  getScannableListings,
  injectPublishAssistantHud,
  watchForPublishCompletion,
  checkActiveBatchOnSellingPage,
  initAutoPublishAssistant,
  getHaibaneCreateParams,
  isFacebookHttpErrorPage,
  isListingDuplicateRejected,
  isDeleteSurveyDialog,
  findPreferNotToAnswerOption,
  findSurveyNextButton,
  completeDeleteSurveyDialog,
  normalizeTagKey,
  normalizeSeoTag,
  sanitizeSeoTags,
  generateProductSeoTags,
  generateContextualFallbackTags,
  findProductTagsInput,
  findProductTagsContainer,
  getConfirmedProductTagChips,
  injectProductTags,
  isComboProduct,
  getComboItemsList,
  generateComboCollageDataUrl,
  formatComboMarketplaceCopy,
  formatAiMarketplaceCopy,
  isValidComboMarketplaceDescription,
  collectScannableListingsWithScroll,
  computeProductMatchScore,
  fetchCleanFbPhotoBlob
};

