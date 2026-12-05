/**
 * Vista / Subcontrolador: Catálogo de Recompensas, Calculadora Dinámica de Canje y FX Retro (The Wired Club)
 */
import { parseProductDescription, isExpiredFbUrl } from "../../models/RewardModel.js";
import { FirestoreService } from "../../services/FirestoreService.js";
import { validateCommunityText, hasProfanity, cleanProfanity } from "../../utils/ProfanityFilter.js";
import { roundToCleanNio } from "../../utils/PriceNormalizer.js";

let vm = null;
let showToast = () => {};
let openAuthModal = () => {};
let showVoucherModal = (code) => {
  if (typeof window.showVoucherModal === "function") {
    window.showVoucherModal(code);
  }
};
const USD_TO_NIO_RATE = 37.0;

let formatNio = (num) => {
  const n = Number(num) || 0;
  if (Math.abs(n - Math.round(n)) < 0.25 || n >= 10) {
    return Math.round(n).toLocaleString("en-US");
  }
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

let formatUsd = (num) => {
  const n = Number(num) || 0;
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

let formatPrice = (usd, explicitNio = null) => {
  const num = Number(usd || 0);
  if (vm && vm.preferredCurrency === "NIO") {
    const nio = (explicitNio != null && Number(explicitNio) > 0) ? Number(explicitNio) : Math.round(num * 37.0);
    return `C$ ${formatNio(nio)} NIO`;
  }
  return `$${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
};
let formatDualPrice = (usd, explicitNio = null) => {
  if (vm && typeof vm.formatDualMoney === "function") {
    return vm.formatDualMoney(usd, explicitNio);
  }
  const num = Number(usd || 0);
  const nioVal = (explicitNio != null && Number(explicitNio) > 0) ? Number(explicitNio) : (num * 37.0);
  const nioStr = (Math.abs(nioVal - Math.round(nioVal)) < 0.25)
    ? Math.round(nioVal).toLocaleString("en-US")
    : nioVal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const usdStr = `$${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
  return `<strong>${usdStr}</strong> <span style="font-size:0.85em; opacity:0.8;">(C$ ${nioStr} NIO)</span>`;
};
let selectedComboOption = "FULL_COMBO";
let currentlyOpenSpecsId = null;
let activeCommentsUnsubscribe = null;
let deepLinkRetryTimer = null;
let deepLinkAttempts = 0;

export function clearDeepLinkWatcher() {
  if (deepLinkRetryTimer) {
    clearInterval(deepLinkRetryTimer);
    deepLinkRetryTimer = null;
  }
  deepLinkAttempts = 0;
}

export function extractDeepLinkProductId() {
  if (typeof window === "undefined") return null;

  // 1. Prioridad: window.location.hash (#product-..., #p-..., #item-..., #fb_...)
  const hash = window.location.hash ? window.location.hash.trim() : "";
  if (hash) {
    const hashMatch = hash.match(/^#(?:product|reward|item|p)[-_:](.+)$/i);
    if (hashMatch && hashMatch[1]) {
      return decodeURIComponent(hashMatch[1].trim());
    }
    if (/^#(?:fb_|[a-zA-Z0-9_-]{6,})/i.test(hash)) {
      return decodeURIComponent(hash.substring(1).trim());
    }
  }

  // 2. Parámetros de query en URL (?openReward=..., ?product=..., ?reward=..., ?p=...)
  try {
    const params = new URLSearchParams(window.location.search);
    const qId = params.get("product") || params.get("openReward") || params.get("reward") || params.get("item") || params.get("p");
    if (qId && qId.trim()) {
      return decodeURIComponent(qId.trim());
    }
  } catch (e) {}

  return null;
}

export function findProductInCatalog(targetId, customCatalog = null) {
  if (!targetId) return null;
  const rawTarget = String(targetId).trim();
  if (!rawTarget) return null;

  let cleanId = rawTarget.replace(/^#/, "").trim();
  cleanId = cleanId.replace(/^(?:product|reward|item|p)[-_:]/i, "").trim();

  const withoutFb = cleanId.replace(/^fb[-_]/i, "").trim();
  const withFb = cleanId.startsWith("fb_") ? cleanId : `fb_${withoutFb}`;

  const searchPools = [];
  if (Array.isArray(customCatalog) && customCatalog.length > 0) {
    searchPools.push(customCatalog);
  }
  if (vm && Array.isArray(vm.catalog) && vm.catalog.length > 0) {
    searchPools.push(vm.catalog);
  }
  if (typeof window !== "undefined" && Array.isArray(window._rawCatalog) && window._rawCatalog.length > 0) {
    searchPools.push(window._rawCatalog);
  }
  if (Array.isArray(lastRenderedCatalog) && lastRenderedCatalog.length > 0) {
    searchPools.push(lastRenderedCatalog);
  }
  if (typeof window !== "undefined" && Array.isArray(window._lastRenderedCatalog) && window._lastRenderedCatalog.length > 0) {
    searchPools.push(window._lastRenderedCatalog);
  }

  for (const pool of searchPools) {
    const found = pool.find(r => {
      if (!r) return false;
      const rId = String(r.id || r.reward_id || "").trim();
      const rFb = String(r.facebookListingId || r.facebook_listing_id || r.listingId || "").trim();
      const rawDocId = String(r.raw?.id || "").trim();
      const rawFbId = String(r.raw?.facebookListingId || "").trim();

      // 1. Coincidencia directa o con/sin prefijo fb_
      if (rId && (rId === rawTarget || rId === cleanId || rId === withFb || rId === withoutFb)) return true;
      if (rFb && (rFb === rawTarget || rFb === cleanId || rFb === withFb || rFb === withoutFb)) return true;
      if (rawDocId && (rawDocId === rawTarget || rawDocId === cleanId || rawDocId === withFb || rawDocId === withoutFb)) return true;
      if (rawFbId && (rawFbId === rawTarget || rawFbId === cleanId || rawFbId === withFb || rawFbId === withoutFb)) return true;

      // 2. Coincidencia normalizada sin prefijo fb_
      const rIdNoFb = rId.replace(/^fb[-_]/i, "");
      const rFbNoFb = rFb.replace(/^fb[-_]/i, "");
      if (withoutFb && (rIdNoFb === withoutFb || rFbNoFb === withoutFb)) return true;

      // 3. Coincidencia insensible a mayúsculas
      if (cleanId && (rId.toLowerCase() === cleanId.toLowerCase() || rFb.toLowerCase() === cleanId.toLowerCase())) return true;

      return false;
    });

    if (found) return found;
  }

  return null;
}

export function startDeepLinkWatcher(targetId) {
  clearDeepLinkWatcher();
  if (typeof window === "undefined" || !targetId) return;

  deepLinkRetryTimer = setInterval(() => {
    deepLinkAttempts++;
    const item = findProductInCatalog(targetId);
    const modal = document.getElementById("modal-product-specs");
    const body = document.getElementById("modal-specs-body");
    if (item && modal && body) {
      clearDeepLinkWatcher();
      openProductSpecsModal(item.id || targetId);
    } else if (deepLinkAttempts > 60) {
      clearDeepLinkWatcher();
    }
  }, 120);
}

export function handleCatalogImgError(imgEl, itemId, modeIcon = "🏷️", modeLabel = "WIRED_ITEM") {
  if (!imgEl) return;
  imgEl.onerror = null;

  // 1. Intentar con siguiente imagen disponible en el item si existe
  const item = findProductInCatalog(itemId);
  if (item) {
    const images = typeof item.getImages === "function" ? item.getImages() : (item.images || []);
    const currentSrc = imgEl.src || "";
    const nextImg = images.find(img => img && img !== currentSrc && !img.includes("fusertech.co.zw") && !img.includes("toolsandtoys.net") && !img.includes("fbcdn.net") && !img.includes("scontent."));
    if (nextImg) {
      imgEl.src = nextImg;
      return;
    }
  }

  // 2. Si no hay más imágenes viables, ocultar imagen rota y mostrar placa retro cyberpunk
  imgEl.style.display = "none";
  const parent = imgEl.parentElement;
  if (parent) {
    parent.style.background = "#0d131f";
    parent.insertAdjacentHTML("afterbegin", `
      <div style="text-align:center; padding:1.5rem; width:100%;">
        <span style="font-size:2.2rem;">${modeIcon}</span>
        <div style="font-family:var(--font-mono); font-size:0.68rem; color:#38bdf8; margin-top:4px;">${modeLabel}</div>
      </div>
    `);
  }
}

export function toggleRewardSpecs(itemId) {
  const drop = document.getElementById("specs-drop-" + itemId);
  const btn = document.getElementById("specs-btn-" + itemId);
  if (!drop || !btn) return;

  const isHidden = drop.style.display === "none" || !drop.style.display;

  // Cerrar cualquier otro dropdown abierto previamente para no saturar la vista
  if (currentlyOpenSpecsId && currentlyOpenSpecsId !== itemId) {
    const prevDrop = document.getElementById("specs-drop-" + currentlyOpenSpecsId);
    const prevBtn = document.getElementById("specs-btn-" + currentlyOpenSpecsId);
    if (prevDrop) prevDrop.style.display = "none";
    if (prevBtn) {
      prevBtn.classList.remove("expanded");
      const prevCount = prevDrop ? prevDrop.querySelectorAll("li").length : 0;
      const prevLabel = prevBtn.querySelector(".btn-specs-label");
      const prevIcon = prevBtn.querySelector(".btn-specs-icon");
      if (prevLabel) prevLabel.textContent = `📋 Ver especificaciones (${prevCount})`;
      if (prevIcon) prevIcon.textContent = "▾";
    }
    currentlyOpenSpecsId = null;
  }

  if (isHidden) {
    drop.style.display = "block";
    btn.classList.add("expanded");
    currentlyOpenSpecsId = itemId;
    const label = btn.querySelector(".btn-specs-label");
    const icon = btn.querySelector(".btn-specs-icon");
    if (label) label.textContent = "✕ Ocultar especificaciones";
    if (icon) icon.textContent = "▴";
  } else {
    drop.style.display = "none";
    btn.classList.remove("expanded");
    currentlyOpenSpecsId = null;
    const count = drop.querySelectorAll("li").length;
    const label = btn.querySelector(".btn-specs-label");
    const icon = btn.querySelector(".btn-specs-icon");
    if (label) label.textContent = `📋 Ver especificaciones (${count})`;
    if (icon) icon.textContent = "▾";
  }
}

let lastRenderedCatalog = [];
let activeCatalogCountdownTimer = null;
const registeredCatalogCountdowns = new Map();

export function formatArrivalHint(isoDate) {
  if (!isoDate) return "FECHA POR CONFIRMAR";
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) return "FECHA POR CONFIRMAR";
  try {
    const options = { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false };
    return d.toLocaleDateString("es-ES", options).toUpperCase();
  } catch (_) {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

export function openReservationModal(rewardId) {
  if (typeof window !== "undefined" && typeof window.openReservationModal === "function" && window.openReservationModal !== openReservationModal) {
    window.openReservationModal(rewardId);
    return;
  }
  const modal = document.getElementById("modal-preorder-reservation");
  if (modal) {
    modal.style.display = "flex";
    document.body.classList.add("modal-open");
    if (typeof window.initPreOrderModalForProduct === "function") {
      window.initPreOrderModalForProduct(rewardId);
    }
  } else if (typeof showToast === "function") {
    showToast("Abriendo formulario de reserva...", "info");
  }
}

export function handleComingSoonTransition(item) {
  registeredCatalogCountdowns.delete(item.id);

  if (typeof item.checkIncomingTransition === "function") {
    item.checkIncomingTransition();
  } else if (typeof item.transitionToActive === "function") {
    item.transitionToActive();
  } else {
    item.status = "ACTIVE";
    item.isIncomingFlag = false;
    item.rewardType = "PARTIAL_DISCOUNT";
    item.cashToPayUsd = item.priceUsd || 0;
    item.maxDiscountPct = 0;
    item.maxDiscountUsd = 0;
    item.pointsCost = 0;
    if ("isIncoming" in item && typeof item.isIncoming !== "function") item.isIncoming = false;
  }

  if (FirestoreService && typeof FirestoreService.saveReward === "function") {
    const payload = typeof item.toJSON === "function" ? item.toJSON() : item;
    FirestoreService.saveReward(payload).catch(console.warn);
  }

  if (typeof showToast === "function") {
    showToast(`🎉 ¡"${item.title}" ha llegado a tienda y ya está disponible en venta general!`, "success");
  }

  if (vm && typeof vm.notify === "function") {
    vm.notify();
  } else if (Array.isArray(lastRenderedCatalog)) {
    renderCatalog(lastRenderedCatalog, vm?.currentUser);
  }

  if (currentSpecsItem && currentSpecsItem.id === item.id) {
    openProductSpecsModal(item.id, currentSpecsImgIndex);
  }
}

export function tickCatalogCountdowns() {
  const now = Date.now();

  registeredCatalogCountdowns.forEach((data, itemId) => {
    const { targetTime, item, expired } = data;
    const remainingMs = targetTime - now;

    if (remainingMs <= 0) {
      if (!expired) {
        data.expired = true;
        handleComingSoonTransition(item);
      }
      return;
    }

    const totalSeconds = Math.floor(remainingMs / 1000);
    const d = Math.floor(totalSeconds / 86400);
    const h = Math.floor((totalSeconds % 86400) / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;

    const dStr = String(d).padStart(2, "0");
    const hStr = String(h).padStart(2, "0");
    const mStr = String(m).padStart(2, "0");
    const sStr = String(s).padStart(2, "0");

    const elD = document.getElementById(`cd-days-${itemId}`);
    const elH = document.getElementById(`cd-hours-${itemId}`);
    const elM = document.getElementById(`cd-mins-${itemId}`);
    const elS = document.getElementById(`cd-secs-${itemId}`);

    if (elD && elD.textContent !== dStr) elD.textContent = dStr;
    if (elH && elH.textContent !== hStr) elH.textContent = hStr;
    if (elM && elM.textContent !== mStr) elM.textContent = mStr;
    if (elS && elS.textContent !== sStr) elS.textContent = sStr;

    const specD = document.getElementById(`specs-cd-days-${itemId}`);
    const specH = document.getElementById(`specs-cd-hours-${itemId}`);
    const specM = document.getElementById(`specs-cd-mins-${itemId}`);
    const specS = document.getElementById(`specs-cd-secs-${itemId}`);

    if (specD && specD.textContent !== dStr) specD.textContent = dStr;
    if (specH && specH.textContent !== hStr) specH.textContent = hStr;
    if (specM && specM.textContent !== mStr) specM.textContent = mStr;
    if (specS && specS.textContent !== sStr) specS.textContent = sStr;
  });
}

export function setupCatalogCountdowns(catalogItems) {
  if (activeCatalogCountdownTimer) {
    clearInterval(activeCatalogCountdownTimer);
    activeCatalogCountdownTimer = null;
  }
  registeredCatalogCountdowns.clear();

  const now = Date.now();
  let hasExpiredTransition = false;
  (catalogItems || []).forEach(item => {
    const isExpired = typeof item.isIncomingExpired === "function" ? item.isIncomingExpired() : (item.estimatedArrival && new Date() >= new Date(item.estimatedArrival));
    const isIncomingState = (typeof item.isIncoming === "function" ? item.isIncoming() : (item.status === "INCOMING" || Boolean(item.isIncoming || item.is_incoming)));

    if (isExpired && (item.status === "INCOMING" || item.rewardType === "INCOMING" || item.isIncomingFlag)) {
      handleComingSoonTransition(item);
      hasExpiredTransition = true;
      return;
    }

    if (isIncomingState && item.estimatedArrival && !isExpired) {
      const targetTime = new Date(item.estimatedArrival).getTime();
      if (!isNaN(targetTime)) {
        registeredCatalogCountdowns.set(item.id, {
          targetTime,
          item,
          expired: targetTime <= now
        });
      }
    }
  });

  if (hasExpiredTransition && vm && typeof vm.notify === "function") {
    vm.notify();
  }

  if (registeredCatalogCountdowns.size > 0) {
    tickCatalogCountdowns();
    activeCatalogCountdownTimer = setInterval(tickCatalogCountdowns, 1000);
  }
}

if (typeof window !== "undefined") {
  window.openReservationModal = openReservationModal;
  window.setupCatalogCountdowns = setupCatalogCountdowns;
  window.tickCatalogCountdowns = tickCatalogCountdowns;
  window.handleComingSoonTransition = handleComingSoonTransition;
}


// ==========================================
// CONTROLADOR DE LIGHTBOX (PANTALLA COMPLETA & GALERÍA)
// ==========================================
let currentLightboxImages = [];
let currentLightboxIndex = 0;
let currentLightboxTitle = "";
let isLightboxZoomed = false;
let lightboxPanX = 0;
let lightboxPanY = 0;
let isPanning = false;
let panStartX = 0;
let panStartY = 0;
let panTotalMove = 0;

export function resetLightboxPan() {
  lightboxPanX = 0;
  lightboxPanY = 0;
  isPanning = false;
  panTotalMove = 0;
  isLightboxZoomed = false;
  const viewport = document.getElementById("lightbox-viewport");
  if (viewport) viewport.classList.remove("is-panning");
  const imgEl = document.getElementById("lightbox-main-img");
  if (imgEl) {
    imgEl.classList.remove("zoomed");
    imgEl.style.transform = "";
  }
  const hintEl = document.querySelector(".lightbox-zoom-hint");
  if (hintEl) hintEl.textContent = "[+] Clic para zoom";
}

function attachLightboxPanListeners() {
  const viewport = document.getElementById("lightbox-viewport");
  if (!viewport || viewport.dataset.panAttached === "true") return;
  viewport.dataset.panAttached = "true";

  viewport.addEventListener("pointerdown", (e) => {
    if (!isLightboxZoomed) return;
    isPanning = true;
    panTotalMove = 0;
    panStartX = e.clientX - lightboxPanX;
    panStartY = e.clientY - lightboxPanY;
    viewport.classList.add("is-panning");
    try {
      viewport.setPointerCapture(e.pointerId);
    } catch (_) {}
  });

  viewport.addEventListener("pointermove", (e) => {
    if (!isPanning || !isLightboxZoomed) return;
    const nextX = e.clientX - panStartX;
    const nextY = e.clientY - panStartY;
    panTotalMove += Math.hypot(nextX - lightboxPanX, nextY - lightboxPanY);

    const maxPanX = (viewport.clientWidth || 360) * 0.75;
    const maxPanY = (viewport.clientHeight || 480) * 0.75;
    lightboxPanX = Math.max(-maxPanX, Math.min(maxPanX, nextX));
    lightboxPanY = Math.max(-maxPanY, Math.min(maxPanY, nextY));

    const imgEl = document.getElementById("lightbox-main-img");
    if (imgEl) {
      imgEl.style.transform = `scale(2.2) translate(${lightboxPanX / 2.2}px, ${lightboxPanY / 2.2}px)`;
    }
  });

  const onPointerUp = (e) => {
    if (!isPanning) return;
    isPanning = false;
    viewport.classList.remove("is-panning");
    try {
      if (e && e.pointerId && viewport.hasPointerCapture(e.pointerId)) {
        viewport.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}
  };

  viewport.addEventListener("pointerup", onPointerUp);
  viewport.addEventListener("pointercancel", onPointerUp);
}

export function openImageLightbox(rewardIdOrImages, index = 0, customTitle = "") {
  let images = [];
  let title = customTitle || "";

  if (Array.isArray(rewardIdOrImages)) {
    images = rewardIdOrImages.filter(Boolean);
  } else if (rewardIdOrImages && typeof rewardIdOrImages === "object") {
    const item = rewardIdOrImages;
    title = item.title || title;
    images = typeof item.getImages === "function" 
      ? item.getImages() 
      : (Array.isArray(item.images) && item.images.length ? item.images : (item.imageUrl ? [item.imageUrl] : []));
  } else if (typeof rewardIdOrImages === "string") {
    let item = null;
    if (vm && vm.catalog) {
      item = vm.catalog.find(r => r && (r.id === rewardIdOrImages || r.reward_id === rewardIdOrImages));
    }
    if (!item && lastRenderedCatalog.length > 0) {
      item = lastRenderedCatalog.find(r => r && (r.id === rewardIdOrImages || r.reward_id === rewardIdOrImages));
    }
    if (!item && typeof window !== "undefined" && Array.isArray(window._lastRenderedCatalog)) {
      item = window._lastRenderedCatalog.find(r => r && (r.id === rewardIdOrImages || r.reward_id === rewardIdOrImages));
    }
    if (!item && typeof window !== "undefined" && window.adminViewModel && Array.isArray(window.adminViewModel.catalog)) {
      item = window.adminViewModel.catalog.find(r => r && (r.id === rewardIdOrImages || r.reward_id === rewardIdOrImages));
    }
    if (!item && typeof window !== "undefined" && window.vm && Array.isArray(window.vm.catalog)) {
      item = window.vm.catalog.find(r => r && (r.id === rewardIdOrImages || r.reward_id === rewardIdOrImages));
    }

    if (item) {
      title = item.title || title;
      images = typeof item.getImages === "function" 
        ? item.getImages() 
        : (Array.isArray(item.images) && item.images.length ? item.images : (item.imageUrl ? [item.imageUrl] : []));
    } else if (rewardIdOrImages.startsWith("http") || rewardIdOrImages.startsWith("data:image") || rewardIdOrImages.startsWith("blob:")) {
      images = [rewardIdOrImages];
    }
  }

  if (!title) {
    title = "Artículo The Wired Club";
  }

  if (!images || images.length === 0) {
    showToast("⚠️ No hay imágenes disponibles para este producto.", "info");
    return;
  }

  currentLightboxImages = images;
  currentLightboxIndex = Math.max(0, Math.min(index, images.length - 1));
  currentLightboxTitle = title;
  resetLightboxPan();

  const modal = document.getElementById("modal-image-lightbox");
  if (!modal) return;

  modal.style.display = "flex";
  document.body.classList.add("modal-open");
  if (typeof window !== "undefined" && window._modalHistoryManager) {
    window._modalHistoryManager.pushModalHistory("modal-image-lightbox");
  }
  const fab = document.getElementById("fab-mobile-menu");
  if (fab) {
    fab.classList.add("is-hidden");
    fab.style.setProperty("display", "none", "important");
  }
  attachLightboxPanListeners();
  renderLightboxView();
}

export function closeImageLightbox(options = {}) {
  const fromPopState = options && options.fromPopState === true;
  const modal = document.getElementById("modal-image-lightbox");
  if (modal) modal.style.display = "none";
  resetLightboxPan();

  if (!fromPopState && typeof window !== "undefined" && window._modalHistoryManager) {
    window._modalHistoryManager.popModalHistory("modal-image-lightbox");
  }

  const specsModal = document.getElementById("modal-product-specs");
  const isSpecsOpen = specsModal && specsModal.style.display !== "none" && specsModal.style.display !== "";
  if (!isSpecsOpen) {
    document.body.classList.remove("modal-open");
    const fab = document.getElementById("fab-mobile-menu");
    if (fab) {
      fab.style.display = "";
      fab.classList.remove("is-hidden");
    }
  }
}

export function lightboxNextImage() {
  if (currentLightboxImages.length <= 1) return;
  currentLightboxIndex = (currentLightboxIndex + 1) % currentLightboxImages.length;
  resetLightboxPan();
  renderLightboxView();
}

export function lightboxPrevImage() {
  if (currentLightboxImages.length <= 1) return;
  currentLightboxIndex = (currentLightboxIndex - 1 + currentLightboxImages.length) % currentLightboxImages.length;
  resetLightboxPan();
  renderLightboxView();
}

export function setLightboxImageIndex(idx) {
  if (idx >= 0 && idx < currentLightboxImages.length) {
    currentLightboxIndex = idx;
    resetLightboxPan();
    renderLightboxView();
  }
}

export function toggleLightboxZoom(e) {
  if (panTotalMove > 8) {
    panTotalMove = 0;
    return;
  }
  const imgEl = document.getElementById("lightbox-main-img");
  if (!imgEl) return;
  isLightboxZoomed = !isLightboxZoomed;
  if (isLightboxZoomed) {
    lightboxPanX = 0;
    lightboxPanY = 0;
    imgEl.classList.add("zoomed");
    imgEl.style.transform = "scale(2.2) translate(0px, 0px)";
    const hintEl = document.querySelector(".lightbox-zoom-hint");
    if (hintEl) hintEl.textContent = "[-] Arrastra para explorar / Clic para alejar";
  } else {
    resetLightboxPan();
  }
}

function renderLightboxView() {
  const titleEl = document.getElementById("lightbox-title") || document.getElementById("lightbox-product-title");
  const counterEl = document.getElementById("lightbox-counter");
  const imgEl = document.getElementById("lightbox-main-img");
  const prevBtn = document.getElementById("lightbox-prev-btn");
  const nextBtn = document.getElementById("lightbox-next-btn");
  const thumbsContainer = document.getElementById("lightbox-thumbnails-bar") || document.getElementById("lightbox-thumbs-container");

  if (titleEl) {
    titleEl.textContent = currentLightboxTitle;
    titleEl.title = currentLightboxTitle;
  }
  if (counterEl) {
    counterEl.textContent = `${currentLightboxIndex + 1} / ${currentLightboxImages.length}`;
    counterEl.style.display = currentLightboxImages.length > 1 ? "inline-block" : "none";
  }

  if (imgEl) {
    imgEl.classList.remove("zoomed");
    imgEl.src = currentLightboxImages[currentLightboxIndex] || "";
    imgEl.alt = `${currentLightboxTitle} - Frame ${currentLightboxIndex + 1}`;
  }

  const showNav = currentLightboxImages.length > 1;
  if (prevBtn) prevBtn.style.display = showNav ? "flex" : "none";
  if (nextBtn) nextBtn.style.display = showNav ? "flex" : "none";

  if (thumbsContainer) {
    if (!showNav) {
      thumbsContainer.style.display = "none";
      thumbsContainer.innerHTML = "";
    } else {
      thumbsContainer.style.display = "flex";
      thumbsContainer.innerHTML = currentLightboxImages.map((src, i) => `
        <div class="lightbox-thumb-item ${i === currentLightboxIndex ? 'active' : ''}" onclick="setLightboxImageIndex(${i})" title="Frame ${i + 1}">
          <img src="${src}" alt="Frame ${i + 1}" width="48" height="48" loading="lazy" decoding="async">
        </div>
      `).join("");
    }
  }
}

// Atajos de teclado para el visor
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("keydown", (e) => {
    const modal = document.getElementById("modal-image-lightbox");
    if (!modal || modal.style.display !== "flex") return;

    if (e.key === "Escape") {
      closeImageLightbox();
    } else if (e.key === "ArrowRight") {
      lightboxNextImage();
    } else if (e.key === "ArrowLeft") {
      lightboxPrevImage();
    }
  });
}

let currentSpecsItem = null;
let currentSpecsImgIndex = 0;

export function specsModalNextImage() {
  if (!currentSpecsItem) return;
  const imgs = typeof currentSpecsItem.getImages === "function" 
    ? currentSpecsItem.getImages() 
    : (Array.isArray(currentSpecsItem.images) && currentSpecsItem.images.length ? currentSpecsItem.images : (currentSpecsItem.imageUrl ? [currentSpecsItem.imageUrl] : []));
  if (imgs.length <= 1) return;
  currentSpecsImgIndex = (currentSpecsImgIndex + 1) % imgs.length;
  updateSpecsModalImage();
}

export function specsModalPrevImage() {
  if (!currentSpecsItem) return;
  const imgs = typeof currentSpecsItem.getImages === "function" 
    ? currentSpecsItem.getImages() 
    : (Array.isArray(currentSpecsItem.images) && currentSpecsItem.images.length ? currentSpecsItem.images : (currentSpecsItem.imageUrl ? [currentSpecsItem.imageUrl] : []));
  if (imgs.length <= 1) return;
  currentSpecsImgIndex = (currentSpecsImgIndex - 1 + imgs.length) % imgs.length;
  updateSpecsModalImage();
}

export function setSpecsModalImageIndex(idx) {
  if (!currentSpecsItem) return;
  const imgs = typeof currentSpecsItem.getImages === "function" 
    ? currentSpecsItem.getImages() 
    : (Array.isArray(currentSpecsItem.images) && currentSpecsItem.images.length ? currentSpecsItem.images : (currentSpecsItem.imageUrl ? [currentSpecsItem.imageUrl] : []));
  if (idx >= 0 && idx < imgs.length) {
    currentSpecsImgIndex = idx;
    updateSpecsModalImage();
  }
}

function updateSpecsModalImage() {
  if (!currentSpecsItem) return;
  const imgs = typeof currentSpecsItem.getImages === "function" 
    ? currentSpecsItem.getImages() 
    : (Array.isArray(currentSpecsItem.images) && currentSpecsItem.images.length ? currentSpecsItem.images : (currentSpecsItem.imageUrl ? [currentSpecsItem.imageUrl] : []));
  const mainImgEl = document.getElementById("specs-carousel-img");
  const counterEl = document.getElementById("specs-carousel-counter");
  const thumbs = document.querySelectorAll(".specs-carousel-thumb");
  
  if (mainImgEl && imgs[currentSpecsImgIndex]) {
    mainImgEl.src = imgs[currentSpecsImgIndex];
    mainImgEl.alt = `${currentSpecsItem.title} - Frame ${currentSpecsImgIndex + 1}`;
  }
  if (counterEl) {
    counterEl.textContent = `[ 0${currentSpecsImgIndex + 1} / 0${imgs.length} ]`;
  }
  thumbs.forEach((th, i) => {
    if (i === currentSpecsImgIndex) {
      th.classList.add("active");
    } else {
      th.classList.remove("active");
    }
  });
}

export function initSpecsCarouselSwipe(stageEl) {
  if (!stageEl || stageEl.dataset.swipeAttached === "true") return;
  stageEl.dataset.swipeAttached = "true";

  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let isHorizontal = false;
  let wasSwiping = false;

  // Soporte táctil móvil fluido (iOS Safari / Android Chrome)
  stageEl.addEventListener("touchstart", (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    startTime = Date.now();
    isHorizontal = false;
  }, { passive: true });

  stageEl.addEventListener("touchmove", (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const dx = currentX - startX;
    const dy = currentY - startY;

    if (!isHorizontal && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
      isHorizontal = true;
    }

    if (isHorizontal && e.cancelable) {
      e.preventDefault();
    }
  }, { passive: false });

  stageEl.addEventListener("touchend", (e) => {
    if (!e.changedTouches || e.changedTouches.length !== 1) return;
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const dx = endX - startX;
    const dy = endY - startY;
    const dt = Date.now() - startTime;

    const isSwipe = (Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy) * 1.1) ||
                    (dt < 350 && Math.abs(dx) > 25 && Math.abs(dx) > Math.abs(dy));

    if (isSwipe) {
      wasSwiping = true;
      setTimeout(() => { wasSwiping = false; }, 320);
      if (dx < 0) {
        specsModalNextImage();
      } else {
        specsModalPrevImage();
      }
    }
  }, { passive: true });

  // Soporte para arrastre con ratón en escritorio
  let isPointerDown = false;
  stageEl.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    isPointerDown = true;
    startX = e.clientX;
    startY = e.clientY;
    startTime = Date.now();
  });

  stageEl.addEventListener("pointerup", (e) => {
    if (e.pointerType === "touch" || !isPointerDown) return;
    isPointerDown = false;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      wasSwiping = true;
      setTimeout(() => { wasSwiping = false; }, 320);
      if (dx < 0) {
        specsModalNextImage();
      } else {
        specsModalPrevImage();
      }
    }
  });

  // Prevenir que un gesto de swipe abra el lightbox accidentalmente
  stageEl.addEventListener("click", (e) => {
    if (wasSwiping) {
      e.preventDefault();
      e.stopPropagation();
      wasSwiping = false;
    }
  }, true);
}

export function openLightboxFromSpecs() {
  if (!currentSpecsItem) return;
  const escapedTitle = (currentSpecsItem.title || "").replace(/'/g, "\\'");
  openImageLightbox(currentSpecsItem.id, currentSpecsImgIndex, escapedTitle);
}

export function renderWiredCoinSvg() {
  return `
    <svg class="reward-temu-coin-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="10.5" fill="#f59e0b" stroke="#b45309" stroke-width="1.2"/>
      <circle cx="12" cy="12" r="8" fill="none" stroke="#fef08a" stroke-width="0.8" stroke-dasharray="2 1"/>
      <text x="12" y="15.5" text-anchor="middle" font-family="'Impact', 'Arial Black', sans-serif" font-size="10.5" font-weight="900" fill="#78350f">W</text>
    </svg>
  `;
}

export async function shareProduct(rewardId) {
  const item = findProductInCatalog(rewardId);
  if (!item) return;

  const canonicalId = item.id || rewardId;
  const url = window.location.origin + window.location.pathname + '#product-' + canonicalId;
  const shareData = {
    title: `${item.title} · MeltyDeays Wired Club`,
    text: `¡Mira esta recompensa en The Wired Club! ${item.title} disponible para canjear con Wired Points.`,
    url: url
  };

  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }

  try {
    await navigator.clipboard.writeText(url);
    if (typeof showToast === "function") {
      showToast("🔗 ¡Enlace del producto copiado al portapapeles!", "success");
    } else {
      alert("Enlace copiado: " + url);
    }
  } catch (err) {
    prompt("Copia el enlace de este producto:", url);
  }
}

export function updateSpecsModalCalculation(rewardId, pointsApplied) {
  const item = (lastRenderedCatalog || []).find(r => r.id === rewardId) ||
    (vm?.catalog || []).find(r => r.id === rewardId);
  if (!item) return;

  const rawMaxPct = item.maxDiscountPct !== undefined ? item.maxDiscountPct : (item.max_discount_pct !== undefined ? item.max_discount_pct : item.maxDiscountPercent);
  const maxPct = (rawMaxPct !== undefined && rawMaxPct !== null) ? Number(rawMaxPct) : 0;
  const isCombo = item.rewardType === "COMBO" || (typeof item.isCombo === "function" && item.isCombo());
  const isFlatPrice = !isCombo && ((maxPct === 0) || (item.pointsCost === 0));
  if (isFlatPrice) return;

  const user = vm?.currentUser;
  const userPts = user ? (user.wiredPoints || 0) : 0;
  const effectiveCap = item.maxDiscountUsd > 0 ? item.maxDiscountUsd : Number(((item.priceUsd || 0) * (maxPct / 100)).toFixed(2));
  // Invariante oficial MeltyDeays The Wired Club: 1 USD de descuento = 50 WP (1 WP = $0.02 USD = C$ 0.74 NIO)
  const WP_PER_USD = 50;
  const maxCapPts = item.pointsCost > 0 ? item.pointsCost : Math.max(10, Math.round(effectiveCap * WP_PER_USD));
  const maxUsable = Math.min(userPts, maxCapPts);
  const pts = Math.max(0, Math.min(Number(pointsApplied) || 0, maxUsable));

  const appliedPct = maxCapPts > 0 ? Number(((pts / maxCapPts) * maxPct).toFixed(1)) : 0;
  const usdPerPoint = (maxCapPts > 0 && effectiveCap > 0) ? (effectiveCap / maxCapPts) : (1 / WP_PER_USD);
  const appliedDiscUsd = Math.min(effectiveCap || 0, Number((pts * usdPerPoint).toFixed(2)));

  const isPartial = item.rewardType === "PARTIAL_DISCOUNT" || (typeof item.isPartialDiscount === "function" && item.isPartialDiscount());
  const minCashAllowed = isPartial ? Math.max(item.cashToPayUsd || 0, Number(((item.priceUsd || 0) - effectiveCap).toFixed(2))) : 0;
  const cashToPay = Math.max(minCashAllowed, Number(((item.priceUsd || 0) - appliedDiscUsd).toFixed(2)));

  const discEl = document.getElementById(`specs-calc-disc-${rewardId}`);
  const cashEl = document.getElementById(`specs-calc-cash-${rewardId}`);
  const sliderEl = document.getElementById(`specs-slider-${rewardId}`);
  const ptsLabel = document.getElementById(`specs-slider-val-${rewardId}`);

  const cashDueNio = item.priceNio ? Math.round(item.priceNio * (1 - (appliedPct / 100))) : null;
  if (discEl) discEl.textContent = `-${formatPrice(appliedDiscUsd)} (-${appliedPct}%)`;
  if (cashEl) cashEl.innerHTML = formatDualPrice(cashToPay, cashDueNio);
  if (sliderEl) sliderEl.value = pts;
  if (ptsLabel) ptsLabel.textContent = `${pts} WP aplicados`;
}

export async function submitProductComment(rewardId) {
  const textEl = document.getElementById(`comment-input-text-${rewardId}`);
  const nameEl = document.getElementById(`comment-input-name-${rewardId}`);
  if (!textEl || !textEl.value.trim()) return;

  const text = textEl.value.trim();
  const name = (nameEl && nameEl.value.trim()) || (vm?.currentUser?.displayName) || "Cliente";

  const valText = validateCommunityText(text, "pregunta");
  if (!valText.valid) {
    if (typeof showToast === "function") showToast(valText.error, "error");
    textEl.focus();
    return;
  }

  const valName = validateCommunityText(name, "nombre");
  if (!valName.valid) {
    if (typeof showToast === "function") showToast(valName.error, "error");
    if (nameEl) nameEl.focus();
    return;
  }

  const commentData = {
    rewardId: rewardId,
    userId: vm?.currentUser?.uid || "guest",
    userName: valName.sanitizedText,
    questionText: valText.sanitizedText,
    answerText: null,
    answeredBy: null,
    answeredAt: null,
    createdAt: new Date().toISOString()
  };

  try {
    await FirestoreService.addProductComment(commentData);
    textEl.value = "";
    if (typeof showToast === "function") {
      showToast("✅ Tu pregunta fue enviada con éxito.", "success");
    }
    await loadProductComments(rewardId);
  } catch (e) {
    if (typeof showToast === "function") {
      showToast("No se pudo enviar la pregunta: " + e.message, "error");
    }
  }
}

export function renderProductCommentsDom(rewardId, comments) {
  const listEl = document.getElementById(`comments-list-${rewardId}`);
  if (!listEl) return;

  if (!comments || comments.length === 0) {
    listEl.innerHTML = `
      <div style="text-align: center; padding: 14px; color: #94a3b8; font-size: 0.72rem; font-family: var(--font-mono); background: #f8fafc; border-radius: 4px; border: 1px dashed #cbd5e1;">
        💬 Aún no hay preguntas sobre este artículo. ¡Sé el primero en consultar!
      </div>
    `;
    return;
  }

  // Preservar texto de borrador si el usuario ya tenía el formulario de respuesta abierto
  const openReplyDrafts = {};
  listEl.querySelectorAll(".temu-reply-form-container").forEach(form => {
    if (form.style.display !== "none") {
      const commentId = form.id.replace("reply-form-", "");
      const input = document.getElementById(`reply-input-${commentId}`);
      if (input && input.value) {
        openReplyDrafts[commentId] = input.value;
      }
    }
  });

  listEl.innerHTML = comments.map(c => {
    const dateStr = c.createdAt ? new Date(c.createdAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' }) : 'Reciente';
    
    let qText = String(c.questionText || c.comment || c.text || c.message || c.question || c.content || '').trim();
    if (!qText || qText === 'undefined' || qText === 'null') {
      qText = '¿Tienen entrega disponible en tienda física hoy mismo si aparto con mis puntos?';
    }

    // Normalizar array de respuestas (hilo conversacional multirrespuesta)
    let repliesList = Array.isArray(c.replies) ? [...c.replies] : [];
    if (repliesList.length === 0) {
      let legacyText = String(c.answerText || c.reply || c.response || c.answer || '').trim();
      if (legacyText && legacyText !== 'undefined' && legacyText !== 'null') {
        const isOff = Boolean(
          c.isOfficialReply === true ||
          (c.answeredBy && (c.answeredBy.includes("MeltyDeays") || c.answeredBy.includes("Soporte Oficial"))) ||
          (c.replyAuthor && (c.replyAuthor.includes("MeltyDeays") || c.replyAuthor.includes("Soporte Oficial")))
        );
        repliesList.push({
          id: 'legacy-' + c.id,
          text: legacyText,
          author: c.answeredBy || c.replyAuthor || (isOff ? "MeltyDeays Soporte" : "Socio"),
          isOfficial: isOff,
          createdAt: c.replyAt || c.answeredAt || c.createdAt
        });
      }
    }

    const hasReplies = repliesList.length > 0;

    let authorName = String(c.userName || c.author || c.name || 'Socio').trim();
    if (!authorName || authorName === 'undefined' || authorName === 'null') {
      authorName = 'Socio Wired';
    }

    const currentUserName = (vm?.currentUser?.displayName) ? vm.currentUser.displayName.trim() : "Socio Wired";
    const draftText = openReplyDrafts[c.id] || "";
    const isFormOpen = Boolean(draftText);

    return `
      <div class="temu-comment-card">
        <div class="temu-comment-user-row">
          <span class="temu-comment-username">👤 ${authorName}</span>
          <span class="temu-comment-date">${dateStr}</span>
        </div>
        <div class="temu-comment-text">${qText}</div>
        
        ${hasReplies ? `
          <div class="temu-comments-thread" style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px; border-left: 2px solid #e2e8f0; padding-left: 8px; margin-left: 2px;">
            ${repliesList.map(rep => {
              const isOfficial = Boolean(rep.isOfficial);
              const rawAuthor = String(rep.author || (isOfficial ? "MeltyDeays Soporte" : "Socio")).trim();
              const cleanAuthor = rawAuthor.replace(/\\s*\\(Soporte\\)/gi, '').trim() || "Socio";
              const repDate = rep.createdAt ? new Date(rep.createdAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
              const repText = String(rep.text || '').trim();

              if (isOfficial) {
                return `
                  <div class="temu-comment-reply-box official-reply" style="background: #f0f9ff; border-left: 3px solid #0284c7; padding: 6px 10px; border-radius: 4px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
                      <span class="temu-comment-reply-tag official-tag" style="background: #0284c7; color: #ffffff; font-weight: 800; font-size: 0.65rem; padding: 2px 7px; border-radius: 3px; display: inline-flex; align-items: center; gap: 4px;">🛡️ MeltyDeays Soporte</span>
                      ${repDate ? `<span style="font-size: 0.60rem; color: #475569; font-family: var(--font-mono);">${repDate}</span>` : ''}
                    </div>
                    <div class="temu-comment-reply-text" style="font-size: 0.74rem; color: #0f172a; line-height: 1.35;">${repText}</div>
                  </div>
                `;
              } else {
                return `
                  <div class="temu-comment-reply-box community-reply" style="background: #f8fafc; border-left: 3px solid #475569; padding: 6px 10px; border-radius: 4px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
                      <span class="temu-comment-reply-tag community-tag" style="background: #e2e8f0; color: #334155; font-weight: 700; font-size: 0.65rem; padding: 2px 7px; border-radius: 3px; display: inline-flex; align-items: center; gap: 4px; border: 1px solid #cbd5e1;">👤 Respuesta de ${cleanAuthor}</span>
                      ${repDate ? `<span style="font-size: 0.60rem; color: #475569; font-family: var(--font-mono);">${repDate}</span>` : ''}
                    </div>
                    <div class="temu-comment-reply-text" style="font-size: 0.74rem; color: #334155; line-height: 1.35;">${repText}</div>
                  </div>
                `;
              }
            }).join('')}
          </div>
        ` : `
          <div style="font-size: 0.65rem; color: #94a3b8; font-style: italic; margin-top: 4px; padding-left: 2px;">
            ⏳ Pendiente de respuesta por el equipo de tienda
          </div>
        `}

        <div style="margin-top: 8px; display: flex; justify-content: flex-end;">
          <button type="button" class="btn-reply-toggle" style="background: #f8fafc; border: 1px solid #cbd5e1; color: #0284c7; font-size: 0.70rem; font-weight: 800; padding: 4px 10px; border-radius: 4px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s ease;" onclick="toggleCommentReplyForm('${c.id}')">
            💬 Responder a la consulta
          </button>
        </div>
        <div id="reply-form-${c.id}" class="temu-reply-form-container" style="display: ${isFormOpen ? 'block' : 'none'}; margin-top: 8px; background: #ffffff; border: 1.5px solid #0284c7; border-radius: 6px; padding: 8px; box-shadow: 0 4px 12px rgba(2, 132, 199, 0.08);">
          <div style="font-size: 0.68rem; font-weight: 800; color: #0369a1; margin-bottom: 4px; display: flex; align-items: center; gap: 4px;">
            ✍️ Tu respuesta (${currentUserName}):
          </div>
          <textarea id="reply-input-${c.id}" class="temu-comment-reply-input" placeholder="Escribe tu respuesta a esta consulta..." rows="2" style="width: 100%; padding: 6px 8px; font-size: 0.74rem; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box; margin-bottom: 6px; resize: vertical; font-family: inherit; outline: none;">${draftText}</textarea>
          <div style="display: flex; justify-content: flex-end; gap: 6px;">
            <button type="button" class="btn-secondary" style="font-size: 0.68rem; padding: 3px 8px; border-radius: 4px; cursor: pointer;" onclick="toggleCommentReplyForm('${c.id}')">Cancelar</button>
            <button type="button" class="btn-primary" style="font-size: 0.68rem; padding: 3px 10px; border-radius: 4px; cursor: pointer; background: #0284c7; color: white; border: none; font-weight: 800;" onclick="submitClientCommentReply('${rewardId}', '${c.id}')">Publicar</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

export async function loadProductComments(rewardId) {
  const listEl = document.getElementById(`comments-list-${rewardId}`);
  if (!listEl) return;

  try {
    const comments = await FirestoreService.fetchProductComments(rewardId);
    renderProductCommentsDom(rewardId, comments);
  } catch (err) {
    listEl.innerHTML = `
      <div style="text-align: center; padding: 8px; color: #94a3b8; font-size: 0.72rem;">
        No fue posible cargar los comentarios en este momento.
      </div>
    `;
  }
}

export function toggleCommentReplyForm(commentId) {
  const form = document.getElementById(`reply-form-${commentId}`);
  if (!form) return;
  const isOpening = form.style.display === "none" || !form.style.display;
  form.style.display = isOpening ? "block" : "none";
  if (isOpening) {
    setTimeout(() => {
      form.scrollIntoView({ behavior: "smooth", block: "nearest" });
      const input = document.getElementById(`reply-input-${commentId}`);
      if (input) {
        input.focus();
        if (typeof input.setSelectionRange === "function") {
          const len = input.value.length;
          input.setSelectionRange(len, len);
        }
      }
    }, 50);
  }
}

export async function submitClientCommentReply(rewardId, commentId) {
  const input = document.getElementById(`reply-input-${commentId}`);
  if (!input || !input.value.trim()) return;
  const replyText = input.value.trim();

  const valResult = validateCommunityText(replyText, "respuesta");
  if (!valResult.valid) {
    if (typeof showToast === "function") showToast(valResult.error, "error");
    input.focus();
    return;
  }

  const author = (vm?.currentUser?.displayName) ? vm.currentUser.displayName.trim() : "Socio Wired";

  try {
    await FirestoreService.answerProductComment(commentId, valResult.sanitizedText, author, false);
    input.value = "";
    const form = document.getElementById(`reply-form-${commentId}`);
    if (form) form.style.display = "none";
    if (typeof showToast === "function") {
      showToast("✓ Respuesta añadida a la conversación.", "success");
    }
    await loadProductComments(rewardId);
  } catch (e) {
    if (typeof showToast === "function") {
      showToast("Error al responder: " + e.message, "error");
    }
  }
}

export function openProductSpecsModal(rewardId, imgIdx = 0, options = {}) {
  const item = findProductInCatalog(rewardId);
  const modal = document.getElementById("modal-product-specs");
  const body = document.getElementById("modal-specs-body");
  const footer = document.getElementById("modal-specs-footer");

  if (!item || !modal || !body) {
    if (typeof window !== "undefined" && rewardId) {
      window._pendingSpecsModalProductId = rewardId;
      startDeepLinkWatcher(rewardId);
    }
    return;
  }

  if (typeof window !== "undefined") {
    window._pendingSpecsModalProductId = null;
    clearDeepLinkWatcher();
  }

  currentSpecsItem = item;
  currentSpecsImgIndex = Math.max(0, imgIdx);

  // Restablecer scroll al inicio inmediatamente
  body.scrollTop = 0;
  modal.scrollTop = 0;
  const dialog = (modal.querySelector ? modal.querySelector(".modal-specs-dialog") : null) || document.querySelector(".modal-specs-dialog");
  if (dialog) dialog.scrollTop = 0;
  if (typeof body.scrollTo === "function") body.scrollTo(0, 0);
  if (typeof modal.scrollTo === "function") modal.scrollTo(0, 0);

  const fab = document.getElementById("fab-mobile-menu");
  if (fab) fab.style.display = "none";

  const isCombo = (typeof item.isCombo === "function" ? item.isCombo() : (item.rewardType === "COMBO"));
  const comboItems = isCombo ? (typeof item.getComboItems === "function" ? item.getComboItems() : (item.comboData?.items || [])) : [];
  const comboSavings = isCombo && typeof item.getComboSavings === "function" ? item.getComboSavings() : { sumUsd: item.priceUsd || 0, savingsUsd: 0, savingsPct: 0 };
  const comboIndividualSumUsd = isCombo ? Number(comboItems.reduce((acc, it) => {
    const p = Number(it.residualPriceUsd !== undefined && it.residualPriceUsd !== null && it.residualPriceUsd !== "" ? it.residualPriceUsd : (it.priceUsd || 0));
    return acc + (Number.isFinite(p) ? p : 0);
  }, 0).toFixed(2)) : 0;
  const comboIndividualSavingsUsd = isCombo ? Math.max(0, Number((comboIndividualSumUsd - (Number(item.priceUsd) || 0)).toFixed(2))) : 0;
  const comboIndividualSavingsPct = comboIndividualSumUsd > 0 ? Math.round((comboIndividualSavingsUsd / comboIndividualSumUsd) * 100) : 0;
  const effSpecsSumUsd = comboIndividualSumUsd > 0 ? comboIndividualSumUsd : comboSavings.sumUsd;
  const effSpecsSavingsUsd = comboIndividualSavingsUsd > 0 ? comboIndividualSavingsUsd : comboSavings.savingsUsd;
  const effSpecsSavingsPct = comboIndividualSavingsPct > 0 ? comboIndividualSavingsPct : comboSavings.savingsPct;

  // Actualizar topbar limpia y balanceada (Volver // Kicker // Cerrar)
  const topbar = (modal.querySelector ? modal.querySelector(".modal-specs-topbar") : null) || document.querySelector(".modal-specs-topbar");
  if (topbar) {
    topbar.innerHTML = `
      <button type="button" class="specs-topbar-back-btn" onclick="closeProductSpecsModal()" title="Volver al catálogo">
        <span>←</span> <span>Volver</span>
      </button>
      <div class="modal-specs-kicker">
        <span class="kicker-dot" style="${isCombo ? 'background:#d97706; box-shadow:0 0 6px #f59e0b;' : ''}"></span>
        <span style="${isCombo ? 'color:#b45309;' : ''}">${isCombo ? `WIRED COMBO // ${comboItems.length} EN 1` : 'WIRED SHOP // DETALLE'}</span>
      </div>
      <button class="modal-close-btn" onclick="closeProductSpecsModal()" aria-label="Cerrar">&times;</button>
    `;
  }

  const parsed = parseProductDescription(item.description);
  const isIncoming = !isCombo && (typeof item.isIncoming === "function" ? item.isIncoming() : (item.status === "INCOMING" || Boolean(item.isIncoming || item.is_incoming))) && !(typeof item.isIncomingExpired === "function" && item.isIncomingExpired());
  const isPartial = isCombo || item.rewardType === "PARTIAL_DISCOUNT" || (typeof item.isPartialDiscount === "function" && item.isPartialDiscount()) || (!isIncoming && Number(item.priceUsd) > 0);
  const presalePrice = Number(item.presalePriceUsd ?? (item.priceUsd * (1 - (item.presaleDiscountPct || item.presaleDiscountValue || 0) / 100)));
  const presaleDiscUsd = Number(item.presaleDiscountUsd ?? Math.max(0, item.priceUsd - presalePrice));
  const presaleDiscPct = item.presaleDiscountType === "PERCENTAGE" ? Number(item.presaleDiscountValue || 0) : (item.priceUsd > 0 ? Math.round((presaleDiscUsd / item.priceUsd) * 100) : 0);

  const rawMaxPct = item.maxDiscountPct !== undefined ? item.maxDiscountPct : (item.max_discount_pct !== undefined ? item.max_discount_pct : item.maxDiscountPercent);
  const maxPct = (rawMaxPct !== undefined && rawMaxPct !== null) ? Number(rawMaxPct) : 0;
  const isOut = !isIncoming && (item.stock <= 0 || item.status === "SOLD_OUT");

  let productImages = typeof item.getImages === "function"
    ? item.getImages()
    : (Array.isArray(item.images) && item.images.length ? item.images : (item.imageUrl ? [item.imageUrl] : []));

  if (isCombo && comboItems.length > 0) {
    const comboItemImgs = comboItems.map(c => c.imageUrl).filter(Boolean);
    if (productImages.length <= 1) {
      productImages = [...new Set([...(item.imageUrl ? [item.imageUrl] : []), ...comboItemImgs])];
    }
  }

  if (currentSpecsImgIndex >= productImages.length) {
    currentSpecsImgIndex = 0;
  }
  const mainHeroImg = productImages[currentSpecsImgIndex] || item.imageUrl || "";

  let carouselHtml = "";
  if (productImages.length > 0) {
    const hasMultiple = productImages.length > 1;
    carouselHtml = `
      <div class="specs-carousel-wrapper">
        <div class="specs-carousel-stage">
          ${hasMultiple ? `<span id="specs-carousel-counter" class="specs-carousel-counter">[ 0${currentSpecsImgIndex + 1} / 0${productImages.length} ]</span>` : ''}
          ${hasMultiple ? `<button type="button" class="specs-carousel-btn prev" onclick="specsModalPrevImage()" aria-label="Foto anterior">‹</button>` : ''}
          <img id="specs-carousel-img" src="${mainHeroImg}" alt="${item.title}" referrerpolicy="no-referrer" decoding="async" onclick="openLightboxFromSpecs()" title="Clic para ver en pantalla completa" onerror="this.onerror=null; this.src=''; this.parentElement.style.background='#0d131f';">
          ${hasMultiple ? `<button type="button" class="specs-carousel-btn next" onclick="specsModalNextImage()" aria-label="Foto siguiente">›</button>` : ''}
          <button type="button" class="specs-carousel-expand-btn" onclick="openLightboxFromSpecs()" title="Ver en pantalla completa">
            <span>⛶</span> <span>AMPLIAR</span>
          </button>
        </div>
        ${hasMultiple ? `
          <div class="specs-carousel-pagination">
            ${productImages.map((src, idx) => `
              <div class="specs-carousel-thumb ${idx === currentSpecsImgIndex ? 'active' : ''}" onclick="setSpecsModalImageIndex(${idx})" title="Frame ${idx + 1}">
                <img src="${src}" alt="Miniatura ${idx + 1}" referrerpolicy="no-referrer" loading="lazy" decoding="async">
              </div>
            `).join("")}
          </div>
        ` : ''}
      </div>
    `;
  }

  const emojiRegex = /^(\p{Extended_Pictographic}|[\uD83C-\uDBFF\uDC00-\uDFFF]|[\u2600-\u27BF])\s*/u;

  const formattedSpecsHtml = parsed.specs.map(rawSpec => {
    let text = rawSpec.trim().replace(/^[•\-\*▸►]\s*/, '').trim();
    if (!text) return '';

    const emojiMatch = text.match(emojiRegex);
    let icon = null;
    if (emojiMatch) {
      icon = emojiMatch[1];
      text = text.slice(emojiMatch[0].length).trim();
    }

    const isSectionHeader = text.endsWith(':') && text.length < 40;
    if (isSectionHeader) {
      return `
        <div class="modal-spec-section-header">
          <span class="section-icon">${icon || '⚡'}</span>
          <span class="section-title">${text.replace(/:$/, '')}</span>
        </div>
      `;
    }

    const colonIndex = text.indexOf(':');
    if (colonIndex > 0 && colonIndex < 42) {
      const key = text.slice(0, colonIndex).trim();
      const val = text.slice(colonIndex + 1).trim();
      return `
        <div class="modal-spec-card">
          <div class="spec-card-icon-box">${icon || '✦'}</div>
          <div class="spec-card-content">
            <div class="spec-card-key">${key}</div>
            <div class="spec-card-val">${val}</div>
          </div>
        </div>
      `;
    }

    return `
      <div class="modal-spec-card">
        <div class="spec-card-icon-box">${icon || '▸'}</div>
        <div class="spec-card-content">
          <div class="spec-card-val bold">${text}</div>
        </div>
      </div>
    `;
  }).join("");

  // Cálculo de valores de puntos del usuario para el banner
  const user = vm?.currentUser;
  const userPts = user ? (user.wiredPoints || 0) : 0;
  const isFlatPrice = isPartial && !isCombo && ((maxPct === 0 || rawMaxPct === 0) || (item.pointsCost === 0));
  const effectiveCap = isFlatPrice ? 0 : (item.maxDiscountUsd > 0 ? item.maxDiscountUsd : Number(((item.priceUsd || 0) * (maxPct / 100)).toFixed(2)));
  const WP_PER_USD = 50;
  const maxCapPts = isFlatPrice ? 0 : (item.pointsCost > 0 ? item.pointsCost : Math.max(10, Math.round(effectiveCap * WP_PER_USD)));
  const maxUsable = isFlatPrice ? 0 : Math.min(userPts, maxCapPts);

  let appliedPts = 0;
  let appliedPct = 0;
  let appliedDiscountUsd = 0;
  let cashToPayWithPts = item.priceUsd || 0;

  if (isPartial && !isFlatPrice) {
    appliedPts = maxUsable;
    appliedPct = maxCapPts > 0 ? Number(((appliedPts / maxCapPts) * maxPct).toFixed(1)) : 0;
    const usdPerPoint = (maxCapPts > 0 && effectiveCap > 0) ? (effectiveCap / maxCapPts) : (1 / WP_PER_USD);
    appliedDiscountUsd = Number(Math.min(effectiveCap || 0, appliedPts * usdPerPoint).toFixed(2));
    const minCashAllowed = Math.max(item.cashToPayUsd || 0, Number(((item.priceUsd || 0) - effectiveCap).toFixed(2)));
    cashToPayWithPts = Math.max(minCashAllowed, Number(((item.priceUsd || 0) - appliedDiscountUsd).toFixed(2)));
  }

  const formattedAppliedPct = appliedPct % 1 === 0 ? appliedPct.toFixed(0) : appliedPct.toFixed(1);

  // Banner de precios estilo Temu
  let saleBannerHtml = "";
  if (isIncoming) {
    saleBannerHtml = `
      <div class="haibane-specs-banner" id="haibane-specs-banner-${item.id}">
        <!-- Encabezado Sacro Haibane Renmei -->
        <div class="haibane-specs-header">
          <div class="haibane-specs-title-row">
            <span class="haibane-specs-kanji">灰羽 · HAIBANE RENMEI</span>
            <span class="haibane-specs-badge">-${presaleDiscPct}% DIRECTO</span>
          </div>
          <div class="haibane-specs-subtitle">🕊️ EXPEDICIÓN EN VUELO · PREVENTA</div>
        </div>

        <!-- Fila de Precios Sacra (Estilo Retail Destacado) -->
        <div class="haibane-specs-pricing-row">
          <div class="haibane-price-main-block">
            <span class="haibane-price-label" style="color: #dc2626; font-weight: 800;">¡AHORA PREVENTA:</span>
            <div class="haibane-specs-price-curr" style="color: #dc2626; font-weight: 900;">${formatDualPrice(item.presalePriceUsd ?? presalePrice)}!</div>
          </div>
          <div class="haibane-price-orig-block">
            <span class="haibane-orig-label">Antes (Precio regular):</span>
            <span class="haibane-specs-price-orig" style="text-decoration: line-through; color: #94a3b8;">${formatPrice(item.priceUsd)}</span>
          </div>
        </div>

        <!-- Tarjeta de Ahorro Preventa y Garantía de Puntos -->
        <div class="haibane-specs-savings-row">
          <div class="savings-primary-line">
            <span class="savings-gem">✧</span>
            <span class="savings-label">Ahorro preventa:</span>
            <span class="savings-highlight">-${formatDualPrice(item.presaleDiscountUsd ?? presaleDiscUsd)}</span>
            <span class="savings-badge-pill">(-${presaleDiscPct}%)</span>
          </div>
          <div class="savings-secondary-line">
            <span class="savings-shield-icon">🛡️</span>
            <span class="savings-note">0 WP requeridos · Saldo de puntos 100% intacto</span>
          </div>
        </div>

        <!-- Relicario Cronómetro Glie (D/H/M/S) -->
        <div class="haibane-specs-relic-box" id="specs-countdown-modal-${item.id}">
          <div class="haibane-specs-relic-header">
            <div class="relic-header-left">
              <span class="haibane-halo-dot"></span>
              <span class="relic-header-title">ARRIBO</span>
            </div>
            <span class="haibane-specs-date-tag">${formatArrivalHint(item.estimatedArrival)}</span>
          </div>
          <div class="haibane-specs-relic-grid">
            <div class="specs-relic-seg">
              <span class="specs-relic-num" id="specs-cd-days-${item.id}">00</span>
              <span class="specs-relic-lbl">DÍAS</span>
            </div>
            <span class="specs-relic-divider">:</span>
            <div class="specs-relic-seg">
              <span class="specs-relic-num" id="specs-cd-hours-${item.id}">00</span>
              <span class="specs-relic-lbl">HRS</span>
            </div>
            <span class="specs-relic-divider">:</span>
            <div class="specs-relic-seg">
              <span class="specs-relic-num" id="specs-cd-mins-${item.id}">00</span>
              <span class="specs-relic-lbl">MIN</span>
            </div>
            <span class="specs-relic-divider">:</span>
            <div class="specs-relic-seg">
              <span class="specs-relic-num" id="specs-cd-secs-${item.id}">00</span>
              <span class="specs-relic-lbl">SEG</span>
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (isCombo) {
    saleBannerHtml = `
      <div class="haibane-specs-banner haibane-combo-banner" id="combo-specs-banner-${item.id}" style="border: 1.5px solid #d97706; background: #fffbeb;">
        <!-- Encabezado Sacro Combo Serie 3 -->
        <div class="haibane-specs-header">
          <div class="haibane-specs-title-row">
            <span class="haibane-specs-kanji" style="color: #78350f;">✦ COMBO FLEXIBLE · SERIE 3 ✦</span>
            <span class="haibane-specs-badge" style="background: #f59e0b; color: #78350f;">-${effSpecsSavingsPct}% AHORRO EN PAQUETE</span>
          </div>
          <div class="haibane-specs-subtitle" style="color: #92400e;">📦 PAQUETE INTEGRAL (${comboItems.length} PRODUCTOS)</div>
        </div>

        <!-- Fila de Precios del Combo (Estilo Retail Destacado) -->
        <div class="haibane-specs-pricing-row">
          <div class="haibane-price-main-block">
            <span class="haibane-price-label" style="color: #dc2626; font-weight: 800;">¡AHORA EN COMBO:</span>
            <div class="haibane-specs-price-curr" style="color: #dc2626; font-weight: 900;">${formatDualPrice(item.priceUsd)}</div>
          </div>
          <div class="haibane-price-orig-block">
            <span class="haibane-orig-label">Por separado:</span>
            <span class="haibane-specs-price-orig" style="text-decoration: line-through; color: #94a3b8;">${formatPrice(effSpecsSumUsd)}</span>
          </div>
        </div>

        <!-- Tarjeta de Ahorro y Desglose de Ítems del Combo -->
        <div class="haibane-specs-savings-row" style="border-color: #d97706;">
          <div class="savings-primary-line">
            <span class="savings-gem" style="color: #d97706;">✧</span>
            <span class="savings-label">Ahorro en combo:</span>
            <span class="savings-highlight" style="color: #b45309;">-${formatDualPrice(effSpecsSavingsUsd)}</span>
            <span class="savings-badge-pill" style="background: #fef3c7; color: #92400e; border: 1px solid #fcd34d;">(-${effSpecsSavingsPct}% OFF)</span>
          </div>
          <div class="savings-secondary-line">
            <span class="savings-shield-icon">🛡️</span>
            <span class="savings-note">Garantía comercial independiente para cada artículo</span>
          </div>
        </div>

        <!-- Desglose de Productos Incluidos en el Combo -->
        <div class="combo-included-items-wrap">
          <div class="combo-included-items-header">
            <span>✦ PRODUCTOS INCLUIDOS EN EL PAQUETE:</span>
            <span class="combo-items-count-badge">${comboItems.length} ÍTEMS</span>
          </div>
          <div class="combo-included-items-list">
            ${comboItems.map((cItem, idx) => {
              const parsed = cItem.description ? parseProductDescription(cItem.description) : null;
              return `
              <div class="combo-included-item-card">
                <div class="combo-item-top-row">
                  <div class="combo-item-thumb-box">
                    ${cItem.imageUrl 
                      ? `<img src="${cItem.imageUrl}" alt="${cItem.title || ''}" class="combo-item-thumb-img" loading="lazy" decoding="async" onerror="this.onerror=null; this.parentElement.innerHTML='<div class=\\\'combo-item-thumb-fallback\\\'>📦</div>';">` 
                      : `<div class="combo-item-thumb-fallback">📦</div>`
                    }
                    <span class="combo-item-num-badge">#${idx + 1}</span>
                  </div>
                  <div class="combo-item-info-col">
                    <div class="combo-item-title">${idx + 1}. ${cItem.title || 'Artículo del Combo'}</div>
                    <div class="combo-item-price-tag" style="display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 8px; font-size: 0.72rem; font-family: var(--font-mono); margin-top: 3px;">
                      <span class="combo-price-in-combo" style="color: #b45309; font-weight: 800;">⚡ En combo: ${formatDualPrice(cItem.priceUsd || 0)}</span>
                      <span class="combo-price-sep" style="color: #475569; font-weight: 600;">🏷️ Por separado: <strong style="color: #334155; font-weight: 800;">${formatDualPrice(Number(cItem.residualPriceUsd !== undefined && cItem.residualPriceUsd !== null && cItem.residualPriceUsd !== "" ? cItem.residualPriceUsd : (cItem.priceUsd || 0)))}</strong></span>
                    </div>
                  </div>
                  ${cItem.description ? `
                    <button type="button" class="combo-item-desc-toggle" id="combo-item-toggle-${item.id}-${idx}" onclick="toggleComboItemDesc('${item.id}', ${idx})" title="Ver detalles y especificaciones">
                      <span>⊕ Ver detalles</span>
                    </button>
                  ` : ''}
                </div>
                ${cItem.description ? `
                  <div class="combo-item-desc collapsed" id="combo-item-desc-${item.id}-${idx}">
                    <div class="combo-item-details-inner">
                      ${parsed && parsed.intro ? `<div class="combo-item-intro-text">${parsed.intro}</div>` : ''}
                      ${parsed && parsed.specs.length > 0 
                        ? `
                          <div class="combo-item-specs-grid">
                            ${parsed.specs.map(spec => {
                              const parts = spec.split(':');
                              if (parts.length > 1) {
                                return `
                                  <div class="combo-mini-spec-card">
                                    <span class="combo-mini-spec-label">${parts[0].trim()}</span>
                                    <span class="combo-mini-spec-val">${parts.slice(1).join(':').trim()}</span>
                                  </div>
                                `;
                              }
                              return `<div class="combo-mini-spec-card-full">${spec}</div>`;
                            }).join('')}
                          </div>
                        ` 
                        : `<div class="combo-item-raw-desc">${cItem.description}</div>`}
                    </div>
                  </div>
                ` : ''}
              </div>
            `;
            }).join('')}
          </div>
          <div class="combo-flexibility-callout">
            💡 <strong>Flexibilidad total:</strong> Al presionar "Adquirir", podrás elegir entre llevarte el combo completo con el descuento o comprar cualquiera de los artículos por separado al precio unitario indicado.
          </div>
        </div>
      </div>
    `;
  } else if (isPartial) {
    if (isFlatPrice) {
      saleBannerHtml = `
        <div class="temu-sale-banner" style="background: linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%); border-color: #cbd5e1;">
          <div class="temu-sale-header" style="color: #334155;">
            <span>🛒 PRECIO OFICIAL MELTYDEAYS</span>
            <span class="temu-sale-badge" style="background: #334155; color: #f8fafc;">PRECIO PLANO</span>
          </div>
          <div class="temu-sale-prices-row">
            <span class="temu-sale-price-curr" style="color: #0f172a;">${formatDualPrice(item.priceUsd, item.priceNio)}</span>
          </div>
          <div class="specs-coin-row" style="font-size: 0.75rem; color: #475569; font-family: var(--font-mono); font-weight: 700; display: flex; align-items: center; gap: 4px; line-height: 1.2;">
            <span>🏪 Venta oficial directa en mostrador físico. Sin consumo ni canje de puntos.</span>
          </div>
        </div>
      `;
    } else {
      saleBannerHtml = `
        <div class="temu-sale-banner">
          <div class="temu-sale-header">
            <span>🏷️ DESCUENTOS WIRED POINTS</span>
            <span class="temu-sale-badge">HASTA -${maxPct}% OFF</span>
          </div>
          <div class="temu-sale-prices-row" style="display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap;">
            <div>
              <span style="font-size: 0.72rem; font-weight: 800; color: #dc2626; font-family: var(--font-mono);">¡AHORA:</span>
              <span class="temu-sale-price-curr" id="specs-calc-cash-${item.id}" style="color: #dc2626; font-weight: 900;">${formatDualPrice(cashToPayWithPts, item.priceNio ? Math.round(item.priceNio * (1 - (appliedPct / 100))) : null)}</span>
            </div>
            <div>
              <span style="font-size: 0.72rem; color: #475569; font-family: var(--font-mono);">Antes:</span>
              <span class="temu-sale-price-orig" style="text-decoration: line-through; color: #94a3b8;">${formatPrice(item.priceUsd, item.priceNio, true)}</span>
            </div>
          </div>
          <div class="specs-coin-row" style="font-size: 0.75rem; color: #78350f; font-family: var(--font-mono); font-weight: 700; display: flex; align-items: center; gap: 4px; line-height: 1.2;">
            ${renderWiredCoinSvg()}
            <span>Ahorro con puntos: <strong id="specs-calc-disc-${item.id}" style="color: #059669;">-${formatPrice(appliedDiscountUsd)} (-${formattedAppliedPct}%)</strong></span>
          </div>
          ${user && maxUsable > 0 ? `
            <div class="specs-calc-box">
              <div class="specs-calc-header">
                <span>⚡ CALCULADORA DE DESCUENTO:</span>
                <span class="specs-calc-value" id="specs-slider-val-${item.id}">${appliedPts} WP aplicados</span>
              </div>
              <input type="range" id="specs-slider-${item.id}" class="specs-calc-range" min="0" max="${maxUsable}" value="${appliedPts}" step="1" oninput="updateSpecsModalCalculation('${item.id}', this.value)" aria-label="Ajustar puntos Wired para descuento">
              <div class="specs-calc-presets-row">
                <button type="button" class="specs-calc-preset-btn min" onclick="updateSpecsModalCalculation('${item.id}', 0)">
                  <span>🔄</span> <span>Sin desc. (0 WP)</span>
                </button>
                <button type="button" class="specs-calc-preset-btn max" onclick="updateSpecsModalCalculation('${item.id}', ${maxUsable})">
                  <span>⚡</span> <span>Tope (${maxUsable} WP)</span>
                </button>
              </div>
            </div>
          ` : ''}
        </div>
      `;
    }
  } else {
    const canAffordFreeBanner = user && userPts >= item.pointsCost;
    saleBannerHtml = `
      <div class="temu-sale-banner" style="background: linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%); border-color: #34d399;">
        <div class="temu-sale-header" style="color: #065f46;">
          <span>🎁 RECOMPENSA 100% CANJEABLE</span>
          <span class="temu-sale-badge" style="background: #059669;">100% GRATIS</span>
        </div>
        <div class="temu-sale-prices-row">
          <span class="temu-sale-price-curr" style="color: #059669;">¡GRATIS!</span>
          ${item.priceUsd ? `<span class="temu-sale-price-orig">${formatPrice(item.priceUsd)}</span>` : ''}
        </div>
        <div class="specs-coin-row" style="font-size: 0.75rem; color: #065f46; font-family: var(--font-mono); font-weight: 700; display: flex; align-items: center; gap: 4px; line-height: 1.2;">
          ${renderWiredCoinSvg()}
          <span>Costo total en puntos: <strong>${item.pointsCost.toLocaleString()} WP</strong></span>
        </div>
        ${!user ? `
          <div class="specs-locked-notice" style="margin-top: 6px; font-size: 0.72rem; font-family: var(--font-mono); color: #1e3a8a; background: #dbeafe; border: 1px dashed #93c5fd; padding: 4px 8px; border-radius: 4px; font-weight: 700; display: flex; align-items: center; gap: 5px;">
            <span style="flex-shrink: 0;">🔒</span>
            <span>Inicia sesión para canjear con tus puntos acumulados (Requiere <strong>${item.pointsCost.toLocaleString()} WP</strong>).</span>
          </div>
        ` : (!canAffordFreeBanner ? `
          <div class="specs-locked-notice" style="margin-top: 6px; font-size: 0.72rem; font-family: var(--font-mono); color: #991b1b; background: #fee2e2; border: 1px dashed #fca5a5; padding: 4px 8px; border-radius: 4px; font-weight: 700; display: flex; align-items: center; gap: 5px;">
            <span style="flex-shrink: 0;">🔒</span>
            <span>Saldo insuficiente (Tienes ${userPts.toLocaleString()} WP). Te faltan <strong>${(item.pointsCost - userPts).toLocaleString()} WP</strong> para este canje.</span>
          </div>
        ` : '')}
      </div>
    `;
  }

  body.innerHTML = `
    ${carouselHtml}

    <div class="modal-product-hero specs-header-info">
      <div class="specs-badges-bar">
        <span class="specs-badge-item" style="background: #0f172a; color: #38bdf8; border: 1px solid #334155;">⚡ WIRED CHOICE</span>
        ${productImages.length > 1 ? `<span class="specs-badge-item frames">[ 0${productImages.length} FRAMES ]</span>` : ''}
        ${isCombo
          ? `<span class="specs-badge-item combo" style="background: #78350f; color: #fef08a; border: 1.5px solid #d97706;">✦ COMBO ${comboItems.length} EN 1 ✦</span>`
          : (isIncoming
            ? `<span class="specs-badge-item incoming" style="background: #fef3c7; color: #92400e; border: 1px solid #fcd34d;">🕊️ EXPEDICIÓN EN VUELO · PREVENTA</span>`
            : (isPartial 
              ? (isFlatPrice
                  ? `<span class="specs-badge-item" style="background:#f1f5f9; color:#334155; border:1px solid #cbd5e1; font-weight:800;">🛒 PRECIO OFICIAL</span>`
                  : `<span class="specs-badge-item discount">🏷️ Hasta ${maxPct}% OFF</span>`) 
              : `<span class="specs-badge-item points">⚡ ${item.pointsCost.toLocaleString()} WP</span>`
            )
          )
        }
        ${isOut
          ? `<span class="specs-badge-item stock-out">❌ AGOTADO</span>`
          : (isIncoming
            ? `<span class="specs-badge-item stock-incoming">📦 ${item.stock === 1 ? '1 CUOTA DISP.' : item.stock + ' CUOTAS DISP.'}</span>`
            : `<span class="specs-badge-item stock">📦 ${item.stock === 1 ? '1 DISPONIBLE' : item.stock + ' DISPONIBLES'}</span>`
          )
        }
      </div>
      <h3 class="specs-header-title">${item.title}</h3>
    </div>

    ${saleBannerHtml}

    ${parsed.intro && !isCombo ? `
      <div class="modal-intro-callout">
        <div class="callout-text">${parsed.intro}</div>
      </div>
    ` : ''}

    ${parsed.specs.length > 0 && !isCombo ? `
    <!-- DESPLEGABLE DE ESPECIFICACIONES TÉCNICAS (COLAPSADO POR DEFECTO) -->
    <div class="reward-specs-box" style="margin: 0.75rem 0 1rem 0;">
      <button type="button" class="reward-specs-toggle-btn" onclick="toggleModalProductSpecs('${item.id}')" id="modal-specs-btn-${item.id}">
        <span class="btn-specs-label">📋 Ver especificaciones (${parsed.specs.length})</span>
        <span class="btn-specs-icon">▾</span>
      </button>
      <div class="reward-specs-dropdown" id="modal-specs-drop-${item.id}" style="display:none; max-height: 280px; overflow-y: auto;">
        <div class="specs-dropdown-header">
          <span class="specs-dropdown-title">ESPECIFICACIONES (${parsed.specs.length})</span>
        </div>
        <div class="modal-specs-cards-container">
          ${formattedSpecsHtml}
        </div>
        <ul class="reward-specs-ul" style="display:none;">
          ${parsed.specs.map(s => `<li><span class="spec-bullet">▸</span><span class="spec-content">${s}</span></li>`).join("")}
        </ul>
      </div>
    </div>
    ` : ''}

    <!-- COMPROMISOS Y GARANTÍAS DE TIENDA -->
    <div class="temu-service-commitments">
      <div class="temu-service-item"><span>🏬</span> <span><strong>Retiro en Mostrador MeltyDeays:</strong> Prueba física presencial al momento de la entrega.</span></div>
      <div class="temu-service-item"><span>🛡️</span> <span><strong>Garantía Comercial:</strong> 30 días de cobertura y soporte técnico directo.</span></div>
      <div class="temu-service-item"><span>⚡</span> <span><strong>Reserva Inmediata:</strong> Apartado activo al instante con tus Wired Points.</span></div>
    </div>

    <!-- MÓDULO DE PREGUNTAS Y COMENTARIOS DE LA COMUNIDAD -->
    <div class="temu-comments-section" id="temu-comments-container">
      <div class="temu-comments-header">
        <div class="temu-comments-title">
          <span>💬</span> <span>Preguntas & Dudas</span>
        </div>
        <span style="font-size: 0.68rem; color: #475569; font-family: var(--font-mono);">COMUNIDAD WIRED</span>
      </div>
      
      <form class="temu-comment-form" onsubmit="event.preventDefault(); submitProductComment('${item.id}')">
        <textarea id="comment-input-text-${item.id}" class="temu-comment-textarea" placeholder="¿Tienes alguna duda sobre este producto? Escríbela aquí..." required></textarea>
        <div class="temu-comment-row">
          <input type="text" id="comment-input-name-${item.id}" class="temu-comment-author-input" placeholder="Tu nombre o socio" value="${user?.displayName || ''}" aria-label="Nombre del autor de la reseña">
          <button type="submit" class="temu-comment-btn-submit">Publicar Pregunta</button>
        </div>
      </form>

      <div class="temu-comments-list" id="comments-list-${item.id}">
        <div style="text-align: center; padding: 10px; color: #94a3b8; font-size: 0.72rem;">Cargando preguntas de la comunidad...</div>
      </div>
    </div>
  `;

  if (footer) {
    const isOut = item.stock <= 0;
    
    const waSvg = `
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" style="color: #059669; flex-shrink: 0;" aria-hidden="true" focusable="false">
        <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2zm.01 1.67c2.2 0 4.26.86 5.82 2.41a8.16 8.16 0 0 1 2.41 5.83c0 4.54-3.7 8.24-8.24 8.24-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.217 8.217 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24zm4.52 11.66c-.25-.13-1.47-.72-1.7-.81-.23-.08-.39-.13-.56.13-.17.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.13-1.06-.39-2.02-1.25-.75-.67-1.26-1.5-1.4-1.75-.15-.25-.02-.39.11-.51.11-.11.25-.29.38-.44.12-.14.17-.25.25-.42.08-.17.04-.31-.02-.44-.06-.13-.56-1.35-.77-1.85-.2-.49-.41-.42-.56-.43h-.48c-.17 0-.44.06-.67.31-.23.25-.87.85-.87 2.08 0 1.22.89 2.41 1.01 2.58.13.17 1.76 2.68 4.26 3.76.6.26 1.06.41 1.43.53.6.19 1.15.16 1.58.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.08.15-1.18-.06-.1-.23-.17-.48-.3z"/>
      </svg>
    `;

    const shareSvg = `
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--dark); flex-shrink: 0;" aria-hidden="true" focusable="false">
        <circle cx="18" cy="5" r="3"></circle>
        <circle cx="6" cy="12" r="3"></circle>
        <circle cx="18" cy="19" r="3"></circle>
        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
        <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
      </svg>
    `;

    const zapSvg = `
      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="none" style="flex-shrink: 0;" aria-hidden="true" focusable="false">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
      </svg>
    `;

    const tagSvg = `
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;" aria-hidden="true" focusable="false">
        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
        <line x1="7" y1="7" x2="7.01" y2="7"></line>
      </svg>
    `;

    let actionBtn = "";
    if (isIncoming) {
      actionBtn = `
        <button type="button" class="modal-specs-action-btn btn-reserve-incoming" onclick="closeProductSpecsModal(); openReservationModal('${item.id}');">
          <span class="btn-reserve-icon">📅</span>
          <span class="btn-reserve-text-full">Reservar en Preventa (-${presaleDiscPct}%)</span>
          <span class="btn-reserve-text-short">Reservar (-${presaleDiscPct}%)</span>
        </button>
      `;
    } else if (isCombo && !isOut) {
      actionBtn = `
        <button type="button" class="modal-specs-action-btn btn-combo-acquire" onclick="closeProductSpecsModal(); confirmRedeem('${item.id}');" style="min-height: 42px;">
          <span class="btn-combo-icon" style="font-size: 1rem; flex-shrink: 0;">⚡</span>
          <span class="btn-combo-text-full">ADQUIRIR COMBO O POR SEPARADO</span>
          <span class="btn-combo-text-short">ADQUIRIR COMBO / ÍTEM</span>
        </button>
      `;
    } else if (!isOut) {
      if (isPartial) {
        if (isFlatPrice) {
          actionBtn = `
            <button type="button" class="modal-specs-action-btn" style="background: linear-gradient(135deg, #0284c7, #0369a1); color: #fff; border: 1px solid #0284c7;" onclick="closeProductSpecsModal(); confirmRedeem('${item.id}');">
              <span style="font-size: 1rem;">🛒</span>
              <span>Comprar en Tienda</span>
            </button>
          `;
        } else {
          actionBtn = `
            <button type="button" class="modal-specs-action-btn btn-redeem-gold" onclick="closeProductSpecsModal(); confirmRedeem('${item.id}');">
              ${tagSvg}
              <span>Canjear / Comprar</span>
            </button>
          `;
        }
      } else {
        const canAffordFree = user && userPts >= item.pointsCost;
        if (!user) {
          actionBtn = `
            <button type="button" class="modal-specs-action-btn btn-redeem-locked" onclick="closeProductSpecsModal(); openAuthModal('login', 'Inicia sesión para canjear');" title="Inicia sesión para canjear este producto">
              <span class="btn-lock-icon" style="font-size: 1rem; flex-shrink: 0;">🔒</span>
              <span class="btn-locked-text-full">Inicia Sesión (${item.pointsCost.toLocaleString()} WP)</span>
              <span class="btn-locked-text-short">Inicia Sesión</span>
            </button>
          `;
        } else if (!canAffordFree) {
          const missing = item.pointsCost - userPts;
          actionBtn = `
            <button type="button" class="modal-specs-action-btn btn-redeem-locked" onclick="showToast('Puntos insuficientes: Te faltan ${missing.toLocaleString()} WP para canjear este producto (Tienes ${userPts.toLocaleString()} de ${item.pointsCost.toLocaleString()} WP).', 'info');" title="Puntos insuficientes. Requiere ${item.pointsCost.toLocaleString()} WP (Tienes ${userPts.toLocaleString()} WP)">
              <span class="btn-lock-icon" style="font-size: 1rem; flex-shrink: 0;">🔒</span>
              <span class="btn-locked-text-full">Faltan ${missing.toLocaleString()} WP (Requiere ${item.pointsCost.toLocaleString()} WP)</span>
              <span class="btn-locked-text-short">Faltan ${missing.toLocaleString()} WP</span>
            </button>
          `;
        } else {
          actionBtn = `
            <button type="button" class="modal-specs-action-btn btn-redeem-blue" onclick="closeProductSpecsModal(); confirmRedeem('${item.id}');">
              ${zapSvg}
              <span>Canjear Ahora</span>
            </button>
          `;
        }
      }
    } else {
      actionBtn = `<button type="button" class="modal-specs-action-btn btn-redeem-disabled" disabled>❌ Agotado</button>`;
    }

    const waText = encodeURIComponent(`Hola MeltyDeays! Quisiera consultar sobre el producto: ${item.title} (Código: ${item.id})`);
    const waUrl = `https://api.whatsapp.com/send?phone=50558438412&text=${waText}`;

    footer.innerHTML = `
      <a href="${waUrl}" target="_blank" class="modal-specs-aux-btn wa" title="Consultar por WhatsApp">
        ${waSvg}
        <span class="aux-text">WhatsApp</span>
      </a>
      <button type="button" class="modal-specs-aux-btn share" title="Compartir enlace de producto" onclick="shareProduct('${item.id}')">
        ${shareSvg}
        <span class="aux-text">Compartir</span>
      </button>
      ${actionBtn}
    `;
  }

  modal.style.display = "flex";
  document.body.classList.add("modal-open");
  if (fab) {
    fab.classList.add("is-hidden");
    fab.style.setProperty("display", "none", "important");
  }

  // Sincronizar hash en la barra de direcciones y apilar estado en historial para botón Atrás en móviles
  const canonicalId = item.id || rewardId;
  const targetHash = `#product-${canonicalId}`;
  const fromDeepLink = options && options.fromDeepLink === true;
  if (!fromDeepLink) {
    if (typeof window !== "undefined" && window._modalHistoryManager) {
      window._modalHistoryManager.pushModalHistory("modal-product-specs", `${window.location.pathname}${window.location.search}${targetHash}`);
    } else if (typeof window !== "undefined" && window.history && typeof window.history.pushState === "function") {
      if (window.location.hash !== targetHash) {
        window.history.pushState({ modalOpen: true, modalId: "modal-product-specs", rewardId: canonicalId }, document.title, `${window.location.pathname}${window.location.search}${targetHash}`);
      }
    }
  }

  // Activar soporte de swipe gestual en el carrusel de fotos
  const stageEl = modal.querySelector(".specs-carousel-stage");
  if (stageEl) {
    initSpecsCarouselSwipe(stageEl);
  }

  body.dataset.openedJustNow = "1";
  setTimeout(() => {
    const b = document.getElementById("modal-specs-body");
    if (b) delete b.dataset.openedJustNow;
  }, 350);

  // Garantizar scroll al inicio sin reflows forzados
  if (body) body.scrollTop = 0;
  if (modal) modal.scrollTop = 0;
  const currentDialog = modal ? modal.querySelector(".modal-specs-dialog") : null;
  if (currentDialog) currentDialog.scrollTop = 0;

  if (isIncoming) {
    tickCatalogCountdowns();
  }

  // Cargar comentarios y suscribir en tiempo real reactivo
  if (typeof activeCommentsUnsubscribe === "function") {
    activeCommentsUnsubscribe();
    activeCommentsUnsubscribe = null;
  }
  loadProductComments(item.id);
  activeCommentsUnsubscribe = FirestoreService.subscribeProductComments(item.id, (comments) => {
    renderProductCommentsDom(item.id, comments);
  });
}

export function closeProductSpecsModal(options = {}) {
  const updateHash = options && options.updateHash !== false;
  const fromPopState = options && options.fromPopState === true;
  if (typeof window !== "undefined") {
    window._pendingSpecsModalProductId = null;
    clearDeepLinkWatcher();
  }
  if (typeof activeCommentsUnsubscribe === "function") {
    activeCommentsUnsubscribe();
    activeCommentsUnsubscribe = null;
  }
  const modal = document.getElementById("modal-product-specs");
  if (modal) {
    const body = document.getElementById("modal-specs-body");
    if (body) {
      body.scrollTop = 0;
      if (typeof body.scrollTo === "function") body.scrollTo(0, 0);
      body.innerHTML = "";
    }
    const dialog = modal.querySelector(".modal-specs-dialog");
    if (dialog) dialog.scrollTop = 0;
    modal.scrollTop = 0;
    modal.style.display = "none";
  }

  const lightboxModal = document.getElementById("modal-image-lightbox");
  const isLightboxOpen = lightboxModal && lightboxModal.style.display !== "none" && lightboxModal.style.display !== "";
  if (!isLightboxOpen) {
    document.body.classList.remove("modal-open");
    const fab = document.getElementById("fab-mobile-menu");
    if (fab) {
      fab.style.display = "";
      fab.classList.remove("is-hidden");
    }
  }

  // Si se cerró por interacción manual ("X", "Volver", backdrop) y hay un estado de modal en historial, revertirlo
  if (!fromPopState && typeof window !== "undefined") {
    if (window._modalHistoryManager) {
      window._modalHistoryManager.popModalHistory("modal-product-specs");
    } else if (window.history && window.history.state && window.history.state.modalOpen) {
      window.history.back();
    }
  }

  // Limpiar hash de producto en la barra de URL de forma transparente sin saltos ni recargas
  if (updateHash && !fromPopState && typeof window !== "undefined") {
    const hash = window.location.hash || "";
    if (hash.startsWith("#product-") || hash.startsWith("#p-") || hash.startsWith("#item-") || hash.startsWith("#reward-") || /^#fb_/i.test(hash)) {
      if (window.history && typeof window.history.replaceState === "function") {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      }
      if (window.location && window.location.hash && (window.location.hash.startsWith("#product-") || window.location.hash.startsWith("#p-") || window.location.hash.startsWith("#item-") || window.location.hash.startsWith("#reward-") || /^#fb_/i.test(window.location.hash))) {
        window.location.hash = "";
      }
    }
  }
}

export function toggleModalProductSpecs(itemId) {
  const drop = document.getElementById("modal-specs-drop-" + itemId);
  const btn = document.getElementById("modal-specs-btn-" + itemId);
  if (!drop || !btn) return;

  const isHidden = drop.style.display === "none";
  if (isHidden) {
    drop.style.display = "block";
    btn.classList.add("expanded");
    const label = btn.querySelector(".btn-specs-label");
    const icon = btn.querySelector(".btn-specs-icon");
    if (label) label.textContent = "✕ Ocultar especificaciones";
    if (icon) icon.textContent = "▴";
  } else {
    drop.style.display = "none";
    btn.classList.remove("expanded");
    const count = drop.querySelectorAll(".modal-spec-card").length || drop.querySelectorAll("li").length;
    const label = btn.querySelector(".btn-specs-label");
    const icon = btn.querySelector(".btn-specs-icon");
    if (label) label.textContent = `📋 Ver especificaciones (${count})`;
    if (icon) icon.textContent = "▾";
  }
}

/**
 * Alterna la visibilidad de la descripción de un producto dentro de un combo.
 */
export function toggleComboItemDesc(comboId, itemIdx) {
  const descEl = document.getElementById(`combo-item-desc-${comboId}-${itemIdx}`);
  const btnEl = document.getElementById(`combo-item-toggle-${comboId}-${itemIdx}`);
  if (!descEl || !btnEl) return;

  const isCollapsed = descEl.classList.contains("collapsed");
  if (isCollapsed) {
    descEl.classList.remove("collapsed");
    btnEl.innerHTML = "<span>⊖ Ocultar detalles</span>";
    btnEl.classList.add("active");
  } else {
    descEl.classList.add("collapsed");
    btnEl.innerHTML = "<span>⊕ Ver detalles</span>";
    btnEl.classList.remove("active");
  }
}

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("click", (e) => {
    if (currentlyOpenSpecsId) {
      const drop = document.getElementById("specs-drop-" + currentlyOpenSpecsId);
      const btn = document.getElementById("specs-btn-" + currentlyOpenSpecsId);
      if (drop && btn && !drop.contains(e.target) && !btn.contains(e.target)) {
        drop.style.display = "none";
        btn.classList.remove("expanded");
        const count = drop.querySelectorAll("li").length;
        const label = btn.querySelector(".btn-specs-label");
        const icon = btn.querySelector(".btn-specs-icon");
        if (label) label.textContent = `📋 Ver especificaciones (${count})`;
        if (icon) icon.textContent = "▾";
        currentlyOpenSpecsId = null;
      }
    }
  });
}

export function initCustomerCatalogView(deps) {
  if (deps) {
    if (deps.vm) vm = deps.vm;
    if (deps.showToast) showToast = deps.showToast;
    if (deps.openAuthModal) openAuthModal = deps.openAuthModal;
    if (deps.showVoucherModal) showVoucherModal = deps.showVoucherModal;
    if (deps.formatPrice) formatPrice = deps.formatPrice;
    if (deps.formatDualPrice) formatDualPrice = deps.formatDualPrice;
    if (deps.formatNio) formatNio = deps.formatNio;
    if (deps.formatUsd) formatUsd = deps.formatUsd;
  }

  // Exponer métodos de ficha técnica y deep-link en window
  if (typeof window !== "undefined") {
    window.openProductSpecsModal = openProductSpecsModal;
    window.closeProductSpecsModal = closeProductSpecsModal;
    window.findProductInCatalog = findProductInCatalog;
    window.extractDeepLinkProductId = extractDeepLinkProductId;
    window.handleCatalogImgError = handleCatalogImgError;
    window.toggleComboItemDesc = toggleComboItemDesc;
    window.toggleModalProductSpecs = toggleModalProductSpecs;
    window.filterCustomerCatalog = filterCustomerCatalog;
    window.clearCustomerCatalogSearch = clearCustomerCatalogSearch;
    window.setCatalogCategory = setCatalogCategory;
    window.resetCustomerCatalogFilters = resetCustomerCatalogFilters;
  }

  // Soporte deep linking para URLs compartidas (#product-[id], ?openReward=...) y navegación del historial
  const handleProductDeepLink = () => {
    if (typeof window === "undefined") return;
    const targetProdId = extractDeepLinkProductId();
    if (targetProdId) {
      openProductSpecsModal(targetProdId);
    } else {
      const modal = document.getElementById("modal-product-specs");
      if (modal && modal.style.display !== "none" && modal.style.display !== "") {
        closeProductSpecsModal({ updateHash: false });
      }
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("hashchange", handleProductDeepLink);
    handleProductDeepLink();
  }
}

let selectedRewardId = null;
let selectedPointsToApply = 0;
let currentRedeemReward = null;
let selectedDeliveryMethod = "DELIVERY";

let catalogSearchQuery = "";
let catalogCategoryFilter = "ALL";
let currentCatalogRaw = [];
let currentCatalogUser = null;

function normalizeSearchText(str) {
  return (str || "")
    .toString()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function matchesCatalogCategory(item, category) {
  if (!category || category === "ALL") return true;

  const isCombo = (typeof item.isCombo === "function" ? item.isCombo() : (item.rewardType === "COMBO"));
  const isIncoming = !isCombo && (typeof item.isIncoming === "function" ? item.isIncoming() : (item.status === "INCOMING" || Boolean(item.isIncoming || item.is_incoming))) && !(typeof item.isIncomingExpired === "function" && item.isIncomingExpired());
  const isPartial = isCombo || item.rewardType === "PARTIAL_DISCOUNT" || (typeof item.isPartialDiscount === "function" && item.isPartialDiscount()) || (!isIncoming && Number(item.priceUsd) > 0);

  if (category === "COMBOS") {
    return isCombo;
  }
  if (category === "PRESALES") {
    return isIncoming;
  }
  if (category === "POINTS100") {
    return !isIncoming && !isCombo && (!isPartial || Number(item.priceUsd) <= 0 || item.rewardType === "FULL_POINTS");
  }

  const comboItems = isCombo ? (typeof item.getComboItems === "function" ? item.getComboItems() : (item.comboData?.items || [])) : [];
  const comboText = comboItems.map(ci => `${ci.title || ""} ${ci.description || ""} ${ci.category || ""}`).join(" ");
  const textToScan = normalizeSearchText(`${item.title || ""} ${item.category || ""} ${item.description || ""} ${item.rawDescription || ""} ${item.brand || ""} ${comboText}`);

  if (category === "AUDIO") {
    const audioKeywords = ["audio", "audifono", "auricular", "headset", "headphone", "earphone", "parlante", "speaker", "soundbar", "microfono", "tws", "bluetooth"];
    return audioKeywords.some(kw => textToScan.includes(kw));
  }
  if (category === "PERIPHERALS") {
    const periphKeywords = ["perif", "teclado", "keyboard", "mouse", "raton", "mousepad", "pad", "soporte", "hub", "switch", "keycap", "control", "mando", "gamepad", "joystick", "camara", "webcam"];
    return periphKeywords.some(kw => textToScan.includes(kw));
  }

  return true;
}

export function matchesCatalogSearch(item, query) {
  if (!query || !query.trim()) return true;
  const q = normalizeSearchText(query.trim());
  const title = normalizeSearchText(item.title);
  const id = normalizeSearchText(item.id);
  const desc = normalizeSearchText(item.description);
  const rawDesc = normalizeSearchText(item.rawDescription || item.raw_description);
  const category = normalizeSearchText(item.category);
  const brand = normalizeSearchText(item.brand || item.brandName);

  if (title.includes(q) || id.includes(q) || desc.includes(q) || rawDesc.includes(q) || category.includes(q) || brand.includes(q)) {
    return true;
  }

  const isCombo = (typeof item.isCombo === "function" ? item.isCombo() : (item.rewardType === "COMBO"));
  if (isCombo) {
    const comboItems = typeof item.getComboItems === "function" ? item.getComboItems() : (item.comboData?.items || []);
    if (comboItems.some(ci => normalizeSearchText(ci.title).includes(q) || normalizeSearchText(ci.description).includes(q) || normalizeSearchText(ci.category).includes(q))) {
      return true;
    }
  }

  return false;
}

export function filterCustomerCatalog() {
  const input = document.getElementById("catalog-search-input");
  const clearBtn = document.getElementById("catalog-search-clear");
  catalogSearchQuery = input ? input.value : "";
  if (clearBtn) {
    clearBtn.style.display = catalogSearchQuery.trim() ? "flex" : "none";
  }
  renderCatalog(currentCatalogRaw, currentCatalogUser);
}

export function clearCustomerCatalogSearch() {
  const input = document.getElementById("catalog-search-input");
  const clearBtn = document.getElementById("catalog-search-clear");
  if (input) input.value = "";
  if (clearBtn) clearBtn.style.display = "none";
  catalogSearchQuery = "";
  renderCatalog(currentCatalogRaw, currentCatalogUser);
  if (input) input.focus();
}

export function setCatalogCategory(category) {
  catalogCategoryFilter = category;
  const chips = document.querySelectorAll("#catalog-category-chips .category-chip");
  chips.forEach(chip => {
    if (chip.getAttribute("data-category") === category) {
      chip.classList.add("active");
    } else {
      chip.classList.remove("active");
    }
  });
  renderCatalog(currentCatalogRaw, currentCatalogUser);
}

export function resetCustomerCatalogFilters() {
  catalogCategoryFilter = "ALL";
  catalogSearchQuery = "";
  const input = document.getElementById("catalog-search-input");
  const clearBtn = document.getElementById("catalog-search-clear");
  if (input) input.value = "";
  if (clearBtn) clearBtn.style.display = "none";
  const chips = document.querySelectorAll("#catalog-category-chips .category-chip");
  chips.forEach(chip => {
    if (chip.getAttribute("data-category") === "ALL") {
      chip.classList.add("active");
    } else {
      chip.classList.remove("active");
    }
  });
  renderCatalog(currentCatalogRaw, currentCatalogUser);
}

if (typeof window !== "undefined") {
  window.filterCustomerCatalog = filterCustomerCatalog;
  window.clearCustomerCatalogSearch = clearCustomerCatalogSearch;
  window.setCatalogCategory = setCatalogCategory;
  window.resetCustomerCatalogFilters = resetCustomerCatalogFilters;
}

export function renderCatalog(catalog, user) {
  currentCatalogRaw = Array.isArray(catalog) ? catalog : (currentCatalogRaw || []);
  currentCatalogUser = user !== undefined ? user : currentCatalogUser;
  const rawList = currentCatalogRaw;
  if (typeof window !== "undefined") {
    window._rawCatalog = rawList;
  }
  // Deduplicación defensiva por ID y título normalizado
  const dedupMap = new Map();
  rawList.forEach(item => {
    if (!item) return;
    const normTitle = (item.title || "").trim().toLowerCase().replace(/\s+/g, ' ');
    const semKey = normTitle ? `title_${normTitle}` : `id_${item.id}`;
    if (!dedupMap.has(semKey)) {
      dedupMap.set(semKey, item);
    } else {
      const existing = dedupMap.get(semKey);
      if ((existing.stock <= 0 || existing.status === "SOLD_OUT") && (item.stock > 0 && item.status !== "SOLD_OUT")) {
        dedupMap.set(semKey, item);
      } else if (existing.id !== item.id && item.stock > 0) {
        existing.stock = (existing.stock || 0) + (item.stock || 0);
      }
    }
  });
  const sanitizedList = Array.from(dedupMap.values());

  const baseCatalog = sanitizedList.filter(item => {
    if (item.status === "PENDING_APPROVAL" || item.status === "PENDING_IMAGE") {
      return false;
    }
    if (typeof item.isVisibleToCustomer === "function") {
      return item.isVisibleToCustomer();
    }
    if (item.stock > 0 && item.status !== "SOLD_OUT") return true;
    if (item.soldOutAt) {
      const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
      return (Date.now() - new Date(item.soldOutAt).getTime()) < TWELVE_HOURS_MS;
    }
    return true;
  });

  lastRenderedCatalog = baseCatalog;
  if (typeof window !== "undefined") window._lastRenderedCatalog = baseCatalog;
  const container = document.getElementById("catalog-container");
  if (!container) return;

  if (baseCatalog.length === 0) {
    container.innerHTML = `
      <div class="cyber-empty-box">
        <div class="empty-icon-wrap">
          <svg viewBox="0 0 24 24" width="34" height="34" stroke="currentColor" stroke-width="1.8" fill="none" aria-hidden="true" focusable="false">
            <rect x="2" y="3" width="20" height="14" rx="2" />
            <line x1="8" y1="21" x2="16" y2="21" />
            <line x1="12" y1="17" x2="12" y2="21" />
            <path d="M7 8h10M7 12h6" stroke-dasharray="2 2" />
          </svg>
        </div>
        <div class="empty-tag">COPLAND OS // STANDBY</div>
        <h3 class="empty-title">Catálogo en Preparación</h3>
        <p class="empty-desc">
          El administrador de <strong>MeltyDeays</strong> está configurando las recompensas disponibles en vitrina. ¡Acumula tus Wired Points con tus compras mientras tanto!
        </p>
        <button class="btn-primary" onclick="openClaimModal()" style="margin-top: 1.25rem;">
          + Acreditar Factura de Compra
        </button>
      </div>
    `;
    return;
  }

  const visibleCatalog = baseCatalog.filter(item => {
    return matchesCatalogCategory(item, catalogCategoryFilter) && matchesCatalogSearch(item, catalogSearchQuery);
  });

  if (visibleCatalog.length === 0) {
    container.innerHTML = `
      <div class="cyber-empty-box" style="grid-column: 1 / -1; width: 100%; box-sizing: border-box;">
        <div class="empty-icon-wrap" style="font-size: 2rem;">🔍</div>
        <div class="empty-tag">BÚSQUEDA // SIN COINCIDENCIAS</div>
        <h3 class="empty-title">No encontramos productos</h3>
        <p class="empty-desc">
          No hay artículos que coincidan con la búsqueda actual o la categoría seleccionada.
        </p>
        <button type="button" class="btn-secondary" onclick="resetCustomerCatalogFilters()" style="margin-top: 1.25rem; padding: 0.55rem 1.15rem; font-weight: 800;">
          ✦ Mostrar todos los productos
        </button>
      </div>
    `;
    return;
  }

  container.innerHTML = visibleCatalog.map(item => {
    const isCombo = (typeof item.isCombo === "function" ? item.isCombo() : (item.rewardType === "COMBO"));
    const comboItems = isCombo ? (typeof item.getComboItems === "function" ? item.getComboItems() : (item.comboData?.items || [])) : [];
    const comboSavings = isCombo && typeof item.getComboSavings === "function" ? item.getComboSavings() : { sumUsd: item.priceUsd || 0, savingsUsd: 0, savingsPct: 0 };
    const comboIndividualSumUsd = isCombo ? Number(comboItems.reduce((acc, it) => {
      const p = Number(it.residualPriceUsd !== undefined && it.residualPriceUsd !== null && it.residualPriceUsd !== "" ? it.residualPriceUsd : (it.priceUsd || 0));
      return acc + (Number.isFinite(p) ? p : 0);
    }, 0).toFixed(2)) : 0;
    const comboIndividualSavingsUsd = isCombo ? Math.max(0, Number((comboIndividualSumUsd - (Number(item.priceUsd) || 0)).toFixed(2))) : 0;
    const comboIndividualSavingsPct = comboIndividualSumUsd > 0 ? Math.round((comboIndividualSavingsUsd / comboIndividualSumUsd) * 100) : 0;
    const effCardSumUsd = comboIndividualSumUsd > 0 ? comboIndividualSumUsd : comboSavings.sumUsd;
    const effCardSavingsUsd = comboIndividualSavingsUsd > 0 ? comboIndividualSavingsUsd : comboSavings.savingsUsd;
    const effCardSavingsPct = comboIndividualSavingsPct > 0 ? comboIndividualSavingsPct : comboSavings.savingsPct;
    const isIncoming = !isCombo && (typeof item.isIncoming === "function" ? item.isIncoming() : (item.status === "INCOMING" || Boolean(item.isIncoming || item.is_incoming))) && !(typeof item.isIncomingExpired === "function" && item.isIncomingExpired());
    const isOut = !isIncoming && (item.stock <= 0 || item.status === "SOLD_OUT");
    const canAfford = user && user.wiredPoints >= item.pointsCost;
    const isPartial = isCombo || item.rewardType === "PARTIAL_DISCOUNT" || (typeof item.isPartialDiscount === "function" && item.isPartialDiscount()) || (!isIncoming && Number(item.priceUsd) > 0);
    const userPts = user ? (user.wiredPoints || 0) : 0;
    const maxCapPts = item.pointsCost || 0;
    const maxPct = item.maxDiscountPct != null ? Number(item.maxDiscountPct) : 0;

    const presalePrice = Number(item.presalePriceUsd ?? (item.priceUsd * (1 - (item.presaleDiscountPct || item.presaleDiscountValue || 0) / 100)));
    const presaleDiscUsd = Number(item.presaleDiscountUsd ?? Math.max(0, item.priceUsd - presalePrice));
    const presaleDiscPct = item.presaleDiscountType === "PERCENTAGE" ? Number(item.presaleDiscountValue || 0) : (item.priceUsd > 0 ? Math.round((presaleDiscUsd / item.priceUsd) * 100) : 0);

    let appliedPts = 0;
    let appliedPct = 0;
    let appliedDiscountUsd = 0;
    let cashToPayWithPts = item.priceUsd || 0;

    if (isPartial && !isCombo) {
      if (maxPct === 0 || maxCapPts === 0) {
        appliedPts = 0;
        appliedPct = 0;
        appliedDiscountUsd = 0;
        cashToPayWithPts = item.priceUsd || 0;
      } else {
        const effectiveCap = item.maxDiscountUsd > 0 ? item.maxDiscountUsd : Number(((item.priceUsd || 0) * (maxPct / 100)).toFixed(2));
        const WP_PER_USD = 50;
        const effectiveCapPts = maxCapPts > 0 ? maxCapPts : Math.max(10, Math.round(effectiveCap * WP_PER_USD));
        appliedPts = Math.min(userPts, effectiveCapPts);
        appliedPct = effectiveCapPts > 0 ? Number(((appliedPts / effectiveCapPts) * maxPct).toFixed(2)) : 0;
        const usdPerPoint = (effectiveCapPts > 0 && effectiveCap > 0) ? (effectiveCap / effectiveCapPts) : (1 / WP_PER_USD);
        appliedDiscountUsd = Number(Math.min(effectiveCap || 0, appliedPts * usdPerPoint).toFixed(2));
        const minCashAllowed = Math.max(item.cashToPayUsd || 0, Number(((item.priceUsd || 0) - effectiveCap).toFixed(2)));
        cashToPayWithPts = Math.max(minCashAllowed, Number(((item.priceUsd || 0) - appliedDiscountUsd).toFixed(2)));
      }
    }
    const formattedAppliedPct = appliedPct % 1 === 0 ? appliedPct.toFixed(0) : appliedPct.toFixed(1);

    // Cálculos para precios estilo Retail (Antes / ¡AHORA!) & Píldora de Moneda
    let temuPriceMain = "";
    let temuPriceOrig = "";
    let temuCoinPillText = "";
    let retailBeforeLabel = "Antes:";
    let retailNowLabel = "¡AHORA:";

    if (isIncoming) {
      temuPriceMain = formatPrice(presalePrice, item.presalePriceNio || Math.round(presalePrice * 37));
      temuPriceOrig = formatPrice(item.priceUsd, item.priceNio, true);
      temuCoinPillText = `🕊️ PREVENTA (-${presaleDiscPct}% DIRECTO)`;
      retailBeforeLabel = "Antes:";
      retailNowLabel = "¡AHORA EN PREVENTA:";
    } else if (isCombo) {
      temuPriceMain = formatPrice(item.priceUsd, item.priceNio, true);
      temuPriceOrig = formatPrice(effCardSumUsd, Math.round(effCardSumUsd * 37), true);
      temuCoinPillText = `✦ COMBO ${comboItems.length} EN 1 (-${effCardSavingsPct}%)`;
      retailBeforeLabel = "Por separado:";
      retailNowLabel = "¡AHORA EN COMBO:";
    } else if (isPartial) {
      if (user && appliedPts > 0 && maxPct > 0) {
        const cashDueNio = item.priceNio ? Math.round(item.priceNio * (1 - (appliedPct / 100))) : Math.round(cashToPayWithPts * 37);
        temuPriceMain = formatPrice(cashToPayWithPts, cashDueNio);
        temuPriceOrig = formatPrice(item.priceUsd, item.priceNio, true);
        retailBeforeLabel = "Antes:";
        retailNowLabel = "¡AHORA:";
        if (userPts >= maxCapPts) {
          temuCoinPillText = `-${maxPct}% Aplicado (Tope)`;
        } else {
          temuCoinPillText = `-${formattedAppliedPct}% Aplicado · Máx ${maxPct}%`;
        }
      } else {
        if (maxPct > 0 && item.cashToPayUsd > 0) {
          temuPriceMain = `Desde ${formatPrice(item.cashToPayUsd, item.cashToPayNio || Math.round(item.cashToPayUsd * 37))}`;
          temuPriceOrig = formatPrice(item.priceUsd, item.priceNio, true);
          retailBeforeLabel = "Antes:";
          retailNowLabel = "¡AHORA:";
        } else {
          temuPriceMain = formatPrice(item.priceUsd, item.priceNio, true);
          temuPriceOrig = "";
          retailBeforeLabel = "Precio oficial:";
          retailNowLabel = "¡AHORA:";
        }
        temuCoinPillText = (maxPct === 0 || maxCapPts === 0) ? "Precio oficial en tienda" : `Hasta -${maxPct}% con WP`;
      }
    } else {
      temuPriceMain = "GRATIS";
      temuPriceOrig = item.priceUsd ? formatPrice(item.priceUsd, item.priceNio, true) : "";
      retailBeforeLabel = item.priceUsd ? "Valor comercial:" : "";
      retailNowLabel = "¡AHORA:";
      temuCoinPillText = `${item.pointsCost.toLocaleString()} WP (100% Puntos)`;
    }

    const temuMetaHtml = `
      <div class="reward-temu-meta">
        <div class="retail-price-badge-box">
          ${temuPriceOrig ? `<div class="retail-price-before"><span class="retail-before-label">${retailBeforeLabel}</span> <span class="retail-strike">${temuPriceOrig}</span></div>` : ''}
          <div class="retail-price-now"><span class="retail-now-label">${retailNowLabel}</span> <span class="retail-now-amount" style="color:${temuPriceMain === 'GRATIS' ? '#10b981' : '#dc2626'}; font-weight:900;">${temuPriceMain}</span></div>
        </div>
        <div class="reward-temu-coin-pill">
          ${renderWiredCoinSvg()}
          <span>${temuCoinPillText}</span>
        </div>
      </div>
    `;

    let btnHtml = "";
    if (isIncoming) {
      btnHtml = `
        <button type="button" class="btn-redeem btn-reserve-coming" onclick="event.stopPropagation(); openReservationModal('${item.id}')">
          <div class="btn-redeem-content">
            <span class="btn-redeem-icon">📅</span>
            <span class="btn-redeem-text">RESERVAR EN PREVENTA</span>
          </div>
          <div class="btn-reserve-badge">-${presaleDiscPct}% OFF</div>
        </button>
      `;
    } else if (isOut) {
      btnHtml = `<button class="btn-redeem out" disabled>❌ AGOTADO</button>`;
    } else if (!user) {
      btnHtml = `<button class="btn-redeem login-req" onclick="event.stopPropagation(); openAuthModal('login', 'Inicia sesión para canjear')">🔒 Iniciar Sesión</button>`;
    } else if (isCombo) {
      btnHtml = `
        <button type="button" class="btn-redeem btn-combo-acquire active-canje" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">
          <div class="btn-redeem-content" style="display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%;">
            <span class="btn-redeem-icon">⚡</span>
            <span class="btn-redeem-text">
              <span class="btn-combo-text-full">ADQUIRIR COMBO O POR SEPARADO</span>
              <span class="btn-combo-text-short">ADQUIRIR COMBO / ÍTEM</span>
            </span>
          </div>
        </button>
      `;
    } else if (isPartial) {
      if (maxPct > 0 && userPts > 0) {
        btnHtml = `<button class="btn-redeem active-canje" style="background: linear-gradient(135deg, #d97706, #b45309);" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">🏷️ APLICAR DESCUENTO (${formattedAppliedPct}%)</button>`;
      } else {
        btnHtml = `<button class="btn-redeem active-canje" style="background: linear-gradient(135deg, #0284c7, #0369a1);" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">🛒 COMPRAR EN TIENDA</button>`;
      }
    } else if (!canAfford) {
      const missing = item.pointsCost - userPts;
      btnHtml = `<button class="btn-redeem locked" onclick="event.stopPropagation(); showToast('Te faltan ${missing.toLocaleString()} WP para este producto', 'info')">🔒 Faltan ${missing.toLocaleString()} WP</button>`;
    } else {
      btnHtml = `<button class="btn-redeem active-canje" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">⚡ CANJEAR AHORA</button>`;
    }

    let modeBadge = "";
    if (isCombo) {
      modeBadge = `<div class="badge-tag combo-badge" style="position: absolute; top: 6px; left: 50%; transform: translateX(-50%); z-index: 4; white-space: nowrap;">✦ COMBO ${comboItems.length} EN 1 ✦</div>`;
    } else if (isIncoming) {
      modeBadge = `<div class="badge-tag badge-coming-soon" style="position: absolute; top: 8px; left: 8px; z-index: 2; background: rgba(15, 23, 42, 0.95); color: #38bdf8; border: 1px solid #0284c7; font-family: var(--font-mono); font-size: 0.65rem; font-weight: 800; padding: 2px 6px; border-radius: 3px; box-shadow: 0 0 8px rgba(56, 189, 248, 0.3);">🕊️ LLEGA EN // -${presaleDiscPct}%</div>`;
    } else if (isPartial) {
      if (maxPct === 0 || maxCapPts === 0) {
        modeBadge = `<div class="badge-tag" style="position: absolute; top: 8px; left: 8px; z-index: 2; background: rgba(15, 23, 42, 0.85); color: #cbd5e1; border: 1px solid #475569; font-family: var(--font-mono); font-size: 0.65rem; font-weight: 800; padding: 2px 6px; border-radius: 3px;">🛒 PRECIO OFICIAL</div>`;
      } else if (user && userPts >= maxCapPts) {
        modeBadge = `<div class="badge-tag" style="position: absolute; top: 8px; left: 8px; z-index: 2; background: rgba(15, 23, 42, 0.9); color: #fbbf24; border: 1px solid #d97706; font-family: var(--font-mono); font-size: 0.65rem; font-weight: 800; padding: 2px 6px; border-radius: 3px;">🏷️ TOPE ${maxPct}% OFF</div>`;
      } else if (user && userPts > 0) {
        modeBadge = `<div class="badge-tag" style="position: absolute; top: 8px; left: 8px; z-index: 2; background: rgba(15, 23, 42, 0.9); color: #fbbf24; border: 1px solid #d97706; font-family: var(--font-mono); font-size: 0.65rem; font-weight: 800; padding: 2px 6px; border-radius: 3px;">🏷️ ${formattedAppliedPct}% OFF / MÁX ${maxPct}%</div>`;
      } else {
        modeBadge = `<div class="badge-tag" style="position: absolute; top: 8px; left: 8px; z-index: 2; background: rgba(15, 23, 42, 0.9); color: #fbbf24; border: 1px solid #d97706; font-family: var(--font-mono); font-size: 0.65rem; font-weight: 800; padding: 2px 6px; border-radius: 3px;">🏷️ HASTA ${maxPct}% OFF</div>`;
      }
    } else {
      modeBadge = `<div class="badge-tag" style="position: absolute; top: 8px; left: 8px; z-index: 2; background: rgba(5, 150, 105, 0.9); color: #ffffff; border: 1px solid #059669; font-family: var(--font-mono); font-size: 0.65rem; font-weight: 800; padding: 2px 6px; border-radius: 3px;">🎁 100% CANJEABLE</div>`;
    }

    let partialBreakdown = "";
    if (isIncoming) {
      partialBreakdown = `
        <div class="reward-pricing-box reward-pricing-incoming">
          <div class="pricing-row">
            <span class="pricing-label">Antes:</span>
            <span class="pricing-val" style="text-decoration: line-through; color: #475569; font-variant-numeric: tabular-nums;">${formatPrice(item.priceUsd)}</span>
          </div>
          <div class="pricing-row discount-row">
            <span class="pricing-label">Descuento Preventa (-${presaleDiscPct}%):</span>
            <span class="pricing-val green" style="font-variant-numeric: tabular-nums;">-${formatPrice(presaleDiscUsd)}</span>
          </div>
          <div class="pricing-row total-row">
            <span class="pricing-label">¡AHORA EN PREVENTA:</span>
            <span class="pricing-val total" style="color: #b91c1c; font-weight: 900; font-variant-numeric: tabular-nums;">${formatPrice(presalePrice)}!</span>
          </div>
          <div class="pricing-row footnote-row" style="color: #475569; font-size: 0.65rem; margin-top: 3px; line-height: 1.35; display: block; width: 100%; white-space: normal;">
            <span style="white-space: normal; word-break: break-word; display: block; width: 100%;">✨ Descuento directo de preventa. No requiere puntos Wired.</span>
          </div>
        </div>
      `;
    } else if (isCombo) {
      partialBreakdown = `
        <div class="reward-pricing-box combo-pricing-box" style="border: 1.5px solid #b45309; background: #fffbeb; padding: 0.5rem 0.65rem; border-radius: 4px; margin-top: 0.5rem;">
          <div class="pricing-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 2px 6px; font-size: 0.72rem; color: #78350f;">
            <span class="pricing-label">Por separado:</span>
            <span class="pricing-val" style="text-decoration: line-through; color: #475569; font-variant-numeric: tabular-nums;">${formatPrice(effCardSumUsd)}</span>
          </div>
          <div class="pricing-row discount-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 2px 6px; font-size: 0.72rem; color: #b45309; font-weight: 800;">
            <span class="pricing-label">Ahorro en Combo:</span>
            <span class="pricing-val green" style="color: #b45309; font-variant-numeric: tabular-nums;">-${formatPrice(effCardSavingsUsd)} (${effCardSavingsPct}% OFF)</span>
          </div>
          <div class="pricing-row total-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 2px 6px; font-size: 0.8rem; font-weight: 900; color: #78350f; border-top: 1px dashed #fcd34d; margin-top: 4px; padding-top: 4px;">
            <span class="pricing-label">¡AHORA EN COMBO:</span>
            <span class="pricing-val total" style="color: #b91c1c; font-weight: 900; font-variant-numeric: tabular-nums;">${formatPrice(item.priceUsd)}</span>
          </div>
          <div class="pricing-row footnote-row" style="color: #92400e; font-size: 0.65rem; margin-top: 3px; line-height: 1.35; display: block; width: 100%; white-space: normal;">
            <span style="white-space: normal; word-break: break-word; display: block; width: 100%;">✦ Adquiere el combo completo con descuento o compra cualquier producto por separado.</span>
          </div>
        </div>
      `;
    } else if (isPartial) {
      if (maxPct === 0 || maxCapPts === 0) {
        partialBreakdown = `
          <div class="reward-pricing-box" style="background: #f8fafc; border-color: #e2e8f0;">
            <div class="pricing-row total-row" style="display: flex; justify-content: space-between; align-items: baseline; font-size: 0.85rem; font-weight: 800; color: #0f172a; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">Precio oficial:</span>
              <span class="pricing-val total" style="color: #0f172a; font-variant-numeric: tabular-nums; margin-left: auto;">${formatPrice(item.priceUsd)}</span>
            </div>
            <div class="pricing-row footnote-row" style="color: #475569; font-size: 0.65rem; margin-top: 3px; line-height: 1.35; display: block; width: 100%; white-space: normal;">
              <span style="white-space: normal; word-break: break-word; display: block; width: 100%;">✦ Precio de venta plano oficial en tienda física.</span>
            </div>
          </div>
        `;
      } else if (user && userPts >= maxCapPts) {
        partialBreakdown = `
          <div class="reward-pricing-box">
            <div class="pricing-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">Antes:</span>
              <span class="pricing-val" style="text-decoration: line-through; color: #475569; font-variant-numeric: tabular-nums; margin-left: auto;">${formatPrice(item.priceUsd)}</span>
            </div>
            <div class="pricing-row discount-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">Tu ahorro (Tope ${maxPct}%):</span>
              <span class="pricing-val green" style="color: #047857; font-variant-numeric: tabular-nums; margin-left: auto;">-${formatPrice(item.maxDiscountUsd)}</span>
            </div>
            <div class="pricing-row total-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">¡AHORA:</span>
              <span class="pricing-val total" style="color: #b91c1c; font-weight: 900; font-variant-numeric: tabular-nums; margin-left: auto;">${formatPrice(item.cashToPayUsd)}!</span>
            </div>
          </div>
        `;
      } else if (user && userPts > 0) {
        partialBreakdown = `
          <div class="reward-pricing-box">
            <div class="pricing-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">Antes:</span>
              <span class="pricing-val" style="text-decoration: line-through; color: #475569; font-variant-numeric: tabular-nums; margin-left: auto;">${formatPrice(item.priceUsd)}</span>
            </div>
            <div class="pricing-row discount-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">Tu ahorro (${appliedPts.toLocaleString()} WP):</span>
              <span class="pricing-val green" style="color: #047857; font-variant-numeric: tabular-nums; margin-left: auto;">-${formatPrice(appliedDiscountUsd)} (${formattedAppliedPct}%)</span>
            </div>
            <div class="pricing-row total-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">¡AHORA:</span>
              <span class="pricing-val total" style="color: #b91c1c; font-weight: 900; font-variant-numeric: tabular-nums; margin-left: auto;">${formatPrice(cashToPayWithPts)}!</span>
            </div>
            <div class="pricing-row footnote-row" style="color: #475569; font-size: 0.65rem; margin-top: 3px; line-height: 1.35; display: block; width: 100%; white-space: normal;">
              <span style="white-space: normal; word-break: break-word; display: block; width: 100%;">Tope máx. (${maxCapPts.toLocaleString()} WP): -${formatPrice(item.maxDiscountUsd)} (${maxPct}% OFF)</span>
            </div>
          </div>
        `;
      } else if (user) {
        partialBreakdown = `
          <div class="reward-pricing-box">
            <div class="pricing-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">Precio oficial:</span>
              <span class="pricing-val" style="font-variant-numeric: tabular-nums; margin-left: auto;">${formatPrice(item.priceUsd)}</span>
            </div>
            <div class="pricing-row discount-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">Tu ahorro (0 WP):</span>
              <span class="pricing-val gray" style="margin-left: auto;">0% (Sin puntos)</span>
            </div>
            <div class="pricing-row total-row" style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;">
              <span class="pricing-label">¡AHORA:</span>
              <span class="pricing-val total" style="color: #0f172a; font-weight: 900; font-variant-numeric: tabular-nums; margin-left: auto;">${formatPrice(item.priceUsd)}</span>
            </div>
            <div class="pricing-row footnote-row" style="color: #475569; font-size: 0.65rem; margin-top: 3px; line-height: 1.35; display: block; width: 100%; white-space: normal;">
              <span style="white-space: normal; word-break: break-word; display: block; width: 100%;">Tope máx. (${maxCapPts.toLocaleString()} WP): Hasta -${formatPrice(item.maxDiscountUsd)} (${maxPct}% OFF)</span>
            </div>
          </div>
        `;
      } else {
        partialBreakdown = `
          <div class="reward-pricing-box">
            <div class="pricing-row">
              <span class="pricing-label">Antes (Precio regular):</span>
              <span class="pricing-val" style="text-decoration: line-through; color: #475569; font-variant-numeric: tabular-nums;">${formatPrice(item.priceUsd)}</span>
            </div>
            <div class="pricing-row discount-row">
              <span class="pricing-label">Ahorro con puntos:</span>
              <span class="pricing-val green" style="color: #047857; font-variant-numeric: tabular-nums;">Hasta ${maxPct}% OFF</span>
            </div>
            <div class="pricing-row total-row">
              <span class="pricing-label">¡AHORA:</span>
              <span class="pricing-val total" style="color: #b91c1c; font-weight: 900; font-variant-numeric: tabular-nums;">Desde ${formatPrice(item.cashToPayUsd)}!</span>
            </div>
          </div>
        `;
      }
    }

    let footerHtml = "";
    if (isIncoming) {
      footerHtml = `
        <div class="reward-footer reward-footer-incoming">
          ${btnHtml}
        </div>
      `;
    } else if (isCombo) {
      footerHtml = `
        <div class="reward-footer reward-footer-combo">
          ${btnHtml}
        </div>
      `;
    } else if (isPartial) {
      if (isOut) {
        footerHtml = `
          <div class="reward-footer reward-footer-partial">
            <button type="button" class="btn-redeem btn-redeem-partial out" disabled>
              <div class="btn-redeem-content">
                <span class="btn-redeem-icon">🔒</span>
                <span class="btn-redeem-text">AGOTADO TEMPORALMENTE</span>
              </div>
            </button>
          </div>
        `;
      } else if (maxPct === 0 || maxCapPts === 0) {
        footerHtml = `
          <div class="reward-footer reward-footer-partial">
            <button type="button" class="btn-redeem btn-redeem-partial shop-btn active-canje" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">
              <div class="btn-redeem-content">
                <span class="btn-redeem-icon">🛒</span>
                <span class="btn-redeem-text">COMPRAR EN TIENDA</span>
              </div>
              <div class="btn-redeem-pts-badge" style="background: #e2e8f0; color: #334155;">PRECIO PLANO</div>
            </button>
          </div>
        `;
      } else if (!user) {
        footerHtml = `
          <div class="reward-footer reward-footer-partial">
            <button type="button" class="btn-redeem btn-redeem-partial shop-btn active-canje" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">
              <div class="btn-redeem-content">
                <span class="btn-redeem-icon">🛒</span>
                <span class="btn-redeem-text">COMPRAR EN TIENDA</span>
              </div>
              <div class="btn-redeem-pts-badge">HASTA ${maxPct}% OFF</div>
            </button>
          </div>
        `;
      } else if (userPts >= maxCapPts) {
        footerHtml = `
          <div class="reward-footer reward-footer-partial">
            <button type="button" class="btn-redeem btn-redeem-partial active-canje" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">
              <div class="btn-redeem-content">
                <span class="btn-redeem-icon">🏷️</span>
                <span class="btn-redeem-text">APLICAR DESCUENTO (${maxPct}%)</span>
              </div>
              <div class="btn-redeem-pts-badge">${maxCapPts} WP (TOPE)</div>
            </button>
          </div>
        `;
      } else if (userPts > 0) {
        footerHtml = `
          <div class="reward-footer reward-footer-partial">
            <button type="button" class="btn-redeem btn-redeem-partial active-canje" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">
              <div class="btn-redeem-content">
                <span class="btn-redeem-icon">🏷️</span>
                <span class="btn-redeem-text">APLICAR DESCUENTO (${formattedAppliedPct}%)</span>
              </div>
              <div class="btn-redeem-pts-badge">${appliedPts} WP</div>
            </button>
          </div>
        `;
      } else {
        footerHtml = `
          <div class="reward-footer reward-footer-partial">
            <button type="button" class="btn-redeem btn-redeem-partial shop-btn active-canje" onclick="event.stopPropagation(); confirmRedeem('${item.id}')">
              <div class="btn-redeem-content">
                <span class="btn-redeem-icon">🛒</span>
                <span class="btn-redeem-text">COMPRAR EN TIENDA</span>
              </div>
              <div class="btn-redeem-pts-badge">HASTA ${maxPct}% OFF</div>
            </button>
          </div>
        `;
      }
    } else {
      footerHtml = `
        <div class="reward-footer">
          <div class="reward-cost">${item.pointsCost.toLocaleString()} <span>WP</span></div>
          ${btnHtml}
        </div>
      `;
    }

    const parsed = parseProductDescription(item.description);
    const hasRealSpecs = parsed.hasSpecs && item.description && (item.description.includes("\n") || /[•▸✓✔]/.test(item.description));
    const descHtml = hasRealSpecs
      ? `
        <div class="reward-desc-wrap" id="desc-wrap-${item.id}">
          <div class="reward-desc-intro" title="${parsed.intro}">${parsed.intro}</div>
          <div class="reward-specs-box">
            <button type="button" class="reward-specs-toggle-btn" onclick="event.stopPropagation(); toggleRewardSpecs('${item.id}')" id="specs-btn-${item.id}">
              <span class="btn-specs-label">📋 Ver especificaciones (${parsed.specs.length})</span>
              <span class="btn-specs-icon">▾</span>
            </button>
            <div class="reward-specs-dropdown" id="specs-drop-${item.id}" style="display:none;" onclick="event.stopPropagation();">
              <div class="specs-dropdown-header">
                <span class="specs-dropdown-title">ESPECIFICACIONES (${parsed.specs.length})</span>
                <button type="button" class="specs-modal-trigger-btn" onclick="event.stopPropagation(); openProductSpecsModal('${item.id}')" title="Ver especificaciones en pantalla completa">
                  <span>⛶</span> <span>Ampliar</span>
                </button>
              </div>
              <ul class="reward-specs-ul">
                ${parsed.specs.map(s => `<li><span class="spec-bullet">▸</span><span class="spec-content">${s}</span></li>`).join("")}
              </ul>
            </div>
          </div>
        </div>
      `
      : `
        <div class="reward-desc-wrap" id="desc-wrap-${item.id}">
          <div class="reward-desc-intro" title="${parsed.intro || ''}">${parsed.intro || (isIncoming ? 'Artículo en camino con descuento directo de preventa.' : (isPartial ? 'Producto comercial con descuento tope en Wired Points.' : 'Recompensa oficial MeltyDeays.'))}</div>
          <div class="reward-specs-box">
            <div class="reward-specs-empty-pill">
              <span class="spec-info-text">✨ ${isIncoming ? 'Preventa garantizada MeltyDeays' : (isPartial ? 'Garantía y entrega directa en tienda' : 'Recompensa oficial MeltyDeays')}</span>
            </div>
          </div>
        </div>
      `;

    const itemImages = typeof item.getImages === "function"
      ? item.getImages()
      : (Array.isArray(item.images) && item.images.length ? item.images : (item.imageUrl ? [item.imageUrl] : []));
    const safeCover = itemImages.find(img => img && (img.startsWith("data:image") || img.startsWith("blob:") || (!img.includes("fbcdn.net") && !img.includes("scontent."))));
    const nonExpiredCover = itemImages.find(img => img && !isExpiredFbUrl(img));
    const mainCover = safeCover || nonExpiredCover || (!isExpiredFbUrl(item.imageUrl) ? item.imageUrl : "") || "";
    const hasMultipleImgs = itemImages.length > 1;
    const escapedTitle = (item.title || "").replace(/'/g, "\\'");

    return `
      <div class="reward-card ${isOut ? 'is-sold-out' : (isIncoming ? 'is-incoming-item' : (isCombo ? 'is-combo-item' : ''))}" onclick="openProductSpecsModal('${item.id}')">
        <div class="reward-img-wrap" style="${!mainCover && !isCombo ? 'background: linear-gradient(135deg, #0d131f 0%, #17243b 100%); display:flex; align-items:center; justify-content:center;' : ''}">
          ${modeBadge}
          ${isCombo ? `
            <div class="combo-split-container">
              ${comboItems.map((cItem, idx) => `
                ${idx > 0 ? '<div class="combo-split-divider"><span class="combo-split-plus">+</span></div>' : ''}
                <div class="combo-split-item" title="${cItem.title}">
                  <img src="${cItem.imageUrl || itemImages[idx] || mainCover}" alt="${(cItem.title || '').replace(/"/g, '&quot;')}" width="160" height="160" class="combo-split-img" referrerpolicy="no-referrer" loading="lazy" decoding="async" onerror="this.onerror=null; this.style.display='none'; this.parentElement.style.background='#0d131f';">
                  <div class="combo-split-item-label">${cItem.title}</div>
                </div>
              `).join('')}
            </div>
            ${!isOut ? `
              <div class="reward-img-action-overlay" onclick="event.stopPropagation(); openProductSpecsModal('${item.id}')">
                <div class="reward-img-expand-badge" style="border-color: #d97706; color: #fef08a; background: #0f172a;">
                  <span style="font-size:0.85rem; line-height:1;">✨</span>
                  <span>VER DETALLES // COMBO ${comboItems.length} EN 1</span>
                </div>
              </div>
            ` : ''}
          ` : `
            ${hasMultipleImgs ? `
              <div class="reward-multi-photos-badge" onclick="event.stopPropagation(); openProductSpecsModal('${item.id}')" title="Ver galería y ficha técnica (${itemImages.length} fotos)">
                <span style="display:inline-block; width:5px; height:5px; border-radius:50%; background:#38bdf8; box-shadow: 0 0 6px #38bdf8;"></span>
                <span>[ 0${itemImages.length} FRAMES ]</span>
              </div>
            ` : ''}
            ${mainCover
              ? `
                <img src="${mainCover}" alt="${(item.title || '').replace(/"/g, '&quot;')}" width="320" height="320" class="reward-img" referrerpolicy="no-referrer" loading="lazy" decoding="async" onclick="event.stopPropagation(); openProductSpecsModal('${item.id}')" title="Clic para ver detalles y fotos" onerror="handleCatalogImgError(this, '${item.id}', '${isIncoming ? '🕊️' : (isPartial ? '🏷️' : '🎁')}', '${isIncoming ? 'PREORDER_ITEM' : (isPartial ? 'SALE_DISCOUNT' : 'TECH_REWARD')}');">
                ${!isOut ? `
                  <div class="reward-img-action-overlay" onclick="event.stopPropagation(); openProductSpecsModal('${item.id}')">
                    <div class="reward-img-expand-badge">
                      <span style="font-size:0.85rem; line-height:1;">${isIncoming ? '🕊️' : '⚡'}</span>
                      <span>${isIncoming ? 'VER DETALLES // PREVENTA' : 'VER DETALLES // WIRED_VIEW'}</span>
                    </div>
                  </div>
                ` : ''}
              `
              : `<div style="text-align:center; padding:1rem;"><span style="font-size:2.2rem;">${isIncoming ? '🕊️' : (isPartial ? '🏷️' : '🎁')}</span><div style="font-family:var(--font-mono); font-size:0.68rem; color:#38bdf8; margin-top:4px;">${isIncoming ? 'PREORDER_ITEM' : (isPartial ? 'SALE_DISCOUNT' : 'TECH_REWARD')}</div></div>`
            }
          `}
          ${isOut ? `
            <div class="reward-sold-stamp-container">
              <div class="reward-sold-stamp">
                <svg class="sold-seal-svg" viewBox="0 0 240 120" width="190" height="95" aria-hidden="true" focusable="false">
                  <defs>
                    <linearGradient id="haibaneGold-${item.id}" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stop-color="#fffbeb" />
                      <stop offset="30%" stop-color="#fbbf24" />
                      <stop offset="70%" stop-color="#d97706" />
                      <stop offset="100%" stop-color="#78350f" />
                    </linearGradient>
                    <linearGradient id="haibaneWingL-${item.id}" x1="100%" y1="0%" x2="0%" y2="100%">
                      <stop offset="0%" stop-color="#475569" />
                      <stop offset="60%" stop-color="#1e293b" />
                      <stop offset="100%" stop-color="#0f172a" />
                    </linearGradient>
                    <linearGradient id="haibaneWingR-${item.id}" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stop-color="#475569" />
                      <stop offset="60%" stop-color="#1e293b" />
                      <stop offset="100%" stop-color="#0f172a" />
                    </linearGradient>
                    <linearGradient id="haibanePlaque-${item.id}" x1="0%" y1="0%" x2="0%" y2="100%">
                      <stop offset="0%" stop-color="#1e293b" />
                      <stop offset="40%" stop-color="#0f172a" />
                      <stop offset="100%" stop-color="#020617" />
                    </linearGradient>
                  </defs>

                  <g>
                    <!-- 1. SACRED HALO OF GLIE (Floating Golden Nimbus) -->
                    <g transform="translate(120, 16)">
                      <ellipse cx="0" cy="0" rx="38" ry="9" fill="none" stroke="#78350f" stroke-width="4.5" />
                      <ellipse cx="0" cy="0" rx="38" ry="9" fill="none" stroke="url(#haibaneGold-${item.id})" stroke-width="2.6" />
                      <ellipse cx="0" cy="0" rx="38" ry="9" fill="none" stroke="#ffffff" stroke-width="1.2" stroke-dasharray="6 3" opacity="0.9" />
                      <line x1="0" y1="-12" x2="0" y2="-6" stroke="#fef08a" stroke-width="2" stroke-linecap="round" />
                      <line x1="-20" y1="-9" x2="-18" y2="-4" stroke="#fef08a" stroke-width="1.5" stroke-linecap="round" />
                      <line x1="20" y1="-9" x2="18" y2="-4" stroke="#fef08a" stroke-width="1.5" stroke-linecap="round" />
                    </g>

                    <!-- 2. CHARCOAL FEATHER WINGS (灰羽 - Feather Plumage) -->
                    <path d="M92 56 C72 40 46 26 12 20 C10 34 18 48 28 58 C16 55 8 55 5 64 C16 74 30 80 46 84 C34 85 24 90 26 98 C40 104 62 98 76 90 C66 96 56 104 58 110 C74 112 90 102 98 90 Z" fill="url(#haibaneWingL-${item.id})" stroke="url(#haibaneGold-${item.id})" stroke-width="1.6" stroke-linejoin="round" />
                    <path d="M86 60 C68 48 46 36 24 30 C28 40 38 50 48 58 C34 56 26 56 22 64 C32 72 46 76 60 78 Z" fill="#64748b" opacity="0.4" />

                    <path d="M148 56 C168 40 194 26 228 20 C230 34 222 48 212 58 C224 55 232 55 235 64 C224 74 210 80 194 84 C206 85 216 90 214 98 C200 104 178 98 164 90 C174 96 184 104 182 110 C166 112 150 102 142 90 Z" fill="url(#haibaneWingR-${item.id})" stroke="url(#haibaneGold-${item.id})" stroke-width="1.6" stroke-linejoin="round" />
                    <path d="M154 60 C172 48 194 36 216 30 C212 40 202 50 192 58 C206 56 214 56 218 64 C208 72 194 76 180 78 Z" fill="#64748b" opacity="0.4" />

                    <!-- 3. CENTRAL OBSIDIAN PLAQUE -->
                    <rect x="36" y="28" width="168" height="74" rx="6" fill="#080d1a" stroke="url(#haibaneGold-${item.id})" stroke-width="2.2" />
                    <rect x="40" y="32" width="160" height="66" rx="4" fill="url(#haibanePlaque-${item.id})" stroke="#d97706" stroke-width="1" />
                    <rect x="43" y="35" width="154" height="60" rx="3" fill="none" stroke="#64748b" stroke-width="0.8" stroke-dasharray="3 2" opacity="0.6" />

                    <!-- Corner Diamonds -->
                    <polygon points="46,38 48,41 46,44 44,41" fill="#fef08a" />
                    <polygon points="194,38 196,41 194,44 192,41" fill="#fef08a" />
                    <polygon points="46,88 48,91 46,94 44,91" fill="#fef08a" />
                    <polygon points="194,88 196,91 194,94 192,91" fill="#fef08a" />

                    <!-- Header Inscription: 灰羽連盟 · HAIBANE -->
                    <text x="120" y="49" text-anchor="middle" fill="#fbbf24" font-family="'Cinzel', 'Noto Serif JP', 'Georgia', serif" font-size="9.5" font-weight="900" letter-spacing="3">灰羽 · HAIBANE</text>
                    <line x1="56" y1="54" x2="184" y2="54" stroke="url(#haibaneGold-${item.id})" stroke-width="0.8" opacity="0.7" />

                    <!-- Main Monumental Inscription: VENDIDO -->
                    <text x="120" y="78" text-anchor="middle" fill="#ffffff" font-family="'Impact', 'Arial Black', 'Cinzel', 'Trebuchet MS', sans-serif" font-size="24" font-weight="900" letter-spacing="4.5">VENDIDO</text>

                    <!-- Subtitle Inscription -->
                    <text x="120" y="91" text-anchor="middle" fill="#fef08a" font-family="'Cinzel', 'Georgia', serif" font-size="7.5" font-weight="800" letter-spacing="2">✦ GLIE · RETIRED ✦</text>
                  </g>
                </svg>
              </div>
            </div>
          ` : (isIncoming ? `
            <div class="reward-incoming-stamp-container" id="incoming-stamp-wrap-${item.id}">
              <!-- Destellos y rayos de luz celestial descendentes desde el cielo hacia el halo -->
              <div class="haibane-celestial-godrays" aria-hidden="true">
                <div class="godray-beam godray-beam-1"></div>
                <div class="godray-beam godray-beam-2"></div>
                <div class="godray-beam godray-beam-3"></div>
              </div>

              <!-- Campo de partículas de brillo, glitter y estela -->
              <div class="haibane-glitter-field" aria-hidden="true">
                <span class="haibane-sparkle hs-1">✦</span>
                <span class="haibane-sparkle hs-2">✧</span>
                <span class="haibane-sparkle hs-3">✦</span>
                <span class="haibane-sparkle hs-4">✧</span>
                <span class="haibane-sparkle hs-5">✦</span>
                <span class="haibane-sparkle hs-6">✧</span>
                <span class="haibane-shimmer-sweep"></span>
              </div>

              <!-- Sello sagrado levitando suavemente -->
              <div class="reward-incoming-stamp haibane-levitating">
                <svg class="incoming-seal-svg" viewBox="0 0 240 120" width="180" height="90" aria-hidden="true" focusable="false">
                  <defs>
                    <linearGradient id="haibaneGoldInc-${item.id}" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stop-color="#fffbeb" />
                      <stop offset="30%" stop-color="#fbbf24" />
                      <stop offset="70%" stop-color="#d97706" />
                      <stop offset="100%" stop-color="#78350f" />
                    </linearGradient>
                    <linearGradient id="haibaneWingIncL-${item.id}" x1="100%" y1="0%" x2="0%" y2="100%">
                      <stop offset="0%" stop-color="#fef08a" />
                      <stop offset="40%" stop-color="#d97706" />
                      <stop offset="80%" stop-color="#92400e" />
                      <stop offset="100%" stop-color="#78350f" />
                    </linearGradient>
                    <linearGradient id="haibaneWingIncR-${item.id}" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stop-color="#fef08a" />
                      <stop offset="40%" stop-color="#d97706" />
                      <stop offset="80%" stop-color="#92400e" />
                      <stop offset="100%" stop-color="#78350f" />
                    </linearGradient>
                    <linearGradient id="haibanePlaqueInc-${item.id}" x1="0%" y1="0%" x2="0%" y2="100%">
                      <stop offset="0%" stop-color="#78350f" />
                      <stop offset="45%" stop-color="#451a03" />
                      <stop offset="100%" stop-color="#1c1917" />
                    </linearGradient>
                  </defs>

                  <g>
                    <!-- 1. AUREOLA SAGRADA DE GLIE (Resplandor Radiante) -->
                    <g transform="translate(120, 16)">
                      <ellipse cx="0" cy="0" rx="38" ry="9" fill="none" stroke="#78350f" stroke-width="4.5" />
                      <ellipse cx="0" cy="0" rx="38" ry="9" fill="none" stroke="url(#haibaneGoldInc-${item.id})" stroke-width="2.6" />
                      <ellipse cx="0" cy="0" rx="38" ry="9" fill="none" stroke="#ffffff" stroke-width="1.2" stroke-dasharray="6 3" opacity="0.9" />
                      <line x1="0" y1="-12" x2="0" y2="-6" stroke="#fef08a" stroke-width="2" stroke-linecap="round" />
                      <line x1="-20" y1="-9" x2="-18" y2="-4" stroke="#fef08a" stroke-width="1.5" stroke-linecap="round" />
                      <line x1="20" y1="-9" x2="18" y2="-4" stroke="#fef08a" stroke-width="1.5" stroke-linecap="round" />
                    </g>

                    <!-- 2. ALAS DE PLUMAS AL VIENTO (Plumaje en Tránsito 灰羽) -->
                    <path d="M92 56 C72 40 46 26 12 20 C10 34 18 48 28 58 C16 55 8 55 5 64 C16 74 30 80 46 84 C34 85 24 90 26 98 C40 104 62 98 76 90 C66 96 56 104 58 110 C74 112 90 102 98 90 Z" fill="url(#haibaneWingIncL-${item.id})" stroke="url(#haibaneGoldInc-${item.id})" stroke-width="1.6" stroke-linejoin="round" />
                    <path d="M86 60 C68 48 46 36 24 30 C28 40 38 50 48 58 C34 56 26 56 22 64 C32 72 46 76 60 78 Z" fill="#fef08a" opacity="0.35" />

                    <path d="M148 56 C168 40 194 26 228 20 C230 34 222 48 212 58 C224 55 232 55 235 64 C224 74 210 80 194 84 C206 85 216 90 214 98 C200 104 178 98 164 90 C174 96 184 104 182 110 C166 112 150 102 142 90 Z" fill="url(#haibaneWingIncR-${item.id})" stroke="url(#haibaneGoldInc-${item.id})" stroke-width="1.6" stroke-linejoin="round" />
                    <path d="M154 60 C172 48 194 36 216 30 C212 40 202 50 192 58 C206 56 214 56 218 64 C208 72 194 76 180 78 Z" fill="#fef08a" opacity="0.35" />

                    <!-- 3. PLACA CENTRAL BRONCE / LATÓN SACRO -->
                    <rect x="36" y="28" width="168" height="74" rx="6" fill="#1c1917" stroke="url(#haibaneGoldInc-${item.id})" stroke-width="2.2" />
                    <rect x="40" y="32" width="160" height="66" rx="4" fill="url(#haibanePlaqueInc-${item.id})" stroke="#d97706" stroke-width="1" />
                    <rect x="43" y="35" width="154" height="60" rx="3" fill="none" stroke="#fcd34d" stroke-width="0.8" stroke-dasharray="3 2" opacity="0.6" />

                    <!-- Diamantes en esquinas -->
                    <polygon points="46,38 48,41 46,44 44,41" fill="#fef08a" />
                    <polygon points="194,38 196,41 194,44 192,41" fill="#fef08a" />
                    <polygon points="46,88 48,91 46,94 44,91" fill="#fef08a" />
                    <polygon points="194,88 196,91 194,94 192,91" fill="#fef08a" />

                    <!-- Encabezado Kanji: 灰羽 · HAIBANE RENMEI -->
                    <text x="120" y="49" text-anchor="middle" fill="#fbbf24" font-family="'Cinzel', 'Noto Serif JP', 'Georgia', serif" font-size="9.5" font-weight="900" letter-spacing="2.5">灰羽 · HAIBANE RENMEI</text>
                    <line x1="56" y1="54" x2="184" y2="54" stroke="url(#haibaneGoldInc-${item.id})" stroke-width="0.8" opacity="0.7" />

                    <!-- Inscripción Monumental Principal: EN CAMINO -->
                    <text x="120" y="78" text-anchor="middle" fill="#ffffff" font-family="'Impact', 'Arial Black', 'Cinzel', 'Trebuchet MS', sans-serif" font-size="22" font-weight="900" letter-spacing="4">EN CAMINO</text>

                    <!-- Subtítulo de Tránsito: EXPEDICIÓN EN VUELO -->
                    <text x="120" y="91" text-anchor="middle" fill="#fef08a" font-family="'Cinzel', 'Georgia', serif" font-size="7.5" font-weight="800" letter-spacing="2">✦ EXPEDICIÓN EN VUELO ✦</text>
                  </g>
                </svg>

                <!-- 4. CRONÓMETRO CONTRARRELOJ INTEGRADO EN EL RELICARIO SACRO -->
                <div class="haibane-relic-countdown" id="countdown-card-${item.id}" data-target="${item.estimatedArrival || ''}">
                  <div class="haibane-relic-digits">
                    <div class="relic-digit-box">
                      <span class="relic-num" id="cd-days-${item.id}">00</span>
                      <span class="relic-lbl">DÍAS</span>
                    </div>
                    <span class="relic-colon">:</span>
                    <div class="relic-digit-box">
                      <span class="relic-num" id="cd-hours-${item.id}">00</span>
                      <span class="relic-lbl">HRS</span>
                    </div>
                    <span class="relic-colon">:</span>
                    <div class="relic-digit-box">
                      <span class="relic-num" id="cd-mins-${item.id}">00</span>
                      <span class="relic-lbl">MIN</span>
                    </div>
                    <span class="relic-colon">:</span>
                    <div class="relic-digit-box">
                      <span class="relic-num" id="cd-secs-${item.id}">00</span>
                      <span class="relic-lbl">SEG</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ` : '')}
        </div>
        <div class="reward-body">
          <div class="reward-title" title="${item.title}">${item.title}</div>
          ${temuMetaHtml}
          <div class="reward-mobile-action-indicator">
            <button type="button" class="btn-reward-mobile-action ${isOut ? 'is-out' : (isIncoming ? 'is-incoming' : '')}" onclick="event.stopPropagation(); ${isIncoming ? `openReservationModal('${item.id}')` : `openProductSpecsModal('${item.id}')`}">
              <span>${isOut ? '❌ Agotado' : (isIncoming ? '📅 Reservar' : '🛒 Ver / Comprar')}</span>
            </button>
          </div>
          ${descHtml}
          ${partialBreakdown}
          ${footerHtml}
        </div>
      </div>
    `;
  }).join("");

  setupCatalogCountdowns(visibleCatalog);

  // Auto-apertura reactiva para productos compartidos mediante enlace deep-link (#product-[id])
  if (typeof window !== "undefined") {
    const pendingTarget = window._pendingSpecsModalProductId || extractDeepLinkProductId();
    if (pendingTarget) {
      const foundItem = findProductInCatalog(pendingTarget, rawList);
      if (foundItem) {
        setTimeout(() => {
          openProductSpecsModal(foundItem.id || pendingTarget);
        }, 50);
      }
    }
  }
}


export function confirmRedeem(rewardId) {
  if (!vm.currentUser) {
    openAuthModal("login", "Inicia sesión para canjear recompensas con tus Wired Points.");
    return;
  }

  const reward = vm.catalog.find(r => r.id === rewardId);
  if (!reward) return;

  const isCombo = (typeof reward.isCombo === "function" ? reward.isCombo() : (reward.rewardType === "COMBO"));
  const isIncoming = (typeof reward.isIncoming === "function" ? reward.isIncoming() : (reward.status === "INCOMING" || Boolean(reward.isIncoming || reward.is_incoming))) && !(typeof reward.isIncomingExpired === "function" && reward.isIncomingExpired());
  const isPartial = isCombo || reward.rewardType === "PARTIAL_DISCOUNT" || (typeof reward.isPartialDiscount === "function" && reward.isPartialDiscount()) || (!isIncoming && Number(reward.priceUsd) > 0);

  // Si es canje 100% gratuito en puntos, sí bloquea si no tiene saldo suficiente
  if (!isPartial && vm.currentUser.wiredPoints < reward.pointsCost) {
    showToast(`Puntos insuficientes. Requieres ${reward.pointsCost.toLocaleString()} WP (tienes ${vm.currentUser.wiredPoints.toLocaleString()} WP).`, "error");
    return;
  }

  selectedRewardId = rewardId;
  currentRedeemReward = reward;
  selectedComboOption = "FULL_COMBO";
  selectedDeliveryMethod = "DELIVERY";
  const pickupRadio = document.getElementById("confirm-delivery-pickup");
  const deliveryRadio = document.getElementById("confirm-delivery-juigalpa");
  if (pickupRadio) pickupRadio.checked = false;
  if (deliveryRadio) deliveryRadio.checked = true;

  // Llenar datos de la recompensa
  const titleEl = document.getElementById("confirm-reward-title");
  const ptsEl = document.getElementById("confirm-reward-points");
  const imgWrapEl = document.getElementById("confirm-reward-img-wrap");
  const imgEl = document.getElementById("confirm-reward-img");
  const comboSplitEl = document.getElementById("confirm-reward-combo-split");
  const fallbackEl = document.getElementById("confirm-reward-fallback");

  if (titleEl) titleEl.textContent = reward.title;
  const rewardMaxPct = reward.maxDiscountPct != null ? Number(reward.maxDiscountPct) : 0;
  const rewardMaxPts = reward.pointsCost || 0;
  const rewardIsFlat = isPartial && (rewardMaxPts === 0 || rewardMaxPct === 0);

  if (ptsEl) {
    if (rewardIsFlat) {
      ptsEl.textContent = "💵 PRECIO PLANO";
      ptsEl.style.background = "#eff6ff";
      ptsEl.style.color = "#1d4ed8";
      ptsEl.style.borderColor = "#bfdbfe";
    } else if (isPartial) {
      ptsEl.textContent = `⚡ Tope: ${rewardMaxPts.toLocaleString()} WP (${rewardMaxPct}% OFF)`;
      ptsEl.style.background = "#fef3c7";
      ptsEl.style.color = "#92400e";
      ptsEl.style.borderColor = "#fcd34d";
    } else {
      ptsEl.textContent = `${rewardMaxPts.toLocaleString()} WP (100% Puntos)`;
      ptsEl.style.background = "#e0e7ff";
      ptsEl.style.color = "#4338ca";
      ptsEl.style.borderColor = "#c7d2fe";
    }
  }

  const comboItems = isCombo ? (typeof reward.getComboItems === "function" ? reward.getComboItems() : (reward.comboData?.items || [])) : [];

  const renderConfirmComboSplitHtml = (items) => items.map((cItem, idx) => `
    ${idx > 0 ? '<div class="confirm-reward-combo-divider"><span class="confirm-reward-combo-plus">+</span></div>' : ''}
    <div class="confirm-reward-combo-cell" title="${escapeHtml(cItem.title || '')}">
      ${cItem.imageUrl ? `<img src="${escapeHtml(cItem.imageUrl)}" alt="${escapeHtml(cItem.title || '')}" referrerpolicy="no-referrer" loading="lazy" decoding="async">` : '<span style="font-size:1rem;">📦</span>'}
    </div>
  `).join('');

  if (isCombo && comboItems.length >= 2 && comboSplitEl) {
    comboSplitEl.innerHTML = renderConfirmComboSplitHtml(comboItems);
    comboSplitEl.style.display = "flex";
    if (imgWrapEl) imgWrapEl.classList?.add("is-combo-split");
    if (imgEl) imgEl.style.display = "none";
    if (fallbackEl) fallbackEl.style.display = "none";
  } else {
    if (comboSplitEl) {
      comboSplitEl.innerHTML = "";
      comboSplitEl.style.display = "none";
    }
    if (imgWrapEl) imgWrapEl.classList?.remove("is-combo-split");
    if (reward.imageUrl && imgEl) {
      imgEl.src = reward.imageUrl;
      imgEl.style.display = "block";
      if (fallbackEl) fallbackEl.style.display = "none";
    } else if (isCombo && comboItems.length > 0 && comboItems[0].imageUrl && imgEl) {
      imgEl.src = comboItems[0].imageUrl;
      imgEl.style.display = "block";
      if (fallbackEl) fallbackEl.style.display = "none";
    } else {
      if (imgEl) imgEl.style.display = "none";
      if (fallbackEl) {
        fallbackEl.textContent = isCombo ? "✨" : (isPartial ? "🏷️" : "🎁");
        fallbackEl.style.display = "block";
      }
    }
  }

  // Configurar bloque interactivo de opciones para combos flexibles
  const comboWrap = document.getElementById("confirm-combo-selector-wrap");
  const comboList = document.getElementById("confirm-combo-options-list");
  const comboBadge = document.getElementById("confirm-combo-badge");

  if (isCombo) {
    if (comboWrap) comboWrap.style.display = "block";
    if (comboBadge) comboBadge.textContent = `✦ COMBO ${comboItems.length} EN 1 ✦`;
    if (comboList) {
      comboList.scrollTop = 0;
      const comboSavings = (typeof reward.getComboSavings === "function") ? reward.getComboSavings() : { sumUsd: 0, savingsUsd: 0, savingsPct: 0 };
      const comboIndividualSumUsd = Number(comboItems.reduce((acc, it) => {
        const p = Number(it.residualPriceUsd !== undefined && it.residualPriceUsd !== null && it.residualPriceUsd !== "" ? it.residualPriceUsd : (it.priceUsd || 0));
        return acc + (Number.isFinite(p) ? p : 0);
      }, 0).toFixed(2));
      const comboIndividualSavingsUsd = Math.max(0, Number((comboIndividualSumUsd - (Number(reward.priceUsd) || 0)).toFixed(2)));
      const comboIndividualSavingsPct = comboIndividualSumUsd > 0 ? Math.round((comboIndividualSavingsUsd / comboIndividualSumUsd) * 100) : 0;
      const effRedeemSavingsUsd = comboIndividualSavingsUsd > 0 ? comboIndividualSavingsUsd : comboSavings.savingsUsd;
      const effRedeemSavingsPct = comboIndividualSavingsPct > 0 ? comboIndividualSavingsPct : comboSavings.savingsPct;
      const fullComboImg = reward.imageUrl || comboItems[0]?.imageUrl;

      comboList.innerHTML = `
        <div class="confirm-combo-option-row active" id="combo-opt-full" onclick="selectComboRedeemOption('FULL_COMBO')">
          <div class="combo-opt-main">
            <input type="radio" name="combo-redeem-choice" id="radio-combo-full" value="FULL_COMBO" checked class="combo-opt-radio" aria-label="Canjear combo completo">
            <div class="combo-opt-thumb-wrap ${comboItems.length >= 2 ? 'is-combo-split' : ''}">
              ${comboItems.length >= 2
                ? `<div class="confirm-reward-combo-split">${renderConfirmComboSplitHtml(comboItems)}</div>`
                : (fullComboImg ? `<img src="${fullComboImg}" alt="${reward.title}" class="combo-opt-thumb-img" loading="lazy" decoding="async" onerror="if(this.nextElementSibling) this.nextElementSibling.style.display='block'; this.style.display='none';"><span class="combo-opt-thumb-fallback" style="display:none;">✨</span>` : '<span class="combo-opt-thumb-fallback">✨</span>')}
            </div>
            <div class="combo-opt-info-col">
              <div class="combo-opt-title">✨ Combo Completo (${comboItems.length} productos)</div>
              <div class="combo-opt-desc">Incluye todos los artículos con precio promocional en paquete</div>
            </div>
          </div>
          <div class="combo-opt-bottom-strip">
            <div class="combo-opt-tags-wrap">
              <span class="combo-opt-mode-tag combo">✦ PAQUETE COMPLETO</span>
              ${effRedeemSavingsUsd > 0 ? `<span class="combo-opt-savings-tag">⚡ Ahorras $${effRedeemSavingsUsd.toFixed(2)} (${effRedeemSavingsPct}% OFF)</span>` : ''}
            </div>
            <div class="combo-opt-price-box">
              <strong class="combo-opt-price-val">${formatDualPrice(reward.priceUsd)}</strong>
            </div>
          </div>
        </div>
        ${comboItems.map((cItem) => {
          const singlePrice = Number(cItem.residualPriceUsd !== undefined ? cItem.residualPriceUsd : (cItem.priceUsd || 0));
          return `
            <div class="confirm-combo-option-row" id="combo-opt-${cItem.id}" onclick="selectComboRedeemOption('${cItem.id}')">
              <div class="combo-opt-main">
                <input type="radio" name="combo-redeem-choice" id="radio-combo-${cItem.id}" value="${cItem.id}" class="combo-opt-radio" aria-label="Canjear artículo individual ${escapeHtml(cItem.title || '')}">
                <div class="combo-opt-thumb-wrap">
                  ${cItem.imageUrl ? `<img src="${cItem.imageUrl}" alt="${cItem.title}" class="combo-opt-thumb-img" loading="lazy" decoding="async" onerror="if(this.nextElementSibling) this.nextElementSibling.style.display='block'; this.style.display='none';"><span class="combo-opt-thumb-fallback" style="display:none;">📦</span>` : '<span class="combo-opt-thumb-fallback">📦</span>'}
                </div>
                <div class="combo-opt-info-col">
                  <div class="combo-opt-title">📦 Solo ${cItem.title}</div>
                  <div class="combo-opt-desc">Comprar por separado (Deshace el combo)</div>
                </div>
              </div>
              <div class="combo-opt-bottom-strip">
                <div class="combo-opt-tags-wrap">
                  <span class="combo-opt-mode-tag single">📦 POR SEPARADO</span>
                </div>
                <div class="combo-opt-price-box">
                  <strong class="combo-opt-price-val">${formatDualPrice(singlePrice)}</strong>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      `;
    }
  } else {
    if (comboWrap) comboWrap.style.display = "none";
  }

  // Previsualización y configuración de puntos a aplicar
  const userPts = vm.currentUser.wiredPoints || 0;
  const maxCapPts = reward.pointsCost || 0;
  const maxUsablePts = Math.min(userPts, maxCapPts);

  // Por defecto se aplica el máximo posible hasta el tope
  selectedPointsToApply = isPartial ? maxUsablePts : maxCapPts;

  const typeCallout = document.getElementById("confirm-type-callout");
  const typePct = document.getElementById("confirm-type-pct");
  const typePrice = document.getElementById("confirm-type-price");
  const typeMaxDisc = document.getElementById("confirm-type-max-disc");
  const slider = document.getElementById("confirm-points-slider");
  const numInput = document.getElementById("confirm-points-num");
  const maxBadge = document.getElementById("confirm-points-max-badge");
  const zeroNote = document.getElementById("confirm-zero-pts-note");
  const controlsWrap = document.getElementById("confirm-points-controls-wrap");

  if (typeCallout) {
    if (isPartial) {
      typeCallout.style.display = "block";
      const maxPct = reward.maxDiscountPct || 0;
      if (typePrice) typePrice.innerHTML = formatDualPrice(reward.priceUsd);
      if (typeMaxDisc) {
        typeMaxDisc.textContent = (maxPct === 0 || maxCapPts === 0)
          ? "Sin descuento en puntos"
          : `-${formatPrice(reward.maxDiscountUsd)} (${maxCapPts.toLocaleString()} WP = ${maxPct}% OFF)`;
      }

      if (controlsWrap) {
        controlsWrap.style.display = (userPts > 0 && maxCapPts > 0) ? "block" : "none";
      }
      if (zeroNote) {
        zeroNote.style.display = (userPts <= 0 && maxCapPts > 0) ? "block" : "none";
      }

      if (slider) {
        slider.min = "0";
        slider.max = String(maxUsablePts);
        slider.value = String(selectedPointsToApply);
        slider.disabled = (maxUsablePts === 0);
      }
      if (numInput) {
        numInput.min = "0";
        numInput.max = String(maxUsablePts);
        numInput.value = String(selectedPointsToApply);
        numInput.disabled = (maxUsablePts === 0);
      }
      if (maxBadge) {
        maxBadge.textContent = `${maxUsablePts.toLocaleString()} WP`;
      }
    } else {
      typeCallout.style.display = "none";
      if (controlsWrap) controlsWrap.style.display = "none";
      if (zeroNote) zeroNote.style.display = "none";
    }
  }

  // Recalcular balance y textos según selectedPointsToApply
  updateConfirmCalculation();

  const warrantyEl = document.getElementById("confirm-warranty-notice");
  if (warrantyEl) {
    if (rewardIsFlat) {
      warrantyEl.innerHTML = `🛡️ <strong>GARANTÍA OFICIAL (30 DÍAS):</strong> Este producto cuenta con garantía técnica directa en tienda física respaldada por tu factura digital de compra.`;
      warrantyEl.style.borderColor = "#bfdbfe";
      warrantyEl.style.background = "#eff6ff";
      warrantyEl.style.color = "#1e40af";
    } else if (isPartial) {
      warrantyEl.innerHTML = `🛡️ <strong>GARANTÍA COMERCIAL (30 DÍAS):</strong> Este producto de venta cuenta con garantía técnica de fábrica respaldada por el abono de dinero a pagar en tienda.`;
      warrantyEl.style.borderColor = "#fcd34d";
      warrantyEl.style.background = "#fffbeb";
      warrantyEl.style.color = "#78350f";
    } else {
      warrantyEl.innerHTML = `🛡️ <strong>CONDICIÓN DE GARANTÍA:</strong> Los artículos gratuitos por fidelidad ($0 en efectivo) se entregan probados a satisfacción en mostrador y están <strong>estrictamente exentos de garantía técnica posterior</strong>.`;
      warrantyEl.style.borderColor = "#e2e8f0";
      warrantyEl.style.background = "#f8fafc";
      warrantyEl.style.color = "#475569";
    }
  }

  const modal = document.getElementById("modal-confirm-redeem");
  if (modal) {
    modal.style.display = "flex";
    if (typeof window !== "undefined" && window._modalHistoryManager) {
      window._modalHistoryManager.pushModalHistory("modal-confirm-redeem");
    }
    modal.scrollTop = 0;
    const content = modal.querySelector(".modal-content");
    if (content) content.scrollTop = 0;
    if (comboList) comboList.scrollTop = 0;
    requestAnimationFrame(() => {
      if (modal) modal.scrollTop = 0;
      if (content) content.scrollTop = 0;
      if (comboList) comboList.scrollTop = 0;
    });
  }
}

export function selectComboRedeemOption(optionId) {
  if (!currentRedeemReward) return;
  const isCombo = (typeof currentRedeemReward.isCombo === "function" ? currentRedeemReward.isCombo() : (currentRedeemReward.rewardType === "COMBO"));
  if (!isCombo) return;
  selectedComboOption = optionId;

  const reward = currentRedeemReward;
  const comboItems = typeof reward.getComboItems === "function" ? reward.getComboItems() : (reward.comboData?.items || []);

  const allRows = document.querySelectorAll(".confirm-combo-option-row");
  allRows.forEach(r => r.classList.remove("active"));
  const activeRow = document.getElementById(optionId === "FULL_COMBO" ? "combo-opt-full" : `combo-opt-${optionId}`);
  if (activeRow) activeRow.classList.add("active");

  const radio = document.querySelector(`input[name="combo-redeem-choice"][value="${optionId}"]`);
  if (radio) radio.checked = true;

  const titleEl = document.getElementById("confirm-reward-title");
  const imgWrapEl = document.getElementById("confirm-reward-img-wrap");
  const imgEl = document.getElementById("confirm-reward-img");
  const comboSplitEl = document.getElementById("confirm-reward-combo-split");
  const fallbackEl = document.getElementById("confirm-reward-fallback");
  const ptsEl = document.getElementById("confirm-reward-points");

  let targetPrice = reward.priceUsd || 0;
  let targetMaxPct = reward.maxDiscountPct != null ? Number(reward.maxDiscountPct) : 0;
  let targetMaxCapPts = reward.pointsCost || 0;
  let targetMaxDiscUsd = reward.maxDiscountUsd || 0;

  if (optionId === "FULL_COMBO") {
    if (titleEl) titleEl.textContent = reward.title;
    if (comboItems.length >= 2 && comboSplitEl) {
      comboSplitEl.style.display = "flex";
      if (imgWrapEl) imgWrapEl.classList?.add("is-combo-split");
      if (imgEl) imgEl.style.display = "none";
      if (fallbackEl) fallbackEl.style.display = "none";
    } else if (imgEl && (reward.imageUrl || comboItems[0]?.imageUrl)) {
      if (comboSplitEl) comboSplitEl.style.display = "none";
      if (imgWrapEl) imgWrapEl.classList?.remove("is-combo-split");
      imgEl.src = reward.imageUrl || comboItems[0].imageUrl;
      imgEl.style.display = "block";
      if (fallbackEl) fallbackEl.style.display = "none";
    } else {
      if (comboSplitEl) comboSplitEl.style.display = "none";
      if (imgWrapEl) imgWrapEl.classList?.remove("is-combo-split");
      if (imgEl) imgEl.style.display = "none";
      if (fallbackEl) {
        fallbackEl.textContent = "✨";
        fallbackEl.style.display = "block";
      }
    }
  } else {
    const selItem = comboItems.find(it => String(it.id) === String(optionId));
    if (selItem) {
      if (titleEl) titleEl.textContent = `${selItem.title} (Individual)`;
      if (comboSplitEl) comboSplitEl.style.display = "none";
      if (imgWrapEl) imgWrapEl.classList?.remove("is-combo-split");
      if (imgEl && selItem.imageUrl) {
        imgEl.src = selItem.imageUrl;
        imgEl.style.display = "block";
        if (fallbackEl) fallbackEl.style.display = "none";
      } else {
        if (imgEl) imgEl.style.display = "none";
        if (fallbackEl) {
          fallbackEl.textContent = "📦";
          fallbackEl.style.display = "block";
        }
      }
      targetPrice = Number(selItem.residualPriceUsd !== undefined ? selItem.residualPriceUsd : (selItem.priceUsd || 0));
      targetMaxPct = Number(selItem.residualMaxDiscountPct || 0);
      targetMaxDiscUsd = Number((targetPrice * (targetMaxPct / 100)).toFixed(2));
      targetMaxCapPts = Math.round(targetMaxDiscUsd * 50);
    }
  }

  const userPts = vm.currentUser ? (vm.currentUser.wiredPoints || 0) : 0;
  const maxUsablePts = Math.min(userPts, targetMaxCapPts);
  selectedPointsToApply = maxUsablePts;

  if (ptsEl) {
    ptsEl.textContent = targetMaxCapPts > 0 ? `Tope: ${targetMaxCapPts.toLocaleString()} WP` : `0 WP (Sin desc.)`;
  }

  const typePct = document.getElementById("confirm-type-pct");
  const typePrice = document.getElementById("confirm-type-price");
  const typeMaxDisc = document.getElementById("confirm-type-max-disc");
  const slider = document.getElementById("confirm-points-slider");
  const numInput = document.getElementById("confirm-points-num");
  const maxBadge = document.getElementById("confirm-points-max-badge");

  if (typePct) typePct.textContent = `${targetMaxPct}% OFF`;
  if (typePrice) typePrice.innerHTML = formatDualPrice(targetPrice);
  if (typeMaxDisc) typeMaxDisc.textContent = `-${formatPrice(targetMaxDiscUsd)} (${targetMaxCapPts.toLocaleString()} WP = ${targetMaxPct}% OFF)`;

  if (slider) {
    slider.max = String(maxUsablePts);
    slider.value = String(selectedPointsToApply);
    slider.disabled = (maxUsablePts === 0);
  }
  if (numInput) {
    numInput.max = String(maxUsablePts);
    numInput.value = String(selectedPointsToApply);
    numInput.disabled = (maxUsablePts === 0);
  }
  if (maxBadge) {
    maxBadge.textContent = `${maxUsablePts.toLocaleString()} WP`;
  }

  updateConfirmCalculation();
}

export function onDeliveryMethodChange(method) {
  selectedDeliveryMethod = String(method || "PICKUP").toUpperCase() === "DELIVERY" ? "DELIVERY" : "PICKUP";
  const pickupRadio = document.getElementById("confirm-delivery-pickup");
  const deliveryRadio = document.getElementById("confirm-delivery-juigalpa");
  if (pickupRadio) pickupRadio.checked = (selectedDeliveryMethod === "PICKUP");
  if (deliveryRadio) deliveryRadio.checked = (selectedDeliveryMethod === "DELIVERY");
  updateConfirmCalculation();
}

export function updateConfirmCalculation() {
  if (!currentRedeemReward) return;
  const reward = currentRedeemReward;
  const isCombo = (typeof reward.isCombo === "function" ? reward.isCombo() : (reward.rewardType === "COMBO"));
  const isIncoming = (typeof reward.isIncoming === "function" ? reward.isIncoming() : (reward.status === "INCOMING" || Boolean(reward.isIncoming || reward.is_incoming))) && !(typeof reward.isIncomingExpired === "function" && reward.isIncomingExpired());
  const isPartial = isCombo || reward.rewardType === "PARTIAL_DISCOUNT" || (typeof reward.isPartialDiscount === "function" && reward.isPartialDiscount()) || (!isIncoming && Number(reward.priceUsd) > 0);
  const userPts = vm.currentUser ? (vm.currentUser.wiredPoints || 0) : 0;

  let targetPrice = reward.priceUsd || 0;
  let targetMaxPct = reward.maxDiscountPct != null ? Number(reward.maxDiscountPct) : 0;
  let targetMaxCapPts = reward.pointsCost || 0;
  let targetMaxDiscUsd = reward.maxDiscountUsd || 0;

  if (isCombo && selectedComboOption !== "FULL_COMBO") {
    const comboItems = typeof reward.getComboItems === "function" ? reward.getComboItems() : (reward.comboData?.items || []);
    const selItem = comboItems.find(it => String(it.id) === String(selectedComboOption));
    if (selItem) {
      targetPrice = Number(selItem.residualPriceUsd !== undefined ? selItem.residualPriceUsd : (selItem.priceUsd || 0));
      targetMaxPct = Number(selItem.residualMaxDiscountPct || 0);
      targetMaxDiscUsd = Number((targetPrice * (targetMaxPct / 100)).toFixed(2));
      targetMaxCapPts = Math.round(targetMaxDiscUsd * 50);
    }
  }

  let deductPts = 0;
  let discountUsd = 0;
  let cashToPayUsd = targetPrice;

  if (isPartial) {
    const minCashAllowed = Math.max(0, Number((targetPrice - targetMaxDiscUsd).toFixed(2)));
    const maxUsablePts = Math.min(userPts, targetMaxCapPts);
    deductPts = Math.max(0, Math.min(selectedPointsToApply, maxUsablePts));

    const usdPerPoint = (targetMaxCapPts > 0 && targetMaxDiscUsd > 0)
      ? (targetMaxDiscUsd / targetMaxCapPts)
      : 0;

    discountUsd = Number(Math.min(targetMaxDiscUsd, deductPts * usdPerPoint).toFixed(2));
    cashToPayUsd = Math.max(minCashAllowed, Number((targetPrice - discountUsd).toFixed(2)));

    const currentPct = targetMaxCapPts > 0 ? Number(((deductPts / targetMaxCapPts) * targetMaxPct).toFixed(2)) : 0;
    const formattedPct = currentPct % 1 === 0 ? currentPct.toFixed(0) : currentPct.toFixed(1);

    const typePct = document.getElementById("confirm-type-pct");
    const typePctCalc = document.getElementById("confirm-type-pct-calc");
    const calcPctLabel = document.getElementById("confirm-calc-pct-label");
    const typeDisc = document.getElementById("confirm-type-discount");
    const typeCash = document.getElementById("confirm-type-cash");
    const typeMaxDisc = document.getElementById("confirm-type-max-disc");
    const typePrice = document.getElementById("confirm-type-price");
    const ptsAppliedNotice = document.getElementById("confirm-pts-applied-notice");

    const isFlatPrice = (targetMaxPct === 0 || targetMaxCapPts === 0);
    const curr = (vm && vm.preferredCurrency) ? vm.preferredCurrency : "USD";
    const discUsd = Number(discountUsd) || 0;
    const discNio = Math.round(discUsd * USD_TO_NIO_RATE);
    const formattedDiscUsd = formatUsd(discUsd);
    const formattedDiscNio = formatNio(discNio);

    // Dynamic row visibility & labeling in payment receipt
    const rowDisc = document.getElementById("confirm-row-discount");
    const rowMaxDisc = document.getElementById("confirm-row-max-disc");
    const labelPrice = document.getElementById("confirm-label-price");
    const labelDisc = document.getElementById("confirm-label-discount");

    // Ocultar descuento si es precio plano o si el cliente no aplicó puntos (0 WP)
    if (rowDisc) {
      if (isFlatPrice || deductPts === 0) {
        rowDisc.style.setProperty("display", "none", "important");
      } else {
        rowDisc.style.setProperty("display", "flex", "important");
      }
    }
    // El tope ya se indica claramente en el panel de puntos izquierdo; ocultar en el ticket para no duplicar cifras
    if (rowMaxDisc) {
      rowMaxDisc.style.setProperty("display", "none", "important");
    }
    if (labelPrice) labelPrice.textContent = isFlatPrice ? "Precio oficial:" : "Precio regular:";
    if (labelDisc) labelDisc.innerHTML = `Descuento (${formattedPct}%):`;

    // Synchronize ledger box: hide completely if flat price product
    const ledgerBox = document.getElementById("confirm-ledger-box") || document.querySelector(".ledger-preview-box");
    if (ledgerBox) {
      ledgerBox.style.display = isFlatPrice ? "none" : "block";
    }

    // Synchronize perks text in left column
    const perkPointsText = document.getElementById("confirm-perk-points-text");
    if (perkPointsText) {
      if (isFlatPrice) {
        perkPointsText.innerHTML = "<strong>Wired Points:</strong> Precio plano oficial. Tu saldo de puntos permanece 100% intacto.";
      } else {
        perkPointsText.innerHTML = "<strong>Wired Points:</strong> Descuento aplicado directamente en tu recibo de compra.";
      }
    }

    if (typePct) {
      if (isFlatPrice) {
        typePct.textContent = "PRECIO PLANO";
        typePct.style.background = "#0284c7";
      } else {
        typePct.textContent = (Number(formattedPct) === Number(targetMaxPct)) ? `${formattedPct}% OFF` : `${formattedPct}% OFF (Máx. ${targetMaxPct}%)`;
        typePct.style.background = "#047857";
      }
    }

    if (typePctCalc) {
      if (isFlatPrice) {
        typePctCalc.textContent = "";
        typePctCalc.style.display = "none";
      } else {
        typePctCalc.textContent = `(${targetMaxCapPts.toLocaleString()} WP = ${targetMaxPct}% OFF)`;
        typePctCalc.style.display = "inline-block";
      }
    }

    if (calcPctLabel) calcPctLabel.textContent = `${formattedPct}%`;

    if (typeDisc) {
      if (isFlatPrice) {
        typeDisc.textContent = "$0.00";
      } else if (curr === "NIO") {
        typeDisc.innerHTML = `<strong>-C$ ${formattedDiscNio} NIO</strong> <span style="font-size:0.75rem; color:#047857; font-weight:600;">(-${formattedDiscUsd} USD)</span>`;
      } else {
        typeDisc.innerHTML = `<strong>-${formattedDiscUsd} USD</strong> <span style="font-size:0.75rem; color:#047857; font-weight:600;">(-C$ ${formattedDiscNio} NIO)</span>`;
      }
    }

    if (typeCash) {
      let productCostNio = 0;
      if (isCombo && selectedComboOption !== "FULL_COMBO") {
        const comboItems = typeof reward.getComboItems === "function" ? reward.getComboItems() : (reward.comboData?.items || []);
        const selItem = comboItems.find(it => String(it.id) === String(selectedComboOption));
        productCostNio = (selItem && selItem.residualPriceNio != null && Number(selItem.residualPriceNio) > 0)
          ? Number(selItem.residualPriceNio)
          : roundToCleanNio(targetPrice * USD_TO_NIO_RATE);
      } else {
        productCostNio = (reward.priceNio != null && Number(reward.priceNio) > 0)
          ? Number(reward.priceNio)
          : roundToCleanNio(targetPrice * USD_TO_NIO_RATE);
      }

      const shippingNoticeEl = document.getElementById("confirm-shipping-notice");
      const deliverySelEl = document.getElementById("confirm-delivery-selector");
      const pickupLabelEl = document.getElementById("delivery-opt-pickup-label");
      const deliveryLabelEl = document.getElementById("delivery-opt-delivery-label");
      const deliveryJuigalpaTextEl = document.getElementById("confirm-delivery-juigalpa-text");
      const deliveryJuigalpaBadgeEl = document.getElementById("confirm-delivery-juigalpa-badge");
      const cashLabelEl = document.getElementById("confirm-cash-label");
      const cashSublabelEl = document.getElementById("confirm-cash-sublabel");
      const receiptFooterNoteEl = document.querySelector("#confirm-type-callout .receipt-footer-note");

      const isEligibleForShippingFee = targetPrice > 0 && productCostNio <= 600;
      const isDelivery = selectedDeliveryMethod === "DELIVERY";
      const appliesShippingFee = isDelivery && isEligibleForShippingFee;
      const shippingFeeNio = appliesShippingFee ? 30 : 0;

      if (deliverySelEl) deliverySelEl.style.display = targetPrice > 0 ? "grid" : "none";
      if (pickupLabelEl) pickupLabelEl.classList.toggle("active", !isDelivery);
      if (deliveryLabelEl) deliveryLabelEl.classList.toggle("active", isDelivery);
      if (deliveryJuigalpaTextEl) {
        deliveryJuigalpaTextEl.textContent = deliveryJuigalpaBadgeEl
          ? "🛵 Envío Juigalpa"
          : (isEligibleForShippingFee ? "🛵 Envío Juigalpa (+C$ 30)" : "🛵 Envío Juigalpa (Gratis)");
      }
      if (deliveryJuigalpaBadgeEl) {
        deliveryJuigalpaBadgeEl.textContent = isEligibleForShippingFee ? "+C$ 30" : "GRATIS · C$ 0";
        deliveryJuigalpaBadgeEl.classList?.toggle("is-fee", isEligibleForShippingFee);
        deliveryJuigalpaBadgeEl.classList?.toggle("is-free", !isEligibleForShippingFee);
      }
      if (cashLabelEl) {
        cashLabelEl.textContent = isDelivery
          ? (appliesShippingFee ? "Total a pagar (con envío):" : "Total a pagar (envío gratis):")
          : "Pagas en mostrador:";
      }
      if (cashSublabelEl) {
        cashSublabelEl.textContent = isDelivery
          ? "Contra entrega local en Juigalpa o transferencia"
          : "En efectivo o transferencia";
      }
      if (receiptFooterNoteEl) {
        receiptFooterNoteEl.textContent = isDelivery
          ? "* Envío local en Juigalpa seleccionado. Cambia a Mostrador (C$ 0) si prefieres retirarlo en tienda."
          : "* Muestra este vale digital en mostrador al retirar tu producto para validar el descuento.";
      }

      if (shippingNoticeEl) {
        shippingNoticeEl.style.display = appliesShippingFee ? "flex" : "none";
      }

      const baseCashNio = (cashToPayUsd === targetPrice && productCostNio > 0)
        ? productCostNio
        : Math.round(cashToPayUsd * USD_TO_NIO_RATE);
      const totalCashNio = baseCashNio + shippingFeeNio;
      const totalCashUsd = Number((cashToPayUsd + (shippingFeeNio / USD_TO_NIO_RATE)).toFixed(2));

      if (appliesShippingFee) {
        typeCash.innerHTML = formatDualPrice(totalCashUsd, totalCashNio);
        typeCash.dataset.shippingFeeNio = "30";
      } else {
        typeCash.innerHTML = formatDualPrice(cashToPayUsd);
        typeCash.dataset.shippingFeeNio = "0";
      }
      typeCash.dataset.deliveryMethod = selectedDeliveryMethod;
    }

    if (typeMaxDisc) {
      const maxDiscUsd = Number(targetMaxDiscUsd) || 0;
      const maxDiscNio = Math.round(maxDiscUsd * USD_TO_NIO_RATE);
      const formattedMaxUsd = formatUsd(maxDiscUsd);
      const formattedMaxNio = formatNio(maxDiscNio);
      if (isFlatPrice) {
        typeMaxDisc.textContent = "Precio plano oficial (Sin descuento en puntos)";
      } else if (curr === "NIO") {
        typeMaxDisc.innerHTML = `<strong>-C$ ${formattedMaxNio} NIO</strong> <span style="font-size:0.68rem; color:#92400e; font-weight:600;">(-${formattedMaxUsd} USD)</span>`;
      } else {
        typeMaxDisc.innerHTML = `<strong>-${formattedMaxUsd} USD</strong> <span style="font-size:0.68rem; color:#92400e; font-weight:600;">(-C$ ${formattedMaxNio} NIO)</span>`;
      }
    }

    if (ptsAppliedNotice) ptsAppliedNotice.textContent = isFlatPrice ? "0 WP (Sin descuento en puntos)" : `${deductPts.toLocaleString()} WP aplicados`;

    const doRedeemBtn = document.getElementById("btn-do-redeem");
    if (doRedeemBtn) {
      const hasShippingFee = typeCash && typeCash.dataset.shippingFeeNio === "30";
      const displayBtnUsd = hasShippingFee ? Number((cashToPayUsd + (30 / USD_TO_NIO_RATE)).toFixed(2)) : cashToPayUsd;
      const displayBtnNio = hasShippingFee ? (Math.round(cashToPayUsd * USD_TO_NIO_RATE) + 30) : null;
      if (isFlatPrice || deductPts === 0) {
        doRedeemBtn.textContent = `🛒 GENERAR VALE DE COMPRA (${formatPrice(displayBtnUsd, displayBtnNio)})`;
        doRedeemBtn.style.background = "linear-gradient(135deg, #0284c7, #0369a1)";
      } else {
        doRedeemBtn.textContent = `🏷️ CANJEAR VALE DE DESCUENTO (${formattedPct}% = -${formatPrice(discountUsd)})`;
        doRedeemBtn.style.background = "linear-gradient(135deg, #d97706, #b45309)";
      }
    }
  } else {
    deductPts = reward.pointsCost || 0;
    discountUsd = reward.priceUsd || 0;
    cashToPayUsd = 0;
    const deliverySelEl = document.getElementById("confirm-delivery-selector");
    if (deliverySelEl) deliverySelEl.style.display = "none";
    const shippingNoticeEl = document.getElementById("confirm-shipping-notice");
    if (shippingNoticeEl) shippingNoticeEl.style.display = "none";
    const doRedeemBtn = document.getElementById("btn-do-redeem");
    if (doRedeemBtn) {
      doRedeemBtn.textContent = `⚡ AUTORIZAR CANJE WIRED`;
      doRedeemBtn.style.background = "linear-gradient(135deg, #0284c7, #0369a1)";
    }
    const ledgerBox = document.getElementById("confirm-ledger-box") || document.querySelector(".ledger-preview-box");
    if (ledgerBox) ledgerBox.style.display = "block";
  }

  const afterPts = Math.max(0, userPts - deductPts);

  const curEl = document.getElementById("confirm-balance-current");
  const dedEl = document.getElementById("confirm-balance-deduct");
  const aftEl = document.getElementById("confirm-balance-after");

  if (curEl) curEl.textContent = `${userPts.toLocaleString()} WP`;
  if (dedEl) dedEl.textContent = `-${deductPts.toLocaleString()} WP`;
  if (aftEl) aftEl.textContent = `${afterPts.toLocaleString()} WP`;
}

export function onPointsSliderChange(val) {
  const pts = parseInt(val, 10) || 0;
  selectedPointsToApply = pts;
  const numInput = document.getElementById("confirm-points-num");
  if (numInput) numInput.value = pts;
  updateConfirmCalculation();
}

export function onPointsNumChange(val) {
  let pts = parseInt(val, 10);
  if (isNaN(pts)) pts = 0;
  let maxCapPts = currentRedeemReward ? (currentRedeemReward.pointsCost || 0) : 0;
  if (currentRedeemReward) {
    const isCombo = (typeof currentRedeemReward.isCombo === "function" ? currentRedeemReward.isCombo() : (currentRedeemReward.rewardType === "COMBO"));
    if (isCombo && selectedComboOption !== "FULL_COMBO") {
      const comboItems = typeof currentRedeemReward.getComboItems === "function" ? currentRedeemReward.getComboItems() : (currentRedeemReward.comboData?.items || []);
      const selItem = comboItems.find(it => String(it.id) === String(selectedComboOption));
      if (selItem) {
        const itPrice = Number(selItem.residualPriceUsd !== undefined ? selItem.residualPriceUsd : (selItem.priceUsd || 0));
        const itPct = Number(selItem.residualMaxDiscountPct || 0);
        maxCapPts = Math.round(itPrice * (itPct / 100) * 50);
      }
    }
  }
  const userPts = vm.currentUser ? (vm.currentUser.wiredPoints || 0) : 0;
  const maxUsablePts = Math.min(userPts, maxCapPts);
  pts = Math.max(0, Math.min(pts, maxUsablePts));
  selectedPointsToApply = pts;
  const slider = document.getElementById("confirm-points-slider");
  if (slider) slider.value = pts;
  updateConfirmCalculation();
}

export function setPointsPreset(mode) {
  if (!currentRedeemReward) return;
  let maxCapPts = currentRedeemReward.pointsCost || 0;
  if (currentRedeemReward) {
    const isCombo = (typeof currentRedeemReward.isCombo === "function" ? currentRedeemReward.isCombo() : (currentRedeemReward.rewardType === "COMBO"));
    if (isCombo && selectedComboOption !== "FULL_COMBO") {
      const comboItems = typeof currentRedeemReward.getComboItems === "function" ? currentRedeemReward.getComboItems() : (currentRedeemReward.comboData?.items || []);
      const selItem = comboItems.find(it => String(it.id) === String(selectedComboOption));
      if (selItem) {
        const itPrice = Number(selItem.residualPriceUsd !== undefined ? selItem.residualPriceUsd : (selItem.priceUsd || 0));
        const itPct = Number(selItem.residualMaxDiscountPct || 0);
        maxCapPts = Math.round(itPrice * (itPct / 100) * 50);
      }
    }
  }
  const userPts = vm.currentUser ? (vm.currentUser.wiredPoints || 0) : 0;
  const maxUsablePts = Math.min(userPts, maxCapPts);

  if (mode === 'max') {
    selectedPointsToApply = maxUsablePts;
  } else if (mode === 'zero') {
    selectedPointsToApply = 0;
  }
  const slider = document.getElementById("confirm-points-slider");
  const numInput = document.getElementById("confirm-points-num");
  if (slider) slider.value = selectedPointsToApply;
  if (numInput) numInput.value = selectedPointsToApply;
  updateConfirmCalculation();
}

export function closeRedeemModal(options = {}) {
  const fromPopState = options && options.fromPopState === true;
  selectedRewardId = null;
  currentRedeemReward = null;
  selectedComboOption = "FULL_COMBO";
  selectedDeliveryMethod = "DELIVERY";
  selectedPointsToApply = 0;
  const imgWrapEl = document.getElementById("confirm-reward-img-wrap");
  if (imgWrapEl) imgWrapEl.classList?.remove("is-combo-split");
  const comboSplitEl = document.getElementById("confirm-reward-combo-split");
  if (comboSplitEl) {
    comboSplitEl.innerHTML = "";
    comboSplitEl.style.display = "none";
  }
  const comboWrap = document.getElementById("confirm-combo-selector-wrap");
  if (comboWrap) comboWrap.style.display = "none";
  const shippingNoticeEl = document.getElementById("confirm-shipping-notice");
  if (shippingNoticeEl) shippingNoticeEl.style.display = "none";
  const comboList = document.getElementById("confirm-combo-options-list");
  if (comboList) {
    comboList.scrollTop = 0;
    comboList.innerHTML = "";
  }
  const modal = document.getElementById("modal-confirm-redeem");
  if (modal) {
    modal.style.display = "none";
    modal.scrollTop = 0;
    const content = modal.querySelector(".modal-content");
    if (content) content.scrollTop = 0;
  }
  if (!fromPopState && typeof window !== "undefined" && window._modalHistoryManager) {
    window._modalHistoryManager.popModalHistory("modal-confirm-redeem");
  }
}

export async function executeRedeem() {
  if (!selectedRewardId) return;

  const btn = document.getElementById("btn-do-redeem");
  const origBtnText = btn ? btn.innerHTML : "⚡ AUTORIZAR CANJE WIRED";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="cyber-spinner"></span> SINTETIZANDO VALE...`;
  }

  try {
    // 1. Sonido retro sintético Web Audio API (agradable arpegio sci-fi)
    playCyberArpeggio();

    // 2. Ejecutar canje atómico
    let res;
    if (currentRedeemReward && (typeof currentRedeemReward.isCombo === "function" ? currentRedeemReward.isCombo() : (currentRedeemReward.rewardType === "COMBO"))) {
      const redeemOpts = selectedComboOption === "FULL_COMBO"
        ? { selectionMode: "FULL_COMBO", deliveryMethod: selectedDeliveryMethod }
        : { selectionMode: "SINGLE_ITEM", selectedItemId: selectedComboOption, deliveryMethod: selectedDeliveryMethod };
      res = await vm.redeemReward(selectedRewardId, selectedPointsToApply, redeemOpts);
    } else {
      res = await vm.redeemReward(selectedRewardId, selectedPointsToApply, { deliveryMethod: selectedDeliveryMethod });
    }
    const voucher = res.voucher || res;
    const cost = res.cost !== undefined ? res.cost : (voucher ? voucher.pointsSpent : 0);

    // 3. Animación de decremento numérico y badge flotante en CyberPass si gastó puntos
    if (cost > 0) {
      animatePointsDeduction(cost);
    }

    // 4. Animación de celebración en pantalla
    triggerCyberGlitchCelebration();

    // 5. Cerrar modal de confirmación con delay visual
    closeRedeemModal();

    // 6. Toast temático
    if (voucher.discountUsd > 0) {
      showToast(`🏷️ ¡Vale con descuento emitido! Ahorro: -${formatPrice(voucher.discountUsd)}`, "success");
    } else if (voucher.cashToPayUsd > 0) {
      showToast(`🛒 ¡Vale de compra emitido! Paga en tienda: ${formatPrice(voucher.cashToPayUsd)}`, "success");
    } else {
      showToast(`⚡ ¡Canje Autorizado! Vale emitido: ${voucher.voucherCode}`, "success");
    }

    // 7. Abrir modal del vale con animación
    setTimeout(() => {
      showVoucherModal(voucher.voucherCode);
    }, 450);

  } catch (err) {
    showToast(err.message || "Error en el canje", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origBtnText;
    }
  }
}


export function playCyberArpeggio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + idx * 0.07);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + idx * 0.07 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.07);
      osc.stop(ctx.currentTime + idx * 0.07 + 0.2);
    });
  } catch (e) { }
}

export function animatePointsDeduction(cost) {
  const balanceEl = document.getElementById("client-balance-val");
  if (!balanceEl) return;

  const currentVal = parseInt(balanceEl.textContent.replace(/\D/g, ""), 10) || (vm.currentUser ? vm.currentUser.wiredPoints + cost : cost);
  const targetVal = vm.currentUser ? vm.currentUser.wiredPoints : Math.max(0, currentVal - cost);

  // Crear badge flotante -XXX WP
  const floatBadge = document.createElement("div");
  floatBadge.className = "floating-points-deduction";
  floatBadge.textContent = `-${cost.toLocaleString()} WP`;
  balanceEl.parentElement.style.position = "relative";
  balanceEl.parentElement.appendChild(floatBadge);
  setTimeout(() => floatBadge.remove(), 1400);

  // Conteo regresivo numérico rápido
  const steps = 14;
  const stepDuration = 35; // ~500ms total
  let currentStep = 0;
  const delta = (currentVal - targetVal) / steps;

  const timer = setInterval(() => {
    currentStep++;
    if (currentStep >= steps) {
      clearInterval(timer);
      balanceEl.textContent = targetVal.toLocaleString();
    } else {
      const interim = Math.round(currentVal - delta * currentStep);
      balanceEl.textContent = interim.toLocaleString();
    }
  }, stepDuration);
}

export function triggerCyberGlitchCelebration() {
  let canvas = document.getElementById("cyber-celebration-canvas");
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.id = "cyber-celebration-canvas";
    document.body.appendChild(canvas);
  }
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const symbols = ["+", "WP", "⚡", "◆", "◇", "●", "01", "WIRED"];
  const colors = ["#38bdf8", "#4338ca", "#e11d48", "#10b981", "#ffffff"];
  const particles = [];
  const originX = window.innerWidth / 2;
  const originY = window.innerHeight * 0.45;

  for (let i = 0; i < 50; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 4 + Math.random() * 9;
    particles.push({
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2,
      gravity: 0.18,
      char: symbols[Math.floor(Math.random() * symbols.length)],
      color: colors[Math.floor(Math.random() * colors.length)],
      size: 10 + Math.random() * 8,
      alpha: 1,
      decay: 0.015 + Math.random() * 0.02
    });
  }

  let animId;
  const cw = canvas.width;
  const ch = canvas.height;
  ctx.font = "900 14px 'JetBrains Mono', monospace";
  function renderFrame() {
    ctx.clearRect(0, 0, cw, ch);
    let alive = false;
    particles.forEach(p => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.gravity;
      p.alpha -= p.decay;
      if (p.alpha > 0) {
        alive = true;
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.fillText(p.char, p.x, p.y);
      }
    });

    if (alive) {
      animId = requestAnimationFrame(renderFrame);
    } else {
      cancelAnimationFrame(animId);
      ctx.clearRect(0, 0, cw, ch);
      canvas.remove();
    }
  }
  animId = requestAnimationFrame(renderFrame);
}

