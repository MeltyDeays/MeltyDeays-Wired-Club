/**
 * Vista / Subcontrolador: Lotes de Facturación 4x1, Impresión de Pliegos, Opciones de Token y Catálogo (The Wired Club)
 */
import { InvoiceTemplateService } from "../services/InvoiceTemplateService.js";
import { FirestoreService } from "../services/FirestoreService.js";
import { setProductPublicationMode, recalculateProductDiscount, setProductDiscountPreset, applyCalculatedDiscountToProduct, updateProdCostFieldUI } from "./AdminCatalogCalculatorView.js";
import { parseQuickDraftPaste, roundToCleanNio } from "../utils/PriceNormalizer.js";
import {
  setIncomingDiscountType,
  recalculateIncomingPresale,
  applyCalculatedIncomingToProduct
} from "./AdminCatalogCalculatorView.js";
import { RewardModel } from "../models/RewardModel.js";
import { isProduction, getEnvironmentInfo, getCollectionName } from "../config/env.js";
import { processImageWithAiWhiteBg, composeSquareWhiteFromSource, preloadBgWorker } from "../utils/ImageProcessor.js";
import { cleanCatalogDescription, cleanCatalogDescriptionWithMeta, generateComboCombinedDescription } from "../services/GroqAiService.js";
import {
  FB_IMG_JET_FAN,
  FB_IMG_JET_FAN_BODY,
  FB_IMG_GAMESIR_X5,
  FB_IMG_ANKER_POWERBANK,
  FB_IMG_TPLINK_RE315,
  FB_IMG_WINDCHASER_MANDO,
  FB_IMG_WINDCHASER_BODY,
  FB_IMG_ACER_PREDATOR
} from "../data/FbRealImages.js";
import { searchProductImagesFromWeb, fetchImageAsDataUrl } from "../services/WebImageSearchService.js?v=2.9.17";
import {
  initAdminPrintSheetView,
  toggleCustomPaperInputs,
  getSelectedPaperDimensions,
  switchPreviewMode,
  updatePreviewSheetDimensions,
  downloadPrintSheetHtml,
  openPrintSheetModal,
  triggerNativeSheetPrint,
  viewSingleTokenQr,
  copySingleQrUrl,
  testSingleQrUrl
} from "./AdminPrintSheetView.js";

export {
  toggleCustomPaperInputs,
  getSelectedPaperDimensions,
  switchPreviewMode,
  updatePreviewSheetDimensions,
  downloadPrintSheetHtml,
  openPrintSheetModal,
  triggerNativeSheetPrint,
  viewSingleTokenQr,
  copySingleQrUrl,
  testSingleQrUrl
};

let vm = null;
let showToast = () => {};
let closeModal = () => {};
let switchAdminTab = () => {};
let promptAssignPoints = () => {};
let openSingleDigitalInvoiceModal = () => {};
let renderTokensTable = () => {};
let renderAdmin = (m) => { if (vm && typeof vm.notify === "function") vm.notify(); };

const NON_NEGATIVE_NUMERIC_INPUT_IDS = [
  "prod-cost", "prod-stock", "prod-purchase-price-usd",
  "calc-prod-price-usd", "calc-prod-weight-lbs", "calc-freight-rate", "calc-ticket-avg-usd",
  "calc-sale-prod-price-usd", "calc-sale-prod-price-nio", "calc-sale-prod-discount-pct",
  "calc-sale-prod-cash-nio", "calc-sale-prod-cash-usd",
  "calc-incoming-price-usd", "calc-incoming-price-nio", "calc-incoming-discount-val",
  "combo-item-price", "combo-item-residual-price", "combo-item-residual-discount-pct",
  "combo-promo-price-usd", "combo-max-discount-pct",
  "approval-purchase-price-usd", "approval-price-usd", "approval-price-nio",
  "approval-stock", "approval-discount-pct", "approval-incoming-presale-usd",
  "approval-points-cost", "approval-incoming-points-cost",
  "release-incoming-stock-input", "release-incoming-price-input"
];

export function attachNonNegativeInputGuard(el) {
  if (!el || el._nonNegGuardBound) return;
  el._nonNegGuardBound = true;
  if (typeof el.getAttribute === "function" && typeof el.setAttribute === "function" && !el.getAttribute("min")) {
    el.setAttribute("min", "0");
  }
  if (typeof el.addEventListener === "function") {
    el.addEventListener("keydown", (e) => {
      if (e && (e.key === "-" || e.key === "Subtract" || e.key === "e" || e.key === "E")) {
        if (typeof e.preventDefault === "function") e.preventDefault();
      }
    });
    const sanitize = () => {
      const raw = String(el.value ?? "").trim();
      if (!raw) return;
      const num = Number(raw);
      if (raw.startsWith("-") || (Number.isFinite(num) && num < 0)) {
        el.value = "";
        showToast("⚠️ No se permiten números negativos en este campo.", "error");
      }
    };
    el.addEventListener("input", sanitize);
    el.addEventListener("change", sanitize);
  }
}

export function bindNonNegativeNumericGuards() {
  if (typeof document === "undefined") return;
  for (const id of NON_NEGATIVE_NUMERIC_INPUT_IDS) {
    attachNonNegativeInputGuard(document.getElementById(id));
  }
}

function validateNonNegativeField(el, label, { allowEmpty = true, mustBePositive = false } = {}) {
  if (!el) return { ok: true, value: null, empty: true };
  const raw = String(el.value ?? "").trim();
  if (raw === "") {
    if (allowEmpty) return { ok: true, value: null, empty: true };
    return { ok: false, error: `⚠️ ${label} es obligatorio y debe ser un número válido.` };
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return { ok: false, error: `⚠️ ${label} debe ser un número válido.` };
  }
  if (num < 0) {
    return { ok: false, error: `⚠️ ${label} no puede ser negativo.` };
  }
  if (mustBePositive && num <= 0) {
    return { ok: false, error: `⚠️ ${label} debe ser mayor a 0.` };
  }
  return { ok: true, value: num, empty: false };
}

export function initAdminInvoiceBatchView(deps) {
  if (deps) {
    if (deps.vm) vm = deps.vm;
    if (deps.showToast) showToast = deps.showToast;
    if (deps.closeModal) closeModal = deps.closeModal;
    if (deps.switchAdminTab) switchAdminTab = deps.switchAdminTab;
    if (deps.promptAssignPoints) promptAssignPoints = deps.promptAssignPoints;
    if (deps.openSingleDigitalInvoiceModal) openSingleDigitalInvoiceModal = deps.openSingleDigitalInvoiceModal;
    if (deps.renderTokensTable) renderTokensTable = deps.renderTokensTable;
    if (deps.renderAdmin) renderAdmin = deps.renderAdmin;
  }
  bindNonNegativeNumericGuards();
  bindAdminInvoiceBatchWindowHandlers();
}

let currentSheetTokens = [];

initAdminPrintSheetView({
  getVm: () => vm,
  getSheetTokens: () => currentSheetTokens,
  setSheetTokens: (tokens) => { currentSheetTokens = tokens; },
  showToast: (...args) => showToast(...args),
  onGenerateBatch: () => generateBatchAdmin()
});


export async function generateBatchAdmin() {
  const folioEl = document.getElementById("lot-start-folio");
  const countEl = document.getElementById("lot-count");
  const folio = folioEl?.value || 1;
  let count = parseInt(countEl?.value, 10) || 4;

  if (count < 4) count = 4;
  if (count % 4 !== 0) count = Math.ceil(count / 4) * 4;
  if (countEl) countEl.value = count;

  showToast(`Generando y guardando lote de ${count} facturas con QR únicos...`, "info");

  try {
    const res = await vm.generateLot(folio, count, 0);
    currentSheetTokens = res.tokens;
    showToast(`¡Lote guardado! ${res.tokens.length} facturas registradas en estado 'En espera de valor'.`, "success");
    triggerNativeSheetPrint(res.tokens);
  } catch (err) {
    showToast("❌ " + err.message, "error");
  }
}

export async function printFromModal() {
  closeModal("modal-print-sheet");
  await generateBatchAdmin();
}

// [MODULARIZADO]: Lógica de calculadora de catálogo migrada a js/views/AdminCatalogCalculatorView.js


// -----------------------------------------------------------------------------
// CALCULADORA DE PUNTOS POR VENTA (FACTURA 4X1 // REGULADOR DE RETORNO)
// -----------------------------------------------------------------------------
// [MODULARIZADO]: Lógica de calculadora de retorno WP migrada a js/views/AdminSalePointsCalculatorView.js


// =============================================================================
// GESTIÓN DE SELECCIÓN DE BORRADORES PARA COMBO (DEPURACIÓN REACTIVA)
// =============================================================================

const selectedDraftIdsForCombo = new Set();

export function isCatalogItemPendingDraft(item) {
  if (!item || typeof item !== "object") return false;
  const status = String(item.status || "").toUpperCase();
  return Boolean(item.isDraft || status === "PENDING_APPROVAL" || status === "PENDING_IMAGE");
}

export function getSelectedDraftIdsForCombo() {
  return selectedDraftIdsForCombo;
}

export function pruneDraftComboSelection(catalogItems = [], selectedSet = selectedDraftIdsForCombo) {
  if (!selectedSet || typeof selectedSet.delete !== "function") return [];
  const validPendingIds = new Set();
  for (const item of Array.isArray(catalogItems) ? catalogItems : []) {
    if (!isCatalogItemPendingDraft(item)) continue;
    const id = item.id || item.reward_id;
    if (id) validPendingIds.add(String(id));
  }
  const removed = [];
  for (const id of Array.from(selectedSet)) {
    if (!validPendingIds.has(String(id))) {
      selectedSet.delete(id);
      removed.push(id);
    }
  }
  return removed;
}

export function updateDraftComboSelectionBar(selectedSet = selectedDraftIdsForCombo) {
  if (typeof document === "undefined") return;
  const count = selectedSet && typeof selectedSet.size === "number" ? selectedSet.size : 0;
  const bar = document.getElementById("catalog-combo-selection-bar");
  const countEl = document.getElementById("catalog-combo-selection-count");
  const btn = document.getElementById("btn-combine-selected-drafts");
  if (bar && bar.style) bar.style.display = count > 0 ? "flex" : "none";
  if (countEl) countEl.textContent = String(count);
  if (btn) {
    btn.disabled = count < 2;
    btn.textContent = `🎁 Combinar en COMBO (${count})`;
  }
  if (typeof document.querySelectorAll === "function") {
    document.querySelectorAll(".draft-combo-checkbox").forEach((cb) => {
      if (!cb) return;
      const draftId = cb.getAttribute?.("data-draft-id") || cb.dataset?.draftId || "";
      if (draftId && selectedSet && typeof selectedSet.has === "function") {
        cb.checked = selectedSet.has(String(draftId));
      } else if (count === 0) {
        cb.checked = false;
      }
    });
  }
}

export function syncDraftComboSelectionWithCatalog(catalogItems = [], selectedSet = selectedDraftIdsForCombo) {
  const removed = pruneDraftComboSelection(catalogItems, selectedSet);
  updateDraftComboSelectionBar(selectedSet);
  return removed;
}

export function toggleDraftComboSelection(productId, checked) {
  if (!productId) return;
  const id = String(productId);
  if (checked) selectedDraftIdsForCombo.add(id);
  else selectedDraftIdsForCombo.delete(id);
  updateDraftComboSelectionBar(selectedDraftIdsForCombo);
}

export function clearDraftComboSelection() {
  selectedDraftIdsForCombo.clear();
  if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
    document.querySelectorAll(".draft-combo-checkbox").forEach((cb) => {
      if (cb) cb.checked = false;
    });
  }
  updateDraftComboSelectionBar(selectedDraftIdsForCombo);
}

// =============================================================================
// GESTIÓN DE COMBOS FLEXIBLES (DYNAMIC PRODUCT TABS & STICKY SUMMARY)
// =============================================================================

let currentComboItems = [
  { id: "item-1", title: "Ítem 1", priceUsd: 25.00, residualPriceUsd: 28.00, residualDiscountPct: 0, imageUrl: "", description: "" },
  { id: "item-2", title: "Ítem 2", priceUsd: 25.00, residualPriceUsd: 28.00, residualDiscountPct: 0, imageUrl: "", description: "" }
];
let activeComboItemIndex = 0;

export function getComboItemsState() {
  return currentComboItems;
}

export function getActiveComboItemIndex() {
  return activeComboItemIndex;
}

export function activateComboBuilder(existingProduct = null) {
  const secCombo = document.getElementById("sec-product-combo-builder");
  const secFree = document.getElementById("sec-product-free-calc");
  const secDisc = document.getElementById("sec-product-discount-calc");
  const secIncoming = document.getElementById("sec-product-incoming-calc");
  const accBody = document.getElementById("prod-calc-accordion-body");
  const accBtn = document.getElementById("btn-toggle-prod-calc");
  const badge = document.getElementById("prod-mode-badge");
  const typeInput = document.getElementById("prod-reward-type");
  const isIncInput = document.getElementById("prod-is-incoming");
  const accWrapper = document.querySelector(".prod-calc-collapsible-wrapper");
  const modeSelectorWrap = document.querySelector(".prod-mode-selector-wrap");
  const summaryPill = document.getElementById("prod-commercial-summary-pill");

  if (typeInput) typeInput.value = "COMBO";
  if (isIncInput) isIncInput.value = "false";
  if (summaryPill) summaryPill.style.display = "none";
  if (secCombo) secCombo.style.display = "block";
  if (secFree) secFree.style.display = "none";
  if (secDisc) secDisc.style.display = "none";
  if (secIncoming) secIncoming.style.display = "none";
  if (accBody) accBody.style.display = "none";
  if (accBtn) accBtn.style.display = "none";
  if (accWrapper) accWrapper.style.display = "none";
  if (modeSelectorWrap) modeSelectorWrap.style.display = "none";

  // En modo combo, la descripción inferior es la combinada (se muestra con botón IA)
  const wrapProdDesc = document.getElementById("wrap-prod-desc-bottom");
  const aiBtn = document.getElementById("btn-ai-combo-desc");
  if (wrapProdDesc) {
    wrapProdDesc.style.display = "";
    if (aiBtn) aiBtn.style.display = "block";
  }

  const wrapTitle = document.getElementById("wrap-prod-title");
  if (wrapTitle) wrapTitle.style.display = "none";
  const lblStock = document.getElementById("lbl-prod-stock");
  if (lblStock) lblStock.textContent = "📦 STOCK DEL COMBO";
  updateProdCostFieldUI("COMBO");

  if (badge) {
    badge.textContent = "MODO: ✨ COMBO FLEXIBLE (N EN 1)";
    badge.style.background = "#fffbeb";
    badge.style.color = "#b45309";
    badge.style.borderColor = "#fde68a";
  }

  const btnCombo = document.getElementById("btn-prod-mode-combo");
  const btnFree = document.getElementById("btn-prod-mode-free");
  const btnDisc = document.getElementById("btn-prod-mode-discount");
  const btnIncoming = document.getElementById("btn-prod-mode-incoming");
  const btnTypeStandard = document.getElementById("btn-prod-type-standard");
  const btnTypeCombo = document.getElementById("btn-prod-type-combo");

  if (btnCombo) {
    btnCombo.style.border = "2px solid #d97706";
    btnCombo.style.background = "#fffbeb";
    btnCombo.style.color = "#b45309";
    btnCombo.classList.add("active");
  }
  if (btnFree) {
    btnFree.style.border = "1.5px solid #cbd5e1";
    btnFree.style.background = "#f8fafc";
    btnFree.style.color = "#475569";
    btnFree.classList.remove("active");
  }
  if (btnDisc) {
    btnDisc.style.border = "1.5px solid #cbd5e1";
    btnDisc.style.background = "#f8fafc";
    btnDisc.style.color = "#475569";
    btnDisc.classList.remove("active");
  }
  if (btnIncoming) {
    btnIncoming.style.border = "1.5px solid #cbd5e1";
    btnIncoming.style.background = "#f8fafc";
    btnIncoming.style.color = "#475569";
    btnIncoming.classList.remove("active");
  }

  if (btnTypeCombo) {
    btnTypeCombo.style.border = "2px solid #d97706";
    btnTypeCombo.style.background = "#fffbeb";
    btnTypeCombo.style.color = "#b45309";
    btnTypeCombo.classList.add("active");
  }
  if (btnTypeStandard) {
    btnTypeStandard.style.border = "1.5px solid #cbd5e1";
    btnTypeStandard.style.background = "#f8fafc";
    btnTypeStandard.style.color = "#475569";
    btnTypeStandard.classList.remove("active");
  }

  if (existingProduct) {
    const rawItems = (typeof existingProduct.getComboItems === "function" ? existingProduct.getComboItems() : existingProduct.comboData?.items) || [];
    if (Array.isArray(rawItems) && rawItems.length >= 2) {
      currentComboItems = rawItems.map((it, idx) => ({
        id: it.id || `item-${idx + 1}`,
        title: it.title || `Ítem ${idx + 1}`,
        priceUsd: Number(it.priceUsd) || 0,
        residualPriceUsd: it.residualPriceUsd != null ? Number(it.residualPriceUsd) : (Number(it.priceUsd) || 0),
        residualDiscountPct: it.residualDiscountPct != null ? Number(it.residualDiscountPct) : (it.residualMaxDiscountPct != null ? Number(it.residualMaxDiscountPct) : 0),
        imageUrl: it.imageUrl || "",
        description: it.description || ""
      }));
    }
    const promoInput = document.getElementById("combo-promo-price-usd");
    if (promoInput && existingProduct.priceUsd != null) {
      promoInput.value = existingProduct.priceUsd;
    }
    const maxDiscInput = document.getElementById("combo-max-discount-pct");
    if (maxDiscInput && existingProduct.maxDiscountPct != null) {
      maxDiscInput.value = existingProduct.maxDiscountPct;
    }
    const pkgTitleInput = document.getElementById("combo-package-title");
    if (pkgTitleInput) {
      pkgTitleInput.value = existingProduct.title || "";
    }
    const prodTitleInput = document.getElementById("prod-title");
    if (prodTitleInput && existingProduct.title) {
      prodTitleInput.value = existingProduct.title;
    }
  } else if (
    currentComboItems[0] &&
    currentComboItems[0].title === "Ítem 1" &&
    !currentComboItems[0].imageUrl
  ) {
    const prodTitle = (document.getElementById("prod-title")?.value || "").trim();
    if (prodTitle) {
      const saleUsd = parseFloat(document.getElementById("calc-sale-prod-price-usd")?.value || "0");
      const priceUsd = Number.isFinite(saleUsd) && saleUsd > 0 ? Number(saleUsd.toFixed(2)) : 0;
      const firstImg = Array.isArray(currentProductImages) ? (currentProductImages[0] || "") : "";
      const prodDesc = (document.getElementById("prod-desc")?.value || "").trim();
      currentComboItems[0] = {
        ...currentComboItems[0],
        title: prodTitle,
        priceUsd,
        residualPriceUsd: priceUsd,
        imageUrl: firstImg,
        description: prodDesc
      };
      const pkgTitleInput = document.getElementById("combo-package-title");
      if (pkgTitleInput && !pkgTitleInput.value.trim()) {
        pkgTitleInput.value = `Combo ${prodTitle}`;
      }
    }
  }

  activeComboItemIndex = 0;
  renderComboItemTabs();
  if (currentComboItems[0]) {
    populateComboItemForm(currentComboItems[0]);
  }
  updateComboLiveSummary();
}

export function deactivateComboBuilder() {
  const secCombo = document.getElementById("sec-product-combo-builder");
  const accBtn = document.getElementById("btn-toggle-prod-calc");
  const accWrapper = document.querySelector(".prod-calc-collapsible-wrapper");
  const modeSelectorWrap = document.querySelector(".prod-mode-selector-wrap");

  if (secCombo) secCombo.style.display = "none";
  if (accBtn) accBtn.style.display = "";
  if (accWrapper) accWrapper.style.display = "";
  if (modeSelectorWrap) modeSelectorWrap.style.display = "";

  // Restaurar visibilidad de campos ocultos por modo combo
  const wrapProdCost = document.getElementById("wrap-prod-cost");
  if (wrapProdCost) wrapProdCost.style.display = "";
  const wrapProdDesc = document.getElementById("wrap-prod-desc-bottom");
  const aiBtn = document.getElementById("btn-ai-combo-desc");
  if (wrapProdDesc) wrapProdDesc.style.display = "";
  if (aiBtn) aiBtn.style.display = "none";

  const wrapTitle = document.getElementById("wrap-prod-title");
  if (wrapTitle) wrapTitle.style.display = "";
  const lblStock = document.getElementById("lbl-prod-stock");
  if (lblStock) lblStock.textContent = "📦 STOCK FÍSICO";
  updateProdCostFieldUI("FREE_REWARD");

  const btnCombo = document.getElementById("btn-prod-mode-combo");
  const btnTypeStandard = document.getElementById("btn-prod-type-standard");
  const btnTypeCombo = document.getElementById("btn-prod-type-combo");

  if (btnCombo) {
    btnCombo.style.border = "1.5px solid #cbd5e1";
    btnCombo.style.background = "#f8fafc";
    btnCombo.style.color = "#475569";
    btnCombo.classList.remove("active");
  }
  if (btnTypeCombo) {
    btnTypeCombo.style.border = "1.5px solid #cbd5e1";
    btnTypeCombo.style.background = "#f8fafc";
    btnTypeCombo.style.color = "#475569";
    btnTypeCombo.classList.remove("active");
  }
  if (btnTypeStandard) {
    btnTypeStandard.style.border = "2px solid #059669";
    btnTypeStandard.style.background = "#ecfdf5";
    btnTypeStandard.style.color = "#065f46";
    btnTypeStandard.classList.add("active");
  }
}

export function setProductMainType(type) {
  if (type === "COMBO") {
    activateComboBuilder();
  } else {
    deactivateComboBuilder();
    setProductPublicationMode("FREE_REWARD");
  }
}

export function addComboItemTab() {
  syncActiveComboItemFromInputs();
  const nextNum = currentComboItems.length + 1;
  const newItem = {
    id: `item-${nextNum}`,
    title: `Ítem ${nextNum}`,
    priceUsd: 0,
    residualPriceUsd: 0,
    residualDiscountPct: 0,
    imageUrl: "",
    description: ""
  };
  currentComboItems.push(newItem);
  activeComboItemIndex = currentComboItems.length - 1;
  renderComboItemTabs();
  populateComboItemForm(newItem);
  updateComboLiveSummary();

  const titleInput = document.getElementById("combo-item-title");
  if (titleInput) {
    titleInput.focus({ preventScroll: true });
    if (typeof titleInput.select === "function") titleInput.select();
  }

  const tabBar = document.getElementById("combo-items-tabs-bar") || document.getElementById("combo-items-tab-bar");
  if (tabBar && typeof tabBar.scrollTo === "function") {
    tabBar.scrollTo({ left: tabBar.scrollWidth, behavior: "smooth" });
  }
}

export function removeComboItemTab(index) {
  if (currentComboItems.length <= 2) {
    showToast("⚠️ Un combo flexible requiere un mínimo de 2 artículos.", "info");
    return;
  }
  const idx = Number(index);
  if (idx < 0 || idx >= currentComboItems.length) return;

  currentComboItems.splice(idx, 1);
  if (activeComboItemIndex >= currentComboItems.length) {
    activeComboItemIndex = currentComboItems.length - 1;
  }
  if (activeComboItemIndex < 0) activeComboItemIndex = 0;

  renderComboItemTabs();
  if (currentComboItems[activeComboItemIndex]) {
    populateComboItemForm(currentComboItems[activeComboItemIndex]);
  }
  updateComboLiveSummary();
}

export function selectComboItemTab(index) {
  const idx = Number(index);
  if (idx < 0 || idx >= currentComboItems.length) return;
  syncActiveComboItemFromInputs();
  activeComboItemIndex = idx;
  renderComboItemTabs();
  if (currentComboItems[activeComboItemIndex]) {
    populateComboItemForm(currentComboItems[activeComboItemIndex]);
  }
  updateComboLiveSummary();
}

/**
 * Genera la descripción combinada del combo usando IA basada en los ítems actuales.
 */

export function autoExpandAdminTextarea(el) {
  if (!el) return;
  el.style.height = 'auto';
  const minH = 110;
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 640;
  const maxH = isMobile ? 190 : 220;
  const contentH = el.scrollHeight;
  if (contentH > 0) {
    el.style.height = `${Math.min(Math.max(contentH, minH), maxH)}px`;
  } else {
    el.style.height = '150px';
  }
  el.style.overflowY = 'auto';
  el.style.overscrollBehavior = 'contain';
}

