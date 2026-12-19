/**
 * Vista / Subcontrolador: Visor Lightbox de Galería con Zoom y Pan (The Wired Club)
 */

let getVm = () => null;
let getLastRenderedCatalog = () => [];
let showToast = () => {};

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

export function initCatalogLightboxView(deps = {}) {
  if (typeof deps.getVm === "function") getVm = deps.getVm;
  if (typeof deps.getLastRenderedCatalog === "function") getLastRenderedCatalog = deps.getLastRenderedCatalog;
  if (typeof deps.showToast === "function") showToast = deps.showToast;
}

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
  const vm = getVm();
  const lastRenderedCatalog = getLastRenderedCatalog() || [];
  let images = [];
  let title = customTitle || "";

  if (Array.isArray(rewardIdOrImages)) {
    images = rewardIdOrImages.filter(Boolean);
  } else if (rewardIdOrImages && typeof rewardIdOrImages === "object") {
    const item = rewardIdOrImages;
    if (item.isDraft || item.status === "PENDING_APPROVAL" || item.status === "PENDING_IMAGE") {
      return;
    }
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
      if (item.isDraft || item.status === "PENDING_APPROVAL" || item.status === "PENDING_IMAGE") {
        return;
      }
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
