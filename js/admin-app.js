/* Controller: Panel de Administración (The Wired Club) */
import { AdminViewModel } from "./viewmodels/AdminViewModel.js";
import { InvoiceTemplateService } from "./services/InvoiceTemplateService.js";
import { FirestoreService } from "./services/FirestoreService.js";
import { injectEnvironmentBadge, isProduction, getStorageKey } from "./config/env.js";
import { parseProductDescription, isExpiredFbUrl, classifyProductSpecs, countProductSpecs } from "./models/RewardModel.js";
import { validateCommunityText } from "./utils/ProfanityFilter.js";
import {
  openImageLightbox,
  closeImageLightbox,
  lightboxNextImage,
  lightboxPrevImage,
  setLightboxImageIndex,
  toggleLightboxZoom
} from "./views/customer/CustomerCatalogView.js";

import {
  initAdminViews,
  // 1. Calculadora de Catálogo
  setFreightPreset,
  setSalesFrequency,
  setTicketPreset,
  setLoyaltyRatio,
  recalculateRewardPoints,
  applyCalculatedPointsToProduct,
  onManualPointsCostChange,
  onProdCostInput,
  setProductPublicationMode,
  setProductDiscountPreset,
  recalculateProductDiscount,
  applyCalculatedDiscountToProduct,
  setIncomingArrivalPreset,
  setIncomingDiscountType,
  setIncomingDiscountVal,
  recalculateIncomingPresale,
  applyCalculatedIncomingToProduct,
  toggleProductCalculatorAccordion,
  setAdminPriceInputMode,
  onAdminPriceUsdInput,
  onAdminPriceNioInput,
  onAdminCashNioInput,
  onAdminCashUsdInput,
  onAdminIncomingPriceUsdInput,
  onAdminIncomingPriceNioInput,
  // 2. Calculadora de Puntos de Venta
  openSalePointsCalculatorModal,
  setSaleFreightPreset,
  setSaleReturnBase,
  setSaleReturnPct,
  recalculateSalePoints,
  applySalePointsToActiveTarget,
  // 3. Factura Digital Individual
  openSingleDigitalInvoiceModal,
  refreshSingleInvoiceFolio,
  updateSingleInvoiceCurrency,
  addSingleInvoiceItemRow,
  removeSingleInvoiceItemRow,
  addCatalogProductToSingleInvoice,
  toggleSingleInvoiceCatalogPicker,
  filterSingleInvoiceCatalogList,
  toggleCatalogProductInSingleInvoice,
  clearSingleInvoiceCatalogSelection,
  updateSingleInvoiceLainDesignPreview,
  stepSingleInvoiceLainDesign,
  calcSingleInvoiceTotals,
  toggleSingleInvoicePointsFields,
  autoCalculateSingleInvoicePoints,
  regenerateSingleInvoicePin,
  submitSingleDigitalInvoice,
  // 4. Socios / Clientes
  renderUsersTable,
  filterUsers,
  filterUsersByTier,
  refreshAdminUsers,
  openAdjustPointsModal,
  selectAdjustDirection,
  toggleAdjustType,
  setAdjustQuickPoints,
  submitAdjustPoints,
  openUserLedgerModal,
  openNewUserModal,
  saveNewUserAdmin,
  toggleNewUserPinVisibility,
  updateNewUserPreview,
  generateNewUserRandomPin,
  setNewUserQuickPoints,
  openEditPinModal,
  generateEditPinRandom,
  setEditPinPreset,
  submitEditUserPin,
  openDeleteUserModal,
  executeDeleteUserAdmin,
  openBanUserModal,
  executeBanUserAdmin,
  toggleBanUserAdmin,
  sortUsersAdmin,
  // 5. Vales e Historial
  renderVouchersTable,
  filterVouchersTable,
  filterVouchersAdmin,
  sortVouchersAdmin,
  deliverVoucherFromTable,
  markVoucherPaidAdmin,
  openMarkPaidModal,
  executeConfirmPaidModal,
  openDeliverVoucherModal,
  executeModalDeliver,
  playAdminDispatchSound,
  triggerCyberDispatchGlitch,
  // 6. POS y Terminal 1-Scan
  setPosFeedback,
  clearPosFeedback,
  clearPosScanner,
  closePosResult,
  startCameraScanner,
  stopCameraScanner,
  submitAdminPin,
  logoutAdmin,
  verifyVoucherAdmin,
  confirmDeliveryAdmin,
  submitAssignPoints,
  setQuickPoints,
  promptAssignPoints,
  posCustomerQuickAdjust,
  posCustomerViewLedger,
  // 7. Lotes, Facturación 4x1 y Catálogo
  generateBatchAdmin,
  validateLotCountInput,
  enforceMultipleOfFour,
  openPurgeModal,
  executePurgeInvoices,
  openPurgeAllDbModal,
  executePurgeAllDb,
  toggleCustomPaperInputs,
  getSelectedPaperDimensions,
  openPrintSheetModal,
  updatePreviewSheetDimensions,
  switchPreviewMode,
  downloadPrintSheetHtml,
  triggerNativeSheetPrint,
  printFromModal,
  viewSingleTokenQr,
  copySingleQrUrl,
  testSingleQrUrl,
  openTokenActionsModal,
  executeTokenOptAssign,
  executeTokenOptQr,
  executeTokenOptLainCard,
  executeTokenOptCopyLink,
  executeTokenOptTestUrl,
  executeTokenOptDigitalInvoice,
  executeTokenOptViewInvoice,
  executeTokenOptEditInvoice,
  executeTokenOptClaimCustomer,
  openAdminClaimCustomerModal,
  confirmAdminClaimCustomer,
  onAdminClaimUserSelectChange,
  onAdminClaimUserSearchInput,
  onAdminClaimPointsChange,
  selectAdminClaimUser,
  setAdminClaimPointsPreset,
  toggleAdminClaimSelectMode,
  handleInvoiceBtnClick,
  handleProductImageFile,
  cleanProductImageWithAi,
  triggerFacebookCloudSync,
  addProductImageUrl,
  removeProductImageAt,
  toggleProductImageKeep,
  removeExcludedProductImages,
  moveProductImage,
  setProductMainImage,
  clearProductImageUpload,
  previewProductImageFromUrl,
  openNewProductModal,
  openEditProductModal,
  applyQuickPasteDraft,
  saveProductAdmin,
  addComboItemTab,
  removeComboItemTab,
  selectComboItemTab,
  onActiveComboItemChange,
  updateComboLiveSummary,
  setProductMainType,
  activateComboBuilder,
  deactivateComboBuilder,
  openComboBuilderFromDrafts,
  isCatalogItemPendingDraft,
  getSelectedDraftIdsForCombo,
  pruneDraftComboSelection,
  updateDraftComboSelectionBar,
  syncDraftComboSelectionWithCatalog,
  toggleDraftComboSelection,
  clearDraftComboSelection,
  removeProductAdmin,
  handleAdminMarkSold,
  openMarkProductSoldModal,
  executeConfirmMarkSold,
  handleAdminDecrementStock,
  handleAdminRestock,
  handleAdminReleaseIncoming,
  openReleaseIncomingModal,
  adjustReleaseIncomingStock,
  updateReleaseIncomingNioHint,
  executeConfirmReleaseIncoming,
  handlePublishProductToFacebook,
  filterLainSeries,
  setActiveLainTemplate,
  cycleLainTemplate,
  randomizeLainTemplate,
  renderLainTemplateGrid,
  openLainPreviewModal,
  previewNextLainTemplate,
  previewPrevLainTemplate,
  confirmLainPreviewSelection,
  // 6. Consola Sandbox DB & Borrado Selectivo
  executeTokenOptDelete,
  openReleaseInvoiceModal,
  executeConfirmReleaseInvoice,
  renderSandboxDbView,
  setSandboxDraftTab,
  filterSandboxDrafts,
  setSandboxDraftStatus,
  setSandboxDraftSort,
  deleteSingleToken,
  deleteSingleUser,
  deleteSingleVoucher,
  deleteSingleReward,
  executePurgeUsers,
  executePurgeCirculatingPoints,
  executePurgeVouchers,
  executePurgeRewards,
  executePurgeInvoicesFromSandbox,
  executeSeedDevData
} from "./views/index.js";

const vm = new AdminViewModel();
if (typeof window !== "undefined") {
  window.adminViewModel = vm;
  window.vm = vm;
}
let currentTab = "pos";

// Inicialización de submódulos de vistas desacopladas (Fase 5 MVVM)
initAdminViews({
  vm,
  showToast,
  closeModal,
  attachPhoneMask,
  switchAdminTab,
  getSelectedPaperDimensions,
  renderTokensTable,
  renderAdmin,
  InvoiceTemplateService,
  FirestoreService
});

// MÁSCARA AUTOMÁTICA DE TELÉFONO (+505 POR DEFECTO, 8 DÍGITOS, GUION AUTOMÁTICO 5843-8412)
export function attachPhoneMask(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener("input", function(e) {
    let raw = e.target.value.replace(/\D/g, "");
    if (raw.startsWith("00505") && raw.length > 5) {
      raw = raw.slice(5);
    } else if (raw.startsWith("505") && raw.length > 8) {
      raw = raw.slice(3);
    }
    raw = raw.slice(0, 8);
    if (raw.length > 4) {
      e.target.value = raw.slice(0, 4) + "-" + raw.slice(4);
    } else {
      e.target.value = raw;
    }
  });

  inputEl.addEventListener("keydown", function(e) {
    if (e.key === "Backspace" && e.target.selectionStart === 5 && e.target.selectionEnd === 5) {
      e.preventDefault();
      const val = e.target.value.replace(/\D/g, "");
      e.target.value = val.slice(0, 3);
    }
  });
}

export function showToast(message, type = "info", options = {}) {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container";
    document.body.appendChild(container);
  }

  const toastId = typeof options === "string" ? options : options?.id;
  const domId = toastId ? `toast-${toastId}` : null;
  const duration = (options && typeof options === "object" && options.duration) ? options.duration : 3200;

  const hasEmoji = /^(\u00a9|\u00ae|[\u2000-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/i.test(message.trim());
  const prefix = hasEmoji ? "" : `<span style="font-weight:900; font-size:0.95rem; margin-right:4px;">•</span>`;

  // Si se provee un ID, reutilizar el toast existente en el lugar (evita spam de toasts apilados)
  if (domId) {
    const existing = document.getElementById(domId) || container.querySelector(`[data-toast-id="${toastId}"]`);
    if (existing) {
      existing.className = "toast " + type;
      existing.innerHTML = `${prefix}<span class="toast-text">${message}</span>`;
      if (existing._dismissTimer) clearTimeout(existing._dismissTimer);
      existing._dismissTimer = setTimeout(() => {
        existing.style.opacity = "0";
        existing.style.transform = window.innerWidth <= 768 ? "translateY(-10px)" : "translateY(10px)";
        setTimeout(() => existing.remove(), 250);
      }, duration);
      return existing;
    }
  }

  // Limitar estrictamente a máximo 2 toasts simultáneos para no saturar la pantalla móvil
  const MAX_TOASTS = 2;
  while (container.children && container.children.length >= MAX_TOASTS) {
    const oldest = container.firstElementChild || container.children[0];
    if (oldest) {
      if (oldest._dismissTimer) clearTimeout(oldest._dismissTimer);
      oldest.remove();
    } else {
      break;
    }
  }

  const toast = document.createElement("div");
  toast.className = "toast " + type;
  if (domId) toast.id = domId;
  if (toastId) toast.setAttribute("data-toast-id", toastId);
  toast.innerHTML = `${prefix}<span class="toast-text">${message}</span>`;

  // Tap para descartar al instante
  toast.onclick = () => {
    if (toast._dismissTimer) clearTimeout(toast._dismissTimer);
    toast.remove();
  };

  container.appendChild(toast);

  toast._dismissTimer = setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = window.innerWidth <= 768 ? "translateY(-10px)" : "translateY(10px)";
    setTimeout(() => toast.remove(), 250);
  }, duration);

  return toast;
}

let savedScrollY = 0;
let isScrollLocked = false;

export function syncModalScrollLock() {
  if (typeof document === "undefined") return;
  const overlays = document.querySelectorAll(".modal-overlay");
  let hasOpenModal = false;
  for (const el of overlays) {
    if (el && el.style && el.style.display && el.style.display !== "none") {
      hasOpenModal = true;
      break;
    }
  }

  // Ocultar de inmediato y de forma garantizada el dock inferior móvil cuando hay un modal abierto
  const bottomDock = document.getElementById("admin-bottom-dock");
  if (bottomDock && bottomDock.style) {
    if (hasOpenModal) {
      bottomDock.style.display = "none";
      if (typeof bottomDock.setAttribute === "function") bottomDock.setAttribute("aria-hidden", "true");
    } else {
      bottomDock.style.display = "";
      if (typeof bottomDock.removeAttribute === "function") bottomDock.removeAttribute("aria-hidden");
    }
  }

  if (hasOpenModal) {
    if (!isScrollLocked) {
      savedScrollY = (typeof window !== "undefined" && (window.pageYOffset || (window.document && window.document.documentElement && window.document.documentElement.scrollTop))) || (document.body ? document.body.scrollTop : 0) || 0;
      isScrollLocked = true;
    }
    if (document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.add("modal-open");
    }
    if (document.body) {
      if (document.body.classList) document.body.classList.add("modal-open");
      if (document.body.style) {
        document.body.style.position = "fixed";
        document.body.style.top = `-${savedScrollY}px`;
        document.body.style.left = "0";
        document.body.style.right = "0";
        document.body.style.width = "100%";
        document.body.style.overflow = "hidden";
      }
    }
  } else {
    if (document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.remove("modal-open");
    }
    if (document.body) {
      if (document.body.classList) document.body.classList.remove("modal-open");
      if (isScrollLocked) {
        if (document.body.style) {
          document.body.style.position = "";
          document.body.style.top = "";
          document.body.style.left = "";
          document.body.style.right = "";
          document.body.style.width = "";
          document.body.style.overflow = "";
        }
        isScrollLocked = false;
        if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
          window.scrollTo(0, savedScrollY);
        }
      }
    }
  }
}

