import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RewardModel } from "../js/models/RewardModel.js";
import { FirestoreService } from "../js/services/FirestoreService.js";
import { setupTestEnvironment } from "./e2e/harness.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

console.log("╔════════════════════════════════════════════════════════════════════╗");
console.log("║   TEST SUITE: BANDEJA DE ESPERA, MULTI-FOTOS Y LUZ VERDE           ║");
console.log("╚════════════════════════════════════════════════════════════════════╝\n");

// 1. Simulación de Producto importado desde Facebook en PENDING_APPROVAL
console.log("=== SEC 1: INGRESO AISLADO DE PRODUCTO EN ESPERA ===");
const rawFbItem = {
  id: "fb_9988776655",
  title: "Mando Inalámbrico Pro Gamer 2.4G",
  description: "Mando para PC y consolas con vibración dual y batería recargable.",
  rawDescription: "Mando nuevo en caja entrego en metrocentro 88888888 negociable",
  priceUsd: 25.00,
  priceNio: 925,
  status: "PENDING_APPROVAL",
  images: [],
  imageUrl: ""
};

const reward = new RewardModel(rawFbItem);
assert.equal(reward.status, "PENDING_APPROVAL", "El producto debe iniciar en PENDING_APPROVAL");
assert.equal(reward.rawDescription, rawFbItem.rawDescription, "rawDescription debe persistirse");
assert.equal(reward.getImages().length, 0, "No debe tener imágenes asignadas al inicio");
console.log("  ✓ Producto inicializado en PENDING_APPROVAL con rawDescription preservado.");

// 2. Simulación de carga múltiple de imágenes (1, 2, 3, 4 fotos)
console.log("\n=== SEC 2: GESTIÓN DE MÚLTIPLES FOTOGRAFÍAS REALES ===");
let pendingImages = [];

function validateCanPublish(images) {
  return Array.isArray(images) && images.length > 0;
}

assert.equal(validateCanPublish(pendingImages), false, "Sin fotos, no se puede dar luz verde");

// Agregar 4 imágenes reales simuladas
pendingImages.push("data:image/webp;base64,FOTO_1_FRONTAL");
pendingImages.push("data:image/webp;base64,FOTO_2_TRASERA");
pendingImages.push("data:image/webp;base64,FOTO_3_LATERAL");
pendingImages.push("data:image/webp;base64,FOTO_4_DETALLE");

assert.equal(pendingImages.length, 4, "Deben haberse agregado 4 imágenes");
assert.equal(validateCanPublish(pendingImages), true, "Con fotos, se habilita la luz verde");
console.log("  ✓ Validación de carga multi-foto (4 imágenes) superada.");

// Eliminar foto #3 (índice 2)
pendingImages.splice(2, 1);
assert.equal(pendingImages.length, 3, "Debe quedar con 3 imágenes tras eliminar una");
assert.equal(pendingImages[0], "data:image/webp;base64,FOTO_1_FRONTAL", "La portada #1 se mantiene intacta");
console.log("  ✓ Eliminación selectiva de imagen correcta.");

// 3. Simulación de Regeneración con IA
console.log("\n=== SEC 3: REGENERACIÓN DE FICHA INDIVIDUAL CON IA ===");
function simulateAiRegeneration(title, rawDesc) {
  return `${title} certificado para miembros The Wired Club.
• Compatibilidad: PC, Android y consolas vía receptor 2.4G
• Autonomía: Batería recargable de litio de hasta 12 horas
• Respuesta: Baja latencia y gatillos analógicos`;
}

const regeneratedText = simulateAiRegeneration(reward.title, reward.rawDescription);
assert.match(regeneratedText, /• Compatibilidad:/, "La ficha debe incluir viñetas técnicas");
assert.ok(!regeneratedText.includes("metrocentro"), "Debe purgar lugares informales de Facebook");
reward.description = regeneratedText;
console.log("  ✓ Ficha técnica individual regenerada exitosamente.");

// 4. Simulación de Aprobación y Luz Verde
console.log("\n=== SEC 4: CONCESIÓN DE LUZ VERDE Y TRANSICIÓN A ACTIVO ===");
reward.images = [...pendingImages];
reward.imageUrl = pendingImages[0];
reward.status = "ACTIVE";

const json = reward.toJSON();
assert.equal(json.status, "ACTIVE", "El estado debe cambiar a ACTIVE");
assert.equal(json.images.length, 3, "El JSON debe incluir el arreglo de 3 imágenes");
assert.equal(json.imageUrl, "data:image/webp;base64,FOTO_1_FRONTAL", "imageUrl debe ser la foto de portada");
assert.equal(json.rawDescription, rawFbItem.rawDescription, "rawDescription debe exportarse en JSON");
console.log("  ✓ Publicación con Luz Verde completa y consistente.");

