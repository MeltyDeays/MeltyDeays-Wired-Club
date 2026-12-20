/* Controlador de popup de la extensión Haibane Sync */
import { extractStoreProductFromPage, detectStoreSource, getStoreLabel, normalizeStoreDraftPayload } from "./store-scraper.js";

const logEl = document.getElementById("log");

function log(msg) {
  if (logEl) {
    logEl.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ==========================================
// CONTROL DE ENTORNO AISLADO (PROD VS SANDBOX)
// ==========================================
function updateEnvUI(env) {
  const pill = document.getElementById("env-status-pill");
  const btnProd = document.getElementById("btn-env-prod");
  const btnDev = document.getElementById("btn-env-dev");
  const isProd = env === "PROD";

  if (pill) {
    pill.style.display = isProd ? "none" : "inline-flex";
    pill.textContent = "🟡 SANDBOX DEV";
    pill.style.background = "rgba(245,158,11,0.2)";
    pill.style.color = "#fbbf24";
    pill.style.borderColor = "#d97706";
  }

  if (btnProd) {
    btnProd.style.background = isProd ? "#065f46" : "#1e293b";
    btnProd.style.borderColor = isProd ? "#10b981" : "#334155";
    btnProd.style.color = isProd ? "#ffffff" : "#94a3b8";
    btnProd.style.fontWeight = isProd ? "800" : "normal";
  }

  if (btnDev) {
    btnDev.style.background = !isProd ? "#854d0e" : "#1e293b";
    btnDev.style.borderColor = !isProd ? "#f59e0b" : "#334155";
    btnDev.style.color = !isProd ? "#ffffff" : "#94a3b8";
    btnDev.style.fontWeight = !isProd ? "800" : "normal";
  }
}

let extensionEnabled = false;

function checkStaleListingsWarning(listings) {
  const warnEl = document.getElementById("stale-listings-warning");
  if (!warnEl) return;
  if (!extensionEnabled || !Array.isArray(listings)) {
    warnEl.style.display = "none";
    return;
  }
  const staleCount = listings.filter(l => isRelistEligibleItem(l) && l.daysElapsed !== null && l.daysElapsed !== undefined && l.daysElapsed >= 14).length;
  if (staleCount > 0) {
    warnEl.textContent = `⚠️ ${staleCount} publicación(es) con ≥ 14 días en tu último escaneo. Revisa la pestaña Renovar.`;
    warnEl.style.display = "block";
  } else {
    warnEl.style.display = "none";
  }
}

function renderBatchProgress(batch) {
  const container = document.getElementById("batch-progress-bar-container");
  const label = document.getElementById("batch-progress-label");
  const fill = document.getElementById("batch-progress-fill");
  if (!container) return;

  if (!batch || batch.status !== "PROCESSING" || !Array.isArray(batch.queue) || batch.queue.length === 0) {
    container.style.display = "none";
    return;
  }

  const total = batch.queue.length;
  const done = Math.min(batch.currentIndex || 0, total);
  const stepMap = {
    CREATING: "Publicando en FB...",
    CONFIRMING_TWIN: "Confirmando ID nuevo...",
    DELETING_OLD: "Eliminando anuncio viejo (anti-duplicados)...",
    COMPLETED: "Completado"
  };
  const stepText = stepMap[batch.step] || "Procesando...";
  if (label) {
    label.textContent = `${done} de ${total} publicados · ${stepText}`;
  }
  if (fill) {
    fill.style.width = `${Math.min(100, Math.round(((done + 0.25) / total) * 100))}%`;
  }
  container.style.display = "flex";
}

function updatePowerUI(enabled) {
  extensionEnabled = Boolean(enabled);
  const btnPower = document.getElementById("btn-power-toggle");
  const lblPower = document.getElementById("power-toggle-label");
  const banner = document.getElementById("power-off-banner");
  const summaryEl = document.getElementById("catalog-stats-summary");

  if (btnPower) {
    btnPower.classList?.toggle?.("is-on", extensionEnabled);
    btnPower.classList?.toggle?.("is-off", !extensionEnabled);
    btnPower.title = extensionEnabled
      ? "Extensión encendida (modo manual). Clic para apagar."
      : "Extensión apagada. Clic para encender.";
  }
  if (lblPower) {
    lblPower.textContent = extensionEnabled ? "ACTIVA" : "APAGADA";
  }
  if (banner) {
    banner.style.display = extensionEnabled ? "none" : "block";
  }

  document.querySelectorAll(".cockpit-bar, .mode-switcher-bar, #mode-panel-facebook, #mode-panel-store, .haibane-tabs-bar, .tab-panel").forEach((el) => {
    el?.classList?.toggle?.("controls-disabled", !extensionEnabled);
  });

  if (!extensionEnabled && summaryEl) {
    summaryEl.textContent = "En pausa (apagada)";
  }
  if (!extensionEnabled) {
    const warnEl = document.getElementById("stale-listings-warning");
    if (warnEl) warnEl.style.display = "none";
  }
}

function requireExtensionPower() {
  if (extensionEnabled) return true;
  log("⚫ Extensión apagada. Enciéndela arriba para usar Haibane Sync en Facebook.");
  return false;
}

export function parseGroqApiKeys(rawValue) {
  return String(rawValue || "")
    .split(/[\s,]+/)
    .map(k => k.trim())
    .filter(Boolean);
}

export function normalizeAiCopyEndpoint(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";
  if (/^https:\/\/[^\s]+$/i.test(trimmed) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[^\s]*)?$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function loadAiSettingsUI() {
  const endpointInput = document.getElementById("inp-ai-endpoint");
  const keyInput = document.getElementById("inp-groq-api-key");
  if (!endpointInput && !keyInput) return;
  chrome.storage?.local?.get?.(["aiCopyEndpoint", "groqApiKey", "groqApiKeys"], (d) => {
    if (endpointInput && d?.aiCopyEndpoint) {
      endpointInput.value = String(d.aiCopyEndpoint);
    }
    if (keyInput) {
      const keys = Array.isArray(d?.groqApiKeys) && d.groqApiKeys.length > 0
        ? d.groqApiKeys
        : parseGroqApiKeys(d?.groqApiKey);
      if (keys.length > 0) keyInput.value = keys.join(", ");
    }
  });
}

loadAiSettingsUI();

document.getElementById("btn-save-ai-settings")?.addEventListener("click", () => {
  const endpointRaw = document.getElementById("inp-ai-endpoint")?.value || "";
  const keysRaw = document.getElementById("inp-groq-api-key")?.value || "";
  const normalizedEndpoint = normalizeAiCopyEndpoint(endpointRaw);
  if (normalizedEndpoint === null) {
    log("⚠️ Endpoint inválido. Usa https://... o http://localhost:...");
    return;
  }
  const keys = parseGroqApiKeys(keysRaw);
  chrome.storage?.local?.set?.({
    aiCopyEndpoint: normalizedEndpoint,
    groqApiKey: keys[0] || "",
    groqApiKeys: keys
  }, () => {
    log(keys.length > 0 || normalizedEndpoint
      ? "✓ Configuración de endpoint/clave IA guardada para etiquetas."
      : "✓ Configuración IA limpiada (usará endpoint oficial o respaldo local).");
  });
});

document.getElementById("btn-settings-toggle")?.addEventListener("click", () => {
  const pop = document.getElementById("settings-popover");
  if (!pop) return;
  pop.style.display = pop.style.display === "flex" ? "none" : "flex";
});

document.getElementById("btn-stop-batch-popup")?.addEventListener("click", () => {
  chrome.runtime?.sendMessage?.({ action: "CANCEL_BATCH_RELIST" }, () => {
    renderBatchProgress(null);
    log("⏹ Lote detenido manualmente.");
  });
});

document.getElementById("btn-power-toggle")?.addEventListener("click", () => {
  const nextState = !extensionEnabled;
  chrome.runtime?.sendMessage?.({ action: "SET_EXTENSION_POWER", enabled: nextState }, (res) => {
    const confirmed = res && res.success ? Boolean(res.enabled) : nextState;
    updatePowerUI(confirmed);
    if (confirmed) {
      chrome.runtime?.sendMessage?.({ action: "GET_SYNC_ENV" }, (envRes) => {
        updateEnvUI(envRes?.success ? envRes.env : "PROD");
        loadAndRenderCatalog();
      });
      chrome.storage?.local?.get(["lastScannedMarketplaceListings"], (d) => {
        checkStaleListingsWarning(d?.lastScannedMarketplaceListings);
      });
      log("🟢 Haibane Sync encendida (modo manual: solo actúa cuando pulses un botón).");
    } else {
      renderBatchProgress(null);
      log("⚫ Haibane Sync apagada. No leerá ni abrirá nada en Facebook.");
    }
  });
});

chrome.runtime?.sendMessage?.({ action: "GET_EXTENSION_POWER" }, (powerRes) => {
  const isOn = Boolean(powerRes && powerRes.success && powerRes.enabled);
  updatePowerUI(isOn);
  if (isOn) {
    chrome.runtime?.sendMessage?.({ action: "GET_SYNC_ENV" }, (res) => {
      if (res && res.success) {
        updateEnvUI(res.env);
      } else {
        updateEnvUI("PROD");
      }
      loadAndRenderCatalog();
    });
    chrome.storage?.local?.get(["activeRelistBatch", "lastScannedMarketplaceListings"], (d) => {
      renderBatchProgress(d?.activeRelistBatch);
      checkStaleListingsWarning(d?.lastScannedMarketplaceListings);
    });
  } else {
    updateEnvUI("PROD");
    log("⚫ Extensión apagada. Enciéndela arriba cuando quieras publicar en Facebook.");
  }
});

let cachedWebStoreProducts = [];

// ==========================================
// DEDUPLICACIÓN DE CATÁLOGO & MODEL COLLISION
// ==========================================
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

function getProductQualityScore(p) {
  let score = 0;
  if (p.facebookListingId) score += 1000;
  if (p.status === "ACTIVE") score += 100;
  const stockNum = typeof p.stock === "object" ? Number(p.stock?.integerValue ?? 0) : Number(p.stock ?? 1);
  if (stockNum > 0) score += 50;
  if (Array.isArray(p.images) && p.images.length > 0) score += 20;
  else if (p.imageUrl || p.image) score += 10;
  if (p.priceNio || p.priceUsd) score += 10;
  if (p.id && !p.id.startsWith("REW-DEMO-") && !p.id.startsWith("temp_")) score += 5;
  if (p.title) score += Math.min(p.title.length * 0.1, 5);
  return score;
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

  return clusters.map(cluster => {
    cluster.sort((a, b) => getProductQualityScore(b) - getProductQualityScore(a));
    const winner = { ...cluster[0] };

    for (let i = 1; i < cluster.length; i++) {
      const other = cluster[i];
      if (!winner.facebookListingId && other.facebookListingId) {
        winner.facebookListingId = other.facebookListingId;
      }
      if (!winner.facebookListingUrl && other.facebookListingUrl) {
        winner.facebookListingUrl = other.facebookListingUrl;
      }
      if ((!winner.images || winner.images.length === 0) && Array.isArray(other.images) && other.images.length > 0) {
        winner.images = other.images;
      }
      if (!winner.imageUrl && (other.imageUrl || other.image)) {
        winner.imageUrl = other.imageUrl || other.image;
      }
      if (winner.priceNio === undefined && other.priceNio !== undefined) {
        winner.priceNio = other.priceNio;
      }
      if (winner.priceUsd === undefined && other.priceUsd !== undefined) {
        winner.priceUsd = other.priceUsd;
      }
    }
    return winner;
  });
}

function loadAndRenderCatalog() {
  const summaryEl = document.getElementById("catalog-stats-summary");
  const badgeOrphans = document.getElementById("badge-orphan-count");
  const selectEl = document.getElementById("sel-web-product");

  chrome.runtime.sendMessage({ action: "GET_CATALOG_PRODUCTS" }, (res) => {
    if (chrome.runtime.lastError || !res || !res.success) {
      if (summaryEl) summaryEl.textContent = "Catálogo no disponible";
      return;
    }

    const rawProducts = Array.isArray(res.products) ? res.products : [];
    cachedWebStoreProducts = deduplicateCatalogProducts(rawProducts);
    const total = cachedWebStoreProducts.length;
    const twins = cachedWebStoreProducts.filter(p => p.facebookListingId).length;
    // Huérfanos: Sin facebookListingId, estado ACTIVE y stock > 0
    const orphans = cachedWebStoreProducts.filter(p => {
      const isSold = p.status === "SOLD_OUT";
      const stockNum = typeof p.stock === "object" ? Number(p.stock?.integerValue ?? 0) : Number(p.stock ?? 1);
      return !p.facebookListingId && !isSold && p.status === "ACTIVE" && stockNum > 0;
    });

    if (summaryEl) {
      summaryEl.textContent = `${total} web · ${twins} gemelos`;
    }
    if (badgeOrphans) {
      badgeOrphans.textContent = `${orphans.length} sin publicar en FB`;
      badgeOrphans.style.background = orphans.length > 0 ? "rgba(16,185,129,0.2)" : "rgba(100,116,139,0.2)";
      badgeOrphans.style.color = orphans.length > 0 ? "#34d399" : "#94a3b8";
    }

    if (selectEl) {
      if (cachedWebStoreProducts.length === 0) {
        selectEl.innerHTML = `<option value="">No hay productos disponibles</option>`;
        renderTwinsHealthTrafficLight();
        return;
      }

      // Ordenar: Sin publicar en FB activos primero
      const sorted = [...cachedWebStoreProducts].sort((a, b) => {
        const aStock = typeof a.stock === "object" ? Number(a.stock?.integerValue ?? 0) : Number(a.stock ?? 1);
        const bStock = typeof b.stock === "object" ? Number(b.stock?.integerValue ?? 0) : Number(b.stock ?? 1);
        const aOrphan = !a.facebookListingId && a.status === "ACTIVE" && a.status !== "SOLD_OUT" && aStock > 0 ? 0 : 1;
        const bOrphan = !b.facebookListingId && b.status === "ACTIVE" && b.status !== "SOLD_OUT" && bStock > 0 ? 0 : 1;
        return aOrphan - bOrphan;
      });

      selectEl.innerHTML = sorted.map(p => {
        const stockNum = typeof p.stock === "object" ? Number(p.stock?.integerValue ?? 0) : Number(p.stock ?? 1);
        const isOrphan = !p.facebookListingId && p.status === "ACTIVE" && p.status !== "SOLD_OUT" && stockNum > 0;
        const price = p.priceNio ? `C$ ${p.priceNio}` : `$${p.priceUsd || 0}`;
        const prefix = isOrphan ? "⚡ [Sin publicar en FB] " : (p.facebookListingId ? "✓ [Gemelo FB] " : (p.status === "SOLD_OUT" || stockNum <= 0 ? "✕ [Agotado] " : "• "));
        return `<option value="${escapeHtml(p.id)}">${prefix}${escapeHtml(p.title)} (${price})</option>`;
      }).join("");
    }
    renderTwinsHealthTrafficLight();
    if (Array.isArray(activeScannedListings) && activeScannedListings.length > 0) {
      const prevCount = activeScannedListings.length;
      renderManualRelistListings(activeScannedListings);
      if (activeScannedListings.length !== prevCount) {
        chrome.storage?.local?.set({ lastScannedMarketplaceListings: activeScannedListings });
      }
    }
  });
}

// Botón: Publicar producto seleccionado en Facebook (1-Clic)
document.getElementById("btn-autopublish-web")?.addEventListener("click", () => {
  if (!requireExtensionPower()) return;
  const selectEl = document.getElementById("sel-web-product");
  const productId = selectEl ? selectEl.value : "";
  if (!productId) {
    log("⚠️ Selecciona un producto para publicar.");
    return;
  }
  const prod = cachedWebStoreProducts.find(p => p.id === productId);
  log(`🚀 Abriendo creador asistido para "${prod?.title || productId}"...`);
  chrome.runtime.sendMessage({ action: "OPEN_FB_CREATE_TAB", productId }, (res) => {
    if (res && res.success) {
      log("✓ Asistente de publicación abierto en Facebook.");
    }
  });
});

// Botón: Publicar todos los productos huérfanos en lote
document.getElementById("btn-batch-publish-orphans")?.addEventListener("click", () => {
  if (!requireExtensionPower()) return;
  const orphans = cachedWebStoreProducts.filter(p => {
    const isSold = p.status === "SOLD_OUT";
    const stockNum = typeof p.stock === "object" ? Number(p.stock?.integerValue ?? 0) : Number(p.stock ?? 1);
    return !p.facebookListingId && !isSold && p.status === "ACTIVE" && stockNum > 0;
  });
  if (orphans.length === 0) {
    log("✓ ¡Al día! Todos los productos activos de la tienda ya están en Facebook.");
    return;
  }
  const queue = orphans.map(p => ({
    productId: p.id,
    oldListingId: "",
    title: p.title,
    thumb: p.imageUrl || p.image || "",
    preferRealPhotos: false
  }));
  log(`🚀 Iniciando lote de publicación para ${queue.length} productos...`);
  chrome.runtime.sendMessage({ action: "START_BATCH_RELIST", queue }, (res) => {
    if (res && res.success) {
      log(`✓ Lote de ${queue.length} productos iniciado en segundo plano.`);
    }
  });
});

document.getElementById("btn-env-prod")?.addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "SET_SYNC_ENV", env: "PROD" }, () => {
    updateEnvUI("PROD");
    loadAndRenderCatalog();
    log("🟢 Entorno conmutado a PRODUCCIÓN (rewards_catalog).");
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]?.id) {
          chrome.tabs.sendMessage(tabs[0].id, { action: "ENV_CHANGED", env: "PROD", collection: "rewards_catalog" }).catch(() => {});
        }
      });
    } catch (e) {}
  });
});