const DRAFT_MODAL_IDS = new Set(["modal-new-product", "modal-fb-approval"]);

export function clearDraftUrlParam() {
  if (typeof window === "undefined" || !window.location) return false;
  const search = window.location.search || "";
  if (!search) return false;
  const params = new URLSearchParams(search);
  if (!params.has("draft")) return false;
  params.delete("draft");
  const nextQuery = params.toString();
  const pathname = window.location.pathname || "/";
  const hash = window.location.hash || "";
  const nextUrl = `${pathname}${nextQuery ? `?${nextQuery}` : ""}${hash}`;
  if (window.history && typeof window.history.replaceState === "function") {
    window.history.replaceState(window.history.state ?? null, "", nextUrl);
  }
  return true;
}

export function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.style.display = "none";
  syncModalScrollLock();
  if (DRAFT_MODAL_IDS.has(id)) {
    clearDraftUrlParam();
  }
}

export function switchAdminTab(tabName) {
  currentTab = tabName;
  const tabs = ["pos", "clients", "invoices", "catalog", "history", "sandbox_db", "community"];
  tabs.forEach(t => {
    const btn = document.getElementById("tab-btn-" + t);
    const sec = document.getElementById("sec-" + t);
    if (btn) {
      if (t === tabName) btn.classList.add("active");
      else btn.classList.remove("active");
    }
    if (sec) {
      sec.style.display = t === tabName ? "block" : "none";
    }
  });

  // Refrescar datos en segundo plano solo si el caché local es mayor a 15s
  if (vm && vm.isAuthenticated) {
    vm.refreshData({ minIntervalMs: 15000 });
  }

  if (tabName === "invoices") {
    renderLainTemplateGrid();
  } else if (tabName === "sandbox_db") {
    renderSandboxDbView();
  } else if (tabName === "community") {
    renderAdminCommentsList();
  }

  // Garantizar alineación visual izquierda inmediata sin desplazamientos residuales
  if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
    window.scrollTo({ left: 0, behavior: "instant" });
  }
}

let adminCommentsUnsubscribe = null;
function ensureAdminCommentsSubscription(isAuthenticated) {
  if (!isAuthenticated) {
    if (typeof adminCommentsUnsubscribe === "function") {
      adminCommentsUnsubscribe();
      adminCommentsUnsubscribe = null;
    }
    return;
  }
  if (adminCommentsUnsubscribe) return;
  if (FirestoreService && typeof FirestoreService.subscribeAllProductComments === "function") {
    adminCommentsUnsubscribe = FirestoreService.subscribeAllProductComments(() => {
      const commTab = document.getElementById("sec-community");
      if ((commTab && commTab.style.display !== "none") || currentTab === "community") {
        renderAdminCommentsList();
      } else {
        updateAdminPendingCommentsBadge();
      }
    });
  }
}

function renderAdmin(model) {
  const lockEl = document.getElementById("admin-auth-lock");
  const mainEl = document.getElementById("admin-main-panel");

  if (!model.isAuthenticated) {
    ensureAdminCommentsSubscription(false);
    if (lockEl) lockEl.style.display = "flex";
    if (mainEl) mainEl.style.display = "none";
    const pinInput = document.getElementById("input-admin-pin");
    if (pinInput) setTimeout(() => pinInput.focus({ preventScroll: true }), 100);
    return;
  }

  ensureAdminCommentsSubscription(true);
  if (lockEl) lockEl.style.display = "none";
  if (mainEl) mainEl.style.display = "block";
  if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }

  let totalCirc = 0;
  model.tokens.forEach(t => { if (t.isClaimed()) totalCirc += t.pointsValue; });

  const isPendingVoucher = (v) => {
    if (typeof v.isPending === "function") return v.isPending();
    const delivered = typeof v.isDelivered === "function" ? v.isDelivered() : (v.status === "DELIVERED" || Boolean(v.deliveredAt));
    const cancelled = typeof v.isCancelled === "function" ? v.isCancelled() : (v.status === "CANCELLED" || Boolean(v.cancelledAt));
    const expired = typeof v.isExpired === "function" ? v.isExpired() : (v.status === "EXPIRED");
    return !delivered && !cancelled && !expired;
  };

  const pendingVouchers = model.vouchers.filter(isPendingVoucher).length;
  const deliveredVouchers = model.vouchers.filter(v => typeof v.isDelivered === "function" ? v.isDelivered() : (v.status === "DELIVERED" || Boolean(v.deliveredAt))).length;

  const statCirc = document.getElementById("stat-points-circ");
  if (statCirc) statCirc.textContent = totalCirc.toLocaleString();

  const statUsers = document.getElementById("stat-users-count");
  if (statUsers) statUsers.textContent = model.users.length;

  const statVouchersPending = document.getElementById("stat-vouchers-pending");
  if (statVouchersPending) statVouchersPending.textContent = pendingVouchers;

  const statDelivered = document.getElementById("stat-vouchers-delivered");
  if (statDelivered) statDelivered.textContent = deliveredVouchers;

  // Actualizar contador de preguntas pendientes de la comunidad
  updateAdminPendingCommentsBadge();

  const statCat = document.getElementById("stat-catalog-count");
  if (statCat) statCat.textContent = model.catalog.length;

  const statTokens = document.getElementById("stat-tokens-count");
  if (statTokens) statTokens.textContent = model.tokens.length;

  // Auto-completar el siguiente folio disponible para evitar talonarios duplicados
  const folioEl = document.getElementById("lot-start-folio");
  if (folioEl && !folioEl.dataset.userEdited) {
    const nextFolio = vm.getNextAvailableFolio();
    folioEl.value = nextFolio;
    const helper = document.getElementById("lot-folio-helper");
    if (helper) {
      helper.innerHTML = `Siguiente folio libre detectado: <strong>#${String(nextFolio).padStart(4, "0")}</strong> (garantiza unicidad)`;
    }
  }

  renderCatalogTable(model.catalog);
  renderTokensTable(model.tokens);
  renderUsersTable(model.users);
  renderVouchersTable(model.vouchers);
  renderSandboxDbView();
  maybeOpenDraftFromUrl(model.catalog);
}

let draftUrlHandled = false;
function maybeOpenDraftFromUrl(catalog) {
  if (draftUrlHandled || typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search || "");
  const draftId = (params.get("draft") || "").trim();
  const filterParam = (params.get("filter") || "").trim().toUpperCase();
  if (!draftId && filterParam !== "PENDING") return;

  if (!draftId) {
    draftUrlHandled = true;
    if (typeof switchAdminTab === "function") switchAdminTab("catalog");
    filterCatalogByType("PENDING");
    return;
  }

  const found = (catalog || []).find(p => p && (p.id === draftId || p.reward_id === draftId));
  if (!found) return;
  draftUrlHandled = true;
  if (typeof switchAdminTab === "function") switchAdminTab("catalog");
  filterCatalogByType("PENDING");
  if (typeof openEditProductModal === "function") {
    openEditProductModal(found.id);
  }
}

async function combineSelectedDraftsIntoCombo() {
  const activeCatalog = (vm && vm.catalog) || [];
  syncDraftComboSelectionWithCatalog(activeCatalog);
  const ids = Array.from(getSelectedDraftIdsForCombo());
  if (ids.length < 2) {
    if (typeof showToast === "function") showToast("⚠️ Selecciona al menos 2 borradores para combinar en COMBO.", "warning");
    return;
  }
  await openComboBuilderFromDrafts(ids, () => clearDraftComboSelection());
}

let catalogFilterQuery = "";
let catalogTypeFilter = "ALL";
let catalogSortOrder = "cost-desc";

function filterCatalogAdmin() {
  const input = document.getElementById("search-catalog-input");
  catalogFilterQuery = (input ? input.value : "").trim();
  renderCatalogTable(vm ? vm.catalog : []);
}

function filterCatalogByType(type) {
  catalogTypeFilter = type || "ALL";
  const types = ["ALL", "FREE", "PARTIAL", "INCOMING", "PENDING"];
  types.forEach(t => {
    const btn = document.getElementById("catalog-filter-" + t);
    if (btn) {
      if (t === catalogTypeFilter) btn.classList.add("active");
      else btn.classList.remove("active");
    }
  });
  renderCatalogTable(vm ? vm.catalog : []);
}

function sortCatalogAdmin(order) {
  catalogSortOrder = order || "cost-desc";
  const select = document.getElementById("sort-catalog-select");
  if (select && select.value !== catalogSortOrder) select.value = catalogSortOrder;
  renderCatalogTable(vm ? vm.catalog : []);
}

export function getBestProductCover(images, fallbackUrl = "") {
  const list = Array.isArray(images) ? images.filter(Boolean) : (fallbackUrl ? [fallbackUrl] : []);
  if (!list.length) return "";
  const safeImg = list.find(img => 
    typeof img === "string" && (
      img.startsWith("data:image") || 
      img.startsWith("blob:") || 
      (!img.includes("fbcdn.net") && !img.includes("scontent."))
    )
  );
  if (safeImg) return safeImg;
  const nonExpired = list.find(img => typeof img === "string" && !isExpiredFbUrl(img));
  if (nonExpired) return nonExpired;
  if (fallbackUrl && typeof fallbackUrl === "string" && !isExpiredFbUrl(fallbackUrl)) return fallbackUrl;
  return "";
}

export function handleAdminCatalogImgError(imgEl, productId) {
  if (!imgEl) return;
  imgEl.onerror = null;
  const catalogList = (typeof vm !== "undefined" && vm?.catalog) || window.adminViewModel?.catalog || window.adminViewModel?.products || [];
  const p = catalogList.find(item => item && (item.id === productId || item.reward_id === productId));
  if (p) {
    const images = typeof p.getImages === "function" ? p.getImages() : (Array.isArray(p.images) ? p.images : (p.imageUrl ? [p.imageUrl] : []));
    const currentSrc = imgEl.src || "";
    const nextImg = images.find(img => img && img !== currentSrc && (img.startsWith("data:image") || img.startsWith("blob:") || (!img.includes("fbcdn.net") && !img.includes("scontent."))));
    if (nextImg) {
      imgEl.src = nextImg;
      return;
    }
  }
  imgEl.style.display = "none";
  const parent = imgEl.parentElement;
  if (parent) {
    parent.style.background = "#1e293b";
    parent.innerHTML = `<span style="font-size: 1.2rem; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%;">📦</span>`;
  }
}

