/* Servicio de Persistencia y Transacciones Atómicas (Cloud Firestore + Local Mirror) */
import { db } from "../config/firebase.js";
import { getCollectionName, getStorageKey, isProduction, getEnvironmentInfo } from "../config/env.js";
import { INITIAL_TOKENS } from "../data/initialTokens.js";
import { cleanProfanity, hasProfanity } from "../utils/ProfanityFilter.js";

const LOCAL_STORAGE_KEY = getStorageKey("wired_club_mvvm_db_v2");
const FIRESTORE_READ_TIMEOUT_MS = 8000;

function withTimeout(promise, ms = FIRESTORE_READ_TIMEOUT_MS, label = "Firestore") {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timeout (${ms}ms)`));
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Sanitizador recursivo para Firestore: convierte undefined a null o cadenas seguras
 * para evitar el error de SDK 'Unsupported field value: undefined'.
 */
export function sanitizeForFirestore(val) {
  if (val === undefined) return null;
  if (val === null) return null;
  if (typeof val !== "object") return val;
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) {
    return val.map(item => sanitizeForFirestore(item));
  }
  const clean = {};
  for (const [key, value] of Object.entries(val)) {
    if (value === undefined) {
      clean[key] = null;
    } else if (value !== null && typeof value === "object") {
      clean[key] = sanitizeForFirestore(value);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

class StorageEngine {
  constructor() {
    this._memSnap = null;
    this._lastRaw = null;
    this._quotaFallback = false;
    this.init();
  }

  init() {
    if (typeof localStorage === "undefined") {
      this._memSnap = this.getBlank();
      return;
    }
    // Purgar agresivamente cualquier residuo de versiones anteriores para que NUNCA queden datos fantasma
    try {
      const keysToPurge = [];
      const isProd = isProduction();
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (isProd) {
          if (!k.startsWith("dev_") && (k.startsWith("wired_club_mvvm_db_") || k.startsWith("wired_club_catalog_")) && k !== LOCAL_STORAGE_KEY) {
            keysToPurge.push(k);
          }
        } else {
          if (k.startsWith("dev_wired_club_mvvm_db_") && k !== LOCAL_STORAGE_KEY) {
            keysToPurge.push(k);
          }
        }
      }
      keysToPurge.forEach(k => localStorage.removeItem(k));
    } catch (e) {}

    let snap = null;
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) {
        snap = this.getBlank();
        const serialized = JSON.stringify(snap);
        localStorage.setItem(LOCAL_STORAGE_KEY, serialized);
        this._lastRaw = serialized;
      } else {
        snap = JSON.parse(raw) || this.getBlank();
        if (!snap.tokens) snap.tokens = {};
        if (!snap.users) snap.users = {};
        if (!snap.rewards) snap.rewards = {};
        if (!snap.vouchers) snap.vouchers = {};
        if (!snap.batches) snap.batches = [];
        if (!snap.ledger) snap.ledger = {};
        if (!snap.comments) snap.comments = {};
        const serialized = JSON.stringify(snap);
        localStorage.setItem(LOCAL_STORAGE_KEY, serialized);
        this._lastRaw = serialized;
      }
    } catch (e) {
      snap = snap || this.getBlank();
    }
    this._memSnap = snap;

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("storage", (e) => {
        if (e && e.key === LOCAL_STORAGE_KEY) {
          this._memSnap = null;
          this._lastRaw = null;
          this._quotaFallback = false;
        }
      });
    }
  }

  getSnapshot() {
    if (typeof localStorage === "undefined") {
      if (!this._memSnap) this._memSnap = this.getBlank();
      return this._memSnap;
    }
    if (this._quotaFallback && this._memSnap) {
      return this._memSnap;
    }
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) {
        this._lastRaw = null;
        this._memSnap = this.getBlank();
        return this._memSnap;
      }
      if (this._memSnap && raw === this._lastRaw) {
        return this._memSnap;
      }
      const parsed = JSON.parse(raw);
      this._lastRaw = raw;
      this._memSnap = parsed || this.getBlank();
      return this._memSnap;
    } catch (e) {
      if (!this._memSnap) this._memSnap = this.getBlank();
      return this._memSnap;
    }
  }

  getBlank() {
    return { users: {}, rewards: {}, vouchers: {}, tokens: {}, batches: [], ledger: {}, comments: {} };
  }

  saveSnapshot(data) {
    this._memSnap = data;
    if (typeof localStorage === "undefined") {
      return;
    }
    try {
      const serialized = JSON.stringify(data);
      localStorage.setItem(LOCAL_STORAGE_KEY, serialized);
      this._lastRaw = serialized;
      this._quotaFallback = false;
    } catch (e) {
      this._quotaFallback = true;
      console.warn("StorageEngine saveSnapshot error (caché en memoria preservada):", e?.message || e);
    }
  }
}

const engine = new StorageEngine();

export class FirestoreService {
  static hasLiveDb() {
    return Boolean(db);
  }

  // Sincronización en tiempo real del Catálogo (Cloud Firestore)
  static subscribeRewards(callback) {
    if (!db || typeof callback !== "function") return () => {};
    try {
      return db.collection(getCollectionName("rewards_catalog")).onSnapshot(snap => {
        const local = engine.getSnapshot();
        local.rewards = {};
        if (snap && !snap.empty) {
          snap.forEach(doc => {
            local.rewards[doc.id] = doc.data();
          });
        }
        engine.saveSnapshot(local);
        callback(Object.values(local.rewards));
      }, err => {
        console.warn("Firestore subscribeRewards error:", err.message);
      });
    } catch (e) {
      console.warn("Firestore subscribeRewards exception:", e.message);
      return () => {};
    }
  }

  // Sincronización de Catálogo desde Firestore
  static async fetchRewards({ throwOnError = false } = {}) {
    if (db) {
      try {
        const snap = await withTimeout(
          db.collection(getCollectionName("rewards_catalog")).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "fetchRewards"
        );
        const local = engine.getSnapshot();
        // Reemplazar COMPLETAMENTE el catálogo local — evita productos "fantasma"
        local.rewards = {};
        if (snap && !snap.empty) {
          snap.forEach(doc => {
            local.rewards[doc.id] = { id: doc.id, ...doc.data() };
          });
        }
        engine.saveSnapshot(local);

        if (!isProduction()) {
          const list = Object.values(local.rewards);
          const needsEnrich = list.length > 0 && (
            list.some(r => r.id && r.id.startsWith("REW-DEMO") && (!r.description || !r.description.includes("\n"))) ||
            (list.some(r => r.id && r.id.startsWith("REW-DEMO")) && !list.some(r => r.id && r.id.startsWith("REW-DEMO-INCOMING"))) ||
            (list.some(r => r.id && r.id.startsWith("REW-DEMO")) && !list.some(r => r.id && (r.id.startsWith("REW-DEMO-COMBO") || r.id.startsWith("REW-COMBO"))))
          );
          if (needsEnrich) {
            await this.seedDevData();
            return Object.values(engine.getSnapshot().rewards || {});
          }
        }

        return Object.values(local.rewards);
      } catch (e) {
        console.warn("Firestore fetchRewards fallback a local:", e.message);
        if (throwOnError) throw e;
      }
    }
    const snap = engine.getSnapshot();
    if (!isProduction()) {
      const list = Object.values(snap.rewards || {});
      const needsEnrich = list.length > 0 && (
        list.some(r => r.id && r.id.startsWith("REW-DEMO") && (!r.description || !r.description.includes("\n"))) ||
        (list.some(r => r.id && r.id.startsWith("REW-DEMO")) && !list.some(r => r.id && r.id.startsWith("REW-DEMO-INCOMING"))) ||
        (list.some(r => r.id && r.id.startsWith("REW-DEMO")) && !list.some(r => r.id && (r.id.startsWith("REW-DEMO-COMBO") || r.id.startsWith("REW-COMBO"))))
      );
      if (needsEnrich) {
        await this.seedDevData();
        return Object.values(engine.getSnapshot().rewards || {});
      }
    }
    return Object.values(snap.rewards || {});
  }

  static async getReward(rewardId) {
    if (!rewardId) return null;
    if (db) {
      try {
        const doc = await withTimeout(
          db.collection(getCollectionName("rewards_catalog")).doc(rewardId).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "getReward"
        );
        if (doc.exists) {
          const r = { id: doc.id, ...doc.data() };
          const snap = engine.getSnapshot();
          if (!snap.rewards) snap.rewards = {};
          snap.rewards[rewardId] = r;
          engine.saveSnapshot(snap);
          return r;
        } else {
          // Si ya no existe en Firestore, purgarlo del snapshot local
          const snap = engine.getSnapshot();
          if (snap.rewards && snap.rewards[rewardId]) {
            delete snap.rewards[rewardId];
            engine.saveSnapshot(snap);
          }
          return null;
        }
      } catch (e) {
        console.warn("Firestore getReward fallback:", e.message);
      }
    }
    const snap = engine.getSnapshot();
    return (snap.rewards && snap.rewards[rewardId]) ? snap.rewards[rewardId] : null;
  }

  static getAllRewards() {
    const snap = engine.getSnapshot();
    return Object.values(snap.rewards || {});
  }

  static getSnapshot() {
    return engine.getSnapshot();
  }

  static saveSnapshot(snap) {
    engine.saveSnapshot(snap);
  }

  static syncStandalonePriceIntoCombos(savedReward, rewardsMap) {
    if (!savedReward || savedReward.rewardType === "COMBO") return [];
    const standaloneUsd = Number(savedReward.priceUsd);
    if (!Number.isFinite(standaloneUsd) || standaloneUsd <= 0 || !savedReward.title) return [];

    const norm = (s) => String(s || "")
      .replace(/^[\p{Extended_Pictographic}\p{Symbol}\p{Punctuation}\uFE0F\s]+/gu, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    const targetTitle = norm(savedReward.title);
    const maxPctRaw = savedReward.maxDiscountPct ?? savedReward.max_discount_pct;
    const updatedCombos = [];

    for (const combo of Object.values(rewardsMap || {})) {
      if (!combo || combo.rewardType !== "COMBO" || !Array.isArray(combo.comboData?.items)) continue;
      let touched = false;
      let needsRebalance = false;

      for (const cItem of combo.comboData.items) {
        if (!cItem) continue;
        const idMatch = Boolean(cItem.productId && savedReward.id && cItem.productId === savedReward.id);
        const titleMatch = Boolean(targetTitle && norm(cItem.title) === targetTitle);
        if (!idMatch && !titleMatch) continue;

        const newSep = Number(standaloneUsd.toFixed(2));
        const nextMaxPct = maxPctRaw !== undefined && maxPctRaw !== null ? Number(maxPctRaw) : Number(cItem.residualMaxDiscountPct || 0);
        cItem.residualPriceUsd = newSep;
        cItem.residualMaxDiscountPct = Number.isFinite(nextMaxPct) ? nextMaxPct : 0;
        if (Number(cItem.priceUsd) >= newSep) needsRebalance = true;
        touched = true;
      }

      const comboUsd = Number(combo.priceUsd);
      if (needsRebalance && Number.isFinite(comboUsd) && comboUsd > 0) {
        const items = combo.comboData.items;
        const weights = items.map(it => {
          const r = Number(it?.residualPriceUsd);
          const p = Number(it?.priceUsd);
          return Number.isFinite(r) && r > 0 ? r : (Number.isFinite(p) && p > 0 ? p : 0);
        });
        const totalWeight = weights.reduce((a, b) => a + b, 0);
        if (totalWeight > 0) {
          let runningSum = 0;
          items.forEach((it, idx) => {
            if (idx === items.length - 1) {
              it.priceUsd = Number(Math.max(0, comboUsd - runningSum).toFixed(2));
            } else {
              const part = Number(((comboUsd * weights[idx]) / totalWeight).toFixed(2));
              it.priceUsd = part;
              runningSum = Number((runningSum + part).toFixed(2));
            }
          });
        }
      }

      if (touched) {
        combo.updated_at = new Date().toISOString();
        updatedCombos.push(combo);
      }
    }
    return updatedCombos;
  }

  static async saveReward(reward) {
    const snap = engine.getSnapshot();
    if (!reward.id) {
      reward.id = "REW-" + Math.random().toString(36).substring(2, 8).toUpperCase();
    }
    reward.updated_at = new Date().toISOString();
    snap.rewards[reward.id] = reward;
    const syncedCombos = this.syncStandalonePriceIntoCombos(reward, snap.rewards);
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const sanitized = sanitizeForFirestore(reward);
        await db.collection(getCollectionName("rewards_catalog")).doc(reward.id).set(sanitized, { merge: true });
        for (const combo of syncedCombos) {
          await db.collection(getCollectionName("rewards_catalog")).doc(combo.id).set(sanitizeForFirestore(combo), { merge: true });
        }
      } catch (e) {
        console.warn("Firestore saveReward error:", e.message);
      }
    }
    return reward;
  }

  static async updateRewardImages(rewardId, images = []) {
    const id = String(rewardId || "").trim();
    if (!id) return null;
    const cleanImages = Array.isArray(images)
      ? images.filter(u => typeof u === "string" && u.trim()).map(u => u.trim())
      : [];
    const cover = cleanImages[0] || "";
    const now = new Date().toISOString();

    const snap = engine.getSnapshot();
    if (snap.rewards[id]) {
      snap.rewards[id].images = [...cleanImages];
      snap.rewards[id].imageUrl = cover;
      snap.rewards[id].image_url = cover;
      snap.rewards[id].updated_at = now;
      snap.rewards[id].updatedAt = now;
      engine.saveSnapshot(snap);
    }

    if (db) {
      try {
        await db.collection(getCollectionName("rewards_catalog")).doc(id).set(
          sanitizeForFirestore({
            images: cleanImages,
            imageUrl: cover,
            image_url: cover,
            updated_at: now,
            updatedAt: now
          }),
          { merge: true }
        );
      } catch (e) {
        console.warn("Firestore updateRewardImages error:", e.message);
      }
    }
    return { id, images: cleanImages, imageUrl: cover };
  }

  static async deleteReward(rewardId) {
    const snap = engine.getSnapshot();
    delete snap.rewards[rewardId];
    engine.saveSnapshot(snap);

    if (db) {
      try {
        await db.collection(getCollectionName("rewards_catalog")).doc(rewardId).delete();
      } catch (e) {
        console.warn("Firestore deleteReward error:", e.message);
      }
    }
  }

  // Usuarios / Socios
  static async getUser(uid) {
    if (db) {
      try {
        const doc = await withTimeout(
          db.collection(getCollectionName("users")).doc(uid).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "getUser"
        );
        if (doc.exists) {
          const u = doc.data();
          const snap = engine.getSnapshot();
          snap.users[uid] = u;
          engine.saveSnapshot(snap);
          return u;
        }
      } catch (e) {
        console.warn("Firestore getUser fallback:", e.message);
      }
    }
    const snap = engine.getSnapshot();
    return snap.users[uid] || null;
  }

  static async fetchUsers({ throwOnError = false } = {}) {
    if (db) {
      try {
        const snap = await withTimeout(
          db.collection(getCollectionName("users")).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "fetchUsers"
        );
        const local = engine.getSnapshot();
        // Overwrite completo — elimina usuarios fantasma que ya no existen en Firestore
        local.users = {};
        snap.forEach(doc => {
          local.users[doc.id] = doc.data();
        });
        engine.saveSnapshot(local);
        return Object.values(local.users);
      } catch (e) {
        console.warn("Firestore fetchUsers fallback:", e.message);
        if (throwOnError) throw e;
      }
    }
    const snap = engine.getSnapshot();
    return Object.values(snap.users);
  }

  static getAllUsers() {
    const snap = engine.getSnapshot();
    return Object.values(snap.users);
  }

  static async adjustUserPoints(uid, deltaPoints, reason = "Ajuste Administrativo") {
    let user = await this.getUser(uid);
    if (!user) throw new Error("Socio no encontrado");
    const delta = Number(deltaPoints);
    if (isNaN(delta) || delta === 0) throw new Error("Indica una cantidad de puntos válida");
    
    const currentPoints = Number(user.wiredPoints !== undefined ? user.wiredPoints : (user.wired_points || 0));
    const newBalance = Math.max(0, currentPoints + delta);
    user.wiredPoints = newBalance;
    user.wired_points = newBalance;
    if (delta > 0) {
      const lifetime = Number(user.lifetimePoints !== undefined ? user.lifetimePoints : (user.lifetime_points || 0));
      user.lifetimePoints = lifetime + delta;
      user.lifetime_points = lifetime + delta;
    }
    user.updated_at = new Date().toISOString();
    await this.saveUser(user);

    const ledgerEntry = {
      id: "TX-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6).toUpperCase(),
      type: delta > 0 ? "ADMIN_CREDIT" : "ADMIN_DEBIT",
      amount: Math.abs(delta),
      reason,
      timestamp: new Date().toISOString(),
      balanceAfter: newBalance
    };
    this.addLedgerEntry(uid, ledgerEntry);
    return { user, ledgerEntry };
  }

  static async saveUser(user) {
    if (user && user.phone) {
      user.phone = this.normalizePhone(user.phone) || user.phone;
    }
    const snap = engine.getSnapshot();
    snap.users[user.uid] = user;
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const sanitized = sanitizeForFirestore(user);
        await db.collection(getCollectionName("users")).doc(user.uid).set(sanitized, { merge: true });
      } catch (e) {
        console.warn("Firestore saveUser error:", e.message);
      }
    }
    return user;
  }

  static async deleteUser(uid) {
    const snap = engine.getSnapshot();
    delete snap.users[uid];
    if (snap.ledger) delete snap.ledger[uid];
    engine.saveSnapshot(snap);

    if (db) {
      try {
        await db.collection(getCollectionName("users")).doc(uid).delete();
      } catch (e) {
        console.warn("Firestore deleteUser error:", e.message);
      }
    }
    return true;
  }

  // Tokens de Factura
  static async getToken(tokenCode) {
    if (!tokenCode) return null;
    const clean = String(tokenCode).trim();
    if (db) {
      try {
        const doc = await withTimeout(
          db.collection(getCollectionName("qr_tokens")).doc(clean).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "getToken"
        );
        if (doc.exists) return doc.data();
      } catch (e) {
        console.warn("Firestore getToken fallback:", e.message);
      }
    }
    const snap = engine.getSnapshot();
    if (snap.tokens && snap.tokens[clean]) return snap.tokens[clean];

    // Fallback: Si no coincide por doc ID directo, buscar por folio
    return await this.getTokenByFolio(clean);
  }

  static async getTokenByFolio(folio) {
    if (!folio) return null;
    const raw = String(folio).trim();
    let cleanDigits = raw;
    if (cleanDigits.includes("-")) {
      const parts = cleanDigits.split("-");
      cleanDigits = parts[parts.length - 1];
    }
    cleanDigits = cleanDigits.replace(/[^0-9]/g, "").trim();
    const padded = cleanDigits ? cleanDigits.padStart(4, "0") : "";
    const unpadded = cleanDigits ? String(parseInt(cleanDigits, 10)) : "";

    const snap = engine.getSnapshot();
    const localTokens = Object.values(snap.tokens || {});
    const matchLocal = localTokens.find(t => {
      const f = String(t.invoice_folio || t.invoiceFolio || "").trim();
      const code = String(t.token_code || t.tokenCode || "").trim().toUpperCase();
      return (padded && f === padded) ||
             (cleanDigits && f === cleanDigits) ||
             (unpadded && f === unpadded) ||
             (padded && code.includes("-F" + padded + "-")) ||
             (cleanDigits && code.includes("-F" + cleanDigits + "-"));
    });
    if (matchLocal) return matchLocal;

    if (db) {
      try {
        const col = db.collection(getCollectionName("qr_tokens"));
        // 1. Búsqueda por invoice_folio o invoiceFolio exacto (con y sin padding)
        const candidates = [padded, cleanDigits, unpadded].filter(Boolean);
        for (const val of candidates) {
          const q1 = await col.where("invoice_folio", "==", val).limit(1).get().catch(() => ({ empty: true }));
          if (q1 && !q1.empty) return q1.docs[0].data();
          const q2 = await col.where("invoiceFolio", "==", val).limit(1).get().catch(() => ({ empty: true }));
          if (q2 && !q2.empty) return q2.docs[0].data();
        }

        // 2. Búsqueda por prefijo de Document ID (ej: WP-2026-F0004- / WP-2026-F0005-)
        if (padded && typeof firebase !== "undefined" && firebase.firestore && firebase.firestore.FieldPath) {
          const prefix = `WP-2026-F${padded}-`;
          const qPref = await col.where(firebase.firestore.FieldPath.documentId(), ">=", prefix)
                                 .where(firebase.firestore.FieldPath.documentId(), "<=", prefix + "\uf8ff")
                                 .limit(1).get().catch(() => ({ empty: true }));
          if (qPref && !qPref.empty) return qPref.docs[0].data();
        }

        // 3. Fallback en tokens recientes (inspección directa si no hay índice compuesto)
        const snapRecent = await col.orderBy("created_at", "desc").limit(100).get().catch(() => null);
        if (snapRecent && !snapRecent.empty) {
          const found = snapRecent.docs.find(d => {
            const data = d.data();
            const f = String(data.invoice_folio || data.invoiceFolio || "").trim();
            const id = d.id || "";
            return (padded && f === padded) ||
                   (cleanDigits && f === cleanDigits) ||
                   (unpadded && f === unpadded) ||
                   (padded && id.includes("-F" + padded + "-")) ||
                   (cleanDigits && id.includes("-F" + cleanDigits + "-"));
          });
          if (found) return found.data();
        }
      } catch (e) {
        console.warn("Firestore getTokenByFolio error:", e.message);
      }
    }

    return null;
  }

  static async fetchTokens({ throwOnError = false } = {}) {
    if (db) {
      try {
        const snap = await withTimeout(
          db.collection(getCollectionName("qr_tokens")).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "fetchTokens"
        );
        const local = engine.getSnapshot();
        // Overwrite completo — elimina tokens fantasma
        local.tokens = {};
        snap.forEach(doc => {
          local.tokens[doc.id] = doc.data();
        });
        engine.saveSnapshot(local);
        return Object.values(local.tokens);
      } catch (e) {
        console.warn("Firestore fetchTokens fallback a local:", e.message);
        if (throwOnError) throw e;
      }
    }
    const snap = engine.getSnapshot();
    return Object.values(snap.tokens);
  }

  static async saveToken(token) {
    const snap = engine.getSnapshot();
    snap.tokens[token.token_code] = token;
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const sanitized = sanitizeForFirestore(token);
        await db.collection(getCollectionName("qr_tokens")).doc(token.token_code).set(sanitized, { merge: true });
      } catch (e) {
        console.warn("Firestore saveToken error:", e.message);
      }
    }
    return token;
  }

  static async saveTokensBatch(tokens) {
    if (!tokens || tokens.length === 0) return [];
    const snap = engine.getSnapshot();
    tokens.forEach(tok => {
      snap.tokens[tok.token_code] = tok;
    });
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const batch = db.batch();
        tokens.forEach(tok => {
          const docRef = db.collection(getCollectionName("qr_tokens")).doc(tok.token_code);
          const sanitized = sanitizeForFirestore(tok);
          batch.set(docRef, sanitized, { merge: true });
        });
        await batch.commit();
      } catch (e) {
        console.warn("Firestore saveTokensBatch error:", e.message);
      }
    }
    return tokens;
  }

  static async deleteToken(tokenCode) {
    const isProd = isProduction();
    const colName = getCollectionName("qr_tokens");
    if (!isProd && !colName.startsWith("dev_")) {
      throw new Error("ALERTA DE SEGURIDAD: Operación cancelada. Colección no aislada en pruebas.");
    }
    const snap = engine.getSnapshot();
    if (snap.tokens && snap.tokens[tokenCode]) {
      delete snap.tokens[tokenCode];
      engine.saveSnapshot(snap);
    }
    if (db) {
      try {
        await db.collection(colName).doc(tokenCode).delete();
      } catch (e) {
        console.warn("Firestore deleteToken error:", e.message);
      }
    }
    return true;
  }

  // Vales de Canje
  static async fetchVouchers({ throwOnError = false } = {}) {
    if (db) {
      try {
        const snap = await withTimeout(
          db.collection(getCollectionName("redemptions")).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "fetchVouchers"
        );
        const local = engine.getSnapshot();
        if (!local.vouchers) local.vouchers = {};
        snap.forEach(doc => {
          const data = doc.data();
          const code = (data.voucherCode || data.voucher_code || doc.id || "").trim().toUpperCase();
          if (code) {
            const existing = local.vouchers[code];
            // Blindaje anti-regresión: si ya está CANCELLED o DELIVERED en cliente y Firestore viene con status PENDING desfasado, preservar estado terminal
            if (existing && (existing.status === "CANCELLED" || existing.cancelledAt) && data.status !== "CANCELLED") {
              data.status = "CANCELLED";
              data.cancelledAt = existing.cancelledAt;
              data.cancelledBy = existing.cancelledBy;
            }
            if (existing && (existing.status === "DELIVERED" || existing.deliveredAt) && data.status !== "DELIVERED") {
              data.status = "DELIVERED";
              data.deliveredAt = existing.deliveredAt;
              data.deliveredBy = existing.deliveredBy;
            }
            local.vouchers[code] = data;
          }
        });
        engine.saveSnapshot(local);
        return Object.values(local.vouchers);
      } catch (e) {
        console.warn("Firestore fetchVouchers fallback:", e.message);
        if (throwOnError) throw e;
      }
    }
    const snap = engine.getSnapshot();
    return Object.values(snap.vouchers || {});
  }

  static async getVoucher(voucherCode) {
    const clean = (voucherCode || "").trim().toUpperCase();
    if (!clean) return null;
    if (db) {
      try {
        const doc = await withTimeout(
          db.collection(getCollectionName("redemptions")).doc(clean).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "getVoucher"
        );
        if (doc.exists) return doc.data();
      } catch (e) {
        console.warn("Firestore getVoucher fallback:", e.message);
      }
    }
    const snap = engine.getSnapshot();
    if (snap.vouchers && snap.vouchers[clean]) return snap.vouchers[clean];
    const found = Object.values(snap.vouchers || {}).find(v => {
      const c = (v.voucher_code || v.voucherCode || "").trim().toUpperCase();
      return c === clean;
    });
    return found || null;
  }

  static async saveVoucher(voucher) {
    const code = (voucher.voucher_code || voucher.voucherCode || "").trim().toUpperCase();
    if (!code) {
      console.error("Firestore saveVoucher: código ausente", voucher);
      return voucher;
    }
    const snap = engine.getSnapshot();
    if (!snap.vouchers) snap.vouchers = {};
    snap.vouchers[code] = voucher;
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const sanitized = sanitizeForFirestore(voucher);
        await db.collection(getCollectionName("redemptions")).doc(code).set(sanitized, { merge: true });
      } catch (e) {
        console.warn("Firestore saveVoucher error:", e.message);
      }
    }
    return voucher;
  }

  static async deleteVoucher(voucherCode) {
    const isProd = isProduction();
    const colName = getCollectionName("redemptions");
    if (!isProd && !colName.startsWith("dev_")) {
      throw new Error("ALERTA DE SEGURIDAD: Operación cancelada. Colección no aislada en pruebas.");
    }
    const clean = (voucherCode || "").trim().toUpperCase();
    const snap = engine.getSnapshot();
    if (snap.vouchers) {
      delete snap.vouchers[clean];
      for (const [k, v] of Object.entries(snap.vouchers)) {
        if ((v.voucher_code || v.voucherCode || "").trim().toUpperCase() === clean) {
          delete snap.vouchers[k];
        }
      }
      engine.saveSnapshot(snap);
    }
    if (db) {
      try {
        await db.collection(colName).doc(clean).delete();
      } catch (e) {
        console.warn("Firestore deleteVoucher error:", e.message);
      }
    }
    return true;
  }

  // Ledger / Historial de transacciones
  static getLedger(userUid) {
    const snap = engine.getSnapshot();
    return snap.ledger[userUid] || [];
  }

  static addLedgerEntry(userUid, entry) {
    const snap = engine.getSnapshot();
    if (!snap.ledger[userUid]) snap.ledger[userUid] = [];
    snap.ledger[userUid].unshift(entry);
    engine.saveSnapshot(snap);

    if (db) {
      try {
        db.collection(getCollectionName("users")).doc(userUid).collection("ledger").doc(entry.id).set(entry).catch(e => {});
      } catch (e) {}
    }
  }

  static getAllTokens() {
    const snap = engine.getSnapshot();
    return Object.values(snap.tokens);
  }

  static getAllVouchers() {
    const snap = engine.getSnapshot();
    return Object.values(snap.vouchers);
  }

  static getUserVouchers(userUid) {
    const snap = engine.getSnapshot();
    const cleanUid = (userUid || "").trim();
    const cleanPhone = cleanUid.replace(/^CLIENT-/, "").replace(/^GUEST-/, "");
    const rawList = Object.values(snap.vouchers || {}).filter(v => {
      const vUid = v.user_uid || v.userUid || v.userId || v.user_id || "";
      if (vUid === cleanUid) return true;
      if (cleanPhone && (vUid === `CLIENT-${cleanPhone}` || vUid === `GUEST-${cleanPhone}`)) return true;
      if (v.customerInfo && v.customerInfo.phone) {
        const vPhone = String(v.customerInfo.phone).replace(/\D/g, "");
        if (cleanPhone && vPhone === cleanPhone) return true;
      }
      if (v.customer_info && v.customer_info.phone) {
        const vPhone = String(v.customer_info.phone).replace(/\D/g, "");
        if (cleanPhone && vPhone === cleanPhone) return true;
      }
      return false;
    });

    // Deduplicación canónica estricta por voucherCode
    const map = new Map();
    for (const item of rawList) {
      const code = (item.voucherCode || item.voucher_code || "").trim().toUpperCase();
      if (!code) continue;
      if (!map.has(code)) {
        map.set(code, item);
      } else {
        const existing = map.get(code);
        if (item.status === "CANCELLED" || item.status === "DELIVERED" || item.status === "PAID") {
          map.set(code, item);
        }
      }
    }
    return Array.from(map.values());
  }

  // Purga integral de facturas/tokens de prueba y reinicio limpio
  static async purgeAllTokens() {
    const isProd = isProduction();
    const envInfo = getEnvironmentInfo();
    const tokensCol = getCollectionName("qr_tokens");
    const batchesCol = getCollectionName("point_batches");

    // Blindaje de seguridad: si estamos en entorno de pruebas, exigir prefijo dev_
    if (!isProd) {
      if (!tokensCol.startsWith("dev_") || !batchesCol.startsWith("dev_")) {
        throw new Error("ALERTA DE SEGURIDAD: Operación cancelada. Se intentó purgar una colección no aislada en entorno de pruebas.");
      }
    }

    const snap = engine.getSnapshot();
    const count = Object.keys(snap.tokens || {}).length;
    snap.tokens = {};
    snap.batches = [];
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const tokenDocs = await db.collection(tokensCol).get();
        if (!tokenDocs.empty) {
          const batch = db.batch();
          tokenDocs.forEach(doc => {
            batch.delete(doc.ref);
          });
          await batch.commit();
        }
        const batchDocs = await db.collection(batchesCol).get().catch(() => ({ empty: true }));
        if (batchDocs && !batchDocs.empty) {
          const bBatch = db.batch();
          batchDocs.forEach(doc => bBatch.delete(doc.ref));
          await bBatch.commit();
        }
      } catch (e) {
        console.warn("Firestore purgeAllTokens error:", e.message);
      }
    }
    return { success: true, count, environment: envInfo.name, collections: [tokensCol, batchesCol] };
  }

  // Purga integral de toda la base de datos (Socios, Vales, Facturas, Ledger, Catálogo)
  static async purgeEntireDatabase() {
    const isProd = isProduction();
    const envInfo = getEnvironmentInfo();
    const collections = ["redemptions", "vouchers", "rewards_catalog", "qr_tokens", "point_batches", "point_ledger"].map(getCollectionName);
    const usersCol = getCollectionName("users");

    // Blindaje de seguridad estricto en pruebas: exigir prefijo dev_ en cada colección
    if (!isProd) {
      for (const col of collections) {
        if (!col.startsWith("dev_")) {
          throw new Error(`ALERTA DE SEGURIDAD: Colección ${col} no lleva prefijo dev_ en entorno de pruebas.`);
        }
      }
      if (!usersCol.startsWith("dev_")) {
        throw new Error(`ALERTA DE SEGURIDAD: Colección ${usersCol} no lleva prefijo dev_ en entorno de pruebas.`);
      }
    }

    const adminUser = {
      uid: "CLIENT-58438412",
      memberCode: "MC-2026-ADMIN",
      name: "Evertz Lopez (Admin)",
      phone: "58438412",
      pin: "110805",
      tier: "DEUS",
      pointsBalance: 0,
      lifetimePoints: 0,
      status: "ACTIVE",
      createdAt: new Date().toISOString()
    };

    const blankDb = {
      users: { "CLIENT-58438412": adminUser },
      rewards: {},
      vouchers: {},
      tokens: {},
      batches: [],
      ledger: {}
    };
    engine.saveSnapshot(blankDb);

    if (db) {
      try {
        for (const col of collections) {
          const snap = await db.collection(col).get().catch(() => ({ empty: true }));
          if (snap && !snap.empty) {
            const docs = snap.docs || [];
            for (let i = 0; i < docs.length; i += 400) {
              const batch = db.batch();
              docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
              await batch.commit();
            }
          }
        }

        // Purgar socios dejando únicamente el perfil del administrador (PIN 110805)
        const userSnap = await db.collection(usersCol).get().catch(() => ({ empty: true }));
        if (userSnap && !userSnap.empty) {
          const uDocs = userSnap.docs || [];
          for (let i = 0; i < uDocs.length; i += 400) {
            const batch = db.batch();
            uDocs.slice(i, i + 400).forEach(d => {
              if (d.id !== adminUser.uid && d.data()?.phone !== "58438412") {
                batch.delete(d.ref);
              }
            });
            await batch.commit();
          }
        }
        await db.collection(usersCol).doc(adminUser.uid).set(adminUser);
      } catch (e) {
        console.warn("Firestore purgeEntireDatabase error:", e.message);
      }
    }
    return { success: true, environment: envInfo.name, collections: [...collections, usersCol] };
  }

  // Purga granular de socios de prueba (preservando perfil de administrador)
  static async purgeUsers() {
    const isProd = isProduction();
    const envInfo = getEnvironmentInfo();
    const usersCol = getCollectionName("users");

    if (!isProd && !usersCol.startsWith("dev_")) {
      throw new Error("ALERTA DE SEGURIDAD: Operación cancelada. Colección no aislada en entorno de pruebas.");
    }

    const adminUser = {
      uid: "CLIENT-58438412",
      memberCode: "MC-2026-ADMIN",
      name: "Evertz Lopez (Admin)",
      phone: "58438412",
      pin: "110805",
      tier: "DEUS",
      pointsBalance: 0,
      lifetimePoints: 0,
      status: "ACTIVE",
      createdAt: new Date().toISOString()
    };

    const snap = engine.getSnapshot();
    const count = Math.max(0, Object.keys(snap.users || {}).length - 1);
    snap.users = { "CLIENT-58438412": adminUser };
    const adminLedger = (snap.ledger && snap.ledger["CLIENT-58438412"]) || [];
    snap.ledger = { "CLIENT-58438412": adminLedger };
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const userSnap = await db.collection(usersCol).get().catch(() => ({ empty: true }));
        if (userSnap && !userSnap.empty) {
          const uDocs = userSnap.docs || [];
          for (let i = 0; i < uDocs.length; i += 400) {
            const batch = db.batch();
            uDocs.slice(i, i + 400).forEach(d => {
              if (d.id !== adminUser.uid && d.data()?.phone !== "58438412") {
                batch.delete(d.ref);
              }
            });
            await batch.commit();
          }
        }
        await db.collection(usersCol).doc(adminUser.uid).set(adminUser, { merge: true });
      } catch (e) {
        console.warn("Firestore purgeUsers error:", e.message);
      }
    }
    return { success: true, count, environment: envInfo.name, collection: usersCol };
  }

  // Purga granular de puntos en circulación (resetea balance de todos los usuarios a 0 y vacía ledger)
  static async purgeCirculatingPoints() {
    const isProd = isProduction();
    const envInfo = getEnvironmentInfo();
    const usersCol = getCollectionName("users");
    const ledgerCol = getCollectionName("point_ledger");

    if (!isProd) {
      if (!usersCol.startsWith("dev_") || !ledgerCol.startsWith("dev_")) {
        throw new Error("ALERTA DE SEGURIDAD: Operación cancelada. Colección no aislada en entorno de pruebas.");
      }
    }

    const snap = engine.getSnapshot();
    let totalReset = 0;
    if (snap.users) {
      Object.values(snap.users).forEach(u => {
        totalReset += (u.pointsBalance || u.wiredPoints || 0);
        u.pointsBalance = 0;
        u.wiredPoints = 0;
        u.lifetimePoints = 0;
      });
    }
    snap.ledger = {};
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const userSnap = await db.collection(usersCol).get().catch(() => ({ empty: true }));
        if (userSnap && !userSnap.empty) {
          const uDocs = userSnap.docs || [];
          for (let i = 0; i < uDocs.length; i += 400) {
            const batch = db.batch();
            uDocs.slice(i, i + 400).forEach(d => {
              batch.set(d.ref, { pointsBalance: 0, wiredPoints: 0, lifetimePoints: 0 }, { merge: true });
            });
            await batch.commit();
          }
        }
        const ledgerSnap = await db.collection(ledgerCol).get().catch(() => ({ empty: true }));
        if (ledgerSnap && !ledgerSnap.empty) {
          const lDocs = ledgerSnap.docs || [];
          for (let i = 0; i < lDocs.length; i += 400) {
            const batch = db.batch();
            lDocs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
            await batch.commit();
          }
        }
      } catch (e) {
        console.warn("Firestore purgeCirculatingPoints error:", e.message);
      }
    }
    return { success: true, totalReset, environment: envInfo.name };
  }

  // Purga granular de vales (filtrado por ALL, PENDING o DELIVERED)
  static async purgeVouchers(filter = "ALL") {
    const isProd = isProduction();
    const envInfo = getEnvironmentInfo();
    const colName = getCollectionName("redemptions");

    if (!isProd && !colName.startsWith("dev_")) {
      throw new Error("ALERTA DE SEGURIDAD: Operación cancelada. Colección no aislada en entorno de pruebas.");
    }

    const isPending = (v) => {
      const s = (v.status || "").toUpperCase();
      const isCancelled = s === "CANCELLED" || Boolean(v.cancelledAt || v.cancelled_at);
      const isExpired = s === "EXPIRED";
      const isDeliv = s === "DELIVERED" || s === "REDEEMED" || v.redeemed === true || Boolean(v.deliveredAt || v.delivered_at);
      return !isDeliv && !isCancelled && !isExpired;
    };
    const isDelivered = (v) => {
      const s = (v.status || "").toUpperCase();
      return s === "DELIVERED" || s === "REDEEMED" || v.redeemed === true || Boolean(v.deliveredAt || v.delivered_at);
    };

    const snap = engine.getSnapshot();
    let count = 0;
    const remaining = {};
    const toDeleteIds = [];

    Object.entries(snap.vouchers || {}).forEach(([code, v]) => {
      let matches = false;
      if (filter === "ALL") matches = true;
      else if (filter === "PENDING") matches = isPending(v);
      else if (filter === "DELIVERED") matches = isDelivered(v);

      if (matches) {
        count++;
        toDeleteIds.push(code);
      } else {
        remaining[code] = v;
      }
    });

    snap.vouchers = remaining;
    engine.saveSnapshot(snap);

    if (db) {
      try {
        if (filter === "ALL") {
          const rSnap = await db.collection(colName).get().catch(() => ({ empty: true }));
          if (rSnap && !rSnap.empty) {
            const docs = rSnap.docs || [];
            for (let i = 0; i < docs.length; i += 400) {
              const batch = db.batch();
              docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
              await batch.commit();
            }
          }
        } else {
          for (let i = 0; i < toDeleteIds.length; i += 400) {
            const batch = db.batch();
            toDeleteIds.slice(i, i + 400).forEach(id => {
              batch.delete(db.collection(colName).doc(id));
            });
            await batch.commit();
          }
        }
      } catch (e) {
        console.warn("Firestore purgeVouchers error:", e.message);
      }
    }
    return { success: true, count, filter, environment: envInfo.name };
  }

  // Purga granular de productos del catálogo de premios
  static async purgeRewards() {
    const isProd = isProduction();
    const envInfo = getEnvironmentInfo();
    const colName = getCollectionName("rewards_catalog");

    if (!isProd && !colName.startsWith("dev_")) {
      throw new Error("ALERTA DE SEGURIDAD: Operación cancelada. Colección no aislada en entorno de pruebas.");
    }

    const snap = engine.getSnapshot();
    const count = Object.keys(snap.rewards || {}).length;
    snap.rewards = {};
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const rSnap = await db.collection(colName).get().catch(() => ({ empty: true }));
        if (rSnap && !rSnap.empty) {
          const docs = rSnap.docs || [];
          for (let i = 0; i < docs.length; i += 400) {
            const batch = db.batch();
            docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
            await batch.commit();
          }
        }
      } catch (e) {
        console.warn("Firestore purgeRewards error:", e.message);
      }
    }
    return { success: true, count, environment: envInfo.name, collection: colName };
  }

  // Purga granular de ledger contable
  static async purgeLedger() {
    const isProd = isProduction();
    const envInfo = getEnvironmentInfo();
    const ledgerCol = getCollectionName("point_ledger");

    if (!isProd && !ledgerCol.startsWith("dev_")) {
      throw new Error("ALERTA DE SEGURIDAD: Operación cancelada. Colección no aislada en entorno de pruebas.");
    }

    const snap = engine.getSnapshot();
    snap.ledger = {};
    engine.saveSnapshot(snap);

    if (db) {
      try {
        const lSnap = await db.collection(ledgerCol).get().catch(() => ({ empty: true }));
        if (lSnap && !lSnap.empty) {
          const docs = lSnap.docs || [];
          for (let i = 0; i < docs.length; i += 400) {
            const batch = db.batch();
            docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
            await batch.commit();
          }
        }
      } catch (e) {
        console.warn("Firestore purgeLedger error:", e.message);
      }
    }
    return { success: true, environment: envInfo.name };
  }

  // Normalización canónica anti-burlas para números de Nicaragua:
  // Remueve +505, 505, 00505, espacios, guiones, símbolos.
  // Siempre devuelve estrictamente los 8 dígitos locales (ej: "58438412")
  static normalizePhone(raw) {
    if (!raw) return "";
    let digits = String(raw).replace(/\D/g, "");
    if (digits.startsWith("00505") && digits.length >= 13) {
      digits = digits.slice(5);
    } else if (digits.startsWith("505") && digits.length >= 11) {
      digits = digits.slice(3);
    } else if (digits.length > 8 && digits.startsWith("505")) {
      digits = digits.slice(3);
    }
    if (digits.length > 8) {
      digits = digits.slice(-8);
    }
    return digits;
  }

  // Formato visual estandarizado: 5843-8412
  static formatPhoneDisplay(raw) {
    const norm = this.normalizePhone(raw);
    if (!norm) return "";
    if (norm.length <= 4) return norm;
    return norm.slice(0, 4) + "-" + norm.slice(4);
  }

  // Búsqueda inteligente y exhaustiva de socio por Member Code, Teléfono o UID (con protección anti-burlas +505)
  static async findUserByCodeOrPhone(query) {
    if (!query) return null;
    const q = String(query).trim().toUpperCase();
    const normPhone = this.normalizePhone(query);
    const cleanDigits = String(query).replace(/\D/g, "");

    const localUsers = this.getAllUsers();
    let found = localUsers.find(u => {
      const mCode = (u.memberCode || u.member_code || "").toUpperCase();
      const uid = (u.uid || "").toUpperCase();
      const uPhoneNorm = this.normalizePhone(u.phone);
      const uPhoneClean = (u.phone || "").replace(/\D/g, "");
      
      if (mCode === q || uid === q) return true;
      if (normPhone && normPhone.length === 8 && uPhoneNorm === normPhone) return true;
      if (normPhone && (uid === "CLIENT-" + normPhone || uid === "CLIENT-505" + normPhone)) return true;
      if (cleanDigits && (uPhoneClean === cleanDigits || uid === "CLIENT-" + cleanDigits)) return true;
      return false;
    });

    if (found) return found;

    if (db) {
      try {
        // 1. Búsqueda por Member Code
        let snap = await db.collection(getCollectionName("users")).where("member_code", "==", q).limit(1).get();
        if (!snap.empty) return snap.docs[0].data();

        snap = await db.collection(getCollectionName("users")).where("memberCode", "==", q).limit(1).get();
        if (!snap.empty) return snap.docs[0].data();

        // 2. Búsqueda directa por Doc ID (UID Canónico y Legacy)
        if (normPhone && normPhone.length === 8) {
          const docRef1 = await db.collection(getCollectionName("users")).doc("CLIENT-" + normPhone).get();
          if (docRef1.exists) return docRef1.data();

          const docRef2 = await db.collection(getCollectionName("users")).doc("CLIENT-505" + normPhone).get();
          if (docRef2.exists) return docRef2.data();
        }

        // 3. Búsqueda multi-variante por campo 'phone'
        const phoneVariants = new Set();
        if (normPhone) {
          phoneVariants.add(normPhone);
          phoneVariants.add("505" + normPhone);
          phoneVariants.add("+505" + normPhone);
          phoneVariants.add("+505 " + normPhone);
          phoneVariants.add(this.formatPhoneDisplay(normPhone));
          phoneVariants.add("+505 " + this.formatPhoneDisplay(normPhone));
        }
        if (cleanDigits) {
          phoneVariants.add(cleanDigits);
        }

        for (const variant of phoneVariants) {
          snap = await db.collection(getCollectionName("users")).where("phone", "==", variant).limit(1).get();
          if (!snap.empty) return snap.docs[0].data();
        }
      } catch (e) {
        console.warn("Error buscando usuario en Firestore:", e.message);
      }
    }
    return null;
  }

  // Sembrador seguro de datos ficticios para pruebas (bloqueado en Producción)
  static async seedDevData() {
    if (isProduction()) {
      throw new Error("Acción bloqueada: No se permite sembrar datos ficticios en el entorno de Producción.");
    }

    const demoUsers = [
      {
        uid: "CLIENT-88881111",
        memberCode: "MC-DEMO-01",
        displayName: "Carlos Mendoza (Demo)",
        phone: "88881111",
        pin: "1234",
        tier: "NAVI_PRO",
        wiredPoints: 450,
        lifetimePoints: 600,
        currency: "USD",
        status: "ACTIVE",
        createdAt: new Date().toISOString()
      },
      {
        uid: "CLIENT-88882222",
        memberCode: "MC-DEMO-02",
        displayName: "Valeria Ríos (Demo)",
        phone: "88882222",
        pin: "4321",
        tier: "ELITE",
        wiredPoints: 1200,
        lifetimePoints: 1500,
        currency: "NIO",
        status: "ACTIVE",
        createdAt: new Date().toISOString()
      },
      {
        uid: "CLIENT-88883333",
        memberCode: "MC-DEMO-03",
        displayName: "Mateo Silva (Demo)",
        phone: "88883333",
        pin: "1111",
        tier: "NAVI_USER",
        wiredPoints: 80,
        lifetimePoints: 100,
        currency: "USD",
        status: "ACTIVE",
        createdAt: new Date().toISOString()
      }
    ];

    const demoRewards = [
      {
        id: "REW-DEMO-01",
        title: "Mouse Pad Melty Cyberpunk XL",
        description: `Superficie de microfibra de alta precisión con costuras reforzadas perimetrales y base de goma natural antideslizante.
• Dimensiones: 900 x 400 x 4 mm (Formato Extendido XXL)
• Material: Microfibra nano-optimizada híbrida Speed / Control
• Base: Goma natural estriada de alta adherencia sobre cualquier superficie
• Bordes: Costura overlock perimetral reforzada anti-deshilachado 360°
• Resistencia: Revestimiento hidrofóbico repelente a salpicaduras accidentales
• Diseño: Estética cyberpunk The Wired Club en sublimación de alta densidad`,
        pointsCost: 150,
        stock: 5,
        imageUrl: "https://images.unsplash.com/photo-1616440347437-b1c73416efc2?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1616440347437-b1c73416efc2?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1629429408209-1f912961dbd8?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?auto=format&fit=crop&w=800&q=80"
        ],
        rewardType: "FREE_REWARD",
        status: "ACTIVE"
      },
      {
        id: "REW-DEMO-02",
        title: "Keycaps Artesanales Serial Experiments Lain",
        description: `Set exclusivo de teclas artesanales PBT sublimadas con arte conceptual de Cyberpunk & The Wired.
• Compatibilidad: Switches mecánicos formato Cherry MX, Gateron, Kailh y derivados
• Perfil: OEM / Cherry Profile para tecleo ergonómico y cómodo
• Material: PBT de 1.5mm de grosor con acabado mate anti-brillo
• Proceso: Sublimación térmica permanente de 5 lados (Dye-Sub resistente al desgaste)
• Teclas Incluidas: Esc (1u), Enter (2.25u), Barra Espaciadora (6.25u) y Backspace (2u)
• Textura: Acabado sutilmente rugoso resistente a sudoración y grasa dactilar`,
        pointsCost: 300,
        stock: 3,
        imageUrl: "https://images.unsplash.com/photo-1595225476474-87563907a212?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1595225476474-87563907a212?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1541140532154-b024d705b909?auto=format&fit=crop&w=800&q=80"
        ],
        rewardType: "FREE_REWARD",
        status: "ACTIVE"
      },
      {
        id: "REW-DEMO-03",
        title: "Mouse Gamer Óptico RGB 12000 DPI",
        description: `Mouse gamer ergonómico ultra-ligero diseñado para eSports, seguimiento milimétrico y shooters competitivos.
• Sensor Óptico: PixArt PMW3327 hasta 12,000 DPI nativos ajustables
• Tasa de Sondeo (Polling Rate): 1000 Hz / 1ms con conexión libre de interferencias
• Switches Principales: Omron mecánicos certificados para 20 millones de clics
• Peso: 68 gramos con chasis ventilado ultraliviano
• Iluminación: RGB Chroma dinámico con 16.8M de colores y 6 efectos integrados
• Cable: Paracord flexible de 1.8 metros ultra-maleable anti-arrastre
• Deslizadores: Skates de PTFE 100% puro para deslizamiento suave sobre cualquier pad`,
        pointsCost: 200,
        priceUsd: 35.0,
        cashToPayUsd: 15.0,
        maxDiscountUsd: 20.0,
        maxDiscountPct: 57,
        stock: 2,
        imageUrl: "https://images.unsplash.com/photo-1615663245857-ac93bb7c39e7?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1615663245857-ac93bb7c39e7?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1626218174358-7769486c4b79?auto=format&fit=crop&w=800&q=80"
        ],
        rewardType: "PARTIAL_DISCOUNT",
        status: "ACTIVE"
      },
      {
        id: "REW-DEMO-04",
        title: "Teclado Mecánico 65% Hot-Swap RGB",
        description: `Teclado mecánico compacto al 65% con switches intercambiables en caliente y montaje acústico tipo gasket.
• Formato: Compacto 65% (68 teclas) con bloque de navegación y flechas dedicadas
• Switches: Gateron Pro Yellow lineales pre-lubricados de fábrica para pulsación ultra-suave
• PCB: Hot-Swap universal compatible con switches de 3 y 5 pines sin necesidad de soldadura
• Estructura: Montaje amortiguado Gasket Mount con almohadillas de silicona y espuma Poron
• Conectividad: Cable desmontable USB-C mallado con blindaje magnético
• Iluminación: Retroiluminación RGB por tecla con 18 modos dinámicos pre-configurados
• Keycaps: PBT Double-Shot de perfil Cherry resistentes a decoloración`,
        pointsCost: 250,
        priceUsd: 48.0,
        cashToPayUsd: 23.0,
        maxDiscountUsd: 25.0,
        maxDiscountPct: 52,
        stock: 4,
        imageUrl: "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1618384887929-16ec33fab9ef?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1595225476474-87563907a212?auto=format&fit=crop&w=800&q=80"
        ],
        rewardType: "PARTIAL_DISCOUNT",
        status: "ACTIVE"
      },
      {
        id: "REW-DEMO-05",
        title: "Mando Inalámbrico GameSir Nova Lite Hall Effect",
        description: `Controlador bluetooth multiplataforma de grado competitivo con joysticks electromagnéticos anti-drift.
• Joysticks: Sensores electromagnéticos Hall Effect (Zero Drift garantizado de por vida)
• Gatillos: Analógicos Hall Effect con precisión de recorrido lineal y respuesta inmediata
• Conectividad: Tri-Modo (Bluetooth 5.3, Dongle inalámbrico 2.4 GHz de baja latencia y USB-C)
• Compatibilidad: PC Windows 10/11, Nintendo Switch, Android, iOS y Steam Deck
• Batería: Ion de litio recargable de 600 mAh con hasta 15 horas de autonomía ininterrumpida
• Vibración: Motores hápticos asimétricos duales con intensidad personalizable
• Ergonomía: Empuñaduras con textura de micro-puntos antideslizantes para sesiones largas`,
        pointsCost: 300,
        priceUsd: 42.0,
        cashToPayUsd: 20.0,
        maxDiscountUsd: 22.0,
        maxDiscountPct: 52,
        stock: 3,
        imageUrl: "https://images.unsplash.com/photo-1600080972464-8e5f35f63d08?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1600080972464-8e5f35f63d08?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1592840496694-26d035b52b48?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?auto=format&fit=crop&w=800&q=80"
        ],
        rewardType: "PARTIAL_DISCOUNT",
        status: "ACTIVE"
      },
      {
        id: "REW-DEMO-06",
        title: "Headset Gamer 7.1 Surround Ultraligero",
        description: `Audífonos gamers circumaurales con posicionamiento de audio espacial 7.1 y micrófono de estudio.
• Drivers: Altavoces de neodimio de 50 mm con calibración acústica de rango dinámico amplio
• Audio Espacial: Sonido envolvente virtual 7.1 optimizado para pasos y disparos tácticos
• Micrófono: Cardioide flexible desmontable con filtro pop y cancelación de ruido ambiental
• Almohadillas: Espuma viscoelástica con memoria y tejido transpirable térmico
• Estructura: Diadema reforzada de aluminio aeroespacial ultraliviano (peso: 245 gramos)
• Conector: Jack de audio 3.5 mm universal bañado en oro + tarjeta de sonido USB 7.1`,
        pointsCost: 180,
        priceUsd: 38.0,
        cashToPayUsd: 20.0,
        maxDiscountUsd: 18.0,
        maxDiscountPct: 47,
        stock: 4,
        imageUrl: "https://images.unsplash.com/photo-1546435770-a3e426bf472b?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1546435770-a3e426bf472b?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=800&q=80"
        ],
        rewardType: "PARTIAL_DISCOUNT",
        status: "ACTIVE"
      },
      {
        id: "REW-DEMO-INCOMING-01",
        title: "Monitor Gamer Fast IPS 27\" QHD 180Hz 1ms HDR400",
        description: `Panel Fast IPS de 27 pulgadas con resolución 2560x1440 QHD y fluidez competitiva de 180Hz.
• Panel: Fast IPS de 27" con resolución nativa 2K QHD (2560 x 1440 píxeles)
• Tasa de Refresco: 180 Hz con soporte Adaptive Sync, G-Sync y FreeSync Premium
• Tiempo de Respuesta: 1 ms GtG ultra-rápido libre de ghosting y smearing
• Gama de Color: 99% sRGB / 95% DCI-P3 con certificación VESA DisplayHDR 400
• Conectividad: 2x HDMI 2.0, 1x DisplayPort 1.4 y salida de audio jack 3.5 mm
• Ergonomía: Base con ajuste de altura, inclinación, giro y compatibilidad VESA 100x100`,
        pointsCost: 0,
        priceUsd: 220.0,
        presaleDiscountType: "PERCENTAGE",
        presaleDiscountValue: 15,
        presaleDiscountUsd: 33.0,
        presalePriceUsd: 187.0,
        stock: 4,
        status: "INCOMING",
        isIncoming: true,
        rewardType: "INCOMING",
        estimatedArrival: new Date(Date.now() + 86400000 * 6 + 3600000 * 14).toISOString(),
        imageUrl: "https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1585792180666-f7347c490ee2?auto=format&fit=crop&w=800&q=80"
        ]
      },
      {
        id: "REW-DEMO-INCOMING-02",
        title: "Teclado Magnético Rapid Trigger Hall Effect 60%",
        description: `Teclado analógico ultra-rápido para eSports y shooters con switches magnéticos de punto de actuación variable.
• Switches: Magnéticos Hall Effect con Rapid Trigger continuo (actuación 0.1 mm a 4.0 mm)
• Tasa de Polling: 8000 Hz (0.125 ms de latencia absoluta de entrada)
• Estructura: Chasis de aluminio anodizado CNC con acolchado acústico de silicona
• Keycaps: PBT Double-Shot de perfil OEM translúcidas para retroiluminación RGB
• Conectividad: Cable USB-C desmontable con blindaje trenzado y conector bañado en oro
• Software: Configuración integrada web sin software invasivo ni drivers pesados`,
        pointsCost: 0,
        priceUsd: 110.0,
        presaleDiscountType: "PERCENTAGE",
        presaleDiscountValue: 20,
        presaleDiscountUsd: 22.0,
        presalePriceUsd: 88.0,
        stock: 3,
        status: "INCOMING",
        isIncoming: true,
        rewardType: "INCOMING",
        estimatedArrival: new Date(Date.now() + 86400000 * 11 + 3600000 * 8).toISOString(),
        imageUrl: "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1618384887929-16ec33fab9ef?auto=format&fit=crop&w=800&q=80"
        ]
      },
      {
        id: "REW-DEMO-INCOMING-03",
        title: "Micrófono Condensador USB-C Broadcast con Brazo Articulado",
        description: `Kit completo de streaming y podcast con cápsula de condensador cardioide de 24-bit/192kHz y brazo metálico.
• Cápsula: Condensador cardioide de 16 mm con respuesta de frecuencia plana de 20 Hz - 20 kHz
• Resolución de Audio: Grabación con calidad de estudio de 24 bits / 192 kHz sin distorsión
• Monitoreo en Tiempo Real: Salida jack de auriculares de 3.5 mm con latencia cero
• Control Físico: Botón táctil 'Tap-to-Mute' con LED indicador de estado y perilla de ganancia
• Accesorios Incluidos: Brazo articulado metálico de alta resistencia, shockmount y filtro antipop
• Compatibilidad: Conexión Plug & Play inmediata en Windows, Mac, Linux y PS5 vía USB-C`,
        pointsCost: 0,
        priceUsd: 75.0,
        presaleDiscountType: "FIXED",
        presaleDiscountValue: 15.0,
        presaleDiscountUsd: 15.0,
        presalePriceUsd: 60.0,
        stock: 5,
        status: "INCOMING",
        isIncoming: true,
        rewardType: "INCOMING",
        estimatedArrival: new Date(Date.now() + 86400000 * 18 + 3600000 * 5).toISOString(),
        imageUrl: "https://images.unsplash.com/photo-1590658268037-6bf12165a8df?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1590658268037-6bf12165a8df?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1583778176476-4a8b02a64c01?auto=format&fit=crop&w=800&q=80"
        ]
      },
      {
        id: "REW-DEMO-COMBO-01",
        title: "Combo Setup Gamer: Mouse PixArt RGB + Teclado Mecánico 65%",
        description: `Combo de periféricos esenciales para setup competitivo con precio especial con descuento por paquete.
• Mouse: PixArt PMW3327 12,000 DPI, sensor óptico y cable paracord ultra-ligero
• Teclado: Formato 65% compacto Hot-Swap, switches Gateron Pro Yellow y montaje Gasket
• Descuento por Paquete: Llévate ambos periféricos por $65.00 (ahorras $18.00 vs $83.00 individual)
• Flexibilidad: Puedes adquirir el combo completo o llevarte cualquiera de los dos por separado`,
        pointsCost: 350,
        priceUsd: 65.0,
        cashToPayUsd: 40.0,
        maxDiscountUsd: 25.0,
        maxDiscountPct: 38,
        stock: 3,
        status: "ACTIVE",
        rewardType: "COMBO",
        imageUrl: "https://images.unsplash.com/photo-1615663245857-ac93bb7c39e7?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1615663245857-ac93bb7c39e7?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=800&q=80"
        ],
        comboData: {
          items: [
            {
              id: "COMBO-ITEM-01A",
              title: "Mouse Gamer Óptico RGB 12000 DPI",
              priceUsd: 35.0,
              pointsCost: 200,
              maxDiscountUsd: 15.0,
              maxDiscountPct: 43,
              imageUrl: "https://images.unsplash.com/photo-1615663245857-ac93bb7c39e7?auto=format&fit=crop&w=800&q=80",
              description: "Sensor óptico PixArt PMW3327, 1000Hz polling rate y switches Omron."
            },
            {
              id: "COMBO-ITEM-01B",
              title: "Teclado Mecánico 65% Hot-Swap RGB",
              priceUsd: 48.0,
              pointsCost: 250,
              maxDiscountUsd: 20.0,
              maxDiscountPct: 42,
              imageUrl: "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=800&q=80",
              description: "Switches lineales Gateron Pro Yellow, chasis amortiguado gasket y cable USB-C desmontable."
            }
          ]
        }
      },
      {
        id: "REW-DEMO-COMBO-02",
        title: "Super Combo Haibane Pro: Mando Hall Effect + Headset 7.1 + Mousepad Melty XL",
        description: `Trilogía gamer completa con mando inalámbrico anti-drift, audio inmersivo 7.1 y mousepad extendido.
• Mando: GameSir Nova Lite Hall Effect (Zero Drift garantizado de por vida)
• Headset: Sonido posicional 7.1 envolvente, micrófono de estudio y almohadillas transpirables
• Mousepad: Superficie XL de alta densidad 900x400 mm impermeable
• Descuento por Paquete: Llévate los 3 productos por $74.00 (ahorras $21.00 vs $95.00 individual)
• Opciones de Compra: Adquiere el combo 3 en 1 o cualquiera de los artículos individuales`,
        pointsCost: 400,
        priceUsd: 74.0,
        cashToPayUsd: 44.0,
        maxDiscountUsd: 30.0,
        maxDiscountPct: 40,
        stock: 2,
        status: "ACTIVE",
        rewardType: "COMBO",
        imageUrl: "https://images.unsplash.com/photo-1600080972464-8e5f35f63d08?auto=format&fit=crop&w=800&q=80",
        images: [
          "https://images.unsplash.com/photo-1600080972464-8e5f35f63d08?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1546435770-a3e426bf472b?auto=format&fit=crop&w=800&q=80",
          "https://images.unsplash.com/photo-1616440347437-b1c73416efc2?auto=format&fit=crop&w=800&q=80"
        ],
        comboData: {
          items: [
            {
              id: "COMBO-ITEM-02A",
              title: "Mando Inalámbrico GameSir Nova Lite Hall Effect",
              priceUsd: 42.0,
              pointsCost: 300,
              maxDiscountUsd: 18.0,
              maxDiscountPct: 43,
              imageUrl: "https://images.unsplash.com/photo-1600080972464-8e5f35f63d08?auto=format&fit=crop&w=800&q=80",
              description: "Joysticks magnéticos Hall Effect anti-drift, gatillos analógicos y conectividad Tri-Modo."
            },
            {
              id: "COMBO-ITEM-02B",
              title: "Headset Gamer 7.1 Surround Ultraligero",
              priceUsd: 38.0,
              pointsCost: 180,
              maxDiscountUsd: 15.0,
              maxDiscountPct: 39,
              imageUrl: "https://images.unsplash.com/photo-1546435770-a3e426bf472b?auto=format&fit=crop&w=800&q=80",
              description: "Sonido envolvente 7.1, altavoces de neodimio de 50 mm y micrófono desmontable con filtro pop."
            },
            {
              id: "COMBO-ITEM-02C",
              title: "Mouse Pad Melty Cyberpunk XL",
              priceUsd: 15.0,
              pointsCost: 120,
              maxDiscountUsd: 8.0,
              maxDiscountPct: 53,
              imageUrl: "https://images.unsplash.com/photo-1616440347437-b1c73416efc2?auto=format&fit=crop&w=800&q=80",
              description: "Formato XXL 900x400x4 mm, microfibra Speed/Control y costura perimetral overlock 360°."
            }
          ]
        }
      }
    ];

    const demoComments = [
      {
        id: "COMM-DEMO-01",
        rewardId: "REW-DEMO-03",
        userName: "Gabriel Torres",
        userTier: "NAVI_PRO",
        comment: "¿El cable es realmente flexible o se siente pesado al moverlo en el mousepad?",
        createdAt: new Date(Date.now() - 3600000 * 5).toISOString(),
        reply: "¡Hola Gabriel! Es un cable paracord ultra-liviano con trenzado suave, prácticamente se siente inalámbrico sobre cualquier mousepad.",
        replyAuthor: "MeltyDeays · Soporte Oficial",
        replyAt: new Date(Date.now() - 3600000 * 4).toISOString(),
        status: "APPROVED"
      },
      {
        id: "COMM-DEMO-02",
        rewardId: "REW-DEMO-03",
        userName: "Sofía M.",
        userTier: "ELITE",
        comment: "¿Tienen entrega disponible en tienda física hoy mismo si aparto con mis puntos?",
        createdAt: new Date(Date.now() - 3600000 * 2).toISOString(),
        reply: "¡Hola Sofía! Sí, al generar tu vale con puntos queda reservado inmediatamente a tu nombre para retiro en nuestro mostrador.",
        replyAuthor: "MeltyDeays · Soporte Oficial",
        replyAt: new Date(Date.now() - 3600000 * 1).toISOString(),
        status: "APPROVED"
      },
      {
        id: "COMM-DEMO-03",
        rewardId: "REW-DEMO-05",
        userName: "Marcos L.",
        userTier: "NAVI_USER",
        comment: "¿Viene incluido el adaptador USB para PC o solo conecta por bluetooth?",
        createdAt: new Date(Date.now() - 3600000 * 8).toISOString(),
        reply: "¡Hola Marcos! Incluye tanto el receptor USB inalámbrico de 2.4 GHz como soporte para Bluetooth 5.3 y cable desmontable.",
        replyAuthor: "MeltyDeays · Soporte Oficial",
        replyAt: new Date(Date.now() - 3600000 * 7).toISOString(),
        status: "APPROVED"
      },
      {
        id: "COMM-DEMO-04",
        rewardId: "REW-DEMO-COMBO-01",
        userName: "Kevin Blandón",
        userTier: "ELITE",
        comment: "¿Si canjeo solo el mouse en vez del combo completo, se mantiene el descuento con mis Wired Points?",
        createdAt: new Date(Date.now() - 3600000 * 3).toISOString(),
        reply: "¡Hola Kevin! ¡Totalmente! El sistema flexible te permite llevarte cualquiera de los periféricos por separado usando tus puntos de descuento o adquirir el combo completo.",
        replyAuthor: "MeltyDeays · Soporte Oficial",
        replyAt: new Date(Date.now() - 3600000 * 2).toISOString(),
        status: "APPROVED"
      }
    ];

    for (const u of demoUsers) {
      await this.saveUser(u);
    }
    for (const r of demoRewards) {
      await this.saveReward(r);
    }
    for (const c of demoComments) {
      await this.addProductComment(c);
    }

    return {
      usersSeeded: demoUsers.length,
      rewardsSeeded: demoRewards.length,
      commentsSeeded: demoComments.length
    };
  }

  // ==========================================
  // PREGUNTAS Y COMENTARIOS DE PRODUCTO (Q&A)
  // ==========================================
  static _normalizeCommentData(c) {
    if (!c) return c;
    const DEFAULT_OFFICIAL_REPLIES = {
      "COMM-DEMO-01": "¡Hola Gabriel! Es un cable paracord ultra-liviano con trenzado suave, prácticamente se siente inalámbrico sobre cualquier mousepad.",
      "COMM-DEMO-02": "¡Hola Sofía! Sí, al generar tu vale con puntos queda reservado inmediatamente a tu nombre para retiro en nuestro mostrador.",
      "COMM-DEMO-03": "¡Hola Marcos! Incluye tanto el receptor USB inalámbrico de 2.4 GHz como soporte para Bluetooth 5.3 y cable desmontable.",
      "COMM-DEMO-04": "¡Hola Kevin! ¡Totalmente! El sistema flexible te permite llevarte cualquiera de los periféricos por separado usando tus puntos de descuento o adquirir el combo completo."
    };

    if (!Array.isArray(c.replies)) {
      c.replies = [];
    }

    // 1. Restaurar o garantizar officialReply inmutable
    if (!c.officialReply) {
      if (DEFAULT_OFFICIAL_REPLIES[c.id]) {
        c.officialReply = DEFAULT_OFFICIAL_REPLIES[c.id];
        c.officialReplyAuthor = "MeltyDeays · Soporte Oficial";
        c.officialReplyAt = c.officialReplyAt || c.replyAt || c.createdAt || new Date().toISOString();
      } else if (c.replyAuthor && (c.replyAuthor.includes("MeltyDeays") || c.replyAuthor.includes("Soporte"))) {
        c.officialReply = (c.reply || c.answerText || "").trim();
        c.officialReplyAuthor = "MeltyDeays · Soporte Oficial";
        c.officialReplyAt = c.replyAt || c.answeredAt || c.createdAt || new Date().toISOString();
      }
    }

    // 2. Extraer o reubicar respuestas de clientes (Valeria Ríos u otros) si quedaron guardadas en reply/answerText
    const legacyText = String(c.answerText || c.reply || "").trim();
    const legacyAuthor = String(c.replyAuthor || c.answeredBy || "").trim();
    const isLegacyClient = legacyAuthor && !legacyAuthor.includes("MeltyDeays") && !legacyAuthor.includes("Soporte");

    if (isLegacyClient && legacyText) {
      const exists = c.replies.some(r => r.text === legacyText && !r.isOfficial);
      if (!exists) {
        c.replies.push({
          id: "REP-COMM-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6).toUpperCase(),
          text: legacyText,
          author: legacyAuthor,
          isOfficial: false,
          createdAt: c.replyAt || c.answeredAt || new Date().toISOString()
        });
      }
    }

    // 3. Asegurar que la respuesta oficial exista en el array replies
    if (c.officialReply) {
      const hasOfficialInReplies = c.replies.some(r => r.isOfficial === true);
      if (!hasOfficialInReplies) {
        c.replies.unshift({
          id: "REP-OFFICIAL-" + c.id,
          text: c.officialReply,
          author: "MeltyDeays · Soporte Oficial",
          isOfficial: true,
          createdAt: c.officialReplyAt || c.createdAt || new Date().toISOString()
        });
      }
    }

    // 4. Normalizar flags de autoría en cada elemento de replies
    c.replies = c.replies.map(r => {
      const auth = String(r.author || "").trim();
      const isActuallyOfficial = Boolean(
        r.isOfficial === true &&
        (auth.includes("MeltyDeays") || auth.includes("Soporte"))
      );
      return {
        ...r,
        isOfficial: isActuallyOfficial,
        author: isActuallyOfficial ? "MeltyDeays · Soporte Oficial" : (auth || "Socio Wired")
      };
    });

    // 5. Preservar campos top-level exclusivamente con soporte oficial
    if (c.officialReply) {
      c.answerText = c.officialReply;
      c.reply = c.officialReply;
      c.answeredBy = "MeltyDeays · Soporte Oficial";
      c.replyAuthor = "MeltyDeays · Soporte Oficial";
      c.answeredAt = c.officialReplyAt;
      c.replyAt = c.officialReplyAt;
      c.isOfficialReply = true;
      c.status = "ANSWERED";
    }

    return c;
  }

  static async fetchProductComments(rewardId) {
    if (!rewardId) return [];
    if (db) {
      try {
        const snap = await withTimeout(
          db.collection(getCollectionName("product_comments"))
            .where("rewardId", "==", rewardId)
            .get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "fetchProductComments"
        );
        const local = engine.getSnapshot();
        if (!local.comments) local.comments = {};
        const list = [];
        if (snap && !snap.empty) {
          snap.forEach(doc => {
            const data = this._normalizeCommentData(doc.data());
            local.comments[doc.id] = data;
            list.push(data);
          });
        }
        engine.saveSnapshot(local);
        return list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      } catch (e) {
        console.warn("Firestore fetchProductComments fallback:", e.message);
      }
    }
    const snap = engine.getSnapshot();
    const all = Object.values(snap.comments || {}).map(c => this._normalizeCommentData(c));
    return all
      .filter(c => c.rewardId === rewardId)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  static async addProductComment(comment) {
    if (!comment || !comment.rewardId) throw new Error("Datos de comentario incompletos");
    if (!comment.id) {
      comment.id = "COMM-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6).toUpperCase();
    }
    comment.createdAt = comment.createdAt || new Date().toISOString();
    comment.status = comment.status || "APPROVED";
    if (comment.questionText) comment.questionText = cleanProfanity(comment.questionText);
    if (comment.userName) comment.userName = cleanProfanity(comment.userName);
    comment = this._normalizeCommentData(comment);

    const snap = engine.getSnapshot();
    if (!snap.comments) snap.comments = {};
    snap.comments[comment.id] = comment;
    engine.saveSnapshot(snap);

    if (db) {
      try {
        await db.collection(getCollectionName("product_comments")).doc(comment.id).set(comment, { merge: true });
      } catch (e) {
        console.warn("Firestore addProductComment local only:", e.message);
      }
    }
    try {
      window.dispatchEvent(new CustomEvent("wired:comments_changed", { detail: { commentId: comment.id, rewardId: comment.rewardId } }));
    } catch (e) {}
    return comment;
  }

  static subscribeProductComments(rewardId, callback) {
    if (!rewardId || typeof callback !== "function") return () => {};

    let unsubFirestore = null;
    let hasFirestoreSub = false;
    if (db) {
      try {
        unsubFirestore = db.collection(getCollectionName("product_comments"))
          .where("rewardId", "==", rewardId)
          .onSnapshot(snap => {
            const list = [];
            const local = engine.getSnapshot();
            if (!local.comments) local.comments = {};
            if (snap && !snap.empty) {
              snap.forEach(doc => {
                const data = this._normalizeCommentData(doc.data());
                local.comments[doc.id] = data;
                list.push(data);
              });
            }
            engine.saveSnapshot(local);
            callback(list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)));
          }, err => {
            console.warn("subscribeProductComments error:", err.message);
            this.fetchProductComments(rewardId).then(callback);
          });
        hasFirestoreSub = typeof unsubFirestore === "function";
      } catch (e) {
        this.fetchProductComments(rewardId).then(callback);
      }
    }

    const handleLocal = () => {
      this.fetchProductComments(rewardId).then(callback);
    };

    window.addEventListener("wired:comments_changed", handleLocal);
    window.addEventListener("storage", handleLocal);

    // Solo hacer fetch inicial inmediato si no hay listener en vivo de Firestore
    if (!hasFirestoreSub) {
      this.fetchProductComments(rewardId).then(callback);
    }

    return () => {
      if (typeof unsubFirestore === "function") unsubFirestore();
      window.removeEventListener("wired:comments_changed", handleLocal);
      window.removeEventListener("storage", handleLocal);
    };
  }

  static subscribeAllProductComments(callback) {
    if (typeof callback !== "function") return () => {};

    let unsubFirestore = null;
    let hasFirestoreSub = false;
    if (db) {
      try {
        unsubFirestore = db.collection(getCollectionName("product_comments"))
          .onSnapshot(snap => {
            const list = [];
            const local = engine.getSnapshot();
            if (!local.comments) local.comments = {};
            if (snap && !snap.empty) {
              snap.forEach(doc => {
                const data = this._normalizeCommentData(doc.data());
                local.comments[doc.id] = data;
                list.push(data);
              });
            }
            engine.saveSnapshot(local);
            callback(list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)));
          }, err => {
            console.warn("subscribeAllProductComments error:", err.message);
            this.fetchAllProductComments().then(callback);
          });
        hasFirestoreSub = typeof unsubFirestore === "function";
      } catch (e) {
        this.fetchAllProductComments().then(callback);
      }
    }

    const handleLocal = () => {
      this.fetchAllProductComments().then(callback);
    };

    window.addEventListener("wired:comments_changed", handleLocal);
    window.addEventListener("storage", handleLocal);

    if (!hasFirestoreSub) {
      this.fetchAllProductComments().then(callback);
    }

    return () => {
      if (typeof unsubFirestore === "function") unsubFirestore();
      window.removeEventListener("wired:comments_changed", handleLocal);
      window.removeEventListener("storage", handleLocal);
    };
  }

  static async fetchAllProductComments() {
    if (db) {
      try {
        const snap = await withTimeout(
          db.collection(getCollectionName("product_comments")).get(),
          FIRESTORE_READ_TIMEOUT_MS,
          "fetchAllProductComments"
        );
        const local = engine.getSnapshot();
        if (!local.comments) local.comments = {};
        const list = [];
        if (snap && !snap.empty) {
          snap.forEach(doc => {
            const data = this._normalizeCommentData(doc.data());
            local.comments[doc.id] = data;
            list.push(data);
          });
        }
        engine.saveSnapshot(local);
        return list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      } catch (e) {
        console.warn("Firestore fetchAllProductComments fallback:", e.message);
      }
    }
    const snap = engine.getSnapshot();
    const all = Object.values(snap.comments || {}).map(c => this._normalizeCommentData(c));
    return all.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  static async answerProductComment(commentId, answerText, answeredBy = "MeltyDeays · Soporte Oficial", isOfficialReply = false, asNewThreadMessage = false) {
    if (!commentId || !answerText) throw new Error("ID de comentario o texto de respuesta faltante");

    const snap = engine.getSnapshot();
    if (!snap.comments) snap.comments = {};
    let comment = snap.comments[commentId] || { id: commentId };
    comment = this._normalizeCommentData(comment);

    const now = new Date().toISOString();
    const cleanText = cleanProfanity(answerText.trim());
    const isOfficial = Boolean(
      isOfficialReply === true ||
      (answeredBy && (answeredBy.includes("MeltyDeays") || answeredBy.includes("Soporte")))
    );

    if (!Array.isArray(comment.replies)) {
      comment.replies = [];
    }

    if (isOfficial) {
      // 1. RESPUESTA OFICIAL DE TIENDA (ADMINISTRADOR)
      comment.officialReply = cleanText;
      comment.officialReplyAuthor = "MeltyDeays · Soporte Oficial";
      comment.officialReplyAt = now;
      comment.isOfficialReply = true;
      comment.status = "ANSWERED";

      const officialNode = {
        id: "REP-OFFICIAL-" + (asNewThreadMessage ? (Date.now() + "-" + Math.random().toString(36).substring(2, 6).toUpperCase()) : commentId),
        text: cleanText,
        author: "MeltyDeays · Soporte Oficial",
        isOfficial: true,
        createdAt: now
      };

      if (asNewThreadMessage) {
        // AGREGAR COMO MENSAJE NUEVO AL HILO DEJANDO LOS ANTERIORES INTACTOS
        comment.replies.push(officialNode);
      } else {
        // ACTUALIZAR O MODIFICAR LA RESPUESTA OFICIAL PRINCIPAL
        const existingOfficialIdx = comment.replies.findIndex(r => r.isOfficial === true);
        if (existingOfficialIdx >= 0) {
          comment.replies[existingOfficialIdx] = officialNode;
        } else {
          comment.replies.unshift(officialNode);
        }
      }

      // Sincronizar top-level únicamente con la respuesta oficial más reciente
      comment.answerText = cleanText;
      comment.reply = cleanText;
      comment.answeredBy = "MeltyDeays · Soporte Oficial";
      comment.replyAuthor = "MeltyDeays · Soporte Oficial";
      comment.answeredAt = now;
      comment.replyAt = now;
    } else {
      // 2. RESPUESTA DE LA COMUNIDAD / SOCIO (ej. Valeria Ríos)
      // NUNCA TOCA LA RESPUESTA OFICIAL DE TIENDA
      const communityNode = {
        id: "REP-COMM-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6).toUpperCase(),
        text: cleanText,
        author: answeredBy || "Socio Wired",
        isOfficial: false,
        createdAt: now
      };
      comment.replies.push(communityNode);
    }

    snap.comments[commentId] = comment;
    engine.saveSnapshot(snap);

    if (db) {
      try {
        await db.collection(getCollectionName("product_comments")).doc(commentId).set(comment, { merge: true });
      } catch (e) {
        console.warn("Firestore answerProductComment local only:", e.message);
      }
    }
    try {
      window.dispatchEvent(new CustomEvent("wired:comments_changed", { detail: { commentId, rewardId: comment.rewardId } }));
    } catch (e) {}
    return comment;
  }

  static async deleteProductComment(commentId) {
    if (!commentId) return false;
    let targetRewardId = null;
    const snap = engine.getSnapshot();
    if (snap.comments && snap.comments[commentId]) {
      targetRewardId = snap.comments[commentId].rewardId;
      delete snap.comments[commentId];
      engine.saveSnapshot(snap);
    }
    if (db) {
      try {
        await db.collection(getCollectionName("product_comments")).doc(commentId).delete();
      } catch (e) {
        console.warn("Firestore deleteProductComment local only:", e.message);
      }
    }
    try {
      window.dispatchEvent(new CustomEvent("wired:comments_changed", { detail: { commentId, rewardId: targetRewardId } }));
    } catch (e) {}
    return true;
  }
}