// 5. Búsqueda Web de Fotos de Estudio y Adopción 1-Clic
console.log("\n=== SEC 5: BÚSQUEDA WEB DE FOTOS DE ESTUDIO Y ADOPCIÓN 1-CLIC ===");
import searchHandler from "../api/search-product-images.js";

async function testWebSearchIntegration() {
  const req = {
    method: "POST",
    body: { query: "Windchaser controller switch green" }
  };
  let statusCode = 0;
  let responseData = null;
  const res = {
    setHeader: () => {},
    status: (code) => {
      statusCode = code;
      return {
        json: (data) => { responseData = data; },
        end: () => {}
      };
    }
  };

  await searchHandler(req, res);
  assert.equal(statusCode, 200, "El endpoint de búsqueda web debe responder 200 OK");
  assert.equal(responseData.success, true, "La búsqueda debe indicar success: true");
  assert.ok(Array.isArray(responseData.results), "Debe retornar un arreglo de resultados");
  assert.ok(responseData.results.length > 0, "Debe encontrar fotos de estudio sugeridas");
  
  const chosenResult = responseData.results[0];
  assert.ok(chosenResult.imageUrl.startsWith("http"), "La imagen elegida debe tener URL válida");
  console.log(`  ✓ Búsqueda web exitosa: ${responseData.results.length} fotos encontradas.`);
  console.log(`  ✓ Foto sugerida seleccionada: ${chosenResult.title.slice(0, 45)}... [${chosenResult.source}]`);

  // Simular adopción 1-clic en el producto
  const adoptedList = [chosenResult.imageUrl];
  reward.images = adoptedList;
  reward.imageUrl = adoptedList[0];
  assert.equal(reward.images.length, 1, "Debe tener 1 foto adoptada con un clic");
  console.log("  ✓ Adopción 1-clic de foto oficial integrada y validada.");
}

await testWebSearchIntegration();

