import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { InMemoryStorage } from "./e2e/harness.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Setup minimal browser globals with active mocked Firebase BEFORE importing services/viewmodels
const localStore = new InMemoryStorage();
const sessionStore = new InMemoryStorage();
const storageKey = "dev_wired_club_mvvm_db_v2";
localStore.setItem(storageKey, JSON.stringify({
  rewards: { "REW-SNAP-1": { id: "REW-SNAP-1", title: "Mouse Snapshot", priceUsd: 25, stock: 2, status: "ACTIVE" } },
  tokens: { "WP-SNAP-1": { tokenCode: "WP-SNAP-1", pointsValue: 50, invoiceFolio: "0001", status: "UNCLAIMED" } },
  vouchers: { "V-SNAP-1": { code: "V-SNAP-1", userId: "CLIENT-58430001", rewardId: "REW-SNAP-1", status: "ACTIVE" } },
  users: { "CLIENT-58430001": { uid: "CLIENT-58430001", displayName: "Socio Snap", phone: "58430001", wiredPoints: 100 } },
  batches: [],
  ledger: {},
  comments: {}
}));

let hangingGetCalls = 0;
let commentsGetCalls = 0;
let onSnapshotRewardCb = null;

const fakeDb = {
  collection(colName) {
    const makeQuery = () => ({
      where: () => makeQuery(),
      doc: () => ({ set: async () => {} }),
      get: () => {
        if (colName.includes("product_comments")) commentsGetCalls++;
        hangingGetCalls++;
        return new Promise(() => {}); // Never resolves -> tests withTimeout bound
      },
      onSnapshot: (onNext) => {
        if (colName.includes("rewards_catalog")) onSnapshotRewardCb = onNext;
        return () => {};
      }
    });
    return makeQuery();
  }
};

globalThis.localStorage = localStore;
globalThis.sessionStorage = sessionStore;
globalThis.window = {
  location: { hostname: "localhost", search: "", pathname: "/", hash: "", href: "http://localhost/" },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {},
  history: { replaceState: () => {} },
  firebase: {
    apps: [{ name: "[DEFAULT]" }],
    firestore: () => fakeDb,
    auth: () => ({})
  }
};
globalThis.document = { title: "Test" };

const loadMod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const { FirestoreService } = await loadMod("js/services/FirestoreService.js");
const { AdminViewModel } = await loadMod("js/viewmodels/AdminViewModel.js");
const { CustomerViewModel } = await loadMod("js/viewmodels/CustomerViewModel.js");

// 1. StorageEngine in-memory cache + QuotaExceededError resilience
const snap1 = FirestoreService.getSnapshot();
const snap2 = FirestoreService.getSnapshot();
assert.equal(snap1, snap2, "StorageEngine.getSnapshot reutiliza caché en memoria cuando localStorage no cambia");
assert.ok(snap1.rewards["REW-SNAP-1"], "Snapshot inicial contiene datos sembrados");

const origSetItem = localStore.setItem.bind(localStore);
localStore.setItem = () => { throw new Error("QuotaExceededError"); };
const snapBeforeQuota = FirestoreService.getSnapshot();
snapBeforeQuota.rewards["REW-MEM-ONLY"] = { id: "REW-MEM-ONLY", title: "En Memoria", status: "ACTIVE", priceUsd: 10, stock: 1 };
await FirestoreService.saveReward({ id: "REW-MEM-ONLY", title: "En Memoria", status: "ACTIVE", priceUsd: 10, stock: 1 });
assert.ok(FirestoreService.getSnapshot().rewards["REW-MEM-ONLY"], "saveSnapshot preserva caché en memoria ante QuotaExceededError");
localStore.setItem = origSetItem;