document.getElementById("btn-env-dev")?.addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "SET_SYNC_ENV", env: "DEV" }, () => {
    updateEnvUI("DEV");
    loadAndRenderCatalog();
    log("🟡 Entorno conmutado a SANDBOX DEV (dev_rewards_catalog).");
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]?.id) {
          chrome.tabs.sendMessage(tabs[0].id, { action: "ENV_CHANGED", env: "DEV", collection: "dev_rewards_catalog" }).catch(() => {});
        }
      });
    } catch (e) {}
  });
});

/**
 * Envío resiliente de mensajes a la pestaña activa con auto-reconexión e inyección dinámica
 * Previene el error: 'Could not establish connection. Receiving end does not exist.'
 */
function sendTabMessageWithAutoReconnect(tabId, message, onResponse) {
  chrome.tabs.sendMessage(tabId, message, (res) => {
    const err = chrome.runtime.lastError;
    if (!err) {
      if (typeof onResponse === "function") onResponse(res);
      return;
    }

    const errMsg = err.message || "";
    const isDisconnected = errMsg.includes("Could not establish connection") || errMsg.includes("Receiving end does not exist");

    if (isDisconnected && chrome.scripting) {
      log("🔄 Reconectando extensión con Facebook...");
      chrome.scripting.executeScript({
        target: { tabId },
        files: ["content-script.js"]
      }, () => {
        const injectErr = chrome.runtime.lastError;
        if (injectErr) {
          log("⚠️ Pestaña desincronizada. Por favor recarga Facebook (F5) para activar la extensión.");
          return;
        }

        setTimeout(() => {
          chrome.tabs.sendMessage(tabId, message, (retryRes) => {
            const retryErr = chrome.runtime.lastError;
            if (retryErr) {
              log("⚠️ Conexión perdida. Recarga la pestaña de Facebook (F5) para activar la extensión.");
            } else {
              if (typeof onResponse === "function") onResponse(retryRes);
            }
          });
        }, 300);
      });
      return;
    }

    if (isDisconnected) {
      log("⚠️ Extensión actualizada. Recarga la pestaña de Facebook (F5) para reconectar.");
    } else {
      log(`⚠️ Aviso: ${errMsg}`);
    }
  });
}

