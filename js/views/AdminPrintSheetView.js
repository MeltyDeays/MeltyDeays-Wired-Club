/**
 * Vista / Subcontrolador: Impresión de Pliegos 4x1, Papel Custom y QR Individual (The Wired Club)
 */
import { InvoiceTemplateService } from "../services/InvoiceTemplateService.js";

let getVm = () => null;
let getSheetTokens = () => [];
let setSheetTokens = () => {};
let showToast = () => {};
let onGenerateBatch = () => {};

let currentPreviewMode = "both";
let currentSingleTokenUrl = "";

export function initAdminPrintSheetView(deps = {}) {
  if (typeof deps.getVm === "function") getVm = deps.getVm;
  if (typeof deps.getSheetTokens === "function") getSheetTokens = deps.getSheetTokens;
  if (typeof deps.setSheetTokens === "function") setSheetTokens = deps.setSheetTokens;
  if (typeof deps.showToast === "function") showToast = deps.showToast;
  if (typeof deps.onGenerateBatch === "function") onGenerateBatch = deps.onGenerateBatch;
}

export function toggleCustomPaperInputs() {
  const select = document.getElementById("lot-paper-size");
  const customBox = document.getElementById("custom-paper-fields");
  if (customBox) {
    customBox.style.display = select.value === "custom" ? "flex" : "none";
  }
}

export function getSelectedPaperDimensions(source = "preview") {
  const selectId = source === "preview" ? "preview-paper-size" : "lot-paper-size";
  const select = document.getElementById(selectId);
  const sizeType = select ? select.value : "letter";

  if (sizeType === "letter") {
    return { name: "Carta (Letter)", widthMm: 215.9, heightMm: 279.4, cssSize: "letter portrait" };
  } else if (sizeType === "a4") {
    return { name: "A4", widthMm: 210, heightMm: 297, cssSize: "A4 portrait" };
  } else if (sizeType === "legal") {
    return { name: "Oficio (Legal)", widthMm: 215.9, heightMm: 355.6, cssSize: "legal portrait" };
  } else {
    const wId = source === "preview" ? "preview-custom-w" : "custom-paper-width";
    const hId = source === "preview" ? "preview-custom-h" : "custom-paper-height";
    const w = Number(document.getElementById(wId)?.value) || 216;
    const h = Number(document.getElementById(hId)?.value) || 279;
    return { name: "Personalizado (" + w + "x" + h + " mm)", widthMm: w, heightMm: h, cssSize: w + "mm " + h + "mm" };
  }
}

export function switchPreviewMode(mode) {
  currentPreviewMode = mode;
  const inputEl = document.getElementById("print-duplex-mode");
  if (inputEl) inputEl.value = mode;

  ["front", "back", "both"].forEach(m => {
    const btn = document.getElementById("btn-preview-mode-" + m);
    if (btn) {
      if (m === mode) {
        btn.classList.add("active");
        btn.style.background = "#0f172a";
        btn.style.color = "#ffffff";
      } else {
        btn.classList.remove("active");
        btn.style.background = "#f8fafc";
        btn.style.color = "#475569";
      }
    }
  });

  updatePreviewSheetDimensions();
}

export function updatePreviewSheetDimensions() {
  const vm = getVm();
  const sheetTokens = getSheetTokens();
  const dims = getSelectedPaperDimensions("preview");
  const select = document.getElementById("preview-paper-size");
  const customBox = document.getElementById("preview-custom-dims");
  const label = document.getElementById("preview-dims-label");

  if (customBox) customBox.style.display = select.value === "custom" ? "flex" : "none";
  if (label) label.textContent = dims.name + ": " + dims.widthMm + " mm × " + dims.heightMm + " mm";

  const mode = currentPreviewMode || document.getElementById("print-duplex-mode")?.value || "both";
  const tokensToRender = (sheetTokens && sheetTokens.length > 0)
    ? sheetTokens.slice(0, 4)
    : (vm && vm.tokens && vm.tokens.length > 0
        ? vm.tokens.slice(0, 4)
        : []);

  const iframe = document.getElementById("sheet-preview-iframe");
  if (iframe) {
    const docHtml = InvoiceTemplateService.generatePrintDocument(tokensToRender, dims, mode, false);
    iframe.srcdoc = docHtml;
  }
}