// 2. withTimeout acota lecturas colgadas de Firestore: fallback por defecto y rechazo cuando throwOnError: true
const origSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms === 8000 ? 15 : ms, ...args);
try {
  const [rew, tok, vou, usr] = await Promise.all([
    FirestoreService.fetchRewards(),
    FirestoreService.fetchTokens(),
    FirestoreService.fetchVouchers(),
    FirestoreService.fetchUsers()
  ]);
  assert.ok(hangingGetCalls >= 4, "Se invocaron las 4 consultas Firestore");
  assert.ok(rew.some(r => r.id === "REW-SNAP-1"), "fetchRewards cae a snapshot tras timeout");
  assert.ok(tok.some(t => t.tokenCode === "WP-SNAP-1"), "fetchTokens cae a snapshot tras timeout");
  assert.ok(vou.some(v => v.code === "V-SNAP-1"), "fetchVouchers cae a snapshot tras timeout");
  assert.ok(usr.some(u => u.uid === "CLIENT-58430001"), "fetchUsers cae a snapshot tras timeout");

  // throwOnError: true propaga el error de timeout para que AdminViewModel registre lastError
  await assert.rejects(() => FirestoreService.fetchRewards({ throwOnError: true }), /timeout/i);
  await assert.rejects(() => FirestoreService.fetchTokens({ throwOnError: true }), /timeout/i);
  await assert.rejects(() => FirestoreService.fetchVouchers({ throwOnError: true }), /timeout/i);
  await assert.rejects(() => FirestoreService.fetchUsers({ throwOnError: true }), /timeout/i);

  // AdminViewModel.refreshData() real con Firestore colgado: preserva snapshot hidratado y llena lastError
  const vmTimeout = new AdminViewModel();
  vmTimeout.hydrateFromSnapshot();
  assert.ok(vmTimeout.catalog.some(r => r.id === "REW-SNAP-1"), "Snapshot hidratado previo al timeout");
  await vmTimeout.refreshData({ force: true });
  assert.equal(vmTimeout.isLoading, false, "isLoading vuelve a false tras timeout");
  assert.ok(vmTimeout.lastError && /timeout/i.test(vmTimeout.lastError), "lastError refleja timeout de Firestore vía throwOnError: true");
  assert.ok(vmTimeout.catalog.some(r => r.id === "REW-SNAP-1"), "Snapshot hidratado de catálogo se preserva intacto tras timeout");
  assert.ok(vmTimeout.tokens.some(t => t.tokenCode === "WP-SNAP-1"), "Snapshot hidratado de tokens se preserva intacto tras timeout");
} finally {
  globalThis.setTimeout = origSetTimeout;
}

// 3. subscribeProductComments / subscribeAllProductComments no hacen fetch duplicado cuando onSnapshot está activo
commentsGetCalls = 0;
const unsubSingle = FirestoreService.subscribeProductComments("REW-SNAP-1", () => {});
const unsubAll = FirestoreService.subscribeAllProductComments(() => {});
assert.equal(commentsGetCalls, 0, "Suscripciones de comentarios con db activo no disparan .get() redundante");
unsubSingle();
unsubAll();

// 4. AdminViewModel: hidratación síncrona, refresh paralelo, dedup _inFlightRefresh, TTL y error handling
const origFetchRewards = FirestoreService.fetchRewards;
const origFetchTokens = FirestoreService.fetchTokens;
const origFetchVouchers = FirestoreService.fetchVouchers;
const origFetchUsers = FirestoreService.fetchUsers;