export function handleDescKeydown(e, el) {
  if (!el || e.key !== "Enter" || e.shiftKey) return;
  const val = el.value;
  const pos = el.selectionStart;
  const lastLineStart = val.lastIndexOf("\n", pos - 1) + 1;
  const currentLine = val.substring(lastLineStart, pos);
  const bulletMatch = currentLine.match(/^(\s*)([•\-\*])\s*/);
  if (bulletMatch) {
    e.preventDefault();
    const indent = bulletMatch[1];
    const bullet = bulletMatch[2];
    const bulletPrefix = `${indent}${bullet} `;

    if (currentLine.trim() === bullet) {
      const newVal = val.substring(0, lastLineStart) + val.substring(pos);
      el.value = newVal;
      el.selectionStart = el.selectionEnd = lastLineStart;
    } else {
      const insertText = `\n${bulletPrefix}`;
      const newVal = val.substring(0, pos) + insertText + val.substring(el.selectionEnd);
      el.value = newVal;
      el.selectionStart = el.selectionEnd = pos + insertText.length;
    }
    autoExpandAdminTextarea(el);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

export async function generateComboDescriptionWithAI() {
  const comboTitle = document.getElementById("prod-title")?.value;
  if (!comboTitle || currentComboItems.length === 0) {
    showToast("⚠️ Añade un título y al menos un producto al combo primero.", "warning");
    return;
  }

  const btn = document.getElementById("btn-ai-combo-desc");
  const descTextarea = document.getElementById("prod-desc");
  
  if (btn) {
    btn.disabled = true;
    btn.textContent = "✨ GENERANDO...";
  }

  try {
    const combined = await generateComboCombinedDescription(comboTitle, currentComboItems);
    if (combined && descTextarea) {
      descTextarea.value = combined;
      autoExpandAdminTextarea(descTextarea);
      showToast("✨ Descripción del combo generada con éxito.", "success");
    }
  } catch (err) {
    console.error("Error al generar descripción combo:", err);
    showToast("❌ No se pudo generar la descripción con IA.", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "✨ GENERAR CON IA";
    }
  }
}

export function onActiveComboItemChange(field, val) {
  if (!currentComboItems[activeComboItemIndex]) return;
  const item = currentComboItems[activeComboItemIndex];

  if (field === "priceUsd" || field === "residualPriceUsd" || field === "residualDiscountPct") {
    const num = parseFloat(val);
    if (String(val ?? "").trim().startsWith("-") || (Number.isFinite(num) && num < 0)) {
      showToast("⚠️ No se permiten valores negativos en los artículos del combo.", "error");
    }
    item[field] = isNaN(num) ? 0 : num;
    if (field === "residualDiscountPct") {
      item.residualMaxDiscountPct = item[field];
    }
  } else {
    item[field] = val || "";
  }

  if (field === "title") {
    const activeTabLabel = document.querySelector(`.combo-tab-item[data-tab-idx="${activeComboItemIndex}"] .combo-tab-title-text`);
    if (activeTabLabel) {
      const displayTitle = item.title && item.title.trim() ? item.title.trim() : `Ítem ${activeComboItemIndex + 1}`;
      activeTabLabel.textContent = displayTitle.length > 14 ? displayTitle.substring(0, 12) + "..." : displayTitle;
    }
  }

  updateComboLiveSummary();
}

export function syncActiveComboItemFromInputs() {
  if (!currentComboItems[activeComboItemIndex]) return;
  const item = currentComboItems[activeComboItemIndex];
  const titleEl = document.getElementById("combo-item-title");
  const priceEl = document.getElementById("combo-item-price");
  const resPriceEl = document.getElementById("combo-item-residual-price");
  const resDiscEl = document.getElementById("combo-item-residual-discount-pct");
  const imgEl = document.getElementById("combo-item-image");
  const descEl = document.getElementById("combo-item-desc");

  if (titleEl) item.title = (titleEl.value || "").trim();
  if (priceEl) {
    const p = parseFloat(priceEl.value);
    item.priceUsd = Number.isFinite(p) ? p : 0;
  }
  if (resPriceEl) {
    const rp = parseFloat(resPriceEl.value);
    item.residualPriceUsd = Number.isFinite(rp) ? rp : (item.priceUsd || 0);
  }
  if (resDiscEl) {
    const rawDisc = parseFloat(resDiscEl.value);
    const p = Number.isNaN(rawDisc) ? 0 : Math.min(100, rawDisc);
    item.residualDiscountPct = p;
    item.residualMaxDiscountPct = p;
  }
  if (imgEl) item.imageUrl = (imgEl.value || "").trim();
  if (descEl) item.description = (descEl.value || "").trim();
}

export function populateComboItemForm(item) {
  if (!item) return;
  const titleEl = document.getElementById("combo-item-title");
  const priceEl = document.getElementById("combo-item-price");
  const resPriceEl = document.getElementById("combo-item-residual-price");
  const resDiscEl = document.getElementById("combo-item-residual-discount-pct");
  const imgEl = document.getElementById("combo-item-image");
  const descEl = document.getElementById("combo-item-desc");

  if (titleEl) titleEl.value = item.title || "";
  if (priceEl) priceEl.value = (item.priceUsd != null && item.priceUsd !== "") ? item.priceUsd : "";
  if (resPriceEl) resPriceEl.value = (item.residualPriceUsd != null && item.residualPriceUsd !== "") ? item.residualPriceUsd : "";
  const discVal = item.residualDiscountPct != null ? item.residualDiscountPct : (item.residualMaxDiscountPct != null ? item.residualMaxDiscountPct : 0);
  if (resDiscEl) resDiscEl.value = discVal;
  if (imgEl) imgEl.value = item.imageUrl || "";
  if (descEl) { descEl.value = item.description || ""; autoExpandAdminTextarea(descEl); }
}

export function renderComboItemTabs() {
  const tabBar = document.getElementById("combo-items-tabs-bar") || document.getElementById("combo-items-tab-bar");
  if (!tabBar) return;

  const canDelete = currentComboItems.length > 2;

  tabBar.innerHTML = currentComboItems.map((item, idx) => {
    const isActive = idx === activeComboItemIndex;
    const titleText = item.title && item.title.trim() ? item.title.trim() : `Ítem ${idx + 1}`;
    const displayTitle = titleText.length > 14 ? titleText.substring(0, 12) + "..." : titleText;

    return `
      <div class="combo-tab-item ${isActive ? 'active' : ''}" data-tab-idx="${idx}" style="display: inline-flex; align-items: center; gap: 4px; border: ${isActive ? '2px solid #2563eb' : '1.5px solid #cbd5e1'}; background: ${isActive ? '#eff6ff' : '#f8fafc'}; border-radius: 4px; padding: 2px 6px; min-height: 38px; height: 38px; box-sizing: border-box; user-select: none;">
        <button type="button" class="combo-tab-btn" onclick="selectComboItemTab(${idx})" style="background: transparent; border: none; font-family: var(--font-mono); font-size: 0.73rem; font-weight: ${isActive ? '900' : '700'}; color: ${isActive ? '#1d4ed8' : '#334155'}; cursor: pointer; display: flex; align-items: center; gap: 4px; padding: 0 2px; height: 100%;">
          <span>📦</span> <span class="combo-tab-title-text">${displayTitle}</span>
        </button>
        ${canDelete ? `
          <button type="button" class="combo-tab-del" onclick="removeComboItemTab(${idx})" title="Eliminar ítem ${idx + 1}" style="background: transparent; border: none; color: #94a3b8; font-size: 0.75rem; font-weight: 900; cursor: pointer; padding: 0 4px; border-radius: 3px; height: 24px; width: 20px; display: flex; align-items: center; justify-content: center;">✕</button>
        ` : `
          <button type="button" class="combo-tab-del" disabled title="Mínimo 2 artículos obligatorios" style="background: transparent; border: none; color: #cbd5e1; font-size: 0.75rem; font-weight: 900; cursor: not-allowed; padding: 0 4px; height: 24px; width: 20px; display: flex; align-items: center; justify-content: center; opacity: 0.35;">✕</button>
        `}
      </div>
    `;
  }).join("");
}

export function updateComboLiveSummary() {
  // UX 5: Sumar residualPriceUsd (Precio Individual) para el total de referencia
  const sumUsd = Number(currentComboItems.reduce((acc, it) => {
    const res = parseFloat(it.residualPriceUsd);
    const p = parseFloat(it.priceUsd);
    const val = (Number.isFinite(res) && res > 0) ? res : (Number.isFinite(p) ? p : 0);
    return acc + (Number.isFinite(val) ? val : 0);
  }, 0).toFixed(2));
  // Calcular suma de precios en combo para auto-relleno sugerido
  const sumComboPrices = Number(currentComboItems.reduce((acc, it) => acc + (parseFloat(it.priceUsd) || 0), 0).toFixed(2));

  const sumEl = document.getElementById("combo-sum-usd");
  if (sumEl) sumEl.textContent = `$${sumUsd.toFixed(2)} USD`;

  const countLabel = document.getElementById("combo-item-count-label");
  if (countLabel) countLabel.textContent = String(currentComboItems.length);

  const promoInput = document.getElementById("combo-promo-price-usd");
  let promoPrice = parseFloat(promoInput?.value);
  
  // UX 6: Auto-rellenar con la suma de precios dentro del combo si está vacío o es inválido
  if (isNaN(promoPrice) || promoPrice <= 0) {
    if (sumComboPrices > 0) {
      promoPrice = sumComboPrices;
      if (promoInput) {
        promoInput.value = promoPrice.toFixed(2);
      }
    } else {
      promoPrice = 0;
    }
  }

  const maxDiscInput = document.getElementById("combo-max-discount-pct");
  // Bug 1/3: No usar || 20 porque 0 es falsy
  const rawMaxDisc = parseFloat(maxDiscInput?.value);
  const maxDiscPct = Math.min(100, Math.max(0, isNaN(rawMaxDisc) ? 0 : rawMaxDisc));
  
  const maxDiscUsd = Number((promoPrice * (maxDiscPct / 100)).toFixed(2));
  const cashToPayUsd = Math.max(0, Number((promoPrice - maxDiscUsd).toFixed(2)));

  let pointsCost = Math.round(maxDiscUsd * 50);
  if (pointsCost % 10 !== 0) pointsCost = Math.round(pointsCost / 10) * 10;
  
  // Bug 2: WP no se limpia a 0 cuando tope es 0%. Permitir 0 si el descuento es 0.
  if (pointsCost < 10 && maxDiscPct > 0 && maxDiscUsd > 0) pointsCost = 10;
  if (maxDiscPct <= 0) pointsCost = 0;

  // UX 7: Ocultar campos redundantes en modo combo
  const wrapProdCost = document.getElementById("wrap-prod-cost");
  if (wrapProdCost) {
    wrapProdCost.style.display = (maxDiscPct === 0) ? "none" : "";
  }
  const wrapProdDesc = document.getElementById("wrap-prod-desc-bottom");
  const aiBtn = document.getElementById("btn-ai-combo-desc");
  if (wrapProdDesc) {
    wrapProdDesc.style.display = ""; // Mostrar en modo combo para la descripción combinada
    if (aiBtn) aiBtn.style.display = "block"; // Mostrar botón IA
  }

  const savingsUsd = Math.max(0, Number((sumUsd - promoPrice).toFixed(2)));
  const savingsPct = sumUsd > 0 ? Math.round((savingsUsd / sumUsd) * 100) : 0;

  const savingsEl = document.getElementById("combo-savings-usd");
  if (savingsEl) {
    savingsEl.textContent = `$${savingsUsd.toFixed(2)} USD (${savingsPct}% OFF)`;
  }

  const badgeEl = document.getElementById("combo-savings-badge");
  if (badgeEl) {
    badgeEl.textContent = `${savingsPct}% AHORRO`;
  }

  // Sincronizar inputs estándar para cuando se consulte prod-cost / prod-price-usd
  const typeInput = document.getElementById("prod-reward-type");
  if (typeInput && typeInput.value === "COMBO") {
    const prodPriceHidden = document.getElementById("prod-price-usd");
    if (prodPriceHidden) prodPriceHidden.value = promoPrice;
    const prodMaxPctHidden = document.getElementById("prod-max-discount-pct");
    if (prodMaxPctHidden) prodMaxPctHidden.value = maxDiscPct;
    const prodMaxUsdHidden = document.getElementById("prod-max-discount-usd");
    if (prodMaxUsdHidden) prodMaxUsdHidden.value = maxDiscUsd;
    const prodCashHidden = document.getElementById("prod-cash-to-pay-usd");
    if (prodCashHidden) prodCashHidden.value = cashToPayUsd;
    const prodCostInput = document.getElementById("prod-cost");
    if (prodCostInput) {
      prodCostInput.value = pointsCost;
      prodCostInput.placeholder = `${pointsCost} WP`;
    }

    // Sincronizar título del paquete combo hacia prod-title
    const comboPkgTitleInput = document.getElementById("combo-package-title");
    const prodTitleInput = document.getElementById("prod-title");
    if (comboPkgTitleInput && prodTitleInput && comboPkgTitleInput.value) {
      prodTitleInput.value = comboPkgTitleInput.value;
    }
  }

  // Actualizar resumen visual de puntos y cobro en tarjeta de combo
  const ptsEl = document.getElementById("combo-summary-pts");
  if (ptsEl) ptsEl.textContent = `${pointsCost} WP`;
  const cashEl = document.getElementById("combo-summary-cash");
  if (cashEl) cashEl.textContent = `$${cashToPayUsd.toFixed(2)} USD`;
}

function parseAdminTagsInput(rawValue) {
  const list = Array.isArray(rawValue)
    ? rawValue
    : String(rawValue || "").split(",");
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const clean = String(item || "")
      .toLowerCase()
      .replace(/[#]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 32);
    if (clean.length < 2 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

export async function applyQuickPasteDraft() {
  const inputEl = document.getElementById("prod-quick-paste-input");
  const rawText = (inputEl?.value || "").trim();
  if (!rawText) {
    showToast("⚠️ Pega primero el enlace, texto, precio o URLs del producto.", "error");
    if (inputEl && typeof inputEl.focus === "function") inputEl.focus({ preventScroll: true });
    return null;
  }

  const parsed = parseQuickDraftPaste(rawText);
  if (parsed.title) {
    const titleInput = document.getElementById("prod-title");
    if (titleInput) titleInput.value = parsed.title;
  }

  setProductPublicationMode("PARTIAL_DISCOUNT");
  const priceUsdInput = document.getElementById("calc-sale-prod-price-usd");
  const priceNioInput = document.getElementById("calc-sale-prod-price-nio");
  if (priceUsdInput) priceUsdInput.value = (parsed.priceUsd || 0).toFixed(2);
  if (priceNioInput) priceNioInput.value = parsed.priceNio || roundToCleanNio((parsed.priceUsd || 0) * 37.0);
  setProductDiscountPreset(0);

  const descInput = document.getElementById("prod-desc");
  if (parsed.description && descInput) {
    descInput.value = parsed.description;
    autoExpandAdminTextarea(descInput);
  }
  const initialDesc = descInput ? descInput.value : "";
  const tagsInput = document.getElementById("prod-tags");
  if (tagsInput) tagsInput.value = "";

  if (Array.isArray(parsed.images) && parsed.images.length > 0) {
    for (const url of parsed.images) {
      if (!currentProductImages.includes(url)) {
        currentProductImages.push(url);
      }
      excludedProductImages.delete(url);
    }
    renderProductImagesPreview();
  }

  const rawTextForAi = rawText.replace(/https?:\/\/[^\s<>"']+/gi, " ").replace(/\s+/g, " ").trim();
  currentEditingDraftMeta = {
    isDraft: true,
    draftSource: parsed.draftSource || "manual_admin",
    sourceUrl: parsed.sourceUrl || "",
    syncSource: "admin_quick_paste",
    brand: parsed.detectedBrand || parsed.brand || "",
    detectedBrand: parsed.detectedBrand || parsed.brand || "",
    variant: parsed.variant || "",
    rawDescription: (rawTextForAi || parsed.description || "").slice(0, 4000)
  };

  const btnDraft = document.getElementById("btn-save-product-draft");
  if (btnDraft) btnDraft.style.display = "inline-flex";

  const applyBtn = document.getElementById("btn-apply-quick-paste");
  const origApplyLabel = applyBtn ? applyBtn.textContent : "";
  let aiStructured = false;

  if (rawTextForAi.length >= 12 || parsed.title) {
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.textContent = "⏳ Estructurando con IA...";
    }
    try {
      const aiRes = await cleanCatalogDescriptionWithMeta(
        parsed.title || "Producto de tienda",
        rawTextForAi || parsed.description || parsed.title,
        {
          brand: parsed.detectedBrand || parsed.brand || "",
          variant: parsed.variant || "",
          category: parsed.category || ""
        }
      );
      if (aiRes?.aiProvider && (aiRes.descripcion || aiRes.catalogDescription) && (aiRes.descripcion || aiRes.catalogDescription).trim().length > 20) {
        const cleanedDesc = (aiRes.descripcion || aiRes.catalogDescription).trim().slice(0, 4000);
        if (descInput && descInput.value === initialDesc) {
          descInput.value = cleanedDesc;
          autoExpandAdminTextarea(descInput);
        }
        parsed.description = cleanedDesc;
        const titleInput = document.getElementById("prod-title");
        const nextSuggestedTitle = String(aiRes.titulo_limpio || aiRes.suggestedTitle || "").trim();
        if (nextSuggestedTitle.length >= 4) {
          const nextTitle = nextSuggestedTitle.slice(0, 200);
          if (titleInput && (!titleInput.value.trim() || titleInput.value.trim() === parsed.title)) {
            titleInput.value = nextTitle;
          }
          parsed.title = nextTitle;
        }
        const aiTags = parseAdminTagsInput(aiRes.etiquetas || aiRes.seoTags || []);
        if (aiTags.length > 0) {
          if (tagsInput && !tagsInput.value.trim()) {
            tagsInput.value = aiTags.join(", ");
          }
          currentEditingDraftMeta.seoTags = aiTags;
          parsed.seoTags = aiTags;
        }
        if (typeof aiRes.detectedBrand === "string" && aiRes.detectedBrand.trim().length >= 2) {
          const nextBrand = aiRes.detectedBrand.trim().slice(0, 80);
          currentEditingDraftMeta.detectedBrand = nextBrand;
          currentEditingDraftMeta.brand = nextBrand;
          parsed.detectedBrand = nextBrand;
        }
        aiStructured = true;
      }
    } finally {
      if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.textContent = origApplyLabel || "⚡ Extraer y Rellenar Borrador";
      }
    }
  }

  showToast(
    aiStructured
      ? `✓ Ficha estructurada con IA (${parsed.images.length} foto(s)). Revisa y pulsa Guardar Borrador o Publicar.`
      : `✓ Ficha extraída (${parsed.images.length} foto(s)). Revisa y pulsa Guardar Borrador o Publicar.`,
    "success"
  );
  return parsed;
}

export function openNewProductModal(options = {}) {
  preloadBgWorker();
  bindNonNegativeNumericGuards();
  const modal = document.getElementById("modal-new-product");
  if (!modal) return;
  const editIdEl = document.getElementById("prod-edit-id");
  if (editIdEl) editIdEl.value = "";
  const titleEl = document.getElementById("modal-product-title");
  if (titleEl) titleEl.textContent = "📦 + AGREGAR PRODUCTO AL CATÁLOGO";
  const btnSubmit = document.getElementById("btn-save-product-submit");
  if (btnSubmit) btnSubmit.textContent = "⚡ GUARDAR EN CATÁLOGO";
  const btnDraft = document.getElementById("btn-save-product-draft");
  if (btnDraft) btnDraft.style.display = "inline-flex";
  currentEditingDraftMeta = null;
  excludedProductImages.clear();

  const quickPasteDetails = document.getElementById("prod-quick-paste-details");
  const quickPasteInput = document.getElementById("prod-quick-paste-input");
  if (quickPasteInput) quickPasteInput.value = "";
  if (quickPasteDetails) {
    quickPasteDetails.style.display = "";
    quickPasteDetails.open = Boolean(options && options.focusQuickPaste);
  }

  const titleInput = document.getElementById("prod-title");
  if (titleInput) titleInput.value = "";
  const costInput = document.getElementById("prod-cost");
  if (costInput) {
    costInput.value = "";
    costInput.placeholder = "820";
  }
  const stockInput = document.getElementById("prod-stock");
  if (stockInput) stockInput.value = "1";
  const srcRefEl = document.getElementById("prod-source-price-ref");
  if (srcRefEl) srcRefEl.textContent = "Sin ref.";
  const purchInput = document.getElementById("prod-purchase-price-usd");
  if (purchInput) purchInput.value = "";
  const imgInput = document.getElementById("prod-img");
  if (imgInput) imgInput.value = "";
  const descInput = document.getElementById("prod-desc");
  if (descInput) { descInput.value = ""; autoExpandAdminTextarea(descInput); }
  const tagsInput = document.getElementById("prod-tags");
  if (tagsInput) tagsInput.value = "";
  clearProductImageUpload();

  // Limpiar campos y parámetros de preventa
  const isIncInput = document.getElementById("prod-is-incoming");
  if (isIncInput) isIncInput.value = "false";
  const estArrInput = document.getElementById("prod-estimated-arrival");
  if (estArrInput) estArrInput.value = "";
  const dtInput = document.getElementById("calc-incoming-arrival-datetime");
  if (dtInput) dtInput.value = "";
  const incPriceInput = document.getElementById("calc-incoming-price-usd");
  if (incPriceInput) incPriceInput.value = "50.00";
  const incDiscValInput = document.getElementById("calc-incoming-discount-val");
  if (incDiscValInput) incDiscValInput.value = "15";
  const discTypeInput = document.getElementById("prod-presale-discount-type");
  if (discTypeInput) discTypeInput.value = "PERCENTAGE";
  const discValHidden = document.getElementById("prod-presale-discount-val");
  if (discValHidden) discValHidden.value = "0";
  const discUsdHidden = document.getElementById("prod-presale-discount-usd");
  if (discUsdHidden) discUsdHidden.value = "0";
  const presalePriceHidden = document.getElementById("prod-presale-price-usd");
  if (presalePriceHidden) presalePriceHidden.value = "0";

  // Reiniciar estado y pestañas de combo flexible
  currentComboItems = [
    { id: "item-1", title: "Ítem 1", priceUsd: 0, residualPriceUsd: 0, residualDiscountPct: 0, imageUrl: "", description: "" },
    { id: "item-2", title: "Ítem 2", priceUsd: 0, residualPriceUsd: 0, residualDiscountPct: 0, imageUrl: "", description: "" }
  ];
  activeComboItemIndex = 0;
  const comboPromoInput = document.getElementById("combo-promo-price-usd");
  if (comboPromoInput) comboPromoInput.value = "";
  const comboMaxDiscInput = document.getElementById("combo-max-discount-pct");
  if (comboMaxDiscInput) comboMaxDiscInput.value = "0";
  const comboPkgTitleInput = document.getElementById("combo-package-title");
  if (comboPkgTitleInput) comboPkgTitleInput.value = "";
  renderComboItemTabs();
  if (currentComboItems[0]) populateComboItemForm(currentComboItems[0]);
  updateComboLiveSummary();
  deactivateComboBuilder();

  modal.style.display = "flex";
  modal.scrollTop = 0;
  const modalContentEl = modal.querySelector(".modal-content");
  if (modalContentEl) modalContentEl.scrollTop = 0;
  requestAnimationFrame(() => {
    modal.scrollTop = 0;
    if (modalContentEl) modalContentEl.scrollTop = 0;
  });

  if (typeof window !== "undefined" && typeof window.syncModalScrollLock === "function") {
    window.syncModalScrollLock();
  }
  setProductPublicationMode("FREE_REWARD");
  setTimeout(() => {
    const focusEl = (options && options.focusQuickPaste) ? quickPasteInput : titleInput;
    if (focusEl && typeof focusEl.focus === "function") {
      focusEl.focus({ preventScroll: true });
    }
  }, 100);
}

export function openEditProductModal(productId) {
  preloadBgWorker();
  bindNonNegativeNumericGuards();
  const modal = document.getElementById("modal-new-product");
  if (!modal) return;
  const catalogList = vm?.catalog || window.adminViewModel?.catalog || [];
  const product = catalogList.find(p => p && (p.id === productId || p.reward_id === productId));
  if (!product) {
    showToast("⚠️ No se encontró el producto a editar.", "error");
    return;
  }

  const isPendingStatus = product.status === "PENDING_APPROVAL" || product.status === "PENDING_IMAGE";
  const isDraft = Boolean(
    product.isDraft ||
    (isPendingStatus && (product.draftSource || product.syncSource === "extension_store_draft" || product.syncSource === "admin_quick_paste"))
  );
  currentEditingDraftMeta = {
    isDraft,
    hasSelectedMold: Boolean(product.hasSelectedMold),
    draftSource: product.draftSource || (isDraft ? "web_store" : ""),
    sourceUrl: product.sourceUrl || "",
    sourcePriceUsd: Number(product.sourcePriceUsd || 0),
    sourcePriceNio: Number(product.sourcePriceNio || 0),
    purchasePriceUsd: Number(product.purchasePriceUsd || 0),
    syncSource: product.syncSource || (isDraft ? "extension_store_draft" : ""),
    brand: product.brand || "",
    detectedBrand: product.detectedBrand || "",
    variant: product.variant || "",
    seoTags: Array.isArray(product.seoTags) ? [...product.seoTags] : (Array.isArray(product.tags) ? [...product.tags] : []),
    extrasList: Array.isArray(product.extrasList) ? [...product.extrasList] : [],
    brandVerified: product.brandVerified !== undefined ? Boolean(product.brandVerified) : undefined
  };
  const srcRefEl = document.getElementById("prod-source-price-ref");
  if (srcRefEl) {
    const srcUsd = Number(product.sourcePriceUsd || 0);
    srcRefEl.textContent = srcUsd > 0 ? `$${srcUsd.toFixed(2)} USD (solo ref.)` : "Sin ref.";
  }
  const purchInput = document.getElementById("prod-purchase-price-usd");
  if (purchInput) {
    const purchUsd = Number(product.purchasePriceUsd || 0);
    purchInput.value = purchUsd > 0 ? purchUsd.toFixed(2) : "";
  }
  excludedProductImages.clear();

  const quickPasteDetails = document.getElementById("prod-quick-paste-details");
  const quickPasteInput = document.getElementById("prod-quick-paste-input");
  if (quickPasteInput) quickPasteInput.value = "";
  if (quickPasteDetails) {
    quickPasteDetails.open = false;
    quickPasteDetails.style.display = "none";
  }

  const editIdEl = document.getElementById("prod-edit-id");
  if (editIdEl) editIdEl.value = product.id;
  const titleEl = document.getElementById("modal-product-title");
  if (titleEl) {
    const srcLabel = product.draftSource === "aliexpress" ? "ALIEXPRESS" : (product.draftSource === "temu" ? "TEMU" : "TIENDA");
    titleEl.textContent = isDraft ? `📝 REVISAR BORRADOR (${srcLabel})` : "📦 ✏️ EDITAR PRODUCTO DEL CATÁLOGO";
  }
  const btnSubmit = document.getElementById("btn-save-product-submit");
  if (btnSubmit) btnSubmit.textContent = isDraft ? "🚀 PUBLICAR EN CATÁLOGO" : "💾 ACTUALIZAR PRODUCTO";
  const btnDraft = document.getElementById("btn-save-product-draft");
  if (btnDraft) btnDraft.style.display = isDraft ? "inline-flex" : "none";

  const isIncoming = (typeof product.isIncoming === "function" ? product.isIncoming() : (product.status === "INCOMING" || Boolean(product.isIncomingFlag))) && !(typeof product.isIncomingExpired === "function" && product.isIncomingExpired());
  const isCombo = product.rewardType === "COMBO" || (typeof product.isCombo === "function" && product.isCombo());
  const isPartial = !isIncoming && !isCombo && (product.rewardType === "PARTIAL_DISCOUNT" || (typeof product.isPartialDiscount === "function" && product.isPartialDiscount()) || Number(product.priceUsd) > 0);

  // Reiniciar estado de combo antes de poblar para evitar fugas entre productos
  currentComboItems = [
    { id: "item-1", title: "Ítem 1", priceUsd: 0, residualPriceUsd: 0, residualDiscountPct: 0, imageUrl: "", description: "" },
    { id: "item-2", title: "Ítem 2", priceUsd: 0, residualPriceUsd: 0, residualDiscountPct: 0, imageUrl: "", description: "" }
  ];
  activeComboItemIndex = 0;
  const comboPromoInput = document.getElementById("combo-promo-price-usd");
  if (comboPromoInput) comboPromoInput.value = "";
  const comboMaxDiscInput = document.getElementById("combo-max-discount-pct");
  if (comboMaxDiscInput) comboMaxDiscInput.value = "0";
  const comboPkgTitleInput = document.getElementById("combo-package-title");
  if (comboPkgTitleInput) comboPkgTitleInput.value = "";

  if (isCombo) {
    activateComboBuilder(product);
  } else if (isIncoming) {
    deactivateComboBuilder();
    setProductPublicationMode("INCOMING");
    const incPrice = document.getElementById("calc-incoming-price-usd");
    if (incPrice) incPrice.value = (product.priceUsd || 50).toFixed(2);
    const incPriceNio = document.getElementById("calc-incoming-price-nio");
    if (incPriceNio) incPriceNio.value = product.priceNio || Math.round((product.priceUsd || 50) * 37.0);
    const prodPriceNioHidden = document.getElementById("prod-price-nio");
    if (prodPriceNioHidden) prodPriceNioHidden.value = product.priceNio || Math.round((product.priceUsd || 50) * 37.0);
    if (product.estimatedArrival) {
      const d = new Date(product.estimatedArrival);
      const pad = n => String(n).padStart(2, "0");
      const localStr = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const dtInput = document.getElementById("calc-incoming-arrival-datetime");
      if (dtInput) dtInput.value = localStr;
    }
    const valInput = document.getElementById("calc-incoming-discount-val");
    if (valInput) valInput.value = product.presaleDiscountValue || 15;
    setIncomingDiscountType(product.presaleDiscountType || "PERCENTAGE");
    recalculateIncomingPresale();
    applyCalculatedIncomingToProduct();
  } else if (isPartial) {
    deactivateComboBuilder();
    const priceInput = document.getElementById("calc-sale-prod-price-usd");
    if (priceInput) priceInput.value = (product.priceUsd || 0).toFixed(2);
    const priceNioInput = document.getElementById("calc-sale-prod-price-nio");
    if (priceNioInput) priceNioInput.value = product.priceNio || Math.round((product.priceUsd || 0) * 37.0);
    const preservedDiscPct = product.maxDiscountPct != null ? Number(product.maxDiscountPct) : 0;
    const discInput = document.getElementById("calc-sale-prod-discount-pct");
    if (discInput) discInput.value = preservedDiscPct;
    const prodPriceHidden = document.getElementById("prod-price-usd");
    if (prodPriceHidden) prodPriceHidden.value = product.priceUsd || 0;
    const prodPriceNioHidden = document.getElementById("prod-price-nio");
    if (prodPriceNioHidden) prodPriceNioHidden.value = product.priceNio || Math.round((product.priceUsd || 0) * 37.0);
    const prodMaxPctHidden = document.getElementById("prod-max-discount-pct");
    if (prodMaxPctHidden) prodMaxPctHidden.value = preservedDiscPct;
    const prodMaxUsdHidden = document.getElementById("prod-max-discount-usd");
    if (prodMaxUsdHidden) prodMaxUsdHidden.value = product.maxDiscountUsd || 0;
    const prodCashHidden = document.getElementById("prod-cash-to-pay-usd");
    if (prodCashHidden) prodCashHidden.value = product.cashToPayUsd || 0;
    setProductPublicationMode("PARTIAL_DISCOUNT");
    recalculateProductDiscount();
    applyCalculatedDiscountToProduct();
  } else {
    deactivateComboBuilder();
    setProductPublicationMode("FREE_REWARD");
  }

  const titleInput = document.getElementById("prod-title");
  if (titleInput) titleInput.value = product.title || "";
  const costInput = document.getElementById("prod-cost");
  if (costInput) {
    costInput.value = product.pointsCost != null ? product.pointsCost : (isIncoming ? 0 : "");
  }
  if (isIncoming) {
    applyCalculatedIncomingToProduct();
  }
  const stockInput = document.getElementById("prod-stock");
  if (stockInput) stockInput.value = product.stock != null ? product.stock : 1;
  const descInput = document.getElementById("prod-desc");
  if (descInput) { descInput.value = product.description || ""; }
  const tagsInput = document.getElementById("prod-tags");
  if (tagsInput) {
    const existingTags = Array.isArray(product.seoTags) && product.seoTags.length
      ? product.seoTags
      : (Array.isArray(product.tags) ? product.tags : []);
    tagsInput.value = existingTags.join(", ");
  }

  const productImages = typeof product.getImages === "function" 
    ? product.getImages() 
    : (Array.isArray(product.images) && product.images.length ? [...product.images] : (product.imageUrl ? [product.imageUrl] : []));

  const imgInput = document.getElementById("prod-img") || document.getElementById("prod-img-url-input");
  if (imgInput) imgInput.value = "";

  currentProductImages = [...productImages];
  renderProductImagesPreview();

  modal.style.display = "flex";
  if (descInput) autoExpandAdminTextarea(descInput);
  modal.scrollTop = 0;
  const modalContentEl = modal.querySelector(".modal-content");
  if (modalContentEl) modalContentEl.scrollTop = 0;
  requestAnimationFrame(() => {
    if (descInput) autoExpandAdminTextarea(descInput);
    modal.scrollTop = 0;
    if (modalContentEl) modalContentEl.scrollTop = 0;
  });

  if (typeof window !== "undefined" && typeof window.syncModalScrollLock === "function") {
    window.syncModalScrollLock();
  }
  setTimeout(() => {
    if (titleInput && typeof titleInput.focus === "function") {
      titleInput.focus({ preventScroll: true });
    }
  }, 100);
}


export function validateLotCountInput(input) {
  let val = parseInt(input?.value, 10);
  const helper = document.getElementById("lot-count-helper");
  if (!helper) return;

  if (isNaN(val) || val <= 0) {
    helper.textContent = "⚠️ Ingresa una cantidad válida (múltiplos de 4).";
    helper.style.color = "#dc2626";
    return;
  }

  const sheets = Math.ceil(val / 4);
  const exact = val % 4 === 0;

  if (exact) {
    helper.innerHTML = `📐 <strong>${sheets} pliegos carta</strong> = ${val} facturas a doble cara con QR únicos`;
    helper.style.color = "var(--primary)";
  } else {
    const recommended = sheets * 4;
    helper.innerHTML = `⚠️ No es múltiplo de 4. Se redondeará a <strong>${recommended} facturas (${sheets} pliegos carta completos)</strong>`;
    helper.style.color = "#d97706";
  }
}

export function enforceMultipleOfFour(input) {
  let val = parseInt(input?.value, 10);
  if (isNaN(val) || val < 4) val = 4;
  if (val % 4 !== 0) {
    const rounded = Math.ceil(val / 4) * 4;
    input.value = rounded;
    showToast(`Cantidad ajustada a ${rounded} facturas (${rounded / 4} pliegos carta completos de 4x1).`, "info");
  }
  validateLotCountInput(input);
}

export function openPurgeModal() {
  const modal = document.getElementById("modal-purge-invoices");
  if (!modal) return;
  const countBadge = document.getElementById("purge-tokens-count-badge");
  const count = (vm.tokens || []).length;
  if (countBadge) countBadge.textContent = `${count} ${count === 1 ? 'factura registrada' : 'facturas registradas'}`;

  const envBanner = document.getElementById("purge-invoices-env-banner");
  if (envBanner) {
    const isProd = isProduction();
    if (isProd) {
      envBanner.innerHTML = `
        <div style="background: #fef2f2; border: 1.5px solid #ef4444; border-radius: 4px; padding: 8px 12px; font-family: var(--font-mono); font-size: 0.78rem; color: #991b1b; display: flex; align-items: flex-start; gap: 8px;">
          <span style="font-size: 1.1rem; line-height: 1;">⚠️</span>
          <div>
            <strong style="display: block; margin-bottom: 2px;">ENTORNO ACTIVO: PRODUCCIÓN (LIVE)</strong>
            <span>Esta acción eliminará facturas de la colección principal <code>qr_tokens</code> y <code>point_batches</code>.</span>
          </div>
        </div>`;
    } else {
      envBanner.innerHTML = `
        <div style="background: #fefce8; border: 1.5px solid #eab308; border-radius: 4px; padding: 8px 12px; font-family: var(--font-mono); font-size: 0.78rem; color: #854d0e; display: flex; align-items: flex-start; gap: 8px;">
          <span style="font-size: 1.1rem; line-height: 1;">🧪</span>
          <div>
            <strong style="display: block; margin-bottom: 2px;">ENTORNO ACTIVO: PRUEBAS (SANDBOX)</strong>
            <span>Solo se eliminarán facturas de prueba en <code>dev_qr_tokens</code> y <code>dev_point_batches</code>. <strong>La base de datos de PRODUCCIÓN está 100% protegida e intacta.</strong></span>
          </div>
        </div>`;
    }
  }

  modal.style.display = "flex";
}

export async function executePurgeInvoices() {
  closeModal("modal-purge-invoices");
  const isProd = isProduction();
  showToast(isProd ? "Ejecutando purga en base de datos de producción..." : "Ejecutando purga en base de datos de PRUEBAS (dev_*)...", "info");
  try {
    const res = await vm.purgeAllInvoiceTokens();
    const folioEl = document.getElementById("lot-start-folio");
    if (folioEl) {
      folioEl.value = 1;
      delete folioEl.dataset.userEdited;
    }
    const helper = document.getElementById("lot-folio-helper");
    if (helper) helper.innerHTML = "Siguiente folio libre detectado: <strong>#0001</strong> (Base de datos limpia)";

    renderTokensTable(vm.tokens);
    showToast(isProd ? "✓ Facturas de PRODUCCIÓN eliminadas y correlativo restablecido a #0001." : "✓ Facturas de PRUEBAS (dev_*) eliminadas y correlativo restablecido a #0001. Producción 100% intacta.", "success");
  } catch (err) {
    showToast("❌ Error al limpiar base de datos: " + err.message, "error");
  }
}

export function openPurgeAllDbModal() {
  const modal = document.getElementById("modal-purge-all-db");
  if (!modal) return;

  const envBanner = document.getElementById("purge-all-db-env-banner");
  if (envBanner) {
    const isProd = isProduction();
    if (isProd) {
      envBanner.innerHTML = `
        <div style="background: #fef2f2; border: 1.5px solid #ef4444; border-radius: 4px; padding: 8px 12px; font-family: var(--font-mono); font-size: 0.78rem; color: #991b1b; display: flex; align-items: flex-start; gap: 8px;">
          <span style="font-size: 1.1rem; line-height: 1;">⚠️</span>
          <div>
            <strong style="display: block; margin-bottom: 2px;">ENTORNO ACTIVO: PRODUCCIÓN (LIVE)</strong>
            <span>Esta acción purgará los datos oficiales de producción en Firestore y almacenamiento local.</span>
          </div>
        </div>`;
    } else {
      envBanner.innerHTML = `
        <div style="background: #fefce8; border: 1.5px solid #eab308; border-radius: 4px; padding: 8px 12px; font-family: var(--font-mono); font-size: 0.78rem; color: #854d0e; display: flex; align-items: flex-start; gap: 8px;">
          <span style="font-size: 1.1rem; line-height: 1;">🧪</span>
          <div>
            <strong style="display: block; margin-bottom: 2px;">ENTORNO ACTIVO: PRUEBAS (SANDBOX)</strong>
            <span>La purga solo borrará colecciones <code>dev_*</code> (socios, vales, facturas y catálogo demo). <strong>La base de datos de PRODUCCIÓN está 100% blindada y jamás será alterada.</strong></span>
          </div>
        </div>`;
    }
  }

  modal.style.display = "flex";
}

export async function executePurgeAllDb() {
  closeModal("modal-purge-all-db");
  const isProd = isProduction();
  showToast(isProd ? "Ejecutando purga total de producción..." : "Ejecutando purga de base de datos de PRUEBAS (dev_*)...", "info");
  try {
    const res = await vm.purgeEntireDatabase();
    const folioEl = document.getElementById("lot-start-folio");
    if (folioEl) {
      folioEl.value = 1;
      delete folioEl.dataset.userEdited;
    }
    const helper = document.getElementById("lot-folio-helper");
    if (helper) helper.innerHTML = "Siguiente folio libre detectado: <strong>#0001</strong> (Base de datos limpia)";

    renderAdmin(vm);

    showToast(isProd ? "✓ Base de datos de PRODUCCIÓN purgada. El PIN de Admin sigue intacto." : "✓ Base de datos de PRUEBAS (dev_*) purgada. Base de datos de PRODUCCIÓN 100% intacta.", "success");
  } catch (err) {
    showToast("❌ Error al purgar la base de datos: " + err.message, "error");
  }
}

let currentProductImages = [];
const excludedProductImages = new Set();
let currentEditingDraftMeta = null;
let onComboDraftSavedCallback = null;
let isProcessingProductImages = false;

export async function handleProductImageFile(input) {
  if (isProcessingProductImages) {
    showToast("⏳ Ya se están procesando fotos. Por favor espera.", "info", { id: "img-upload-status" });
    return;
  }
  if (!input || !input.files || input.files.length === 0) return;

  const files = Array.from(input.files).filter(f => f.type.startsWith("image/"));

  if (files.length === 0) {
    showToast("⚠️ Selecciona archivos de imagen válidos (JPG, PNG, WebP).", "error");
    return;
  }

  const aiToggle = document.getElementById("toggle-ai-white-bg");
  const aiEnabled = aiToggle ? aiToggle.checked : true;
  const uploadBtn = document.getElementById("btn-upload-product-images");
  const origBtnText = uploadBtn ? uploadBtn.innerHTML : "";

  isProcessingProductImages = true;
  if (uploadBtn) {
    uploadBtn.disabled = true;
    uploadBtn.innerHTML = `⏳ Procesando ${files.length} foto(s)...`;
  }
  input.disabled = true;

  const toastId = "img-upload-status";
  showToast(aiEnabled ? `Procesando ${files.length} foto(s) con IA...` : `Optimizando ${files.length} imagen(es)...`, "info", { id: toastId, duration: 60000 });

  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        if (aiEnabled) {
          const processedDataUrl = await processImageWithAiWhiteBg(file, {
            onProgress: (msg) => showToast(`Foto ${i + 1}/${files.length}: ${msg}`, "info", { id: toastId, duration: 60000 })
          });
          currentProductImages.push(processedDataUrl);
        } else {
          showToast(`Foto ${i + 1}/${files.length}: Comprimiendo...`, "info", { id: toastId, duration: 60000 });
          const base64Data = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => {
              const img = new Image();
              img.onload = () => {
                const maxDim = 800;
                let width = img.width;
                let height = img.height;
                if (width > maxDim || height > maxDim) {
                  if (width > height) {
                    height = Math.round((height * maxDim) / width);
                    width = maxDim;
                  } else {
                    width = Math.round((width * maxDim) / height);
                    height = maxDim;
                  }
                }
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL("image/jpeg", 0.78));
              };
              img.src = e.target.result;
            };
            reader.readAsDataURL(file);
          });
          currentProductImages.push(base64Data);
        }

        // Renderizado progresivo: mostrar cada foto en la galería inmediatamente
        renderProductImagesPreview();
        await new Promise(r => setTimeout(r, 30));
      } catch (err) {
        console.warn(`Fallo procesando imagen ${i + 1}:`, err);
        try {
          const fallbackData = await composeSquareWhiteFromSource(file, 800);
          currentProductImages.push(fallbackData);
          renderProductImagesPreview();
        } catch (e) {}
      }
    }

    renderProductImagesPreview();
    showToast(`✓ ${files.length} foto(s) agregada(s)${aiEnabled ? ' (Fondo Blanco 1:1)' : ''}.`, "success", { id: toastId, duration: 3500 });
  } finally {
    isProcessingProductImages = false;
    input.disabled = false;
    input.value = "";
    if (uploadBtn) {
      uploadBtn.disabled = false;
      uploadBtn.innerHTML = origBtnText;
    }
  }
}

