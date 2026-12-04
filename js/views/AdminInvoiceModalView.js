/**
 * Vista / Subcontrolador: Modal de Emisión de Factura Digital Individual (1 Página)
 */
import { InvoiceTemplateService } from "../services/InvoiceTemplateService.js";
import { FirestoreService } from "../services/FirestoreService.js";

let vm = null;
let showToast = () => {};
let closeModal = (modalId) => {
  const el = document.getElementById(modalId);
  if (el) el.style.display = "none";
  if (typeof window !== "undefined" && typeof window.syncModalScrollLock === "function") {
    window.syncModalScrollLock();
  }
};
let getSelectedPaperDimensions = () => ({ name: 'Carta (Letter)', widthMm: 215.9, heightMm: 279.4, cssSize: 'letter portrait' });
let renderTokensTable = () => {};

export function initAdminInvoiceModalView(deps) {
  if (deps) {
    if (deps.vm) vm = deps.vm;
    if (deps.showToast) showToast = deps.showToast;
    if (deps.closeModal) closeModal = deps.closeModal;
    if (deps.getSelectedPaperDimensions) getSelectedPaperDimensions = deps.getSelectedPaperDimensions;
    if (deps.renderTokensTable) renderTokensTable = deps.renderTokensTable;
  }
}

let currentSingleInvoiceTokenCode = null;