try {
  // 4a. init() hidrata síncronamente desde snapshot antes de resolver red
  sessionStore.setItem("melty_admin_auth", "110805");
  let resolveRewards;
  FirestoreService.fetchRewards = () => new Promise(res => { resolveRewards = res; });
  FirestoreService.fetchTokens = async () => [{ tokenCode: "WP-LIVE-1", pointsValue: 100, status: "UNCLAIMED" }];
  FirestoreService.fetchVouchers = async () => [];
  FirestoreService.fetchUsers = async () => [];

  const adminVm = new AdminViewModel();
  adminVm.init();
  assert.equal(adminVm.isAuthenticated, true);
  assert.ok(adminVm.catalog.some(r => r.id === "REW-SNAP-1"), "init() hidrata catálogo desde snapshot inmediatamente");
  assert.ok(adminVm.tokens.some(t => t.tokenCode === "WP-SNAP-1"), "init() hidrata tokens desde snapshot inmediatamente");
  resolveRewards([{ id: "REW-LIVE-1", title: "Live", status: "ACTIVE", priceUsd: 20, stock: 1 }]);
  await adminVm._inFlightRefresh;

  // 4b. Paralelismo + deduplicación de llamadas concurrentes + TTL
  const started = [];
  const gates = [];
  const makeDeferredFetch = (name, val) => () => {
    started.push(name);
    return new Promise(res => gates.push(() => res(val)));
  };
  FirestoreService.fetchRewards = makeDeferredFetch("rewards", [{ id: "REW-P", title: "P", status: "ACTIVE", priceUsd: 10, stock: 1 }]);
  FirestoreService.fetchTokens = makeDeferredFetch("tokens", []);
  FirestoreService.fetchVouchers = makeDeferredFetch("vouchers", []);
  FirestoreService.fetchUsers = makeDeferredFetch("users", []);

  const p1 = adminVm.refreshData({ force: true });
  const inFlightRef = adminVm._inFlightRefresh;
  const p2 = adminVm.refreshData(); // debe reutilizar _inFlightRefresh sin duplicar lecturas
  assert.equal(adminVm._inFlightRefresh, inFlightRef, "Llamadas concurrentes a refreshData comparten _inFlightRefresh");
  assert.deepEqual(started, ["rewards", "tokens", "vouchers", "users"], "Las 4 colecciones se consultan en paralelo una sola vez");
  gates.forEach(fn => fn());
  await Promise.all([p1, p2]);
  assert.equal(adminVm.isLoading, false);

  // TTL respeta minIntervalMs cuando !force
  const callsBeforeTtl = started.length;
  await adminVm.refreshData({ minIntervalMs: 60000 });
  assert.equal(started.length, callsBeforeTtl, "minIntervalMs evita recarga redundante dentro del TTL");

  // 4c. Error en una colección no cuelga isLoading y registra lastError + notify
  let notifiedCount = 0;
  adminVm.subscribe(() => { notifiedCount++; });
  FirestoreService.fetchRewards = async (opts) => {
    assert.equal(opts?.throwOnError, true, "AdminViewModel.refreshData pasa throwOnError: true");
    throw new Error("Fallo red simulado");
  };
  FirestoreService.fetchTokens = async () => [];
  FirestoreService.fetchVouchers = async () => [];
  FirestoreService.fetchUsers = async () => [];
  await adminVm.refreshData({ force: true });
  assert.equal(adminVm.isLoading, false, "finally garantiza isLoading = false tras rechazo");
  assert.ok(adminVm.lastError && adminVm.lastError.includes("Fallo red simulado"), "lastError registra fallo parcial");
  assert.ok(notifiedCount >= 2, "notify() se invoca al iniciar y en finally");

  // 4d. Mutación post-escritura (updateUserPin) dispara refreshData({ force: true }) evitando caché TTL
  let pinRefreshCount = 0;
  const origGetUserPin = FirestoreService.getUser;
  const origSaveUserPin = FirestoreService.saveUser;
  FirestoreService.getUser = async (uid) => ({ uid, displayName: "Socio Pin", phone: "58430001", pin: "1234" });
  FirestoreService.saveUser = async () => {};
  FirestoreService.fetchRewards = async () => { pinRefreshCount++; return []; };
  try {
    adminVm.lastSyncedAt = Date.now(); // dentro de cualquier TTL reciente
    await adminVm.updateUserPin("CLIENT-58430001", "5678");
    assert.equal(pinRefreshCount, 1, "updateUserPin fuerza refreshData({ force: true }) post-escritura");
  } finally {
    FirestoreService.getUser = origGetUserPin;
    FirestoreService.saveUser = origSaveUserPin;
  }
} finally {
  FirestoreService.fetchRewards = origFetchRewards;
  FirestoreService.fetchTokens = origFetchTokens;
  FirestoreService.fetchVouchers = origFetchVouchers;
  FirestoreService.fetchUsers = origFetchUsers;
}