export async function cleanProductImageWithAi(index) {
  if (index < 0 || index >= currentProductImages.length) return;
  const original = currentProductImages[index];
  const toastId = "img-clean-single-" + index;
  showToast("Limpiando fondo y manos con IA...", "info", { id: toastId, duration: 60000 });
  try {
    const cleaned = await processImageWithAiWhiteBg(original, {
      onProgress: (msg) => showToast(msg, "info", { id: toastId, duration: 60000 })
    });
    currentProductImages[index] = cleaned;
    renderProductImagesPreview();
    showToast("✓ Fondo blanco 1:1 e IA aplicados exitosamente.", "success", { id: toastId, duration: 3500 });
  } catch (err) {
    showToast("⚠️ Fallo en procesamiento IA, se mantiene imagen actual.", "error", { id: toastId, duration: 4000 });
  }
}

export function addProductImageUrl() {
  const input = document.getElementById("prod-img") || document.getElementById("prod-img-url-input");
  const url = (input?.value || "").trim();
  if (!url) {
    showToast("⚠️ Ingresa una URL de imagen válida.", "error");
    return;
  }
  if (!url.startsWith("http://") && !url.startsWith("https://") && !url.startsWith("data:image")) {
    showToast("⚠️ La URL debe iniciar con https:// o http://", "error");
    return;
  }
  if (currentProductImages.includes(url)) {
    showToast("⚠️ Esta imagen ya ha sido agregada a la lista.", "info");
    return;
  }
  currentProductImages.push(url);
  if (input) input.value = "";
  renderProductImagesPreview();
  showToast("✓ Imagen agregada desde URL.", "success");
}

let galleryPersistChain = Promise.resolve();
function persistEditingGalleryImages(productId, imgs) {
  const id = String(productId || "").trim();
  if (!id) return;
  const clean = Array.isArray(imgs)
    ? imgs.filter(u => typeof u === "string" && u.trim()).map(u => u.trim())
    : [];
  const cover = clean[0] || "";
  if (Array.isArray(vm?.catalog)) {
    const target = vm.catalog.find(p => p && String(p.id) === id);
    if (target) {
      target.images = [...clean];
      target.imageUrl = cover;
      target.image_url = cover;
      target._galleryCleared = clean.length === 0;
    }
  }
  if (typeof vm?.notify === "function") vm.notify();
  if (typeof FirestoreService?.updateRewardImages === "function") {
    // Serializa clics rápidos (X, X, X) para evitar carreras de escritura en Firestore
    galleryPersistChain = galleryPersistChain
      .catch(() => {})
      .then(() => FirestoreService.updateRewardImages(id, [...clean]))
      .catch(err => console.warn("Error persistiendo galería:", err?.message || err));
  }
}

export function removeProductImageAt(index) {
  if (index >= 0 && index < currentProductImages.length) {
    const [removed] = currentProductImages.splice(index, 1);
    excludedProductImages.delete(removed);
    renderProductImagesPreview();
    const editId = (document.getElementById("prod-edit-id")?.value || "").trim();
    if (editId) persistEditingGalleryImages(editId, currentProductImages);
    showToast("Imagen eliminada de la lista.", "info");
  }
}

export function toggleProductImageKeep(index) {
  if (index < 0 || index >= currentProductImages.length) return;
  const imgSrc = currentProductImages[index];
  if (excludedProductImages.has(imgSrc)) {
    excludedProductImages.delete(imgSrc);
  } else {
    excludedProductImages.add(imgSrc);
  }
  renderProductImagesPreview();
}

export function removeExcludedProductImages() {
  if (excludedProductImages.size === 0) return;
  const before = currentProductImages.length;
  currentProductImages = currentProductImages.filter(src => !excludedProductImages.has(src));
  excludedProductImages.clear();
  renderProductImagesPreview();
  const editId = (document.getElementById("prod-edit-id")?.value || "").trim();
  if (editId) persistEditingGalleryImages(editId, currentProductImages);
  const removedCount = before - currentProductImages.length;
  showToast(`✓ Se quitaron ${removedCount} foto(s) no marcadas.`, "info");
}

export function moveProductImage(index, delta) {
  const target = index + Number(delta || 0);
  if (index < 0 || index >= currentProductImages.length || target < 0 || target >= currentProductImages.length || target === index) return;
  const [item] = currentProductImages.splice(index, 1);
  currentProductImages.splice(target, 0, item);
  renderProductImagesPreview();
  const editId = (document.getElementById("prod-edit-id")?.value || "").trim();
  if (editId) persistEditingGalleryImages(editId, currentProductImages);
}

export function setProductMainImage(index) {
  if (index > 0 && index < currentProductImages.length) {
    const [item] = currentProductImages.splice(index, 1);
    excludedProductImages.delete(item);
    currentProductImages.unshift(item);
    renderProductImagesPreview();
    const editId = (document.getElementById("prod-edit-id")?.value || "").trim();
    if (editId) persistEditingGalleryImages(editId, currentProductImages);
    showToast("✓ Imagen designada como portada principal.", "success");
  }
}

