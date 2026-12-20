import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "url";
import { setupTestEnvironment } from "./e2e/harness.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const { doc, win, localStorage } = setupTestEnvironment("admin.html");
await load("js/admin-app.js");
win.document.dispatchEvent({ type: "DOMContentLoaded" });

const { RewardModel } = await load("js/models/RewardModel.js");
const { AdminViewModel } = await load("js/viewmodels/AdminViewModel.js");
const { CustomerViewModel } = await load("js/viewmodels/CustomerViewModel.js");
const { FirestoreService } = await load("js/services/FirestoreService.js");

// R1.1: Etiqueta y texto explicativo dinámico en #modal-new-product
win.openNewProductModal();
assert.ok(doc.getElementById("prod-cost-helper"), "#prod-cost-helper debe existir");
assert.equal(doc.getElementById("prod-cost").getAttribute("min"), "0", "#prod-cost debe tener min=0");

win.setProductPublicationMode("INCOMING");
assert.ok(doc.getElementById("lbl-prod-cost").textContent.includes("DCTO. EXTRA EN PUNTOS"), "Etiqueta clara en INCOMING");
const helperIncoming = doc.getElementById("prod-cost-helper").textContent.toLowerCase();
assert.ok(helperIncoming.includes("preventa") && helperIncoming.includes("no es gratis"), "Helper INCOMING aclara preventa y que 0 no es gratis");

// R1.2: applyCalculatedIncomingToProduct preserva WP ingresado y actualiza pill
doc.getElementById("calc-incoming-price-usd").value = "50";
doc.getElementById("calc-incoming-discount-val").value = "10"; // 10% -> $45 preventa
doc.getElementById("prod-cost").value = "150"; // -$3.00 extra opcional -> $42 min
win.onProdCostInput(doc.getElementById("prod-cost"));
assert.equal(doc.getElementById("prod-cost").value, "150", "No debe sobrescribir #prod-cost a 0");
const pillText = doc.getElementById("prod-commercial-summary-pill").innerHTML;
assert.ok(pillText.includes("150 WP") && pillText.includes("42.00"), "Pill debe reflejar descuento extra opcional con 150 WP");

// R1.3: RewardModel coherente en INCOMING con 0 WP y >0 WP
const futureIso = new Date(Date.now() + 86400000 * 3).toISOString();
const incZero = new RewardModel({ id: "INC-0", title: "Prod 0", status: "INCOMING", isIncoming: true, estimatedArrival: futureIso, priceUsd: 50, presaleDiscountType: "PERCENTAGE", presaleDiscountValue: 10, pointsCost: 0 });
assert.equal(incZero.presalePriceUsd, 45);
assert.equal(incZero.maxDiscountUsd, 0);
assert.equal(incZero.cashToPayUsd, 45, "0 WP en preventa no vuelve gratis el producto");

const incExtra = new RewardModel({ id: "INC-150", title: "Prod 150", status: "INCOMING", isIncoming: true, estimatedArrival: futureIso, priceUsd: 50, presaleDiscountType: "PERCENTAGE", presaleDiscountValue: 10, pointsCost: 150 });
assert.equal(incExtra.maxDiscountUsd, 3);
assert.equal(incExtra.cashToPayUsd, 42);

// R1.4: CustomerViewModel.reservePreOrder aplica puntos opcionales solo si >0 y respeta 0 por defecto
const cvm = new CustomerViewModel();
cvm.catalog = [incZero, incExtra];
const savedUser = await FirestoreService.saveUser({ uid: "CLIENT-58430001", displayName: "Ana Perez", phone: "58430001", wiredPoints: 300 });
cvm.currentUser = savedUser;
const vDefault = await cvm.reservePreOrder("INC-150", { fullName: "Ana Perez", phone: "58430001" });
assert.equal(vDefault.pointsSpent, 0);
assert.equal(vDefault.cashToPayUsd, 45);
const vExtra = await cvm.reservePreOrder("INC-150", { fullName: "Ana Perez", phone: "58430001", pointsToUse: 150 });
assert.equal(vExtra.pointsSpent, 150);
assert.equal(vExtra.cashToPayUsd, 42);

// R2.1: Bloqueo UI en tiempo real (keydown '-' y valores negativos en input)
for (const id of ["prod-cost", "prod-stock", "prod-purchase-price-usd", "approval-stock", "release-incoming-stock-input", "release-incoming-price-input"]) {
  const el = doc.getElementById(id);
  let prevented = false;
  el.dispatchEvent({ type: "keydown", key: "-", preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true, `keydown '-' debe bloquearse en #${id}`);
  el.value = "-12";
  el.dispatchEvent({ type: "input" });
  assert.equal(el.value, "", `input negativo debe limpiarse en #${id}`);
}

// R2.2: Rechazo estricto al guardar (saveProductAdmin, executeConfirmReleaseIncoming, AdminViewModel.addReward)
const dbCountBefore = () => Object.keys(JSON.parse(localStorage.getItem("dev_wired_club_mvvm_db_v2") || localStorage.getItem("wired_club_mvvm_db_v2") || '{"rewards":{}}').rewards || {}).length;
const beforeCnt = dbCountBefore();

win.openNewProductModal();
doc.getElementById("prod-title").value = "Test Negativo";
doc.getElementById("prod-stock").value = "-3";
await win.saveProductAdmin({ keepAsDraft: true });
assert.equal(dbCountBefore(), beforeCnt, "saveProductAdmin debe rechazar stock negativo incluso en borrador");

doc.getElementById("prod-stock").value = "2";
doc.getElementById("prod-purchase-price-usd").value = "-5";
await win.saveProductAdmin();
assert.equal(dbCountBefore(), beforeCnt, "saveProductAdmin debe rechazar costo/unidad negativo");

win.setProductPublicationMode("INCOMING");
doc.getElementById("prod-purchase-price-usd").value = "";
doc.getElementById("prod-cost").value = "-20";
await win.saveProductAdmin();
assert.equal(dbCountBefore(), beforeCnt, "saveProductAdmin debe rechazar WP negativo en INCOMING");

const adminVm = new AdminViewModel();
await assert.rejects(() => adminVm.addReward({ title: "Neg", rewardType: "PARTIAL_DISCOUNT", priceUsd: -1, pointsCost: 0, stock: 1, isDraft: true }), /negativo/i);
await assert.rejects(() => adminVm.addReward({ title: "Neg2", rewardType: "PARTIAL_DISCOUNT", priceUsd: 10, purchasePriceUsd: -2, pointsCost: 0, stock: 1 }), /negativo/i);

// R2.3: executeConfirmReleaseIncoming rechaza stock <= 0 o precio < 0 sin silenciar
await FirestoreService.saveReward(incZero.toJSON());
win.openReleaseIncomingModal("INC-0");
doc.getElementById("release-incoming-stock-input").value = "-2";
await win.executeConfirmReleaseIncoming();
const stillIncoming = await FirestoreService.getReward("INC-0");
assert.equal(stillIncoming.status, "INCOMING", "executeConfirmReleaseIncoming no debe mutar producto si stock es negativo");

console.log("✓ Verificación R1 (WP preventa) + R2 (bloqueo negativos) aprobada.");