// Botón: Enlazar Gemelos con Tienda Web (Anti-Duplicados)
document.getElementById("btn-link-twins")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  log("🔍 Buscando tus publicaciones en Facebook para enlazarlas con la web...");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("facebook.com/marketplace")) {
      sendTabMessageWithAutoReconnect(currentTab.id, { action: "LINK_TWINS" }, (res) => {
        log(res?.message || "✓ Enlace de gemelos completado con éxito.");
        setTimeout(loadAndRenderCatalog, 800);
      });
    } else {
      log("⚠️ Abre facebook.com/marketplace/you/selling para conectar tus productos.");
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

// Botón: Comprobar Precios y Vendidos (Auditoría)
document.getElementById("btn-audit")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  log("🔍 Revisando publicaciones en Facebook para detectar precios y ventas...");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("facebook.com/marketplace")) {
      sendTabMessageWithAutoReconnect(currentTab.id, { action: "AUDIT_LISTINGS" }, (res) => {
        log(res?.message || "✓ Auditoría finalizada correctamente.");
        setTimeout(loadAndRenderCatalog, 800);
      });
    } else {
      log("⚠️ Abre facebook.com/marketplace/you/selling para revisar tus productos.");
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

// Botón: Sincronizar Tienda en la Nube (Vercel)
document.getElementById("btn-cloud-sync")?.addEventListener("click", async () => {
  log("☁️ Conectando con los servidores en la nube de Vercel...");
  try {
    const stored = await chrome.storage?.local?.get?.(["targetCollection"]);
    const targetCol = stored?.targetCollection === "dev_rewards_catalog" ? "dev_rewards_catalog" : "rewards_catalog";
    const res = await fetch(`https://meltydeays-wired-club.vercel.app/api/sync-facebook?collection=${encodeURIComponent(targetCol)}`, { method: "POST" });
    const data = await res.json();
    if (data.success && data.report) {
      const up = data.report.updatedProducts?.length || 0;
      const sold = data.report.markedSoldProducts?.length || 0;
      log(`✓ Nube sincronizada: ${up} productos al día, ${sold} marcados como vendidos.`);
    } else {
      log(`✓ Nube verificada: ${data.error || "Catálogo sincronizado sin cambios pendientes."}`);
    }
  } catch (err) {
    log(`❌ Error al conectar con Vercel: ${err.message}`);
  }
});

// Variable de modo activo ('ai' | 'custom')
let currentGroupMode = "ai";

function updateModeUI(mode) {
  currentGroupMode = mode;
  const btnAi = document.getElementById("btn-mode-ai");
  const btnCustom = document.getElementById("btn-mode-custom");
  const statusEl = document.getElementById("mode-status-text");

  if (mode === "ai") {
    if (btnAi) {
      btnAi.style.background = "#7e22ce";
      btnAi.style.color = "#ffffff";
      btnAi.style.borderColor = "#a855f7";
      btnAi.style.fontWeight = "800";
    }
    if (btnCustom) {
      btnCustom.style.background = "#0f172a";
      btnCustom.style.color = "#94a3b8";
      btnCustom.style.borderColor = "#1e293b";
      btnCustom.style.fontWeight = "normal";
    }
    if (statusEl) {
      statusEl.innerHTML = `🎯 <strong>Modo IA Activo:</strong> Prioriza automáticamente ventas y negocios en Juigalpa y zonas cercanas (Chontales, Boaco, etc.).`;
      statusEl.style.borderLeftColor = "#a855f7";
    }
  } else {
    if (btnCustom) {
      btnCustom.style.background = "#059669";
      btnCustom.style.color = "#ffffff";
      btnCustom.style.borderColor = "#10b981";
      btnCustom.style.fontWeight = "800";
    }
    if (btnAi) {
      btnAi.style.background = "#0f172a";
      btnAi.style.color = "#94a3b8";
      btnAi.style.borderColor = "#1e293b";
      btnAi.style.fontWeight = "normal";
    }
    if (statusEl) {
      statusEl.innerHTML = `⭐ <strong>Modo Mis Fijos Activo:</strong> Marca las casillas de tus 12 grupos favoritos abajo y pulsa "Guardar Selección".`;
      statusEl.style.borderLeftColor = "#10b981";
    }
  }
}

// Cargar preferencias de auto-compartir en grupos y auto-relist
chrome.storage?.local?.get(["groupShareAuto", "selectedGroupNames", "groupSelectionMode", "scannedFacebookGroups", "relistAuto", "relistDays"], (data) => {
  const chkAuto = document.getElementById("chk-group-auto");
  const chkRelist = document.getElementById("chk-relist-auto");
  const numRelistDays = document.getElementById("num-relist-days");

  if (chkAuto && data?.groupShareAuto !== undefined) {
    chkAuto.checked = data.groupShareAuto;
  }
  if (chkRelist && data?.relistAuto !== undefined) {
    chkRelist.checked = data.relistAuto;
  }
  if (numRelistDays && data?.relistDays) {
    numRelistDays.value = data.relistDays;
  }

  const mode = data?.groupSelectionMode || "ai";
  updateModeUI(mode);

  const scanned = Array.isArray(data?.scannedFacebookGroups) ? data.scannedFacebookGroups : [];
  const selected = Array.isArray(data?.selectedGroupNames) ? data.selectedGroupNames : [];
  renderGroupsChecklist(scanned, selected, mode);
});

function scoreGroupRelevance(groupName) {
  const norm = (groupName || "").toLowerCase().trim();

  // 1. Detección de grupos opuestos / baja afinidad
  const isOpposite = /ropa|calzado|zapatos|vestidos|moda|belleza|cosm[eé]ticos|bienes ra[ií]ces|casas|terrenos|alquiler|autos|carros|motos|veh[ií]culos|animales|mascotas/.test(norm);
  if (isOpposite) {
    return { score: 10, badge: "⚪ Baja Afinidad", badgeColor: "#64748b" };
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
    if (isCommerce && isTechGaming) {
      return { score: 99, badge: "🔥 Juigalpa Tech", badgeColor: "#a855f7" }; // Morado
    }
    if (isCommerce) {
      return { score: 96, badge: "📍 Juigalpa Ventas", badgeColor: "#10b981" }; // Esmeralda
    }
    if (isTechGaming) {
      return { score: 94, badge: "⚡ Juigalpa Tech", badgeColor: "#8b5cf6" }; // Violeta
    }
    return { score: 90, badge: "📍 Juigalpa Local", badgeColor: "#059669" }; // Verde
  }

  // CATEGORÍA 2: LUGARES CERCANOS A JUIGALPA (Segunda Prioridad)
  if (isNearby) {
    if (isCommerce && isTechGaming) {
      return { score: 88, badge: "🏘️ Cercano Tech", badgeColor: "#3b82f6" }; // Azul brillante
    }
    if (isCommerce) {
      return { score: 85, badge: "🏘️ Cercano Ventas", badgeColor: "#0284c7" }; // Azul
    }
    if (isTechGaming) {
      return { score: 82, badge: "🏘️ Cercano Tech", badgeColor: "#06b6d4" }; // Cyan
    }
    return { score: 78, badge: "🏘️ Zona Cercana", badgeColor: "#0ea5e9" }; // Sky blue
  }

  // CATEGORÍA 3: GAMING Y TECH GENERAL (Nacional)
  if (isTechGaming) {
    if (isCommerce) {
      return { score: 68, badge: "⚡ Tech Ventas Nal", badgeColor: "#f59e0b" }; // Ámbar
    }
    return { score: 62, badge: "⚡ Gaming/PC Nal", badgeColor: "#d97706" }; // Naranja
  }

  // CATEGORÍA 4: VENTAS GENERALES (Nacional / Managua)
  if (isCommerce) {
    return { score: 52, badge: "🏷️ Ventas Nal", badgeColor: "#64748b" }; // Slate
  }

  return { score: 40, badge: "🏷️ General", badgeColor: "#475569" };
}

function renderGroupsChecklist(groups, selected = [], mode = currentGroupMode) {
  const container = document.getElementById("groups-checklist-container");
  const labelCount = document.getElementById("lbl-groups-selected");
  if (!container) return;

  if (!groups || groups.length === 0) {
    container.innerHTML = `<div style="color: #64748b; font-size: 10px; text-align: center; padding: 6px;">Escribe un grupo arriba o pulsa "Escanear" con Facebook abierto.</div>`;
    if (labelCount) labelCount.textContent = `0 / 12 seleccionados`;
    return;
  }

  // Ordenar grupos por puntuación de relevancia IA descendente
  const scoredGroups = groups.map(g => ({
    name: g,
    ai: scoreGroupRelevance(g)
  })).sort((a, b) => b.ai.score - a.ai.score);

  container.innerHTML = "";
  let checkedCount = 0;

  scoredGroups.forEach(({ name: grp, ai }, idx) => {
    // Si estamos en modo IA y selected está vacío, se seleccionan los 12 primeros.
    // Si estamos en modo custom, SOLO se seleccionan los que estén en selected.
    const isChecked = mode === "ai"
      ? (selected.length > 0 ? selected.includes(grp) : idx < 12)
      : selected.includes(grp);

    if (isChecked) checkedCount++;

    const row = document.createElement("div");
    row.style.cssText = "display: flex; align-items: center; justify-content: space-between; gap: 4px; font-size: 10.5px; color: #f1f5f9; padding: 3px 0; border-bottom: 1px solid rgba(51, 65, 85, 0.4);";
    const safeGrp = escapeHtml(grp);
    row.innerHTML = `
      <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; flex: 1; overflow: hidden;">
        <input type="checkbox" class="chk-fb-group-item" value="${safeGrp}" ${isChecked ? "checked" : ""}>
        <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 145px;" title="${safeGrp}">🏷️ ${safeGrp}</span>
      </label>
      <div style="display: flex; align-items: center; gap: 4px;">
        <span style="font-size: 9px; padding: 1px 4px; border-radius: 3px; font-weight: 700; background: ${ai.badgeColor}22; color: ${ai.badgeColor}; border: 1px solid ${ai.badgeColor}44;" title="Relevancia IA: ${ai.score}%">
          ${ai.badge}
        </span>
        <button type="button" class="btn-remove-group" data-group="${safeGrp}" style="background: none; border: none; color: #64748b; cursor: pointer; padding: 0 4px; font-size: 11px; line-height: 1;" title="Quitar de la lista">✕</button>
      </div>
    `;
    container.appendChild(row);
  });

  function formatGroupCountText(count) {
    if (count === 12) return "12 / 12 (Óptimo)";
    if (count === 0) return "0 / 12 seleccionados";
    return `${count} / 12 seleccionados`;
  }

  if (labelCount) labelCount.textContent = formatGroupCountText(checkedCount);

  container.querySelectorAll(".chk-fb-group-item").forEach(chk => {
    chk.addEventListener("change", () => {
      const allChecked = container.querySelectorAll(".chk-fb-group-item:checked");
      if (allChecked.length > 20) {
        chk.checked = false;
        alert("Facebook permite un máximo de 20 grupos a la vez.");
        return;
      }
      if (labelCount) labelCount.textContent = formatGroupCountText(allChecked.length);
    });
  });

  container.querySelectorAll(".btn-remove-group").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const targetGroup = btn.getAttribute("data-group");
      chrome.storage?.local?.get(["scannedFacebookGroups", "selectedGroupNames"], (d) => {
        const newScanned = (d?.scannedFacebookGroups || []).filter(g => g !== targetGroup);
        const newSelected = (d?.selectedGroupNames || []).filter(g => g !== targetGroup);
        chrome.storage.local.set({
          scannedFacebookGroups: newScanned,
          selectedGroupNames: newSelected
        }, () => {
          renderGroupsChecklist(newScanned, newSelected, currentGroupMode);
        });
      });
    });
  });
}

// Escuchar actualizaciones de grupos, lote activo y reporte de gemelos en segundo plano
chrome.storage?.onChanged?.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.scannedFacebookGroups) {
    chrome.storage.local.get(["selectedGroupNames"], (d) => {
      renderGroupsChecklist(changes.scannedFacebookGroups.newValue || [], d?.selectedGroupNames || [], currentGroupMode);
      log(`✓ Se actualizaron ${(changes.scannedFacebookGroups.newValue || []).length} grupos desde Facebook.`);
    });
  }
  if (changes.activeRelistBatch) {
    renderBatchProgress(changes.activeRelistBatch.newValue);
  }
  if (changes.lastTwinSyncReport) {
    renderTwinSyncReport(changes.lastTwinSyncReport.newValue);
  }
});

// Añadir grupo manualmente
function handleAddManualGroup() {
  const input = document.getElementById("txt-add-group");
  const rawValue = (input?.value || "").trim();
  if (!rawValue) return;

  // Permitir agregar varios separados por coma
  const names = rawValue.split(",").map(n => n.trim()).filter(Boolean);
  if (names.length === 0) return;

  chrome.storage?.local?.get(["scannedFacebookGroups", "selectedGroupNames"], (d) => {
    const scanned = Array.isArray(d?.scannedFacebookGroups) ? d.scannedFacebookGroups : [];
    const selected = Array.isArray(d?.selectedGroupNames) ? d.selectedGroupNames : [];

    const newScanned = Array.from(new Set([...scanned, ...names]));
    const newSelected = Array.from(new Set([...selected, ...names]));

    chrome.storage.local.set({
      scannedFacebookGroups: newScanned,
      selectedGroupNames: newSelected
    }, () => {
      renderGroupsChecklist(newScanned, newSelected, currentGroupMode);
      if (input) input.value = "";
      log(`✓ ${names.length} grupo(s) añadido(s) a tu lista.`);
    });
  });
}

document.getElementById("btn-add-group")?.addEventListener("click", handleAddManualGroup);
document.getElementById("txt-add-group")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    handleAddManualGroup();
  }
});

// Selector de Pestaña: Recomendar IA
document.getElementById("btn-mode-ai")?.addEventListener("click", () => {
  updateModeUI("ai");
  chrome.storage?.local?.get(["scannedFacebookGroups"], (d) => {
    const scanned = Array.isArray(d?.scannedFacebookGroups) ? d.scannedFacebookGroups : [];
    if (scanned.length === 0) {
      log("Aviso: Primero escanea o añade grupos a tu lista.");
      return;
    }
    const scored = scanned.map(g => ({ name: g, score: scoreGroupRelevance(g).score }))
      .sort((a, b) => b.score - a.score);
    const top12 = scored.slice(0, 12).map(s => s.name);

    chrome.storage.local.set({
      groupSelectionMode: "ai",
      selectedGroupNames: top12
    }, () => {
      renderGroupsChecklist(scanned, top12, "ai");
      log(`✓ Modo IA: Priorizados 12 grupos de ventas en Juigalpa y zonas cercanas.`);
    });
  });
});