export function renderProductImagesPreview() {
  const grid = document.getElementById("prod-images-container") || document.getElementById("admin-multi-img-grid");
  const counter = document.getElementById("prod-images-count-badge") || document.getElementById("prod-img-counter");
  const helper = document.getElementById("prod-images-helper");
  const btnClear = document.getElementById("btn-clear-all-images");
  const btnRemoveExcluded = document.getElementById("btn-remove-excluded-images");
  const previewBox = document.getElementById("prod-img-preview-box");
  const hiddenImgInput = document.getElementById("prod-img-hidden") || document.getElementById("prod-img-preview-value");

  const activeImages = currentProductImages.filter(src => !excludedProductImages.has(src));
  const excludedCount = currentProductImages.length - activeImages.length;

  if (hiddenImgInput) {
    hiddenImgInput.value = activeImages[0] || "";
  }

  if (counter) {
    counter.textContent = excludedCount > 0
      ? `${activeImages.length}/${currentProductImages.length} ACTIVAS`
      : (currentProductImages.length === 1 ? "1 FOTO" : `${currentProductImages.length} FOTOS`);
  }

  if (btnClear) {
    btnClear.style.display = currentProductImages.length > 0 ? "inline-block" : "none";
  }

  if (btnRemoveExcluded) {
    btnRemoveExcluded.style.display = excludedCount > 0 ? "inline-block" : "none";
    btnRemoveExcluded.textContent = `🧹 Quitar No Marcadas (${excludedCount})`;
  }

  if (helper) {
    helper.style.display = currentProductImages.length > 0 ? "block" : "none";
  }

  if (!grid) return;

  if (currentProductImages.length === 0) {
    grid.style.display = "none";
    if (previewBox) previewBox.style.display = "none";
    grid.innerHTML = "";
    return;
  }

  grid.style.display = "grid";
  if (previewBox) previewBox.style.display = "block";

  grid.innerHTML = currentProductImages.map((imgSrc, idx) => {
    const isMain = idx === 0;
    const isExcluded = excludedProductImages.has(imgSrc);
    const safeLightboxJson = JSON.stringify(currentProductImages).replace(/"/g, "&quot;");
    const escapedSrc = String(imgSrc || "").replace(/"/g, "&quot;");
    return `
      <div class="admin-img-card ${isMain && !isExcluded ? 'is-main' : ''} ${isExcluded ? 'is-excluded' : ''}">
        ${isMain && !isExcluded ? '<span class="admin-img-badge-main">⭐ PORTADA</span>' : `<span class="admin-img-badge-order">#${idx + 1}</span>`}
        <label class="admin-img-keep-toggle" title="Marcar para conservar esta imagen al guardar">
          <input type="checkbox" ${isExcluded ? "" : "checked"} onchange="toggleProductImageKeep(${idx})">
          <span>${isExcluded ? "Off" : "Usar"}</span>
        </label>
        <button type="button" class="admin-btn-del-img" onclick="removeProductImageAt(${idx})" title="Eliminar imagen">✕</button>
        <img src="${escapedSrc}" referrerpolicy="no-referrer" alt="Foto ${idx + 1}" onclick="if (typeof openImageLightbox === 'function') openImageLightbox(${safeLightboxJson}, ${idx}, 'Vista Previa Admin')" onerror="this.onerror=null; this.src=''; this.parentElement.style.opacity=0.6;">
        <div class="admin-img-actions" style="flex-direction: column; gap: 3px; padding: 4px;">
          <div class="admin-img-order-row">
            <button type="button" class="admin-btn-order-img" onclick="moveProductImage(${idx}, -1)" ${idx === 0 ? "disabled" : ""} title="Mover a la izquierda">←</button>
            ${isMain
              ? '<span class="admin-main-active-label" style="flex:1; text-align:center;">⭐ PORTADA</span>'
              : `<button type="button" class="admin-btn-set-main" style="flex:1;" onclick="setProductMainImage(${idx})" title="Convertir esta foto en la imagen de portada principal">⭐ Portada</button>`
            }
            <button type="button" class="admin-btn-order-img" onclick="moveProductImage(${idx}, 1)" ${idx === currentProductImages.length - 1 ? "disabled" : ""} title="Mover a la derecha">→</button>
          </div>
          <button type="button" class="admin-btn-ai-clean" onclick="cleanProductImageWithAi(${idx})" title="Remover fondo con IA y centrar en fondo blanco puro 1:1">✨ Fondo Blanco 1:1</button>
        </div>
      </div>
    `;
  }).join("");
}

export function clearProductImageUpload(persistFromUi = false) {
  currentProductImages = [];
  excludedProductImages.clear();
  const fileInput = document.getElementById("prod-file-input");
  if (fileInput) fileInput.value = "";
  const urlInput = document.getElementById("prod-img") || document.getElementById("prod-img-url-input");
  if (urlInput) urlInput.value = "";
  renderProductImagesPreview();
  if (persistFromUi === true) {
    const editId = (document.getElementById("prod-edit-id")?.value || "").trim();
    if (editId) persistEditingGalleryImages(editId, currentProductImages);
  }
}

export function previewProductImageFromUrl(url) {
  if (!url) {
    clearProductImageUpload();
    return;
  }
  if (Array.isArray(url)) {
    currentProductImages = [...url];
  } else {
    currentProductImages = [url];
  }
  renderProductImagesPreview();
}

export async function saveProductAdmin(options = {}) {
  const keepAsDraft = Boolean(options && options.keepAsDraft);
  const title = (document.getElementById("prod-title").value || "").trim();
  const costEl = document.getElementById("prod-cost");
  const stockEl = document.getElementById("prod-stock");
  const purchInputEl = document.getElementById("prod-purchase-price-usd");

  const stockCheck = validateNonNegativeField(stockEl, "El stock físico", { allowEmpty: false });
  if (!stockCheck.ok) {
    showToast(stockCheck.error, "error");
    return;
  }
  const stock = stockEl ? Math.floor(stockCheck.value) : 1;

  const purchCheck = validateNonNegativeField(purchInputEl, "El costo final / unidad", { allowEmpty: true });
  if (!purchCheck.ok) {
    showToast(purchCheck.error, "error");
    return;
  }
  const resolvedPurchasePriceUsd = purchInputEl
    ? (!purchCheck.empty ? Number(purchCheck.value.toFixed(2)) : 0)
    : Number(currentEditingDraftMeta?.purchasePriceUsd || 0);

  const costCheck = validateNonNegativeField(costEl, "El campo de puntos (WP)", { allowEmpty: true });
  if (!costCheck.ok) {
    showToast(costCheck.error, "error");
    return;
  }
  let pointsCost = !costCheck.empty ? Math.round(costCheck.value) : NaN;
  const description = (document.getElementById("prod-desc").value || "").trim();
  const tagsEl = document.getElementById("prod-tags");
  const seoTags = tagsEl
    ? parseAdminTagsInput(tagsEl.value)
    : (Array.isArray(currentEditingDraftMeta?.seoTags) ? currentEditingDraftMeta.seoTags : []);
  const extrasList = Array.isArray(currentEditingDraftMeta?.extrasList) ? currentEditingDraftMeta.extrasList : [];

  // Multi-imágenes: auto-capturar URL pendiente si quedó en el input sin presionar el botón
  const pendingUrl = ((document.getElementById("prod-img")?.value || document.getElementById("prod-img-url-input")?.value) || "").trim();
  if (pendingUrl && (pendingUrl.startsWith("http://") || pendingUrl.startsWith("https://") || pendingUrl.startsWith("data:image"))) {
    if (!currentProductImages.includes(pendingUrl)) {
      currentProductImages.push(pendingUrl);
    }
    excludedProductImages.delete(pendingUrl);
  }

  // Conservar únicamente imágenes marcadas y respetar el orden exacto elegido por el admin
  const images = currentProductImages.filter(img => img && !excludedProductImages.has(img));
  const firstIsFbCdn = images.length > 1 && (images[0].includes("fbcdn.net") || images[0].includes("scontent."));
  if (firstIsFbCdn) {
    const safeIdx = images.findIndex(img => img && (img.startsWith("data:image") || img.startsWith("blob:") || (!img.includes("fbcdn.net") && !img.includes("scontent."))));
    if (safeIdx > 0) {
      const [safeItem] = images.splice(safeIdx, 1);
      images.unshift(safeItem);
    }
  }
  const imageUrl = images[0] || (pendingUrl && !pendingUrl.includes(" ") ? pendingUrl : "");

  const activeProductMode = document.getElementById("prod-reward-type")?.value || "FREE_REWARD";
  const editId = (document.getElementById("prod-edit-id")?.value || "").trim();

  if (activeProductMode === "COMBO") {
    const comboFieldChecks = [
      [document.getElementById("combo-item-price"), "El precio en combo del artículo"],
      [document.getElementById("combo-item-residual-price"), "El precio individual del artículo"],
      [document.getElementById("combo-item-residual-discount-pct"), "El tope (% OFF) del artículo"],
      [document.getElementById("combo-promo-price-usd"), "El precio promocional del combo"],
      [document.getElementById("combo-max-discount-pct"), "El tope de descuento WP del combo"]
    ];
    for (const [el, label] of comboFieldChecks) {
      const chk = validateNonNegativeField(el, label, { allowEmpty: true });
      if (!chk.ok) {
        showToast(chk.error, "error");
        return;
      }
    }
    syncActiveComboItemFromInputs();
    if (currentComboItems.length < 2) {
      showToast("⚠️ Un combo flexible requiere al menos 2 artículos.", "error");
      return;
    }
    for (let i = 0; i < currentComboItems.length; i++) {
      const it = currentComboItems[i];
      if (!it.title || !it.title.trim()) {
        showToast(`⚠️ El artículo #${i + 1} del combo requiere un título.`, "error");
        return;
      }
      const p = parseFloat(it.priceUsd);
      if (Number.isFinite(p) && p < 0) {
        showToast(`⚠️ El artículo #${i + 1} (${it.title}) no puede tener precio negativo.`, "error");
        return;
      }
      const rp = parseFloat(it.residualPriceUsd);
      if (Number.isFinite(rp) && rp < 0) {
        showToast(`⚠️ El artículo #${i + 1} (${it.title}) no puede tener precio individual negativo.`, "error");
        return;
      }
      const rdp = parseFloat(it.residualDiscountPct ?? it.residualMaxDiscountPct);
      if (Number.isFinite(rdp) && rdp < 0) {
        showToast(`⚠️ El artículo #${i + 1} (${it.title}) no puede tener tope de descuento negativo.`, "error");
        return;
      }
      if (!keepAsDraft && (isNaN(p) || p <= 0)) {
        showToast(`⚠️ El artículo #${i + 1} (${it.title}) requiere un precio regular mayor a $0 USD.`, "error");
        return;
      }
    }

    const sumUsd = Number(currentComboItems.reduce((acc, it) => acc + (parseFloat(it.residualPriceUsd) || 0), 0).toFixed(2));
    const sumComboPrices = Number(currentComboItems.reduce((acc, it) => acc + (parseFloat(it.priceUsd) || 0), 0).toFixed(2));
    let promoPriceUsd = parseFloat(document.getElementById("combo-promo-price-usd")?.value);
    if (isNaN(promoPriceUsd) || promoPriceUsd <= 0) {
      promoPriceUsd = sumComboPrices;
    }
    const rawMaxDisc = parseFloat(document.getElementById("combo-max-discount-pct")?.value);
    const maxDiscountPct = isNaN(rawMaxDisc) ? 0 : rawMaxDisc;
    const maxDiscountUsd = Number((promoPriceUsd * (maxDiscountPct / 100)).toFixed(2));
    const cashToPayUsd = Math.max(0, Number((promoPriceUsd - maxDiscountUsd).toFixed(2)));
    let pointsCost = Math.round(maxDiscountUsd * 50);
    if (pointsCost % 10 !== 0) pointsCost = Math.round(pointsCost / 10) * 10;
    
    // Bug 2: Permitir 0 si el tope es 0%
    if (pointsCost < 10 && maxDiscountPct > 0 && maxDiscountUsd > 0) pointsCost = 10;
    if (maxDiscountPct <= 0) pointsCost = 0;

    const pkgTitleInput = document.getElementById("combo-package-title");
    let comboTitle = (pkgTitleInput?.value || title || "").trim();
    if (!comboTitle) {
      showToast("⚠️ El título del combo en el catálogo es obligatorio.", "error");
      if (pkgTitleInput) {
        pkgTitleInput.focus({ preventScroll: true });
        pkgTitleInput.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    const itemImages = currentComboItems.map(it => it.imageUrl).filter(Boolean);
    const currentImages = Array.isArray(currentProductImages) ? currentProductImages : [];
    const allImages = [...itemImages, ...currentImages].filter((v, i, a) => a.indexOf(v) === i);
    const finalImageUrl = allImages[0] || imageUrl || currentComboItems[0]?.imageUrl || "";

    const comboData = {
      items: currentComboItems.map((it, idx) => ({
        id: it.id || `item-${idx + 1}`,
        title: it.title.trim(),
        description: (it.description || "").trim(),
        imageUrl: (it.imageUrl || "").trim(),
        priceUsd: Number((parseFloat(it.priceUsd) || 0).toFixed(2)),
        ...(Number(it.sourcePriceUsd) > 0 ? { sourcePriceUsd: Number(parseFloat(it.sourcePriceUsd).toFixed(2)) } : {}),
        residualPriceUsd: Number((parseFloat(it.residualPriceUsd != null && it.residualPriceUsd !== "" ? it.residualPriceUsd : it.priceUsd) || 0).toFixed(2)),
        residualMaxDiscountPct: Number((parseFloat(it.residualDiscountPct ?? it.residualMaxDiscountPct ?? 0) || 0).toFixed(0))
      }))
    };

    try {
      const rewardPayload = {
        title: comboTitle,
        rewardType: "COMBO",
        status: keepAsDraft ? "PENDING_APPROVAL" : (stock > 0 ? "ACTIVE" : "SOLD_OUT"),
        isDraft: keepAsDraft,
        hasSelectedMold: keepAsDraft ? Boolean(currentEditingDraftMeta?.hasSelectedMold) : (allImages.length > 0 || Boolean(currentEditingDraftMeta?.hasSelectedMold)),
        brand: currentEditingDraftMeta?.brand || "",
        detectedBrand: currentEditingDraftMeta?.detectedBrand || "",
        variant: currentEditingDraftMeta?.variant || "",
        ...(currentEditingDraftMeta?.brandVerified !== undefined ? { brandVerified: Boolean(currentEditingDraftMeta.brandVerified) } : {}),
        draftSource: currentEditingDraftMeta?.draftSource || "",
        sourceUrl: currentEditingDraftMeta?.sourceUrl || "",
        sourcePriceUsd: Number(currentEditingDraftMeta?.sourcePriceUsd || 0),
        sourcePriceNio: Number(currentEditingDraftMeta?.sourcePriceNio || 0),
        purchasePriceUsd: resolvedPurchasePriceUsd,
        syncSource: currentEditingDraftMeta?.syncSource || "",
        priceUsd: promoPriceUsd,
        maxDiscountPct,
        maxDiscountUsd,
        cashToPayUsd,
        pointsCost,
        stock,
        imageUrl: finalImageUrl,
        images: allImages.length ? allImages : (finalImageUrl ? [finalImageUrl] : []),
        description: description || `Combo flexible de ${currentComboItems.length} artículos con desglose en cascada.`,
        seoTags,
        tags: seoTags,
        ...(extrasList.length > 0 ? { extrasList } : {}),
        comboData
      };
      if (editId) {
        rewardPayload.id = editId;
      }

      const wasComboBuilder = currentEditingDraftMeta?.syncSource === "admin_combo_builder";
      const reward = new RewardModel(rewardPayload);
      await FirestoreService.saveReward(reward.toJSON());
      currentEditingDraftMeta = null;
      if (wasComboBuilder) {
        if (typeof onComboDraftSavedCallback === "function") {
          onComboDraftSavedCallback();
          onComboDraftSavedCallback = null;
        } else {
          clearDraftComboSelection();
        }
      }
      if (vm && typeof vm.refreshData === "function") {
        await vm.refreshData({ force: true });
        if (typeof vm.notify === "function") vm.notify();
      }
      if (!keepAsDraft && editId) {
        selectedDraftIdsForCombo.delete(String(editId));
      }
      syncDraftComboSelectionWithCatalog(vm?.catalog || []);

      closeModal("modal-new-product");
      const editInput = document.getElementById("prod-edit-id");
      if (editInput) editInput.value = "";
      document.getElementById("prod-title").value = "";
      document.getElementById("prod-cost").value = "";
      document.getElementById("prod-stock").value = "1";
      document.getElementById("prod-img").value = "";
      document.getElementById("prod-desc").value = "";
      const prodTagsAfterCombo = document.getElementById("prod-tags");
      if (prodTagsAfterCombo) prodTagsAfterCombo.value = "";
      document.getElementById("prod-reward-type").value = "FREE_REWARD";
      document.getElementById("prod-price-usd").value = "0";
      document.getElementById("prod-max-discount-pct").value = "0";
      document.getElementById("prod-max-discount-usd").value = "0";
      document.getElementById("prod-cash-to-pay-usd").value = "0";
      const pill = document.getElementById("prod-commercial-summary-pill");
      if (pill) pill.style.display = "none";
      const pkgTitleInput = document.getElementById("combo-package-title");
      if (pkgTitleInput) pkgTitleInput.value = "";
      clearProductImageUpload();
      deactivateComboBuilder();
      const btnDraft = document.getElementById("btn-save-product-draft");
      if (btnDraft) btnDraft.style.display = "none";
      showToast(keepAsDraft ? "✓ Borrador guardado." : (editId ? "✓ Combo flexible actualizado con éxito en el catálogo." : "✓ Combo flexible registrado con éxito en el catálogo."), "success");
    } catch (err) {
      showToast("❌ " + err.message, "error");
    }
    return;
  }

  if (!title) {
    showToast("⚠️ El nombre del producto es obligatorio.", "error");
    return;
  }

  if (activeProductMode === "INCOMING") {
    const incomingFieldChecks = [
      [document.getElementById("calc-incoming-price-usd"), "El precio de lista ($ USD)"],
      [document.getElementById("calc-incoming-price-nio"), "El precio de lista (C$ NIO)"],
      [document.getElementById("calc-incoming-discount-val"), "El descuento de preventa"]
    ];
    for (const [el, label] of incomingFieldChecks) {
      const chk = validateNonNegativeField(el, label, { allowEmpty: true });
      if (!chk.ok) {
        showToast(chk.error, "error");
        return;
      }
    }
    const calc = recalculateIncomingPresale();
    if (calc.regularPrice <= 0) {
      showToast("⚠️ Ingresa un precio regular de lista mayor a $0 USD.", "error");
      return;
    }
    if (!calc.arrivalDatetime) {
      showToast("⚠️ Ingresa la fecha y hora estimada de llegada del producto.", "error");
      return;
    }
    const targetDate = new Date(calc.arrivalDatetime);
    if (isNaN(targetDate.getTime())) {
      showToast("⚠️ Fecha de llegada inválida.", "error");
      return;
    }

    const validIncomingPoints = !costCheck.empty ? Math.round(costCheck.value) : 0;
    const extraWpDiscountUsd = validIncomingPoints > 0
      ? Math.min(calc.presalePrice, Number((validIncomingPoints / 50).toFixed(2)))
      : 0;
    const minCashWithWpUsd = Math.max(0, Number((calc.presalePrice - extraWpDiscountUsd).toFixed(2)));
    const extraWpPct = calc.presalePrice > 0 ? Math.round((extraWpDiscountUsd / calc.presalePrice) * 100) : 0;

    try {
      const reward = new RewardModel({
        id: editId || ("REW-" + Math.random().toString(36).substring(2, 8).toUpperCase()),
        title,
        status: keepAsDraft ? "PENDING_APPROVAL" : "INCOMING",
        isDraft: keepAsDraft,
        hasSelectedMold: keepAsDraft ? Boolean(currentEditingDraftMeta?.hasSelectedMold) : (images.length > 0 || Boolean(currentEditingDraftMeta?.hasSelectedMold)),
        brand: currentEditingDraftMeta?.brand || "",
        detectedBrand: currentEditingDraftMeta?.detectedBrand || "",
        variant: currentEditingDraftMeta?.variant || "",
        ...(currentEditingDraftMeta?.brandVerified !== undefined ? { brandVerified: Boolean(currentEditingDraftMeta.brandVerified) } : {}),
        draftSource: currentEditingDraftMeta?.draftSource || "",
        sourceUrl: currentEditingDraftMeta?.sourceUrl || "",
        sourcePriceUsd: Number(currentEditingDraftMeta?.sourcePriceUsd || 0),
        sourcePriceNio: Number(currentEditingDraftMeta?.sourcePriceNio || 0),
        purchasePriceUsd: resolvedPurchasePriceUsd,
        syncSource: currentEditingDraftMeta?.syncSource || "",
        isIncoming: true,
        rewardType: "INCOMING",
        priceUsd: calc.regularPrice,
        priceNio: calc.regularPriceNio || Math.round(calc.regularPrice * 37.0),
        presaleDiscountType: calc.discountType,
        presaleDiscountValue: calc.discountVal,
        presaleDiscountUsd: calc.discountUsd,
        presalePriceUsd: calc.presalePrice,
        estimatedArrival: targetDate.toISOString(),
        pointsCost: validIncomingPoints,
        maxDiscountPct: extraWpPct,
        maxDiscountUsd: extraWpDiscountUsd,
        cashToPayUsd: minCashWithWpUsd,
        stock,
        imageUrl,
        images,
        description,
        seoTags,
        tags: seoTags,
        ...(extrasList.length > 0 ? { extrasList } : {})
      });

      await FirestoreService.saveReward(reward.toJSON());
      currentEditingDraftMeta = null;
      if (vm && typeof vm.refreshData === "function") {
        await vm.refreshData({ force: true });
        if (typeof vm.notify === "function") vm.notify();
      }
      if (!keepAsDraft && editId) {
        selectedDraftIdsForCombo.delete(String(editId));
      }
      syncDraftComboSelectionWithCatalog(vm?.catalog || []);

      closeModal("modal-new-product");
      const editInput = document.getElementById("prod-edit-id");
      if (editInput) editInput.value = "";
      document.getElementById("prod-title").value = "";
      document.getElementById("prod-cost").value = "";
      document.getElementById("prod-stock").value = "1";
      document.getElementById("prod-img").value = "";
      document.getElementById("prod-desc").value = "";
      const prodTagsAfterInc = document.getElementById("prod-tags");
      if (prodTagsAfterInc) prodTagsAfterInc.value = "";
      document.getElementById("prod-reward-type").value = "FREE_REWARD";
      document.getElementById("prod-price-usd").value = "0";
      const prodPriceNioHidden = document.getElementById("prod-price-nio");
      if (prodPriceNioHidden) prodPriceNioHidden.value = "0";
      const incNioInput = document.getElementById("calc-incoming-price-nio");
      if (incNioInput) incNioInput.value = "1850";
      document.getElementById("prod-max-discount-pct").value = "0";
      document.getElementById("prod-max-discount-usd").value = "0";
      document.getElementById("prod-cash-to-pay-usd").value = "0";
      const isIncInput = document.getElementById("prod-is-incoming");
      if (isIncInput) isIncInput.value = "false";
      const dtInput = document.getElementById("calc-incoming-arrival-datetime");
      if (dtInput) dtInput.value = "";
      const pill = document.getElementById("prod-commercial-summary-pill");
      if (pill) pill.style.display = "none";
      clearProductImageUpload();
      const btnDraft = document.getElementById("btn-save-product-draft");
      if (btnDraft) btnDraft.style.display = "none";
      showToast(keepAsDraft ? "✓ Borrador guardado." : (editId ? "✓ Producto en preventa actualizado con éxito." : "✓ Producto en preventa registrado con éxito en el catálogo."), "success");
    } catch (err) {
      showToast("❌ " + err.message, "error");
    }
    return;
  }

  // Modos estándar FREE_REWARD y PARTIAL_DISCOUNT
  let rewardType = activeProductMode === "PARTIAL_DISCOUNT" ? "PARTIAL_DISCOUNT" : "FREE_REWARD";
  let priceUsd = 0;
  let priceNio = 0;
  let maxDiscountPct = 0;
  let maxDiscountUsd = 0;
  let cashToPayUsd = 0;

  if (rewardType === "PARTIAL_DISCOUNT") {
    const partialFieldChecks = [
      [document.getElementById("calc-sale-prod-price-usd"), "El precio de venta ($ USD)"],
      [document.getElementById("calc-sale-prod-price-nio"), "El precio de venta (C$ NIO)"],
      [document.getElementById("calc-sale-prod-discount-pct"), "El tope de descuento (%)"],
      [document.getElementById("calc-sale-prod-cash-usd"), "El monto en caja ($ USD)"],
      [document.getElementById("calc-sale-prod-cash-nio"), "El monto en caja (C$ NIO)"]
    ];
    for (const [el, label] of partialFieldChecks) {
      const chk = validateNonNegativeField(el, label, { allowEmpty: true });
      if (!chk.ok) {
        showToast(chk.error, "error");
        return;
      }
    }
    const calc = recalculateProductDiscount();
    priceUsd = calc.salePrice;
    priceNio = calc.salePriceNio || (parseFloat(document.getElementById("prod-price-nio")?.value) || 0) || Math.round(priceUsd * 37.0);
    maxDiscountPct = calc.discountPct;
    maxDiscountUsd = calc.maxDiscountUsd;
    cashToPayUsd = calc.cashDue;
    pointsCost = calc.requiredPoints;
    const costInput = document.getElementById("prod-cost");
    if (costInput) costInput.value = pointsCost;
  }

  if (!keepAsDraft && rewardType === "PARTIAL_DISCOUNT" && priceUsd <= 0) {
    showToast("⚠️ Ingresa manualmente tu precio de venta antes de publicar.", "warning");
    return;
  }
  if (!keepAsDraft && rewardType === "FREE_REWARD" && (isNaN(pointsCost) || pointsCost <= 0)) {
    showToast("⚠️ Ingresa un costo válido en Wired Points.", "error");
    return;
  }
  if (isNaN(pointsCost) || pointsCost < 0) {
    if (keepAsDraft) {
      pointsCost = 0;
    } else {
      showToast("⚠️ Costo en Wired Points inválido.", "error");
      return;
    }
  }

  try {
    const rewardPayload = {
      title,
      rewardType,
      priceUsd,
      priceNio: priceNio || (parseFloat(document.getElementById("prod-price-nio")?.value) || 0) || Math.round(priceUsd * 37.0),
      maxDiscountPct,
      maxDiscountUsd,
      cashToPayUsd,
      pointsCost,
      stock,
      status: keepAsDraft ? "PENDING_APPROVAL" : (stock > 0 ? "ACTIVE" : "SOLD_OUT"),
      isDraft: keepAsDraft,
      hasSelectedMold: keepAsDraft ? Boolean(currentEditingDraftMeta?.hasSelectedMold) : (images.length > 0 || Boolean(currentEditingDraftMeta?.hasSelectedMold)),
      brand: currentEditingDraftMeta?.brand || "",
      detectedBrand: currentEditingDraftMeta?.detectedBrand || "",
      variant: currentEditingDraftMeta?.variant || "",
      ...(currentEditingDraftMeta?.brandVerified !== undefined ? { brandVerified: Boolean(currentEditingDraftMeta.brandVerified) } : {}),
      draftSource: currentEditingDraftMeta?.draftSource || "",
      sourceUrl: currentEditingDraftMeta?.sourceUrl || "",
      sourcePriceUsd: Number(currentEditingDraftMeta?.sourcePriceUsd || 0),
      sourcePriceNio: Number(currentEditingDraftMeta?.sourcePriceNio || 0),
      purchasePriceUsd: resolvedPurchasePriceUsd,
      syncSource: currentEditingDraftMeta?.syncSource || "",
      imageUrl,
      images,
      description,
      seoTags,
      tags: seoTags,
      ...(extrasList.length > 0 ? { extrasList } : {}),
      ...(currentEditingDraftMeta?.rawDescription ? { rawDescription: currentEditingDraftMeta.rawDescription } : {})
    };
    if (editId) {
      rewardPayload.id = editId;
    }

    await vm.addReward(rewardPayload);
    currentEditingDraftMeta = null;
    if (!keepAsDraft && editId) {
      selectedDraftIdsForCombo.delete(String(editId));
    }
    syncDraftComboSelectionWithCatalog(vm?.catalog || []);
    closeModal("modal-new-product");
    const editInput = document.getElementById("prod-edit-id");
    if (editInput) editInput.value = "";
    document.getElementById("prod-title").value = "";
    document.getElementById("prod-cost").value = "";
    document.getElementById("prod-stock").value = "1";
    document.getElementById("prod-img").value = "";
    document.getElementById("prod-desc").value = "";
    const prodTagsAfterStd = document.getElementById("prod-tags");
    if (prodTagsAfterStd) prodTagsAfterStd.value = "";
    document.getElementById("prod-reward-type").value = "FREE_REWARD";
    document.getElementById("prod-price-usd").value = "0";
    const prodPriceNioHidden = document.getElementById("prod-price-nio");
    if (prodPriceNioHidden) prodPriceNioHidden.value = "0";
    const saleNioInput = document.getElementById("calc-sale-prod-price-nio");
    if (saleNioInput) saleNioInput.value = "1480";
    document.getElementById("prod-max-discount-pct").value = "0";
    document.getElementById("prod-max-discount-usd").value = "0";
    document.getElementById("prod-cash-to-pay-usd").value = "0";
    const pill = document.getElementById("prod-commercial-summary-pill");
    if (pill) pill.style.display = "none";
    clearProductImageUpload();
    const btnDraft = document.getElementById("btn-save-product-draft");
    if (btnDraft) btnDraft.style.display = "none";
    showToast(keepAsDraft ? "✓ Borrador guardado." : (editId ? "✓ Producto actualizado con éxito en el catálogo." : "✓ Producto registrado con éxito en el catálogo."), "success");
  } catch (err) {
    showToast("❌ " + err.message, "error");
  }
}

export const saveNewProduct = saveProductAdmin;

export function openReleaseIncomingModal(rewardId) {
  bindNonNegativeNumericGuards();
  const product = (vm?.catalog || []).find(p => p.id === rewardId);
  const targetIdEl = document.getElementById("release-incoming-target-id");
  const titleEl = document.getElementById("release-incoming-product-title");
  const idEl = document.getElementById("release-incoming-product-id");
  const etaBadgeEl = document.getElementById("release-incoming-eta-badge");
  const imgEl = document.getElementById("release-incoming-product-img");
  const presalePriceEl = document.getElementById("release-incoming-presale-price");
  const regularPriceEl = document.getElementById("release-incoming-regular-price");
  const stockInput = document.getElementById("release-incoming-stock-input");
  const priceInput = document.getElementById("release-incoming-price-input");
  const nioHintEl = document.getElementById("release-incoming-price-nio-hint");

  if (targetIdEl) targetIdEl.value = rewardId;
  if (titleEl) titleEl.textContent = product?.title || rewardId;
  if (idEl) idEl.textContent = rewardId;

  if (etaBadgeEl) {
    if (product?.estimatedArrival) {
      try {
        const d = new Date(product.estimatedArrival);
        etaBadgeEl.textContent = `⏱️ Llegada: ${d.toLocaleDateString("es-NI", { month: "short", day: "numeric", year: "numeric" })}`;
      } catch (e) {
        etaBadgeEl.textContent = `⏱️ Llegada: ${product.estimatedArrival}`;
      }
      etaBadgeEl.style.display = "inline-block";
    } else {
      etaBadgeEl.style.display = "none";
    }
  }

  const cover = product ? (typeof product.getImages === "function" ? product.getImages()[0] : (product.imageUrl || "")) : "";
  if (imgEl) {
    if (cover) {
      imgEl.src = cover;
      imgEl.style.display = "block";
    } else {
      imgEl.style.display = "none";
    }
  }

  const presaleUsd = product?.presalePriceUsd != null ? Number(product.presalePriceUsd) : Number(product?.priceUsd || 0);
  const regUsd = Number(product?.priceUsd || 0);
  const presaleNio = Math.round(presaleUsd * 37.0);
  const regNio = Math.round(regUsd * 37.0);

  if (presalePriceEl) {
    presalePriceEl.textContent = `$${presaleUsd.toFixed(2)} USD (C$ ${presaleNio.toLocaleString()} NIO)`;
  }
  if (regularPriceEl) {
    regularPriceEl.textContent = `$${regUsd.toFixed(2)} USD (C$ ${regNio.toLocaleString()} NIO)`;
  }

  if (stockInput) {
    stockInput.value = Math.max(1, product?.stock || 1);
  }
  if (priceInput) {
    priceInput.value = regUsd.toFixed(2);
  }
  if (nioHintEl) {
    nioHintEl.textContent = `≈ C$ ${regNio.toLocaleString()} NIO`;
  }

  const modal = document.getElementById("modal-release-incoming");
  if (modal) {
    modal.style.display = "flex";
    if (typeof window.syncModalScrollLock === "function") window.syncModalScrollLock();
  }
}

export function adjustReleaseIncomingStock(delta) {
  const stockInput = document.getElementById("release-incoming-stock-input");
  if (!stockInput) return;
  const current = parseInt(stockInput.value, 10) || 1;
  stockInput.value = Math.max(1, current + delta);
}

export function updateReleaseIncomingNioHint() {
  const priceInput = document.getElementById("release-incoming-price-input");
  const nioHintEl = document.getElementById("release-incoming-price-nio-hint");
  if (!priceInput || !nioHintEl) return;
  const valUsd = parseFloat(priceInput.value) || 0;
  const valNio = Math.round(valUsd * 37.0);
  nioHintEl.textContent = `≈ C$ ${valNio.toLocaleString()} NIO`;
}

export async function executeConfirmReleaseIncoming() {
  const rewardId = document.getElementById("release-incoming-target-id")?.value;
  if (!rewardId) return;

  const stockInput = document.getElementById("release-incoming-stock-input");
  const priceInput = document.getElementById("release-incoming-price-input");
  const stockCheck = validateNonNegativeField(stockInput, "El stock recibido", { allowEmpty: false, mustBePositive: true });
  if (!stockCheck.ok) {
    showToast(stockCheck.error, "error");
    return;
  }
  const priceCheck = validateNonNegativeField(priceInput, "El precio general ($ USD)", { allowEmpty: false });
  if (!priceCheck.ok) {
    showToast(priceCheck.error, "error");
    return;
  }
  const finalStock = Math.floor(stockCheck.value);
  const finalPriceUsd = Number(priceCheck.value.toFixed(2));
  const finalPriceNio = Math.round(finalPriceUsd * 37.0);

  const confirmBtn = document.getElementById("btn-confirm-release-incoming");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "⚡ DESEMBARCANDO...";
  }

  try {
    const product = (vm?.catalog || []).find(p => p.id === rewardId);
    const title = product?.title || rewardId;
    const raw = await FirestoreService.getReward(rewardId);
    const reward = raw ? new RewardModel(raw) : (product ? new RewardModel(product) : null);
    if (!reward) throw new Error("Producto no encontrado.");

    reward.status = "ACTIVE";
    reward.isIncomingFlag = false;
    reward.stock = finalStock;
    reward.priceUsd = finalPriceUsd;
    reward.priceNio = finalPriceNio;
    reward.cashToPayUsd = finalPriceUsd;
    reward.maxDiscountPct = 0;
    reward.maxDiscountUsd = 0;
    reward.pointsCost = 0;
    reward.rewardType = "PARTIAL_DISCOUNT";
    reward.estimatedArrival = null;
    reward.updatedAt = new Date().toISOString();

    await FirestoreService.saveReward(reward.toJSON());
    if (vm && typeof vm.refreshData === "function") {
      await vm.refreshData({ force: true });
    }
    if (typeof closeModal === "function") {
      closeModal("modal-release-incoming");
    } else if (typeof window.closeModal === "function") {
      window.closeModal("modal-release-incoming");
    }
    showToast(`✓ "${title}" desembarcado con éxito. ${finalStock} un. en venta activa.`, "success");
  } catch (err) {
    showToast("❌ Error al desembarcar producto: " + err.message, "error");
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "⚡ SÍ, DESEMBARCAR PRODUCTO";
    }
  }
}

export function handleAdminReleaseIncoming(rewardId) {
  const modal = document.getElementById("modal-release-incoming");
  if (modal) {
    openReleaseIncomingModal(rewardId);
    return;
  }
  const product = (vm?.catalog || []).find(p => p.id === rewardId);
  const title = product?.title || rewardId;
  if (!confirm(`¿Desembarcar "${title}" y pasarlo a disponible de inmediato?\n\nEl producto dejará el estado En Camino y pasará a venta general activa.`)) {
    return;
  }
  FirestoreService.getReward(rewardId).then(async raw => {
    const reward = raw ? new RewardModel(raw) : (product ? new RewardModel(product) : null);
    if (!reward) throw new Error("Producto no encontrado.");
    reward.status = "ACTIVE";
    reward.isIncomingFlag = false;
    reward.rewardType = "PARTIAL_DISCOUNT";
    reward.cashToPayUsd = reward.priceUsd;
    reward.maxDiscountPct = 0;
    reward.maxDiscountUsd = 0;
    reward.pointsCost = 0;
    reward.updatedAt = new Date().toISOString();
    await FirestoreService.saveReward(reward.toJSON());
    if (vm && typeof vm.refreshData === "function") await vm.refreshData({ force: true });
    showToast(`✓ "${title}" ha sido desembarcado y ya está disponible en venta general.`, "success");
  }).catch(err => {
    showToast("❌ Error al desembarcar producto: " + err.message, "error");
  });
}

export async function removeProductAdmin(id) {
  const ok = confirm("¿Estás seguro de eliminar este producto del catálogo?");
  if (!ok) return;
  showToast("Eliminando producto del catálogo...", "info");
  try {
    await vm.deleteReward(id);
    if (id) selectedDraftIdsForCombo.delete(String(id));
    syncDraftComboSelectionWithCatalog(vm?.catalog || []);
    showToast("Producto eliminado del catálogo", "info");
  } catch (err) {
    showToast("❌ Error al eliminar producto: " + err.message, "error");
  }
}

export function openMarkProductSoldModal(rewardId, title) {
  const product = (vm?.catalog || []).find(p => p.id === rewardId);
  const targetIdEl = document.getElementById("mark-sold-target-id");
  const titleEl = document.getElementById("mark-sold-product-title");
  const idEl = document.getElementById("mark-sold-product-id");
  const priceEl = document.getElementById("mark-sold-product-price");
  const pointsEl = document.getElementById("mark-sold-product-points");
  const stockEl = document.getElementById("mark-sold-product-stock");
  const imgEl = document.getElementById("mark-sold-product-img");

  if (targetIdEl) targetIdEl.value = rewardId;
  if (titleEl) titleEl.textContent = title || product?.title || rewardId;
  if (idEl) idEl.textContent = rewardId;

  const priceUsd = Number(product?.priceUsd || 0);
  const priceNio = product?.priceNio || Math.round(priceUsd * 37);
  const pointsCost = Number(product?.pointsCost || 0);
  const maxPct = Number(product?.maxDiscountPct || 0);
  const isCombo = product?.rewardType === "COMBO";
  const isIncoming = typeof product?.isIncoming === "function" ? product.isIncoming() : (product?.status === "INCOMING");
  const isFlat = !isCombo && !isIncoming && priceUsd > 0 && (maxPct === 0 || pointsCost === 0);

  if (priceEl) {
    if (priceUsd > 0) {
      priceEl.textContent = `$${priceUsd.toFixed(2)} USD (C$ ${priceNio.toLocaleString()} NIO)`;
    } else {
      priceEl.textContent = `Gratis (100% Puntos)`;
    }
  }

  if (pointsEl) {
    if (isFlat) {
      pointsEl.textContent = `🛒 Precio Plano Oficial (Sin puntos)`;
      pointsEl.style.color = "#334155";
    } else if (maxPct > 0 || pointsCost > 0) {
      pointsEl.textContent = `🏷️ Descuento hasta ${maxPct}% (${pointsCost.toLocaleString()} WP)`;
      pointsEl.style.color = "#b45309";
    } else {
      pointsEl.textContent = `🎁 ${pointsCost.toLocaleString()} WP (100% Canje)`;
      pointsEl.style.color = "#047857";
    }
  }

  if (stockEl) stockEl.textContent = `${product?.stock || 0} un.`;

  const cover = product ? (typeof product.getImages === "function" ? product.getImages()[0] : (product.imageUrl || "")) : "";
  if (imgEl) {
    if (cover) {
      imgEl.src = cover;
      imgEl.style.display = "block";
    } else {
      imgEl.style.display = "none";
    }
  }

  const modal = document.getElementById("modal-mark-product-sold");
  if (modal) modal.style.display = "flex";
}

export async function executeConfirmMarkSold() {
  const id = document.getElementById("mark-sold-target-id")?.value;
  if (!id) return;
  closeModal("modal-mark-product-sold");
  try {
    const res = await vm.markRewardSoldOut(id, "VENTA_EXTERNA");
    showToast(`✓ "${res?.title || id}" marcado como vendido.`, "success");
  } catch (err) {
    showToast("❌ Error al marcar producto: " + err.message, "error");
  }
}

export function handleAdminMarkSold(rewardId, title) {
  const modal = document.getElementById("modal-mark-product-sold");
  if (modal) {
    openMarkProductSoldModal(rewardId, title);
    return;
  }
  const cleanTitle = title || rewardId;
  if (confirm(`¿Marcar "${cleanTitle}" como vendido externamente (Stock a 0)?\n\nEl producto se marcará como VENDIDO y desaparecerá del catálogo de clientes en 12 horas.`)) {
    vm.markRewardSoldOut(rewardId, "VENTA_EXTERNA").then(() => {
      showToast(`✓ "${cleanTitle}" marcado como vendido.`, "success");
    }).catch(err => {
      showToast("❌ Error al marcar producto: " + err.message, "error");
    });
  }
}

export async function handleAdminDecrementStock(rewardId, title) {
  try {
    await vm.decrementRewardStock(rewardId, 1);
    showToast(`✓ Se restó 1 unidad de "${title || rewardId}".`, "info");
  } catch (err) {
    showToast("❌ " + err.message, "error");
  }
}

export async function handleAdminRestock(rewardId, qty = 1, title = "") {
  try {
    const amount = Number(qty) || 1;
    await vm.restockReward(rewardId, amount);
    showToast(`✓ Se repuso stock (+${amount}) para "${title || rewardId}".`, "success");
  } catch (err) {
    showToast("❌ Error al reponer stock: " + err.message, "error");
  }
}

// [MODULARIZADO]: Impresión de pliegos 4x1, papel personalizado y QR individual migrados a js/views/AdminPrintSheetView.js

let selectedTokenForActions = null;

export function openTokenActionsModal(tokenCode) {
  const token = (vm.tokens || []).find(t => t.tokenCode === tokenCode);
  if (!token) return;
  selectedTokenForActions = token;

  const modal = document.getElementById("modal-token-actions");
  if (!modal) return;

  const titleEl = document.getElementById("token-actions-title");
  const codeEl = document.getElementById("token-actions-code");
  const pinEl = document.getElementById("token-actions-pin-badge");
  const statusRow = document.getElementById("token-actions-status-row");
  const btnAssign = document.getElementById("btn-token-opt-assign");

  if (titleEl) titleEl.textContent = `Factura #MD-2026-${token.invoiceFolio}`;
  if (codeEl) codeEl.textContent = token.tokenCode;
  if (pinEl) pinEl.textContent = `PIN: ${token.securityPin || "••••"}`;

  if (statusRow) {
    let claimedNotice = '';
    if (token.isClaimed()) {
      const uList = (vm && vm.users) ? vm.users : [];
      const clUser = uList.find(u => u.uid === (token.claimedBy || token.claimed_by));
      const clName = clUser ? (clUser.displayName || clUser.phone) : (token.claimedBy || token.claimed_by || "Cliente");
      claimedNotice = `<div style="margin-top: 5px;"><span class="badge-navi" style="font-size: 0.72rem; padding: 2px 7px; background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5;">👤 Reclamada por: <strong>${clName}</strong></span></div>`;
    }
    statusRow.innerHTML = `
      <div style="display: flex; gap: 4px; flex-wrap: wrap;">
        <span class="badge-navi" style="font-size: 0.72rem; padding: 2px 7px;">
          ${token.pointsValue > 0 ? `⚡ ${token.pointsValue} WP` : '⏳ Sin Asignar (0 WP)'}
        </span>
        <span class="badge-navi" style="font-size: 0.72rem; padding: 2px 7px;">
          ${token.isClaimed() ? '✔ RECLAMADO' : (token.isActive() ? '● SIN RECLAMAR' : '⏳ EN ESPERA DE VALOR')}
        </span>
      </div>
      ${claimedNotice}
    `;
  }

  const pointsGroup = document.getElementById("token-actions-points-group");
  if (pointsGroup) {
    pointsGroup.style.display = token.isClaimed() ? "none" : "block";
  }

  const btnClaimCust = document.getElementById("btn-token-opt-claim-customer");
  if (btnClaimCust) {
    btnClaimCust.style.display = token.isClaimed() ? "none" : "inline-flex";
  }

  if (btnAssign) {
    if (token.isClaimed()) {
      btnAssign.style.display = "none";
    } else {
      btnAssign.style.display = "inline-flex";
      const isPending = token.isPendingAssignment();
      btnAssign.innerHTML = `
        <span style="font-size: 1.15rem; margin-right: 2px;">⚡</span>
        <span style="display: flex; flex-direction: column; text-align: left;">
          <strong style="line-height: 1.2;">${isPending ? 'Cargar Puntos WP' : 'Modificar Puntos'}</strong>
          <small style="font-size: 0.68rem; opacity: 0.85; font-weight: normal; margin-top: 2px;">${isPending ? 'Caja / Mostrador' : `${token.pointsValue} WP asignados`}</small>
        </span>
      `;
    }
  }

  const btnViewInvoice = document.getElementById("btn-token-opt-view-invoice");
  const btnViewLabel = document.getElementById("btn-token-opt-view-invoice-label");
  const btnEditInvoice = document.getElementById("btn-token-opt-edit-invoice");
  const hasInvData = !!(token.invoiceData && token.invoiceData.items && token.invoiceData.items.length > 0);
  if (btnViewInvoice) {
    btnViewInvoice.style.display = "inline-flex";
    if (btnViewLabel) btnViewLabel.textContent = hasInvData ? "Ver Factura Digital (Datos Guardados)" : "Generar Factura Digital (Pág. Completa)";
  }
  if (btnEditInvoice) {
    btnEditInvoice.style.display = hasInvData ? "inline-flex" : "none";
  }

  const deleteLabel = document.getElementById("btn-token-opt-delete-label");
  if (deleteLabel) {
    deleteLabel.textContent = `Eliminar Factura #MD-2026-${token.invoiceFolio} (Liberar Folio)`;
  }

  modal.style.display = "flex";
}

export function executeTokenOptAssign() {
  closeModal("modal-token-actions");
  if (selectedTokenForActions) {
    promptAssignPoints(selectedTokenForActions.tokenCode, selectedTokenForActions.invoiceFolio);
  }
}

export function executeTokenOptClaimCustomer() {
  closeModal("modal-token-actions");
  if (selectedTokenForActions) {
    openAdminClaimCustomerModal(selectedTokenForActions.tokenCode || selectedTokenForActions.token_code);
  }
}

let activeClaimToken = null;

export async function openAdminClaimCustomerModal(tokenCode) {
  if (!tokenCode && selectedTokenForActions) {
    tokenCode = selectedTokenForActions.tokenCode || selectedTokenForActions.token_code;
  }
  const tokens = (vm && vm.tokens) ? vm.tokens : [];
  let token = tokens.find(t => (t.tokenCode === tokenCode || t.token_code === tokenCode));
  if (!token && tokenCode && vm && typeof vm.verifyToken === "function") {
    token = await vm.verifyToken(tokenCode);
  }
  if (!token) {
    showToast("⚠️ Factura no encontrada.", "error");
    return;
  }
  activeClaimToken = token;

  const modal = document.getElementById("modal-admin-claim-customer");
  if (!modal) return;

  const folioStr = String(token.invoiceFolio || token.invoice_folio || "0000").padStart(4, "0");
  const folioBadge = document.getElementById("admin-claim-folio-badge");
  const codeBadge = document.getElementById("admin-claim-code-badge");
  const pinBadge = document.getElementById("admin-claim-pin-badge");
  const pointsInput = document.getElementById("admin-claim-points-input");
  const statusNote = document.getElementById("admin-claim-status-note");

  if (folioBadge) folioBadge.textContent = `#MD-2026-${folioStr}`;
  if (codeBadge) codeBadge.textContent = token.tokenCode || token.token_code || "";
  if (pinBadge) pinBadge.textContent = `PIN: ${token.securityPin || token.security_pin || "••••"}`;

  const currentPts = Number(token.pointsValue !== undefined ? token.pointsValue : (token.points_value || 0));
  if (pointsInput) {
    pointsInput.value = currentPts > 0 ? currentPts : "";
    pointsInput.placeholder = currentPts > 0 ? currentPts : "Ej. 50";
  }

  if (statusNote) {
    if (currentPts > 0) {
      statusNote.innerHTML = `<span style="color:#059669; font-weight:700;">⚡ Factura activa con ${currentPts} WP listos para transferir</span>`;
    } else {
      statusNote.innerHTML = `<span style="color:#d97706; font-weight:700;">⚠️ Factura sin puntos asignados (0 WP). Define los puntos a transferir al cliente.</span>`;
    }
  }

  const searchInput = document.getElementById("admin-claim-user-search");
  if (searchInput) searchInput.value = "";

  populateAdminClaimUsersList("");
  onAdminClaimUserSelectChange();

  modal.style.display = "flex";
}

export function populateAdminClaimUsersList(filterText = "") {
  const select = document.getElementById("admin-claim-user-select");
  const cardList = document.getElementById("admin-claim-user-card-list");
  const countBadge = document.getElementById("admin-claim-users-count");

  const query = (filterText || "").trim().toLowerCase();
  let users = (vm && vm.users) ? [...vm.users] : [];
  if (users.length === 0 && typeof FirestoreService !== "undefined" && FirestoreService.getAllUsers) {
    users = FirestoreService.getAllUsers();
  }

  users.sort((a, b) => (a.displayName || "").localeCompare(b.displayName || ""));

  let optionsHtml = `<option value="">-- Selecciona un cliente registrado (${users.length} disponibles) --</option>`;
  let cardsHtml = "";
  let matchedCount = 0;

  const currentSelectedUid = select ? select.value : "";

  users.forEach(u => {
    const name = u.displayName || u.display_name || "Socio";
    const phone = u.phone || "";
    const memberCode = u.memberCode || u.member_code || "";
    const pts = Number(u.wiredPoints !== undefined ? u.wiredPoints : (u.wired_points || 0));

    if (query) {
      const match = name.toLowerCase().includes(query) ||
                    phone.toLowerCase().includes(query) ||
                    memberCode.toLowerCase().includes(query) ||
                    (u.uid && u.uid.toLowerCase().includes(query));
      if (!match) return;
    }

    matchedCount++;
    const isSelected = (u.uid === currentSelectedUid);

    optionsHtml += `<option value="${u.uid}">
      ${name} ${phone ? `(📞 ${phone})` : ''} — Saldo: ${pts} WP [${memberCode || u.uid}]
    </option>`;

    // Initials for avatar
    const parts = name.trim().split(/\s+/);
    const initials = parts.length > 1
      ? (parts[0][0] + parts[1][0]).toUpperCase()
      : name.slice(0, 2).toUpperCase();

    const safeName = String(name).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const safePhone = phone ? `+505 ${phone}` : 'Sin teléfono';
    const safeCode = memberCode || (u.uid ? u.uid.slice(0, 8) : 'SOCIO');

    cardsHtml += `
      <div class="admin-claim-user-card ${isSelected ? 'selected' : ''}" data-uid="${u.uid}" onclick="selectAdminClaimUser('${u.uid}')">
        <div class="admin-claim-user-avatar">${initials}</div>
        <div class="admin-claim-user-info">
          <div class="admin-claim-user-name-row">
            <span class="admin-claim-user-name">${safeName}</span>
            <span class="admin-claim-user-code">${safeCode}</span>
          </div>
          <div class="admin-claim-user-meta-row">
            <span class="admin-claim-user-phone">📞 ${safePhone}</span>
            <span class="admin-claim-user-badge-pts">${pts.toLocaleString()} WP</span>
          </div>
        </div>
        <div class="admin-claim-user-check">
          <span>✓</span>
        </div>
      </div>
    `;
  });

  if (select) {
    select.innerHTML = optionsHtml;
    if (currentSelectedUid) {
      select.value = currentSelectedUid;
    }
  }

  if (countBadge) {
    countBadge.textContent = `${matchedCount} disponible${matchedCount === 1 ? '' : 's'}`;
  }

  if (cardList) {
    if (matchedCount === 0) {
      cardList.innerHTML = `
        <div style="text-align: center; padding: 1.5rem 0.5rem; color: #64748b; font-size: 0.8rem; font-family: var(--font-mono);">
          <span>🔍 No se encontraron socios que coincidan con la búsqueda.</span>
        </div>
      `;
    } else {
      cardList.innerHTML = cardsHtml;
    }
  }
}

export function selectAdminClaimUser(uid) {
  const select = document.getElementById("admin-claim-user-select");
  if (select) {
    select.value = uid;
  }
  onAdminClaimUserSelectChange();
}

export function setAdminClaimPointsPreset(val, isIncrement = false) {
  const pointsInput = document.getElementById("admin-claim-points-input");
  if (!pointsInput) return;
  let curr = parseInt(pointsInput.value, 10) || 0;
  if (isIncrement) {
    curr += val;
  } else {
    curr = val;
  }
  if (curr < 1) curr = 1;
  pointsInput.value = curr;
  onAdminClaimPointsChange();
}

export function toggleAdminClaimSelectMode() {
  const select = document.getElementById("admin-claim-user-select");
  const cardList = document.getElementById("admin-claim-user-card-list");
  const toggleBtn = document.getElementById("admin-claim-toggle-mode-btn");
  if (!select || !cardList) return;
  const isSelectHidden = select.style.display === "none";
  if (isSelectHidden) {
    select.style.display = "block";
    cardList.style.display = "none";
    if (toggleBtn) toggleBtn.textContent = "Ver tarjetas";
  } else {
    select.style.display = "none";
    cardList.style.display = "flex";
    if (toggleBtn) toggleBtn.textContent = "Ver desplegable";
  }
}

export function onAdminClaimUserSearchInput(evt) {
  const val = evt && evt.target ? evt.target.value : (document.getElementById("admin-claim-user-search")?.value || "");
  populateAdminClaimUsersList(val);
  onAdminClaimUserSelectChange();
}

export function onAdminClaimPointsChange() {
  onAdminClaimUserSelectChange();
}

export function onAdminClaimUserSelectChange() {
  const select = document.getElementById("admin-claim-user-select");
  const preview = document.getElementById("admin-claim-customer-preview");
  const nameEl = document.getElementById("admin-claim-preview-name");
  const phoneEl = document.getElementById("admin-claim-preview-phone");
  const currPtsEl = document.getElementById("admin-claim-preview-current-pts");
  const addPtsEl = document.getElementById("admin-claim-preview-add-pts");
  const newPtsEl = document.getElementById("admin-claim-preview-new-pts");
  const btnConfirm = document.getElementById("btn-confirm-admin-claim");

  const selectedUid = select ? select.value : "";

  // Highlight card in visual list if present
  const allCards = document.querySelectorAll("#admin-claim-user-card-list .admin-claim-user-card");
  allCards.forEach(c => {
    if (c.getAttribute("data-uid") === selectedUid) {
      c.classList.add("selected");
    } else {
      c.classList.remove("selected");
    }
  });

  if (!select || !selectedUid) {
    if (preview) preview.style.display = "none";
    if (btnConfirm) btnConfirm.disabled = true;
    return;
  }

  let users = (vm && vm.users) ? vm.users : [];
  if (users.length === 0 && typeof FirestoreService !== "undefined" && FirestoreService.getAllUsers) {
    users = FirestoreService.getAllUsers();
  }
  const user = users.find(u => u.uid === selectedUid);
  if (!user) {
    if (preview) preview.style.display = "none";
    if (btnConfirm) btnConfirm.disabled = true;
    return;
  }

  const pointsInput = document.getElementById("admin-claim-points-input");
  const ptsToAdd = Math.max(0, parseInt(pointsInput?.value, 10) || 0);
  const currentPts = Number(user.wiredPoints !== undefined ? user.wiredPoints : (user.wired_points || 0));
  const resultingPts = currentPts + ptsToAdd;

  if (nameEl) nameEl.textContent = user.displayName || user.display_name || "Socio";
  if (phoneEl) phoneEl.textContent = user.phone ? `📞 +505 ${user.phone}` : `ID: ${user.uid}`;
  if (currPtsEl) currPtsEl.textContent = `${currentPts.toLocaleString()} WP`;
  if (addPtsEl) addPtsEl.textContent = `+${ptsToAdd.toLocaleString()} WP`;
  if (newPtsEl) newPtsEl.textContent = `${resultingPts.toLocaleString()} WP`;

  if (preview) preview.style.display = "block";
  if (btnConfirm) btnConfirm.disabled = (ptsToAdd <= 0);
}

export async function confirmAdminClaimCustomer() {
  if (!activeClaimToken) {
    showToast("⚠️ No hay ninguna factura seleccionada.", "error");
    return;
  }

  const select = document.getElementById("admin-claim-user-select");
  const selectedUid = select?.value;
  if (!selectedUid) {
    showToast("⚠️ Por favor selecciona un cliente de la lista.", "error");
    return;
  }

  const pointsInput = document.getElementById("admin-claim-points-input");
  const pts = parseInt(pointsInput?.value, 10);
  if (isNaN(pts) || pts <= 0) {
    showToast("⚠️ Ingresa una cantidad de puntos válida mayor a 0.", "error");
    if (pointsInput) pointsInput.focus({ preventScroll: true });
    return;
  }

  const btnConfirm = document.getElementById("btn-confirm-admin-claim");
  const originalBtnHtml = btnConfirm ? btnConfirm.innerHTML : "";
  if (btnConfirm) {
    btnConfirm.disabled = true;
    btnConfirm.innerHTML = `<span>⏳</span> ASIGNANDO PUNTOS...`;
  }

  try {
    const tokenCode = activeClaimToken.tokenCode || activeClaimToken.token_code;
    const res = await vm.claimInvoiceForCustomer(
      tokenCode,
      selectedUid,
      pts,
      "Asignación administrativa de factura física"
    );

    closeModal("modal-admin-claim-customer");
    const targetName = res.user.displayName || res.user.phone || "Cliente";
    const folioStr = String(res.token.invoiceFolio || "0000").padStart(4, "0");
    showToast(`✓ Factura #MD-2026-${folioStr} asignada y reclamada con éxito para ${targetName} (+${res.pointsAdded} WP).`, "success");

    if (typeof renderTokensTable === "function") renderTokensTable(vm.tokens);
    if (typeof renderAdmin === "function") renderAdmin(vm);
  } catch (err) {
    console.error("Error en confirmAdminClaimCustomer:", err);
    showToast("❌ Error al asignar factura: " + err.message, "error");
  } finally {
    if (btnConfirm) {
      btnConfirm.disabled = false;
      btnConfirm.innerHTML = originalBtnHtml;
    }
  }
}

export function executeTokenOptQr() {
  closeModal("modal-token-actions");
  if (selectedTokenForActions) {
    viewSingleTokenQr(selectedTokenForActions.tokenCode, selectedTokenForActions.invoiceFolio, selectedTokenForActions.pointsValue, selectedTokenForActions.securityPin);
  }
}

export function executeTokenOptLainCard() {
  if (!selectedTokenForActions) return;
  const token = selectedTokenForActions;
  const isDigital = Boolean(token.invoiceData) || String(token.batchId || "").startsWith("SINGLE-INV-");
  let idx = 0;
  if (isDigital) {
    const designs = InvoiceTemplateService.getDigitalExclusiveDesignsList() || [];
    const total = designs.length || 20;
    if (token.invoiceData && token.invoiceData.selectedLainDesignIdx !== undefined && token.invoiceData.selectedLainDesignIdx !== null) {
      idx = ((Number(token.invoiceData.selectedLainDesignIdx) | 0) % total + total) % total;
    } else if (token.invoiceFolio) {
      const num = parseInt(String(token.invoiceFolio).replace(/\D/g, ""), 10);
      if (!isNaN(num)) idx = num % total;
    }
    closeModal("modal-token-actions");
    openLainPreviewModal(idx, true);
    return;
  }
  if (token.invoiceFolio) {
    const num = parseInt(String(token.invoiceFolio).replace(/\D/g, ""), 10);
    if (!isNaN(num)) idx = num % 74;
  }
  closeModal("modal-token-actions");
  openLainPreviewModal(idx, false);
}

export function executeTokenOptCopyLink() {
  if (selectedTokenForActions) {
    const code = selectedTokenForActions.tokenCode || selectedTokenForActions.token_code;
    if (!code) { showToast("Código no disponible", "error"); return; }
    const folio = selectedTokenForActions.invoiceFolio || selectedTokenForActions.invoice_folio || selectedTokenForActions.folio || "";
    const pin = selectedTokenForActions.securityPin || selectedTokenForActions.security_pin || "";
    let url = "https://meltydeays-wired-club.vercel.app/?claim=" + encodeURIComponent(code);
    if (folio) url += "&folio=" + encodeURIComponent(folio);
    if (pin && pin !== "----") url += "&pin=" + encodeURIComponent(pin);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => {
        showToast("✓ Enlace de auto-reclamo copiado al portapapeles", "success");
      });
    }
  }
}

export function executeTokenOptTestUrl() {
  if (selectedTokenForActions) {
    const code = selectedTokenForActions.tokenCode || selectedTokenForActions.token_code;
    if (!code) { showToast("Código no disponible", "error"); return; }
    const folio = selectedTokenForActions.invoiceFolio || selectedTokenForActions.invoice_folio || selectedTokenForActions.folio || "";
    const pin = selectedTokenForActions.securityPin || selectedTokenForActions.security_pin || "";
    let url = "https://meltydeays-wired-club.vercel.app/?claim=" + encodeURIComponent(code);
    if (folio) url += "&folio=" + encodeURIComponent(folio);
    if (pin && pin !== "----") url += "&pin=" + encodeURIComponent(pin);
    window.open(url, "_blank");
  }
}

export function executeTokenOptDigitalInvoice() {
  closeModal("modal-token-actions");
  if (selectedTokenForActions) {
    openSingleDigitalInvoiceModal(selectedTokenForActions.tokenCode || selectedTokenForActions.token_code);
  }
}