export function downloadPrintSheetHtml() {
  const vm = getVm();
  const sheetTokens = getSheetTokens();
  const dims = getSelectedPaperDimensions("preview");
  const mode = currentPreviewMode || document.getElementById("print-duplex-mode")?.value || "both";
  const tokensToRender = (sheetTokens && sheetTokens.length > 0)
    ? sheetTokens.slice(0, 4)
    : (vm && vm.tokens && vm.tokens.length > 0 ? vm.tokens.slice(0, 4) : []);

  const docHtml = InvoiceTemplateService.generatePrintDocument(tokensToRender, dims, mode, false);
  const blob = new Blob([docHtml], { type: "text/html;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `pliego_facturas_meltydeays_4x1_${mode}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast("✓ Archivo de pliego 4x1 descargado con éxito.", "success");
}

export function openPrintSheetModal() {
  const vm = getVm();
  const sheetTokens = getSheetTokens();
  if (sheetTokens.length === 0 && vm && vm.tokens && vm.tokens.length > 0) {
    setSheetTokens(vm.tokens.slice(0, 4));
  }

  const mainPaperSize = document.getElementById("lot-paper-size")?.value || "letter";
  const modalSelect = document.getElementById("preview-paper-size");
  if (modalSelect) modalSelect.value = mainPaperSize;

  switchPreviewMode("both");

  const modal = document.getElementById("modal-print-sheet");
  if (modal) modal.style.display = "flex";
}

export function triggerNativeSheetPrint(explicitTokens) {
  const vm = getVm();
  const sheetTokens = getSheetTokens();
  const dims = getSelectedPaperDimensions("preview");
  const mode = document.getElementById("print-duplex-mode")?.value || "both";

  if (!explicitTokens && sheetTokens.length === 0 && (!vm || !vm.tokens || vm.tokens.length === 0)) {
    onGenerateBatch();
    return;
  }

  const tokensToPrint = explicitTokens && explicitTokens.length > 0
    ? explicitTokens
    : (sheetTokens.length > 0
        ? sheetTokens
        : vm.tokens);

  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    showToast("Por favor habilita las ventanas emergentes en tu navegador para imprimir.", "error");
    return;
  }

  const printDoc = InvoiceTemplateService.generatePrintDocument(tokensToPrint, dims, mode);
  printWindow.document.open();
  printWindow.document.write(printDoc);
  printWindow.document.close();
}

export function viewSingleTokenQr(tokenCode, invoiceFolio, pointsValue, securityPin) {
  const modal = document.getElementById("modal-single-qr");
  if (!modal) return;

  const cleanCode = (tokenCode || "").trim();
  if (!cleanCode || cleanCode === "undefined" || cleanCode === "null") {
    showToast("El código de esta factura no está disponible.", "error");
    return;
  }

  currentSingleTokenUrl = "https://meltydeays-wired-club.vercel.app/?claim=" + encodeURIComponent(cleanCode) +
    (invoiceFolio ? "&folio=" + encodeURIComponent(invoiceFolio) : "") +
    (securityPin ? "&pin=" + encodeURIComponent(securityPin) : "");

  document.getElementById("single-qr-folio").textContent = "Factura #MD-2026-" + invoiceFolio;
  document.getElementById("single-qr-points").textContent = pointsValue > 0 ? pointsValue + " WP" : "Sin Asignar (0 WP)";
  document.getElementById("single-qr-pin").textContent = securityPin || "••••";
  document.getElementById("single-qr-code").textContent = cleanCode;

  const canvas = document.getElementById("single-qr-canvas");
  if (canvas && typeof QRCode !== "undefined") {
    canvas.innerHTML = "";
    new QRCode(canvas, {
      text: currentSingleTokenUrl,
      width: 170,
      height: 170,
      colorDark: "#0f172a",
      colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.H
    });
  }

  modal.style.display = "flex";
}

export function copySingleQrUrl() {
  if (navigator.clipboard && currentSingleTokenUrl) {
    navigator.clipboard.writeText(currentSingleTokenUrl).then(() => {
      showToast("Enlace de auto-reclamo copiado al portapapeles", "success");
    });
  }
}

export function testSingleQrUrl() {
  if (currentSingleTokenUrl) {
    window.open(currentSingleTokenUrl, "_blank");
  }
}