// Selector de Pestaña: Mis Fijos
document.getElementById("btn-mode-custom")?.addEventListener("click", () => {
  updateModeUI("custom");
  chrome.storage?.local?.get(["scannedFacebookGroups", "selectedGroupNames"], (d) => {
    const scanned = Array.isArray(d?.scannedFacebookGroups) ? d.scannedFacebookGroups : [];
    const selected = Array.isArray(d?.selectedGroupNames) ? d.selectedGroupNames : [];
    chrome.storage.local.set({ groupSelectionMode: "custom" }, () => {
      renderGroupsChecklist(scanned, selected, "custom");
      log(`✓ Modo 'Mis Fijos' activado: ${selected.length} grupos guardados seleccionados.`);
    });
  });
});

// Limpiar todas las casillas para elegir desde cero
document.getElementById("btn-clear-selection")?.addEventListener("click", () => {
  updateModeUI("custom");
  const container = document.getElementById("groups-checklist-container");
  const labelCount = document.getElementById("lbl-groups-selected");
  container?.querySelectorAll(".chk-fb-group-item").forEach(chk => {
    chk.checked = false;
  });
  if (labelCount) labelCount.textContent = `0 / 12 seleccionados`;
  chrome.storage?.local?.set({ groupSelectionMode: "custom", selectedGroupNames: [] }, () => {
    log("Casillas desmarcadas. Selecciona manualmente tus grupos y pulsa 'Guardar'.");
  });
});

// Guardar preferencias de grupos fijos
document.getElementById("btn-save-group-settings")?.addEventListener("click", () => {
  const chkAuto = document.getElementById("chk-group-auto");
  const container = document.getElementById("groups-checklist-container");
  const selected = [];
  container?.querySelectorAll(".chk-fb-group-item:checked").forEach(chk => {
    selected.push(chk.value);
  });

  const groupShareAuto = chkAuto ? chkAuto.checked : true;

  updateModeUI("custom");
  chrome.storage?.local?.set({
    groupShareAuto,
    selectedGroupNames: selected,
    groupSelectionMode: "custom",
    groupShareCount: selected.length || 12
  }, () => {
    const labelCount = document.getElementById("lbl-groups-selected");
    if (labelCount) labelCount.textContent = selected.length === 12 ? "12 / 12 (Óptimo)" : `${selected.length} / 12 seleccionados`;
    log(`✓ ${selected.length} grupo(s) guardado(s) exitosamente como 'Mis Fijos'.`);
  });
});

// Escanear grupos desde Facebook con detección multiruta
document.getElementById("btn-scan-groups")?.addEventListener("click", async () => {
  log("🔍 Buscando grupos a los que perteneces en Facebook...");
  try {
    const fbTabs = await chrome.tabs.query({ url: "*://*.facebook.com/*" });
    if (fbTabs.length > 0) {
      const activeFbTab = fbTabs.find(t => t.active) || fbTabs[0];
      sendTabMessageWithAutoReconnect(activeFbTab.id, { action: "SCAN_MY_GROUPS" }, (res) => {
        if (res && res.groups && res.groups.length > 0) {
          chrome.storage?.local?.get(["selectedGroupNames"], (d) => {
            renderGroupsChecklist(res.groups, d?.selectedGroupNames || []);
            log(`✓ ${res.groups.length} grupos detectados listos para organizar.`);
          });
        } else {
          // Si la pestaña actual no tiene grupos en el DOM visible, llevarla a /groups/joins/
          log("Abriendo 'Tus grupos' en Facebook para escanearlos automáticamente...");
          chrome.tabs.update(activeFbTab.id, { url: "https://www.facebook.com/groups/joins/", active: true });
        }
      });
    } else {
      log("Abriendo Facebook para cargar tu lista de grupos...");
      chrome.tabs.create({ url: "https://www.facebook.com/groups/joins/", active: true });
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

// Guardar y ejecutar auto-relist (solo disparo manual, nunca automático en segundo plano)
document.getElementById("btn-run-relist-now")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  const numDays = document.getElementById("num-relist-days");
  const relistDays = parseInt(numDays?.value, 10) || 7;
  const relistAuto = false;

  chrome.storage?.local?.set({ relistDays, relistAuto }, () => {
    log(`🔍 Buscando publicaciones con más de ${relistDays} días sin venderse para renovar...`);
  });

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("facebook.com")) {
      sendTabMessageWithAutoReconnect(currentTab.id, { action: "RUN_AUTO_RELIST", maxDays: relistDays }, (res) => {
        log(`✓ Ciclo de re-publicación con fotos HD y copy IA iniciado.`);
      });
    } else {
      log("Iniciando ciclo de re-publicación en segundo plano...");
      chrome.runtime.sendMessage({ action: "CHECK_AUTORELIST_NOW", maxDays: relistDays }, (res) => {
        if (chrome.runtime.lastError) {
          log(`⚠️ Aviso: ${chrome.runtime.lastError.message}`);
          return;
        }
        log(res?.message || "✓ Comando de re-publicación enviado.");
      });
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

// Disparar compartir en grupos inmediatamente
document.getElementById("btn-share-groups-now")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  log("🔍 Buscando la pantalla de compartir grupos en Facebook...");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("facebook.com/marketplace")) {
      chrome.storage?.local?.get(["selectedGroupNames", "groupSelectionMode"], (d) => {
        const mode = d?.groupSelectionMode || currentGroupMode || "ai";
        const selected = Array.isArray(d?.selectedGroupNames) ? d.selectedGroupNames : [];
        sendTabMessageWithAutoReconnect(currentTab.id, {
          action: "AUTO_SHARE_GROUPS",
          mode: mode,
          targetCount: selected.length > 0 ? selected.length : 12,
          selectedNames: selected
        }, (res) => {
          if (res && res.success) {
            log(`✓ ${res.count || 12} grupos marcados y compartidos con éxito.`);
          } else {
            log(`⚠️ Aviso: ${res?.error || "Asegúrate de estar en el paso de compartir grupos en Facebook."}`);
          }
        });
      });
    } else {
      log("⚠️ Abre Facebook Marketplace donde esté la publicación o grupos.");
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

/**
 * =======================================================================
 * MOTOR DE RENOVACIÓN MANUAL DE PUBLICACIONES SELECCIONADAS CON IA
 * =======================================================================
 */

let activeScannedListings = [];
let activeRelistFilter = "all";

export function isRelistEligibleItem(item) {
  if (!item || typeof item !== "object") return false;
  const statusRaw = String(item.listingStatus || item.status || "").trim().toLowerCase();
  if (
    statusRaw === "agotado" ||
    statusRaw === "agotada" ||
    statusRaw === "vendido" ||
    statusRaw === "vendida" ||
    statusRaw === "pendiente" ||
    statusRaw === "borrador" ||
    statusRaw === "caducado" ||
    statusRaw === "caducada" ||
    statusRaw === "sold" ||
    statusRaw === "sold_out" ||
    statusRaw === "out of stock" ||
    statusRaw === "pending" ||
    statusRaw === "draft" ||
    statusRaw === "expired" ||
    /agotad|vendid|pendient|borrador|caducad|sold_out|out of stock|\bsold\b|\bpending\b|\bdraft\b/i.test(statusRaw)
  ) {
    return false;
  }
  if (item.twinStatus === "SOLD_OUT") return false;
  if (item.twinStock !== undefined && item.twinStock !== null && String(item.twinStock).trim() !== "") {
    const twinStockNum = Number(item.twinStock);
    if (Number.isFinite(twinStockNum) && twinStockNum <= 0) return false;
  }
  if (item.stock !== undefined && item.stock !== null && String(item.stock).trim() !== "") {
    const rawStock = typeof item.stock === "object" ? item.stock?.integerValue : item.stock;
    if (rawStock !== undefined && rawStock !== null && String(rawStock).trim() !== "") {
      const stockNum = Number(rawStock);
      if (Number.isFinite(stockNum) && stockNum <= 0) return false;
    }
  }
  if (item.priceLine && /agotad|vendid|pendient/i.test(String(item.priceLine))) return false;
  if (item.textContent && /marcar como disponible|mark as available/i.test(String(item.textContent))) return false;
  return true;
}

export function filterRelistItems(listings, filterKey = "all") {
  if (!Array.isArray(listings)) return [];
  const eligible = listings.filter(isRelistEligibleItem);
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

function renderTwinSyncReport(report) {
  const banner = document.getElementById("twin-sync-report-banner");
  const textEl = document.getElementById("twin-sync-report-text");
  const retryBtn = document.getElementById("btn-retry-pending-twins");
  if (!banner || !textEl) return;

  if (!report || !report.totalCount) {
    banner.style.display = "none";
    return;
  }
  const failedCount = Array.isArray(report.failedItems) ? report.failedItems.length : 0;
  textEl.textContent = failedCount > 0
    ? `⚠️ ${report.linkedCount}/${report.totalCount} gemelos vinculados (${failedCount} por reintentar)`
    : `✓ ${report.linkedCount}/${report.totalCount} gemelos vinculados`;
  if (retryBtn) {
    retryBtn.style.display = failedCount > 0 ? "inline-flex" : "none";
  }
  banner.style.display = "flex";
}

function renderTwinsHealthTrafficLight() {
  const syncedEl = document.getElementById("count-twins-synced");
  const webOnlyEl = document.getElementById("count-twins-web-only");
  const fbOnlyEl = document.getElementById("count-twins-fb-only");
  const listEl = document.getElementById("fb-unlinked-list");

  const synced = cachedWebStoreProducts.filter(p => p.facebookListingId);
  const webOnly = cachedWebStoreProducts.filter(p => {
    const isSold = p.status === "SOLD_OUT";
    const stockNum = typeof p.stock === "object" ? Number(p.stock?.integerValue ?? 0) : Number(p.stock ?? 1);
    return !p.facebookListingId && !isSold && p.status === "ACTIVE" && stockNum > 0;
  });
  const linkedFbIds = new Set(
    cachedWebStoreProducts
      .map(p => (p && p.facebookListingId ? String(p.facebookListingId) : ""))
      .filter(Boolean)
  );
  const fbOnly = activeScannedListings.filter(l => {
    if (!l) return false;
    if (l.twinId || l.isTwinLinked) return false;
    if (l.fbListingId && linkedFbIds.has(String(l.fbListingId))) return false;
    return true;
  });

  if (syncedEl) syncedEl.textContent = String(synced.length);
  if (webOnlyEl) webOnlyEl.textContent = String(webOnly.length);
  if (fbOnlyEl) fbOnlyEl.textContent = String(fbOnly.length);

  if (!listEl) return;
  if (activeScannedListings.length === 0) {
    listEl.innerHTML = `<div class="empty-state">Escanea tus publicaciones en FB para ver enlaces pendientes.</div>`;
    return;
  }
  if (fbOnly.length === 0) {
    listEl.innerHTML = `<div class="empty-state" style="color: #34d399;">✓ Todos los anuncios escaneados en FB tienen gemelo web.</div>`;
    return;
  }

  const webOptions = webOnly.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)}</option>`).join("");

  listEl.innerHTML = fbOnly.map((item, idx) => `
    <div style="display: flex; flex-direction: column; gap: 3px; background: #090d16; border: 1px solid #1e293b; border-radius: 5px; padding: 5px;">
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 4px;">
        <span style="font-size: 9px; font-weight: 700; color: #fca5a5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(item.fbTitle)}">🔴 ${escapeHtml(item.fbTitle)}</span>
        <span style="font-size: 8px; color: #64748b; flex-shrink: 0;">#${escapeHtml(item.fbListingId || "N/A")}</span>
      </div>
      ${webOnly.length > 0 && item.fbListingId ? `
        <div style="display: flex; gap: 4px;">
          <select class="custom-select sel-manual-twin-target" data-fb-idx="${idx}" style="flex: 1; padding: 3px 5px; font-size: 8.5px;">
            <option value="">Selecciona producto 🟡 Solo en Web...</option>
            ${webOptions}
          </select>
          <button type="button" class="btn btn-purple btn-manual-link-twin" data-fb-idx="${idx}" data-fb-id="${escapeHtml(item.fbListingId)}" style="padding: 3px 6px; font-size: 8.5px; flex-shrink: 0;">🔗 Enlazar</button>
        </div>
      ` : `<span style="font-size: 8px; color: #64748b;">${!item.fbListingId ? "Sin ID FB visible (abre la tarjeta o escanea en /selling)" : "No hay productos 🟡 Solo en Web disponibles"}</span>`}
    </div>
  `).join("");

  listEl.querySelectorAll(".btn-manual-link-twin").forEach(btn => {
    btn.addEventListener("click", () => {
      if (!requireExtensionPower()) return;
      const fbIdx = parseInt(btn.dataset.fbIdx, 10);
      const fbListingId = btn.dataset.fbId;
      const select = listEl.querySelector(`.sel-manual-twin-target[data-fb-idx="${fbIdx}"]`);
      const productId = select?.value;
      if (!productId || !fbListingId) {
        log("⚠️ Selecciona un producto de la web para enlazarlo.");
        return;
      }
      btn.disabled = true;
      chrome.runtime?.sendMessage?.({
        action: "LINK_PRODUCT_TO_FB",
        productId,
        fbListingId,
        fbUrl: `https://www.facebook.com/marketplace/item/${fbListingId}/`
      }, (res) => {
        btn.disabled = false;
        if (res && res.success) {
          const item = fbOnly[fbIdx];
          if (item) {
            item.twinId = productId;
            item.isTwinLinked = true;
          }
          const webProd = cachedWebStoreProducts.find(p => String(p.id) === String(productId));
          if (webProd) webProd.facebookListingId = fbListingId;
          chrome.storage?.local?.set({ lastScannedMarketplaceListings: activeScannedListings });
          log(`✓ Enlace manual 1-a-1 guardado (#${fbListingId}).`);
          loadAndRenderCatalog();
          renderManualRelistListings(activeScannedListings);
        } else {
          log(`⚠️ Error en enlace manual: ${res?.error || "Desconocido"}`);
        }
      });
    });
  });
}