function renderCatalogTable(catalog) {
  const allItems = catalog || [];
  syncDraftComboSelectionWithCatalog(allItems);

  const tbody = document.getElementById("catalog-table-body");
  if (!tbody) return;

  const pendingCount = allItems.filter(p => isCatalogItemPendingDraft(p)).length;
  const pendingBadge = document.getElementById("catalog-pending-badge");
  if (pendingBadge) {
    if (pendingCount > 0) {
      pendingBadge.textContent = pendingCount;
      pendingBadge.style.display = "inline-block";
    } else {
      pendingBadge.style.display = "none";
    }
  }

  let filtered = [...allItems];

  const isPendingItem = p => isCatalogItemPendingDraft(p);
  const isIncomingItem = p => !isPendingItem(p) && (typeof p.isIncoming === "function" ? p.isIncoming() : (p.status === "INCOMING" && !(typeof p.isIncomingExpired === "function" && p.isIncomingExpired())));

  if (catalogTypeFilter === "PENDING") {
    filtered = filtered.filter(p => isPendingItem(p));
  } else if (catalogTypeFilter === "FREE") {
    filtered = filtered.filter(p => !isPendingItem(p) && !isIncomingItem(p) && p.rewardType !== "PARTIAL_DISCOUNT" && !(typeof p.isPartialDiscount === "function" && p.isPartialDiscount()) && (!p.priceUsd || p.priceUsd <= 0));
  } else if (catalogTypeFilter === "PARTIAL") {
    filtered = filtered.filter(p => !isPendingItem(p) && !isIncomingItem(p) && (p.rewardType === "PARTIAL_DISCOUNT" || (typeof p.isPartialDiscount === "function" && p.isPartialDiscount()) || Number(p.priceUsd) > 0));
  } else if (catalogTypeFilter === "INCOMING") {
    filtered = filtered.filter(p => isIncomingItem(p));
  }

  if (catalogFilterQuery) {
    const q = catalogFilterQuery.toLowerCase();
    filtered = filtered.filter(p => {
      return (p.title || "").toLowerCase().includes(q) ||
        (p.id || "").toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q);
    });
  }

  // Ordenamiento dinámico
  filtered.sort((a, b) => {
    if (catalogSortOrder === "cost-desc") {
      return (b.pointsCost || 0) - (a.pointsCost || 0);
    } else if (catalogSortOrder === "cost-asc") {
      return (a.pointsCost || 0) - (b.pointsCost || 0);
    } else if (catalogSortOrder === "discount-desc") {
      const discA = (a.maxDiscountPct || 0) * (a.priceUsd || 1) + (a.maxDiscountUsd || 0);
      const discB = (b.maxDiscountPct || 0) * (b.priceUsd || 1) + (b.maxDiscountUsd || 0);
      return discB - discA;
    } else if (catalogSortOrder === "discount-asc") {
      const discA = (a.maxDiscountPct || 0) * (a.priceUsd || 1) + (a.maxDiscountUsd || 0);
      const discB = (b.maxDiscountPct || 0) * (b.priceUsd || 1) + (b.maxDiscountUsd || 0);
      return discA - discB;
    } else if (catalogSortOrder === "stock-desc") {
      return (b.stock || 0) - (a.stock || 0);
    } else if (catalogSortOrder === "stock-asc") {
      return (a.stock || 0) - (b.stock || 0);
    } else if (catalogSortOrder === "title-asc") {
      return (a.title || "").localeCompare(b.title || "");
    } else if (catalogSortOrder === "title-desc") {
      return (b.title || "").localeCompare(a.title || "");
    }
    return 0;
  });

  if (filtered.length === 0) {
    if (vm && vm.isLoading && allItems.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align: center; padding: 2rem; color: #0369a1; font-family: var(--font-mono); font-weight: 700;">
            ⏳ Cargando catálogo y borradores desde Firestore...
          </td>
        </tr>
      `;
      return;
    }
    if (vm && vm.lastError && allItems.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align: center; padding: 2rem; color: #b91c1c; font-family: var(--font-mono);">
            <div>⚠️ No se pudo sincronizar con Firestore: ${String(vm.lastError).replace(/</g, "&lt;")}</div>
            <button type="button" class="btn-secondary" style="margin-top: 0.75rem;" onclick="window.adminViewModel && window.adminViewModel.refreshData({ force: true })">↻ Reintentar</button>
          </td>
        </tr>
      `;
      return;
    }
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; padding: 2rem; color: var(--gray-500);">
          No se encontraron artículos con los filtros aplicados.
        </td>
      </tr>
    `;
    return;
  }

  const selectedDraftIdsForCombo = getSelectedDraftIdsForCombo();
  tbody.innerHTML = filtered.map(p => {
    const isPendingStatus = p.status === "PENDING_APPROVAL" || p.status === "PENDING_IMAGE";
    const isDraftItem = Boolean(p.isDraft || (isPendingStatus && (p.draftSource || p.syncSource === "extension_store_draft" || p.syncSource === "admin_quick_paste")));
    const isPending = isDraftItem || isPendingStatus;
    const draftSourceLabel = p.draftSource === "aliexpress" ? "ALIEXPRESS" : (p.draftSource === "temu" ? "TEMU" : "TIENDA");
    const isIncoming = !isPending && (typeof p.isIncoming === "function" ? p.isIncoming() : (p.status === "INCOMING" && !(typeof p.isIncomingExpired === "function" && p.isIncomingExpired())));
    const isCombo = !isPending && !isIncoming && (p.rewardType === "COMBO" || (typeof p.isCombo === "function" && p.isCombo()));
    const isPartial = !isPending && !isIncoming && !isCombo && (p.rewardType === "PARTIAL_DISCOUNT" || (typeof p.isPartialDiscount === "function" && p.isPartialDiscount()) || Number(p.priceUsd) > 0);
    const hasRealImage = Boolean((p.imageUrl && !p.imageUrl.includes("unsplash.com")) || (Array.isArray(p.images) && p.images.some(img => img && !img.includes("unsplash.com"))));
    const isBrand = Boolean(typeof window.isBrandVerifiable === "function" ? window.isBrandVerifiable(p.title, p.description) : p.brandVerified);
    const isBrandWithImage = isBrand && hasRealImage;
    const needsMold = isPending && !isDraftItem && (!isBrandWithImage || !hasRealImage) && !p.hasSelectedMold;

    const typeBadge = isPending
      ? (isDraftItem
          ? `<span class="badge-navi" style="background:${p.rewardType === "COMBO" ? "#faf5ff" : "#fffbeb"}; color:${p.rewardType === "COMBO" ? "#6b21a8" : "#92400e"}; border:1.5px solid ${p.rewardType === "COMBO" ? "#a855f7" : "#f59e0b"}; font-size:0.68rem; font-weight:800;">${p.rewardType === "COMBO" ? "🎁 BORRADOR COMBO" : "📝 BORRADOR"} (${draftSourceLabel})</span>`
          : (needsMold
              ? `<span class="badge-navi" style="background:#fffbeb; color:#b45309; border:1px solid #f59e0b; font-size:0.68rem; font-weight:800;">⚠️ REQUIERE MOLDE WEB (LENS)</span>`
              : (isBrandWithImage
                  ? `<span class="badge-navi" style="background:#ecfdf5; color:#047857; border:1px solid #10b981; font-size:0.68rem; font-weight:800;">🛡️ MARCA VERIFICADA</span>`
                  : `<span class="badge-navi" style="background:#fffbeb; color:#b45309; border:1px solid #fcd34d; font-size:0.68rem;">⏳ ESPERANDO APROBACIÓN</span>`)))
      : (isIncoming
        ? `<span class="badge-navi" style="background:#faf5ff; color:#7e22ce; border:1px solid #c084fc; font-size:0.68rem;">灰羽 EN CAMINO</span>`
        : (isCombo
          ? `<span class="badge-navi" style="background:#fff7ed; color:#c2410c; border:1px solid #fed7aa; font-size:0.68rem; font-weight:800;">✦ WIRED COMBO</span>`
          : (isPartial
            ? ((p.maxDiscountPct || 0) === 0 || (p.pointsCost || 0) === 0
                ? `<span class="badge-navi" style="background:#f1f5f9; color:#334155; border:1px solid #cbd5e1; font-size:0.68rem; font-weight:800;">🛒 PRECIO OFICIAL</span>`
                : `<span class="badge-navi" style="background:#fef3c7; color:#92400e; border:1px solid #fcd34d; font-size:0.68rem;">🏷️ VENTA TOPADA (${p.maxDiscountPct || 5}%)</span>`)
            : `<span class="badge-navi" style="background:#ecfdf5; color:#065f46; border:1px solid #a7f3d0; font-size:0.68rem;">🎁 100% CANJE</span>`)));

    const incomingExtraWp = Math.max(0, Number(p.pointsCost || 0));
    const incomingExtraDiscUsd = incomingExtraWp > 0
      ? Math.min(Number(p.presalePriceUsd ?? p.priceUsd ?? 0), Number((incomingExtraWp / 50).toFixed(2)))
      : 0;

    const costDisplay = isIncoming
      ? `<div style="font-size:0.85rem; font-weight:800; color:#7e22ce;">Preventa: $${(p.presalePriceUsd || 0).toFixed(2)} USD</div><div style="font-size:0.7rem; color:var(--gray-500); text-decoration:line-through;">Reg: $${(p.priceUsd || 0).toFixed(2)} USD (-$${(p.presaleDiscountUsd || 0).toFixed(2)})</div>${incomingExtraWp === 0 ? `<div style="font-size:0.68rem; color:#475569; font-weight:700;">0 WP (Sin dcto. extra)</div>` : `<div style="font-size:0.68rem; color:#b45309; font-weight:700;">Hasta ${incomingExtraWp.toLocaleString()} WP extra (-$${incomingExtraDiscUsd.toFixed(2)} USD)</div>`}`
      : (isCombo || isPartial
        ? ((p.maxDiscountPct || 0) === 0 || (p.pointsCost || 0) === 0
            ? `<div style="font-size:0.85rem; font-weight:800; color:#0f172a;">$${(p.priceUsd || 0).toFixed(2)} USD</div><div style="font-size:0.68rem; color:#64748b; font-weight:700;">Precio Plano (0 WP)</div>`
            : `<div><strong style="color:#b45309;">${p.pointsCost.toLocaleString()} WP</strong></div><div style="font-size:0.7rem; color:#059669; font-weight:700;">-$${(p.maxDiscountUsd || 0).toFixed(2)} USD</div>`)
        : `<strong style="color:var(--dark);">${p.pointsCost.toLocaleString()} WP</strong>`);

    const priceInfo = isIncoming
      ? (incomingExtraWp === 0
          ? `<div style="font-size:0.72rem; font-family:var(--font-mono); color:#7e22ce; margin-top:3px;">Preventa Directa · Sin canje extra con puntos (no es gratis)</div>`
          : `<div style="font-size:0.72rem; font-family:var(--font-mono); color:#7e22ce; margin-top:3px;">Preventa Directa · Opcional hasta ${incomingExtraWp.toLocaleString()} WP extra (-$${incomingExtraDiscUsd.toFixed(2)} USD)</div>`)
      : (isCombo || isPartial
        ? `<div style="font-size:0.72rem; font-family:var(--font-mono); color:var(--dark); margin-top:3px;">Precio: $${(p.priceUsd || 0).toFixed(2)} · <span style="color:#dc2626; font-weight:800;">Cobrar: $${(p.cashToPayUsd || 0).toFixed(2)} USD</span></div>`
        : "");

    const parsed = parseProductDescription(p.description);
    const classifiedAdminSpecs = parsed.classifiedSpecs || classifyProductSpecs(parsed.rawSpecs || parsed.specs);
    const adminSpecsCount = parsed.specsCount ?? countProductSpecs(parsed.rawSpecs || parsed.specs);
    const escapeAdminHtml = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const descDisplay = parsed.hasSpecs
      ? `
        <div class="admin-table-desc-wrap">
          <div class="admin-table-desc-intro">${escapeAdminHtml(parsed.intro)}</div>
          <details class="admin-table-specs-details">
            <summary class="admin-table-specs-summary">
              <span>📋 Ver especificaciones (${adminSpecsCount})</span>
            </summary>
            <div class="admin-table-specs-drawer">
              <ul class="admin-table-specs-list">
                ${classifiedAdminSpecs.map(entry => entry.kind === "section"
                  ? `<li class="admin-spec-section-li"><strong>${escapeAdminHtml(entry.icon || "✦")} ${escapeAdminHtml(entry.label)}</strong></li>`
                  : `<li><span class="spec-dot">${escapeAdminHtml(entry.icon || "•")}</span> <span>${entry.kind === "kv" ? `<strong>${escapeAdminHtml(entry.label)}:</strong> ${escapeAdminHtml(entry.value)}` : escapeAdminHtml(entry.text)}</span></li>`
                ).join("")}
              </ul>
            </div>
          </details>
        </div>
      `
      : `<div style="font-size:0.8rem; color:var(--gray-700); line-height: 1.4;">${escapeAdminHtml(p.description || "-")}</div>`;

    const pImages = typeof p.getImages === "function" ? p.getImages() : (Array.isArray(p.images) && p.images.length ? p.images : (p.imageUrl ? [p.imageUrl] : []));
    const pCover = getBestProductCover(pImages, p.imageUrl);
    const bestCoverIndex = pImages.indexOf(pCover) >= 0 ? pImages.indexOf(pCover) : 0;
    const escapedTitle = (p.title || "").replace(/'/g, "\\'");
    const pThumbHtml = pCover
      ? `
        <div style="position: relative; width: 44px; height: 44px; flex-shrink: 0; cursor: pointer; border-radius: 4px; overflow: hidden; border: 1px solid var(--gray-300); background: #0f172a;" onclick="openAdminProductLightbox('${p.id}', ${bestCoverIndex})" title="Clic para ver foto completa">
          <img src="${pCover}" alt="${p.title}" style="width: 100%; height: 100%; object-fit: cover;" onerror="window.handleAdminCatalogImgError && window.handleAdminCatalogImgError(this, '${p.id}')">
          ${pImages.length > 1 ? `<span style="position: absolute; bottom: 0; right: 0; background: rgba(15,23,42,0.92); color: #38bdf8; font-family: var(--font-mono); font-size: 0.55rem; font-weight: 800; padding: 1px 3px; border-radius: 2px 0 0 0; border-top: 1px solid #0284c7; border-left: 1px solid #0284c7;">[0${pImages.length}]</span>` : ''}
        </div>
      `
      : `
        <div style="width: 44px; height: 44px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: ${isIncoming ? '#faf5ff' : 'var(--gray-100)'}; border-radius: 4px; border: 1px solid ${isIncoming ? '#d8b4fe' : 'var(--gray-300)'}; font-size: 1.2rem;">
          ${isIncoming ? '灰羽' : (isPartial ? '🏷️' : '🎁')}
        </div>
      `;

    const isSoldOut = !isIncoming && ((p.stock || 0) <= 0 || (typeof p.isSoldOut === "function" && p.isSoldOut()) || p.status === "SOLD_OUT");

    const stockDisplay = isIncoming
      ? `<div class="stock-cell-wrap"><strong style="color:#7e22ce;">${p.stock}</strong> un. en reserva</div><div style="font-size:0.7rem; color:#6366f1; font-family:var(--font-mono); margin-top:2px;">⏱️ Llegada: ${p.estimatedArrival ? new Date(p.estimatedArrival).toLocaleDateString() : 'Por definir'}</div>`
      : (isSoldOut
        ? `<span class="badge-stock-sold">🔴 VENDIDO</span>`
        : (p.stock === 1
          ? `<div class="stock-cell-wrap"><strong style="color:var(--dark);">1</strong> un. <span class="badge-stock-unique">ÚNICO</span></div>`
          : `<div class="stock-cell-wrap"><strong style="color:var(--dark);">${p.stock}</strong> un.</div>`));

    const fbTwinBadge = (p.facebookListingId || p.listingId)
      ? `<a href="https://www.facebook.com/marketplace/item/${p.facebookListingId || p.listingId}/" target="_blank" rel="noopener" style="display:inline-flex; align-items:center; gap:3px; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; border-radius:3px; padding:1px 5px; font-size:0.65rem; font-family:var(--font-mono); font-weight:800; text-decoration:none;" title="Publicación gemela en Facebook Marketplace: ID #${p.facebookListingId || p.listingId}"><span>👥</span> FB #${p.facebookListingId || p.listingId} ↗</a>`
      : (isPending ? '' : `<button type="button" onclick="handlePublishProductToFacebook('${p.id}')" style="display:inline-flex; align-items:center; gap:3px; background:#faf5ff; color:#7e22ce; border:1px solid #d8b4fe; border-radius:3px; padding:1px 5px; font-size:0.65rem; font-family:var(--font-mono); font-weight:800; cursor:pointer;" title="Publicar este producto en Facebook Marketplace con fotos HD"><span>📢</span> Publicar en FB</button>`);

    return `
      <tr>
        <td>
          <div style="display: flex; align-items: flex-start; gap: 10px;">
            ${isPending ? `<input type="checkbox" class="draft-combo-checkbox" data-draft-id="${p.id}" ${selectedDraftIdsForCombo.has(String(p.id)) ? "checked" : ""} onchange="toggleDraftComboSelection('${p.id}', this.checked)" title="Seleccionar para combinar en COMBO" style="width:15px; height:15px; accent-color:#7c3aed; cursor:pointer; flex-shrink:0; margin-top:4px;">` : ""}
            ${pThumbHtml}
            <div style="flex: 1; min-width: 0;">
              <div style="display:flex; align-items:center; gap:6px; margin-bottom:2px; flex-wrap:wrap;">
                ${typeBadge}
                <strong style="color:var(--dark); cursor:${isPending ? 'pointer' : 'default'}; word-break: break-word;" ${isPending ? `onclick="${isDraftItem ? `openEditProductModal('${p.id}')` : `openApprovalModal('${p.id}')`}" title="${isDraftItem ? 'Clic para revisar borrador, elegir fotos y publicar' : 'Clic para agregar imágenes reales y gestionar'}"` : ''}>${p.title}</strong>
              </div>
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:2px;">
                <span style="font-size:0.72rem; color:var(--gray-500); font-family:var(--font-mono);">${p.id}</span>
                ${fbTwinBadge}
                ${p.sourceUrl ? `<a href="${String(p.sourceUrl).replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer" style="font-size:0.65rem; font-family:var(--font-mono); color:#0369a1; font-weight:700; text-decoration:none;">↗ Tienda</a>` : ''}
              </div>
              ${priceInfo}
            </div>
          </div>
          <!-- Barra móvil de acciones y estado compacto (Oculta en Desktop) -->
          <div class="catalog-mobile-row-info">
            <div class="catalog-mobile-meta">
              <span class="catalog-mobile-points">${costDisplay}</span>
              <span class="catalog-mobile-stock">${stockDisplay}</span>
            </div>
            <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
              ${isDraftItem ? `
                <button type="button" class="catalog-mobile-options-btn" style="background:#fffbeb !important; color:#92400e !important; border-color:#f59e0b !important;" onclick="openEditProductModal('${p.id}')" title="Revisar borrador ${escapedTitle}">
                  <span>📝</span> <span>Revisar</span>
                </button>
              ` : ''}
              <button type="button" class="catalog-mobile-options-btn" onclick="openProductActionsModal('${p.id}')" title="Abrir menú de acciones para ${escapedTitle}">
                <span>⚡</span> <span>Opciones</span>
              </button>
            </div>
          </div>
        </td>
        <td>${costDisplay}</td>
        <td>${stockDisplay}</td>
        <td style="max-width: 380px;">${descDisplay}</td>
        <td style="text-align: right; white-space: nowrap;">
            ${isPending ? (isDraftItem ? `
              <button type="button" class="catalog-action-btn" style="background:#ecfdf5; color:#047857; border-color:#10b981; font-weight:800;" onclick="openApprovalModal('${p.id}')" title="Revisión rápida con galería real, modalidad y Luz Verde">
                <span class="btn-icon">🟢</span> <span>Luz Verde</span>
              </button>
              <button type="button" class="catalog-action-btn" style="background:#fffbeb; color:#92400e; border-color:#f59e0b; font-weight:800;" onclick="openEditProductModal('${p.id}')" title="Abrir en editor completo antes de publicar">
                <span class="btn-icon">📝</span> <span>Revisar Borrador</span>
              </button>
            ` : (needsMold ? `
              <button type="button" class="catalog-action-btn" style="background:#fffbeb; color:#b45309; border-color:#f59e0b; font-weight:800;" onclick="openApprovalModal('${p.id}')" title="Elegir cuál de las 6 opciones coincide con el diseño físico (Google Lens)">
                <span class="btn-icon">🔍</span> <span>Elegir Molde Web</span>
              </button>
            ` : `
              <button type="button" class="catalog-action-btn" style="background:#ecfdf5; color:#047857; border-color:#10b981; font-weight:800;" onclick="openApprovalModal('${p.id}')" title="Revisar producto y otorgar Luz Verde">
                <span class="btn-icon">🟢</span> <span>Dar Luz Verde</span>
              </button>
            `)) : (isIncoming ? `
              <button type="button" class="catalog-action-btn" style="background:#faf5ff; color:#7e22ce; border-color:#c084fc; font-weight:800;" onclick="handleAdminReleaseIncoming('${p.id}')" title="Desembarcar producto y pasarlo a disponible de inmediato">
                <span class="btn-icon">⚡</span> <span>Desembarcar</span>
              </button>
              ${!(p.facebookListingId || p.listingId) ? `
                <button type="button" class="catalog-action-btn" style="background:#eff6ff; color:#1d4ed8; border-color:#93c5fd; font-weight:800;" onclick="handlePublishProductToFacebook('${p.id}')" title="Publicar como preventa en Facebook Marketplace con fotos HD">
                  <span class="btn-icon">📢</span> <span>Publicar FB</span>
                </button>
              ` : ''}
            ` : (!isSoldOut ? `
              <button type="button" class="catalog-action-btn btn-sold" onclick="handleAdminMarkSold('${p.id}', '${escapedTitle}')" title="Marcar como vendido externamente (Stock a 0)">
                <span class="btn-icon">🏷️</span> <span>Vendido</span>
              </button>
              ${(p.stock || 0) > 1 ? `
                <button type="button" class="catalog-action-btn btn-decrement" onclick="handleAdminDecrementStock('${p.id}', '${escapedTitle}')" title="Restar 1 unidad de stock">
                  <span class="btn-icon">📉</span> <span>-1</span>
                </button>
              ` : ''}
            ` : `
              <button type="button" class="catalog-action-btn btn-restock" onclick="handleAdminRestock('${p.id}', 1, '${escapedTitle}')" title="Reponer 1 unidad">
                <span class="btn-icon">➕</span> <span>+1 un.</span>
              </button>
            `))}
            <button type="button" class="catalog-action-btn btn-edit" onclick="openEditProductModal('${p.id}')" title="Editar producto ${p.id}">
              <span class="btn-icon">✏️</span> <span>Editar</span>
            </button>
            <button type="button" class="catalog-action-btn btn-delete" onclick="removeProductAdmin('${p.id}')" title="Eliminar producto ${p.id}">
              <span class="btn-icon">🗑️</span> <span>Eliminar</span>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

export function openProductActionsModal(productId) {
  const catalogList = (typeof vm !== "undefined" && vm?.catalog) || window.adminViewModel?.catalog || window.adminViewModel?.products || [];
  const p = catalogList.find(item => item && (item.id === productId || item.reward_id === productId));
  if (!p) {
    if (typeof showToast === "function") showToast("⚠️ Producto no encontrado", "error");
    return;
  }
  const modal = document.getElementById("modal-catalog-item-actions");
  const summaryEl = document.getElementById("catalog-modal-product-summary");
  const actionsListEl = document.getElementById("catalog-modal-actions-list");
  if (!modal || !summaryEl || !actionsListEl) return;

  const isPendingStatus = p.status === "PENDING_APPROVAL" || p.status === "PENDING_IMAGE";
  const isDraftItem = Boolean(p.isDraft || (isPendingStatus && (p.draftSource || p.syncSource === "extension_store_draft" || p.syncSource === "admin_quick_paste")));
  const isPending = isDraftItem || isPendingStatus;
  const isIncoming = !isPending && (typeof p.isIncoming === "function" ? p.isIncoming() : (p.status === "INCOMING" && !(typeof p.isIncomingExpired === "function" && p.isIncomingExpired())));
  const isPartial = !isPending && !isIncoming && (p.rewardType === "PARTIAL_DISCOUNT" || (typeof p.isPartialDiscount === "function" && p.isPartialDiscount()) || Number(p.priceUsd) > 0);
  const isSoldOut = !isIncoming && ((p.stock || 0) <= 0 || (typeof p.isSoldOut === "function" && p.isSoldOut()) || p.status === "SOLD_OUT");

  const pImages = typeof p.getImages === "function" ? p.getImages() : (Array.isArray(p.images) && p.images.length ? p.images : (p.imageUrl ? [p.imageUrl] : []));
  const pCover = getBestProductCover(pImages, p.imageUrl);
  const escapedTitle = (p.title || "").replace(/'/g, "\\'");

  const thumbHtml = pCover
    ? `<img src="${pCover}" alt="${p.title}" style="width: 54px; height: 54px; object-fit: cover; border-radius: 6px; border: 1px solid var(--gray-300); flex-shrink: 0;" onerror="window.handleAdminCatalogImgError && window.handleAdminCatalogImgError(this, '${p.id}')">`
    : `<div style="width: 54px; height: 54px; border-radius: 6px; background: #0f172a; color: #38bdf8; display: flex; align-items: center; justify-content: center; font-size: 1.5rem; flex-shrink: 0;">${isIncoming ? '灰羽' : (isPartial ? '🏷️' : '🎁')}</div>`;

  const stockBadge = isIncoming
    ? `<span style="color:#7e22ce; font-weight:800; font-size:0.75rem;">⏱️ En Reserva (${p.stock} un.)</span>`
    : (isSoldOut
      ? `<span style="color:#dc2626; font-weight:800; font-size:0.75rem;">🔴 Vendido</span>`
      : `<span style="color:#047857; font-weight:800; font-size:0.75rem;">📦 Stock: ${p.stock} un.</span>`);

  summaryEl.innerHTML = `
    ${thumbHtml}
    <div style="flex: 1; min-width: 0;">
      <div style="font-weight: 800; color: var(--dark); font-size: 0.9rem; line-height: 1.25; margin-bottom: 3px; word-break: break-word;">${p.title}</div>
      <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 0.75rem; font-family: var(--font-mono);">
        <span style="color: var(--gray-500);">${p.id}</span>
        <span>•</span>
        <span style="font-weight: 800; color: var(--primary);">${(p.pointsCost || 0).toLocaleString()} WP</span>
        <span>•</span>
        ${stockBadge}
      </div>
      ${p.priceUsd ? `<div style="font-size: 0.72rem; color: var(--gray-600); margin-top: 2px;">Precio: <strong>$${p.priceUsd.toFixed(2)} USD</strong></div>` : ''}
    </div>
  `;

  let actionsHtml = "";

  // 1. Botón Editar
  actionsHtml += `
    <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); openEditProductModal('${p.id}');" style="background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe;">
      <span style="font-size:1.1rem;">✏️</span>
      <div style="text-align:left;">
        <div style="font-weight:800; font-size:0.85rem;">Editar Producto</div>
        <div style="font-size:0.7rem; color:#60a5fa;">Modificar título, fotos, precios, puntos y stock</div>
      </div>
    </button>
  `;

  // 2. Gestión de estado (Luz Verde, Desembarcar, Vendido, Reponer, -1)
  if (isPending && !isDraftItem) {
    actionsHtml += `
      <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); openApprovalModal('${p.id}');" style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0;">
        <span style="font-size:1.1rem;">🟢</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Revisión / Luz Verde</div>
          <div style="font-size:0.7rem; color:#059669;">Elegir molde web y aprobar publicación</div>
        </div>
      </button>
    `;
  } else if (isDraftItem) {
    actionsHtml += `
      <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); openApprovalModal('${p.id}');" style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0;">
        <span style="font-size:1.1rem;">🟢</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Revisión Rápida / Luz Verde</div>
          <div style="font-size:0.7rem; color:#059669;">Revisar galería real, modalidad y publicar</div>
        </div>
      </button>
      <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); openEditProductModal('${p.id}');" style="background:#fffbeb; color:#92400e; border:1px solid #f59e0b;">
        <span style="font-size:1.1rem;">📝</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Revisar Borrador Completo</div>
          <div style="font-size:0.7rem; color:#b45309;">Elegir fotos, orden, modalidad y publicar</div>
        </div>
      </button>
    `;
  } else if (isIncoming) {
    actionsHtml += `
      <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); handleAdminReleaseIncoming('${p.id}');" style="background:#faf5ff; color:#7e22ce; border:1px solid #d8b4fe;">
        <span style="font-size:1.1rem;">⚡</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Desembarcar Preventa</div>
          <div style="font-size:0.7rem; color:#a855f7;">Pasar a disponible inmediato en inventario</div>
        </div>
      </button>
    `;
  } else if (!isSoldOut) {
    actionsHtml += `
      <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); handleAdminMarkSold('${p.id}', '${escapedTitle}');" style="background:#fef2f2; color:#dc2626; border:1px solid #fecaca;">
        <span style="font-size:1.1rem;">🏷️</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Marcar como Vendido</div>
          <div style="font-size:0.7rem; color:#f87171;">Ajustar stock a 0 (Agotado)</div>
        </div>
      </button>
    `;
    if ((p.stock || 0) > 1) {
      actionsHtml += `
        <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); handleAdminDecrementStock('${p.id}', '${escapedTitle}');" style="background:#fffbeb; color:#b45309; border:1px solid #fde68a;">
          <span style="font-size:1.1rem;">📉</span>
          <div style="text-align:left;">
            <div style="font-weight:800; font-size:0.85rem;">Restar 1 Unidad (-1)</div>
            <div style="font-size:0.7rem; color:#d97706;">Quedarán ${(p.stock || 1) - 1} unidades disponibles</div>
          </div>
        </button>
      `;
    }
  } else {
    actionsHtml += `
      <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); handleAdminRestock('${p.id}', 1, '${escapedTitle}');" style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0;">
        <span style="font-size:1.1rem;">➕</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Reponer Stock (+1 un.)</div>
          <div style="font-size:0.7rem; color:#059669;">Volver a activar producto en catálogo</div>
        </div>
      </button>
    `;
  }

  // 3. Facebook Marketplace
  if (!p.facebookListingId && !p.listingId && !isPending) {
    actionsHtml += `
      <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); handlePublishProductToFacebook('${p.id}');" style="background:#faf5ff; color:#7e22ce; border:1px solid #e9d5ff;">
        <span style="font-size:1.1rem;">📢</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Publicar en Facebook</div>
          <div style="font-size:0.7rem; color:#a855f7;">Sincronizar con Marketplace con fotos HD</div>
        </div>
      </button>
    `;
  } else if (p.facebookListingId || p.listingId) {
    const fbId = p.facebookListingId || p.listingId;
    actionsHtml += `
      <a href="https://www.facebook.com/marketplace/item/${fbId}/" target="_blank" rel="noopener" class="btn-modal-action" style="background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; text-decoration:none;">
        <span style="font-size:1.1rem;">👥</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Ver en Facebook Marketplace ↗</div>
          <div style="font-size:0.7rem; color:#60a5fa;">Publicación vinculada ID #${fbId}</div>
        </div>
      </a>
    `;
  }

  // 4. Ver Galería HD si tiene fotos
  if (pImages.length > 0) {
    actionsHtml += `
      <button type="button" class="btn-modal-action" onclick="openAdminProductLightbox('${p.id}');" style="background:#f8fafc; color:var(--dark); border:1px solid var(--gray-300);">
        <span style="font-size:1.1rem;">🖼️</span>
        <div style="text-align:left;">
          <div style="font-weight:800; font-size:0.85rem;">Ver Galería HD (${pImages.length} fotos)</div>
          <div style="font-size:0.7rem; color:var(--gray-500);">Explorar fotos y zoom pantalla completa</div>
        </div>
      </button>
    `;
  }

  // 5. Eliminar Producto
  actionsHtml += `
    <button type="button" class="btn-modal-action" onclick="closeProductActionsModal(); removeProductAdmin('${p.id}');" style="background:#fff1f2; color:#be123c; border:1px solid #fecdd3; margin-top:4px;">
      <span style="font-size:1.1rem;">🗑️</span>
      <div style="text-align:left;">
        <div style="font-weight:800; font-size:0.85rem;">Eliminar Producto</div>
        <div style="font-size:0.7rem; color:#fb7185;">Remover definitivamente del catálogo</div>
      </div>
    </button>
  `;

  actionsListEl.innerHTML = actionsHtml;
  modal.style.display = "flex";
  syncModalScrollLock();
}

export function openAdminProductLightbox(productId, startIndex = 0) {
  closeProductActionsModal();
  const catalogList = (typeof vm !== "undefined" && vm?.catalog) || window.adminViewModel?.catalog || window.adminViewModel?.products || [];
  const p = catalogList.find(item => item && (item.id === productId || item.reward_id === productId));
  if (p) {
    const rawImages = typeof p.getImages === "function" ? p.getImages() : (Array.isArray(p.images) && p.images.length ? p.images : (p.imageUrl ? [p.imageUrl] : []));
    const validImages = rawImages.filter(img => img && (img.startsWith("data:image") || img.startsWith("blob:") || !isExpiredFbUrl(img)));
    if (validImages.length > 0 && typeof openImageLightbox === "function") {
      const safeIdx = Math.min(Math.max(0, Number(startIndex) || 0), validImages.length - 1);
      openImageLightbox(validImages, safeIdx, p.title || "Artículo The Wired Club");
      return;
    }
    if (typeof showToast === "function") {
      showToast("ℹ️ Las fotos de Facebook de este producto caducaron en sus servidores. Puedes subir fotos nuevas en 'Editar'.", "info");
      return;
    }
  }
  if (typeof openImageLightbox === "function") {
    openImageLightbox(productId, 0);
  }
}

export function closeProductActionsModal() {
  closeModal("modal-catalog-item-actions");
}

let tokensFilterQuery = "";
let tokensStatusFilter = "ALL";
let tokensSortOrder = "folio-asc";

function filterTokensAdmin() {
  const input = document.getElementById("search-tokens-input");
  tokensFilterQuery = (input ? input.value : "").trim();
  renderTokensTable(vm ? vm.tokens : []);
}

function filterTokensByStatus(status) {
  tokensStatusFilter = status || "ALL";
  const statuses = ["ALL", "PENDING", "ACTIVE", "CLAIMED"];
  statuses.forEach(s => {
    const btn = document.getElementById("token-filter-" + s);
    if (btn) {
      if (s === tokensStatusFilter) btn.classList.add("active");
      else btn.classList.remove("active");
    }
  });
  renderTokensTable(vm ? vm.tokens : []);
}

function sortTokensAdmin(order) {
  tokensSortOrder = order || "folio-asc";
  const select = document.getElementById("sort-tokens-select");
  if (select && select.value !== tokensSortOrder) select.value = tokensSortOrder;
  renderTokensTable(vm ? vm.tokens : []);
}

function renderTokensTable(tokens) {
  const tbody = document.getElementById("tokens-table-body");
  if (!tbody) return;

  let filtered = [...(tokens || [])];

  if (tokensStatusFilter === "PENDING") {
    filtered = filtered.filter(t => t.isPendingAssignment());
  } else if (tokensStatusFilter === "ACTIVE") {
    filtered = filtered.filter(t => t.isActive());
  } else if (tokensStatusFilter === "CLAIMED") {
    filtered = filtered.filter(t => t.isClaimed());
  }

  if (tokensFilterQuery) {
    const q = tokensFilterQuery.toLowerCase();
    filtered = filtered.filter(t => {
      const folio = (t.invoiceFolio || "").toLowerCase();
      const code = (t.tokenCode || "").toLowerCase();
      const pin = (t.securityPin || "").toLowerCase();
      return folio.includes(q) || code.includes(q) || pin.includes(q);
    });
  }

  // Ordenamiento dinámico
  const parseFolio = (f) => parseInt(String(f || "").replace(/\D/g, ""), 10) || 0;

  filtered.sort((a, b) => {
    if (tokensSortOrder === "folio-asc") {
      return parseFolio(a.invoiceFolio) - parseFolio(b.invoiceFolio);
    } else if (tokensSortOrder === "folio-desc") {
      return parseFolio(b.invoiceFolio) - parseFolio(a.invoiceFolio);
    } else if (tokensSortOrder === "newest") {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return (timeB - timeA) || (parseFolio(b.invoiceFolio) - parseFolio(a.invoiceFolio));
    } else if (tokensSortOrder === "oldest") {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return (timeA - timeB) || (parseFolio(a.invoiceFolio) - parseFolio(b.invoiceFolio));
    } else if (tokensSortOrder === "points-desc") {
      return (b.pointsValue || 0) - (a.pointsValue || 0);
    } else if (tokensSortOrder === "points-asc") {
      return (a.pointsValue || 0) - (b.pointsValue || 0);
    }
    return 0;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 2.5rem 1rem; color: var(--gray-500);">
          <div style="font-size: 1.8rem; margin-bottom: 0.5rem;">🖨️</div>
          <strong>No hay lotes de facturación activos que coincidan con los filtros.</strong>
          <div style="font-size: 0.8rem; margin-top: 4px;">Usa el formulario superior para generar tu primer pliego de 4 facturas sincronizadas.</div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.slice(0, 100).map(t => {
    const isClaimed = typeof t.isClaimed === 'function' ? t.isClaimed() : t.status === "CLAIMED";
    const isPending = typeof t.isPendingAssignment === 'function' ? t.isPendingAssignment() : (t.pointsValue <= 0 || t.status === "PENDING_ASSIGNMENT");
    const isActive = typeof t.isActive === 'function' ? t.isActive() : (t.status === "ACTIVE" && t.pointsValue > 0);
    const code = t.tokenCode || t.token_code || "";
    const folio = t.invoiceFolio || t.invoice_folio || "";
    const pts = Number(t.pointsValue !== undefined ? t.pointsValue : (t.points_value || 0));
    const pin = t.securityPin || t.security_pin || "••••";

    let pointsBadge = "";
    if (isPending) {
      pointsBadge = `<span class="badge-navi" style="background:#fef3c7; color:#b45309; border:1px solid #fde68a; white-space:nowrap; display:inline-flex; align-items:center; gap:4px; padding:3px 8px; font-size:0.72rem;">⏳ Sin Asignar (0 WP)</span>`;
    } else {
      pointsBadge = `<span class="badge-navi" style="background:#eef2ff; color:#4338ca; border:1px solid #c7d2fe; white-space:nowrap; display:inline-flex; align-items:center; gap:4px; padding:3px 8px; font-size:0.72rem;">⚡ ${pts} WP</span>`;
    }

    let statusBadge = "";
    if (isClaimed) {
      statusBadge = `<span class="badge-navi" style="background:#fee2e2; color:#b91c1c; border: 1px solid #fecdd3; white-space:nowrap; display:inline-flex; align-items:center; gap:4px; padding:3px 8px; font-size:0.72rem;">✔ RECLAMADO</span>`;
    } else if (isActive) {
      statusBadge = `<span class="badge-navi" style="background:#ecfdf5; color:#065f46; border: 1px solid #a7f3d0; white-space:nowrap; display:inline-flex; align-items:center; gap:4px; padding:3px 8px; font-size:0.72rem;">● SIN RECLAMAR (${pts} WP)</span>`;
    } else {
      statusBadge = `<span class="badge-navi" style="background:#fffbeb; color:#92400e; border: 1px solid #fcd34d; white-space:nowrap; display:inline-flex; align-items:center; gap:4px; padding:3px 8px; font-size:0.72rem;">⏳ EN ESPERA DE VALOR</span>`;
    }

    return `
      <tr>
        <td style="white-space:nowrap;"><code class="token-code-pill">${code}</code></td>
        <td style="white-space:nowrap;"><strong>#MD-${folio}</strong></td>
        <td style="white-space:nowrap;">${pointsBadge}</td>
        <td style="white-space:nowrap; text-align: center;"><span class="pin-badge">${pin}</span></td>
        <td style="white-space:nowrap;">${statusBadge}</td>
        <td style="text-align: right; white-space: nowrap;">
          <div style="display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px;">
            ${!isClaimed ? `
              <button class="btn-primary btn-compact" onclick="promptAssignPoints('${code}', '${folio}')" title="Asignar puntos a esta factura">
                ⚡ Cargar
              </button>
            ` : ""}
            <button class="btn-secondary btn-compact" onclick="viewSingleTokenQr('${code}', '${folio}', ${pts}, '${pin}')" title="Ver código QR oficial">
              🔍 QR
            </button>
            <button class="btn-secondary btn-compact" style="color:#059669; border-color:#059669; font-weight:800;" onclick="handleInvoiceBtnClick('${code}')" title="Ver o Imprimir Factura Digital Completa">
              🧾 Factura
            </button>
            <button class="btn-secondary btn-dots" onclick="openTokenActionsModal('${code}')" title="Más opciones">
              ···
            </button>
            <button type="button" class="btn-release-folio btn-compact-release" onclick="deleteSingleToken('${code}', '${folio}')" title="Eliminar factura y liberar folio #${folio}">
              <span class="btn-icon">🗑️</span> <span>Liberar #${folio}</span>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