function escapeHtmlAttr(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getInvoiceItemRows(tbody) {
  if (!tbody) return [];
  return Array.from(tbody.children || []).filter(el => (el.tagName || "").toUpperCase() === "TR");
}

function renderSingleInvoiceCatalogPicker(catalog = []) {
  const catalogSelect = document.getElementById("s-inv-catalog-preset-select");
  if (catalogSelect) {
    catalogSelect.innerHTML = '<option value="">📦 + Rápido 1 producto...</option>';
    catalog.forEach(p => {
      const title = escapeHtmlAttr(p.title || "Producto");
      const id = escapeHtmlAttr(p.id);
      catalogSelect.innerHTML += `<option value="${id}">${title}</option>`;
    });
  }

  const checklist = document.getElementById("s-inv-catalog-checklist");
  if (!checklist) return;

  checklist.innerHTML = "";
  if (!catalog || catalog.length === 0) {
    const emptyEl = document.createElement("div");
    emptyEl.className = "copland-catalog-empty";
    emptyEl.textContent = "No hay productos disponibles en el catálogo.";
    checklist.appendChild(emptyEl);
    syncCatalogSelectionBadges();
    return;
  }

  catalog.forEach(p => {
    const prodId = String(p.id || "");
    const title = String(p.title || "Producto");

    const label = document.createElement("label");
    label.className = "copland-catalog-check-item";
    label.setAttribute("data-title", title.toLowerCase());
    label.setAttribute("data-catalog-id", prodId);

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "copland-catalog-checkbox";
    cb.value = prodId;
    cb.setAttribute("data-catalog-id", prodId);
    cb.addEventListener("change", () => {
      toggleCatalogProductInSingleInvoice(prodId, Boolean(cb.checked));
    });

    const nameSpan = document.createElement("span");
    nameSpan.className = "copland-catalog-item-name";
    nameSpan.textContent = title;

    const metaSpan = document.createElement("span");
    metaSpan.className = "copland-catalog-item-meta";
    if (p.rewardType === "COMBO") {
      metaSpan.textContent = "COMBO";
    } else if (typeof p.stock === "number") {
      metaSpan.textContent = p.stock > 0 ? `Stock: ${p.stock}` : "Agotado";
    } else {
      metaSpan.textContent = "Catálogo";
    }

    label.appendChild(cb);
    label.appendChild(nameSpan);
    label.appendChild(metaSpan);
    checklist.appendChild(label);
  });

  syncCatalogSelectionBadges();
}

function syncCatalogSelectionBadges() {
  const checklist = document.getElementById("s-inv-catalog-checklist");
  let selectedCount = 0;

  if (checklist) {
    const items = Array.from(checklist.children || []).filter(el => el.classList && el.classList.contains("copland-catalog-check-item"));
    items.forEach(item => {
      const cb = item.querySelector(".copland-catalog-checkbox");
      const checked = Boolean(cb && cb.checked);
      if (checked) selectedCount++;
      item.classList.toggle("is-selected", checked);
    });
  }

  const badge = document.getElementById("s-inv-catalog-selected-badge");
  if (badge) badge.textContent = String(selectedCount);

  const summary = document.getElementById("s-inv-catalog-picker-summary");
  if (summary) {
    summary.textContent = `${selectedCount} seleccionado${selectedCount === 1 ? "" : "s"}`;
  }
}

function toggleSingleInvoiceCatalogPicker(forceState) {
  const panel = document.getElementById("s-inv-catalog-multi-panel");
  const btn = document.getElementById("s-inv-catalog-multi-btn");
  if (!panel) return;

  const isVisible = panel.style.display !== "none" && panel.style.display !== "";
  const nextOpen = typeof forceState === "boolean" ? forceState : !isVisible;
  panel.style.display = nextOpen ? "block" : "none";
  if (btn) {
    btn.classList.toggle("is-open", nextOpen);
    btn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
  }
  if (nextOpen) {
    const searchInput = document.getElementById("s-inv-catalog-search");
    if (searchInput && typeof searchInput.focus === "function") searchInput.focus();
  }
}

function filterSingleInvoiceCatalogList(query = "") {
  const checklist = document.getElementById("s-inv-catalog-checklist");
  if (!checklist) return;
  const q = String(query || "").trim().toLowerCase();
  const items = Array.from(checklist.children || []).filter(el => el.classList && el.classList.contains("copland-catalog-check-item"));
  let visibleCount = 0;

  items.forEach(item => {
    const title = item.getAttribute("data-title") || "";
    const match = !q || title.includes(q);
    item.style.display = match ? "" : "none";
    if (match) visibleCount++;
  });

  let emptyFilterEl = document.getElementById("s-inv-catalog-empty-filter");
  if (items.length > 0 && visibleCount === 0) {
    if (!emptyFilterEl) {
      emptyFilterEl = document.createElement("div");
      emptyFilterEl.id = "s-inv-catalog-empty-filter";
      emptyFilterEl.className = "copland-catalog-empty";
      emptyFilterEl.textContent = "Sin coincidencias en el catálogo.";
      checklist.appendChild(emptyFilterEl);
    }
    emptyFilterEl.style.display = "block";
  } else if (emptyFilterEl) {
    emptyFilterEl.style.display = "none";
  }
}

function resolveLainDesignIdx(rawIdx, folio) {
  const designs = InvoiceTemplateService.getDigitalExclusiveDesignsList() || [];
  const total = designs.length || 20;
  if (rawIdx !== undefined && rawIdx !== null && rawIdx !== "") {
    const parsed = Number(rawIdx);
    if (!isNaN(parsed) && parsed >= 0) {
      return Math.floor(parsed) % total;
    }
  }
  const folioNum = parseInt(String(folio || "").replace(/\D/g, ""), 10);
  if (!isNaN(folioNum) && folioNum >= 0) {
    return folioNum % total;
  }
  return 0;
}

function openSingleDigitalInvoiceModal(targetTokenCode = null, forceEdit = false) {
  const modal = document.getElementById("modal-single-digital-invoice");
  if (!modal) return;

  currentSingleInvoiceTokenCode = targetTokenCode;

  renderSingleInvoiceCatalogPicker((vm && vm.catalog) ? vm.catalog : []);
  const searchEl = document.getElementById("s-inv-catalog-search");
  if (searchEl) searchEl.value = "";
  toggleSingleInvoiceCatalogPicker(false);

  const today = new Date();
  const dateInput = document.getElementById("s-inv-date");
  if (dateInput) dateInput.value = today.toISOString().split("T")[0];
  const timeInput = document.getElementById("s-inv-time");
  if (timeInput) timeInput.value = today.toLocaleTimeString("es-NI", { hour: "2-digit", minute: "2-digit" });

  const datePreview = document.getElementById("s-inv-date-preview");
  if (datePreview) {
    const dVal = (dateInput ? dateInput.value : today.toISOString().split("T")[0]);
    const parts = dVal.split("-");
    datePreview.textContent = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dVal;
  }
  const timePreview = document.getElementById("s-inv-time-preview");
  if (timePreview) timePreview.textContent = timeInput ? timeInput.value : today.toLocaleTimeString("es-NI", { hour: "2-digit", minute: "2-digit" });

  const token = targetTokenCode ? (vm.tokens || []).find(t => t.tokenCode === targetTokenCode) : null;
  const inv = token && token.invoiceData ? token.invoiceData : null;

  if (token) {
    const folioEl = document.getElementById("s-inv-folio");
    if (folioEl) folioEl.value = token.invoiceFolio;
    const pinEl = document.getElementById("s-inv-pin-val");
    if (pinEl) pinEl.value = token.securityPin || Math.floor(1000 + Math.random() * 9000).toString();
    const ptsEl = document.getElementById("s-inv-points-val");
    if (ptsEl) ptsEl.value = token.pointsValue || 0;
    const chk = document.getElementById("s-inv-enable-points");
    if (chk) chk.checked = token.pointsValue > 0;
    toggleSingleInvoicePointsFields(token.pointsValue > 0);

    if (inv) {
      const nameEl = document.getElementById("s-inv-client-name");
      if (nameEl) nameEl.value = inv.clientName || "";
      const phoneEl = document.getElementById("s-inv-client-phone");
      if (phoneEl) phoneEl.value = inv.clientPhone || "";
      const currEl = document.getElementById("s-inv-currency");
      if (currEl) { currEl.value = inv.currency || "USD"; updateSingleInvoiceCurrency(); }
      const pmEl = document.getElementById("s-inv-payment-method");
      if (pmEl) pmEl.value = inv.paymentMethod || "Efectivo";
      if (inv.date && dateInput) {
        dateInput.value = inv.date;
        if (datePreview) {
          const parts = inv.date.split("-");
          datePreview.textContent = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : inv.date;
        }
      }
      if (inv.time && timeInput) {
        timeInput.value = inv.time;
        if (timePreview) timePreview.textContent = inv.time;
      }
      const discEl = document.getElementById("s-inv-discount-input");
      if (discEl) discEl.value = (inv.discount || 0).toFixed(2);
      const wEl = document.getElementById("s-inv-warranty-text");
      if (wEl) wEl.value = inv.warrantyText || "30 DÍAS CALENDARIO (DEFECTOS DE FÁBRICA)";
      const nEl = document.getElementById("s-inv-notes-text");
      if (nEl) nEl.value = inv.notes || "";
      const ldEl = document.getElementById("s-inv-lain-design");
      if (ldEl) {
        ldEl.value = String(resolveLainDesignIdx(inv.selectedLainDesignIdx, inv.folio || token.invoiceFolio));
      }

      const tbody = document.getElementById("s-inv-items-table-body");
      if (tbody) {
        tbody.innerHTML = "";
        if (inv.items && inv.items.length > 0) {
          inv.items.forEach(it => {
            let catId = it.catalogId || "";
            if (!catId && vm && Array.isArray(vm.catalog) && it.desc) {
              const descLower = String(it.desc).trim().toLowerCase();
              const matched = vm.catalog.find(p => String(p.title || "").trim().toLowerCase() === descLower);
              if (matched) catId = String(matched.id || "");
            }
            addSingleInvoiceItemRow(it.cant || 1, it.desc || "", it.price || 0, catId);
            if (catId) setCatalogCheckboxState(catId, true);
          });
        } else {
          addSingleInvoiceItemRow(1, "", 0);
        }
      }
    } else {
      const ldEl = document.getElementById("s-inv-lain-design");
      if (ldEl) ldEl.value = String(resolveLainDesignIdx(undefined, token.invoiceFolio));
      const tbody = document.getElementById("s-inv-items-table-body");
      if (tbody) { tbody.innerHTML = ""; addSingleInvoiceItemRow(1, "", 0); }
    }
  } else {
    refreshSingleInvoiceFolio();
    regenerateSingleInvoicePin();
    const nameEl = document.getElementById("s-inv-client-name");
    if (nameEl) nameEl.value = "";
    const phoneEl = document.getElementById("s-inv-client-phone");
    if (phoneEl) phoneEl.value = "";
    const discEl = document.getElementById("s-inv-discount-input");
    if (discEl) discEl.value = "0.00";
    const ptsEl = document.getElementById("s-inv-points-val");
    if (ptsEl) ptsEl.value = "0";
    const chk = document.getElementById("s-inv-enable-points");
    if (chk) chk.checked = true;
    toggleSingleInvoicePointsFields(true);
    const tbody = document.getElementById("s-inv-items-table-body");
    if (tbody) { tbody.innerHTML = ""; addSingleInvoiceItemRow(1, "", ""); }
    const ldEl = document.getElementById("s-inv-lain-design");
    const newFolioVal = document.getElementById("s-inv-folio")?.value || 0;
    if (ldEl) ldEl.value = String(resolveLainDesignIdx(undefined, newFolioVal));
  }

  updateSingleInvoiceLainDesignPreview();
  calcSingleInvoiceTotals();
  modal.style.display = "flex";
  if (typeof window !== "undefined" && typeof window.syncModalScrollLock === "function") {
    window.syncModalScrollLock();
  }
}

function refreshSingleInvoiceFolio() {
  const folioEl = document.getElementById("s-inv-folio");
  if (folioEl && vm) {
    const nextFolio = vm.getNextAvailableFolio();
    folioEl.value = String(nextFolio).padStart(4, "0");
  }
}

function updateSingleInvoiceCurrency() {
  const curr = document.getElementById("s-inv-currency")?.value || "USD";
  const sym = curr === "NIO" ? "C$" : "$";
  document.querySelectorAll(".s-inv-curr-label").forEach(el => {
    el.textContent = sym;
  });
  calcSingleInvoiceTotals();
}

function addSingleInvoiceItemRow(cant = 1, desc = "", price = "", catalogId = "") {
  const tbody = document.getElementById("s-inv-items-table-body");
  if (!tbody) return;

  const numericPrice = (price !== "" && price !== null && price !== undefined) ? Number(price) : NaN;
  const priceAttrVal = (!isNaN(numericPrice) && numericPrice > 0) ? numericPrice.toFixed(2) : "";
  const safeCant = Math.max(1, parseInt(cant, 10) || 1);

  const row = document.createElement("tr");
  row.className = "copland-item-row";
  row.style.borderBottom = "1px solid #e2e8f0";
  if (catalogId) {
    row.setAttribute("data-catalog-id", String(catalogId));
  }
  row.innerHTML = `
    <td class="copland-td-cant" style="text-align: center;">
      <input type="number" class="form-input s-row-cant" value="${safeCant}" min="1" step="1"
             oninput="calcSingleInvoiceTotals()">
    </td>
    <td class="copland-td-desc">
      <input type="text" class="form-input s-row-desc" value="${escapeHtmlAttr(desc)}" placeholder="Descripción del artículo..."
             autocomplete="off">
    </td>
    <td class="copland-td-price" style="text-align: right;">
      <input type="number" class="form-input s-row-price" value="${priceAttrVal}" placeholder="0.00" min="0" step="any" inputmode="decimal"
             oninput="calcSingleInvoiceTotals()">
    </td>
    <td class="copland-td-total" style="text-align: right;">
      <strong class="s-row-total" style="font-family: var(--font-mono); font-weight: 900; color: #0f172a;">$ 0.00</strong>
    </td>
    <td class="copland-td-del" style="text-align: center;">
      <button type="button" class="copland-btn-del-row" onclick="removeSingleInvoiceItemRow(this)" title="Quitar fila">✕</button>
    </td>
  `;
  tbody.appendChild(row);
  calcSingleInvoiceTotals();
}

function setCatalogCheckboxState(rewardId, checked) {
  const checklist = document.getElementById("s-inv-catalog-checklist");
  if (!checklist) return;
  const targetId = String(rewardId || "");
  const checkboxes = Array.from(checklist.querySelectorAll(".copland-catalog-checkbox"));
  checkboxes.forEach(cb => {
    if (String(cb.getAttribute("data-catalog-id") || cb.value) === targetId) {
      cb.checked = Boolean(checked);
    }
  });
  syncCatalogSelectionBadges();
}

function removeSingleInvoiceItemRow(btn) {
  const row = btn.closest("tr");
  const catalogId = row ? row.getAttribute("data-catalog-id") : null;
  if (row) row.remove();

  const tbody = document.getElementById("s-inv-items-table-body");
  if (catalogId) {
    const stillExists = getInvoiceItemRows(tbody).some(tr => tr.getAttribute("data-catalog-id") === catalogId);
    if (!stillExists) {
      setCatalogCheckboxState(catalogId, false);
    }
  }

  if (tbody && tbody.children.length === 0) {
    addSingleInvoiceItemRow(1, "", "");
  } else {
    calcSingleInvoiceTotals();
  }
}

function replaceSingleBlankInvoiceRowIfEmpty(tbody) {
  const rows = getInvoiceItemRows(tbody);
  if (rows.length === 1) {
    const firstDesc = (rows[0].querySelector(".s-row-desc")?.value || "").trim();
    const firstPrice = parseFloat(rows[0].querySelector(".s-row-price")?.value) || 0;
    const firstCatalogId = rows[0].getAttribute("data-catalog-id");
    if (!firstDesc && firstPrice === 0 && !firstCatalogId) {
      tbody.innerHTML = "";
    }
  }
}

function toggleCatalogProductInSingleInvoice(rewardId, isChecked) {
  if (!rewardId || !vm || !vm.catalog) return;
  const targetId = String(rewardId);
  const prod = vm.catalog.find(p => String(p.id) === targetId);
  if (!prod) return;

  const tbody = document.getElementById("s-inv-items-table-body");
  if (!tbody) return;

  if (isChecked) {
    const alreadyPresent = getInvoiceItemRows(tbody).some(tr => tr.getAttribute("data-catalog-id") === targetId);
    if (!alreadyPresent) {
      replaceSingleBlankInvoiceRowIfEmpty(tbody);
      // Solo toma el nombre del producto; cantidad por defecto 1; precio permanece manual (sin copiar precio de catálogo)
      addSingleInvoiceItemRow(1, prod.title || "", "", targetId);
    }
  } else {
    getInvoiceItemRows(tbody).forEach(tr => {
      if (tr.getAttribute("data-catalog-id") === targetId) {
        tr.remove();
      }
    });
    if (getInvoiceItemRows(tbody).length === 0) {
      addSingleInvoiceItemRow(1, "", "");
    } else {
      calcSingleInvoiceTotals();
    }
  }

  setCatalogCheckboxState(targetId, isChecked);
}

function clearSingleInvoiceCatalogSelection() {
  const tbody = document.getElementById("s-inv-items-table-body");
  if (tbody) {
    getInvoiceItemRows(tbody).forEach(tr => {
      if (tr.getAttribute("data-catalog-id")) {
        tr.remove();
      }
    });
    if (getInvoiceItemRows(tbody).length === 0) {
      addSingleInvoiceItemRow(1, "", "");
    } else {
      calcSingleInvoiceTotals();
    }
  }

  const checklist = document.getElementById("s-inv-catalog-checklist");
  if (checklist) {
    Array.from(checklist.querySelectorAll(".copland-catalog-checkbox")).forEach(cb => {
      cb.checked = false;
    });
  }
  syncCatalogSelectionBadges();
}

function addCatalogProductToSingleInvoice(rewardId) {
  if (!rewardId || !vm || !vm.catalog) return;
  const targetId = String(rewardId);
  const prod = vm.catalog.find(p => String(p.id) === targetId);
  if (!prod) return;

  const tbody = document.getElementById("s-inv-items-table-body");
  replaceSingleBlankInvoiceRowIfEmpty(tbody);

  // Solo toma el nombre del producto; cantidad por defecto 1; precio manual sin copiar desde catálogo
  addSingleInvoiceItemRow(1, prod.title || "", "", targetId);
  setCatalogCheckboxState(targetId, true);
  showToast(`✓ Agregado: ${prod.title} (Cant: 1 · Ingresa precio manual)`, "info");
}

function updateSingleInvoiceLainDesignPreview() {
  const selectEl = document.getElementById("s-inv-lain-design");
  const designs = InvoiceTemplateService.getDigitalExclusiveDesignsList() || [];
  if (!selectEl || designs.length === 0) return;

  const rawIdx = parseInt(selectEl.value, 10);
  const safeIdx = (!isNaN(rawIdx) && rawIdx >= 0) ? (rawIdx % designs.length) : 0;
  const design = designs[safeIdx];
  if (!design) return;

  const layerEl = document.getElementById("s-inv-lain-preview-layer");
  const counterEl = document.getElementById("s-inv-lain-preview-counter");
  const titleEl = document.getElementById("s-inv-lain-preview-title");
  const kanjiEl = document.getElementById("s-inv-lain-preview-kanji");
  const subEl = document.getElementById("s-inv-lain-preview-sub");
  const protocolEl = document.getElementById("s-inv-lain-preview-protocol");
  const snEl = document.getElementById("s-inv-lain-preview-sn");
  const svgEl = document.getElementById("s-inv-lain-preview-svg");
  const chipEl = document.getElementById("s-inv-lain-preview-chip");
  const specEl = document.getElementById("s-inv-lain-preview-spec");
  const quoteEl = document.getElementById("s-inv-lain-preview-quote");

  if (layerEl) layerEl.textContent = design.layer || `DIGITAL LAYER: ${String(safeIdx + 1).padStart(2, "0")}`;
  if (counterEl) counterEl.textContent = `${String(safeIdx + 1).padStart(2, "0")} / ${designs.length}`;
  if (titleEl) titleEl.textContent = design.title || design.name || "";
  if (kanjiEl) kanjiEl.textContent = design.kanji || "";
  if (subEl) subEl.textContent = design.sub || "";
  if (protocolEl) protocolEl.textContent = design.protocol ? `PROTOCOL: ${design.protocol}` : "";
  if (snEl) snEl.textContent = design.sn || `MD-DIGITAL-LAIN-${String(safeIdx + 1).padStart(3, "0")}`;
  if (svgEl) svgEl.innerHTML = design.svg || "";
  if (chipEl) chipEl.textContent = design.chip ? `CHIP: ${design.chip}` : "";
  if (specEl) specEl.textContent = design.spec1 || design.spec2 || "";
  if (quoteEl) quoteEl.textContent = design.quote || "";
}

function stepSingleInvoiceLainDesign(delta) {
  const selectEl = document.getElementById("s-inv-lain-design");
  const designs = InvoiceTemplateService.getDigitalExclusiveDesignsList() || [];
  if (!selectEl || designs.length === 0) return;

  const currentIdx = parseInt(selectEl.value, 10) || 0;
  const total = designs.length;
  const nextIdx = ((currentIdx + delta) % total + total) % total;
  selectEl.value = String(nextIdx);
  updateSingleInvoiceLainDesignPreview();
}

function calcSingleInvoiceTotals() {
  const curr = document.getElementById("s-inv-currency")?.value || "USD";
  const sym = curr === "NIO" ? "C$" : "$";
  const rateNio = 37.0;

  let subtotal = 0;
  const tbody = document.getElementById("s-inv-items-table-body");
  const rows = tbody ? Array.from(tbody.children || []).filter(el => (el.tagName || '').toUpperCase() === 'TR') : [];
  rows.forEach(tr => {
    const cant = parseFloat(tr.querySelector(".s-row-cant, .inv-item-qty, .item-qty")?.value) || 1;
    const price = parseFloat(tr.querySelector(".s-row-price, .inv-item-price, .item-price")?.value) || 0;
    const rowTot = cant * price;
    subtotal += rowTot;
    const totEl = tr.querySelector(".s-row-total, .inv-item-total");
    if (totEl) totEl.textContent = `${sym} ${rowTot.toFixed(2)}`;
  });

  const discInput = document.getElementById("s-inv-discount-input");
  const discount = parseFloat(discInput?.value) || 0;
  const total = Math.max(0, subtotal - discount);

  const subValEl = document.getElementById("s-inv-subtotal-val");
  const totValEl = document.getElementById("s-inv-total-val");
  const equivEl = document.getElementById("s-inv-total-equiv");

  if (subValEl) subValEl.textContent = `${sym} ${subtotal.toFixed(2)}`;
  if (totValEl) totValEl.textContent = `${sym} ${total.toFixed(2)}`;

  if (equivEl) {
    if (curr === "USD") {
      equivEl.textContent = `≈ C$ ${(total * rateNio).toFixed(2)} NIO (Tasa 37.0)`;
    } else {
      equivEl.textContent = `≈ $ ${(total / rateNio).toFixed(2)} USD (Tasa 37.0)`;
    }
  }

  // Recalcular puntos sugeridos si está habilitado y el campo está vacío o en 0
  const chkPoints = document.getElementById("s-inv-enable-points");
  const pointsInput = document.getElementById("s-inv-points-val");
  if (chkPoints && chkPoints.checked && pointsInput && (!pointsInput.value || pointsInput.value === "0")) {
    const totalUsd = curr === "USD" ? total : (total / rateNio);
    pointsInput.value = Math.floor(totalUsd * 10);
  }
}

function toggleSingleInvoicePointsFields(enabled) {
  const fields = document.getElementById("s-inv-points-fields");
  if (fields) {
    fields.style.opacity = enabled ? "1" : "0.35";
    fields.style.pointerEvents = enabled ? "auto" : "none";
  }
}

function autoCalculateSingleInvoicePoints() {
  const curr = document.getElementById("s-inv-currency")?.value || "USD";
  const rateNio = 37.0;
  let subtotal = 0;
  const tbody = document.getElementById("s-inv-items-table-body");
  const rows = tbody ? Array.from(tbody.children || []).filter(el => (el.tagName || '').toUpperCase() === 'TR') : [];
  rows.forEach(tr => {
    const cant = parseFloat(tr.querySelector(".s-row-cant, .inv-item-qty, .item-qty")?.value) || 1;
    const price = parseFloat(tr.querySelector(".s-row-price, .inv-item-price, .item-price")?.value) || 0;
    subtotal += (cant * price);
  });
  const discount = parseFloat(document.getElementById("s-inv-discount-input")?.value) || 0;
  const total = Math.max(0, subtotal - discount);
  const totalUsd = curr === "USD" ? total : (total / rateNio);
  const pts = Math.floor(totalUsd * 10);
  const pInput = document.getElementById("s-inv-points-val");
  if (pInput) pInput.value = pts;
  showToast(`⚡ Calculados ${pts} WP (Regla 1 USD = 10 WP)`, "info");
}

function regenerateSingleInvoicePin() {
  const pinInput = document.getElementById("s-inv-pin-val");
  if (pinInput) {
    pinInput.value = Math.floor(1000 + Math.random() * 9000).toString();
  }
}

async function submitSingleDigitalInvoice(action = 'print') {
  const folioEl = document.getElementById("s-inv-folio");
  let folio = folioEl ? folioEl.value.trim() : "";
  if (!folio) {
    folio = String(vm.getNextAvailableFolio()).padStart(4, "0");
  }

  const clientName = document.getElementById("s-inv-client-name")?.value.trim() || "Consumidor Final";
  const clientPhone = document.getElementById("s-inv-client-phone")?.value.trim() || "";
  const paymentMethod = document.getElementById("s-inv-payment-method")?.value || "Efectivo";
  const currency = document.getElementById("s-inv-currency")?.value || "USD";
  const dateStr = document.getElementById("s-inv-date")?.value || new Date().toISOString().split("T")[0];
  const timeStr = document.getElementById("s-inv-time")?.value || new Date().toLocaleTimeString("es-NI", { hour: "2-digit", minute: "2-digit" });

  const items = [];
  const tbody = document.getElementById("s-inv-items-table-body");
  const rows = tbody ? Array.from(tbody.children || []).filter(el => (el.tagName || '').toUpperCase() === 'TR') : [];
  rows.forEach(tr => {
    const cant = parseFloat(tr.querySelector(".s-row-cant, .inv-item-qty, .item-qty")?.value) || 1;
    const desc = (tr.querySelector(".s-row-desc, .inv-item-desc, .item-desc")?.value || "").trim();
    const price = parseFloat(tr.querySelector(".s-row-price, .inv-item-price, .item-price")?.value) || 0;
    const catalogId = tr.getAttribute("data-catalog-id") || "";
    if (desc || price > 0) {
      const itemObj = {
        cant,
        desc: desc || "Artículo General",
        price,
        total: cant * price
      };
      if (catalogId) itemObj.catalogId = catalogId;
      items.push(itemObj);
    }
  });

  if (items.length === 0) {
    showToast("⚠️ Ingresa al menos 1 artículo con descripción o precio.", "error");
    return;
  }

  const subtotal = items.reduce((acc, it) => acc + it.total, 0);
  const discount = parseFloat(document.getElementById("s-inv-discount-input")?.value) || 0;
  const total = Math.max(0, subtotal - discount);

  const pointsCheckEl = document.getElementById("s-inv-enable-points");
  const pointsEnabled = pointsCheckEl ? pointsCheckEl.checked : true;
  const pointsVal = pointsEnabled ? (parseInt(document.getElementById("s-inv-points-val")?.value, 10) || 0) : 0;
  const pin = document.getElementById("s-inv-pin-val")?.value.trim() || Math.floor(1000 + Math.random() * 9000).toString();
  const warrantyText = document.getElementById("s-inv-warranty-text")?.value.trim() || "30 DÍAS CALENDARIO (DEFECTOS DE FÁBRICA)";
  const notesText = document.getElementById("s-inv-notes-text")?.value.trim() || "";
  const selectedLainDesignIdx = parseInt(document.getElementById("s-inv-lain-design")?.value, 10) || 0;

  // ========================================================
  // PREVISUALIZACIÓN AISLADA: NO TOCA BD, NO GUARDA, NO CONSUME FOLIO
  // ========================================================
  if (action === "preview") {
    showToast("Generando previsualización sin guardar...", "info");
    const mockPayload = {
      folio,
      date: dateStr,
      time: timeStr,
      clientName,
      clientPhone,
      paymentMethod,
      currency,
      items,
      subtotal,
      discount,
      total,
      pointsValue: pointsVal,
      securityPin: pin,
      warrantyText,
      notes: notesText,
      selectedLainDesignIdx,
      tokenCode: currentSingleInvoiceTokenCode || null
    };

    const printDims = getSelectedPaperDimensions("preview");
    const docHtml = InvoiceTemplateService.generateSingleDigitalInvoiceDocument(mockPayload, printDims, false, selectedLainDesignIdx);

    const printWin = window.open("", "_blank");
    if (printWin) {
      printWin.document.open();
      printWin.document.write(docHtml);
      printWin.document.close();
      showToast("👁️ Previsualización abierta en nueva ventana (NO se guardó en BD ni se consumió folio).", "info");
    } else {
      showToast("⚠️ Habilita ventanas emergentes para ver la previsualización.", "error");
    }
    return;
  }

  // ========================================================
  // PERSISTENCIA EN BD: SOLO AL IMPRIMIR, ENVIAR WA O DESCARGAR
  // ========================================================
  showToast("Guardando factura en base de datos...", "info");

  try {
    const result = await vm.generateSingleDigitalInvoice({
      folio,
      date: dateStr,
      time: timeStr,
      clientName,
      clientPhone,
      paymentMethod,
      currency,
      items,
      subtotal,
      discount,
      total,
      pointsValue: pointsVal,
      securityPin: pin,
      warrantyText,
      notes: notesText,
      selectedLainDesignIdx,
      targetTokenCode: currentSingleInvoiceTokenCode
    });

    closeModal("modal-single-digital-invoice");

    if (result && result.invoicePayload) {
      result.invoicePayload.selectedLainDesignIdx = selectedLainDesignIdx;
    }

    const printDims = getSelectedPaperDimensions("preview");
    const docHtml = InvoiceTemplateService.generateSingleDigitalInvoiceDocument(result.invoicePayload, printDims, action === 'print', selectedLainDesignIdx);

    if (action === "download") {
      const blob = new Blob([docHtml], { type: "text/html;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `factura_meltydeays_${result.invoicePayload.folio}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showToast(`📥 Factura #MD-2026-${result.invoicePayload.folio} descargada y guardada en BD.`, "success");
    }

    const printWin = window.open("", "_blank");
    if (printWin) {
      printWin.document.open();
      printWin.document.write(docHtml);
      printWin.document.close();
    } else if (action !== "download") {
      showToast("⚠️ Habilita ventanas emergentes en tu navegador para ver la factura.", "error");
    }

    if (action === "whatsapp") {
      let rawPhone = FirestoreService.normalizePhone(clientPhone);
      if (rawPhone.length === 8) rawPhone = '505' + rawPhone;
      const tokCode = (result && result.token && (result.token.tokenCode || result.token.token_code)) ||
                      (result && result.invoicePayload && (result.invoicePayload.tokenCode || result.invoicePayload.token_code)) || "";
      const resFolio = (result && result.invoicePayload && result.invoicePayload.folio) || folio || "";
      const resPin = (result && result.token && (result.token.securityPin || result.token.security_pin)) ||
                     (result && result.invoicePayload && (result.invoicePayload.securityPin || result.invoicePayload.security_pin)) || pin || "";
      const isValidClaim = Boolean(
        tokCode &&
        typeof tokCode === "string" &&
        /^WP-2026-F/i.test(tokCode.trim()) &&
        !tokCode.includes("DIGITAL") &&
        !tokCode.includes("BLANK")
      );
      let claimUrl = "";
      if (isValidClaim) {
        claimUrl = "https://meltydeays-wired-club.vercel.app/?claim=" + encodeURIComponent(tokCode.trim());
        if (resFolio) claimUrl += "&folio=" + encodeURIComponent(resFolio);
        if (resPin && resPin !== "----") claimUrl += "&pin=" + encodeURIComponent(resPin);
      }
      const textMsg = encodeURIComponent(
        `¡Hola ${clientName}! 👋 Gracias por tu compra en MeltyDeays STORE.\n\n` +
        `🧾 Factura Electrónica: #MD-2026-${resFolio}\n` +
        `💰 Total Facturado: ${currency === "NIO" ? "C$" : "$"} ${total.toFixed(2)}\n` +
        (pointsVal > 0 && claimUrl ? `⚡ Puntos Wired Points acreditados: +${pointsVal} WP\n📲 Reclama tus puntos aquí: ${claimUrl}\n` : "") +
        `🛡️ Garantía oficial MeltyDeays: ${warrantyText}\n\n` +
        `¡Agradecemos tu preferencia!`
      );
      window.open("https://api.whatsapp.com/send?phone=" + (rawPhone || "50558438412") + "&text=" + textMsg, "_blank");
    }

    renderTokensTable(vm.tokens);
    const statTokens = document.getElementById("stat-tokens-count");
    if (statTokens) statTokens.textContent = vm.tokens.length;

    showToast(`✓ Factura #MD-2026-${result.invoicePayload.folio} guardada exitosamente en BD.`, "success");
  } catch (err) {
    showToast("❌ " + err.message, "error");
  }
}

export {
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
  submitSingleDigitalInvoice
};