function updateManualRelistCounter() {
  const container = document.getElementById("manual-relist-container");
  const lbl = document.getElementById("lbl-relist-selected-count");
  if (!container || !lbl) return;
  const checked = container.querySelectorAll(".chk-relist-item:checked").length;
  lbl.textContent = `${checked} seleccionada(s) para renovar`;
}

function renderManualRelistListings(listings) {
  const container = document.getElementById("manual-relist-container");
  const webById = new Map();
  const webByFbId = new Map();
  if (Array.isArray(cachedWebStoreProducts)) {
    for (const p of cachedWebStoreProducts) {
      if (p?.id) webById.set(String(p.id), p);
      if (p?.facebookListingId) webByFbId.set(String(p.facebookListingId), p);
    }
  }
  const syncedListings = (Array.isArray(listings) ? listings : []).map(item => {
    if (!item || typeof item !== "object") return item;
    const findBestTwinByTitle = () => {
      let best = null;
      let bestScore = 0;
      for (const p of cachedWebStoreProducts) {
        if (!p) continue;
        const score = computeProductMatchScore(p.title || "", item.fbTitle || "");
        if (score >= 0.70 && score > bestScore) {
          bestScore = score;
          best = p;
        }
      }
      return best;
    };
    const twin = (item.twinId && webById.get(String(item.twinId))) ||
                 (item.fbListingId && webByFbId.get(String(item.fbListingId))) ||
                 findBestTwinByTitle() ||
                 null;
    if (!twin) return item;
    const twinStock = twin.stock !== undefined && twin.stock !== null
      ? (typeof twin.stock === "object" ? Number(twin.stock?.integerValue) : Number(twin.stock))
      : item.twinStock;
    let resolvedDays = item.daysElapsed;
    if ((resolvedDays === null || resolvedDays === undefined) && twin.lastRelistedAt && twin.syncSource !== "twin_matcher") {
      const relistMs = new Date(twin.lastRelistedAt).getTime();
      if (Number.isFinite(relistMs) && relistMs > 0) {
        const nowD = new Date();
        const pubD = new Date(relistMs);
        resolvedDays = Math.max(0, Math.floor((Date.UTC(nowD.getFullYear(), nowD.getMonth(), nowD.getDate()) - Date.UTC(pubD.getFullYear(), pubD.getMonth(), pubD.getDate())) / 86400000));
      }
    }
    const isTwinCombo = Boolean(twin.rewardType === "COMBO" || (Array.isArray(twin.comboData?.items) && twin.comboData.items.length >= 2));
    return {
      ...item,
      twinId: item.twinId || twin.id || null,
      isTwinLinked: true,
      twinIsCombo: item.twinIsCombo || isTwinCombo,
      daysElapsed: resolvedDays !== undefined ? resolvedDays : null,
      twinStatus: twin.status || item.twinStatus || null,
      twinStock: Number.isFinite(twinStock) ? twinStock : item.twinStock
    };
  });
  const eligibleListings = syncedListings.filter(isRelistEligibleItem);
  if (activeRelistFilter === "sold_out") activeRelistFilter = "all";
  if (!container) {
    activeScannedListings = eligibleListings;
    return;
  }

  activeScannedListings = eligibleListings;
  checkStaleListingsWarning(activeScannedListings);
  renderTwinsHealthTrafficLight();

  if (activeScannedListings.length === 0) {
    container.innerHTML = `
      <div style="color: #64748b; font-size: 9.5px; text-align: center; padding: 10px; line-height: 1.4;">
        No se detectaron publicaciones disponibles en stock en pantalla.<br>
        <span style="color: #38bdf8;">Abre tu panel de ventas (/marketplace/you/selling) y pulsa "Escanear en FB".</span>
      </div>
    `;
    updateManualRelistCounter();
    return;
  }

  const filteredListings = filterRelistItems(activeScannedListings, activeRelistFilter);
  if (filteredListings.length === 0) {
    container.innerHTML = `
      <div style="color: #94a3b8; font-size: 9px; text-align: center; padding: 10px;">
        Ninguna publicación coincide con el filtro activo.
      </div>
    `;
    updateManualRelistCounter();
    return;
  }

  // Preservar casillas que el usuario haya desmarcado manualmente
  const previouslyUnchecked = new Set();
  container.querySelectorAll(".chk-relist-item:not(:checked)").forEach(chk => {
    previouslyUnchecked.add(parseInt(chk.dataset.idx, 10));
  });

  const chkPreferReal = document.getElementById("chk-prefer-real-photos");
  const selPhotoSource = document.getElementById("sel-relist-photo-source");
  const preferWebHd = selPhotoSource
    ? selPhotoSource.value === "web_hd"
    : (chkPreferReal ? chkPreferReal.checked : true);

  container.innerHTML = filteredListings.map((item) => {
    const idx = activeScannedListings.indexOf(item);
    const isLinked = Boolean(item.twinId || item.isTwinLinked);
    const displayPrice = item.priceLine || (item.twinPriceNio ? `C$ ${item.twinPriceNio}` : "-");
    // Prioridad a la imagen del catálogo web oficial en HD
    const thumbUrl = preferWebHd 
      ? (item.webThumb || item.thumb || item.fbThumb || "") 
      : (item.fbThumb || item.thumb || item.webThumb || "");
    const isChecked = !previouslyUnchecked.has(idx);
    const daysText = item.daysElapsed !== null && item.daysElapsed !== undefined ? `${item.daysElapsed}d` : "?";
    const clicksText = `${item.clicksCount ?? 0} clics`;

    return `
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; background: #090d16; border: 1px solid #1e293b; border-radius: 4px; padding: 4px 6px;">
        <div style="display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1;">
          <input type="checkbox" id="chk-relist-${idx}" class="chk-relist-item" data-idx="${idx}" ${isChecked ? "checked" : ""} style="accent-color: #0284c7; cursor: pointer; transform: scale(1.05);" />
          <div style="width: 28px; height: 28px; border-radius: 4px; overflow: hidden; background: #020617; border: 1px solid #334155; flex-shrink: 0; display: flex; align-items: center; justify-content: center; position: relative;">
            ${thumbUrl ? `
              <img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.fbTitle)}" referrerpolicy="no-referrer" class="relist-thumb-img" style="width: 100%; height: 100%; object-fit: cover;" />
              <span class="relist-thumb-fallback" style="display: none; font-size: 11px;">📦</span>
            ` : `<span style="font-size: 11px;">📦</span>`}
          </div>
          <div style="min-width: 0; flex: 1;">
            <div style="font-size: 10px; font-weight: 700; color: #f1f5f9; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(item.fbTitle)}">
              ${escapeHtml(item.fbTitle || 'Publicación sin título')}
            </div>
            <div style="display: flex; align-items: center; gap: 4px; font-size: 8.5px; margin-top: 1px; flex-wrap: wrap;">
              <span style="color: #38bdf8; font-family: monospace; font-weight: 700;">${escapeHtml(displayPrice)}</span>
              <span style="font-size: 8px; background: rgba(30,41,59,0.8); color: #cbd5e1; padding: 0 4px; border-radius: 3px;">🕒 ${daysText} · 👁 ${clicksText} · ${isLinked ? '✓ Gemelo' : '⚠️ Solo FB'}</span>
              ${item.twinIsCombo ? `<span style="font-size: 8px; background: rgba(245,158,11,0.2); color: #fbbf24; padding: 0 4px; border-radius: 3px; border: 1px solid rgba(245,158,11,0.4);">✦ COMBO</span>` : ''}
              ${item.isDuplicateRejected ? `<span style="font-size: 8px; background: rgba(239,68,68,0.2); color: #fca5a5; padding: 0 4px; border-radius: 3px; border: 1px solid rgba(239,68,68,0.4);">⚠️ Duplicado</span>` : ''}
            </div>
          </div>
        </div>
        <button type="button" class="btn-delete-listing" data-idx="${idx}" style="background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.35); color: #f87171; border-radius: 4px; padding: 2px 6px; font-size: 8.5px; cursor: pointer; flex-shrink: 0;" title="Eliminar esta publicación en Facebook">
          🗑️
        </button>
      </div>
    `;
  }).join("");

  container.querySelectorAll(".relist-thumb-img").forEach(img => {
    img.addEventListener("error", () => {
      img.style.display = "none";
      const fallback = img.nextElementSibling;
      if (fallback) fallback.style.display = "inline";
    });
  });

  container.querySelectorAll(".chk-relist-item").forEach(chk => {
    chk.addEventListener("change", updateManualRelistCounter);
  });

  container.querySelectorAll(".btn-delete-listing").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.idx, 10);
      const item = activeScannedListings[idx];
      if (!item) return;

      if (!confirm(`¿Eliminar en Facebook Marketplace la publicación "${item.fbTitle}"?`)) return;

      log(`🗑️ Eliminando en Facebook: "${item.fbTitle}"...`);
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs[0];
      if (currentTab && currentTab.id) {
        sendTabMessageWithAutoReconnect(currentTab.id, {
          action: "DELETE_LISTING_BY_ID_OR_TITLE",
          targetId: item.fbListingId || "",
          targetTitle: item.fbTitle || ""
        }, (res) => {
          if (res && res.success) {
            log(`✓ Eliminada en Facebook: "${item.fbTitle}".`);
            activeScannedListings.splice(idx, 1);
            renderManualRelistListings(activeScannedListings);
          } else {
            log(`⚠️ Error al eliminar: ${res?.error || "Desconocido"}`);
          }
        });
      }
    });
  });

  updateManualRelistCounter();
}