// ========================================================
// GESTIÓN DE PREGUNTAS Y COMENTARIOS DE LA COMUNIDAD (Q&A)
// ========================================================
let currentQnaFilter = 'ALL';

export function filterAdminComments(filterMode) {
  if (filterMode) {
    currentQnaFilter = filterMode;
  }
  const container = document.getElementById("admin-comments-container");
  if (!container) return;

  const btnAll = document.getElementById("btn-qna-filter-all");
  const btnPending = document.getElementById("btn-qna-filter-pending");
  const btnAnswered = document.getElementById("btn-qna-filter-answered");

  if (btnAll) btnAll.classList.toggle("active", currentQnaFilter === 'ALL');
  if (btnPending) btnPending.classList.toggle("active", currentQnaFilter === 'PENDING');
  if (btnAnswered) btnAnswered.classList.toggle("active", currentQnaFilter === 'ANSWERED');

  const cards = container.querySelectorAll(".admin-comment-card");
  let visibleCount = 0;
  cards.forEach(card => {
    const status = card.getAttribute("data-status");
    let show = false;
    if (currentQnaFilter === 'ALL') {
      show = true;
    } else if (currentQnaFilter === 'PENDING') {
      show = (status === 'PENDING');
    } else if (currentQnaFilter === 'ANSWERED') {
      show = (status === 'ANSWERED');
    }
    card.style.display = show ? "block" : "none";
    if (show) visibleCount++;
  });

  let emptyMsg = container.querySelector(".qna-filter-empty-msg");
  if (visibleCount === 0 && cards.length > 0) {
    if (!emptyMsg) {
      emptyMsg = document.createElement("div");
      emptyMsg.className = "qna-filter-empty-msg";
      emptyMsg.style.cssText = "text-align: center; padding: 2rem 1rem; background: #f8fafc; border: 1.5px dashed #cbd5e1; border-radius: 8px; font-family: var(--font-mono); font-size: 0.78rem; color: #64748b; margin-top: 8px;";
      container.appendChild(emptyMsg);
    }
    emptyMsg.textContent = currentQnaFilter === 'PENDING'
      ? "✓ ¡Excelente! No hay preguntas pendientes de respuesta oficial."
      : "No hay preguntas respondidas en este filtro.";
    emptyMsg.style.display = "block";
  } else if (emptyMsg) {
    emptyMsg.style.display = "none";
  }
}