export function executeTokenOptViewInvoice() {
  if (!selectedTokenForActions) return;
  const token = selectedTokenForActions;
  const hasInvData = !!(token.invoiceData && token.invoiceData.items && token.invoiceData.items.length > 0);
  closeModal("modal-token-actions");
  if (hasInvData) {
    if (!token.invoiceData.tokenCode) token.invoiceData.tokenCode = token.tokenCode || token.token_code;
    if (!token.invoiceData.securityPin) token.invoiceData.securityPin = token.securityPin || token.security_pin;
    if (!token.invoiceData.folio) token.invoiceData.folio = token.invoiceFolio || token.invoice_folio;
    const printDims = getSelectedPaperDimensions ? getSelectedPaperDimensions("preview") : null;
    const docHtml = InvoiceTemplateService.generateSingleDigitalInvoiceDocument(
      token.invoiceData,
      printDims,
      false,
      token.invoiceData.selectedLainDesignIdx
    );
    const w = window.open("", "_blank");
    if (w) { w.document.open(); w.document.write(docHtml); w.document.close(); }
    else showToast("⚠️ Habilita ventanas emergentes para ver la factura.", "error");
  } else {
    openSingleDigitalInvoiceModal(token.tokenCode || token.token_code);
  }
}

export function executeTokenOptEditInvoice() {
  closeModal("modal-token-actions");
  if (selectedTokenForActions) {
    openSingleDigitalInvoiceModal(selectedTokenForActions.tokenCode, true);
  }
}

export function executeTokenOptDelete() {
  if (!selectedTokenForActions) return;
  const token = selectedTokenForActions;
  closeModal("modal-token-actions");
  openReleaseInvoiceModal(token.tokenCode || token.token_code, token.invoiceFolio || token.invoice_folio || token.folio);
}

export function openReleaseInvoiceModal(tokenCode, folio) {
  if (!tokenCode && !folio) return;

  const tokens = (vm && vm.tokens) ? vm.tokens : [];
  let token = tokens.find(t => (t.tokenCode === tokenCode || t.token_code === tokenCode));
  if (!token && folio) {
    const rawFolio = String(folio).replace(/^#?(MD-\d{4}-)?0*/i, "");
    token = tokens.find(t => {
      const tf = String(t.invoiceFolio || t.invoice_folio || t.folio || "").replace(/^#?(MD-\d{4}-)?0*/i, "");
      return tf === rawFolio;
    });
  }

  const resolvedCode = tokenCode || (token ? (token.tokenCode || token.token_code) : "");
  const resolvedFolio = folio || (token ? (token.invoiceFolio || token.invoice_folio || token.folio) : "");
  const paddedFolio = String(resolvedFolio || "0000").padStart(4, "0");
  const pts = token ? Number(token.pointsValue !== undefined ? token.pointsValue : (token.points_value || 0)) : 0;
  const isClaimed = Boolean(token && (token.isClaimed || token.is_claimed || token.claimedBy));

  const modal = document.getElementById("modal-release-invoice");
  if (modal) {
    const folioBadge = document.getElementById("release-invoice-folio-badge");
    const codeBadge = document.getElementById("release-invoice-code-badge");
    const pointsBadge = document.getElementById("release-invoice-points-badge");
    const statusBadge = document.getElementById("release-invoice-status-badge");
    const targetCode = document.getElementById("release-invoice-target-code");
    const targetFolio = document.getElementById("release-invoice-target-folio");
    const confirmBtn = document.getElementById("btn-confirm-release-invoice");

    if (folioBadge) folioBadge.textContent = `#MD-2026-${paddedFolio}`;
    if (codeBadge) codeBadge.textContent = resolvedCode || `WP-2026-F${paddedFolio}...`;
    if (pointsBadge) {
      pointsBadge.innerHTML = pts > 0
        ? `<strong style="color:#059669;">⚡ ${pts} WP</strong>`
        : `<span style="color:#64748b;">0 WP (Sin puntos asignados)</span>`;
    }
    if (statusBadge) {
      statusBadge.innerHTML = isClaimed
        ? `<span class="badge-status-claimed" style="background:#fee2e2; color:#b91c1c; border:1px solid #f87171; padding:2px 8px; border-radius:4px; font-weight:800; font-size:0.72rem;">✓ RECLAMADA</span>`
        : `<span class="badge-status-unclaimed" style="background:#ecfdf5; color:#047857; border:1px solid #6ee7b7; padding:2px 8px; border-radius:4px; font-weight:800; font-size:0.72rem;">● SIN RECLAMAR</span>`;
    }
    if (targetCode) targetCode.value = resolvedCode;
    if (targetFolio) targetFolio.value = paddedFolio;
    if (confirmBtn) {
      confirmBtn.innerHTML = `<span>🗑️</span> <span>SÍ, LIBERAR FOLIO #${paddedFolio}</span>`;
    }

    modal.style.display = "flex";
    return;
  }

  // Fallback para entornos sin modal en el DOM (headless o pruebas)
  const statusLabel = isClaimed ? "RECLAMADA" : "SIN RECLAMAR";
  const ptsLabel = pts > 0 ? `${pts} WP` : "0 WP";
  const fallbackMsg =
    `🗑️ ¿DESEAS LIBERAR EL FOLIO #${paddedFolio}?\n\n` +
    `• Factura: #MD-2026-${paddedFolio}\n` +
    `• Código Token: ${resolvedCode}\n` +
    `• Puntos: ${ptsLabel} (${statusLabel})\n\n` +
    `Esta acción eliminará el registro de la base de datos y dejará el folio #${paddedFolio} libre de inmediato para que puedas volver a generar o imprimir una factura nueva con este mismo número.\n\n` +
    `¿Confirmar liberación del folio #${paddedFolio}?`;

  const safeConfirm = (typeof window !== "undefined" && typeof window.confirm === "function") ? window.confirm : (typeof confirm === "function" ? confirm : () => true);
  if (safeConfirm(fallbackMsg)) {
    executeConfirmReleaseInvoice(resolvedCode, paddedFolio);
  }
}

export async function executeConfirmReleaseInvoice(directCode, directFolio) {
  const codeEl = document.getElementById("release-invoice-target-code");
  const folioEl = document.getElementById("release-invoice-target-folio");

  const tokenCode = directCode || (codeEl ? codeEl.value : "");
  const folio = directFolio || (folioEl ? folioEl.value : "");

  closeModal("modal-release-invoice");
  if (!tokenCode && !folio) return;

  showToast(`Liberando folio #${folio}...`, "info");
  try {
    if (vm && typeof vm.deleteToken === "function") {
      await vm.deleteToken(tokenCode);
      const nextFolio = vm.getNextAvailableFolio();
      const lotFolioInput = document.getElementById("lot-start-folio");
      if (lotFolioInput) {
        delete lotFolioInput.dataset.userEdited;
        lotFolioInput.value = nextFolio;
      }
      const helper = document.getElementById("lot-folio-helper");
      if (helper) {
        helper.innerHTML = `Siguiente folio libre detectado: <strong>#${String(nextFolio).padStart(4, "0")}</strong> (folio liberado disponible)`;
      }
      if (typeof renderTokensTable === "function") renderTokensTable(vm.tokens);
      if (typeof renderAdmin === "function") renderAdmin(vm);
      if (typeof window.renderSandboxDbView === "function") window.renderSandboxDbView();
      showToast(`✓ Factura #MD-2026-${folio} eliminada. Folio #${folio} liberado exitosamente.`, "success");
    }
  } catch (err) {
    showToast("❌ Error al liberar folio: " + err.message, "error");
  }
}

export function handleInvoiceBtnClick(tokenCode) {
  const token = (vm.tokens || []).find(t => (t.tokenCode === tokenCode || t.token_code === tokenCode));
  if (!token) { openSingleDigitalInvoiceModal(tokenCode); return; }
  const hasInvData = !!(token.invoiceData && token.invoiceData.items && token.invoiceData.items.length > 0);
  if (hasInvData) {
    if (!token.invoiceData.tokenCode) token.invoiceData.tokenCode = token.tokenCode || token.token_code;
    if (!token.invoiceData.securityPin) token.invoiceData.securityPin = token.securityPin || token.security_pin;
    if (!token.invoiceData.folio) token.invoiceData.folio = token.invoiceFolio || token.invoice_folio;
    const printDims = getSelectedPaperDimensions ? getSelectedPaperDimensions("preview") : null;
    const docHtml = InvoiceTemplateService.generateSingleDigitalInvoiceDocument(
      token.invoiceData,
      printDims,
      false,
      token.invoiceData.selectedLainDesignIdx
    );
    const w = window.open("", "_blank");
    if (w) { w.document.open(); w.document.write(docHtml); w.document.close(); }
    else showToast("⚠️ Habilita ventanas emergentes.", "error");
  } else {
    openSingleDigitalInvoiceModal(token.tokenCode || token.token_code || tokenCode);
  }
}

// ========================================================
// CONTROLADOR DE GALERÍA Y SELECCIÓN DE DISEÑOS LAIN
// ========================================================
let _currentSeriesFilter = 'ALL';
let _lainTemplatesCache = null;

function getLainTemplates() {
  if (_lainTemplatesCache && _lainTemplatesCache.length && _lainTemplatesCache[0].svg) return _lainTemplatesCache;
  if (InvoiceTemplateService && typeof InvoiceTemplateService.getAvailableLainTemplates === "function") {
    _lainTemplatesCache = InvoiceTemplateService.getAvailableLainTemplates('physical');
    return _lainTemplatesCache;
  }
  return Array.from({ length: 74 }, (_, i) => ({
    idx: i,
    layer: "LAYER: " + String(i + 1).padStart(2, "0"),
    series: i < 24 ? "SERIE 1" : (i < 44 ? "SERIE 2" : "SERIE 3"),
    title: "PLANTILLA " + (i + 1),
    sub: "Diseño coleccionable 4x1",
    kanji: "デザイン"
  }));
}

export function filterLainSeries(series) {
  _currentSeriesFilter = series;
  if (typeof window !== "undefined") window._currentSeriesFilter = series;
  ['all', 's1', 's2', 's3'].forEach(k => {
    const btn = document.getElementById('btn-filter-' + k);
    if (btn) {
      btn.style.background = '#fff';
      btn.style.color = '#334155';
    }
  });
  const activeBtn = document.getElementById('btn-filter-' + (series === 'ALL' ? 'all' : (series === 'SERIE 1' ? 's1' : (series === 'SERIE 2' ? 's2' : 's3'))));
  if (activeBtn) {
    activeBtn.style.background = series === 'SERIE 3' ? '#b45309' : '#0f172a';
    activeBtn.style.color = '#fff';
  }
  renderLainTemplateGrid();
}

export function setActiveLainTemplate(idx) {
  const templates = getLainTemplates();
  const val = (idx === null || idx === undefined) ? null : Math.max(0, Math.min((templates.length || 74) - 1, Number(idx) | 0));
  if (typeof window !== "undefined") window.activeLainTemplateIdx = val;
  renderLainTemplateGrid();
}

function getAllowedLainIndices() {
  const sf = _currentSeriesFilter || 'ALL';
  if (sf === 'SERIE 1') return Array.from({ length: 24 }, (_, i) => i);
  if (sf === 'SERIE 2') return Array.from({ length: 20 }, (_, i) => i + 24);
  if (sf === 'SERIE 3') return Array.from({ length: 30 }, (_, i) => i + 44);
  return Array.from({ length: getLainTemplates().length || 74 }, (_, i) => i);
}

export function cycleLainTemplate(dir) {
  const allowed = getAllowedLainIndices();
  const currentIdx = typeof window !== "undefined" && window.activeLainTemplateIdx !== undefined ? window.activeLainTemplateIdx : null;
  const cur = currentIdx === null ? -1 : currentIdx;
  const curPos = allowed.indexOf(cur);
  let nextPos = 0;
  if (curPos === -1) {
    nextPos = dir > 0 ? 0 : allowed.length - 1;
  } else {
    nextPos = (curPos + (dir > 0 ? 1 : -1) + allowed.length) % allowed.length;
  }
  setActiveLainTemplate(allowed[nextPos]);
}

export function randomizeLainTemplate() {
  const allowed = getAllowedLainIndices();
  const rnd = allowed[Math.floor(Math.random() * allowed.length)];
  setActiveLainTemplate(rnd);
}

let currentPreviewIsDigital = false;
let currentDigitalPreviewIdx = 0;

export function openLainPreviewModal(idx, isDigital = false) {
  currentPreviewIsDigital = Boolean(isDigital);
  const templates = currentPreviewIsDigital
    ? (InvoiceTemplateService.getDigitalExclusiveDesignsList() || [])
    : getLainTemplates();
  const totalCount = templates.length || (currentPreviewIsDigital ? 20 : 74);
  const safeIdx = Math.max(0, Math.min(totalCount - 1, Number(idx) | 0));
  const t = templates[safeIdx];
  if (!t) return;

  if (currentPreviewIsDigital) {
    currentDigitalPreviewIdx = safeIdx;
  } else {
    setActiveLainTemplate(safeIdx);
  }

  const modal = document.getElementById("modal-lain-preview");
  if (!modal) return;

  const badgeSeries = document.getElementById("lain-preview-badge-series");
  const badgeLayer = document.getElementById("lain-preview-badge-layer");
  const badgeSn = document.getElementById("lain-preview-badge-sn");
  const counter = document.getElementById("lain-preview-index-counter");
  const boxHeader = document.getElementById("lain-preview-box-header");
  const boxProtocol = document.getElementById("lain-preview-box-protocol");
  const boxSpec1 = document.getElementById("lain-preview-box-spec1");
  const boxSpec2 = document.getElementById("lain-preview-box-spec2");
  const svgContainer = document.getElementById("lain-preview-svg-container");
  const titleEl = document.getElementById("lain-preview-title");
  const subEl = document.getElementById("lain-preview-sub");
  const kanjiEl = document.getElementById("lain-preview-kanji");
  const quoteEl = document.getElementById("lain-preview-quote");

  if (badgeSeries) {
    badgeSeries.textContent = currentPreviewIsDigital ? "EXCLUSIVO FACTURA DIGITAL" : (t.series || "COLECCIÓN LAIN");
    badgeSeries.style.background = currentPreviewIsDigital
      ? "#0284c7"
      : ((t.series && t.series.includes("SERIE 3")) ? "#b45309" : ((t.series && t.series.includes("SERIE 2")) ? "#4338ca" : "#0f172a"));
  }
  if (badgeLayer) badgeLayer.textContent = t.layer;
  if (badgeSn) badgeSn.textContent = t.sn || ((currentPreviewIsDigital ? "MD-DIGITAL-LAIN-" : "MD-LAIN-9807-") + String(safeIdx + 1).padStart(3, "0"));
  if (counter) counter.textContent = `${safeIdx + 1} / ${totalCount}`;

  if (boxHeader) boxHeader.textContent = `● ${t.layer}`;
  if (boxProtocol) boxProtocol.textContent = t.protocol ? `PROTOCOL: ${t.protocol}` : "";
  if (boxSpec1) boxSpec1.textContent = t.spec1 || t.chip || "";
  if (boxSpec2) boxSpec2.textContent = t.spec2 || "SANCTIFIED";

  if (svgContainer) {
    svgContainer.innerHTML = t.svg || "<div style='color:#94a3b8; padding:20px; font-size:12px;'>No SVG preview available</div>";
  }

  if (titleEl) titleEl.textContent = t.title || t.name;
  if (subEl) subEl.textContent = t.sub || "";
  if (kanjiEl) {
    kanjiEl.textContent = t.kanji || "";
    kanjiEl.style.color = (t.series && t.series.includes("SERIE 3")) ? "#b45309" : "var(--accent)";
  }
  if (quoteEl) {
    quoteEl.textContent = t.quote ? `"${t.quote.replace(/^"|"$/g, '')}"` : "—";
  }

  const selectBtn = document.getElementById("btn-lain-preview-select");
  if (selectBtn) {
    selectBtn.style.display = currentPreviewIsDigital ? "none" : "inline-flex";
  }

  modal.style.display = "flex";
}

export function previewNextLainTemplate() {
  if (currentPreviewIsDigital) {
    const total = (InvoiceTemplateService.getDigitalExclusiveDesignsList() || []).length || 20;
    openLainPreviewModal((currentDigitalPreviewIdx + 1) % total, true);
    return;
  }
  const allowed = getAllowedLainIndices();
  const currentIdx = typeof window !== "undefined" && window.activeLainTemplateIdx !== undefined && window.activeLainTemplateIdx !== null ? window.activeLainTemplateIdx : 0;
  const curPos = allowed.indexOf(currentIdx);
  const nextPos = (curPos + 1 + allowed.length) % allowed.length;
  openLainPreviewModal(allowed[nextPos], false);
}

export function previewPrevLainTemplate() {
  if (currentPreviewIsDigital) {
    const total = (InvoiceTemplateService.getDigitalExclusiveDesignsList() || []).length || 20;
    openLainPreviewModal((currentDigitalPreviewIdx - 1 + total) % total, true);
    return;
  }
  const allowed = getAllowedLainIndices();
  const currentIdx = typeof window !== "undefined" && window.activeLainTemplateIdx !== undefined && window.activeLainTemplateIdx !== null ? window.activeLainTemplateIdx : 0;
  const curPos = allowed.indexOf(currentIdx);
  const prevPos = (curPos - 1 + allowed.length) % allowed.length;
  openLainPreviewModal(allowed[prevPos], false);
}

export function confirmLainPreviewSelection() {
  if (typeof closeModal === "function") {
    closeModal("modal-lain-preview");
  } else if (typeof window !== "undefined" && typeof window.closeModal === "function") {
    window.closeModal("modal-lain-preview");
  } else {
    const modal = document.getElementById("modal-lain-preview");
    if (modal) modal.style.display = "none";
  }
}

if (typeof window !== "undefined" && !window._lainPreviewKeydownBound) {
  window._lainPreviewKeydownBound = true;
  window.addEventListener("keydown", (e) => {
    const modal = document.getElementById("modal-lain-preview");
    if (!modal || modal.style.display === "none") return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      previewNextLainTemplate();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      previewPrevLainTemplate();
    } else if (e.key === "Escape") {
      e.preventDefault();
      confirmLainPreviewSelection();
    }
  });
}

export function renderLainTemplateGrid() {
  const grid = document.getElementById("lain-template-grid");
  if (!grid) return;
  const templates = getLainTemplates();
  const currentIdx = typeof window !== "undefined" ? window.activeLainTemplateIdx : null;
  const sf = _currentSeriesFilter || 'ALL';
  const tiles = [];

  templates.forEach((t) => {
    if (sf && sf !== 'ALL') {
      const tSeries = t.series || (t.idx < 24 ? 'SERIE 1' : (t.idx < 44 ? 'SERIE 2' : 'SERIE 3'));
      if (!tSeries.includes(sf)) return;
    }
    const isFixed = currentIdx === t.idx;
    const isHaibane = (t.series && t.series.includes('SERIE 3')) || t.idx >= 44;
    const tile = document.createElement("div");
    if (isHaibane) tile.style.borderColor = '#d97706';
    tile.className = "lain-template-tile" + (isFixed ? " is-active" : "");
    tile.title = t.layer + " — " + t.title + " (click para ver diseño y fijar / doble click para desactivar)";
    tile.innerHTML =
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">' +
        '<span class="lain-template-layer">' + t.layer + '</span>' +
        '<span class="lain-template-preview-badge">👁 VER</span>' +
      '</div>' +
      '<div class="lain-template-title">' + t.title + '</div>' +
      '<div class="lain-template-sub">' + (t.sub || '') + '</div>' +
      '<div class="lain-template-kanji">' + (t.kanji || '') + '</div>';
    tile.onclick = () => openLainPreviewModal(t.idx);
    tile.ondblclick = (e) => {
      e.stopPropagation();
      setActiveLainTemplate(null);
    };
    tiles.push(tile);
  });

  // Añadir tile modo AUTOMÁTICO (null) adaptativo por serie
  const autoTile = document.createElement("div");
  autoTile.className = "lain-template-tile" + (currentIdx === null || currentIdx === undefined ? " is-active" : "");
  let autoBadge = "AUTO · TODAS (74)";
  let autoTitle = "MODO DINÁMICO";
  let autoSub = "Rotación completa entre los 74 diseños disponibles por folio.";
  let autoKanji = "全74種 · 自動";
  let autoColor = "#059669";

  if (sf === 'SERIE 1') {
    autoBadge = "AUTO · SERIE 1 (24)";
    autoTitle = "MODO DINÁMICO (LAIN)";
    autoSub = "Rotación exclusiva en los 24 diseños de Serial Experiments Lain.";
    autoKanji = "連続実験 · 動的";
    autoColor = "#0284c7";
  } else if (sf === 'SERIE 2') {
    autoBadge = "AUTO · SERIE 2 (20)";
    autoTitle = "MODO DINÁMICO (COPLAND)";
    autoSub = "Rotación exclusiva en los 20 diseños Copland OS.";
    autoKanji = "OS端末 · 動的";
    autoColor = "#6366f1";
  } else if (sf === 'SERIE 3') {
    autoBadge = "AUTO · SERIE 3 (30)";
    autoTitle = "MODO DINÁMICO (HAIBANE)";
    autoSub = "Rotación exclusiva en los 30 diseños Haibane Renmei.";
    autoKanji = "灰羽連盟 · 動的";
    autoColor = "#b45309";
    if (currentIdx === null || currentIdx === undefined) {
      autoTile.style.borderColor = "#b45309";
      autoTile.style.background = "#fffbeb";
    }
  }

  autoTile.title = "Haz click: " + autoTitle + ". Las facturas rotarán dentro de esta serie seleccionada.";
  autoTile.innerHTML =
    '<div class="lain-template-layer" style="color:' + autoColor + ';">' + autoBadge + '</div>' +
    '<div class="lain-template-title" style="' + (sf === 'SERIE 3' ? 'color:#78350f;' : '') + '">' + autoTitle + '</div>' +
    '<div class="lain-template-sub">' + autoSub + '</div>' +
    '<div class="lain-template-kanji" style="color:' + autoColor + ';">' + autoKanji + '</div>';
  autoTile.onclick = () => setActiveLainTemplate(null);
  tiles.unshift(autoTile);

  grid.innerHTML = "";
  tiles.forEach(t => grid.appendChild(t));

  const label = document.getElementById("lain-template-active-label");
  if (label) {
    if (currentIdx === null || currentIdx === undefined) {
      const seriesName = sf === 'SERIE 3' ? 'SERIE 3 (30 Diseños Haibane Renmei)' : (sf === 'SERIE 2' ? 'SERIE 2 (20 Diseños Copland OS)' : (sf === 'SERIE 1' ? 'SERIE 1 (24 Diseños Lain)' : 'TODAS (74 Diseños)'));
      label.innerHTML = "▣ MODO DINÁMICO ACTIVO: Rotación por lote en " + seriesName;
      label.style.background = sf === 'SERIE 3' ? "#fef3c7" : "#ecfdf5";
      label.style.color = sf === 'SERIE 3' ? "#92400e" : "#047857";
      label.style.borderColor = sf === 'SERIE 3' ? "#f59e0b" : "#6ee7b7";
    } else {
      const sel = templates[currentIdx] || templates[0];
      label.innerHTML = "▣ DISEÑO FIJO ACTIVO: " + sel.layer + " — " + sel.title;
      label.style.background = "#eef2ff";
      label.style.color = "#4338ca";
      label.style.borderColor = "#c7d2fe";
    }
  }
}

export function isBrandVerifiable(title = "", description = "") {
  const rawTitle = (title || "").toLowerCase();
  // Limpiar menciones de compatibilidad en el título (ej: "para Nintendo Switch", "compatible con Xbox", etc.)
  const cleanTitle = rawTitle
    .replace(/\b(para|for|compatible(\s+con)?|diseñado\s+para|soporte\s+para|funda\s+para|estuche\s+para)\s+[a-z0-9\-\s]+/gi, "")
    .trim();

  const KNOWN_BRANDS_REGEX = /\b(acer|predator|helios|gamesir|anker|powercore|tp-?link|asus|lenovo|dell|hp|apple|sony|nintendo|xbox|logitech|razer|samsung|xiaomi)\b/i;
  return KNOWN_BRANDS_REGEX.test(cleanTitle);
}

export const FB_MOLD_PRESETS = {};

export const FB_USER_DEFAULT_LISTINGS = [
  {
    listingId: "1198273641889021",
    title: "Mini Jet Fan 2 en 1 | Soplador Turbo y Aspiradora Portátil (Nuevo en Caja)",
    rawPrice: 800,
    currency: "NIO",
    priceNio: 800,
    priceUsd: 21.62,
    maxDiscountPct: 0,
    maxDiscountUsd: 0,
    cashToPayUsd: 21.62,
    pointsCost: 0,
    status: "PENDING_APPROVAL",
    brandVerified: false,
    hasSelectedMold: false,
    rewardType: "PARTIAL_DISCOUNT",
    description: "Mini turbina portátil 2 en 1 (soplador turbo y aspiradora de mano). Motor sin escobillas de alta velocidad, batería recargable Type-C, incluye boquillas intercambiables y filtro lavable. Totalmente nuevo en caja.",
    imageUrl: "",
    images: [],
    fbPhotos: [
      FB_IMG_JET_FAN,
      FB_IMG_JET_FAN_BODY
    ],
    moldCandidates: []
  },
  {
    listingId: "1198273641889022",
    title: "Control Gamer GameSir X5 Lite Type-C | Para Android (Nuevo en Caja)",
    rawPrice: 1350,
    currency: "NIO",
    priceNio: 1350,
    priceUsd: 36.49,
    maxDiscountPct: 0,
    maxDiscountUsd: 0,
    cashToPayUsd: 36.49,
    pointsCost: 0,
    status: "PENDING_APPROVAL",
    brandVerified: true,
    rewardType: "PARTIAL_DISCOUNT",
    description: "Mando móvil GameSir X5 Lite con conexión directa Type-C de ultra baja latencia. Palancas y gatillos con efecto Hall anti-drift, agarre ergonómico texturizado, soporte para Xbox Cloud Gaming, GeForce NOW y emuladores. Nuevo en caja.",
    imageUrl: FB_IMG_GAMESIR_X5,
    images: [FB_IMG_GAMESIR_X5],
    fbPhotos: [FB_IMG_GAMESIR_X5]
  },
  {
    listingId: "1198273641889023",
    title: "Grip / Power Bank Gaming Anker PowerCore Play 6K",
    rawPrice: 750,
    currency: "NIO",
    priceNio: 750,
    priceUsd: 20.27,
    maxDiscountPct: 0,
    maxDiscountUsd: 0,
    cashToPayUsd: 20.27,
    pointsCost: 0,
    status: "PENDING_APPROVAL",
    brandVerified: true,
    rewardType: "PARTIAL_DISCOUNT",
    description: "Soporte ergonómico para celular con batería integrada Anker de 6700 mAh y ventilador de refrigeración silencioso integrado. Carga rápida mientras juegas, ideal para sesiones largas de Free Fire, COD Mobile y PUBG.",
    imageUrl: FB_IMG_ANKER_POWERBANK,
    images: [FB_IMG_ANKER_POWERBANK],
    fbPhotos: [FB_IMG_ANKER_POWERBANK]
  },
  {
    listingId: "1198273641889024",
    title: "Repetidor TP-LINK RE315 AC1200",
    rawPrice: 1000,
    currency: "NIO",
    priceNio: 1000,
    priceUsd: 27.03,
    maxDiscountPct: 0,
    maxDiscountUsd: 0,
    cashToPayUsd: 27.03,
    pointsCost: 0,
    status: "PENDING_APPROVAL",
    brandVerified: true,
    rewardType: "PARTIAL_DISCOUNT",
    description: "Extensor de rango Wi-Fi TP-Link AC1200 doble banda (300 Mbps en 2.4 GHz + 867 Mbps en 5 GHz). Tecnología OneMesh para cobertura total en el hogar sin cortes, indicador inteligente de señal e instalación plug & play.",
    imageUrl: FB_IMG_TPLINK_RE315,
    images: [FB_IMG_TPLINK_RE315],
    fbPhotos: [FB_IMG_TPLINK_RE315]
  },
  {
    listingId: "1198273641889025",
    title: "Mando Windchaser PLUS Youth Edition",
    rawPrice: 750,
    currency: "NIO",
    priceNio: 750,
    priceUsd: 20.27,
    maxDiscountPct: 0,
    maxDiscountUsd: 0,
    cashToPayUsd: 20.27,
    pointsCost: 0,
    status: "PENDING_APPROVAL",
    brandVerified: false,
    hasSelectedMold: false,
    rewardType: "PARTIAL_DISCOUNT",
    description: "Control inalámbrico multiplataforma compatible con PC, Switch, Android e iOS. Motores de doble vibración háptica, giroscopio de 6 ejes, botones traseros programables y conexión Bluetooth de alta estabilidad.",
    imageUrl: "",
    images: [],
    fbPhotos: [
      FB_IMG_WINDCHASER_MANDO,
      FB_IMG_WINDCHASER_BODY
    ],
    moldCandidates: []
  },
  {
    listingId: "1198273641889026",
    title: "¡BESTIA GAMER! Acer Predator Helios Neo 14 | RTX 4070 | Intel Ultra 7",
    rawPrice: 1100,
    currency: "USD",
    priceNio: 40700,
    priceUsd: 1100,
    maxDiscountPct: 0,
    maxDiscountUsd: 0,
    cashToPayUsd: 1100,
    pointsCost: 0,
    status: "PENDING_APPROVAL",
    brandVerified: true,
    rewardType: "PARTIAL_DISCOUNT",
    description: "Laptop gamer de alta gama compacta de 14.5 pulgadas. Procesador Intel Core Ultra 7 155H, gráfica NVIDIA GeForce RTX 4070 8GB GDDR6, pantalla 2.5K a 165Hz con cobertura 100% sRGB, 16GB RAM LPDDR5X y 1TB SSD NVMe Gen4.",
    imageUrl: FB_IMG_ACER_PREDATOR
  }
];

let fbAssistantActiveListings = [...FB_USER_DEFAULT_LISTINGS];

export function findMatchingCatalogProduct(fbItem, catalog = []) {
  if (!fbItem || !Array.isArray(catalog) || catalog.length === 0) return null;
  const listingId = String(fbItem.listingId || "").trim();

  // 1. Coincidencia directa por facebookListingId o id fb_
  if (listingId) {
    const direct = catalog.find(p => {
      const pFbId = String(p.facebookListingId || "").trim();
      const pId = String(p.id || p.reward_id || "").trim();
      return (pFbId && pFbId === listingId) || pId === `fb_${listingId}` || pId === listingId;
    });
    if (direct) return direct;
  }

  // 2. Coincidencia por título normalizado
  const normTitle = (str) => String(str || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const targetNorm = normTitle(fbItem.title);
  if (targetNorm && targetNorm.length > 5) {
    const titleMatch = catalog.find(p => {
      const pNorm = normTitle(p.title);
      return pNorm === targetNorm || (pNorm.length > 8 && (pNorm.includes(targetNorm) || targetNorm.includes(pNorm)));
    });
    if (titleMatch) return titleMatch;
  }

  return null;
}

export function toggleFbAssistantCheckboxes(mode) {
  fbAssistantActiveListings.forEach((item, idx) => {
    const chk = document.getElementById(`chk-fb-item-${idx}`);
    if (!chk) return;
    if (mode === true) {
      chk.checked = chk.dataset.isNew === "true";
    } else if (mode === false) {
      chk.checked = false;
    } else if (mode === 'all') {
      chk.checked = true;
    }
  });
}

export function openFbSyncAssistantModal(customListings = null) {
  if (Array.isArray(customListings) && customListings.length > 0) {
    fbAssistantActiveListings = customListings;
  }
  const modal = document.getElementById("modal-fb-sync-assistant");
  if (!modal) return;

  renderFbDetectedListings();
  modal.style.display = "flex";
  if (typeof window.syncModalScrollLock === "function") {
    window.syncModalScrollLock();
  }
}

export function renderFbDetectedListings() {
  const container = document.getElementById("fb-detected-listings-list");
  if (!container) return;

  if (fbAssistantActiveListings.length === 0) {
    container.innerHTML = `<div style="text-align: center; color: var(--gray-500); padding: 1rem; font-size: 0.8rem;">No hay publicaciones detectadas pendientes.</div>`;
    return;
  }

  const catalog = (window.vm && Array.isArray(window.vm.catalog)) ? window.vm.catalog : (typeof vm !== "undefined" && vm && Array.isArray(vm.catalog) ? vm.catalog : []);
  
  let newCount = 0;
  let inCatalogCount = 0;

  const itemsHtml = fbAssistantActiveListings.map((item, idx) => {
    const matchedProd = findMatchingCatalogProduct(item, catalog);
    const alreadyInCatalog = Boolean(matchedProd);
    if (alreadyInCatalog) {
      inCatalogCount++;
    } else {
      newCount++;
    }

    const isUsd = item.currency === "USD" || (item.rawPrice <= 200 && item.currency !== "NIO");
    const displayPrice = isUsd ? `$${item.priceUsd || item.rawPrice} USD` : `C$${item.priceNio || item.rawPrice}`;
    const displayImg = (matchedProd && matchedProd.imageUrl && !matchedProd.imageUrl.includes("unsplash.com"))
      ? matchedProd.imageUrl
      : (item.imageUrl || "");
    const isChecked = !alreadyInCatalog; // Solo marcar por defecto los productos nuevos

    return `
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; background: ${alreadyInCatalog ? '#f8fafc' : '#ffffff'}; border: 1px solid ${alreadyInCatalog ? '#cbd5e1' : 'var(--border-color)'}; border-radius: 6px; padding: 0.5rem 0.75rem;">
        <div style="display: flex; align-items: center; gap: 0.65rem; min-width: 0; flex: 1;">
          <input type="checkbox" id="chk-fb-item-${idx}" data-is-new="${!alreadyInCatalog}" ${isChecked ? 'checked' : ''} style="accent-color: #0284c7; cursor: pointer; transform: scale(1.1);" />
          <div style="width: 38px; height: 38px; border-radius: 4px; overflow: hidden; background: #f8fafc; border: 1px solid #e2e8f0; flex-shrink: 0; display: flex; align-items: center; justify-content: center;">
            ${displayImg ? `<img src="${displayImg}" alt="${item.title}" style="width: 100%; height: 100%; object-fit: contain;" onerror="this.onerror=null; this.parentElement.innerHTML='<span style=\\'font-size: 1.2rem;\\'>📦</span>';" />` : `<span style="font-size: 1.2rem;">📦</span>`}
          </div>
          <div style="min-width: 0; flex: 1;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <span style="font-size: 0.8rem; font-weight: 800; color: var(--gray-800); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 320px;" title="${item.title}">
                ${item.title}
              </span>
              ${alreadyInCatalog 
                ? `<span style="font-size: 0.62rem; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; padding: 1px 6px; border-radius: 4px; font-weight: 800; font-family: var(--font-mono);">✓ EN CATÁLOGO WEB (#${matchedProd.id || matchedProd.reward_id})</span>`
                : `<span style="font-size: 0.62rem; background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; padding: 1px 6px; border-radius: 4px; font-weight: 800; font-family: var(--font-mono);">⭐ NUEVO DETECTADO</span>`
              }
            </div>
            <div style="font-size: 0.72rem; color: #0284c7; font-family: var(--font-mono); font-weight: 700; display: flex; align-items: center; gap: 0.4rem; margin-top: 2px;">
              <span>${displayPrice}</span>
              <span style="color: var(--gray-400);">•</span>
              <span style="color: var(--gray-500); font-weight: 400;">${alreadyInCatalog ? 'Imagen fijada en catálogo' : 'Fondo blanco + Ficha IA'}</span>
            </div>
          </div>
        </div>
        <button type="button" onclick="removeFbAssistantListing(${idx})" style="background: none; border: none; color: var(--gray-400); cursor: pointer; font-size: 0.9rem; padding: 2px 6px;" title="Excluir de la importación">✕</button>
      </div>
    `;
  }).join("");

  const headerSummaryHtml = `
    <div style="display: flex; justify-content: space-between; align-items: center; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 0.4rem 0.65rem; font-size: 0.74rem;">
      <div style="font-weight: 800; color: #1e293b;">
        <span style="color: #0284c7;">${newCount} nuevo(s) detectado(s)</span>
        <span style="color: #94a3b8; margin: 0 4px;">•</span>
        <span style="color: #059669;">${inCatalogCount} ya en catálogo</span>
      </div>
      <div style="display: flex; gap: 8px;">
        <button type="button" onclick="window.toggleFbAssistantCheckboxes(true)" style="background: none; border: none; color: #0284c7; font-weight: 800; font-size: 0.72rem; cursor: pointer; text-decoration: underline;" title="Marcar sólo los productos nuevos no registrados">Solo nuevos</button>
        <button type="button" onclick="window.toggleFbAssistantCheckboxes('all')" style="background: none; border: none; color: #64748b; font-weight: 700; font-size: 0.72rem; cursor: pointer; text-decoration: underline;">Todos</button>
        <button type="button" onclick="window.toggleFbAssistantCheckboxes(false)" style="background: none; border: none; color: #94a3b8; font-weight: 700; font-size: 0.72rem; cursor: pointer; text-decoration: underline;">Ninguno</button>
      </div>
    </div>
  `;

  container.innerHTML = headerSummaryHtml + itemsHtml;
}

export function removeFbAssistantListing(idx) {
  fbAssistantActiveListings.splice(idx, 1);
  renderFbDetectedListings();
}

export async function importSingleFbListingInput() {
  const input = document.getElementById("fb-manual-import-input");
  if (!input || !input.value.trim()) {
    showToast("Escribe un título y precio o pega un enlace de Facebook", "warning");
    return;
  }
  const text = input.value.trim();
  const numMatch = text.match(/\d+([.,]\d+)?/);
  const rawNum = numMatch ? parseFloat(numMatch[0].replace(',', '.')) : 0;
  const isUsd = text.includes("$") && !text.includes("C$");
  
  const newItem = {
    listingId: `manual_${Date.now()}`,
    title: text.replace(/\d+([.,]\d+)?/g, "").replace(/[$C]/g, "").trim() || text,
    rawPrice: rawNum,
    currency: isUsd ? "USD" : (rawNum <= 200 ? "USD" : "NIO"),
    imageUrl: "",
    description: text
  };

  fbAssistantActiveListings.unshift(newItem);
  input.value = "";
  renderFbDetectedListings();
  showToast("Publicación añadida a la cola de importación IA.", "info");
}

export async function importSelectedFacebookListings() {
  const btn = document.getElementById("btn-import-fb-selected");
  const origText = btn ? btn.textContent : "";
  
  const selected = [];
  fbAssistantActiveListings.forEach((item, idx) => {
    const chk = document.getElementById(`chk-fb-item-${idx}`);
    if (chk && chk.checked) {
      selected.push(item);
    }
  });

  if (selected.length === 0) {
    showToast("Selecciona al menos una publicación para importar.", "warning");
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Investigando fotos HD en la web con IA...";
  }

  showToast(`Iniciando importación IA de ${selected.length} publicaciones...`, "info");

  const catalog = (window.vm && Array.isArray(window.vm.catalog)) ? window.vm.catalog : (typeof vm !== "undefined" && vm && Array.isArray(vm.catalog) ? vm.catalog : []);

  // Preservar fotos existentes en catálogo o buscar fotos oficiales SOLO para ítems sin foto
  for (const item of selected) {
    const existing = findMatchingCatalogProduct(item, catalog);
    const existingImg = existing?.imageUrl;
    const hasValidExistingImg = Boolean(existingImg && !existingImg.includes("unsplash.com"));

    if (existing && hasValidExistingImg) {
      // Preservar exactamente la imagen y galería existente del producto en catálogo
      item.imageUrl = existing.imageUrl;
      item.images = Array.isArray(existing.images) && existing.images.length > 0 ? existing.images : [existing.imageUrl];
      item.fbPhotos = Array.isArray(existing.fbPhotos) && existing.fbPhotos.length > 0 ? existing.fbPhotos : (item.fbPhotos || []);
      item.hasSelectedMold = true;
      item.brandVerified = existing.brandVerified ?? isBrandVerifiable(item.title, item.description);
      continue;
    }

    const isBrand = isBrandVerifiable(item.title, item.description);
    if (isBrand) {
      // Solo buscar en Bing si el item NO tiene ya una imagen válida (ej: base64 WebP preconfigurada)
      if (!item.imageUrl || item.imageUrl.includes("unsplash.com")) {
        try {
          const liveImgs = await searchProductImagesFromWeb(item.title, 1);
          if (liveImgs && liveImgs.length > 0 && liveImgs[0].imageUrl) {
            item.imageUrl = liveImgs[0].imageUrl;
            item.images = [liveImgs[0].imageUrl];
            item.brandVerified = true;
          }
        } catch (err) {
          console.warn(`[FB Import] Búsqueda HD web omitida para "${item.title}":`, err.message);
        }
      } else {
        item.brandVerified = true;
        if (!item.images || item.images.length === 0) {
          item.images = [item.imageUrl];
        }
      }
    } else {
      // Genérico chino nuevo: si no tiene molde seleccionado, preservar fotos reales de Facebook
      const existingFbPhotos = Array.isArray(item.fbPhotos) && item.fbPhotos.length > 0
        ? item.fbPhotos
        : (Array.isArray(item.images) && item.images.length > 0 ? item.images : (item.imageUrl ? [item.imageUrl] : []));
      item.fbPhotos = [...existingFbPhotos];
      if (!item.hasSelectedMold) {
        item.imageUrl = ""; // Requiere selección obligatoria de molde web oficial para la portada
        item.hasSelectedMold = false;
      }
      item.images = [...existingFbPhotos];
      item.brandVerified = false;
    }
  }

  try {
    const colName = typeof getCollectionName === "function" ? getCollectionName("rewards_catalog") : "rewards_catalog";
    const res = await fetch(`/api/sync-facebook?collection=${encodeURIComponent(colName)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listings: selected })
    });

    const data = await res.json();
    if (data.success && data.report) {
      const createdCount = data.report.newProductsCreated?.length || 0;
      const updatedCount = data.report.updatedProducts?.length || 0;
      const toastMsg = createdCount > 0 
        ? `✓ Importación completada: ${createdCount} producto(s) en espera de aprobación en "${colName}".`
        : (updatedCount > 0 
          ? `✓ Sincronización completada: ${updatedCount} producto(s) actualizados en "${colName}".`
          : `✓ Publicaciones sincronizadas en "${colName}".`);
      showToast(toastMsg, "success");
      
      const modal = document.getElementById("modal-fb-sync-assistant");
      if (modal) modal.style.display = "none";
      if (typeof window.syncModalScrollLock === "function") {
        window.syncModalScrollLock();
      }

      if (vm && typeof vm.refreshData === "function") {
        await vm.refreshData({ force: true });
      }
      if (typeof window.filterCatalogByType === "function") {
        window.filterCatalogByType('PENDING');
      } else if (typeof window.filterCatalogAdmin === "function") {
        window.filterCatalogAdmin();
      } else if (vm && typeof vm.notify === "function") {
        vm.notify();
      }

      // Solo abrir automáticamente el modal de molde/aprobación si hay PRODUCTOS NUEVOS creados en este lote
      const newlyCreatedList = data.report.newProductsCreated || [];
      const newlyCreatedIds = new Set(newlyCreatedList.map(p => String(p.id || p.reward_id)));

      if (newlyCreatedList.length > 0) {
        const firstNewGenericNeedingMold = (vm ? vm.catalog : []).find(x => 
          newlyCreatedIds.has(String(x.id || x.reward_id)) &&
          (x.status === "PENDING_APPROVAL" || x.status === "PENDING_IMAGE") &&
          !x.brandVerified &&
          !isBrandVerifiable(x.title, x.description) &&
          !x.hasSelectedMold
        );
        const firstNewItem = newlyCreatedList[0];
        const targetId = firstNewGenericNeedingMold 
          ? (firstNewGenericNeedingMold.id || firstNewGenericNeedingMold.reward_id) 
          : (firstNewItem?.id || firstNewItem?.reward_id);

        if (targetId && typeof openApprovalModal === "function") {
          setTimeout(() => {
            openApprovalModal(targetId);
          }, 350);
        }
      }
    } else {
      showToast(`Aviso al importar: ${data.error || "Verifica la respuesta"}`, "warning");
    }
  } catch (err) {
    showToast(`Error de red al importar: ${err.message}`, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText || "⚡ IMPORTAR AL CATÁLOGO CON IA";
    }
  }
}