// Filtros rápidos 1-clic en pestaña Renovar
document.querySelectorAll("#relist-filter-pills .filter-pill-btn")?.forEach(btn => {
  btn.addEventListener("click", () => {
    activeRelistFilter = btn.dataset.filter || "all";
    document.querySelectorAll("#relist-filter-pills .filter-pill-btn").forEach(b => {
      b.classList.toggle("active", b === btn);
    });
    renderManualRelistListings(activeScannedListings);
  });
});

// Botón: Exportar publicaciones visibles a la Web (movido del widget flotante)
document.getElementById("btn-popup-export-web")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  log("⚡ Exportando publicaciones visibles en Marketplace hacia la web...");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("facebook.com/marketplace")) {
      sendTabMessageWithAutoReconnect(currentTab.id, { action: "EXPORT_LISTINGS_TO_WEB_FROM_PAGE" }, (res) => {
        log(res?.message || "✓ Exportación enviada a la tienda web.");
      });
    } else {
      log("⚠️ Abre facebook.com/marketplace para exportar tus publicaciones.");
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

// Botón: Reintentar vinculación de gemelos pendientes
document.getElementById("btn-retry-pending-twins")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  log("🔄 Reintentando vinculación de gemelos pendientes...");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("facebook.com/marketplace/you/selling")) {
      sendTabMessageWithAutoReconnect(currentTab.id, { action: "RETRY_PENDING_TWIN_LINKS" }, (res) => {
        if (res?.report) renderTwinSyncReport(res.report);
        loadAndRenderCatalog();
        log("✓ Reintento de vinculación ejecutado.");
      });
    } else {
      log("⚠️ Abre /marketplace/you/selling para reintentar la vinculación.");
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

// Botón: Escanear publicaciones en pantalla de Facebook
document.getElementById("btn-scan-relist-listings")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  log("🔍 Escaneando tus publicaciones en Facebook Marketplace...");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("facebook.com")) {
      sendTabMessageWithAutoReconnect(currentTab.id, { action: "SCAN_MY_LISTINGS" }, (res) => {
        if (res && res.success && Array.isArray(res.listings)) {
          const eligibleListings = res.listings.filter(isRelistEligibleItem);
          renderManualRelistListings(eligibleListings);
          chrome.storage?.local?.set({ lastScannedMarketplaceListings: eligibleListings });
          if (eligibleListings.length > 0) {
            log(`✓ ${eligibleListings.length} publicaciones disponibles en stock listas para renovar.`);
          } else if (res.listings.length > 0) {
            log("⚠️ Solo se detectaron publicaciones agotadas, vendidas o pendientes (excluidas de Re-publicar).");
          } else if (!currentTab.url.includes("/marketplace/you/selling")) {
            log("Abriendo 'Tus publicaciones' en Facebook (/marketplace/you/selling)...");
            chrome.tabs.update(currentTab.id, { url: "https://www.facebook.com/marketplace/you/selling", active: true });
          } else {
            log("⚠️ No se detectaron productos disponibles en pantalla. Baja un poco en la página y vuelve a pulsar Escanear.");
          }
        } else {
          // Si no está en /marketplace/you/selling, ofrecer redirigir
          if (!currentTab.url.includes("/marketplace/you/selling")) {
            log("Abriendo 'Tus publicaciones' en Facebook (/marketplace/you/selling)...");
            chrome.tabs.update(currentTab.id, { url: "https://www.facebook.com/marketplace/you/selling", active: true });
          } else {
            log("⚠️ No se detectaron productos en pantalla. Baja un poco en la página y vuelve a pulsar Escanear.");
          }
        }
      });
    } else {
      log("Abriendo tus publicaciones en Facebook...");
      chrome.tabs.create({ url: "https://www.facebook.com/marketplace/you/selling", active: true });
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

// Botones Marcar Todas / Ninguna
document.getElementById("btn-relist-select-all")?.addEventListener("click", () => {
  const container = document.getElementById("manual-relist-container");
  container?.querySelectorAll(".chk-relist-item").forEach(c => { c.checked = true; });
  updateManualRelistCounter();
});

document.getElementById("btn-relist-select-none")?.addEventListener("click", () => {
  const container = document.getElementById("manual-relist-container");
  container?.querySelectorAll(".chk-relist-item").forEach(c => { c.checked = false; });
  updateManualRelistCounter();
});

// Botón: Ejecutar renovación manual de las publicaciones seleccionadas
document.getElementById("btn-execute-manual-relist")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  const container = document.getElementById("manual-relist-container");
  if (!container) return;

  const checkedBoxes = Array.from(container.querySelectorAll(".chk-relist-item:checked"));
  if (checkedBoxes.length === 0) {
    log("⚠️ Selecciona al menos una publicación para renovar con IA.");
    return;
  }

  const selectedItems = checkedBoxes.map(chk => {
    const idx = parseInt(chk.dataset.idx, 10);
    return activeScannedListings[idx];
  }).filter(item => item && isRelistEligibleItem(item));

  const chkPreferReal = document.getElementById("chk-prefer-real-photos");
  const selPhotoSource = document.getElementById("sel-relist-photo-source");
  const preferWebHd = selPhotoSource
    ? selPhotoSource.value === "web_hd"
    : (chkPreferReal ? chkPreferReal.checked : true);

  const queue = selectedItems.map(item => {
    const targetId = item.twinId || (item.fbListingId ? `fb_${item.fbListingId}` : null);
    const cleanPriceDigits = item.priceLine ? item.priceLine.replace(/[^0-9]/g, "") : "";
    const chosenThumb = preferWebHd
      ? (item.webThumb || item.thumb || item.fbThumb || "")
      : (item.fbThumb || item.thumb || item.webThumb || "");
    return {
      productId: targetId,
      oldListingId: item.fbListingId || "",
      title: item.fbTitle || "",
      thumb: chosenThumb,
      preferRealPhotos: !preferWebHd,
      overridePrice: cleanPriceDigits || "",
      deleteFirst: true,
      isDuplicateRejected: Boolean(item.isDuplicateRejected)
    };
  }).filter(x => !!x.productId);

  if (queue.length === 0) {
    log("⚠️ No se pudieron obtener identificadores válidos para las publicaciones seleccionadas.");
    return;
  }

  log(`🚀 Iniciando lote de renovación con IA (${queue.length} publicaciones)...`);

  // Despacho de lote START_BATCH_RELIST (compatible con RELIST_EXPIRED_PRODUCT individual)
  chrome.runtime.sendMessage({
    action: "START_BATCH_RELIST",
    queue: queue
  }, (res) => {
    if (res && res.success) {
      log(`✓ Lote iniciado: 1 de ${queue.length}. Eliminará el anuncio viejo/duplicado primero y luego publicará el nuevo fresco.`);
    } else {
      log(`⚠️ Error iniciando lote: ${res?.error || "Desconocido"}`);
    }
  });
});

// Reactividad bidireccional entre selector de fuente de imágenes y checkbox HD
document.getElementById("sel-relist-photo-source")?.addEventListener("change", (e) => {
  const chkPreferReal = document.getElementById("chk-prefer-real-photos");
  if (chkPreferReal) {
    chkPreferReal.checked = e.target.value === "web_hd";
  }
  if (activeScannedListings.length > 0) {
    renderManualRelistListings(activeScannedListings);
  }
});

document.getElementById("chk-prefer-real-photos")?.addEventListener("change", (e) => {
  const selPhotoSource = document.getElementById("sel-relist-photo-source");
  if (selPhotoSource) {
    selPhotoSource.value = e.target.checked ? "web_hd" : "fb_same";
  }
  if (activeScannedListings.length > 0) {
    renderManualRelistListings(activeScannedListings);
  }
});

// Botón: Limpieza masiva de duplicados antiguos en pantalla
document.getElementById("btn-clean-old-duplicates")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  log("🧹 Escaneando y eliminando publicaciones antiguas duplicadas...");
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const currentTab = tabs[0];
  if (currentTab && currentTab.id) {
    sendTabMessageWithAutoReconnect(currentTab.id, { action: "CLEAN_OLD_DUPLICATES" }, (res) => {
      if (res && res.success) {
        log(`✓ Limpieza completada: ${res.count || 0} publicaciones viejas eliminadas.`);
        setTimeout(() => {
          document.getElementById("btn-scan-relist-listings")?.click();
        }, 1500);
      } else {
        log(`⚠️ Aviso: ${res?.error || "No se detectaron duplicados para limpiar."}`);
      }
    });
  }
});

// Cargar publicaciones previamente escaneadas, reporte de gemelos y estado de lote si existen
chrome.storage?.local?.get(["lastScannedMarketplaceListings", "lastTwinSyncReport", "activeRelistBatch"], (d) => {
  if (Array.isArray(d?.lastScannedMarketplaceListings) && d.lastScannedMarketplaceListings.length > 0) {
    const cleaned = d.lastScannedMarketplaceListings.filter(isRelistEligibleItem);
    if (cleaned.length !== d.lastScannedMarketplaceListings.length) {
      chrome.storage?.local?.set({ lastScannedMarketplaceListings: cleaned });
    }
    renderManualRelistListings(cleaned);
  }
  if (d?.lastTwinSyncReport) {
    renderTwinSyncReport(d.lastTwinSyncReport);
  }
  if (d?.activeRelistBatch) {
    renderBatchProgress(d.activeRelistBatch);
  }
});

// Reactividad en tiempo real: Actualizar catálogo ante enlace de gemelos o cambios
chrome.runtime?.onMessage?.addListener((msg) => {
  if (msg.action === "CATALOG_UPDATED" || msg.action === "TWIN_LINKED") {
    loadAndRenderCatalog();
    if (msg.twinSyncReport) renderTwinSyncReport(msg.twinSyncReport);
  }
});

// ==========================================
// SISTEMA DE PESTAÑAS HAIBANE
// ==========================================
function setupHaibaneTabs() {
  const tabBtns = document.querySelectorAll(".haibane-tab-btn");
  const tabPanels = document.querySelectorAll(".tab-panel");

  function switchTab(tabId) {
    tabBtns.forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tab === tabId);
    });
    tabPanels.forEach(panel => {
      panel.style.display = panel.id === tabId ? "flex" : "none";
      if (panel.id === tabId) {
        panel.style.flexDirection = "column";
      }
    });
    try {
      localStorage.setItem("haibane_active_tab", tabId);
    } catch (_) {}
  }

  tabBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      if (btn.dataset.tab) {
        switchTab(btn.dataset.tab);
      }
    });
  });

  // Restaurar última pestaña activa
  try {
    const saved = localStorage.getItem("haibane_active_tab");
    if (saved && document.getElementById(saved)) {
      switchTab(saved);
    }
  } catch (_) {}
}

setupHaibaneTabs();

// ==========================================
// APARTADO FACEBOOK VS TIENDA (ESCÁNER DE BORRADORES)
// ==========================================
let lastSavedStoreDraft = null;