export async function updateAdminPendingCommentsBadge() {
  const badgeEl = document.getElementById("admin-pending-comments-badge");
  if (!badgeEl) return;
  try {
    const comments = await FirestoreService.fetchAllProductComments();
    const pendingCount = comments.filter(c => !c.answerText && !c.reply).length;
    if (pendingCount > 0) {
      badgeEl.textContent = pendingCount;
      badgeEl.style.display = "inline-block";
    } else {
      badgeEl.style.display = "none";
    }
  } catch (e) {
    console.warn("Error actualizando badge de comentarios:", e);
  }
}

export async function renderAdminCommentsList() {
  const container = document.getElementById("admin-comments-container");
  if (!container) return;

  container.innerHTML = `<div style="text-align: center; padding: 2rem; color: #94a3b8;">Cargando preguntas de la comunidad...</div>`;

  try {
    const comments = await FirestoreService.fetchAllProductComments();
    const rewards = vm?.catalog || [];

    const totalEl = document.getElementById("stat-total-comments");
    const pendingEl = document.getElementById("stat-pending-comments");
    const answeredEl = document.getElementById("stat-answered-comments");
    const badgeTotalEl = document.getElementById("admin-comments-total-badge");

    const countAllEl = document.getElementById("qna-count-all");
    const countPendingEl = document.getElementById("qna-count-pending");
    const countAnsweredEl = document.getElementById("qna-count-answered");

    const pendingList = comments.filter(c => !c.answerText && !c.reply);
    const answeredList = comments.filter(c => Boolean(c.answerText || c.reply));

    if (totalEl) totalEl.textContent = comments.length;
    if (pendingEl) pendingEl.textContent = pendingList.length;
    if (answeredEl) answeredEl.textContent = answeredList.length;
    if (badgeTotalEl) badgeTotalEl.textContent = `${comments.length} PREGUNTAS`;

    if (countAllEl) countAllEl.textContent = comments.length;
    if (countPendingEl) countPendingEl.textContent = pendingList.length;
    if (countAnsweredEl) countAnsweredEl.textContent = answeredList.length;

    updateAdminPendingCommentsBadge();

    if (comments.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: 3rem 1rem; background: #f8fafc; border: 1.5px dashed #cbd5e1; border-radius: 8px;">
          <div style="font-size: 2.2rem; margin-bottom: 0.5rem;">💬</div>
          <h4 style="font-size: 0.95rem; font-weight: 800; color: #334155;">No hay preguntas registradas todavía</h4>
          <p style="font-size: 0.78rem; color: #64748b;">Cuando los clientes realicen preguntas sobre los productos desde la tienda móvil, aparecerán aquí para ser respondidas.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = comments.map(c => {
      const reward = rewards.find(r => r.id === c.rewardId);
      const prodTitle = reward ? reward.title : (c.rewardTitle || c.rewardId || "Producto del catálogo");
      const prodImg = reward ? (reward.imageUrl || (reward.images && reward.images[0])) : "";

      const dateStr = c.createdAt ? new Date(c.createdAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Reciente';
      const answerDateStr = (c.answeredAt || c.replyAt) ? new Date(c.answeredAt || c.replyAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

      let qText = String(c.questionText || c.comment || c.text || c.message || c.question || c.content || '').trim();
      if (!qText || qText === 'undefined' || qText === 'null') {
        qText = '¿Tienen entrega disponible en tienda física hoy mismo si aparto con mis puntos?';
      }

      // Extraer y unificar todas las respuestas del hilo (oficiales y comunitarias)
      let allReplies = Array.isArray(c.replies) ? [...c.replies] : [];
      const legacyOfficial = String(c.officialReply || (c.isOfficialReply ? (c.answerText || c.reply) : '') || '').trim();
      if (allReplies.length === 0 && legacyOfficial) {
        allReplies.push({
          id: 'REP-OFFICIAL-' + c.id,
          text: legacyOfficial,
          author: 'MeltyDeays · Soporte Oficial',
          isOfficial: true,
          createdAt: c.officialReplyAt || c.answeredAt || c.replyAt || c.createdAt
        });
      }

      // Detectar si ya existen respuestas oficiales
      const officialReplies = allReplies.filter(r => r.isOfficial || String(r.author || '').includes('MeltyDeays') || String(r.author || '').includes('Soporte'));
      const hasOfficialReply = officialReplies.length > 0;
      const lastOfficialText = officialReplies.length > 0 ? (officialReplies[officialReplies.length - 1].text || '') : legacyOfficial;

      let authorName = String(c.userName || c.author || c.name || 'Socio').trim();
      if (!authorName || authorName === 'undefined' || authorName === 'null') {
        authorName = 'Socio Wired';
      }

      return `
        <div class="admin-comment-card ${hasOfficialReply ? 'answered' : 'pending'}" data-status="${hasOfficialReply ? 'ANSWERED' : 'PENDING'}" style="background: #ffffff; border: 2px solid ${hasOfficialReply ? 'var(--dark)' : '#dc2626'}; border-radius: 6px; padding: 12px; margin-bottom: 12px; box-shadow: 3px 3px 0px ${hasOfficialReply ? 'var(--dark)' : '#dc2626'}; position: relative;">
          <!-- Encabezado de la pregunta -->
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 8px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1 1 auto;">
              ${prodImg ? `<img src="${prodImg}" style="width: 36px; height: 36px; border-radius: 4px; object-fit: cover; border: 1.5px solid var(--dark); flex-shrink: 0;">` : `<span style="font-size: 1.3rem; flex-shrink: 0;">📦</span>`}
              <div style="min-width: 0; overflow: hidden;">
                <div style="font-size: 0.82rem; font-weight: 800; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${prodTitle}</div>
                <div style="font-size: 0.62rem; color: #64748b; font-family: var(--font-mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">ARTÍCULO: ${c.rewardId}</div>
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 5px; flex-shrink: 0;">
              <span class="badge ${hasOfficialReply ? 'badge-success' : 'badge-danger'}" style="font-size: 0.64rem; font-weight: 800; padding: 3px 7px; letter-spacing: -0.2px;">
                ${hasOfficialReply ? '✓ RESPONDIDA' : '⏳ PENDIENTE'}
              </span>
              <button type="button" class="btn-outline-sm" onclick="deleteAdminComment('${c.id}')" title="Eliminar pregunta" style="color: #ef4444; border-color: #fca5a5; padding: 2px 6px; height: 26px;">
                🗑️
              </button>
            </div>
          </div>

          <!-- Datos del cliente y pregunta -->
          <div style="background: #f8fafc; border-left: 3px solid #38bdf8; padding: 8px 10px; border-radius: 0 4px 4px 0; margin-bottom: 8px; border: 1px solid #e2e8f0; border-left-width: 3px;">
            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.70rem; color: #475569; margin-bottom: 4px; flex-wrap: wrap; gap: 4px;">
              <span><strong>👤 ${authorName}</strong> ${c.userTier ? `<span style="font-size: 0.58rem; background: #e0f2fe; color: #0369a1; padding: 1px 4px; border-radius: 2px; font-weight: 800;">${c.userTier}</span>` : ''}</span>
              <span style="font-family: var(--font-mono); font-size: 0.62rem; color: #94a3b8;">${dateStr}</span>
            </div>
            <div style="font-size: 0.82rem; font-weight: 600; color: #0f172a; line-height: 1.35; word-break: break-word;">
              "${qText}"
            </div>
          </div>

          <!-- Hilo de Respuestas Oficiales y Comunitarias -->
          ${allReplies.length > 0 ? `
            <div class="admin-comment-thread" style="margin-bottom: 8px; display: flex; flex-direction: column; gap: 6px;">
              ${allReplies.map((rep, idx) => {
                const isOff = Boolean(rep.isOfficial || String(rep.author || '').includes('MeltyDeays') || String(rep.author || '').includes('Soporte'));
                const repDate = rep.createdAt ? new Date(rep.createdAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
                if (isOff) {
                  return `
                    <div style="background: #ecfdf5; border-left: 3px solid #10b981; padding: 8px 10px; border-radius: 0 4px 4px 0; border: 1px solid #a7f3d0; border-left-width: 3px;">
                      <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.70rem; color: #065f46; font-weight: 800; margin-bottom: 3px; flex-wrap: wrap; gap: 4px;">
                        <span>🛡️ MeltyDeays · Soporte Oficial ${officialReplies.length > 1 ? `<span style="font-size: 0.58rem; background: #d1fae5; color: #065f46; padding: 1px 4px; border-radius: 2px;">#${idx + 1}</span>` : ''}</span>
                        <span style="font-family: var(--font-mono); font-size: 0.62rem; font-weight: normal; color: #047857;">${repDate}</span>
                      </div>
                      <div style="font-size: 0.80rem; color: #064e3b; line-height: 1.35; word-break: break-word;">
                        ${rep.text}
                      </div>
                    </div>
                  `;
                } else {
                  return `
                    <div style="background: #ffffff; border-left: 3px solid #94a3b8; padding: 6px 9px; border-radius: 0 3px 3px 0; border: 1px solid #e2e8f0; border-left-width: 3px;">
                      <div style="display: flex; justify-content: space-between; font-size: 0.68rem; color: #334155; font-weight: 700; margin-bottom: 2px;">
                        <span>👤 ${rep.author || 'Socio'} (Cliente)</span>
                        <span style="font-family: var(--font-mono); font-size: 0.60rem; color: #94a3b8;">${repDate}</span>
                      </div>
                      <div style="font-size: 0.75rem; color: #1e293b; line-height: 1.25; word-break: break-word;">
                        ${rep.text}
                      </div>
                    </div>
                  `;
                }
              }).join('')}
            </div>
          ` : `
            <div style="background: #fffbeb; border-left: 3px solid #f59e0b; padding: 6px 9px; border-radius: 0 4px 4px 0; margin-bottom: 8px; font-size: 0.70rem; color: #92400e; font-family: var(--font-mono);">
              ⏳ Pendiente de respuesta oficial de tienda
            </div>
          `}

          <!-- Botones de Acción (visibles por defecto cuando ya está respondida) -->
          ${hasOfficialReply ? `
            <div id="admin-reply-actions-${c.id}" style="display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap;">
              <button type="button" class="btn-secondary" onclick="openAdminCommentForm('${c.id}', 'EDIT')" style="flex: 1 1 auto; height: 32px; font-size: 0.72rem; font-weight: 800; display: inline-flex; align-items: center; justify-content: center; gap: 4px;">
                ✏️ Modificar respuesta
              </button>
              <button type="button" class="btn-secondary" onclick="openAdminCommentForm('${c.id}', 'THREAD')" style="flex: 1 1 auto; height: 32px; font-size: 0.72rem; font-weight: 800; display: inline-flex; align-items: center; justify-content: center; gap: 4px; color: #0284c7; border-color: #7dd3fc;">
                💬 Responder como hilo nuevo
              </button>
            </div>
          ` : ''}

          <!-- Formulario Plegable: Oculto por defecto si ya está respondida, visible si está pendiente -->
          <div id="admin-reply-box-${c.id}" style="margin-top: 8px; border-top: 1px dashed #e2e8f0; padding-top: 8px; display: ${hasOfficialReply ? 'none' : 'block'};">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <label id="admin-reply-label-${c.id}" style="font-size: 0.70rem; font-weight: 800; color: #334155; font-family: var(--font-mono); margin: 0;">
                ${hasOfficialReply ? '✏️ MODIFICAR RESPUESTA OFICIAL:' : '💬 PUBLICAR RESPUESTA OFICIAL:'}
              </label>
              ${hasOfficialReply ? `
                <button type="button" class="btn-outline-sm" onclick="closeAdminCommentForm('${c.id}')" style="font-size: 0.65rem; padding: 2px 7px; height: 22px; color: #64748b; font-family: var(--font-mono);" title="Ocultar formulario">
                  ✕ Cancelar
                </button>
              ` : ''}
            </div>
            <div class="admin-reply-actions" style="display: flex; flex-direction: column; gap: 6px; width: 100%;">
              <textarea id="admin-reply-input-${c.id}" class="form-input" style="width: 100%; box-sizing: border-box; min-height: 50px; font-size: 0.80rem; padding: 6px 8px; border-radius: 4px; border: 1.5px solid var(--dark);" placeholder="Escribe la respuesta oficial como MeltyDeays Soporte..." data-last-official="${encodeURIComponent(lastOfficialText)}">${hasOfficialReply ? '' : ''}</textarea>
              <div style="display: flex; gap: 6px; width: 100%;">
                ${hasOfficialReply ? `
                  <button type="button" class="btn-secondary" onclick="closeAdminCommentForm('${c.id}')" style="flex: 1 1 35%; height: 34px; font-size: 0.75rem; font-weight: 800; display: flex; align-items: center; justify-content: center;">
                    Cancelar
                  </button>
                ` : ''}
                <button type="button" class="btn-primary" id="admin-reply-submit-${c.id}" data-mode="EDIT" style="flex: 1 1 ${hasOfficialReply ? '65%' : '100%'}; height: 34px; font-size: 0.75rem; font-weight: 800; display: flex; align-items: center; justify-content: center; gap: 5px;" onclick="submitAdminCommentReply('${c.id}')">
                  <span>✓</span> <span id="admin-reply-btn-text-${c.id}">${hasOfficialReply ? 'ACTUALIZAR RESPUESTA' : 'PUBLICAR RESPUESTA'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      `;
    }).join("");

    filterAdminComments(currentQnaFilter);
  } catch (err) {
    container.innerHTML = `
      <div style="text-align: center; padding: 2rem; color: #ef4444;">
        Error al cargar los comentarios: ${err.message}
      </div>
    `;
  }
}

export function openAdminCommentForm(commentId, mode = 'EDIT') {
  const box = document.getElementById(`admin-reply-box-${commentId}`);
  const actions = document.getElementById(`admin-reply-actions-${commentId}`);
  const label = document.getElementById(`admin-reply-label-${commentId}`);
  const input = document.getElementById(`admin-reply-input-${commentId}`);
  const submitBtn = document.getElementById(`admin-reply-submit-${commentId}`);
  const btnText = document.getElementById(`admin-reply-btn-text-${commentId}`);

  if (!box || !input) return;

  if (actions) actions.style.display = "none";
  box.style.display = "block";

  if (mode === 'THREAD') {
    if (label) label.textContent = "💬 NUEVA RESPUESTA AL HILO (DEJA EL ANTERIOR INTACTO):";
    input.value = "";
    input.placeholder = "Escribe una nueva respuesta de seguimiento como MeltyDeays Soporte...";
    if (submitBtn) submitBtn.setAttribute("data-mode", "THREAD");
    if (btnText) btnText.textContent = "+ PUBLICAR AL HILO";
  } else {
    if (label) label.textContent = "✏️ MODIFICAR RESPUESTA OFICIAL:";
    const lastOfficial = decodeURIComponent(input.getAttribute("data-last-official") || "");
    input.value = lastOfficial;
    input.placeholder = "Modifica la respuesta oficial de la tienda...";
    if (submitBtn) submitBtn.setAttribute("data-mode", "EDIT");
    if (btnText) btnText.textContent = "ACTUALIZAR RESPUESTA";
  }

  input.focus({ preventScroll: true });
}

export function closeAdminCommentForm(commentId) {
  const box = document.getElementById(`admin-reply-box-${commentId}`);
  const actions = document.getElementById(`admin-reply-actions-${commentId}`);
  if (box) box.style.display = "none";
  if (actions) actions.style.display = "flex";
}

export async function submitAdminCommentReply(commentId) {
  const input = document.getElementById(`admin-reply-input-${commentId}`);
  if (!input || !input.value.trim()) {
    showToast("Por favor escribe una respuesta antes de enviar", "error");
    return;
  }
  const replyText = input.value.trim();
  const valResult = validateCommunityText(replyText, "respuesta oficial");
  if (!valResult.valid) {
    showToast(valResult.error, "error");
    input.focus();
    return;
  }
  const submitBtn = document.getElementById(`admin-reply-submit-${commentId}`);
  const mode = submitBtn ? submitBtn.getAttribute("data-mode") : "EDIT";
  const isThread = (mode === "THREAD");

  try {
    await FirestoreService.answerProductComment(commentId, replyText, "MeltyDeays · Soporte Oficial", true, isThread);
    input.value = "";
    showToast(isThread ? "✓ Nueva respuesta agregada al hilo oficial" : "✓ Respuesta oficial actualizada", "success");
    await renderAdminCommentsList();
  } catch (e) {
    showToast("Error al publicar respuesta: " + e.message, "error");
  }
}

export async function deleteAdminComment(commentId) {
  if (!confirm("¿Deseas eliminar esta pregunta permanentemente?")) return;
  try {
    await FirestoreService.deleteProductComment(commentId);
    showToast("✓ Pregunta eliminada", "info");
    await renderAdminCommentsList();
  } catch (e) {
    showToast("Error al eliminar pregunta: " + e.message, "error");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  vm.subscribe(renderAdmin);

  // Navegación y Sesión
  window.switchAdminTab = switchAdminTab;
  window.submitAdminPin = submitAdminPin;
  window.logoutAdmin = logoutAdmin;

  // POS y Terminal 1-Scan
  window.startCameraScanner = startCameraScanner;
  window.stopCameraScanner = stopCameraScanner;
  window.clearPosFeedback = clearPosFeedback;
  window.clearPosScanner = clearPosScanner;
  window.closePosResult = closePosResult;
  window.setPosFeedback = setPosFeedback;
  window.verifyVoucherAdmin = verifyVoucherAdmin;
  window.confirmDeliveryAdmin = confirmDeliveryAdmin;
  window.submitAssignPoints = submitAssignPoints;
  window.setQuickPoints = setQuickPoints;
  window.promptAssignPoints = promptAssignPoints;
  window.posCustomerQuickAdjust = posCustomerQuickAdjust;
  window.posCustomerViewLedger = posCustomerViewLedger;

  // Lotes, Papel e Impresión 4x1
  window.generateBatchAdmin = generateBatchAdmin;
  window.validateLotCountInput = validateLotCountInput;
  window.enforceMultipleOfFour = enforceMultipleOfFour;
  window.openPurgeModal = openPurgeModal;
  window.executePurgeInvoices = executePurgeInvoices;
  window.openPurgeAllDbModal = openPurgeAllDbModal;
  window.executePurgeAllDb = executePurgeAllDb;
  window.toggleCustomPaperInputs = toggleCustomPaperInputs;
  window.openPrintSheetModal = openPrintSheetModal;
  window.updatePreviewSheetDimensions = updatePreviewSheetDimensions;
  window.switchPreviewMode = switchPreviewMode;
  window.downloadPrintSheetHtml = downloadPrintSheetHtml;
  window.triggerNativeSheetPrint = triggerNativeSheetPrint;
  window.printFromModal = printFromModal;

  // Galería de Diseños Coleccionables Lain / Haibane
  window.filterLainSeries = filterLainSeries;
  window.setActiveLainTemplate = setActiveLainTemplate;
  window.cycleLainTemplate = cycleLainTemplate;
  window.randomizeLainTemplate = randomizeLainTemplate;
  window.renderLainTemplateGrid = renderLainTemplateGrid;
  window.openLainPreviewModal = openLainPreviewModal;
  window.previewNextLainTemplate = previewNextLainTemplate;
  window.previewPrevLainTemplate = previewPrevLainTemplate;
  window.confirmLainPreviewSelection = confirmLainPreviewSelection;

  // Tokens y Acciones de Factura
  window.viewSingleTokenQr = viewSingleTokenQr;
  window.copySingleQrUrl = copySingleQrUrl;
  window.testSingleQrUrl = testSingleQrUrl;
  window.openTokenActionsModal = openTokenActionsModal;
  window.executeTokenOptAssign = executeTokenOptAssign;
  window.executeTokenOptClaimCustomer = executeTokenOptClaimCustomer;
  window.openAdminClaimCustomerModal = openAdminClaimCustomerModal;
  window.confirmAdminClaimCustomer = confirmAdminClaimCustomer;
  window.onAdminClaimUserSelectChange = onAdminClaimUserSelectChange;
  window.onAdminClaimUserSearchInput = onAdminClaimUserSearchInput;
  window.onAdminClaimPointsChange = onAdminClaimPointsChange;
  window.selectAdminClaimUser = selectAdminClaimUser;
  window.setAdminClaimPointsPreset = setAdminClaimPointsPreset;
  window.toggleAdminClaimSelectMode = toggleAdminClaimSelectMode;
  window.executeTokenOptQr = executeTokenOptQr;
  window.executeTokenOptLainCard = executeTokenOptLainCard;
  window.executeTokenOptCopyLink = executeTokenOptCopyLink;
  window.executeTokenOptTestUrl = executeTokenOptTestUrl;
  window.executeTokenOptDigitalInvoice = executeTokenOptDigitalInvoice;
  window.executeTokenOptViewInvoice = executeTokenOptViewInvoice;
  window.executeTokenOptEditInvoice = executeTokenOptEditInvoice;
  window.handleInvoiceBtnClick = handleInvoiceBtnClick;
  window.filterTokensAdmin = filterTokensAdmin;
  window.filterTokensByStatus = filterTokensByStatus;
  window.sortTokensAdmin = sortTokensAdmin;

  // Catálogo de Premios y Productos
  window.openNewProductModal = openNewProductModal;
  window.openEditProductModal = openEditProductModal;
  window.applyQuickPasteDraft = applyQuickPasteDraft;
  window.saveProductAdmin = saveProductAdmin;
  window.removeProductAdmin = removeProductAdmin;
  window.handleAdminMarkSold = handleAdminMarkSold;
  window.openMarkProductSoldModal = openMarkProductSoldModal;
  window.executeConfirmMarkSold = executeConfirmMarkSold;
  window.handleAdminDecrementStock = handleAdminDecrementStock;
  window.handleAdminRestock = handleAdminRestock;
  window.handleProductImageFile = handleProductImageFile;
  window.cleanProductImageWithAi = cleanProductImageWithAi;
  window.triggerFacebookCloudSync = triggerFacebookCloudSync;
  window.addProductImageUrl = addProductImageUrl;
  window.removeProductImageAt = removeProductImageAt;
  window.toggleProductImageKeep = toggleProductImageKeep;
  window.removeExcludedProductImages = removeExcludedProductImages;
  window.moveProductImage = moveProductImage;
  window.setProductMainImage = setProductMainImage;
  window.clearProductImageUpload = clearProductImageUpload;
  window.previewProductImageFromUrl = previewProductImageFromUrl;
  window.openImageLightbox = openImageLightbox;
  window.closeImageLightbox = closeImageLightbox;
  window.lightboxNextImage = lightboxNextImage;
  window.lightboxPrevImage = lightboxPrevImage;
  window.setLightboxImageIndex = setLightboxImageIndex;
  window.toggleLightboxZoom = toggleLightboxZoom;
  window.filterCatalogAdmin = filterCatalogAdmin;
  window.filterCatalogByType = filterCatalogByType;
  window.sortCatalogAdmin = sortCatalogAdmin;
  window.getBestProductCover = getBestProductCover;
  window.handleAdminCatalogImgError = handleAdminCatalogImgError;
  window.openProductActionsModal = openProductActionsModal;
  window.closeProductActionsModal = closeProductActionsModal;
  window.openAdminProductLightbox = openAdminProductLightbox;

  // Calculadora de Retorno de Catálogo
  window.recalculateRewardPoints = recalculateRewardPoints;
  window.setFreightPreset = setFreightPreset;
  window.setLoyaltyRatio = setLoyaltyRatio;
  window.setSalesFrequency = setSalesFrequency;
  window.setTicketPreset = setTicketPreset;
  window.applyCalculatedPointsToProduct = applyCalculatedPointsToProduct;
  window.onManualPointsCostChange = onManualPointsCostChange;
  window.onProdCostInput = onProdCostInput;
  const _baseSetProductPublicationMode = setProductPublicationMode;
  window.setProductPublicationMode = function(mode) {
    if (mode === "COMBO") {
      activateComboBuilder();
    } else {
      deactivateComboBuilder();
      _baseSetProductPublicationMode(mode);
    }
  };
  window.setProductDiscountPreset = setProductDiscountPreset;
  window.recalculateProductDiscount = recalculateProductDiscount;
  window.applyCalculatedDiscountToProduct = applyCalculatedDiscountToProduct;
  window.setAdminPriceInputMode = setAdminPriceInputMode;
  window.onAdminPriceUsdInput = onAdminPriceUsdInput;
  window.onAdminPriceNioInput = onAdminPriceNioInput;
  window.onAdminCashNioInput = onAdminCashNioInput;
  window.onAdminCashUsdInput = onAdminCashUsdInput;
  window.onAdminIncomingPriceUsdInput = onAdminIncomingPriceUsdInput;
  window.onAdminIncomingPriceNioInput = onAdminIncomingPriceNioInput;
  window.setIncomingArrivalPreset = setIncomingArrivalPreset;
  window.setIncomingDiscountType = setIncomingDiscountType;
  window.setIncomingDiscountVal = setIncomingDiscountVal;
  window.recalculateIncomingPresale = recalculateIncomingPresale;
  window.applyCalculatedIncomingToProduct = applyCalculatedIncomingToProduct;
  window.toggleProductCalculatorAccordion = toggleProductCalculatorAccordion;
  window.handleAdminReleaseIncoming = handleAdminReleaseIncoming;
  window.openReleaseIncomingModal = openReleaseIncomingModal;
  window.adjustReleaseIncomingStock = adjustReleaseIncomingStock;
  window.updateReleaseIncomingNioHint = updateReleaseIncomingNioHint;
  window.executeConfirmReleaseIncoming = executeConfirmReleaseIncoming;
  window.handlePublishProductToFacebook = handlePublishProductToFacebook;

  // Combo Flexible y Haibane Builder (Hito 2)
  window.addComboItemTab = addComboItemTab;
  window.removeComboItemTab = removeComboItemTab;
  window.selectComboItemTab = selectComboItemTab;
  window.onActiveComboItemChange = onActiveComboItemChange;
  window.updateComboLiveSummary = updateComboLiveSummary;
  window.setProductMainType = setProductMainType;
  window.activateComboBuilder = activateComboBuilder;
  window.deactivateComboBuilder = deactivateComboBuilder;
  window.openComboBuilderFromDrafts = openComboBuilderFromDrafts;
  window.toggleDraftComboSelection = toggleDraftComboSelection;
  window.clearDraftComboSelection = clearDraftComboSelection;
  window.combineSelectedDraftsIntoCombo = combineSelectedDraftsIntoCombo;

  // Calculadora de Puntos por Venta (Factura 4x1)
  window.openSalePointsCalculatorModal = openSalePointsCalculatorModal;
  window.setSaleFreightPreset = setSaleFreightPreset;
  window.setSaleReturnBase = setSaleReturnBase;
  window.setSaleReturnPct = setSaleReturnPct;
  window.recalculateSalePoints = recalculateSalePoints;
  window.applySalePointsToActiveTarget = applySalePointsToActiveTarget;

  // Socios y Puntos
  window.filterUsers = filterUsers;
  window.filterUsersByTier = filterUsersByTier;
  window.sortUsersAdmin = sortUsersAdmin;
  window.refreshAdminUsers = refreshAdminUsers;
  window.openAdjustPointsModal = openAdjustPointsModal;
  window.selectAdjustDirection = selectAdjustDirection;
  window.toggleAdjustType = toggleAdjustType;
  window.setAdjustQuickPoints = setAdjustQuickPoints;
  window.submitAdjustPoints = submitAdjustPoints;
  window.openUserLedgerModal = openUserLedgerModal;
  window.openNewUserModal = openNewUserModal;
  window.saveNewUserAdmin = saveNewUserAdmin;
  window.toggleNewUserPinVisibility = toggleNewUserPinVisibility;
  window.updateNewUserPreview = updateNewUserPreview;
  window.generateNewUserRandomPin = generateNewUserRandomPin;
  window.setNewUserQuickPoints = setNewUserQuickPoints;
  window.openEditPinModal = openEditPinModal;
  window.generateEditPinRandom = generateEditPinRandom;
  window.setEditPinPreset = setEditPinPreset;
  window.submitEditUserPin = submitEditUserPin;
  window.openDeleteUserModal = openDeleteUserModal;
  window.executeDeleteUserAdmin = executeDeleteUserAdmin;
  window.openBanUserModal = openBanUserModal;
  window.executeBanUserAdmin = executeBanUserAdmin;
  window.toggleBanUserAdmin = toggleBanUserAdmin;

  // Historial de Vales y Despacho
  window.filterVouchersTable = filterVouchersTable;
  window.filterVouchersAdmin = filterVouchersAdmin;
  window.sortVouchersAdmin = sortVouchersAdmin;
  window.deliverVoucherFromTable = deliverVoucherFromTable;
  window.markVoucherPaidAdmin = markVoucherPaidAdmin;
  window.openMarkPaidModal = openMarkPaidModal;
  window.executeConfirmPaidModal = executeConfirmPaidModal;
  window.openDeliverVoucherModal = openDeliverVoucherModal;
  window.executeModalDeliver = executeModalDeliver;
  window.playAdminDispatchSound = playAdminDispatchSound;
  window.triggerCyberDispatchGlitch = triggerCyberDispatchGlitch;

  // Factura Digital Individual (1 Página)
  window.openSingleDigitalInvoiceModal = openSingleDigitalInvoiceModal;
  window.refreshSingleInvoiceFolio = refreshSingleInvoiceFolio;
  window.updateSingleInvoiceCurrency = updateSingleInvoiceCurrency;
  window.addSingleInvoiceItemRow = addSingleInvoiceItemRow;
  window.removeSingleInvoiceItemRow = removeSingleInvoiceItemRow;
  window.addCatalogProductToSingleInvoice = addCatalogProductToSingleInvoice;
  window.toggleSingleInvoiceCatalogPicker = toggleSingleInvoiceCatalogPicker;
  window.filterSingleInvoiceCatalogList = filterSingleInvoiceCatalogList;
  window.toggleCatalogProductInSingleInvoice = toggleCatalogProductInSingleInvoice;
  window.clearSingleInvoiceCatalogSelection = clearSingleInvoiceCatalogSelection;
  window.updateSingleInvoiceLainDesignPreview = updateSingleInvoiceLainDesignPreview;
  window.stepSingleInvoiceLainDesign = stepSingleInvoiceLainDesign;
  window.calcSingleInvoiceTotals = calcSingleInvoiceTotals;
  window.toggleSingleInvoicePointsFields = toggleSingleInvoicePointsFields;
  window.autoCalculateSingleInvoicePoints = autoCalculateSingleInvoicePoints;
  window.regenerateSingleInvoicePin = regenerateSingleInvoicePin;
  window.submitSingleDigitalInvoice = submitSingleDigitalInvoice;

  // Consola Sandbox DB & Borrado Selectivo
  window.executeTokenOptDelete = executeTokenOptDelete;
  window.openReleaseInvoiceModal = openReleaseInvoiceModal;
  window.executeConfirmReleaseInvoice = executeConfirmReleaseInvoice;
  window.renderSandboxDbView = renderSandboxDbView;
  window.setSandboxDraftTab = setSandboxDraftTab;
  window.filterSandboxDrafts = filterSandboxDrafts;
  window.setSandboxDraftStatus = setSandboxDraftStatus;
  window.setSandboxDraftSort = setSandboxDraftSort;
  window.deleteSingleToken = deleteSingleToken;
  window.deleteSingleUser = deleteSingleUser;
  window.deleteSingleVoucher = deleteSingleVoucher;
  window.deleteSingleReward = deleteSingleReward;
  window.executePurgeUsers = executePurgeUsers;
  window.executePurgeCirculatingPoints = executePurgeCirculatingPoints;
  window.executePurgeVouchers = executePurgeVouchers;
  window.executePurgeRewards = executePurgeRewards;
  window.executePurgeInvoicesFromSandbox = executePurgeInvoicesFromSandbox;
  window.executeSeedDevData = executeSeedDevData;

  // Gestión de Preguntas de la Comunidad (Q&A)
  window.renderAdminCommentsList = renderAdminCommentsList;
  window.filterAdminComments = filterAdminComments;
  window.openAdminCommentForm = openAdminCommentForm;
  window.closeAdminCommentForm = closeAdminCommentForm;
  window.submitAdminCommentReply = submitAdminCommentReply;
  window.deleteAdminComment = deleteAdminComment;
  window.updateAdminPendingCommentsBadge = updateAdminPendingCommentsBadge;

  // Utilidades y Servicios Globales
  window.closeModal = closeModal;
  window.clearDraftUrlParam = clearDraftUrlParam;
  window.syncModalScrollLock = syncModalScrollLock;
  window.InvoiceTemplateService = InvoiceTemplateService;
  window.FirestoreService = FirestoreService;

  // Sincronización entre pestañas del navegador en tiempo real
  window.addEventListener("storage", (e) => {
    if (e.key === getStorageKey("wired_club_mvvm_db_v2") && vm && vm.isAuthenticated) {
      vm.refreshData({ force: true });
    }
  });

  vm.init();
  renderLainTemplateGrid();

  const tabBtnSandbox = document.getElementById("tab-btn-sandbox_db");
  if (tabBtnSandbox) {
    tabBtnSandbox.innerHTML = isProduction() ? "🗄️ Base de Datos" : "🧪 BD Sandbox";
  }

  // Inicializar máscara telefónica en campos de entrada (+505 automático)
  attachPhoneMask(document.getElementById("new-user-phone"));
  attachPhoneMask(document.getElementById("s-inv-client-phone"));

  // Observador universal para bloqueo hermético de scroll en modales (Cero fuga de scroll de fondo)
  // y limpieza garantizada de ?draft= si el modal de borrador pasa de visible a oculto por cualquier vía
  if (typeof MutationObserver !== "undefined") {
    const isOverlayVisible = (el) => Boolean(el && el.style && el.style.display && el.style.display !== "none");
    const draftModalWasOpen = new Map();
    const modalScrollObserver = new MutationObserver(() => {
      syncModalScrollLock();
      DRAFT_MODAL_IDS.forEach((draftModalId) => {
        const el = document.getElementById(draftModalId);
        if (!el) return;
        const isVisible = isOverlayVisible(el);
        const wasVisible = Boolean(draftModalWasOpen.get(draftModalId));
        draftModalWasOpen.set(draftModalId, isVisible);
        if (wasVisible && !isVisible) {
          clearDraftUrlParam();
        }
      });
    });
    document.querySelectorAll(".modal-overlay").forEach(overlay => {
      if (overlay && DRAFT_MODAL_IDS.has(overlay.id)) {
        draftModalWasOpen.set(overlay.id, isOverlayVisible(overlay));
      }
      modalScrollObserver.observe(overlay, { attributes: true, attributeFilter: ["style", "class"] });
    });
  }
  syncModalScrollLock();

  // Detección automática si el admin escanea un QR físico o abre con ?scan= o ?claim=
  const params = new URLSearchParams(window.location.search);
  const autoScan = params.get("scan") || params.get("claim");
  if (autoScan) {
    setTimeout(() => {
      switchAdminTab("pos");
      const scanInput = document.getElementById("input-scan-voucher");
      if (scanInput) {
        scanInput.value = autoScan.trim();
        verifyVoucherAdmin();
      }
    }, 350);
  }

  // Badge visual en entorno de pruebas (SANDBOX)
  injectEnvironmentBadge();

  // Soporte universal para cerrar modales con tecla Escape
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const activeModals = document.querySelectorAll(".modal-overlay");
      activeModals.forEach(m => {
        if (m.style.display !== "none" && m.style.display !== "") {
          if (m.id) closeModal(m.id);
          else m.style.display = "none";
        }
      });
      syncModalScrollLock();
    }
  });

  // Prevenir zoom accidental de página con gestos multitáctiles (pellizco con dos dedos)
  document.addEventListener("gesturestart", (e) => e.preventDefault(), { passive: false });
  document.addEventListener("gesturechange", (e) => e.preventDefault(), { passive: false });
  document.addEventListener("gestureend", (e) => e.preventDefault(), { passive: false });
  document.addEventListener("touchmove", (e) => {
    if (e.touches && e.touches.length > 1) {
      const target = e.target;
      if (target && target.closest("#lightbox-viewport")) return;
      e.preventDefault();
    }
  }, { passive: false });

  // Bloqueo hermético de fuga de scroll por rueda de mouse cuando hay un modal abierto
  if (typeof document !== "undefined") {
    document.addEventListener("wheel", (e) => {
      if (!document.body || !document.body.classList.contains("modal-open")) return;
      const target = e.target;
      const overlay = target && target.closest ? target.closest(".modal-overlay") : null;
      if (!overlay) {
        e.preventDefault();
        return;
      }
      const scrollableChild = target && target.closest ? target.closest("textarea, select, .table-responsive, pre") : null;
      if (scrollableChild) {
        return;
      }
      const isScrollable = overlay.scrollHeight > (overlay.clientHeight + 4);
      if (isScrollable) {
        const atTop = overlay.scrollTop <= 0 && e.deltaY < 0;
        const atBottom = (overlay.scrollTop + overlay.clientHeight >= overlay.scrollHeight - 2) && e.deltaY > 0;
        if (atTop || atBottom) {
          e.preventDefault();
        }
      }
    }, { passive: false });
  }
});