export async function triggerFacebookCloudSync() {
  const btn = document.getElementById("btn-sync-fb-cloud");
  const originalText = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Sincronizando con FB...";
  }
  showToast("Consultando Facebook Marketplace 24/7 y procesando con IA...", "info");
  try {
    const colName = typeof getCollectionName === "function" ? getCollectionName("rewards_catalog") : "rewards_catalog";
    const res = await fetch(`/api/sync-facebook?collection=${encodeURIComponent(colName)}`, { method: "POST" });
    const data = await res.json();
    if (data.success && data.report) {
      const up = data.report.updatedProducts?.length || 0;
      const nw = data.report.newProductsCreated?.length || 0;
      const sold = data.report.markedSoldProducts?.length || 0;
      const totalFb = data.report.totalFacebookFound || 0;
      
      if (totalFb === 0) {
        showToast("Facebook requiere verificación de sesión. Abriendo Asistente de Importación...", "info");
        openFbSyncAssistantModal();
        return;
      }

      const parts = [];
      if (up > 0) parts.push(`${up} precio(s)`);
      if (sold > 0) parts.push(`${sold} agotado(s)`);
      if (nw > 0) parts.push(`${nw} nuevo(s)`);
      const detailStr = parts.length > 0 ? `: ${parts.join(', ')} sincronizado(s)` : ': Catálogo al día, sin cambios';
      showToast(`✓ Sincronización FB (${totalFb} analizados)${detailStr}.`, "success");
      
      if (vm && typeof vm.refreshData === "function") {
        await vm.refreshData({ force: true });
      }
      if (typeof window.filterCatalogAdmin === "function") {
        window.filterCatalogAdmin();
      }
    } else {
      showToast(`⚠️ Aviso de sincronización: ${data.error || "Sin novedades"}`, "info");
      openFbSyncAssistantModal();
    }
  } catch (err) {
    showToast(`Error al sincronizar con Vercel: ${err.message}`, "error");
    openFbSyncAssistantModal();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalText || "🔄 Sincronizar con Facebook (24/7)";
    }
  }
}

export function handlePublishProductToFacebook(rewardId) {
  const product = (vm?.catalog || []).find(p => p.id === rewardId);
  if (!product) {
    showToast("Producto no encontrado.", "error");
    return;
  }
  showToast(`Abriendo creador asistido de Marketplace para "${product.title}"...`, "info");
  const targetUrl = `https://www.facebook.com/marketplace/create/item?haibane_id=${encodeURIComponent(rewardId)}`;
  window.open(targetUrl, "_blank");
}

let pendingApprovalImages = [];
const excludedApprovalImages = new Set();
let approvalComboItems = [];
let currentApprovalHasStoreGallery = false;

export function sanitizeAdminVisualQuery(rawQuery = "", brand = "") {
  let q = String(rawQuery || "").replace(/\s+/g, " ").trim();
  if (!q) return "";
  q = q.replace(/([a-záéíóúñ0-9])(Almac[eé]n\s+local|Sin\s+cargos|Entrega\s+m[aá]s|Env[ií]o\s+gratis|Local\s+warehouse|Fastest\s+delivery|Free\s+shipping)/gi, "$1 $2");
  q = q
    .replace(/C\$\s*\d+([.,]\d+)?/gi, " ")
    .replace(/\$\s*\d+([.,]\d+)?/gi, " ")
    .replace(/sin\s+cargos?\s+por\s+importaci[oó]n|no\s+import\s+charges?|import\s+charges?\s*(?:included|free)?/gi, " ")
    .replace(/almac[eé]n\s+local|local\s+warehouse/gi, " ")
    .replace(/entrega\s+m[aá]s\s+r[aá]pida\s*:?\s*\d*\s*d[ií]as?\s*h[aá]biles?|fastest\s+delivery\s*:?\s*\d*\s*business\s*days?/gi, " ")
    .replace(/env[ií]o\s+(?:gratis|gratuito|r[aá]pido)|free\s+shipping/gi, " ")
    .replace(/oferta\s+rel[aá]mpago|flash\s+deal|m[aá]s\s+vendido|best\s+seller|#\s*1\s+en\s+[^\s|•]{2,30}|solo\s+quedan?\s+\d+/gi, " ")
    .replace(/tienda\s+oficial\s+de\s+|official\s+store|visita\s+la\s+tienda\s+de/gi, " ")
    .replace(/\b(Temu|AliExpress|Amazon|eBay|SHEIN|Wish|Juigalpa|Chontales|Managua|Metrocentro|Galerias)\b/gi, " ")
    .replace(/\b(nuevo en caja|en caja|sellado|ganga|oferta|inbox|negociable|whatsapp|contacto)\b/gi, " ")
    .replace(/[^\w\s\-\.\+áéíóúÁÉÍÓÚñÑ]/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—.+]+|[\s\-–—.+]+$/g, "")
    .trim();
  const cleanBrand = String(brand || "").trim();
  if (cleanBrand && !new RegExp(`\\b${cleanBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(q)) {
    q = `${cleanBrand} ${q}`.trim();
  }
  return q.split(/\s+/).slice(0, 9).join(" ").trim();
}

async function optimizeImageForCatalog(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const size = 800;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, size, size);

        const padding = size * 0.08;
        const maxDim = size - (padding * 2);
        let srcW = img.width || img.naturalWidth;
        let srcH = img.height || img.naturalHeight;
        let destW = srcW;
        let destH = srcH;

        if (destW > maxDim || destH > maxDim) {
          if (destW > destH) {
            destH = Math.round((destH * maxDim) / destW);
            destW = maxDim;
          } else {
            destW = Math.round((destW * maxDim) / destH);
            destH = maxDim;
          }
        } else if (destW < maxDim && destH < maxDim) {
          const scale = maxDim / Math.max(destW, destH);
          destW = Math.round(destW * scale);
          destH = Math.round(destH * scale);
        }

        const posX = Math.round((size - destW) / 2);
        const posY = Math.round((size - destH) / 2);
        ctx.drawImage(img, posX, posY, destW, destH);
        resolve(canvas.toDataURL("image/webp", 0.85));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderApprovalImagesGrid() {
  const counterEl = document.getElementById("approval-images-counter");
  const dropzoneEl = document.getElementById("approval-upload-dropzone");
  const containerEl = document.getElementById("approval-images-container");
  const gridEl = document.getElementById("approval-images-grid");
  const alertEl = document.getElementById("approval-validation-alert");
  const badgeEl = document.getElementById("approval-status-badge");
  const btnConfirm = document.getElementById("btn-confirm-approval");
  const btnRemoveExcl = document.getElementById("btn-approval-remove-excluded");

  const activeImages = pendingApprovalImages.filter(src => src && !excludedApprovalImages.has(src));
  const excludedCount = pendingApprovalImages.length - activeImages.length;
  const count = activeImages.length;

  if (counterEl) {
    counterEl.textContent = excludedCount > 0
      ? `${count}/${pendingApprovalImages.length} fotos activas`
      : `${count} foto${count === 1 ? '' : 's'} agregada${count === 1 ? '' : 's'}`;
  }
  if (btnRemoveExcl) {
    btnRemoveExcl.style.display = excludedCount > 0 ? "inline-flex" : "none";
    btnRemoveExcl.textContent = `🧹 Quitar No Marcadas (${excludedCount})`;
  }

  if (pendingApprovalImages.length === 0) {
    if (dropzoneEl) dropzoneEl.style.display = "block";
    if (containerEl) containerEl.style.display = "none";
    if (gridEl) gridEl.innerHTML = "";
    if (alertEl) alertEl.style.display = "block";
    if (badgeEl) {
      badgeEl.textContent = "● ESPERANDO FOTOS REALES";
      badgeEl.style.background = "#fffbeb";
      badgeEl.style.color = "#b45309";
      badgeEl.style.borderColor = "#fde68a";
    }
    if (btnConfirm) {
      btnConfirm.disabled = true;
      btnConfirm.style.opacity = "0.5";
      btnConfirm.style.cursor = "not-allowed";
      btnConfirm.title = "Agrega al menos una foto real para habilitar este botón";
    }
  } else {
    if (dropzoneEl) dropzoneEl.style.display = "none";
    if (containerEl) containerEl.style.display = "block";
    if (alertEl) alertEl.style.display = count === 0 ? "block" : "none";
    if (badgeEl) {
      badgeEl.textContent = currentApprovalHasStoreGallery
        ? `🛒 GALERÍA REAL TIENDA · ${count} FOTO${count === 1 ? '' : 'S'}`
        : `✓ ${count} FOTO${count === 1 ? '' : 'S'} REAL${count === 1 ? '' : 'ES'}`;
      badgeEl.style.background = count > 0 ? "#ecfdf5" : "#fffbeb";
      badgeEl.style.color = count > 0 ? "#065f46" : "#b45309";
      badgeEl.style.borderColor = count > 0 ? "#a7f3d0" : "#fde68a";
    }
    if (btnConfirm) {
      const canPublish = count > 0;
      btnConfirm.disabled = !canPublish;
      btnConfirm.style.opacity = canPublish ? "1" : "0.5";
      btnConfirm.style.cursor = canPublish ? "pointer" : "not-allowed";
      btnConfirm.title = canPublish ? "Publicar producto en catálogo activo" : "Marca al menos una fotografía para publicar";
    }

    if (gridEl) {
      gridEl.innerHTML = pendingApprovalImages.map((imgSrc, idx) => {
        const isExcluded = excludedApprovalImages.has(imgSrc);
        const isMain = idx === 0 && !isExcluded;
        const safeSrc = String(imgSrc || "").replace(/"/g, "&quot;");
        return `
          <div style="position: relative; width: 100%; border-radius: 6px; overflow: hidden; border: 2px solid ${isExcluded ? '#fca5a5' : (isMain ? '#059669' : '#cbd5e1')}; background: #fff; opacity: ${isExcluded ? '0.52' : '1'}; box-shadow: 0 2px 6px rgba(0,0,0,0.08); display: flex; flex-direction: column;">
            <div style="position: relative; width: 100%; aspect-ratio: 1; display: flex; align-items: center; justify-content: center; background: #f8fafc;">
              <img src="${safeSrc}" referrerpolicy="no-referrer" alt="Foto ${idx + 1}" style="width: 100%; height: 100%; object-fit: contain;">
              ${isMain ? `
                <span style="position: absolute; top: 3px; left: 3px; background: #059669; color: #fff; font-family: var(--font-mono); font-size: 0.56rem; font-weight: 800; padding: 1px 4px; border-radius: 3px;">
                  ★ PORTADA
                </span>
              ` : `
                <span style="position: absolute; top: 3px; left: 3px; background: rgba(15,23,42,0.75); color: #fff; font-family: var(--font-mono); font-size: 0.56rem; font-weight: 700; padding: 1px 4px; border-radius: 3px;">
                  #${idx + 1}
                </span>
              `}
              <label style="position: absolute; bottom: 3px; left: 3px; background: rgba(255,255,255,0.92); padding: 1px 4px; border-radius: 3px; font-size: 0.6rem; font-weight: 800; display: flex; align-items: center; gap: 3px; cursor: pointer; border: 1px solid #cbd5e1;">
                <input type="checkbox" ${isExcluded ? "" : "checked"} onchange="toggleApprovalImageKeep(${idx})">
                <span>${isExcluded ? "Off" : "Usar"}</span>
              </label>
              <button type="button" onclick="removeApprovalImage(${idx})" style="position: absolute; top: 3px; right: 3px; background: rgba(239, 68, 68, 0.92); color: #fff; border: none; width: 20px; height: 20px; border-radius: 50%; font-size: 0.65rem; font-weight: 900; cursor: pointer; display: flex; align-items: center; justify-content: center;" title="Eliminar esta foto">
                ✕
              </button>
            </div>
            <div style="display: flex; gap: 2px; padding: 3px; background: #f1f5f9; border-top: 1px solid #e2e8f0;">
              <button type="button" onclick="moveApprovalImage(${idx}, -1)" ${idx === 0 ? "disabled" : ""} style="padding: 2px 5px; font-size: 0.66rem; font-weight: 800; border: 1px solid #cbd5e1; background: #fff; border-radius: 3px; cursor: pointer;" title="Mover antes">↑</button>
              ${isMain
                ? `<span style="flex:1; text-align:center; font-size:0.62rem; font-weight:800; color:#047857; padding-top:2px;">Portada</span>`
                : `<button type="button" onclick="setApprovalMainImage(${idx})" style="flex:1; padding: 2px 4px; font-size: 0.62rem; font-weight: 800; border: 1px solid #10b981; background: #ecfdf5; color: #047857; border-radius: 3px; cursor: pointer;" title="Definir como portada">★ Portada</button>`
              }
              <button type="button" onclick="moveApprovalImage(${idx}, 1)" ${idx === pendingApprovalImages.length - 1 ? "disabled" : ""} style="padding: 2px 5px; font-size: 0.66rem; font-weight: 800; border: 1px solid #cbd5e1; background: #fff; border-radius: 3px; cursor: pointer;" title="Mover después">↓</button>
            </div>
          </div>
        `;
      }).join("");
    }
  }
}

export function removeApprovalImage(index) {
  if (index >= 0 && index < pendingApprovalImages.length) {
    const [removed] = pendingApprovalImages.splice(index, 1);
    excludedApprovalImages.delete(removed);
    renderApprovalImagesGrid();
    const productId = (document.getElementById("approval-product-id")?.value || "").trim();
    if (productId) persistEditingGalleryImages(productId, pendingApprovalImages);
  }
}

export function moveApprovalImage(index, delta) {
  const target = index + Number(delta || 0);
  if (index < 0 || index >= pendingApprovalImages.length || target < 0 || target >= pendingApprovalImages.length || target === index) return;
  const [item] = pendingApprovalImages.splice(index, 1);
  pendingApprovalImages.splice(target, 0, item);
  renderApprovalImagesGrid();
  const productId = (document.getElementById("approval-product-id")?.value || "").trim();
  if (productId) persistEditingGalleryImages(productId, pendingApprovalImages);
}

export function setApprovalMainImage(index) {
  if (index > 0 && index < pendingApprovalImages.length) {
    const [item] = pendingApprovalImages.splice(index, 1);
    excludedApprovalImages.delete(item);
    pendingApprovalImages.unshift(item);
    renderApprovalImagesGrid();
    const productId = (document.getElementById("approval-product-id")?.value || "").trim();
    if (productId) persistEditingGalleryImages(productId, pendingApprovalImages);
    showToast("✓ Portada principal actualizada.", "success");
  }
}

export function toggleApprovalImageKeep(index) {
  if (index < 0 || index >= pendingApprovalImages.length) return;
  const src = pendingApprovalImages[index];
  if (excludedApprovalImages.has(src)) excludedApprovalImages.delete(src);
  else excludedApprovalImages.add(src);
  renderApprovalImagesGrid();
}

export function removeExcludedApprovalImages() {
  if (excludedApprovalImages.size === 0) return;
  pendingApprovalImages = pendingApprovalImages.filter(src => !excludedApprovalImages.has(src));
  excludedApprovalImages.clear();
  renderApprovalImagesGrid();
  const productId = (document.getElementById("approval-product-id")?.value || "").trim();
  if (productId) persistEditingGalleryImages(productId, pendingApprovalImages);
  showToast("✓ Fotos no marcadas removidas.", "info");
}

let currentProductMolds = [];
let selectedMoldIndex = -1;

export async function selectMoldCandidate(index) {
  if (index < 0 || index >= currentProductMolds.length) return;
  selectedMoldIndex = index;
  const candidate = currentProductMolds[index];
  const rawUrl = (candidate && candidate.imageUrl) ? candidate.imageUrl : candidate;
  const fallbackUrl = (candidate && candidate.thumbnail) ? candidate.thumbnail : null;
  const sourceName = (candidate && candidate.source) ? candidate.source : "Web";

  // Actualizar interfaz visual de tarjetas
  const moldCards = document.querySelectorAll(".mold-candidate-card");
  moldCards.forEach((c, idx) => {
    const badge = c.querySelector(".mold-badge");
    if (idx === index) {
      c.style.border = "3px solid #10b981";
      c.style.background = "#ecfdf5";
      c.style.boxShadow = "0 0 12px rgba(16, 185, 129, 0.4)";
      if (badge) {
        badge.textContent = "✓ ELEGIDO";
        badge.style.background = "#059669";
        badge.style.color = "#fff";
      }
    } else {
      c.style.border = "1.5px solid #cbd5e1";
      c.style.background = "#fff";
      c.style.boxShadow = "none";
      if (badge) {
        badge.textContent = `Opción ${idx + 1}`;
        badge.style.background = "#f1f5f9";
        badge.style.color = "#64748b";
      }
    }
  });

  showToast(`Descargando y adaptando foto #${index + 1} (${sourceName})...`, "info");

  let finalUrl = rawUrl;
  try {
    const base64Data = await fetchImageAsDataUrl(rawUrl, fallbackUrl);
    if (base64Data && base64Data.startsWith("data:image")) {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = base64Data;
      });

      const canvas = document.createElement("canvas");
      const size = 800;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, size, size);

      const padding = size * 0.08;
      const maxDim = size - (padding * 2);
      let srcW = img.width || img.naturalWidth;
      let srcH = img.height || img.naturalHeight;
      let destW = srcW;
      let destH = srcH;

      if (destW > maxDim || destH > maxDim) {
        if (destW > destH) {
          destH = Math.round((destH * maxDim) / destW);
          destW = maxDim;
        } else {
          destW = Math.round((destW * maxDim) / destH);
          destH = maxDim;
        }
      } else if (destW < maxDim && destH < maxDim) {
        const scale = maxDim / Math.max(destW, destH);
        destW = Math.round(destW * scale);
        destH = Math.round(destH * scale);
      }

      const posX = Math.round((size - destW) / 2);
      const posY = Math.round((size - destH) / 2);
      ctx.drawImage(img, posX, posY, destW, destH);
      finalUrl = canvas.toDataURL("image/webp", 0.85);
    }
  } catch (err) {
    console.warn("Aviso: Optimización local de canvas omitida, usando imagen remota:", err);
  }

  // Adoptar como foto oficial del producto
  const productId = document.getElementById("approval-product-id")?.value;
  const p = (vm ? vm.catalog : []).find(x => (x.id === productId || x.reward_id === productId));
  const rawFbPool = (p && (Array.isArray(p.fbPhotos) && p.fbPhotos.length > 0 ? p.fbPhotos : (Array.isArray(p.images) ? p.images : []))) || [];
  const otherFbImgs = rawFbPool.filter(img => img && img !== finalUrl);

  pendingApprovalImages = [finalUrl, ...otherFbImgs];
  renderApprovalImagesGrid();

  if (p) {
    p.hasSelectedMold = true;
    p.imageUrl = finalUrl;
    p.images = [finalUrl, ...otherFbImgs];
  }

  const btnConfirm = document.getElementById("btn-confirm-approval");
  if (btnConfirm) {
    btnConfirm.disabled = false;
    btnConfirm.style.opacity = "1";
    btnConfirm.style.cursor = "pointer";
    btnConfirm.title = "Publicar producto en catálogo activo";
  }

  showToast(`✓ Molde #${index + 1} (${sourceName}) seleccionado. Luz verde habilitada.`, "success");
}

export function renderMoldCards(p) {
  const lensGrid = document.getElementById("approval-lens-molds-grid");
  if (!lensGrid) return;

  if (!currentProductMolds || currentProductMolds.length === 0) {
    lensGrid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 1.25rem; color: #b45309; font-size: 0.8rem;">
        No se encontraron moldes automáticos para este término. Puedes subir fotos reales abajo.
      </div>
    `;
    return;
  }

  lensGrid.innerHTML = currentProductMolds.slice(0, 6).map((m, idx) => {
    const url = m.thumbnail || m.imageUrl;
    const title = m.title || `Molde #${idx + 1}`;
    const source = m.source || "web";
    const facetText = m.facetLabel || source;
    const isSelected = p.hasSelectedMold && (p.imageUrl === m.imageUrl || selectedMoldIndex === idx);
    return `
      <div class="mold-candidate-card" onclick="selectMoldCandidate(${idx})" style="cursor: pointer; position: relative; border-radius: 8px; overflow: hidden; border: ${isSelected ? '3px solid #10b981' : '1.5px solid #cbd5e1'}; background: ${isSelected ? '#ecfdf5' : '#fff'}; padding: 6px; display: flex; flex-direction: column; align-items: center; justify-content: space-between; transition: all 0.2s ease;">
        <div style="width: 100%; aspect-ratio: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; background: #f8fafc; border-radius: 6px; margin-bottom: 6px;">
          <img src="${url}" alt="${title}" loading="lazy" style="width: 100%; height: 100%; object-fit: contain;">
        </div>
        <div style="width: 100%; text-align: center;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 2px;">
            <span class="mold-badge" style="display: inline-block; font-size: 0.65rem; font-family: var(--font-mono); font-weight: 800; padding: 2px 5px; border-radius: 4px; background: ${isSelected ? '#059669' : '#f1f5f9'}; color: ${isSelected ? '#fff' : '#64748b'};">
              ${isSelected ? '✓ ELEGIDO' : `Opción ${idx + 1}`}
            </span>
            <span style="font-size: 0.6rem; color: #4338ca; background: #e0e7ff; padding: 1px 5px; border-radius: 4px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 85px;" title="${facetText}">${facetText}</span>
          </div>
          <div style="font-size: 0.68rem; font-weight: 700; color: #1e293b; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${title}">
            ${title}
          </div>
        </div>
      </div>
    `;
  }).join("");
}