function setStoreScanProgress(pct, labelText) {
  const box = document.getElementById("store-scan-progress-box");
  const fill = document.getElementById("store-scan-progress-fill");
  const lbl = document.getElementById("store-scan-progress-label");
  if (!box) return;
  if (pct === null) {
    box.style.display = "none";
    return;
  }
  box.style.display = "flex";
  if (lbl) lbl.textContent = labelText || "Procesando...";
  if (fill) fill.style.width = `${Math.max(5, Math.min(100, pct))}%`;
}

function renderStoreDraftPreview(draft) {
  const box = document.getElementById("store-draft-preview");
  if (!box || !draft) return;
  lastSavedStoreDraft = draft;
  const thumb = document.getElementById("store-draft-thumb");
  const titleEl = document.getElementById("store-draft-title");
  const subEl = document.getElementById("store-draft-sub");
  if (thumb) {
    if (draft.thumb) {
      thumb.src = draft.thumb;
      thumb.style.display = "block";
    } else {
      thumb.style.display = "none";
    }
  }
  if (titleEl) titleEl.textContent = draft.title || draft.id;
  if (subEl) {
    const priceTxt = draft.priceUsd > 0
      ? `Venta $${Number(draft.priceUsd).toFixed(2)}`
      : (draft.sourcePriceUsd > 0 ? `Ref. tienda $${Number(draft.sourcePriceUsd).toFixed(2)} (venta manual)` : "Precio manual");
    subEl.textContent = `✓ Borrador [${draft.env || "PROD"}] · ${draft.imageCount || 0} fotos · ${priceTxt}`;
  }
  box.style.display = "flex";
}

function openAdminPanelAtDraft(draftId = "") {
  const query = draftId ? `?draft=${encodeURIComponent(draftId)}` : "?filter=PENDING";
  const prodUrl = `https://meltydeays-wired-club.vercel.app/admin.html${query}`;
  chrome.tabs.query({}, (tabs) => {
    const existingAdmin = (tabs || []).find(t =>
      t.url && /\/admin(\.html)?(\?|#|$)/i.test(t.url) &&
      (t.url.includes("meltydeays-wired-club.vercel.app") || t.url.includes("localhost") || t.url.includes("127.0.0.1"))
    );
    if (existingAdmin?.id) {
      const origin = new URL(existingAdmin.url).origin;
      const targetUrl = `${origin}/admin.html${query}`;
      chrome.tabs.update(existingAdmin.id, { url: targetUrl, active: true });
      return;
    }
    chrome.tabs.create({ url: prodUrl, active: true });
  });
}

function renderRecentStoreDrafts(list) {
  const container = document.getElementById("store-recent-drafts-list");
  const countEl = document.getElementById("store-recent-count");
  const items = Array.isArray(list) ? list : [];
  if (countEl) countEl.textContent = String(items.length);
  if (!container) return;
  if (items.length === 0) {
    container.innerHTML = `<div class="empty-state">Aún no has escaneado productos desde tiendas.</div>`;
    return;
  }
  container.innerHTML = items.map(item => `
    <div class="store-recent-item">
      ${item.thumb ? `<img src="${escapeHtml(item.thumb)}" alt="" referrerpolicy="no-referrer">` : `<div style="width:30px;height:30px;border-radius:4px;background:#1e293b;display:flex;align-items:center;justify-content:center;font-size:12px;">📦</div>`}
      <div class="store-recent-info">
        <div class="store-recent-name">${escapeHtml(item.title || item.id)}</div>
        <div class="store-recent-meta">${escapeHtml(item.sourceLabel || "Tienda")} · ${item.imageCount || 0} fotos · ${item.priceUsd > 0 ? `Venta $${Number(item.priceUsd).toFixed(2)}` : (item.sourcePriceUsd > 0 ? `Ref. $${Number(item.sourcePriceUsd).toFixed(2)}` : "Precio manual")} · ${escapeHtml(item.env || "PROD")}</div>
      </div>
      <button type="button" class="btn btn-secondary btn-open-recent-draft" data-draft-id="${escapeHtml(item.id)}" style="padding:2px 6px;font-size:8px;flex-shrink:0;">Abrir</button>
    </div>
  `).join("");
  container.querySelectorAll(".btn-open-recent-draft").forEach(btn => {
    btn.addEventListener("click", () => openAdminPanelAtDraft(btn.dataset.draftId || ""));
  });
}

export function parseExtrasList(rawValue, isOpen = true) {
  if (!isOpen) return [];
  const raw = String(rawValue || "");
  if (!raw.trim()) return [];
  const seen = new Set();
  const out = [];
  for (const part of raw.split(",")) {
    const clean = part.trim().replace(/\.+$/g, "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 25) break;
  }
  return out;
}

function getActiveStoreOptionalProductName() {
  return String(document.getElementById("store-optional-product-name")?.value || "").trim();
}

function getActiveStoreExtrasList() {
  const btn = document.getElementById("btn-toggle-store-extras");
  const panel = document.getElementById("store-extras-panel");
  const input = document.getElementById("store-extras-input");
  const isOpen = Boolean(
    btn?.getAttribute?.("aria-expanded") === "true" ||
    (panel && panel.style && panel.style.display && panel.style.display !== "none")
  );
  return parseExtrasList(input?.value || "", isOpen);
}

async function refreshStoreTabDetector() {
  const nameEl = document.getElementById("store-detected-name");
  const urlEl = document.getElementById("store-detected-url");
  const badgeEl = document.getElementById("store-source-badge");
  const optionalWrap = document.getElementById("store-optional-name-wrap");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    const url = tab?.url || "";
    if (!url || !/^https?:\/\//i.test(url)) {
      if (nameEl) nameEl.textContent = "Página no web";
      if (urlEl) urlEl.textContent = "Abre AliExpress, Temu o una tienda";
      if (badgeEl) badgeEl.textContent = "BORRADOR";
      if (optionalWrap) {
        optionalWrap.style.display = "none";
        optionalWrap.dataset.source = "";
      }
      return;
    }
    const source = detectStoreSource(url);
    const label = getStoreLabel(source);
    if (nameEl) nameEl.textContent = `${source === "web_store" ? "🌐" : "🛍️"} ${label}`;
    if (urlEl) urlEl.textContent = url.replace(/^https?:\/\//i, "");
    if (badgeEl) badgeEl.textContent = label.toUpperCase();
    if (optionalWrap) {
      optionalWrap.style.display = "flex";
      optionalWrap.dataset.source = source;
    }
  } catch (_) {}
}

const STORE_COMBO_QUEUE_KEY = "storeComboQueue";

async function loadStoreComboQueue() {
  try {
    const res = await chrome.storage?.local?.get?.([STORE_COMBO_QUEUE_KEY]);
    return Array.isArray(res?.[STORE_COMBO_QUEUE_KEY]) ? res[STORE_COMBO_QUEUE_KEY] : [];
  } catch {
    return [];
  }
}

async function saveStoreComboQueue(queue) {
  const safe = Array.isArray(queue) ? queue.slice(0, 12) : [];
  await chrome.storage?.local?.set?.({ [STORE_COMBO_QUEUE_KEY]: safe });
  renderStoreComboQueue(safe);
  return safe;
}

function renderStoreComboQueue(queue) {
  const list = Array.isArray(queue) ? queue : [];
  const container = document.getElementById("store-combo-queue-list");
  const countEl = document.getElementById("store-combo-count");
  const clearBtn = document.getElementById("btn-clear-combo-queue");
  const createBtn = document.getElementById("btn-create-combo-draft");
  if (countEl) countEl.textContent = `${list.length} ${list.length === 1 ? "ítem" : "ítems"}`;
  if (clearBtn) clearBtn.disabled = list.length === 0;
  if (createBtn) createBtn.disabled = list.length < 2;
  if (!container) return;

  if (list.length === 0) {
    container.innerHTML = `<div class="empty-state">Escanea y agrega 2+ productos para armar un combo.</div>`;
    return;
  }

  container.innerHTML = list.map((item, idx) => {
    const thumb = item.imageUrl || (Array.isArray(item.images) ? item.images[0] : "") || "";
    const metaParts = [
      item.detectedBrand || item.brand || "",
      item.variant || "",
      item.priceUsd > 0 ? `Venta $${Number(item.priceUsd).toFixed(2)}` : (item.sourcePriceUsd > 0 ? `Ref. $${Number(item.sourcePriceUsd).toFixed(2)}` : "Precio manual"),
      `${Array.isArray(item.images) ? item.images.length : (thumb ? 1 : 0)} fotos`
    ].filter(Boolean);
    return `
      <div class="store-recent-item">
        ${thumb ? `<img src="${escapeHtml(thumb)}" alt="" referrerpolicy="no-referrer">` : `<div style="width:30px;height:30px;border-radius:4px;background:#1e293b;display:flex;align-items:center;justify-content:center;font-size:12px;">🎁</div>`}
        <div class="store-recent-info">
          <div class="store-recent-name">${escapeHtml(item.title || `Ítem ${idx + 1}`)}</div>
          <div class="store-recent-meta">${escapeHtml(metaParts.join(" · "))}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-remove-combo-item" data-combo-idx="${idx}" style="padding:2px 6px;font-size:8px;flex-shrink:0;" title="Quitar de la cola">✕</button>
      </div>
    `;
  }).join("");

  container.querySelectorAll(".btn-remove-combo-item").forEach(btn => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.dataset.comboIdx);
      const current = await loadStoreComboQueue();
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return;
      current.splice(idx, 1);
      await saveStoreComboQueue(current);
    });
  });
}

function setupMainModeSwitcher() {
  const btns = document.querySelectorAll(".mode-switch-btn");
  const fbPanel = document.getElementById("mode-panel-facebook");
  const storePanel = document.getElementById("mode-panel-store");

  function switchMode(mode) {
    const next = mode === "store" ? "store" : "facebook";
    btns.forEach(b => b.classList.toggle("active", b.dataset.mode === next));
    if (fbPanel) fbPanel.style.display = next === "facebook" ? "block" : "none";
    if (storePanel) storePanel.style.display = next === "store" ? "flex" : "none";
    try {
      localStorage.setItem("haibane_active_mode", next);
    } catch (_) {}
    if (next === "store") {
      refreshStoreTabDetector();
      chrome.storage?.local?.get?.(["recentStoreDrafts", STORE_COMBO_QUEUE_KEY], (d) => {
        renderRecentStoreDrafts(d?.recentStoreDrafts || []);
        renderStoreComboQueue(d?.[STORE_COMBO_QUEUE_KEY] || []);
        if (Array.isArray(d?.recentStoreDrafts) && d.recentStoreDrafts[0]) {
          renderStoreDraftPreview(d.recentStoreDrafts[0]);
        }
      });
    }
  }

  btns.forEach(b => {
    b.addEventListener("click", () => {
      if (b.dataset.mode) switchMode(b.dataset.mode);
    });
  });

  try {
    const saved = localStorage.getItem("haibane_active_mode");
    switchMode(saved === "store" ? "store" : "facebook");
  } catch (_) {
    switchMode("facebook");
  }
}

setupMainModeSwitcher();

document.getElementById("btn-toggle-store-extras")?.addEventListener("click", () => {
  const btn = document.getElementById("btn-toggle-store-extras");
  const panel = document.getElementById("store-extras-panel");
  const arrow = document.getElementById("store-extras-arrow");
  const input = document.getElementById("store-extras-input");
  if (!btn || !panel) return;
  const willOpen = panel.style.display === "none" || !panel.style.display;
  panel.style.display = willOpen ? "flex" : "none";
  btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
  if (arrow) arrow.textContent = willOpen ? "▴" : "▾";
  if (willOpen && input) {
    setTimeout(() => input.focus({ preventScroll: true }), 40);
  }
});