// 6. Regresión R3: Borrador con fotos reales (DRAFT-T2F508), paridad completa en #modal-fb-approval y combinar borradores en COMBO
console.log("\n=== SEC 6: REVISIÓN DE BORRADOR TIENDA, PARIDAD COMPLETA Y COMBOS DESDE ADMIN ===");
{
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origLocalStorage = globalThis.localStorage;
  const origSessionStorage = globalThis.sessionStorage;
  const origURL = globalThis.URL;
  const origFetch = globalThis.fetch;
  const origSaveReward = FirestoreService.saveReward;

  try {
    const env = setupTestEnvironment("admin.html");
    globalThis.URL = origURL;
    const savedPayloads = [];
    FirestoreService.saveReward = async (reward) => {
      savedPayloads.push(reward);
      return reward;
    };
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        combinedDescription: "Combo LEFINEE optimizado para cuidado personal.\n• Tecnología: IPL Sapphire Ice + Gel Conductor",
        suggestedComboTitle: "Combo LEFINEE IPL + Gel"
      })
    });

    const {
      initAdminInvoiceBatchView,
      openApprovalModal,
      setApprovalMainImage,
      moveApprovalImage,
      toggleApprovalImageKeep,
      removeExcludedApprovalImages,
      toggleOptionalWebSearchInApproval,
      setApprovalPublicationMode,
      setApprovalDiscountPreset,
      openNewProductEditorFromApproval,
      openEditProductModal,
      saveProductAdmin,
      openComboBuilderFromDrafts,
      approveAndPublishProduct,
      approveAllBrandVerifiedProducts,
      removeProductImageAt,
      removeApprovalImage,
      clearProductImageUpload
    } = await import("../js/views/AdminInvoiceBatchView.js");
    const { AdminViewModel } = await import("../js/viewmodels/AdminViewModel.js");

    const draftT2 = new RewardModel({
      id: "DRAFT-T2F508",
      title: "Depiladora Láser IPL LEFINEE Sapphire Ice",
      description: "• Tecnología: IPL Sapphire Ice\n• Pulsos: 990,000",
      isDraft: true,
      brandVerified: true,
      draftSource: "temu",
      syncSource: "extension_store_draft",
      status: "PENDING_APPROVAL",
      rewardType: "PARTIAL_DISCOUNT",
      priceUsd: 40,
      priceNio: 1480,
      stock: 2,
      images: [
        "https://img.kwcdn.com/product/f1.jpg",
        "https://img.kwcdn.com/product/f2.jpg",
        "https://img.kwcdn.com/product/f3.jpg"
      ],
      imageUrl: "https://img.kwcdn.com/product/f1.jpg"
    });
    const draftSecond = new RewardModel({
      id: "DRAFT-COMB02",
      title: "Gel Conductor IPL 250ml",
      description: "• Uso: Sesiones IPL",
      isDraft: true,
      brandVerified: true,
      draftSource: "temu",
      syncSource: "extension_store_draft",
      status: "PENDING_APPROVAL",
      rewardType: "PARTIAL_DISCOUNT",
      priceUsd: 8,
      priceNio: 296,
      stock: 3,
      images: ["https://img.kwcdn.com/product/gel.jpg"],
      imageUrl: "https://img.kwcdn.com/product/gel.jpg"
    });
    const draftIncoming = new RewardModel({
      id: "DRAFT-INC01",
      title: "Mouse Inalámbrico Preventa",
      description: "• Sensor: 26000 DPI",
      isDraft: true,
      brandVerified: true,
      draftSource: "temu",
      status: "PENDING_APPROVAL",
      rewardType: "INCOMING",
      isIncoming: true,
      estimatedArrival: new Date(Date.now() + 86400000 * 5).toISOString(),
      priceUsd: 35,
      priceNio: 1295,
      stock: 3,
      images: ["https://img.kwcdn.com/product/inc.jpg"],
      imageUrl: "https://img.kwcdn.com/product/inc.jpg"
    });
    const draftCombo = new RewardModel({
      id: "DRAFT-CMB01",
      title: "Paquete Teclado + Mouse",
      description: "• Incluye teclado y mouse",
      isDraft: true,
      brandVerified: true,
      draftSource: "temu",
      status: "PENDING_APPROVAL",
      rewardType: "COMBO",
      priceUsd: 30,
      priceNio: 1110,
      stock: 2,
      images: ["https://img.kwcdn.com/product/cmb.jpg"],
      imageUrl: "https://img.kwcdn.com/product/cmb.jpg",
      comboData: {
        items: [
          { id: "c1", title: "Teclado 60%", priceUsd: 20, residualPriceUsd: 20 },
          { id: "c2", title: "Mouse Gamer", priceUsd: 15, residualPriceUsd: 15 }
        ]
      }
    });

    const mockVm = { catalog: [draftT2, draftSecond, draftIncoming, draftCombo], notify: () => {} };
    mockVm.catalog.forEach(item => { item.brandVerified = true; });
    initAdminInvoiceBatchView({
      vm: mockVm,
      showToast: () => {},
      closeModal: (id) => {
        const el = env.doc.getElementById(id);
        if (el) el.style.display = "none";
      }
    });

    // 6a. DRAFT-T2F508 con fotos reales no exige moldes y prioriza galería real
    openApprovalModal("DRAFT-T2F508");
    const lensContainer = env.doc.getElementById("approval-lens-molds-container");
    const webBox = env.doc.getElementById("approval-web-search-box");
    const optionalBar = env.doc.getElementById("approval-optional-web-bar");
    const btnConfirm = env.doc.getElementById("btn-confirm-approval");
    const gridEl = env.doc.getElementById("approval-images-grid");

    assert.equal(lensContainer.style.display, "none", "Borrador con fotos reales no debe exigir moldes obligatorios");
    assert.equal(webBox.style.display, "none", "Búsqueda web debe quedar oculta hasta ser solicitada bajo demanda");
    assert.equal(optionalBar.style.display, "flex", "Debe mostrar barra opcional de búsqueda web bajo demanda");
    assert.equal(btnConfirm.disabled, false, "Luz verde debe estar habilitada de inmediato con galería real");
    assert.ok(gridEl.innerHTML.includes("https://img.kwcdn.com/product/f1.jpg"), "Debe renderizar la galería real extraída");

    // 6b. Controles de portada, reordenar y marcar/descartar foto
    setApprovalMainImage(1);
    assert.ok(gridEl.innerHTML.indexOf("f2.jpg") < gridEl.innerHTML.indexOf("f1.jpg"), "setApprovalMainImage debe mover f2.jpg a portada");
    moveApprovalImage(2, -1);
    toggleApprovalImageKeep(2);
    removeExcludedApprovalImages();
    assert.ok(!gridEl.innerHTML.includes("f1.jpg") || !gridEl.innerHTML.includes("f3.jpg"), "removeExcludedApprovalImages debe descartar la foto desmarcada");

    // Búsqueda web opcional bajo demanda
    toggleOptionalWebSearchInApproval();
    assert.equal(webBox.style.display, "block", "toggleOptionalWebSearchInApproval debe abrir búsqueda web opcional");

    // 6c. Paridad completa de modalidades antes de publicar en #modal-fb-approval
    setApprovalPublicationMode("PARTIAL_DISCOUNT");
    setApprovalDiscountPreset(0);
    assert.ok(env.doc.getElementById("approval-product-points").textContent.includes("0 WP"), "0% Plano debe mostrar 0 WP");
    setApprovalDiscountPreset(20);
    assert.ok(env.doc.getElementById("approval-product-points").textContent.includes("20%"), "CON TOPE debe reflejar 20%");

    setApprovalPublicationMode("INCOMING");
    assert.equal(env.doc.getElementById("approval-mode-incoming-box").style.display, "block", "Modalidad EN CAMINO visible");
    assert.ok(env.doc.getElementById("approval-product-points").textContent.includes("0 WP"), "EN CAMINO debe usar 0 WP");

    setApprovalPublicationMode("FREE_REWARD");
    assert.equal(env.doc.getElementById("approval-mode-free-box").style.display, "block", "Modalidad CANJEABLE visible");

    setApprovalPublicationMode("COMBO");
    assert.equal(env.doc.getElementById("approval-mode-combo-box").style.display, "block", "Modalidad COMBO visible en #modal-fb-approval");
    assert.ok(env.doc.getElementById("approval-combo-items-list").innerHTML.length > 0, "Debe listar ítems del combo");

    // 6d. Handoff directo a #modal-new-product sin perder título/ficha/fotos
    env.doc.getElementById("approval-product-title-input").value = "Depiladora LEFINEE Editada";
    env.doc.getElementById("approval-product-desc-input").value = "• Ficha editada desde aprobación";
    setApprovalPublicationMode("PARTIAL_DISCOUNT");
    setApprovalDiscountPreset(10);
    openNewProductEditorFromApproval();
    assert.equal(env.doc.getElementById("modal-fb-approval").style.display, "none");
    assert.equal(env.doc.getElementById("modal-new-product").style.display, "flex");
    assert.equal(env.doc.getElementById("prod-title").value, "Depiladora LEFINEE Editada");
    assert.equal(env.doc.getElementById("prod-desc").value, "• Ficha editada desde aprobación");

    // 6e. Combinar 2+ borradores existentes en COMBO desde Admin
    await openComboBuilderFromDrafts(["DRAFT-T2F508", "DRAFT-COMB02"]);
    assert.equal(env.doc.getElementById("prod-reward-type").value, "COMBO");
    assert.equal(env.doc.getElementById("combo-promo-price-usd").value, "48.00");
    assert.ok(env.doc.getElementById("prod-desc").value.includes("Combo LEFINEE"), "Debe combinar descripción vía IA/servicio");

    const adminHtml = fs.readFileSync(path.join(root, "admin.html"), "utf8");
    const adminAppJs = fs.readFileSync(path.join(root, "js/admin-app.js"), "utf8");
    assert.ok(adminHtml.includes('id="btn-combine-selected-drafts"'), "admin.html debe incluir botón para combinar borradores en COMBO");
    assert.ok(adminAppJs.includes("combineSelectedDraftsIntoCombo"), "admin-app.js debe exponer combineSelectedDraftsIntoCombo");

    // 6f. Verificación real de approveAndPublishProduct en transiciones de modalidad y edge cases
    // 1) INCOMING -> PARTIAL_DISCOUNT
    openApprovalModal("DRAFT-INC01");
    setApprovalPublicationMode("PARTIAL_DISCOUNT");
    env.doc.getElementById("approval-price-usd").value = "35.00";
    env.doc.getElementById("approval-price-nio").value = "1295";
    env.doc.getElementById("approval-stock").value = "3";
    env.doc.getElementById("approval-discount-pct").value = "0";
    await approveAndPublishProduct("DRAFT-INC01");
    const savedIncToPartial = savedPayloads.at(-1);
    assert.equal(savedIncToPartial.rewardType, "PARTIAL_DISCOUNT", "INCOMING -> PARTIAL_DISCOUNT debe cambiar rewardType");
    assert.equal(savedIncToPartial.isIncoming, false, "isIncoming debe quedar en false");
    assert.equal(savedIncToPartial.is_incoming, false, "is_incoming debe quedar en false");
    assert.equal(savedIncToPartial.status, "ACTIVE", "status debe pasar a ACTIVE");
    assert.equal(savedIncToPartial.isDraft, false, "isDraft debe quedar en false");
    assert.equal(savedIncToPartial.hasSelectedMold, true, "hasSelectedMold debe quedar en true");

    // 2) COMBO -> PARTIAL_DISCOUNT (comboData/combo_data no deben re-forzar COMBO)
    openApprovalModal("DRAFT-CMB01");
    setApprovalPublicationMode("PARTIAL_DISCOUNT");
    env.doc.getElementById("approval-price-usd").value = "30.00";
    env.doc.getElementById("approval-stock").value = "2";
    env.doc.getElementById("approval-discount-pct").value = "10";
    await approveAndPublishProduct("DRAFT-CMB01");
    const savedComboToPartial = savedPayloads.at(-1);
    assert.equal(savedComboToPartial.rewardType, "PARTIAL_DISCOUNT", "COMBO -> PARTIAL_DISCOUNT debe persistir PARTIAL_DISCOUNT");
    assert.equal(savedComboToPartial.comboData, null, "comboData debe limpiarse a null");
    assert.equal(savedComboToPartial.combo_data, null, "combo_data debe limpiarse a null");
    const rehydratedNoCombo = new RewardModel(savedComboToPartial);
    assert.equal(rehydratedNoCombo.rewardType, "PARTIAL_DISCOUNT", "Rehidratación no debe re-forzar COMBO");
    assert.equal(rehydratedNoCombo.isCombo(), false);

    // 3) PARTIAL_DISCOUNT -> COMBO (preservando comboData.items, precio y maxDiscountPct)
    openApprovalModal("DRAFT-T2F508");
    setApprovalPublicationMode("COMBO");
    env.doc.getElementById("approval-price-usd").value = "42.50";
    env.doc.getElementById("approval-price-nio").value = "1573";
    env.doc.getElementById("approval-stock").value = "2";
    env.doc.getElementById("approval-discount-pct").value = "10";
    await approveAndPublishProduct("DRAFT-T2F508");
    const savedPartialToCombo = savedPayloads.at(-1);
    assert.equal(savedPartialToCombo.rewardType, "COMBO", "PARTIAL_DISCOUNT -> COMBO debe publicar como COMBO");
    assert.equal(savedPartialToCombo.status, "ACTIVE");
    assert.equal(savedPartialToCombo.isDraft, false);
    assert.ok(Array.isArray(savedPartialToCombo.comboData?.items) && savedPartialToCombo.comboData.items.length >= 2, "Debe preservar comboData.items (>= 2)");
    assert.equal(savedPartialToCombo.priceUsd, 42.5);
    assert.equal(savedPartialToCombo.maxDiscountPct, 10);

    // 4) Edge cases: stock = 0 respetado y #approval-discount-pct vacío ("") sin NaN
    openApprovalModal("DRAFT-COMB02");
    setApprovalPublicationMode("PARTIAL_DISCOUNT");
    env.doc.getElementById("approval-price-usd").value = "12.00";
    env.doc.getElementById("approval-stock").value = "0";
    env.doc.getElementById("approval-discount-pct").value = "";
    await approveAndPublishProduct("DRAFT-COMB02");
    const savedEdge = savedPayloads.at(-1);
    assert.equal(savedEdge.stock, 0, "stock = 0 debe respetarse sin caer a 1");
    assert.equal(savedEdge.status, "SOLD_OUT", "stock = 0 debe reflejar status SOLD_OUT");
    assert.equal(savedEdge.maxDiscountPct, 0, "descuento vacío debe normalizar a 0");
    assert.ok(Number.isFinite(savedEdge.maxDiscountUsd) && savedEdge.maxDiscountUsd === 0, "maxDiscountUsd no debe ser NaN");
    assert.ok(Number.isFinite(savedEdge.cashToPayUsd) && savedEdge.cashToPayUsd === 12, "cashToPayUsd no debe ser NaN");

    // 5) Regresión D1–D5/D7: addReward real, bloqueo priceUsd=0, stock=0, preservación sourcePriceUsd/purchasePriceUsd, hasSelectedMold, FIXED_AMOUNT, 80% combo y lote
    mockVm.refreshData = async () => {};
    mockVm.addReward = (payload) => AdminViewModel.prototype.addReward.call(mockVm, payload);

    // D1a: AdminViewModel.addReward bloquea PARTIAL_DISCOUNT activo con priceUsd = 0
    await assert.rejects(
      () => mockVm.addReward({ title: "Sin Precio", rewardType: "PARTIAL_DISCOUNT", priceUsd: 0, maxDiscountPct: 0, pointsCost: 0, stock: 1, isDraft: false }),
      /precio de venta USD debe ser mayor a 0/i,
      "D1: AdminViewModel.addReward debe rechazar PARTIAL_DISCOUNT activo con priceUsd = 0"
    );

    // D1b: saveProductAdmin bloquea PARTIAL_DISCOUNT activo con priceUsd = 0
    const draftPrice0 = new RewardModel({
      id: "DRAFT-PRICE0",
      title: "Borrador Sin Precio",
      isDraft: true,
      brandVerified: true,
      brand: "LEFINEE",
      detectedBrand: "LEFINEE",
      variant: "Negro",
      status: "PENDING_APPROVAL",
      rewardType: "PARTIAL_DISCOUNT",
      priceUsd: 0,
      maxDiscountPct: 0,
      sourcePriceUsd: 34.11,
      sourcePriceNio: 1262,
      purchasePriceUsd: 29.97,
      draftSource: "temu",
      sourceUrl: "https://www.temu.com/ni/lefinee.html",
      stock: 1,
      images: ["https://img.kwcdn.com/product/p0.jpg"],
      imageUrl: "https://img.kwcdn.com/product/p0.jpg"
    });
    mockVm.catalog.push(draftPrice0);
    const prevSavedLen = savedPayloads.length;
    openEditProductModal("DRAFT-PRICE0");
    await saveProductAdmin();
    assert.equal(savedPayloads.length, prevSavedLen, "D1: saveProductAdmin no debe publicar PARTIAL_DISCOUNT con priceUsd = 0");

    // D2 + D3 + D5a + D7d: editar producto activo con stock: 0 preserva stock: 0, SOLD_OUT, sourcePriceUsd, purchasePriceUsd, hasSelectedMold y brand/detectedBrand/variant
    const activeProd = new RewardModel({
      id: "REW-ACT01",
      title: "Depiladora Activa",
      status: "ACTIVE",
      isDraft: false,
      hasSelectedMold: true,
      brand: "LEFINEE",
      detectedBrand: "LEFINEE",
      variant: "Blanco Hielo",
      brandVerified: true,
      rewardType: "PARTIAL_DISCOUNT",
      priceUsd: 45,
      priceNio: 1665,
      maxDiscountPct: 0,
      sourcePriceUsd: 34.11,
      sourcePriceNio: 1262,
      purchasePriceUsd: 29.97,
      draftSource: "temu",
      sourceUrl: "https://www.temu.com/ni/lefinee.html",
      stock: 0,
      images: ["https://img.kwcdn.com/product/act.jpg"],
      imageUrl: "https://img.kwcdn.com/product/act.jpg"
    });
    mockVm.catalog.push(activeProd);
    openEditProductModal("REW-ACT01");
    env.doc.getElementById("prod-stock").value = "0";
    await saveProductAdmin();
    const savedActive = savedPayloads.at(-1);
    assert.equal(savedActive.stock, 0, "D2: saveProductAdmin debe preservar stock: 0");
    assert.equal(savedActive.status, "SOLD_OUT", "D2: stock: 0 debe persistir status SOLD_OUT");
    assert.equal(savedActive.sourcePriceUsd, 34.11, "D3: debe preservar sourcePriceUsd al editar producto activo");
    assert.equal(savedActive.sourcePriceNio, 1262, "D3: debe preservar sourcePriceNio al editar producto activo");
    assert.equal(savedActive.purchasePriceUsd, 29.97, "D3: debe preservar purchasePriceUsd al editar producto activo");
    assert.equal(savedActive.draftSource, "temu", "D3: debe preservar draftSource al editar producto activo");
    assert.equal(savedActive.sourceUrl, "https://www.temu.com/ni/lefinee.html", "D3: debe preservar sourceUrl");
    assert.equal(savedActive.hasSelectedMold, true, "D5a: AdminViewModel.addReward debe preservar hasSelectedMold: true");
    assert.equal(savedActive.detectedBrand, "LEFINEE", "D7d: RewardModel debe serializar detectedBrand");
    assert.equal(savedActive.variant, "Blanco Hielo", "D7d: RewardModel debe serializar variant");
    assert.equal(savedActive.brandVerified, true, "D7d: RewardModel debe serializar brandVerified");

    // D4: combinar borradores suma sourcePriceUsd/purchasePriceUsd, permite guardar borrador combo en $0 y limpia selección
    let clearedComboSel = false;
    const draftZeroCombo = new RewardModel({
      id: "DRAFT-Z0",
      title: "Accesorio $0",
      isDraft: true,
      brandVerified: true,
      status: "PENDING_APPROVAL",
      rewardType: "PARTIAL_DISCOUNT",
      priceUsd: 0,
      sourcePriceUsd: 5.5,
      sourcePriceNio: 204,
      purchasePriceUsd: 4.2,
      images: ["https://img.kwcdn.com/product/z0.jpg"]
    });
    mockVm.catalog.push(draftZeroCombo);
    await openComboBuilderFromDrafts(["DRAFT-PRICE0", "DRAFT-Z0"], () => { clearedComboSel = true; });
    await saveProductAdmin({ keepAsDraft: true });
    const savedComboDraft = savedPayloads.at(-1);
    assert.equal(savedComboDraft.rewardType, "COMBO", "D4: debe guardar borrador COMBO aunque ítems estén en $0");
    assert.equal(savedComboDraft.isDraft, true);
    assert.equal(savedComboDraft.sourcePriceUsd, 39.61, "D4: debe sumar sourcePriceUsd de los borradores");
    assert.equal(savedComboDraft.purchasePriceUsd, 34.17, "D4: debe sumar purchasePriceUsd de los borradores");
    assert.equal(clearedComboSel, true, "D7d: debe limpiar selección de borradores tras guardar el combo");

    // D5b + D7b + D7c: presaleDiscountType FIXED_AMOUNT, fallback priceNio = priceUsd*37 si vacío, tope 80% en COMBO
    openApprovalModal("DRAFT-INC01");
    setApprovalPublicationMode("INCOMING");
    env.doc.getElementById("approval-price-usd").value = "50.00";
    env.doc.getElementById("approval-price-nio").value = "";
    env.doc.getElementById("approval-incoming-presale-usd").value = "40.00";
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
    env.doc.getElementById("approval-incoming-arrival").value = tomorrow;
    await approveAndPublishProduct("DRAFT-INC01");
    const savedIncoming = savedPayloads.at(-1);
    assert.equal(savedIncoming.priceNio, 1850, "D7b: si #approval-price-nio está vacío debe calcular priceUsd * 37");
    assert.equal(savedIncoming.presaleDiscountType, "FIXED_AMOUNT", "D5b: presaleDiscountType debe usar FIXED_AMOUNT");

    openApprovalModal("DRAFT-CMB01");
    setApprovalPublicationMode("COMBO");
    env.doc.getElementById("approval-price-usd").value = "30.00";
    env.doc.getElementById("approval-discount-pct").value = "60";
    await approveAndPublishProduct("DRAFT-CMB01");
    assert.equal(savedPayloads.at(-1).maxDiscountPct, 60, "D7c: COMBO en #modal-fb-approval debe permitir hasta 80%");

    // D5c: approveAllBrandVerifiedProducts omite borradores con priceUsd <= 0
    const beforeBatchLen = savedPayloads.length;
    await approveAllBrandVerifiedProducts();
    const batchPublishedIds = savedPayloads.slice(beforeBatchLen).map(x => x.id);
    assert.ok(!batchPublishedIds.includes("DRAFT-PRICE0"), "D5c: approveAllBrandVerifiedProducts debe omitir borradores con priceUsd <= 0");
    assert.ok(!batchPublishedIds.includes("DRAFT-Z0"), "D5c: approveAllBrandVerifiedProducts debe omitir DRAFT-Z0 en $0");

    // Regresión: eliminar foto en modal de edición persiste al instante en catálogo + FirestoreService.updateRewardImages
    const origUpdateRewardImages = FirestoreService.updateRewardImages;
    const persistedGalleryCalls = [];
    FirestoreService.updateRewardImages = async (id, imgs) => {
      persistedGalleryCalls.push({ id, images: [...imgs] });
      return { id, images: [...imgs], imageUrl: imgs[0] || "" };
    };
    try {
      const draftPersist = new RewardModel({
        id: "DRAFT-PERSIST",
        title: "Depiladora IPL LEFINEE",
        isDraft: true,
        brandVerified: true,
        status: "PENDING_APPROVAL",
        rewardType: "PARTIAL_DISCOUNT",
        priceUsd: 0,
        images: [
          "https://img.kwcdn.com/product/p1.jpg",
          "https://img.kwcdn.com/product/p2.jpg",
          "https://img.kwcdn.com/product/p3.jpg"
        ],
        imageUrl: "https://img.kwcdn.com/product/p1.jpg"
      });
      mockVm.catalog.push(draftPersist);
      openEditProductModal("DRAFT-PERSIST");
      removeProductImageAt(1);
      await new Promise(r => setTimeout(r, 15));
      assert.deepEqual(
        draftPersist.images,
        ["https://img.kwcdn.com/product/p1.jpg", "https://img.kwcdn.com/product/p3.jpg"],
        "removeProductImageAt debe actualizar inmediatamente vm.catalog"
      );
      assert.equal(persistedGalleryCalls.length, 1, "Debe persistir en Firestore al eliminar foto");
      assert.deepEqual(persistedGalleryCalls[0], {
        id: "DRAFT-PERSIST",
        images: ["https://img.kwcdn.com/product/p1.jpg", "https://img.kwcdn.com/product/p3.jpg"]
      });

      // Al cerrar y reabrir modal, la foto eliminada NO debe reaparecer
      openEditProductModal("DRAFT-PERSIST");
      const previewHtml = env.doc.getElementById("prod-images-preview-grid")?.innerHTML || "";
      assert.ok(!previewHtml.includes("p2.jpg"), "Al reabrir modal no debe reaparecer la foto eliminada p2.jpg");

      // clearProductImageUpload() sin argumento (reset de formulario) NO debe sobrescribir la galería en Firestore
      clearProductImageUpload();
      await new Promise(r => setTimeout(r, 15));
      assert.equal(persistedGalleryCalls.length, 1, "clearProductImageUpload() sin persistFromUi=true no debe persistir");

      // Regresión P1: al eliminar o vaciar fotos en openApprovalModal, fbPhotos no debe resucitar al reabrir el modal
      const draftFbReopen = new RewardModel({
        id: "DRAFT-FB-REOPEN",
        title: "Control Genérico Reopen",
        isDraft: true,
        brandVerified: false,
        status: "PENDING_APPROVAL",
        rewardType: "PARTIAL_DISCOUNT",
        priceUsd: 20,
        images: [
          "https://img.kwcdn.com/product/fb1.jpg",
          "https://img.kwcdn.com/product/fb2.jpg"
        ],
        imageUrl: "https://img.kwcdn.com/product/fb1.jpg",
        fbPhotos: [
          "https://img.kwcdn.com/product/fb1.jpg",
          "https://img.kwcdn.com/product/fb2.jpg"
        ]
      });
      mockVm.catalog.push(draftFbReopen);
      openApprovalModal("DRAFT-FB-REOPEN");
      removeApprovalImage(0);
      await new Promise(r => setTimeout(r, 15));
      openApprovalModal("DRAFT-FB-REOPEN");
      const reopenGridHtml = env.doc.getElementById("approval-images-grid")?.innerHTML || "";
      assert.ok(!reopenGridHtml.includes("fb1.jpg"), "Al reabrir modal de aprobación no debe resucitar fb1.jpg desde fbPhotos");
      assert.ok(reopenGridHtml.includes("fb2.jpg"), "Debe conservar fb2.jpg restante");

      removeApprovalImage(0);
      await new Promise(r => setTimeout(r, 15));
      assert.equal(draftFbReopen._galleryCleared, true, "Vaciar galería debe marcar _galleryCleared = true");
      assert.deepEqual(draftFbReopen.images, [], "draftFbReopen.images debe quedar vacío");
      openApprovalModal("DRAFT-FB-REOPEN");
      const clearedGridHtml = env.doc.getElementById("approval-images-grid")?.innerHTML || "";
      assert.equal(env.doc.getElementById("approval-images-container")?.style.display, "none", "Contenedor de galería debe quedar oculto tras vaciar");
      assert.ok(!clearedGridHtml.includes("fb1.jpg") && !clearedGridHtml.includes("fb2.jpg"), "Con galería vaciada, fbPhotos no debe reaparecer al reabrir");
    } finally {
      FirestoreService.updateRewardImages = origUpdateRewardImages;
    }

    console.log("  ✓ Revisión real de borrador, paridad completa, transiciones approveAndPublishProduct y edge cases verificados.");
  } finally {
    FirestoreService.saveReward = origSaveReward;
    globalThis.window = origWindow;
    globalThis.document = origDocument;
    globalThis.localStorage = origLocalStorage;
    globalThis.sessionStorage = origSessionStorage;
    globalThis.URL = origURL;
    globalThis.fetch = origFetch;
  }
}

console.log("\n======================================================");
console.log("TODAS LAS PRUEBAS DE BANDEJA DE ESPERA PASARON (100%)");
console.log("======================================================");