export async function loadLiveWebMoldsForProduct(p, customQuery = null) {
  const lensGrid = document.getElementById("approval-lens-molds-grid");
  const lensInput = document.getElementById("approval-lens-search-input");
  if (!lensGrid) return;

  const rawTarget = (customQuery || (lensInput ? lensInput.value.trim() : "") || p.title || "").trim();
  const targetQuery = sanitizeAdminVisualQuery(rawTarget, p?.detectedBrand || p?.brand || "") || rawTarget;
  if (lensInput && (!lensInput.value || customQuery)) {
    lensInput.value = targetQuery;
  }

  if (!customQuery && Array.isArray(p.moldCandidates) && p.moldCandidates.length >= 6) {
    currentProductMolds = p.moldCandidates;
    renderMoldCards(p);
    return;
  }

  lensGrid.innerHTML = `
    <div style="grid-column: 1 / -1; text-align: center; padding: 1.5rem; color: #b45309; font-weight: 700; font-size: 0.85rem;">
      <div style="font-size: 1.8rem; margin-bottom: 0.5rem; display: inline-block; animation: spin 1s linear infinite;">🔄</div>
      <div>Buscando 6 opciones reales en la web para "${targetQuery}" (Google Lens Style)...</div>
      <div style="font-size: 0.72rem; color: #78350f; font-weight: normal; margin-top: 4px;">Consultando empaques, dispositivos, kits y variantes en vivo</div>
    </div>
  `;

  try {
    const sampleImgs = Array.isArray(p.fbPhotos) && p.fbPhotos.length > 0 ? p.fbPhotos : (Array.isArray(p.images) ? p.images : []);
    const results = await searchProductImagesFromWeb(targetQuery, 6, {
      description: p.description || "",
      sampleImages: sampleImgs
    });
    if (!results || results.length === 0) {
      lensGrid.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 1.25rem; color: #b45309; font-size: 0.8rem;">
          No se encontraron moldes para "${targetQuery}". Puedes modificar el término en el recuadro arriba y presionar <strong>🔄 Buscar de nuevo</strong>.
        </div>
      `;
      return;
    }

    p.moldCandidates = results;
    currentProductMolds = results;
    renderMoldCards(p);
  } catch (err) {
    console.warn("Error cargando moldes web:", err);
    lensGrid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 1.25rem; color: #dc2626; font-size: 0.8rem;">
        No fue posible conectar con el motor de búsqueda en vivo. Modifica el término o sube fotos reales abajo.
      </div>
    `;
  }
}

export async function reloadLiveWebMoldsWithQuery() {
  const input = document.getElementById("approval-lens-search-input");
  const query = input ? input.value.trim() : "";
  const productId = document.getElementById("approval-product-id")?.value;
  const p = (vm ? vm.catalog : []).find(x => (x.id === productId || x.reward_id === productId));
  if (!p) return;
  const rawTarget = query || p.title || "";
  const targetQuery = sanitizeAdminVisualQuery(rawTarget, p?.detectedBrand || p?.brand || "") || rawTarget;
  if (input && targetQuery) input.value = targetQuery;
  showToast(`Buscando 6 moldes en internet para: "${targetQuery}"...`, "info");
  p.moldCandidates = null;
  selectedMoldIndex = -1;
  await loadLiveWebMoldsForProduct(p, targetQuery);
}

export function openProductInGoogleLens() {
  const productId = document.getElementById("approval-product-id")?.value;
  const p = (vm ? vm.catalog : []).find(x => (x.id === productId || x.reward_id === productId));
  if (!p) {
    showToast("No se encontró el producto para Google Lens.", "warning");
    return;
  }

  const sampleImgs = Array.isArray(p.fbPhotos) && p.fbPhotos.length > 0
    ? p.fbPhotos
    : (Array.isArray(p.images) && p.images.length > 0 ? p.images : (p.imageUrl ? [p.imageUrl] : []));

  const targetImg = sampleImgs[0];
  if (!targetImg) {
    showToast("El producto no posee fotos disponibles para buscar en Google Lens.", "warning");
    return;
  }

  // Caso A: Imagen con URL HTTP/HTTPS pública (Facebook CDN o web) -> Abre Google Lens directo
  if (targetImg.startsWith("http://") || targetImg.startsWith("https://")) {
    const lensUrl = `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(targetImg)}`;
    window.open(lensUrl, "_blank");
    showToast("✓ Abriendo Google Lens oficial con la foto del producto...", "info");
    return;
  }

  // Caso B: Imagen Base64 DataURL -> Abre visor auxiliar para ejecutar clic derecho > 'Buscar imagen con Google' en Chrome
  const lensWin = window.open("", "_blank");
  if (lensWin) {
    lensWin.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Google Lens · Foto del Producto (${p.title || 'MeltyDeays'})</title>
        <style>
          body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #fff; margin: 0; padding: 2rem; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 90vh; }
          .banner { background: #1e293b; border: 2px solid #38bdf8; border-radius: 12px; padding: 1.25rem 2rem; max-width: 640px; text-align: center; margin-bottom: 1.5rem; box-shadow: 0 10px 25px rgba(0,0,0,0.5); }
          .banner h2 { margin: 0 0 0.5rem 0; font-size: 1.25rem; color: #38bdf8; display: flex; align-items: center; justify-content: center; gap: 8px; }
          .banner p { margin: 0; font-size: 0.88rem; line-height: 1.55; color: #cbd5e1; }
          .img-box { background: #fff; padding: 14px; border-radius: 12px; box-shadow: 0 8px 30px rgba(0,0,0,0.6); max-width: 90vw; max-height: 65vh; display: flex; align-items: center; justify-content: center; }
          img { max-width: 100%; max-height: 60vh; object-fit: contain; border-radius: 8px; cursor: pointer; }
        </style>
      </head>
      <body>
        <div class="banner">
          <h2>🔍 Búsqueda Directa con Google Lens (Chrome)</h2>
          <p>
            <strong>Paso 1:</strong> Haz <strong>clic derecho</strong> directamente sobre la foto de abajo.<br>
            <strong>Paso 2:</strong> Selecciona la opción <strong>"Buscar imagen con Google"</strong> (Google Lens).<br>
            <strong>Paso 3:</strong> En el panel lateral de Google Lens, cuando veas la foto oficial del producto o caja, haz clic derecho en ella y selecciona <em>"Copiar dirección de imagen"</em>.<br>
            <strong>Paso 4:</strong> Vuelve al panel de administración y usa <strong>"📌 Pegar Foto de Google Lens"</strong> para adoptarla con fondo blanco automático.
          </p>
        </div>
        <div class="img-box">
          <img src="${targetImg}" alt="Foto de producto para Google Lens">
        </div>
      </body>
      </html>
    `);
    lensWin.document.close();
    showToast("Visor de foto abierto: haz clic derecho y selecciona 'Buscar imagen con Google'.", "info");
  } else {
    showToast("Por favor permite ventanas emergentes para abrir el visor de Google Lens.", "warning");
  }
}

export function togglePasteLensInput() {
  const panel = document.getElementById("lens-paste-url-panel");
  if (!panel) return;
  const isHidden = panel.style.display === "none";
  panel.style.display = isHidden ? "block" : "none";
  if (isHidden) {
    const input = document.getElementById("lens-paste-url-input");
    if (input) input.focus({ preventScroll: true });
  }
}

export async function adoptPastedLensUrl() {
  const input = document.getElementById("lens-paste-url-input");
  const rawUrl = input ? input.value.trim() : "";
  if (!rawUrl || !rawUrl.startsWith("http")) {
    showToast("Ingresa un enlace válido de imagen (ej: https://...)", "warning");
    return;
  }

  showToast("Descargando y adaptando imagen de Google Lens...", "info");
  try {
    const base64Data = await fetchImageAsDataUrl(rawUrl);
    let finalUrl = base64Data;
    if (base64Data && base64Data.startsWith("data:image")) {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = base64Data;
      });

      const canvas = document.createElement("canvas");
      const size = 800;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, size, size);

      const padding = size * 0.08;
      const maxDim = size - (padding * 2);
      let srcW = img.width || img.naturalWidth;
      let srcH = img.height || img.naturalHeight;
      let destW = srcW;
      let destH = srcH;

      if (destW > maxDim || destH > maxDim) {
        if (destW > destH) {
          destH = Math.round((destH * maxDim) / destW);
          destW = maxDim;
        } else {
          destW = Math.round((destW * maxDim) / destH);
          destH = maxDim;
        }
      } else if (destW < maxDim && destH < maxDim) {
        const scale = maxDim / Math.max(destW, destH);
        destW = Math.round(destW * scale);
        destH = Math.round(destH * scale);
      }

      const posX = Math.round((size - destW) / 2);
      const posY = Math.round((size - destH) / 2);
      ctx.drawImage(img, posX, posY, destW, destH);
      finalUrl = canvas.toDataURL("image/webp", 0.85);
    }

    const productId = document.getElementById("approval-product-id")?.value;
    const p = (vm ? vm.catalog : []).find(x => (x.id === productId || x.reward_id === productId));
    const rawFbPool = (p && (Array.isArray(p.fbPhotos) && p.fbPhotos.length > 0 ? p.fbPhotos : (Array.isArray(p.images) ? p.images : []))) || [];
    const otherFbImgs = rawFbPool.filter(img => img && img !== finalUrl);

    pendingApprovalImages = [finalUrl, ...otherFbImgs];
    renderApprovalImagesGrid();

    if (p) {
      p.hasSelectedMold = true;
      p.imageUrl = finalUrl;
      p.images = [finalUrl, ...otherFbImgs];
    }

    const btnConfirm = document.getElementById("btn-confirm-approval");
    if (btnConfirm) {
      btnConfirm.disabled = false;
      btnConfirm.style.opacity = "1";
      btnConfirm.style.cursor = "pointer";
      btnConfirm.title = "Publicar producto en catálogo activo";
    }

    if (input) input.value = "";
    const panel = document.getElementById("lens-paste-url-panel");
    if (panel) panel.style.display = "none";

    showToast("✓ Molde de Google Lens adoptado y normalizado con éxito. Luz verde habilitada.", "success");
  } catch (err) {
    console.error("Error adoptando URL de Google Lens:", err);
    showToast("No se pudo descargar la imagen remota. Verifica el enlace.", "danger");
  }
}

export function toggleOptionalWebSearchInApproval() {
  const lensContainer = document.getElementById("approval-lens-molds-container");
  const webBox = document.getElementById("approval-web-search-box");
  const productId = document.getElementById("approval-product-id")?.value;
  const p = (vm ? vm.catalog : []).find(x => (x.id === productId || x.reward_id === productId));
  const willShow = webBox ? webBox.style.display === "none" : true;
  if (lensContainer) lensContainer.style.display = willShow ? "block" : "none";
  if (webBox) webBox.style.display = willShow ? "block" : "none";
  if (willShow && p) {
    const cleanQ = sanitizeAdminVisualQuery(p.title || "", p.detectedBrand || p.brand || "");
    const lensInput = document.getElementById("approval-lens-search-input");
    const webInput = document.getElementById("approval-search-query-input");
    if (lensInput && !lensInput.value) lensInput.value = cleanQ;
    if (webInput && !webInput.value) webInput.value = cleanQ;
    loadLiveWebMoldsForProduct(p, cleanQ);
    searchSuggestedWebImages(cleanQ);
  }
}

export function renderApprovalComboItems() {
  const listEl = document.getElementById("approval-combo-items-list");
  if (!listEl) return;
  if (!Array.isArray(approvalComboItems) || approvalComboItems.length === 0) {
    listEl.innerHTML = `<div style="font-size:0.72rem; color:#64748b;">Agrega al menos 2 ítems para este combo.</div>`;
    return;
  }
  listEl.innerHTML = approvalComboItems.map((it, idx) => `
    <div style="display:grid; grid-template-columns: 1fr 82px 26px; gap:4px; align-items:center;">
      <input type="text" value="${String(it.title || "").replace(/"/g, "&quot;")}" oninput="onApprovalComboItemChange(${idx}, 'title', this.value)" placeholder="Nombre ítem #${idx + 1}" class="form-control" style="padding:3px 6px; font-size:0.74rem;">
      <input type="number" step="0.01" min="0" value="${Number(it.priceUsd || 0).toFixed(2)}" oninput="onApprovalComboItemChange(${idx}, 'priceUsd', this.value)" placeholder="$ USD" class="form-control approval-combo-item-price" style="padding:3px 6px; font-size:0.74rem;">
      <button type="button" onclick="removeApprovalComboItem(${idx})" ${approvalComboItems.length <= 2 ? "disabled" : ""} style="padding:2px; font-size:0.7rem; border:1px solid #fecaca; background:#fef2f2; color:#dc2626; border-radius:4px; cursor:pointer;" title="Quitar ítem">✕</button>
    </div>
  `).join("");
  if (typeof listEl.querySelectorAll === "function") {
    listEl.querySelectorAll('input[type="number"]').forEach(el => attachNonNegativeInputGuard(el));
  }
}

export function onApprovalComboItemChange(idx, field, val) {
  if (!approvalComboItems[idx]) return;
  if (field === "priceUsd") {
    const num = parseFloat(val);
    if (String(val ?? "").trim().startsWith("-") || (Number.isFinite(num) && num < 0)) {
      showToast("⚠️ No se permiten precios negativos en los artículos del combo.", "error");
    }
    approvalComboItems[idx].priceUsd = isNaN(num) ? 0 : num;
    approvalComboItems[idx].residualPriceUsd = approvalComboItems[idx].priceUsd;
  } else {
    approvalComboItems[idx][field] = String(val || "");
  }
  syncApprovalCommercialSummary();
}

export function addApprovalComboItem() {
  approvalComboItems.push({
    id: `item-${approvalComboItems.length + 1}`,
    title: `Artículo ${approvalComboItems.length + 1}`,
    priceUsd: 0,
    residualPriceUsd: 0,
    residualDiscountPct: 0,
    imageUrl: "",
    description: ""
  });
  renderApprovalComboItems();
  syncApprovalCommercialSummary();
}

export function removeApprovalComboItem(idx) {
  if (approvalComboItems.length <= 2) return;
  approvalComboItems.splice(idx, 1);
  renderApprovalComboItems();
  syncApprovalCommercialSummary();
}

export async function generateApprovalComboDescWithAi() {
  const title = document.getElementById("approval-product-title-input")?.value?.trim() || "Combo Especial";
  if (approvalComboItems.length < 2) {
    showToast("⚠️ Agrega al menos 2 artículos para generar la ficha del combo.", "warning");
    return;
  }
  const combined = await generateComboCombinedDescription(title, approvalComboItems);
  const descInput = document.getElementById("approval-product-desc-input");
  if (combined && descInput) {
    descInput.value = combined;
    showToast("✓ Descripción del combo generada.", "success");
  }
}

export function setApprovalPublicationMode(mode) {
  const resolved = ["PARTIAL_DISCOUNT", "INCOMING", "FREE_REWARD", "COMBO"].includes(mode) ? mode : "PARTIAL_DISCOUNT";
  const sel = document.getElementById("approval-reward-type");
  if (sel && sel.value !== resolved) sel.value = resolved;

  const fUsd = document.getElementById("approval-field-price-usd");
  const fNio = document.getElementById("approval-field-price-nio");
  const fDisc = document.getElementById("approval-field-discount");
  const presets = document.getElementById("approval-discount-presets");
  const incBox = document.getElementById("approval-mode-incoming-box");
  const freeBox = document.getElementById("approval-mode-free-box");
  const comboBox = document.getElementById("approval-mode-combo-box");

  if (fUsd) fUsd.style.display = resolved === "FREE_REWARD" ? "none" : "";
  if (fNio) fNio.style.display = resolved === "FREE_REWARD" ? "none" : "";
  if (fDisc) fDisc.style.display = (resolved === "PARTIAL_DISCOUNT" || resolved === "COMBO") ? "" : "none";
  if (presets) presets.style.display = (resolved === "PARTIAL_DISCOUNT" || resolved === "COMBO") ? "flex" : "none";
  if (incBox) incBox.style.display = resolved === "INCOMING" ? "block" : "none";
  if (freeBox) freeBox.style.display = resolved === "FREE_REWARD" ? "block" : "none";
  if (comboBox) comboBox.style.display = resolved === "COMBO" ? "block" : "none";

  if (resolved === "COMBO") {
    if (approvalComboItems.length < 2) {
      const baseTitle = document.getElementById("approval-product-title-input")?.value?.trim() || "Artículo 1";
      const basePrice = parseFloat(document.getElementById("approval-price-usd")?.value) || 0;
      const baseImg = pendingApprovalImages[0] || "";
      approvalComboItems = [
        { id: "item-1", title: baseTitle, priceUsd: basePrice, residualPriceUsd: basePrice, residualDiscountPct: 0, imageUrl: baseImg, description: "" },
        { id: "item-2", title: "Complemento", priceUsd: 0, residualPriceUsd: 0, residualDiscountPct: 0, imageUrl: pendingApprovalImages[1] || "", description: "" }
      ];
    }
    renderApprovalComboItems();
  }
  const discEl = document.getElementById("approval-discount-pct");
  if (discEl) {
    const maxPct = resolved === "COMBO" ? 80 : 30;
    discEl.max = String(maxPct);
    const curVal = parseFloat(discEl.value);
    if (!isNaN(curVal) && curVal > maxPct) {
      discEl.value = String(maxPct);
    }
  }
  syncApprovalCommercialSummary();
}

export function onApprovalPriceUsdInput() {
  const usdEl = document.getElementById("approval-price-usd");
  const nioEl = document.getElementById("approval-price-nio");
  const usd = parseFloat(usdEl?.value);
  if (!isNaN(usd) && usd >= 0 && nioEl) {
    nioEl.value = roundToCleanNio(usd * 37.0);
  }
  syncApprovalCommercialSummary();
}

export function onApprovalPriceNioInput() {
  const usdEl = document.getElementById("approval-price-usd");
  const nioEl = document.getElementById("approval-price-nio");
  const nio = parseFloat(nioEl?.value);
  if (!isNaN(nio) && nio >= 0 && usdEl) {
    usdEl.value = (nio / 37.0).toFixed(2);
  }
  syncApprovalCommercialSummary();
}

export function setApprovalDiscountPreset(pct) {
  const mode = document.getElementById("approval-reward-type")?.value || "PARTIAL_DISCOUNT";
  const maxPct = mode === "COMBO" ? 80 : 30;
  const discEl = document.getElementById("approval-discount-pct");
  if (discEl) discEl.value = String(Math.max(0, Math.min(maxPct, Number(pct) || 0)));
  syncApprovalCommercialSummary();
}

export function syncApprovalCommercialSummary() {
  const mode = document.getElementById("approval-reward-type")?.value || "PARTIAL_DISCOUNT";
  const priceEl = document.getElementById("approval-product-price");
  const cashEl = document.getElementById("approval-product-cash");
  const pointsEl = document.getElementById("approval-product-points");

  const usd = Math.max(0, parseFloat(document.getElementById("approval-price-usd")?.value) || 0);
  const nio = Math.max(0, Math.round(parseFloat(document.getElementById("approval-price-nio")?.value) || (usd * 37.0)));
  const maxPctLimit = mode === "COMBO" ? 80 : 30;
  const pct = Math.max(0, Math.min(maxPctLimit, Math.round(parseFloat(document.getElementById("approval-discount-pct")?.value) || 0)));

  if (mode === "FREE_REWARD") {
    const pts = Math.max(10, Math.round((parseFloat(document.getElementById("approval-points-cost")?.value) || 0) / 10) * 10);
    if (priceEl) priceEl.textContent = "Canje 100% Puntos";
    if (cashEl) cashEl.textContent = "$0.00 USD";
    if (pointsEl) pointsEl.textContent = `${pts.toLocaleString()} WP`;
    return;
  }

  if (mode === "INCOMING") {
    const presale = Math.max(0, parseFloat(document.getElementById("approval-incoming-presale-usd")?.value) || usd);
    const rawExtraWp = parseInt(document.getElementById("approval-incoming-points-cost")?.value, 10);
    const extraWp = Number.isFinite(rawExtraWp) && rawExtraWp > 0 ? rawExtraWp : 0;
    const extraDiscUsd = extraWp > 0 ? Math.min(presale, Number((extraWp / 50).toFixed(2))) : 0;
    if (priceEl) priceEl.textContent = `Reg: $${usd.toFixed(2)} USD (C$${nio.toLocaleString()})`;
    if (cashEl) cashEl.textContent = `Apartado: $${presale.toFixed(2)} USD`;
    if (pointsEl) {
      pointsEl.textContent = extraWp > 0
        ? `Opcional hasta ${extraWp.toLocaleString()} WP (-$${extraDiscUsd.toFixed(2)} USD extra)`
        : "0 WP (Sin dcto. extra; no es gratis)";
    }
    return;
  }

  const maxDiscUsd = Number((usd * (pct / 100)).toFixed(2));
  const cashDue = Math.max(0, Number((usd - maxDiscUsd).toFixed(2)));
  let pts = pct > 0 ? Math.max(10, Math.round((maxDiscUsd * 50) / 10) * 10) : 0;
  if (priceEl) priceEl.textContent = `$${usd.toFixed(2)} USD (C$${nio.toLocaleString()} NIO)`;
  if (cashEl) cashEl.textContent = `$${cashDue.toFixed(2)} USD`;
  if (pointsEl) pointsEl.textContent = pct > 0 ? `${pts.toLocaleString()} WP (Tope ${pct}% OFF)` : "0 WP (Precio plano / Sin descuento)";
}

export function openNewProductEditorFromApproval() {
  const productId = document.getElementById("approval-product-id")?.value;
  if (!productId) return;
  const editedTitle = document.getElementById("approval-product-title-input")?.value?.trim() || "";
  const editedDesc = document.getElementById("approval-product-desc-input")?.value?.trim() || "";
  const editedTags = document.getElementById("approval-product-tags-input")?.value?.trim() || "";
  const activeImgs = pendingApprovalImages.filter(src => src && !excludedApprovalImages.has(src));
  const mode = document.getElementById("approval-reward-type")?.value || "PARTIAL_DISCOUNT";
  const priceUsd = Math.max(0, parseFloat(document.getElementById("approval-price-usd")?.value) || 0);
  const priceNio = Math.max(0, Math.round(parseFloat(document.getElementById("approval-price-nio")?.value) || (priceUsd * 37.0)));
  const parsedStock = parseInt(document.getElementById("approval-stock")?.value, 10);
  const stock = Math.max(0, Number.isFinite(parsedStock) ? parsedStock : 1);
  const purchasePriceUsd = Math.max(0, Number(parseFloat(document.getElementById("approval-purchase-price-usd")?.value) || 0));
  const maxPctLimit = mode === "COMBO" ? 80 : 30;
  const discPct = Math.max(0, Math.min(maxPctLimit, Math.round(parseFloat(document.getElementById("approval-discount-pct")?.value) || 0)));
  const presaleUsd = Math.max(0, parseFloat(document.getElementById("approval-incoming-presale-usd")?.value) || priceUsd);
  const arrivalVal = document.getElementById("approval-incoming-arrival")?.value || "";
  const rawIncPts = parseInt(document.getElementById("approval-incoming-points-cost")?.value, 10);
  const incomingPtsCost = Number.isFinite(rawIncPts) && rawIncPts > 0 ? rawIncPts : 0;
  const ptsCost = Math.max(0, parseInt(document.getElementById("approval-points-cost")?.value, 10) || 0);

  closeModal("modal-fb-approval");
  openEditProductModal(productId);

  if (currentEditingDraftMeta) {
    currentEditingDraftMeta.hasSelectedMold = true;
    currentEditingDraftMeta.purchasePriceUsd = purchasePriceUsd;
  } else {
    currentEditingDraftMeta = { isDraft: true, hasSelectedMold: true, draftSource: "approval_handoff", sourceUrl: "", sourcePriceUsd: 0, sourcePriceNio: 0, purchasePriceUsd, syncSource: "approval_handoff" };
  }
  const prodPurchaseEl = document.getElementById("prod-purchase-price-usd");
  if (prodPurchaseEl) prodPurchaseEl.value = purchasePriceUsd > 0 ? purchasePriceUsd.toFixed(2) : "";

  const titleEl = document.getElementById("prod-title");
  if (titleEl && editedTitle) titleEl.value = editedTitle;
  const descEl = document.getElementById("prod-desc");
  if (descEl && editedDesc) { descEl.value = editedDesc; autoExpandAdminTextarea(descEl); }
  const prodTagsEl = document.getElementById("prod-tags");
  if (prodTagsEl && editedTags) { prodTagsEl.value = editedTags; }
  const stockEl = document.getElementById("prod-stock");
  if (stockEl) stockEl.value = String(stock);

  if (activeImgs.length > 0) {
    currentProductImages = [...activeImgs];
    excludedProductImages.clear();
    renderProductImagesPreview();
  }

  if (mode === "COMBO") {
    if (approvalComboItems.length >= 2) {
      currentComboItems = approvalComboItems.map((it, idx) => ({ ...it, id: it.id || `item-${idx + 1}` }));
    }
    activateComboBuilder();
    const pkgTitleEl = document.getElementById("combo-package-title");
    if (pkgTitleEl && editedTitle) pkgTitleEl.value = editedTitle;
    const promoEl = document.getElementById("combo-promo-price-usd");
    if (promoEl) promoEl.value = priceUsd.toFixed(2);
    const maxDiscEl = document.getElementById("combo-max-discount-pct");
    if (maxDiscEl) maxDiscEl.value = String(discPct);
    updateComboLiveSummary();
  } else if (mode === "INCOMING") {
    deactivateComboBuilder();
    setProductPublicationMode("INCOMING");
    const incUsd = document.getElementById("calc-incoming-price-usd");
    if (incUsd) incUsd.value = priceUsd.toFixed(2);
    const incNio = document.getElementById("calc-incoming-price-nio");
    if (incNio) incNio.value = String(priceNio);
    const dtEl = document.getElementById("calc-incoming-arrival-datetime");
    if (dtEl && arrivalVal) dtEl.value = arrivalVal;
    const discUsd = Math.max(0, Number((priceUsd - presaleUsd).toFixed(2)));
    setIncomingDiscountType("FIXED_AMOUNT");
    const incDiscEl = document.getElementById("calc-incoming-discount-val");
    if (incDiscEl) incDiscEl.value = discUsd.toFixed(2);
    const costEl = document.getElementById("prod-cost");
    if (costEl) costEl.value = String(incomingPtsCost);
    recalculateIncomingPresale();
    applyCalculatedIncomingToProduct();
  } else if (mode === "FREE_REWARD") {
    deactivateComboBuilder();
    setProductPublicationMode("FREE_REWARD");
    const costEl = document.getElementById("prod-cost");
    if (costEl) costEl.value = String(ptsCost);
  } else {
    deactivateComboBuilder();
    setProductPublicationMode("PARTIAL_DISCOUNT");
    const pUsd = document.getElementById("calc-sale-prod-price-usd");
    if (pUsd) pUsd.value = priceUsd.toFixed(2);
    const pNio = document.getElementById("calc-sale-prod-price-nio");
    if (pNio) pNio.value = String(priceNio);
    setProductDiscountPreset(discPct);
  }
}

export async function openComboBuilderFromDrafts(draftIds = [], onSaved = null) {
  const catalogList = (vm && vm.catalog) || window.adminViewModel?.catalog || [];
  const selected = (Array.isArray(draftIds) ? draftIds : [])
    .map(id => catalogList.find(p => p && (p.id === id || p.reward_id === id)))
    .filter(Boolean);
  if (selected.length < 2) {
    showToast("⚠️ Selecciona al menos 2 borradores para combinar en un COMBO.", "warning");
    return;
  }

  openNewProductModal();
  onComboDraftSavedCallback = typeof onSaved === "function" ? onSaved : null;
  const sumSourceUsd = Number(selected.reduce((acc, p) => acc + (Number(p.sourcePriceUsd) || 0), 0).toFixed(2));
  const sumSourceNio = Math.round(selected.reduce((acc, p) => acc + (Number(p.sourcePriceNio) || Math.round((Number(p.sourcePriceUsd) || 0) * 37.0)), 0));
  const sumPurchaseUsd = Number(selected.reduce((acc, p) => acc + (Number(p.purchasePriceUsd) || 0), 0).toFixed(2));
  currentEditingDraftMeta = {
    isDraft: false,
    hasSelectedMold: true,
    draftSource: selected[0]?.draftSource || "admin_combo_merge",
    sourceUrl: selected[0]?.sourceUrl || "",
    sourcePriceUsd: sumSourceUsd,
    sourcePriceNio: sumSourceNio,
    purchasePriceUsd: sumPurchaseUsd,
    syncSource: "admin_combo_builder"
  };
  const srcRefEl = document.getElementById("prod-source-price-ref");
  if (srcRefEl) srcRefEl.textContent = sumSourceUsd > 0 ? `$${sumSourceUsd.toFixed(2)} USD (solo ref.)` : "Sin ref.";
  const purchEl = document.getElementById("prod-purchase-price-usd");
  if (purchEl) purchEl.value = sumPurchaseUsd > 0 ? sumPurchaseUsd.toFixed(2) : "";

  currentComboItems = selected.map((p, idx) => {
    const imgs = typeof p.getImages === "function" ? p.getImages() : (Array.isArray(p.images) ? p.images : (p.imageUrl ? [p.imageUrl] : []));
    const pUsd = Number(p.priceUsd || 0);
    return {
      id: p.id || `item-${idx + 1}`,
      title: p.title || `Artículo ${idx + 1}`,
      priceUsd: pUsd,
      sourcePriceUsd: Number(p.sourcePriceUsd || 0),
      residualPriceUsd: pUsd,
      residualDiscountPct: 0,
      imageUrl: imgs[0] || p.imageUrl || "",
      description: p.description || ""
    };
  });

  const allImages = [...new Set(
    selected.flatMap(p => (typeof p.getImages === "function" ? p.getImages() : (Array.isArray(p.images) ? p.images : (p.imageUrl ? [p.imageUrl] : [])))).filter(Boolean)
  )];
  currentProductImages = allImages;
  excludedProductImages.clear();
  renderProductImagesPreview();

  const sumUsd = Number(currentComboItems.reduce((acc, it) => acc + (Number(it.priceUsd) || 0), 0).toFixed(2));
  const defaultTitle = `Combo ${currentComboItems.map(it => it.title.split(" ").slice(0, 3).join(" ")).slice(0, 2).join(" + ")}`.slice(0, 110);

  activateComboBuilder();
  const pkgTitleEl = document.getElementById("combo-package-title");
  if (pkgTitleEl) pkgTitleEl.value = defaultTitle;
  const prodTitleEl = document.getElementById("prod-title");
  if (prodTitleEl) prodTitleEl.value = defaultTitle;
  const promoEl = document.getElementById("combo-promo-price-usd");
  if (promoEl) promoEl.value = sumUsd.toFixed(2);
  const maxDiscEl = document.getElementById("combo-max-discount-pct");
  if (maxDiscEl) maxDiscEl.value = "0";
  const stockEl = document.getElementById("prod-stock");
  if (stockEl) stockEl.value = "1";
  updateComboLiveSummary();

  await generateComboDescriptionWithAI();
}

export function openApprovalModal(productId) {
  bindNonNegativeNumericGuards();
  const p = (vm ? vm.catalog : []).find(x => (x.id === productId || x.reward_id === productId));
  if (!p) {
    showToast("No se encontró el producto a aprobar.", "warning");
    return;
  }
  const modal = document.getElementById("modal-fb-approval");
  if (!modal) return;

  const idInput = document.getElementById("approval-product-id");
  const idBadge = document.getElementById("approval-item-id");
  const titleInput = document.getElementById("approval-product-title-input");
  const descInput = document.getElementById("approval-product-desc-input");
  const tagsInput = document.getElementById("approval-product-tags-input");
  const badgeEl = document.getElementById("approval-status-badge");
  const lensContainer = document.getElementById("approval-lens-molds-container");
  const lensBadge = document.getElementById("approval-lens-mandatory-badge");
  const optionalBar = document.getElementById("approval-optional-web-bar");
  const webBox = document.getElementById("approval-web-search-box");
  const btnConfirm = document.getElementById("btn-confirm-approval");

  excludedApprovalImages.clear();
  if (idInput) idInput.value = p.id;
  if (idBadge) idBadge.textContent = p.id;
  if (titleInput) titleInput.value = p.title || "";
  if (descInput) descInput.value = p.description || "";
  if (tagsInput) {
    const existingTags = Array.isArray(p.seoTags) && p.seoTags.length
      ? p.seoTags
      : (Array.isArray(p.tags) ? p.tags : []);
    tagsInput.value = existingTags.join(", ");
  }

  // Inicializar configuración comercial completa (Paridad #modal-new-product)
  const isComboProd = p.rewardType === "COMBO" || (Array.isArray(p.comboData?.items) && p.comboData.items.length >= 2);
  const isIncomingProd = p.rewardType === "INCOMING" || p.status === "INCOMING" || Boolean(p.isIncomingFlag);
  const isFreeProd = !isComboProd && !isIncomingProd && p.rewardType === "FREE_REWARD" && !(Number(p.priceUsd) > 0);
  const initialMode = isComboProd ? "COMBO" : (isIncomingProd ? "INCOMING" : (isFreeProd ? "FREE_REWARD" : "PARTIAL_DISCOUNT"));

  const initUsd = Number(p.priceUsd || 0);
  const initNio = Number(p.priceNio || Math.round(initUsd * 37.0));
  const usdEl = document.getElementById("approval-price-usd");
  const nioEl = document.getElementById("approval-price-nio");
  const stockEl = document.getElementById("approval-stock");
  const discEl = document.getElementById("approval-discount-pct");
  const incPresaleEl = document.getElementById("approval-incoming-presale-usd");
  const incArrEl = document.getElementById("approval-incoming-arrival");
  const incPtsEl = document.getElementById("approval-incoming-points-cost");
  const ptsEl = document.getElementById("approval-points-cost");

  const sourceRefEl = document.getElementById("approval-source-price-ref");
  const purchaseEl = document.getElementById("approval-purchase-price-usd");
  if (sourceRefEl) {
    const srcUsd = Number(p.sourcePriceUsd || 0);
    sourceRefEl.textContent = srcUsd > 0 ? `$${srcUsd.toFixed(2)} USD (solo ref.)` : "Sin ref.";
  }
  if (purchaseEl) {
    const purchUsd = Number(p.purchasePriceUsd || 0);
    purchaseEl.value = purchUsd > 0 ? purchUsd.toFixed(2) : "";
  }
  if (usdEl) usdEl.value = initUsd > 0 ? initUsd.toFixed(2) : "";
  if (nioEl) nioEl.value = initNio > 0 ? String(initNio) : "";
  if (stockEl) stockEl.value = String(p.stock != null ? p.stock : 1);
  if (discEl) discEl.value = String(p.maxDiscountPct != null ? p.maxDiscountPct : 0);
  if (incPresaleEl) incPresaleEl.value = Number(p.presalePriceUsd || initUsd).toFixed(2);
  if (incArrEl) {
    if (p.estimatedArrival) {
      const d = new Date(p.estimatedArrival);
      const pad = n => String(n).padStart(2, "0");
      incArrEl.value = !isNaN(d.getTime()) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : "";
    } else {
      incArrEl.value = "";
    }
  }
  if (incPtsEl) incPtsEl.value = String(p.pointsCost != null && isIncomingProd ? p.pointsCost : 0);
  if (ptsEl) ptsEl.value = String(p.pointsCost || 500);
  approvalComboItems = isComboProd
    ? (p.comboData?.items || []).map((it, idx) => ({
        id: it.id || `item-${idx + 1}`,
        title: it.title || `Artículo ${idx + 1}`,
        priceUsd: Number(it.priceUsd || 0),
        residualPriceUsd: Number(it.residualPriceUsd ?? it.priceUsd ?? 0),
        residualDiscountPct: Number(it.residualDiscountPct ?? it.residualMaxDiscountPct ?? 0),
        imageUrl: it.imageUrl || "",
        description: it.description || ""
      }))
    : [];

  const isStoreDraft = Boolean(
    p.isDraft ||
    p.draftSource ||
    p.syncSource === "extension_store_draft" ||
    p.syncSource === "admin_quick_paste" ||
    String(p.id || "").startsWith("DRAFT-")
  );
  const hasExplicitImages = Array.isArray(p.images) && p.images.length > 0;
  const rawGalleryImgs = [
    ...(hasExplicitImages ? p.images : []),
    ...(p.imageUrl ? [p.imageUrl] : []),
    ...(!hasExplicitImages && !p._galleryCleared && Array.isArray(p.fbPhotos) ? p.fbPhotos : [])
  ].filter((v, i, a) => v && !v.includes("unsplash.com") && a.indexOf(v) === i);
  const hasRealStoreGallery = isStoreDraft && rawGalleryImgs.length > 0;
  currentApprovalHasStoreGallery = hasRealStoreGallery;

  const isBrand = p.brandVerified !== undefined ? Boolean(p.brandVerified) : isBrandVerifiable(p.title, p.description);
  selectedMoldIndex = -1;
  const cleanVisualQuery = sanitizeAdminVisualQuery(p.title || "", p.detectedBrand || p.brand || "");
  const lensInput = document.getElementById("approval-lens-search-input");
  const searchInput = document.getElementById("approval-search-query-input");
  if (lensInput) lensInput.value = cleanVisualQuery;
  if (searchInput) searchInput.value = cleanVisualQuery;

  if (hasRealStoreGallery) {
    pendingApprovalImages = [...rawGalleryImgs];
    if (lensContainer) lensContainer.style.display = "none";
    if (webBox) webBox.style.display = "none";
    if (optionalBar) optionalBar.style.display = "flex";
    if (lensBadge) {
      lensBadge.textContent = "OPCIONAL (GALERÍA REAL LISTA)";
      lensBadge.style.background = "#ecfdf5";
      lensBadge.style.color = "#047857";
    }
    if (badgeEl) {
      badgeEl.textContent = `🛒 BORRADOR TIENDA // ${rawGalleryImgs.length} FOTOS REALES`;
      badgeEl.style.background = "#ecfdf5";
      badgeEl.style.color = "#065f46";
      badgeEl.style.borderColor = "#6ee7b7";
    }
    if (btnConfirm) {
      btnConfirm.disabled = false;
      btnConfirm.style.opacity = "1";
      btnConfirm.style.cursor = "pointer";
    }
  } else if (isBrand) {
    if (optionalBar) optionalBar.style.display = "none";
    if (webBox) webBox.style.display = "block";
    if (lensContainer) lensContainer.style.display = "none";
    if (badgeEl) {
      badgeEl.textContent = "🛡️ MARCA VERIFICADA // FOTO OFICIAL";
      badgeEl.style.background = "#ecfdf5";
      badgeEl.style.color = "#047857";
      badgeEl.style.borderColor = "#6ee7b7";
    }

    pendingApprovalImages = [...rawGalleryImgs];

    if (btnConfirm) {
      btnConfirm.disabled = pendingApprovalImages.length === 0;
      btnConfirm.style.opacity = pendingApprovalImages.length === 0 ? "0.5" : "1";
      btnConfirm.style.cursor = pendingApprovalImages.length === 0 ? "not-allowed" : "pointer";
    }
    searchSuggestedWebImages(cleanVisualQuery || p.title || "");
  } else {
    // Producto Genérico / Chino: Exige selección obligatoria entre 6 moldes estilo Google Lens en vivo
    if (optionalBar) optionalBar.style.display = "none";
    if (webBox) webBox.style.display = "block";
    if (lensContainer) lensContainer.style.display = "block";
    if (lensBadge) {
      lensBadge.textContent = "SELECCIÓN OBLIGATORIA";
      lensBadge.style.background = "#fef3c7";
      lensBadge.style.color = "#b45309";
    }
    if (badgeEl) {
      badgeEl.textContent = "⚠️ GENÉRICO CHINO // SELECCIONAR MOLDE WEB";
      badgeEl.style.background = "#fffbeb";
      badgeEl.style.color = "#b45309";
      badgeEl.style.borderColor = "#fde68a";
    }

    pendingApprovalImages = [];
    const existingImgs = Array.isArray(p.images) && p.images.length > 0
      ? p.images
      : (p._galleryCleared ? [] : (Array.isArray(p.fbPhotos) ? p.fbPhotos : []));
    if (!p.hasSelectedMold) {
      if (btnConfirm) {
        btnConfirm.disabled = true;
        btnConfirm.style.opacity = "0.5";
        btnConfirm.style.cursor = "not-allowed";
        btnConfirm.title = "Selecciona cuál de las 6 opciones coincide con el diseño físico de tu producto";
      }
      pendingApprovalImages = [...existingImgs];
    } else if (p.imageUrl && !p.imageUrl.includes("unsplash.com")) {
      const otherImgs = existingImgs.filter(img => img !== p.imageUrl);
      pendingApprovalImages = [p.imageUrl, ...otherImgs];
      if (btnConfirm) {
        btnConfirm.disabled = false;
        btnConfirm.style.opacity = "1";
        btnConfirm.style.cursor = "pointer";
      }
    }

    loadLiveWebMoldsForProduct(p, cleanVisualQuery);
    searchSuggestedWebImages(cleanVisualQuery || p.title || "");
  }

  setApprovalPublicationMode(initialMode);
  renderApprovalImagesGrid();

  modal.style.display = "flex";
  if (typeof window.syncModalScrollLock === "function") {
    window.syncModalScrollLock();
  }
}

export async function searchSuggestedWebImages(forcedQuery = null) {
  const queryInput = document.getElementById("approval-search-query-input");
  const titleInput = document.getElementById("approval-product-title-input");
  const rawQ = (forcedQuery || (queryInput ? queryInput.value : "") || (titleInput ? titleInput.value : "")).trim();
  const query = sanitizeAdminVisualQuery(rawQ) || rawQ;

  if (!query) {
    showToast("Escribe un término de búsqueda para buscar fotos de estudio.", "warning");
    return;
  }

  const loadingEl = document.getElementById("approval-web-loading");
  const gridEl = document.getElementById("approval-web-suggestions");
  const emptyEl = document.getElementById("approval-web-empty");
  const btnSearch = document.getElementById("btn-approval-search-web");

  if (loadingEl) loadingEl.style.display = "block";
  if (gridEl) gridEl.innerHTML = "";
  if (emptyEl) emptyEl.style.display = "none";
  if (btnSearch) btnSearch.disabled = true;

  try {
    const results = await searchProductImagesFromWeb(query, 12);

    if (results.length === 0) {
      if (emptyEl) emptyEl.style.display = "block";
    } else {
      if (gridEl) {
        gridEl.innerHTML = results.map(r => {
          const safeUrl = (r.imageUrl || "").replace(/'/g, "\\'");
          const safeThumb = (r.thumbnail || "").replace(/'/g, "\\'");
          const safeSource = (r.source || "Web").replace(/'/g, "\\'");
          return `
            <div class="web-suggestion-card" onclick="selectWebSuggestion('${safeUrl}', '${safeSource}', '${safeThumb}')" title="Clic para adoptar esta foto oficial" style="cursor: pointer; position: relative; border-radius: 6px; overflow: hidden; border: 1.5px solid #cbd5e1; background: #fff; padding: 4px; display: flex; flex-direction: column; align-items: center; justify-content: space-between; transition: all 0.15s ease;">
              <div style="width: 100%; aspect-ratio: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; background: #f8fafc; border-radius: 4px;">
                <img src="${r.thumbnail || r.imageUrl}" alt="${r.title}" loading="lazy" style="width: 100%; height: 100%; object-fit: contain;">
              </div>
              <div style="width: 100%; display: flex; justify-content: space-between; align-items: center; margin-top: 4px; font-size: 0.62rem; font-family: var(--font-mono); color: #64748b;">
                <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 60px;">${r.source || 'web'}</span>
                <span style="color: #0284c7; font-weight: 800;">+ Usar</span>
              </div>
            </div>
          `;
        }).join("");
      }
    }
  } catch (err) {
    console.warn("Error en búsqueda de fotos de estudio:", err);
    if (emptyEl) emptyEl.style.display = "block";
  } finally {
    if (loadingEl) loadingEl.style.display = "none";
    if (btnSearch) btnSearch.disabled = false;
  }
}

export async function selectWebSuggestion(imageUrl, sourceName = "Web", fallbackUrl = null) {
  showToast(`Descargando y adaptando foto (${sourceName})...`, "info");
  try {
    const dataUrl = await fetchImageAsDataUrl(imageUrl, fallbackUrl);
    if (!dataUrl || !dataUrl.startsWith("data:image")) {
      throw new Error("No se pudo obtener imagen en formato dataUrl");
    }

    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = dataUrl;
    });

    const canvas = document.createElement("canvas");
    const size = 800;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, size, size);

    const padding = size * 0.08;
    const maxDim = size - (padding * 2);
    let srcW = img.width || img.naturalWidth;
    let srcH = img.height || img.naturalHeight;
    let destW = srcW;
    let destH = srcH;

    if (destW > maxDim || destH > maxDim) {
      if (destW > destH) {
        destH = Math.round((destH * maxDim) / destW);
        destW = maxDim;
      } else {
        destW = Math.round((destW * maxDim) / destH);
        destH = maxDim;
      }
    } else if (destW < maxDim && destH < maxDim) {
      const scale = maxDim / Math.max(destW, destH);
      destW = Math.round(destW * scale);
      destH = Math.round(destH * scale);
    }

    const posX = Math.round((size - destW) / 2);
    const posY = Math.round((size - destH) / 2);
    ctx.drawImage(img, posX, posY, destW, destH);

    const optimizedDataUrl = canvas.toDataURL("image/webp", 0.85);
    if (!pendingApprovalImages.includes(optimizedDataUrl)) {
      pendingApprovalImages.push(optimizedDataUrl);
      renderApprovalImagesGrid();
      showToast(`✓ Foto adoptada con éxito desde ${sourceName}.`, "success");
    } else {
      showToast("Esta foto ya fue agregada.", "info");
    }
  } catch (err) {
    showToast(`Error al adoptar imagen: ${err.message}`, "error");
  }
}

export async function handleApprovalImageSelect(event) {
  const files = event.target.files;
  if (!files || files.length === 0) return;

  showToast(`Procesando ${files.length} foto(s) real(es)...`, "info");
  for (let i = 0; i < files.length; i++) {
    try {
      const optimizedDataUrl = await optimizeImageForCatalog(files[i]);
      if (optimizedDataUrl && !pendingApprovalImages.includes(optimizedDataUrl)) {
        pendingApprovalImages.push(optimizedDataUrl);
      }
    } catch (err) {
      console.warn("Error procesando imagen:", err);
    }
  }

  // Reset del input para permitir agregar más fotos subsecuentes
  event.target.value = "";
  renderApprovalImagesGrid();
  showToast(`✓ ${pendingApprovalImages.length} foto(s) real(es) listas.`, "success");
}

export async function regenerateApprovalDescriptionWithAi() {
  const productId = document.getElementById("approval-product-id")?.value;
  const p = (vm ? vm.catalog : []).find(x => (x.id === productId || x.reward_id === productId));
  if (!p) {
    showToast("No se encontró el producto a regenerar.", "warning");
    return;
  }

  const btn = document.getElementById("btn-approval-regenerate-ai");
  const textSpan = document.getElementById("btn-approval-regenerate-text");
  const origText = textSpan ? textSpan.textContent : "Regenerar Ficha con IA";
  if (btn) btn.disabled = true;
  if (textSpan) textSpan.textContent = "Regenerando con IA...";

  try {
    const titleEl = document.getElementById("approval-product-title-input");
    const title = titleEl?.value?.trim() || p.title;
    const rawDesc = p.rawDescription || p.raw_description || p.description || p.title;
    const aiRes = await cleanCatalogDescriptionWithMeta(title, rawDesc, {
      brand: p.detectedBrand || p.brand || "",
      variant: p.variant || "",
      category: p.category || "",
      ...(Array.isArray(p.extrasList) && p.extrasList.length > 0 ? { extras_lista: p.extrasList } : {})
    });
    const generated = aiRes?.descripcion || aiRes?.catalogDescription;
    if (generated) {
      const descInput = document.getElementById("approval-product-desc-input");
      if (descInput) descInput.value = generated;
      p.description = generated;
      const aiTags = parseAdminTagsInput(aiRes?.etiquetas || aiRes?.seoTags || []);
      if (aiTags.length > 0) {
        const tagsInput = document.getElementById("approval-product-tags-input");
        if (tagsInput) tagsInput.value = aiTags.join(", ");
        p.seoTags = aiTags;
        p.tags = aiTags;
      }
      if (aiRes?.aiProvider) {
        if (aiRes.detectedBrand && !p.detectedBrand) {
          p.detectedBrand = aiRes.detectedBrand;
          if (!p.brand) p.brand = aiRes.detectedBrand;
        }
        const nextTitle = aiRes.titulo_limpio || aiRes.suggestedTitle;
        if (nextTitle && titleEl && (!titleEl.value.trim() || titleEl.value.trim() === (p.title || "").trim())) {
          titleEl.value = nextTitle;
          p.title = nextTitle;
        }
      }
      showToast("✓ Ficha técnica regenerada con éxito vía IA.", "success");
    }
  } catch (err) {
    showToast(`Error al regenerar ficha: ${err.message}`, "error");
  } finally {
    if (btn) btn.disabled = false;
    if (textSpan) textSpan.textContent = origText;
  }
}

export async function confirmApprovalAndPublish() {
  const productId = document.getElementById("approval-product-id")?.value;
  if (!productId) return;
  await approveAndPublishProduct(productId);
}

export async function approveAndPublishProduct(productId) {
  const p = (vm ? vm.catalog : []).find(x => (x.id === productId || x.reward_id === productId));
  if (!p) {
    showToast("No se encontró el producto a aprobar.", "warning");
    return;
  }

  const activeApprovalImgs = pendingApprovalImages.filter(img => img && !excludedApprovalImages.has(img));
  const isBrand = p.brandVerified !== undefined ? Boolean(p.brandVerified) : isBrandVerifiable(p.title, p.description);
  if (!isBrand && !currentApprovalHasStoreGallery && activeApprovalImgs.length === 0) {
    showToast("⚠️ Producto genérico/chino: Debes seleccionar cuál de las 6 opciones coincide con el molde físico de tu producto antes de dar Luz Verde.", "warning");
    openApprovalModal(productId);
    return;
  }

  if (activeApprovalImgs.length === 0) {
    showToast("Debes agregar o marcar al menos una foto real del producto antes de dar luz verde.", "warning");
    openApprovalModal(productId);
    return;
  }

  const titleInput = document.getElementById("approval-product-title-input");
  const descInput = document.getElementById("approval-product-desc-input");
  const tagsInput = document.getElementById("approval-product-tags-input");
  const newTitle = titleInput ? titleInput.value.trim() : (p.title || "");
  const newDesc = descInput ? descInput.value.trim() : (p.description || "");
  const approvalSeoTags = tagsInput
    ? parseAdminTagsInput(tagsInput.value)
    : (Array.isArray(p.seoTags) ? p.seoTags : (Array.isArray(p.tags) ? p.tags : []));

  if (!newTitle) {
    showToast("El producto debe tener un título.", "warning");
    return;
  }

  const modeEl = document.getElementById("approval-reward-type");
  const mode = modeEl ? modeEl.value : (p.rewardType || "PARTIAL_DISCOUNT");

  const approvalFieldChecks = [
    [document.getElementById("approval-stock"), "El stock"],
    [document.getElementById("approval-price-usd"), "El precio venta USD"],
    [document.getElementById("approval-price-nio"), "El precio venta NIO"],
    [document.getElementById("approval-purchase-price-usd"), "El costo final / unidad"],
    [document.getElementById("approval-discount-pct"), "El tope WP (%)"]
  ];
  if (mode === "INCOMING") {
    approvalFieldChecks.push(
      [document.getElementById("approval-incoming-presale-usd"), "El precio rebajado apartado (USD)"],
      [document.getElementById("approval-incoming-points-cost"), "El descuento extra en puntos (WP)"]
    );
  } else if (mode === "FREE_REWARD") {
    approvalFieldChecks.push(
      [document.getElementById("approval-points-cost"), "El costo en Wired Points"]
    );
  }
  for (const [el, label] of approvalFieldChecks) {
    const chk = validateNonNegativeField(el, label, { allowEmpty: true });
    if (!chk.ok) {
      showToast(chk.error, "error");
      return;
    }
  }
  if (mode === "COMBO") {
    const listEl = document.getElementById("approval-combo-items-list");
    if (listEl && typeof listEl.querySelectorAll === "function") {
      const comboNumInputs = listEl.querySelectorAll('input[type="number"]');
      for (const inp of comboNumInputs) {
        const chk = validateNonNegativeField(inp, "El precio del artículo del combo", { allowEmpty: true });
        if (!chk.ok) {
          showToast(chk.error, "error");
          return;
        }
      }
    }
    for (let i = 0; i < approvalComboItems.length; i++) {
      const it = approvalComboItems[i];
      if (Number(it.priceUsd) < 0 || Number(it.residualPriceUsd) < 0 || Number(it.residualDiscountPct ?? it.residualMaxDiscountPct ?? 0) < 0) {
        showToast(`⚠️ El artículo #${i + 1} del combo no puede tener valores negativos.`, "error");
        return;
      }
    }
  }

  const rawStock = parseInt(document.getElementById("approval-stock")?.value, 10);
  const stock = Number.isFinite(rawStock) ? rawStock : Number(p.stock ?? 1);
  if (!Number.isFinite(stock) || stock < 0) {
    showToast("⚠️ El stock no puede ser negativo.", "error");
    return;
  }
  const rawPriceUsd = parseFloat(document.getElementById("approval-price-usd")?.value);
  const priceUsd = Number((Number.isFinite(rawPriceUsd) ? rawPriceUsd : (Number(p.priceUsd) || 0)).toFixed(2));
  const rawPriceNio = parseFloat(document.getElementById("approval-price-nio")?.value);
  const priceNio = Math.round(
    (Number.isFinite(rawPriceNio) && rawPriceNio > 0)
      ? rawPriceNio
      : (priceUsd > 0 ? (priceUsd * 37.0) : (Number(p.priceNio) || 0))
  );
  const rawPurchaseUsd = parseFloat(document.getElementById("approval-purchase-price-usd")?.value);
  const purchasePriceUsd = Number((Number.isFinite(rawPurchaseUsd) ? rawPurchaseUsd : (Number(p.purchasePriceUsd) || 0)).toFixed(2));
  const rawDiscPct = parseFloat(document.getElementById("approval-discount-pct")?.value);
  const maxPctLimit = mode === "COMBO" ? 80 : 30;
  const discPct = Math.min(maxPctLimit, Math.round(Number.isFinite(rawDiscPct) ? rawDiscPct : (Number(p.maxDiscountPct) || 0)));
  if (priceUsd < 0 || priceNio < 0 || purchasePriceUsd < 0 || discPct < 0) {
    showToast("⚠️ No se permiten valores negativos al publicar.", "error");
    return;
  }

  if (mode !== "FREE_REWARD" && priceUsd <= 0) {
    showToast("⚠️ Ingresa manualmente tu precio de venta antes de publicar.", "warning");
    return;
  }

  if (mode === "INCOMING") {
    const arrivalStr = document.getElementById("approval-incoming-arrival")?.value || "";
    if (!arrivalStr || isNaN(new Date(arrivalStr).getTime())) {
      showToast("⚠️ Ingresa la fecha estimada de llegada para la preventa EN CAMINO.", "warning");
      return;
    }
  }
  if (mode === "COMBO" && approvalComboItems.length < 2) {
    showToast("⚠️ Un COMBO requiere al menos 2 artículos en comboData.items.", "warning");
    return;
  }

  const btn = document.getElementById("btn-confirm-approval");
  const origText = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Publicando en Catálogo...";
  }

  try {
    const finalApprovalImgs = [...activeApprovalImgs];
    if (finalApprovalImgs.length > 1) {
      const safeIdx = finalApprovalImgs.findIndex(img => img && (img.startsWith("data:image") || img.startsWith("blob:") || (!img.includes("fbcdn.net") && !img.includes("scontent."))));
      if (safeIdx > 0 && !currentApprovalHasStoreGallery) {
        const [safeItem] = finalApprovalImgs.splice(safeIdx, 1);
        finalApprovalImgs.unshift(safeItem);
      }
    }
    const safeCover = finalApprovalImgs.find(img => img && (img.startsWith("data:image") || img.startsWith("blob:") || (!img.includes("fbcdn.net") && !img.includes("scontent."))));

    const baseJson = typeof p.toJSON === "function" ? p.toJSON() : { ...p };
    const updates = {
      ...baseJson,
      title: newTitle,
      description: newDesc,
      seoTags: approvalSeoTags,
      seo_tags: approvalSeoTags,
      tags: approvalSeoTags,
      images: finalApprovalImgs,
      imageUrl: currentApprovalHasStoreGallery ? (finalApprovalImgs[0] || "") : (safeCover || finalApprovalImgs[0] || ""),
      hasSelectedMold: true,
      has_selected_mold: true,
      isDraft: false,
      is_draft: false,
      sourcePriceUsd: Number(p.sourcePriceUsd || 0),
      sourcePriceNio: Number(p.sourcePriceNio || 0),
      purchasePriceUsd,
      stock,
      updated_at: new Date().toISOString()
    };

    if (mode === "INCOMING") {
      const rawPresaleUsd = parseFloat(document.getElementById("approval-incoming-presale-usd")?.value);
      const presaleUsd = Math.max(0, Number((Number.isFinite(rawPresaleUsd) ? rawPresaleUsd : priceUsd).toFixed(2)));
      const discUsd = Math.max(0, Number((priceUsd - presaleUsd).toFixed(2)));
      const arrivalIso = new Date(document.getElementById("approval-incoming-arrival").value).toISOString();
      const rawIncPts = parseInt(document.getElementById("approval-incoming-points-cost")?.value, 10);
      const extraWp = Number.isFinite(rawIncPts) && rawIncPts >= 0 ? rawIncPts : Math.max(0, Number(p.pointsCost || 0));
      const extraWpDiscUsd = extraWp > 0 ? Math.min(presaleUsd, Number((extraWp / 50).toFixed(2))) : 0;
      const minCashWithWp = Math.max(0, Number((presaleUsd - extraWpDiscUsd).toFixed(2)));
      const extraWpPct = presaleUsd > 0 ? Math.round((extraWpDiscUsd / presaleUsd) * 100) : 0;
      Object.assign(updates, {
        rewardType: "INCOMING",
        reward_type: "INCOMING",
        isIncoming: true,
        is_incoming: true,
        isCombo: false,
        comboData: null,
        combo_data: null,
        status: "INCOMING",
        priceUsd,
        priceNio,
        presalePriceUsd: presaleUsd,
        presaleDiscountType: "FIXED_AMOUNT",
        presaleDiscountValue: discUsd,
        presaleDiscountUsd: discUsd,
        estimatedArrival: arrivalIso,
        estimated_arrival: arrivalIso,
        pointsCost: extraWp,
        maxDiscountPct: extraWpPct,
        maxDiscountUsd: extraWpDiscUsd,
        cashToPayUsd: minCashWithWp
      });
    } else if (mode === "FREE_REWARD") {
      const rawPts = parseInt(document.getElementById("approval-points-cost")?.value, 10);
      const pts = Number.isFinite(rawPts) ? rawPts : Number(p.pointsCost || 500);
      if (!Number.isFinite(pts) || pts <= 0) {
        showToast("⚠️ El costo en Wired Points debe ser mayor a 0 para canje 100%.", "error");
        return;
      }
      Object.assign(updates, {
        rewardType: "FREE_REWARD",
        reward_type: "FREE_REWARD",
        isIncoming: false,
        is_incoming: false,
        isCombo: false,
        comboData: null,
        combo_data: null,
        estimatedArrival: "",
        estimated_arrival: "",
        presaleDiscountType: "",
        presaleDiscountValue: 0,
        presaleDiscountUsd: 0,
        presalePriceUsd: 0,
        status: stock > 0 ? "ACTIVE" : "SOLD_OUT",
        pointsCost: pts,
        priceUsd: 0,
        priceNio: 0,
        maxDiscountPct: 0,
        maxDiscountUsd: 0,
        cashToPayUsd: 0
      });
    } else if (mode === "COMBO") {
      const maxDiscUsd = Number((priceUsd * (discPct / 100)).toFixed(2));
      const cashDue = Math.max(0, Number((priceUsd - maxDiscUsd).toFixed(2)));
      const pts = discPct > 0 ? Math.max(10, Math.round((maxDiscUsd * 50) / 10) * 10) : 0;
      Object.assign(updates, {
        rewardType: "COMBO",
        reward_type: "COMBO",
        isIncoming: false,
        is_incoming: false,
        isCombo: true,
        estimatedArrival: "",
        estimated_arrival: "",
        presaleDiscountType: "",
        presaleDiscountValue: 0,
        presaleDiscountUsd: 0,
        presalePriceUsd: 0,
        status: stock > 0 ? "ACTIVE" : "SOLD_OUT",
        priceUsd,
        priceNio,
        maxDiscountPct: discPct,
        maxDiscountUsd: maxDiscUsd,
        cashToPayUsd: cashDue,
        pointsCost: pts,
        comboData: {
          items: approvalComboItems.map((it, idx) => ({
            id: it.id || `item-${idx + 1}`,
            title: String(it.title || `Artículo ${idx + 1}`).trim(),
            description: String(it.description || "").trim(),
            imageUrl: String(it.imageUrl || finalApprovalImgs[idx] || finalApprovalImgs[0] || "").trim(),
            priceUsd: Number(Number(it.priceUsd || 0).toFixed(2)),
            residualPriceUsd: Number(Number(it.residualPriceUsd ?? it.priceUsd ?? 0).toFixed(2)),
            residualMaxDiscountPct: Number(it.residualDiscountPct ?? 0)
          }))
        }
      });
      updates.combo_data = updates.comboData;
    } else {
      const maxDiscUsd = Number((priceUsd * (discPct / 100)).toFixed(2));
      const cashDue = Math.max(0, Number((priceUsd - maxDiscUsd).toFixed(2)));
      const pts = discPct > 0 ? Math.max(10, Math.round((maxDiscUsd * 50) / 10) * 10) : 0;
      Object.assign(updates, {
        rewardType: "PARTIAL_DISCOUNT",
        reward_type: "PARTIAL_DISCOUNT",
        isIncoming: false,
        is_incoming: false,
        isCombo: false,
        comboData: null,
        combo_data: null,
        estimatedArrival: "",
        estimated_arrival: "",
        presaleDiscountType: "",
        presaleDiscountValue: 0,
        presaleDiscountUsd: 0,
        presalePriceUsd: 0,
        status: stock > 0 ? "ACTIVE" : "SOLD_OUT",
        priceUsd,
        priceNio,
        maxDiscountPct: discPct,
        maxDiscountUsd: maxDiscUsd,
        cashToPayUsd: cashDue,
        pointsCost: pts
      });
    }

    const rewardModel = new RewardModel(updates);
    await FirestoreService.saveReward(rewardModel.toJSON());
    showToast(`✓ ¡Luz verde concedida! "${updates.title}" publicado (${mode}) con ${finalApprovalImgs.length} foto(s).`, "success");

    const modal = document.getElementById("modal-fb-approval");
    if (modal) modal.style.display = "none";
    if (typeof window.syncModalScrollLock === "function") {
      window.syncModalScrollLock();
    }

    if (vm && typeof vm.refreshData === "function") {
      await vm.refreshData({ force: true });
    }
    if (!updates.isDraft && updates.status !== "PENDING_APPROVAL" && updates.status !== "PENDING_IMAGE" && productId) {
      selectedDraftIdsForCombo.delete(String(productId));
    }
    syncDraftComboSelectionWithCatalog(vm?.catalog || []);
    if (typeof window.filterCatalogAdmin === "function") {
      window.filterCatalogAdmin();
    }

    // Flujo guiado: si existe otro producto genérico esperando molde, abrirlo automáticamente
    const remainingGeneric = (vm ? vm.catalog : []).find(x => 
      (x.status === "PENDING_APPROVAL" || x.status === "PENDING_IMAGE") &&
      !x.brandVerified &&
      !isBrandVerifiable(x.title, x.description) &&
      !x.hasSelectedMold &&
      x.id !== productId &&
      x.reward_id !== productId
    );

    if (remainingGeneric) {
      setTimeout(() => {
        showToast(`⚡ Abriendo selección de molde para "${remainingGeneric.title}"...`, "info");
        openApprovalModal(remainingGeneric.id || remainingGeneric.reward_id);
      }, 500);
    }
  } catch (err) {
    showToast(`Error al publicar producto: ${err.message}`, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText || "🟢 DAR LUZ VERDE / PUBLICAR EN CATÁLOGO";
    }
  }
}

export async function approveAllBrandVerifiedProducts() {
  const catalog = (vm && vm.catalog) ? vm.catalog : [];
  const allVerifiedPending = catalog.filter(p => {
    const isPending = p.status === "PENDING_APPROVAL" || p.status === "PENDING_IMAGE";
    const isBrand = p.brandVerified !== undefined ? Boolean(p.brandVerified) : isBrandVerifiable(p.title, p.description);
    const hasImage = Boolean((p.imageUrl && !p.imageUrl.includes("unsplash.com") && !/(brak[-_]?zdj|no[-_]?image|placeholder|sin[-_]?foto)/i.test(p.imageUrl)) || (Array.isArray(p.images) && p.images.length > 0));
    return isPending && isBrand && hasImage;
  });
  const verifiedPending = allVerifiedPending.filter(p => p.rewardType === "FREE_REWARD" || Number(p.priceUsd || 0) > 0);
  const skippedZeroPrice = allVerifiedPending.length - verifiedPending.length;

  if (verifiedPending.length === 0) {
    showToast(
      skippedZeroPrice > 0
        ? `⚠️ ${skippedZeroPrice} producto(s) de marca verificada omitido(s) por tener precio $0.00 USD.`
        : "No hay productos de marca verificada pendientes con fotografía oficial.",
      skippedZeroPrice > 0 ? "warning" : "info"
    );
    return;
  }

  showToast(`Aprobando en lote ${verifiedPending.length} producto(s) de marca verificada a precio plano...`, "info");

  try {
    for (const p of verifiedPending) {
      p.status = "ACTIVE";
      p.isDraft = false;
      p.maxDiscountPct = 0;
      p.pointsCost = 0;
      p.maxDiscountUsd = 0;
      p.cashToPayUsd = p.priceUsd;
      p.updated_at = new Date().toISOString();
      const payload = typeof p.toJSON === "function" ? p.toJSON() : { ...p };
      await FirestoreService.saveReward(payload);
    }

    const skippedNote = skippedZeroPrice > 0 ? ` (${skippedZeroPrice} omitido(s) por precio $0.00 USD)` : "";
    showToast(`✓ ¡Luz verde masiva concedida! ${verifiedPending.length} producto(s) de marca verificada ahora están activos en el catálogo.${skippedNote}`, "success");

    if (vm && typeof vm.refreshData === "function") {
      await vm.refreshData({ force: true });
    }
    syncDraftComboSelectionWithCatalog(vm?.catalog || []);
    if (typeof window.filterCatalogAdmin === "function") {
      window.filterCatalogAdmin();
    }
  } catch (err) {
    showToast(`Error al aprobar productos en lote: ${err.message}`, "error");
  }
}

export function bindAdminInvoiceBatchWindowHandlers() {
  if (typeof window === "undefined") return;
  window.generateComboDescriptionWithAI = generateComboDescriptionWithAI;
  window.toggleFbAssistantCheckboxes = toggleFbAssistantCheckboxes;
  window.addComboItemTab = addComboItemTab;
  window.removeComboItemTab = removeComboItemTab;
  window.selectComboItemTab = selectComboItemTab;
  window.onActiveComboItemChange = onActiveComboItemChange;
  window.updateComboLiveSummary = updateComboLiveSummary;
  window.setProductMainType = setProductMainType;
  window.triggerFacebookCloudSync = triggerFacebookCloudSync;
  window.openFbSyncAssistantModal = openFbSyncAssistantModal;
  window.renderFbDetectedListings = renderFbDetectedListings;
  window.removeFbAssistantListing = removeFbAssistantListing;
  window.importSingleFbListingInput = importSingleFbListingInput;
  window.importSelectedFacebookListings = importSelectedFacebookListings;
  window.openApprovalModal = openApprovalModal;
  window.handleApprovalImageSelect = handleApprovalImageSelect;
  window.removeApprovalImage = removeApprovalImage;
  window.moveApprovalImage = moveApprovalImage;
  window.setApprovalMainImage = setApprovalMainImage;
  window.toggleApprovalImageKeep = toggleApprovalImageKeep;
  window.removeExcludedApprovalImages = removeExcludedApprovalImages;
  window.toggleOptionalWebSearchInApproval = toggleOptionalWebSearchInApproval;
  window.setApprovalPublicationMode = setApprovalPublicationMode;
  window.onApprovalPriceUsdInput = onApprovalPriceUsdInput;
  window.onApprovalPriceNioInput = onApprovalPriceNioInput;
  window.setApprovalDiscountPreset = setApprovalDiscountPreset;
  window.syncApprovalCommercialSummary = syncApprovalCommercialSummary;
  window.onApprovalComboItemChange = onApprovalComboItemChange;
  window.addApprovalComboItem = addApprovalComboItem;
  window.removeApprovalComboItem = removeApprovalComboItem;
  window.generateApprovalComboDescWithAi = generateApprovalComboDescWithAi;
  window.openNewProductEditorFromApproval = openNewProductEditorFromApproval;
  window.openComboBuilderFromDrafts = openComboBuilderFromDrafts;
  window.isCatalogItemPendingDraft = isCatalogItemPendingDraft;
  window.getSelectedDraftIdsForCombo = getSelectedDraftIdsForCombo;
  window.pruneDraftComboSelection = pruneDraftComboSelection;
  window.updateDraftComboSelectionBar = updateDraftComboSelectionBar;
  window.syncDraftComboSelectionWithCatalog = syncDraftComboSelectionWithCatalog;
  window.toggleDraftComboSelection = toggleDraftComboSelection;
  window.clearDraftComboSelection = clearDraftComboSelection;
  window.sanitizeAdminVisualQuery = sanitizeAdminVisualQuery;
  window.regenerateApprovalDescriptionWithAi = regenerateApprovalDescriptionWithAi;
  window.confirmApprovalAndPublish = confirmApprovalAndPublish;
  window.approveAndPublishProduct = approveAndPublishProduct;
  window.searchSuggestedWebImages = searchSuggestedWebImages;
  window.selectWebSuggestion = selectWebSuggestion;
  window.selectMoldCandidate = selectMoldCandidate;
  window.approveAllBrandVerifiedProducts = approveAllBrandVerifiedProducts;
  window.isBrandVerifiable = isBrandVerifiable;
  window.loadLiveWebMoldsForProduct = loadLiveWebMoldsForProduct;
  window.reloadLiveWebMoldsWithQuery = reloadLiveWebMoldsWithQuery;
  window.openProductInGoogleLens = openProductInGoogleLens;
  window.togglePasteLensInput = togglePasteLensInput;
  window.adoptPastedLensUrl = adoptPastedLensUrl;
  window.autoExpandAdminTextarea = autoExpandAdminTextarea;
  window.handleDescKeydown = handleDescKeydown;
}
bindAdminInvoiceBatchWindowHandlers();