document.getElementById("btn-open-admin-drafts")?.addEventListener("click", () => {
  openAdminPanelAtDraft("");
});

document.getElementById("btn-open-last-draft")?.addEventListener("click", () => {
  openAdminPanelAtDraft(lastSavedStoreDraft?.id || "");
});

document.getElementById("btn-scan-store-product")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  const btn = document.getElementById("btn-scan-store-product");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
      log("⚠️ Abre primero la publicación de AliExpress, Temu o tienda en la pestaña activa.");
      return;
    }
    if (/facebook\.com\/marketplace/i.test(tab.url)) {
      log("ℹ️ Estás en Facebook Marketplace. Usa el apartado Facebook o abre una tienda externa.");
      return;
    }

    if (btn) btn.disabled = true;
    setStoreScanProgress(22, "Leyendo título, fotos y características...");
    log("🛒 Escaneando publicación en la pestaña activa...");

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: extractStoreProductFromPage
    });
    const rawProduct = results?.[0]?.result;
    if (!rawProduct || (!rawProduct.title && (!rawProduct.images || rawProduct.images.length === 0))) {
      setStoreScanProgress(null);
      if (btn) btn.disabled = false;
      log("⚠️ No se detectó información de producto. Espera a que termine de cargar la página y reintenta.");
      return;
    }

    const d = rawProduct._debug;
    const dbgMsg = d
      ? ` (raw:${d.hydratedCount} script:${d.scriptCount} kwcdnDOM:${d.domKwcdnCount} excl:${d.excludedCount}${d.cutoffTop != null ? ` cut:${d.cutoffTop}` : ""})`
      : "";
    const detectedSource = detectStoreSource(tab.url);
    const productName = getActiveStoreOptionalProductName(detectedSource);
    const extrasLista = getActiveStoreExtrasList();
    setStoreScanProgress(65, `Extracción lista (${rawProduct.images?.length || 0} fotos). Guardando borrador en la web...`);
    log(`📷 Fotos: ${rawProduct.images?.length || 0}${dbgMsg}`);
    chrome.runtime.sendMessage({
      action: "SAVE_STORE_DRAFT_TO_FIRESTORE",
      rawProduct,
      sourceUrl: tab.url,
      titulo: rawProduct.title || "",
      descripcion_cruda: Array.isArray(rawProduct.specs) ? rawProduct.specs.join("\n") : (rawProduct.description || ""),
      extras_lista: extrasLista,
      ...(productName ? { productName } : {})
    }, (res) => {
      if (btn) btn.disabled = false;
      if (chrome.runtime.lastError || !res?.success) {
        setStoreScanProgress(null);
        log(`❌ Error guardando borrador: ${chrome.runtime.lastError?.message || res?.error || "Fallo desconocido"}`);
        return;
      }
      setStoreScanProgress(100, "Borrador enviado al panel web.");
      renderStoreDraftPreview(res.draft);
      renderRecentStoreDrafts(res.recentDrafts || []);
      log(`✅ Borrador ${res.draft.id} guardado en [${res.draft.env}] (${res.draft.imageCount} fotos). Abre el panel admin para revisar y publicar.`);
      setTimeout(() => setStoreScanProgress(null), 2200);
    });
  } catch (err) {
    if (btn) btn.disabled = false;
    setStoreScanProgress(null);
    log(`❌ No se pudo escanear la pestaña: ${err.message}`);
  }
});

document.getElementById("btn-add-to-combo-queue")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  const btn = document.getElementById("btn-add-to-combo-queue");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
      log("⚠️ Abre primero la publicación de AliExpress, Temu o tienda en la pestaña activa.");
      return;
    }
    if (/facebook\.com\/marketplace/i.test(tab.url)) {
      log("ℹ️ Estás en Facebook Marketplace. Abre una tienda externa para agregar a la cola de combo.");
      return;
    }

    if (btn) btn.disabled = true;
    setStoreScanProgress(35, "Escaneando producto para la cola de combo...");

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: extractStoreProductFromPage
    });
    const rawProduct = results?.[0]?.result;
    if (!rawProduct || (!rawProduct.title && (!rawProduct.images || rawProduct.images.length === 0))) {
      setStoreScanProgress(null);
      if (btn) btn.disabled = false;
      log("⚠️ No se detectó información de producto para agregar al combo.");
      return;
    }

    const detectedSource = detectStoreSource(tab.url);
    const productName = getActiveStoreOptionalProductName(detectedSource);
    const extrasLista = getActiveStoreExtrasList();
    const normalized = normalizeStoreDraftPayload({
      ...rawProduct,
      ...(productName ? { optionalProductName: productName } : {}),
      ...(extrasLista.length > 0 ? { extrasList: extrasLista } : {})
    }, tab.url);
    const queue = await loadStoreComboQueue();
    const dedupKey = `${normalized.sourceUrl}::${normalized.variant || ""}`;
    const alreadyIdx = queue.findIndex(it => `${it.sourceUrl || ""}::${it.variant || ""}` === dedupKey);
    const itemEntry = {
      id: normalized.id,
      title: productName || normalized.title,
      ...(productName ? { productName, optionalProductName: productName } : {}),
      ...(extrasLista.length > 0 ? { extras_lista: extrasLista, extrasList: extrasLista } : {}),
      brand: normalized.brand,
      detectedBrand: normalized.detectedBrand,
      variant: normalized.variant,
      priceUsd: normalized.priceUsd,
      priceNio: normalized.priceNio,
      sourcePriceUsd: normalized.sourcePriceUsd || 0,
      sourcePriceNio: normalized.sourcePriceNio || 0,
      priceAmount: normalized.sourcePriceUsd || 0,
      priceCurrency: "USD",
      images: normalized.images,
      imageUrl: normalized.imageUrl,
      rawDescription: normalized.rawDescription,
      specs: rawProduct.specs || [],
      sourceUrl: normalized.sourceUrl
    };
    if (alreadyIdx >= 0) {
      queue[alreadyIdx] = itemEntry;
    } else {
      queue.push(itemEntry);
    }
    await saveStoreComboQueue(queue);
    setStoreScanProgress(100, `Agregado a Cola de Combo (${queue.length} ítems).`);
    log(`➕ Agregado a Cola de Combo: ${normalized.title} (${queue.length} ítems).`);
    setTimeout(() => setStoreScanProgress(null), 1600);
  } catch (err) {
    setStoreScanProgress(null);
    log(`❌ Error agregando a cola de combo: ${err.message}`);
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById("btn-clear-combo-queue")?.addEventListener("click", async () => {
  await saveStoreComboQueue([]);
  log("🗑️ Cola de combo limpiada.");
});

document.getElementById("btn-create-combo-draft")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  const btn = document.getElementById("btn-create-combo-draft");
  const titleInput = document.getElementById("store-combo-title-input");
  const queue = await loadStoreComboQueue();
  if (queue.length < 2) {
    log("⚠️ Agrega al menos 2 productos a la cola para crear un borrador COMBO.");
    return;
  }
  try {
    if (btn) btn.disabled = true;
    setStoreScanProgress(45, `Combinando ${queue.length} productos con IA y creando borrador COMBO...`);
    chrome.runtime.sendMessage({
      action: "SAVE_STORE_COMBO_DRAFT_TO_FIRESTORE",
      items: queue,
      title: String(titleInput?.value || "").trim()
    }, async (res) => {
      if (btn) btn.disabled = false;
      if (chrome.runtime.lastError || !res?.success) {
        setStoreScanProgress(null);
        log(`❌ Error creando borrador COMBO: ${chrome.runtime.lastError?.message || res?.error || "Fallo desconocido"}`);
        return;
      }
      await saveStoreComboQueue([]);
      if (titleInput) titleInput.value = "";
      setStoreScanProgress(100, "Borrador COMBO enviado al panel admin.");
      renderStoreDraftPreview(res.draft);
      renderRecentStoreDrafts(res.recentDrafts || []);
      log(`🎁 Borrador COMBO ${res.draft.id} guardado en [${res.draft.env}] (${res.draft.imageCount} fotos).`);
      setTimeout(() => setStoreScanProgress(null), 2200);
    });
  } catch (err) {
    if (btn) btn.disabled = false;
    setStoreScanProgress(null);
    log(`❌ Error enviando borrador COMBO: ${err.message}`);
  }
});

// ==========================================
// AUTO-RENOVACIÓN RÁPIDA DE VISIBILIDAD (BUMP 1-CLIC)
// ==========================================
document.getElementById("btn-count-auto-renew")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  const includeRelist = Boolean(document.getElementById("chk-auto-renew-relist-also")?.checked);
  const countLbl = document.getElementById("lbl-auto-renew-count");
  if (countLbl) countLbl.textContent = "Contando disponibles...";
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("/marketplace/you/selling")) {
      sendTabMessageWithAutoReconnect(currentTab.id, { action: "COUNT_RENEWABLE_LISTINGS", includeRelist }, (res) => {
        if (res && res.success) {
          if (countLbl) countLbl.textContent = `Listas para renovar: ${res.availableCount ?? 0}`;
          log(`⚡ Detectadas ${res.availableCount ?? 0} publicaciones disponibles para renovar.`);
        } else {
          if (countLbl) countLbl.textContent = "Listas para renovar: --";
          log(`⚠️ ${res?.error || "No se pudo contar disponibles."}`);
        }
      });
    } else {
      if (countLbl) countLbl.textContent = "Listas para renovar: --";
      log("⚠️ Abre /marketplace/you/selling para contar las publicaciones renovables.");
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});

document.getElementById("btn-auto-renew-native")?.addEventListener("click", async () => {
  if (!requireExtensionPower()) return;
  const includeRelist = Boolean(document.getElementById("chk-auto-renew-relist-also")?.checked);
  const countLbl = document.getElementById("lbl-auto-renew-count");
  log("⚡ Iniciando auto-renovación rápida de visibilidad en Facebook Marketplace...");
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    if (currentTab && currentTab.url && currentTab.url.includes("facebook.com")) {
      if (!currentTab.url.includes("/marketplace/you/selling")) {
        log("Redirigiendo a 'Tus publicaciones' en Facebook (/marketplace/you/selling)...");
        chrome.tabs.update(currentTab.id, { url: "https://www.facebook.com/marketplace/you/selling", active: true });
        log("Cuando cargue la página, vuelve a pulsar 'Auto-Renovar' para activar todos los botones.");
        return;
      }

      sendTabMessageWithAutoReconnect(currentTab.id, { action: "AUTO_RENEW_FB_LISTINGS", includeRelist }, (res) => {
        if (res && res.success) {
          if (countLbl && res.availableCount !== undefined) {
            countLbl.textContent = `Listas para renovar: ${res.availableCount}`;
          }
          if (res.count > 0) {
            log(`🎉 ¡Éxito! Se renovaron ${res.count} publicaciones automáticamente en Facebook.`);
            setTimeout(() => {
              document.getElementById("btn-scan-relist-listings")?.click();
            }, 1500);
          } else {
            log(res.message || "✓ No hay publicaciones pendientes de renovar en Facebook en este momento.");
          }
        } else {
          log(`⚠️ ${res?.error || "Error al auto-renovar publicaciones"}`);
        }
      });
    } else {
      log("Abriendo 'Tus publicaciones' en Facebook Marketplace...");
      chrome.tabs.create({ url: "https://www.facebook.com/marketplace/you/selling", active: true });
    }
  } catch (err) {
    log(`❌ Error: ${err.message}`);
  }
});