// 5. CustomerViewModel: instant paint desde snapshot y cero doble lectura de catálogo en init()
{
  const origSubscribe = FirestoreService.subscribeRewards;
  const origGetUser = FirestoreService.getUser;
  const origRefreshFetch = FirestoreService.fetchRewards;
  let customerFetchCount = 0;
  let userLookupStarted = false;

  localStore.setItem("dev_melty_client_uid", "CLIENT-58430001");
  FirestoreService.fetchRewards = async () => { customerFetchCount++; return []; };
  FirestoreService.subscribeRewards = (cb) => {
    onSnapshotRewardCb = cb;
    return () => {};
  };
  FirestoreService.getUser = async () => {
    userLookupStarted = true;
    return { uid: "CLIENT-58430001", displayName: "Socio", phone: "58430001", wiredPoints: 50 };
  };
  const origFetchVouchersC = FirestoreService.fetchVouchers;
  const origFetchLedgerC = FirestoreService.fetchLedger;
  FirestoreService.fetchVouchers = async () => [];
  FirestoreService.fetchLedger = async () => [];

  try {
    const cvm = new CustomerViewModel();
    const initPromise = cvm.init();
    assert.ok(cvm.catalog.some(r => r.id === "REW-SNAP-1"), "CustomerViewModel.init hidrata catálogo desde snapshot inmediatamente");
    assert.equal(userLookupStarted, true, "getUser inicia en paralelo sin bloquearse en refreshCatalog");
    if (typeof onSnapshotRewardCb === "function") {
      onSnapshotRewardCb([{ id: "REW-SNAP-1", title: "Mouse Snapshot", priceUsd: 25, stock: 2, status: "ACTIVE" }]);
    }
    await initPromise;
    assert.equal(customerFetchCount, 0, "CustomerViewModel.init no ejecuta fetchRewards() duplicado cuando subscribeRewards entrega datos");
  } finally {
    FirestoreService.subscribeRewards = origSubscribe;
    FirestoreService.getUser = origGetUser;
    FirestoreService.fetchRewards = origRefreshFetch;
    FirestoreService.fetchVouchers = origFetchVouchersC;
    FirestoreService.fetchLedger = origFetchLedgerC;
  }
}

// 6. Invariantes de admin-app.js y vistas admin (TTL por pestaña, { force: true } post-escritura, comentarios solo autenticado, render sin side-effect saveReward)
{
  const adminAppSrc = fs.readFileSync(path.join(ROOT, "js/admin-app.js"), "utf8");
  assert.ok(adminAppSrc.includes("vm.refreshData({ minIntervalMs: 15000 })"), "switchAdminTab usa refresh con TTL de 15s");
  assert.ok(adminAppSrc.includes("ensureAdminCommentsSubscription(false)") && adminAppSrc.includes("ensureAdminCommentsSubscription(true)"),
    "subscribeAllProductComments se difiere hasta autenticación admin");
  const renderTableSlice = adminAppSrc.slice(adminAppSrc.indexOf("function renderCatalogTable"), adminAppSrc.indexOf("function renderCatalogTable") + 2500);
  assert.ok(!renderTableSlice.includes("FirestoreService.saveReward("), "renderCatalogTable no dispara escrituras FirestoreService.saveReward en el render");

  for (const rel of ["js/viewmodels/AdminViewModel.js", "js/views/AdminInvoiceBatchView.js", "js/views/AdminUsersView.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const calls = [...src.matchAll(/\.refreshData\(([^)]*)\)/g)].map(m => m[1].trim());
    const nonInitCalls = rel.endsWith("AdminViewModel.js")
      ? calls.filter((arg, idx) => idx > 0) // primera llamada está en init(), luego de hydrateFromSnapshot
      : calls;
    assert.ok(nonInitCalls.length > 0 && nonInitCalls.every(arg => arg.includes("force: true")),
      `${rel}: todas las llamadas post-escritura a refreshData pasan { force: true }`);
  }
}

console.log("PASS: R2 AdminViewModel parallel refresh, FirestoreService timeout, and mobile cold-load invariants verified.");
