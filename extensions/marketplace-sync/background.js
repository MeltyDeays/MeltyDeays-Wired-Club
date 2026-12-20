/* Service Worker en segundo plano (Manifest V3) */
import { getWebProducts, getProductById, linkProductToFacebook, updateProductPriceFromFacebook, markProductSoldFromFacebook, reactivateProductInFirestore, saveStoreDraft, upgradeImageUrlToMasterHd } from "./firebase-api.js";
import { normalizeStoreDraftPayload, getStoreLabel, cleanStoreTitle, extractOfficialBrand } from "./store-scraper.js";

const SYNC_ALARM_NAME = "HAIBANE_MARKETPLACE_SYNC_ALARM";
const EXTENSION_ENABLED_KEY = "haibaneEnabled";
const BATCH_MAX_AGE_MS = 20 * 60 * 1000;

async function isExtensionEnabled() {
  try {
    const stored = await chrome.storage?.local?.get([EXTENSION_ENABLED_KEY]);
    return stored?.[EXTENSION_ENABLED_KEY] === true;
  } catch {
    return false;
  }
}

async function setupHeaderRules(enabled) {
  if (!chrome.declarativeNetRequest) return;
  try {
    if (typeof chrome.declarativeNetRequest.updateEnabledRulesets === "function") {
      await chrome.declarativeNetRequest.updateEnabledRulesets(
        enabled
          ? { enableRulesetIds: ["ruleset_fb_headers"] }
          : { disableRulesetIds: ["ruleset_fb_headers"] }
      );
    }

    if (!enabled) {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: [1001, 1002]
      });
      return;
    }

    const initiatorDomains = ["facebook.com", chrome.runtime?.id].filter(Boolean);
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [1001, 1002],
      addRules: [
        {
          id: 1001,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              { header: "Referer", operation: "set", value: "https://www.facebook.com/" },
              { header: "Origin", operation: "set", value: "https://www.facebook.com" }
            ]
          },
          condition: {
            urlFilter: "||fbcdn.net",
            initiatorDomains,
            resourceTypes: ["image", "xmlhttprequest", "other"]
          }
        },
        {
          id: 1002,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              { header: "Referer", operation: "set", value: "https://www.facebook.com/" },
              { header: "Origin", operation: "set", value: "https://www.facebook.com" }
            ]
          },
          condition: {
            urlFilter: "||facebook.com",
            initiatorDomains,
            resourceTypes: ["image", "xmlhttprequest", "other"]
          }
        }
      ]
    });
  } catch (err) {
    console.warn("Aviso configurando reglas dinámicas de red:", err);
  }
}

async function syncExtensionPowerState(enabled) {
  const isOn = Boolean(enabled);
  try {
    if (isOn) {
      chrome.action?.setBadgeText?.({ text: "" });
    } else {
      chrome.action?.setBadgeText?.({ text: "OFF" });
      chrome.action?.setBadgeBackgroundColor?.({ color: "#475569" });
    }
  } catch (_) {}

  await setupHeaderRules(isOn);

  try {
    chrome.alarms?.clear?.(SYNC_ALARM_NAME);
  } catch (_) {}

  if (!isOn) {
    try {
      await chrome.storage?.local?.set({
        activeRelistBatch: null,
        activeCreateContext: null,
        pendingTwinCreation: null,
        justPublishedTwin: null,
        relistAuto: false
      });
    } catch (_) {}
  }
}

// Inicializar estado seguro (apagada por defecto, sin alarmas automáticas)
chrome.runtime.onInstalled.addListener(async () => {
  console.log("Haibane Marketplace Sync instalada.");
  try {
    chrome.alarms?.clear?.(SYNC_ALARM_NAME);
    const stored = await chrome.storage?.local?.get([EXTENSION_ENABLED_KEY]);
    const hasKey = stored && typeof stored[EXTENSION_ENABLED_KEY] === "boolean";
    const enabled = hasKey ? stored[EXTENSION_ENABLED_KEY] : false;
    await chrome.storage?.local?.set(
      hasKey ? { relistAuto: false } : { [EXTENSION_ENABLED_KEY]: false, relistAuto: false }
    );
    await syncExtensionPowerState(enabled);
  } catch (err) {
    console.warn("Aviso inicializando estado de extensión:", err);
  }
});

chrome.runtime.onStartup?.addListener(async () => {
  chrome.alarms?.clear?.(SYNC_ALARM_NAME);
  await syncExtensionPowerState(await isExtensionEnabled());
});

// Sincronizar reglas/badge al despertar el Service Worker
(async () => {
  chrome.alarms?.clear?.(SYNC_ALARM_NAME);
  await syncExtensionPowerState(await isExtensionEnabled());
})();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SYNC_ALARM_NAME) {
    chrome.alarms?.clear?.(SYNC_ALARM_NAME);
  }
});

function buildCleanCreateItemUrl(item = {}, opts = {}) {
  const params = new URLSearchParams();
  if (item.productId) params.set("haibane_id", String(item.productId));
  params.set("auto_publish", "true");
  if (opts.autoRelist) params.set("auto_relist", "true");
  if (item.oldListingId) params.set("old_listing_id", String(item.oldListingId));
  if (opts.isBatch) {
    params.set("batch_active", "true");
    params.set("batch_index", String(opts.batchIndex ?? 0));
    params.set("batch_total", String(opts.batchTotal ?? 1));
  }
  if (item.overridePrice && !isNaN(Number(item.overridePrice)) && Number(item.overridePrice) > 0) {
    params.set("override_price", String(item.overridePrice));
  }
  if (item.preferRealPhotos) params.set("prefer_real_photos", "true");
  return `https://www.facebook.com/marketplace/create/item#${params.toString()}`;
}

function buildActiveCreateContext(item = {}, opts = {}) {
  return {
    productId: item.productId || "",
    oldListingId: item.oldListingId || "",
    overridePrice: item.overridePrice || "",
    preferRealPhotos: Boolean(item.preferRealPhotos),
    prefetchedFbPhotos: Array.isArray(item.prefetchedFbPhotos) ? item.prefetchedFbPhotos : [],
    thumb: item.thumb || "",
    title: item.title || "",
    isBatch: Boolean(opts.isBatch),
    batchIndex: opts.batchIndex ?? 0,
    batchTotal: opts.batchTotal ?? 1,
    autoPublish: true,
    autoRelist: Boolean(opts.autoRelist),
    createdAt: Date.now()
  };
}

function shouldPreDeleteBatchItem(item) {
  return Boolean(item && item.deleteFirst && !item.preDeleted && (item.oldListingId || item.isDuplicateRejected));
}

function openBatchPreDeleteOnSellingPage(batch) {
  if (!batch || !Array.isArray(batch.queue)) return;
  const item = batch.queue[batch.currentIndex];
  if (!item) return;

  batch.step = "DELETING_OLD";
  batch.currentTitle = item.title || "";
  batch.currentOldListingId = item.oldListingId || "";

  const sellingUrl = "https://www.facebook.com/marketplace/you/selling";
  const dispatchToTab = (targetTabId, currentUrl) => {
    batch.tabId = targetTabId;
    chrome.storage?.local?.set({ activeRelistBatch: batch }, () => {
      if (typeof currentUrl === "string" && currentUrl.includes("/marketplace/you/selling")) {
        chrome.tabs.update(targetTabId, { active: true }, () => {
          chrome.tabs.sendMessage(targetTabId, { action: "RUN_BATCH_PRE_DELETE" }).catch(() => {
            chrome.tabs.reload?.(targetTabId);
          });
        });
      } else {
        chrome.tabs.update(targetTabId, { url: sellingUrl, active: true });
      }
    });
  };

  if (batch.tabId) {
    chrome.tabs.get(batch.tabId, (tab) => {
      if (!chrome.runtime.lastError && tab) {
        dispatchToTab(tab.id, tab.url || "");
        return;
      }
      chrome.tabs.query({ url: "*://*.facebook.com/marketplace/you/selling*" }).then((tabs) => {
        if (tabs.length > 0) {
          dispatchToTab(tabs[0].id, tabs[0].url || "");
        } else {
          chrome.storage?.local?.set({ activeRelistBatch: batch }, () => {
            chrome.tabs.create({ url: sellingUrl, active: true }, (newTab) => {
              if (chrome.runtime?.lastError || !newTab?.id) return;
              batch.tabId = newTab.id;
              chrome.storage?.local?.set({ activeRelistBatch: batch });
            });
          });
        }
      }).catch(() => {});
    });
  } else {
    chrome.tabs.query({ url: "*://*.facebook.com/marketplace/you/selling*" }).then((tabs) => {
      if (tabs.length > 0) {
        dispatchToTab(tabs[0].id, tabs[0].url || "");
      } else {
        chrome.storage?.local?.set({ activeRelistBatch: batch }, () => {
          chrome.tabs.create({ url: sellingUrl, active: true }, (newTab) => {
            if (chrome.runtime?.lastError || !newTab?.id) return;
            batch.tabId = newTab.id;
            chrome.storage?.local?.set({ activeRelistBatch: batch });
          });
        });
      }
    }).catch(() => {});
  }
}

function openBatchItemCreation(batch) {
  if (!batch || !Array.isArray(batch.queue)) return;
  const item = batch.queue[batch.currentIndex];
  if (!item) return;

  batch.step = "CREATING";
  batch.currentTitle = item.title || "";
  batch.currentOldListingId = item.oldListingId || "";

  const ctxOpts = {
    isBatch: true,
    batchIndex: batch.currentIndex,
    batchTotal: batch.queue.length,
    autoRelist: true
  };
  const url = buildCleanCreateItemUrl(item, ctxOpts);
  const activeCreateContext = buildActiveCreateContext(item, ctxOpts);

  if (batch.tabId) {
    chrome.tabs.get(batch.tabId, (tab) => {
      if (chrome.runtime.lastError || !tab) {
        chrome.storage?.local?.set({ activeCreateContext }, () => {
          chrome.tabs.create({ url }, (newTab) => {
            if (chrome.runtime?.lastError || !newTab?.id) return;
            batch.tabId = newTab.id;
            chrome.storage?.local?.set({ activeRelistBatch: batch });
          });
        });
      } else {
        const sameCreatePath = typeof tab.url === "string" && tab.url.startsWith("https://www.facebook.com/marketplace/create/item");
        chrome.storage?.local?.set({ activeRelistBatch: batch, activeCreateContext }, () => {
          chrome.tabs.update(batch.tabId, { url, active: true }, () => {
            if (sameCreatePath && chrome.tabs.reload) {
              chrome.tabs.reload(batch.tabId);
            }
          });
        });
      }
    });
  } else {
    chrome.storage?.local?.set({ activeCreateContext }, () => {
      chrome.tabs.create({ url }, (newTab) => {
        if (chrome.runtime?.lastError || !newTab?.id) return;
        batch.tabId = newTab.id;
        chrome.storage?.local?.set({ activeRelistBatch: batch });
      });
    });
  }
}

// Manejador de mensajes internos
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "GET_EXTENSION_POWER") {
    isExtensionEnabled()
      .then((enabled) => sendResponse({ success: true, enabled }))
      .catch(() => sendResponse({ success: true, enabled: false }));
    return true;
  }

  if (request.action === "SET_EXTENSION_POWER") {
    const enabled = Boolean(request.enabled);
    (async () => {
      try {
        await chrome.storage?.local?.set({ [EXTENSION_ENABLED_KEY]: enabled, relistAuto: false });
        await syncExtensionPowerState(enabled);
        const tabs = await chrome.tabs.query({ url: "*://*.facebook.com/*" }).catch(() => []);
        for (const tab of tabs) {
          chrome.tabs.sendMessage(tab.id, { action: "EXTENSION_POWER_CHANGED", enabled }).catch(() => {});
        }
        sendResponse({ success: true, enabled });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (request.action === "GET_SYNC_ENV") {
    chrome.storage?.local?.get(["haibaneSyncEnv", "targetCollection"], (d) => {
      sendResponse({
        success: true,
        env: d?.haibaneSyncEnv || "PROD",
        collection: d?.targetCollection || "rewards_catalog"
      });
    });
    return true;
  }

  if (request.action === "SET_SYNC_ENV") {
    const isProd = request.env === "PROD";
    const newCol = isProd ? "rewards_catalog" : "dev_rewards_catalog";
    const newEnv = isProd ? "PROD" : "DEV";
    chrome.storage?.local?.set({ haibaneSyncEnv: newEnv, targetCollection: newCol }, () => {
      console.log(`[Haibane Sync] Entorno conmutado a ${newEnv} (${newCol})`);
      chrome.tabs.query({ url: "*://*.facebook.com/marketplace/*" }).then(tabs => {
        for (const tab of tabs) {
          chrome.tabs.sendMessage(tab.id, { action: "ENV_CHANGED", env: newEnv, collection: newCol }).catch(() => {});
        }
      }).catch(() => {});
      sendResponse({ success: true, env: newEnv, collection: newCol });
    });
    return true;
  }

  if (request.action === "GET_CATALOG_PRODUCTS") {
    chrome.storage?.local?.get(["targetCollection", "haibaneSyncEnv"], (stored) => {
      const col = request.collection || stored?.targetCollection || "rewards_catalog";
      const env = stored?.haibaneSyncEnv || (col.startsWith("dev_") ? "DEV" : "PROD");
      getWebProducts(col)
        .then(products => sendResponse({ success: true, products, collection: col, env }))
        .catch(error => sendResponse({ success: false, error: error.message }));
    });
    return true; // Respuesta asíncrona
  }

  if (request.action === "GET_PRODUCT_BY_ID") {
    const { productId, collection } = request;
    chrome.storage?.local?.get(["targetCollection"], (stored) => {
      const col = collection || stored?.targetCollection || "rewards_catalog";
      getProductById(productId, col)
        .then(product => sendResponse({ success: true, product }))
        .catch(error => sendResponse({ success: false, error: error.message }));
    });
    return true;
  }

  if (request.action === "LINK_PRODUCT_TO_FB") {
    const { productId, fbListingId, fbUrl, collection, updateRelistDate } = request;
    chrome.storage?.local?.get(["targetCollection", "pendingTwinLinks"], (stored) => {
      const col = collection || stored?.targetCollection || "rewards_catalog";
      linkProductToFacebook(productId, fbListingId, fbUrl, col, { updateRelistDate: Boolean(updateRelistDate) })
        .then(result => {
          const prevQueue = Array.isArray(stored?.pendingTwinLinks) ? stored.pendingTwinLinks : [];
          const nextQueue = prevQueue.filter(item => item && String(item.productId) !== String(productId));
          chrome.storage?.local?.set({ pendingTwinLinks: nextQueue });
          chrome.storage?.local?.remove(["pendingTwinCreation", "justPublishedTwin"]);
          chrome.tabs.query({ url: "*://*.facebook.com/*" }).then(tabs => {
            for (const t of tabs) {
              chrome.tabs.sendMessage(t.id, { action: "CATALOG_UPDATED", productId, fbListingId }).catch(() => {});
            }
          }).catch(() => {});
          sendResponse({ success: true, result, remainingPending: nextQueue.length });
        })
        .catch(error => sendResponse({ success: false, error: error.message }));
    });
    return true;
  }

  if (request.action === "SYNC_PRICE_TO_FIRESTORE") {
    const { productId, newPrice, newPriceUsd, newPriceNio, fbListingId, maxDiscountPct, collection, rewardType } = request;
    const finalUsd = newPriceUsd !== undefined ? newPriceUsd : newPrice;
    const finalNio = newPriceNio !== undefined ? newPriceNio : Math.round(Number(finalUsd) * 37.0);
    const finalPct = maxDiscountPct !== undefined ? maxDiscountPct : 10;
    chrome.storage?.local?.get(["targetCollection"], (stored) => {
      const col = collection || stored?.targetCollection || "rewards_catalog";
      updateProductPriceFromFacebook(productId, finalUsd, finalNio, fbListingId, finalPct, col, rewardType || null)
        .then(result => {
          chrome.tabs.query({ url: "*://*.facebook.com/*" }).then(tabs => {
            for (const t of tabs) {
              chrome.tabs.sendMessage(t.id, { action: "CATALOG_UPDATED", productId, fbListingId }).catch(() => {});
            }
          }).catch(() => {});
          sendResponse({ success: true, result });
        })
        .catch(error => sendResponse({ success: false, error: error.message }));
    });
    return true;
  }

  if (request.action === "MARK_SOLD_IN_FIRESTORE") {
    const { productId, collection } = request;
    chrome.storage?.local?.get(["targetCollection"], (stored) => {
      const col = collection || stored?.targetCollection || "rewards_catalog";
      markProductSoldFromFacebook(productId, col)
        .then(result => {
          if (!result) throw new Error("Firestore devolvió fallo en actualización de estado a vendido.");
          chrome.tabs.query({ url: "*://*.facebook.com/*" }).then(tabs => {
            for (const t of tabs) {
              chrome.tabs.sendMessage(t.id, { action: "CATALOG_UPDATED", productId, status: "SOLD_OUT" }).catch(() => {});
            }
          }).catch(() => {});
          sendResponse({ success: true, result });
        })
        .catch(error => sendResponse({ success: false, error: error.message }));
    });
    return true;
  }

  if (request.action === "REACTIVATE_PRODUCT_IN_FIRESTORE") {
    const { productId, collection } = request;
    chrome.storage?.local?.get(["targetCollection"], (stored) => {
      const col = collection || stored?.targetCollection || "rewards_catalog";
      reactivateProductInFirestore(productId, col)
        .then(result => {
          if (!result) throw new Error("Firestore devolvió fallo al reactivar producto.");
          chrome.tabs.query({ url: "*://*.facebook.com/*" }).then(tabs => {
            for (const t of tabs) {
              chrome.tabs.sendMessage(t.id, { action: "CATALOG_UPDATED", productId, status: "ACTIVE" }).catch(() => {});
            }
          }).catch(() => {});
          sendResponse({ success: true, result });
        })
        .catch(error => sendResponse({ success: false, error: error.message }));
    });
    return true;
  }

  if (request.action === "FETCH_IMAGE_BLOB") {
    const upgradedUrl = upgradeImageUrlToMasterHd(request.url);
    const fetchValidImageBlob = async (targetUrl) => {
      const res = await fetch(targetUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      if (!blob || (blob.type && !blob.type.includes("image") && blob.type !== "application/octet-stream")) {
        throw new Error(`Invalid image MIME: ${blob?.type || "unknown"}`);
      }
      return blob;
    };
    fetchValidImageBlob(upgradedUrl)
      .catch(() => (upgradedUrl !== request.url ? fetchValidImageBlob(request.url) : Promise.reject(new Error("Image fetch failed"))))
      .then(async blob => {
        const buffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const chunkSize = 8192;
        let binary = "";
        for (let i = 0; i < bytes.length; i += chunkSize) {
          const chunk = bytes.subarray(i, i + chunkSize);
          binary += String.fromCharCode.apply(null, chunk);
        }
        const dataUrl = `data:${blob.type || "image/jpeg"};base64,${btoa(binary)}`;
        sendResponse({ success: true, dataUrl });
      })
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (request.action === "OPEN_FB_CREATE_TAB") {
    (async () => {
      if (!(await isExtensionEnabled())) {
        sendResponse({ success: false, error: "Extensión apagada. Enciéndela desde Haibane Sync." });
        return;
      }
      const { productId } = request;
      const url = buildCleanCreateItemUrl({ productId }, { isBatch: false, autoRelist: false });
      const activeCreateContext = buildActiveCreateContext({ productId }, { isBatch: false, autoRelist: false });
      chrome.storage?.local?.set({
        activeCreateContext,
        pendingTwinCreation: {
          productId,
          timestamp: Date.now()
        }
      }, () => {
        chrome.tabs.create({ url }, (tab) => {
          if (chrome.runtime?.lastError || !tab?.id) {
            sendResponse({ success: false, error: chrome.runtime?.lastError?.message || "No se pudo abrir la pestaña" });
            return;
          }
          sendResponse({ success: true, tabId: tab.id });
        });
      });
    })();
    return true;
  }

  if (request.action === "RELIST_EXPIRED_PRODUCT") {
    (async () => {
      if (!(await isExtensionEnabled())) {
        sendResponse({ success: false, error: "Extensión apagada. Enciéndela desde Haibane Sync." });
        return;
      }
      const { productId, oldListingId, overridePrice, preferRealPhotos, thumb, title } = request;
      const item = { productId, oldListingId, overridePrice, preferRealPhotos, thumb, title };
      const url = buildCleanCreateItemUrl(item, { isBatch: false, autoRelist: true });
      const activeCreateContext = buildActiveCreateContext(item, { isBatch: false, autoRelist: true });
      chrome.storage?.local?.set({ activeCreateContext }, () => {
        chrome.tabs.create({ url }, (tab) => {
          if (chrome.runtime?.lastError || !tab?.id) {
            sendResponse({ success: false, error: chrome.runtime?.lastError?.message || "No se pudo abrir la pestaña" });
            return;
          }
          sendResponse({ success: true, tabId: tab.id });
        });
      });
    })();
    return true;
  }

  if (request.action === "START_BATCH_RELIST") {
    (async () => {
      if (!(await isExtensionEnabled())) {
        sendResponse({ success: false, error: "Extensión apagada. Enciéndela desde Haibane Sync." });
        return;
      }
      const { queue } = request;
      if (!Array.isArray(queue) || queue.length === 0) {
        sendResponse({ success: false, error: "Cola vacía" });
        return;
      }
      const normalizedQueue = queue.map((item) => ({
        ...item,
        preDeleted: Boolean(item?.preDeleted),
        deleteFirst: item?.deleteFirst !== false && Boolean(item?.oldListingId || item?.isDuplicateRejected)
      }));
      const firstNeedsDelete = shouldPreDeleteBatchItem(normalizedQueue[0]);
      const batch = {
        queue: normalizedQueue,
        currentIndex: 0,
        status: "PROCESSING",
        step: firstNeedsDelete ? "DELETING_OLD" : "CREATING",
        tabId: null,
        startedAt: Date.now()
      };

      chrome.storage?.local?.set({ activeRelistBatch: batch, pendingDeletions: [] }, () => {
        if (firstNeedsDelete) {
          openBatchPreDeleteOnSellingPage(batch);
        } else {
          openBatchItemCreation(batch);
        }
        sendResponse({ success: true, count: normalizedQueue.length });
      });
    })();
    return true;
  }

  if (request.action === "PROCESS_NEXT_BATCH_ITEM") {
    (async () => {
      if (!(await isExtensionEnabled())) {
        sendResponse({ success: false, error: "Extensión apagada. Enciéndela desde Haibane Sync." });
        return;
      }
      chrome.storage?.local?.get(["activeRelistBatch"], (d) => {
        const b = d?.activeRelistBatch;
        if (b && b.status === "PROCESSING") {
          if (Date.now() - (b.startedAt || 0) > BATCH_MAX_AGE_MS) {
            chrome.storage?.local?.set({ activeRelistBatch: null, pendingDeletions: [] });
          } else {
            const curItem = b.queue?.[b.currentIndex];
            if (b.step === "DELETING_OLD" && shouldPreDeleteBatchItem(curItem)) {
              openBatchPreDeleteOnSellingPage(b);
            } else {
              openBatchItemCreation(b);
            }
          }
        }
        sendResponse({ success: true });
      });
    })();
    return true;
  }

  if (request.action === "FORCE_NEXT_BATCH_ITEM") {
    (async () => {
      if (!(await isExtensionEnabled())) {
        sendResponse({ success: false, error: "Extensión apagada. Enciéndela desde Haibane Sync." });
        return;
      }
      chrome.storage?.local?.get(["activeRelistBatch"], (d) => {
        const b = d?.activeRelistBatch;
        if (b && b.status === "PROCESSING") {
          if (Date.now() - (b.startedAt || 0) > BATCH_MAX_AGE_MS) {
            chrome.storage?.local?.set({ activeRelistBatch: null, pendingDeletions: [] });
          } else {
            const nextIdx = (b.currentIndex || 0) + 1;
            if (nextIdx < b.queue.length) {
              b.currentIndex = nextIdx;
              const nextNeedsDelete = shouldPreDeleteBatchItem(b.queue[nextIdx]);
              b.step = nextNeedsDelete ? "DELETING_OLD" : "CREATING";
              b.newListingId = null;
              b.firestoreUpdated = false;
              chrome.storage?.local?.set({ activeRelistBatch: b }, () => {
                if (nextNeedsDelete) {
                  openBatchPreDeleteOnSellingPage(b);
                } else {
                  openBatchItemCreation(b);
                }
              });
            } else {
              b.step = "COMPLETED";
              b.status = "COMPLETED";
              chrome.storage?.local?.set({ activeRelistBatch: null });
            }
          }
        }
        sendResponse({ success: true });
      });
    })();
    return true;
  }

  if (request.action === "UPDATE_BATCH_STEP") {
    chrome.storage?.local?.get(["activeRelistBatch"], (d) => {
      const b = d?.activeRelistBatch;
      if (b && b.status === "PROCESSING") {
        if (request.step) b.step = request.step;
        if (request.newListingId !== undefined) b.newListingId = request.newListingId;
        if (request.firestoreUpdated !== undefined) b.firestoreUpdated = Boolean(request.firestoreUpdated);
        if (request.status) b.status = request.status;
        chrome.storage?.local?.set({ activeRelistBatch: b }, () => {
          sendResponse({ success: true, batch: b });
        });
      } else {
        sendResponse({ success: false, error: "No active batch" });
      }
    });
    return true;
  }

  if (request.action === "CANCEL_BATCH_RELIST" || request.action === "STOP_BATCH_RELIST") {
    chrome.storage?.local?.set({ activeRelistBatch: null, activeCreateContext: null, pendingDeletions: [] }, () => {
      chrome.tabs.query({ url: "*://*.facebook.com/*" }).then(tabs => {
        for (const t of tabs) {
          chrome.tabs.sendMessage(t.id, { action: "BATCH_CANCELLED" }).catch(() => {});
        }
      }).catch(() => {});
      sendResponse({ success: true });
    });
    return true;
  }

const DEFAULT_AI_COPY_ENDPOINT = "https://meltydeays-wired-club.vercel.app/api/groq-copy";

function resolveAiCopyEndpoint(storedEndpoint, requestEndpoint) {
  const candidates = [requestEndpoint, storedEndpoint];
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^https:\/\/[^\s]+$/i.test(trimmed) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[^\s]*)?$/i.test(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_AI_COPY_ENDPOINT;
}

function normalizeTagKey(tag) {
  return String(tag || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSeoTag(tag) {
  return String(tag || "")
    .toLowerCase()
    .replace(/[#,\n\r\t]+/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 30);
}

function sanitizeSeoTags(rawTags, product = {}, maxTags = 20) {
  const titleOnlyNorm = normalizeTagKey(`${product.title || ""} ${product.category || ""} ${product.brand || ""}`);
  const out = [];
  const seen = new Set();
  const isAccessoryForDevice = /\b(?:para|soporte|base|cooler|cargador|cable|adaptador|funda|estuche|hub|multipuerto)\s+(?:laptop|notebook|pc|computadora|monitor)\b/i.test(titleOnlyNorm);
  const hasGamingContext = /\b(?:gamer|gaming|rgb|fps|teclado|mouse|raton|mousepad|alfombrilla|mando|gamepad|joystick|auricular|audifono|headset|consola|switch|xbox|playstation)\b/i.test(titleOnlyNorm);

  for (const raw of Array.isArray(rawTags) ? rawTags : []) {
    const clean = normalizeSeoTag(raw);
    if (clean.length < 2) continue;
    if (clean.split(/\s+/).length > 4) continue;
    const key = normalizeTagKey(clean);
    if (!key || key.length < 2 || seen.has(key)) continue;

    if (/\b(?:hub|multipuerto|divisor)\b/i.test(key) && !/\b(?:hub|dock|multipuerto|divisor)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:power\s*bank|powerbank|bateria\s*externa)\b/i.test(key) && !/\b(?:power\s*bank|powerbank|bateria\s*externa|cargador\s*portatil)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:gamer|gaming|setup|perifericos)\b/i.test(key) && !hasGamingContext) continue;
    if (/\b(?:mando|gamepad|joystick)\b/i.test(key) && !/\b(?:mando|gamepad|joystick|control)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:auricular|audifono|headset|earphone|headphone|earbud)\b/i.test(key) && !/\b(?:auricular|audifono|headset|earphone|headphone|earbud|airpod)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:teclado|keyboard)\b/i.test(key) && !/\b(?:teclado|keyboard)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:mousepad|alfombrilla|tapete)\b/i.test(key) && !/\b(?:mousepad|alfombrilla|tapete)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:mouse|raton)\b/i.test(key) && !/\b(?:mouse|raton)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:smartwatch|reloj)\b/i.test(key) && !/\b(?:smartwatch|reloj)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:parlante|bocina|altavoz)\b/i.test(key) && !/\b(?:parlante|bocina|speaker|altavoz)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:router|repetidor|extensor)\b/i.test(key) && !/\b(?:router|repetidor|extensor|wifi)\b/i.test(titleOnlyNorm)) continue;
    if (/\b(?:soplador|jet\s*fan|aire\s*comprimido|aspiradora)\b/i.test(key) && !/\b(?:soplador|jet\s*fan|turbina|aspiradora|duster)\b/i.test(titleOnlyNorm)) continue;
    if (/^(?:laptop|computadora|notebook|monitor)$/i.test(key) && (isAccessoryForDevice || !/\b(?:laptop|notebook|computadora|monitor|pc\s*gamer)\b/i.test(titleOnlyNorm))) continue;

    seen.add(key);
    out.push(clean);
    if (out.length >= maxTags) break;
  }
  return out;
}

function buildLocalProductTags(product = {}) {
  const prodTitle = String(product.title || "");
  const prodCategory = String(product.category || "");
  const prodBrand = String(product.brand || "");
  const titleNorm = normalizeTagKey(prodTitle);
  const titleLower = prodTitle.toLowerCase();
  const candidates = [];

  const isPowerBank = /\bpower\s*bank\b|\bpowerbank\b|\bbater[ií]a\s+externa\b|\bcargador\s+port[aá]til\b/i.test(titleLower);
  const isCharger = !isPowerBank && /\bcargador(?:es)?\b|\bcharger\b|\bgan\b/i.test(titleLower);
  const isCable = /\bcable\b/i.test(titleLower);
  const isCoolingPad = /base.*refriger|cooler|refrigerac|cooling|enfriad|disipad|soporte.*laptop/i.test(titleLower);
  const isHub = /\bhub\b|\bdock\b|\bmultipuerto\b|\bdivisor\s+usb\b|\badaptador\s+(?:usb|multipuerto|ethernet|hdmi|otg|hub)\b/i.test(titleLower);
  const isJetFan = /jet\s*fan|soplador|turbina|aspiradora|aire\s*comprimido|duster/i.test(titleLower);
  const isController = /\b(mando|gamepad|joystick)\b/i.test(titleLower) || /\bcontrol\s+(gamer|inalambrico|para|bluetooth|hall|type-c|gamesir|xbox|ps4|ps5|switch)\b/i.test(titleLower);
  const isHeadphones = /auricular|aud[ií]fono|headset|earphone|headphone|earbud|airpod/i.test(titleLower);
  const isMousepad = /mousepad|mouse\s*pad|alfombrilla/i.test(titleLower);
  const isKeyboard = /\bteclado\b|\bkeyboard\b/i.test(titleLower);
  const isMouse = /\b(mouse|rat[oó]n)\b/i.test(titleLower) && !isMousepad;
  const isWifi = /repetidor|extensor|router|wi-?fi/i.test(titleLower);
  const isSpeaker = /parlante|bocina|speaker|altavoz/i.test(titleLower);
  const isWatch = /smartwatch|reloj/i.test(titleLower);
  const isAccessoryForDevice = /\b(?:para|soporte|base|cooler|cargador|cable|adaptador|funda|estuche|hub|multipuerto)\s+(?:laptop|notebook|pc|computadora|monitor)\b/i.test(titleNorm);
  const isLaptopOrPc = !isAccessoryForDevice && /\b(?:laptop|notebook|computadora|pc\s*gamer|monitor)\b/i.test(titleLower);
  const isCombo = /\bcombo\b|\bpack\b|\bpaquete\b|\bkit\b/i.test(titleLower);
  const isGaming = /\bgamer\b|\bgaming\b|\brgb\b/i.test(titleLower) || isKeyboard || isMouse || isController || isMousepad || isHeadphones;

  if (isCombo) {
    if (isGaming) candidates.push("combo gamer", "kit gamer", "setup gamer");
    else if (isCharger || isCable) candidates.push("combo carga rapida", "cargador y cable");
    else candidates.push("combo oferta", "pack oferta");
  }

  if (isCoolingPad) {
    candidates.push("base refrigeradora", "cooler laptop", "soporte laptop", "refrigeracion laptop", "cooler pad", "enfriador laptop", "ventilador laptop");
  }
  if (isHub) {
    candidates.push("hub usb", "hub multipuerto", "adaptador usb", "divisor usb", "puertos usb", "accesorios laptop");
  }
  if (isJetFan) {
    candidates.push("soplador de aire", "jet fan", "mini soplador", "limpiador pc", "aspiradora portatil", "aire comprimido");
  }
  if (isController) {
    candidates.push("mando gamer", "control gamer", "control inalambrico", "gamepad pc", "joystick", "control android");
  }
  if (isHeadphones) {
    candidates.push("audifonos gamer", "auriculares", "audifonos inalambricos", "headset gamer", "accesorios audio");
  }
  if (isMousepad) {
    candidates.push("mousepad gamer", "alfombrilla mouse", "tapete gamer", "accesorios setup");
  }
  if (isKeyboard) {
    if (/gamer|gaming|rgb/i.test(titleLower)) candidates.push("teclado gamer");
    if (/60\s*%|\b60\b|compacto/i.test(titleLower)) candidates.push("teclado 60", "teclado compacto");
    if (/rgb/i.test(titleLower)) candidates.push("teclado rgb");
    if (/mec[aá]nic/i.test(titleLower)) candidates.push("teclado mecanico");
    candidates.push("teclado pc", "perifericos pc");
  }
  if (isMouse) {
    if (/gamer|gaming|dpi|rgb/i.test(titleLower)) candidates.push("mouse gamer");
    if (/ergon[oó]m/i.test(titleLower)) candidates.push("mouse ergonomico");
    if (/rgb/i.test(titleLower)) candidates.push("mouse rgb");
    if (/inal[aá]mbric|wireless/i.test(titleLower)) candidates.push("mouse inalambrico");
    candidates.push("mouse optico", "mouse pc");
  }
  if (isCharger) {
    const wattMatch = titleNorm.match(/\b(\d{2,3}w)\b/);
    candidates.push("cargador rapido", "cargador usb c", "carga rapida", "cubo cargador");
    if (wattMatch) candidates.push(`cargador ${wattMatch[1]}`);
    candidates.push("cargador celular", "cargador tipo c");
  }
  if (isCable) {
    if (/usb[\s-]*c|tipo[\s-]*c|type[\s-]*c/i.test(titleLower)) candidates.push("cable usb c", "cable tipo c");
    candidates.push("cable carga rapida");
    const lenMatch = titleNorm.match(/\b(\d+\s*(?:m|metros?))\b/);
    if (lenMatch) candidates.push(`cable ${lenMatch[1].replace(/\s+/g, " ")}`);
    candidates.push("cable celular");
  }
  if (isPowerBank) {
    candidates.push("power bank", "bateria externa", "cargador portatil", "carga rapida", "accesorios celular");
  }
  if (isWifi) {
    candidates.push("repetidor wifi", "router wifi", "extensor wifi", "redes internet", "accesorios red");
  }
  if (isSpeaker) {
    candidates.push("parlante bluetooth", "bocina portatil", "altavoz", "audio portatil");
  }
  if (isWatch) {
    candidates.push("smartwatch", "reloj inteligente", "reloj deportivo", "accesorios celular");
  }
  if (isLaptopOrPc) {
    candidates.push("laptop", "computadora", "pc gamer", "computacion");
  }

  if (prodBrand.trim()) {
    candidates.push(prodBrand.trim().toLowerCase());
  }

  const stop = new Set(["con", "para", "por", "las", "los", "una", "uno", "este", "nuevo", "nueva", "caja", "del", "que", "original", "garantia", "combo", "pack", "edition", "white", "black", "mini", "rapido", "rapida"]);
  const words = titleNorm
    .split(/\s+/)
    .filter(w => w.length >= 3 && !stop.has(w));

  candidates.push(...words);
  for (let i = 0; i < words.length - 1; i++) {
    candidates.push(`${words[i]} ${words[i + 1]}`);
  }

  if (isCharger || isCable || isPowerBank || isWatch) candidates.push("accesorios celular");
  if (isGaming) {
    candidates.push("gamer", "gaming");
  }
  candidates.push("nuevo en caja", "juigalpa", "nicaragua");

  return sanitizeSeoTags(candidates, { title: prodTitle, category: prodCategory, brand: prodBrand }, 20);
}

function isComboNoiseLineBg(line) {
  if (!line) return true;
  const low = line.toLowerCase();
  if (low.includes("precio") || low.includes("$") || low.includes("c$") || /\bnio\b/i.test(low)) return true;
  if (low.includes("whatsapp") || low.includes("contacto:") || low.includes("5843") || low.includes("teléfono") || low.includes("pedidos")) return true;
  if (low.includes("entrega gratis") || low.includes("cargotrans") || low.includes("envíos a todo") || low.includes("entregas personales") || low.includes("puntos céntricos") || low.includes("entregas y envíos")) return true;
  if (low.includes("30 días de garantía") || low.includes("garantía:") || low.includes("garantía directa") || low.includes("garantía & respaldo") || low.includes("cobertura oficial")) return true;
  if (low.includes("características principales") || low.includes("lo que incluye y") || low.includes("the wired club")) return true;
  if (low.includes("especificaciones técnicas") || low.includes("especificaciones:") || low.includes("¿qué incluye") || low.includes("contenido del paquete") || low.includes("paquete incluye")) return true;
  if (/^(¡?olvídate|¡?dile adiós|¡?despídete|bienvenido|disfruta de|excelente para|este paquete especial)/i.test(low)) return true;
  if (/manual de usuario|manual de fábrica|manual del usuario/i.test(low)) return true;
  return false;
}

function pickComboEmojiBg(txt) {
  const t = String(txt || "").toLowerCase();
  if (/viento|soplador|turbo|aire|fan|ventilad/.test(t)) return "🌪️";
  if (/dpi|sensor|polling|anti-ghosting|precisi[oó]n|e-?sports/.test(t)) return "🎯";
  if (/teclado|teclas|switch|mec[aá]nic|membrana/.test(t)) return "⌨️";
  if (/compacto|tama[ñn]o|medidas|dimensi|ultraport[aá]til|\bcm\b|\bmm\b/.test(t)) return "📐";
  if (/rgb|led|luz|iluminaci[oó]n|chroma|arco[ií]ris/.test(t)) return "🌈";
  if (/watt|potencia|carga|pd|qc|hz|velocidad/.test(t)) return "⚡";
  if (/bater|mah|autonom/.test(t)) return "🔋";
  if (/usb|cable|type-c|inal[aá]mbric|bluetooth|wifi|plug/.test(t)) return "🔌";
  if (/ergon[oó]m|agarre|diseño|port[aá]til|trenzad/.test(t)) return "🖐️";
  if (/laptop|pc|consola|celular|iphone|samsung|windows|android|compatible/.test(t)) return "💻";
  if (/protecci[oó]n|garant|seguridad|resistente|ign[ií]fuga/.test(t)) return "🛡️";
  return "⚡";
}

function condenseComboBulletSentenceBg(rawLine) {
  let clean = String(rawLine || "")
    .replace(/^[•\-\*–—●▪▫‣◦▸►]\s*(?:🚀\s*)?/g, "")
    .replace(/^\d+[\.\)]\s*/, "")
    .replace(/¡(?:[dD]ile adiós|[oO]lvídate|[dD]espídete|adiós)[^!]+!\s*/gi, "")
    .replace(/\bVelocidad de Transferencia\s+Blazing Fast\b/gi, "Alta Velocidad")
    .replace(/\bBlazing Fast\b/gi, "Alta Velocidad")
    .replace(/\bExpansión Masiva de\s*/gi, "")
    .replace(/¡([^!]+)!/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length < 5) return "";

  // Conservar oraciones completas en viñetas largas sin cortar palabras ni usar "..."
  const sentences = clean
    .replace(/([.!?])(\s+)(?=[A-ZÁÉÍÓÚÑ])/g, "$1\n")
    .split("\n")
    .map(s => s.trim())
    .filter(Boolean);
  if (sentences.length > 1) {
    clean = (sentences[0].length < 40 && (sentences[0].length + 1 + sentences[1].length) <= 115)
      ? `${sentences[0]} ${sentences[1]}`
      : sentences[0];
  }

  if (clean.length > 120) {
    clean = clean.replace(/,?\s+(?:ideal|perfecto|diseñado|pensado)\s+para\s+(?:que\s+)?(?:disfrutes|eleves|lleves|aproveches|obtener)\b[^.]*(\.?)$/i, "$1").trim();
  }
  return clean;
}

function stripLeadingEmojisBg(str = "") {
  return String(str || "")
    .replace(/^(?:\p{Extended_Pictographic}|\uFE0F|\u200D|\u20E3|\s)+/u, "")
    .trim();
}

function formatComboBulletsListBg(rawLines = [], maxBullets = 4) {
  const out = [];
  const seen = new Set();
  const EMOJI_START_RE = /^(\u00a9|\u00ae|[\u2100-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/;

  for (const raw of rawLines) {
    if (isComboNoiseLineBg(raw)) continue;
    const clean = condenseComboBulletSentenceBg(raw);
    if (clean.length < 5 || /\.{3}\s*$|…\s*$/.test(clean)) continue;
    const key = clean.replace(EMOJI_START_RE, "").toLowerCase().trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(EMOJI_START_RE.test(clean) ? clean : `${pickComboEmojiBg(clean)} ${clean}`);
    if (out.length >= maxBullets) break;
  }
  return out;
}

function cleanComboItemBulletsBg(rawDesc = "", maxBullets = 4) {
  let lines = String(rawDesc || "")
    .split("\n")
    .map(l => l.trim())
    .filter(l => l && !isComboNoiseLineBg(l));

  if (lines.length === 1) {
    const splitParagraph = lines[0]
      .replace(/\s+(?=[•▸►]\s*\S)/g, "\n")
      .replace(/\.(\s+)(?=[A-ZÁÉÍÓÚÑ0-9•])/g, ".\n")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean);
    if (splitParagraph.length > 1) lines = splitParagraph;
  }

  const isFeatureLine = (l) => /^[•\-\*–—●▪▫‣◦▸►]|^(\u00a9|\u00ae|[\u2100-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/.test(l) || /^[^:]{3,45}:\s+\S/.test(l);
  if (lines.length > 2 && lines.filter(isFeatureLine).length >= 2 && !isFeatureLine(lines[0])) {
    lines = lines.slice(1);
  }

  return formatComboBulletsListBg(lines, maxBullets);
}

function isValidComboCopyWithoutTruncationBg(text, comboItems = []) {
  if (!text || typeof text !== "string") return false;
  const low = text.toLowerCase();
  const hasComparison = low.includes("comparativa") || (low.includes("separado") && low.includes("combo"));
  const hasIndividualPrices = (text.match(/(?:C\$|\$)\s*\d+/g) || []).length >= (comboItems.length + 1);
  const lines = text.split("\n");
  const hasTruncatedBullets = lines.some(l => /(?:\.{3}|…)\s*$/.test(l.trim()));
  const hasDoubleBulletEmoji = lines.some(l => /^\s*•\s*(?:\p{Extended_Pictographic})/u.test(l));
  return hasComparison && hasIndividualPrices && !hasTruncatedBullets && !hasDoubleBulletEmoji;
}

function buildComboMarketplaceDescription({ title = "", comboItems = [], priceUsd = 0, priceNio = 0, aiBulletsByItem = null }) {
  const NUMBER_EMOJIS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣"];
  const maxBulletsPerItem = comboItems.length >= 3 ? 3 : 4;

  let sumUsd = 0;
  let sumNio = 0;

  const sections = comboItems.map((it, idx) => {
    const numEmoji = NUMBER_EMOJIS[idx] || `${idx + 1}.`;
    const rawItemTitle = String(it?.title || it?.name || `Artículo ${idx + 1}`).trim();
    const itemTitle = stripLeadingEmojisBg(rawItemTitle) || rawItemTitle;
    const rawUsd = Number(
      it?.residualPriceUsd !== undefined && it?.residualPriceUsd !== null && it?.residualPriceUsd !== "" && Number(it.residualPriceUsd) > 0
        ? it.residualPriceUsd
        : (it?.priceUsd || 0)
    );
    const itemUsd = Number.isFinite(rawUsd) ? Number(rawUsd.toFixed(2)) : 0;
    const itemNio = (it?.residualPriceNio != null && Number(it.residualPriceNio) > 0)
      ? Math.round(Number(it.residualPriceNio))
      : Math.round(itemUsd * 37.0);
    sumUsd += itemUsd;
    sumNio += itemNio;

    const aiList = Array.isArray(aiBulletsByItem) && Array.isArray(aiBulletsByItem[idx])
      ? formatComboBulletsListBg(aiBulletsByItem[idx], maxBulletsPerItem)
      : [];
    const bullets = aiList.length > 0 ? aiList : cleanComboItemBulletsBg(it?.description || "", maxBulletsPerItem);

    const finalBullets = bullets.length > 0
      ? bullets.join("\n")
      : "✅ Artículo original verificado en tienda\n⚡ Alto desempeño y compatibilidad garantizada";
    const priceLine = itemUsd > 0
      ? `💵 Precio individual por separado: C$ ${itemNio.toLocaleString("en-US")} ($${itemUsd.toFixed(2)} USD)`
      : `💵 Incluido en el paquete`;

    return `${numEmoji} ${itemTitle}\n\n${finalBullets}\n\n${priceLine}`;
  });

  sumUsd = Number(sumUsd.toFixed(2));
  const comboNio = Number(priceNio) > 0 ? Math.round(Number(priceNio)) : Math.round((Number(priceUsd) || 0) * 37.0);
  const comboUsd = Number((Number(priceUsd) > 0 ? Number(priceUsd) : (comboNio / 37.0)).toFixed(2));
  const savingsNio = Math.max(0, sumNio - comboNio);
  const savingsUsd = Math.max(0, Number((sumUsd - comboUsd).toFixed(2)));
  const savingsPct = sumNio > 0 ? Math.round((savingsNio / sumNio) * 100) : 0;

  const compLines = [
    `• Precio individual acumulado: C$ ${sumNio.toLocaleString("en-US")} ($${sumUsd.toFixed(2)} USD)`,
    `• Precio especial en COMBO: C$ ${comboNio.toLocaleString("en-US")} ($${comboUsd.toFixed(2)} USD)`
  ];
  if (savingsNio > 0) {
    compLines.push("", `🔥 ¡Ahorras C$ ${savingsNio.toLocaleString("en-US")} ($${savingsUsd.toFixed(2)} USD · ${savingsPct}% OFF) llevando el combo completo!`);
  }

  return `📦 PACK COMBO ${comboItems.length} EN 1 — ${comboItems.length} ARTÍCULOS INCLUIDOS:

${sections.join("\n\n")}

💰 COMPARATIVA DE PRECIO:
${compLines.join("\n")}

🛡️ GARANTÍA & RESPALDO:
• Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
• Visita https://meltydeays-wired-club.vercel.app · Bono de Bienvenida: $5 USD en puntos (250 WP) al registrarte desde tu celular.
• Escanea el código QR en la última fotografía de esta publicación para ingresar directo a la tienda web.

📲 PEDIDOS Y ATENCIÓN DIRECTA:
• WhatsApp / Teléfono: 5843-8412
📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses`;
}

  if (request.action === "GENERATE_AI_DESCRIPTION" || request.action === "GENERATE_AI_TAGS") {
    (async () => {
      const { title = "", description = "", category = "", brand = "", endpoint = "", isCombo = false, comboItems = [], priceUsd = 0, priceNio = 0 } = request;
      const comboTitlesOnly = Array.isArray(comboItems) && comboItems.length > 0
        ? comboItems.map(it => it?.title || it?.name || "").filter(Boolean).join(" ")
        : "";
      const isComboListing = Boolean(isCombo && Array.isArray(comboItems) && comboItems.length >= 2);
      const productMeta = {
        title: `${title} ${comboTitlesOnly}`.trim(),
        description: isComboListing ? "" : description,
        category,
        brand
      };
      const comboStructuredDesc = isComboListing
        ? buildComboMarketplaceDescription({ title, comboItems, priceUsd, priceNio })
        : "";
      const stored = (await chrome.storage?.local?.get?.(["groqApiKey", "groqApiKeys", "aiCopyEndpoint"]).catch(() => ({}))) || {};
      const resolvedEndpoint = resolveAiCopyEndpoint(stored.aiCopyEndpoint, endpoint);
      const GROQ_KEYS = [
        ...(Array.isArray(stored.groqApiKeys) ? stored.groqApiKeys : []),
        ...(stored.groqApiKey ? String(stored.groqApiKey).split(/[\s,]+/) : [])
      ].map(k => String(k || "").trim()).filter(Boolean);

      let backendResult = null;
      // 1. Intentar primero a través del endpoint configurado (o endpoint oficial por defecto) sin exponer claves
      try {
        const backendRes = await fetch(resolvedEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "marketplace-listing", title, description, category, brand, isCombo: isComboListing, comboItems, priceUsd, priceNio })
        });
        if (backendRes.ok) {
          const bData = await backendRes.json();
          if (bData && (bData.marketDescription || bData.comboItemsBullets || bData.seoTags)) {
            const backendTags = sanitizeSeoTags(bData.seoTags, productMeta, 20);
            let comboBackendDesc = comboStructuredDesc;
            if (isComboListing) {
              if (Array.isArray(bData.comboItemsBullets) && bData.comboItemsBullets.length > 0) {
                comboBackendDesc = buildComboMarketplaceDescription({
                  title,
                  comboItems,
                  priceUsd,
                  priceNio,
                  aiBulletsByItem: bData.comboItemsBullets
                });
              } else if (isValidComboCopyWithoutTruncationBg(bData.marketDescription, comboItems)) {
                comboBackendDesc = bData.marketDescription;
              }
            }
            backendResult = {
              description: isComboListing ? comboBackendDesc : (bData.marketDescription || ""),
              title: bData.marketTitle || "",
              tags: backendTags,
              category: bData.categorySuggestion || ""
            };
            const hasEnoughTags = backendTags.length >= 5;
            const isBackendFallback = bData.tagSource === "fallback";
            const preferUserGroqKeys = GROQ_KEYS.length > 0 && isBackendFallback;
            if (!preferUserGroqKeys &&
                ((request.action === "GENERATE_AI_TAGS" && hasEnoughTags) ||
                (request.action === "GENERATE_AI_DESCRIPTION" && backendResult.description && (hasEnoughTags || GROQ_KEYS.length === 0)))) {
              sendResponse({
                success: true,
                description: backendResult.description,
                title: backendResult.title,
                tags: backendTags.length > 0 ? backendTags : buildLocalProductTags(productMeta),
                category: backendResult.category
              });
              return;
            }
          }
        }
      } catch (err) {
        console.warn("Fallo llamando endpoint seguro de copy, intentando con llaves configuradas:", err);
      }

      // 2. Fallback autónomo con Groq Cloud usando únicamente claves configuradas por el usuario en chrome.storage.local
      const systemPrompt = `Eres un redactor comercial técnico y conciso para Facebook Marketplace en Nicaragua (MeltyDeays · The Wired Club).
Tu objetivo es redactar publicaciones DIRECTAS, PROFESIONALES y COMPACTAS (MOBILE-FIRST), optimizadas para lectura ágil en teléfonos móviles sin saturar la pantalla.

REGLAS ESTRICTAS DE REDACCIÓN DIRECTA (ZERO-FLUFF & SIN RELLENO):
1. "marketTitle": Máximo 75 caracteres. Atractivo, incluye producto, marca/modelo, estado (Nuevo/Garantía). PROHIBIDO incluir precios en el título.
2. "marketDescription":
   - PROHIBIDO TERMINANTEMENTE mencionar precios o montos de dinero en el texto de la descripción.
   - CERO FRASES INFLADAS O RELLENO PUBLICITARIO: Prohibido usar frases vacías como "¡Olvídate de...!", "¡Dile adiós a...!", "Blazing Fast", "Expansión masiva", "Increíble", "Revolucionario", "El mejor del mercado". Ve directo a las especificaciones técnicas y utilidad práctica.
   - En productos de conectividad o almacenamiento, destacar que la sincronización de datos es fluida y sin demoras.
   - MÁXIMO 4 A 5 VIÑETAS en "⚡ CARACTERÍSTICAS PRINCIPALES:":
     • Cada viñeta debe ser CORTA (máximo 1 línea en celular, ~70-90 caracteres), directa y concreta.
     • Cada viñeta DEBE iniciar con su propio emoji temático contextual adecuado (🔌 puertos/cables, ⚡ velocidad/potencia, 🔋 energía/batería, 💻 compatibilidad, 📦 diseño/portabilidad, 🌪️ ventilación, etc.).
     • Prohibido repetir el mismo emoji en todas las líneas.
     • Prohibido listar cosas irrelevantes como "manual de usuario" o repetir secciones técnicas.
   - ESTRUCTURA COMPACTA Y DIRECTA (Máximo 15 a 18 líneas totales):
     [Icono contextual] [Nombre conciso del producto]

     ⚡ CARACTERÍSTICAS PRINCIPALES:
     • [Emoji] [Dato técnico directo 1]
     • [Emoji] [Dato técnico directo 2]
     • [Emoji] [Dato técnico directo 3]
     • [Emoji] [Dato técnico directo 4]
     • [Emoji] [Dato técnico directo 5 (opcional)]

     🛡️ GARANTÍA & RESPALDO:
     • Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

     🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
     • Visita https://meltydeays-wired-club.vercel.app · Bono de Bienvenida: $5 USD en puntos (250 WP) al registrarte desde tu celular.
     • Escanea el código QR en la última fotografía de esta publicación para ingresar directo a la tienda web.

     📲 PEDIDOS Y ATENCIÓN DIRECTA:
     • WhatsApp / Teléfono: 5843-8412
     • 📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses
3. "categorySuggestion": Categoría recomendada de Facebook Marketplace.
4. "seoTags": Arreglo de EXACTAMENTE 20 etiquetas (tags) en minúsculas para el campo nativo de Marketplace.
   - REGLA DE ORO DE ETIQUETAS: DEBEN SER 100% COHERENTES Y RELEVANTES AL PRODUCTO REAL.
   - PROHIBIDO TERMINANTEMENTE incluir términos de categorías no afines (ej: si es una base refrigeradora o hub, PROHIBIDO incluir "mando", "control", "bluetooth", "auriculares", "teclado").
   - Las 20 etiquetas deben cubrir: tipo de producto, sinónimos populares de búsqueda, modelo, marca, compatibilidad directa, ciudad ("juigalpa", "managua", "nicaragua") y estado ("nuevo en caja").
   - Formato: Minúsculas, sin '#', sin comas, máximo 3 palabras por tag.

Responde ÚNICAMENTE un objeto JSON válido con las claves: "marketTitle", "marketDescription", "categorySuggestion", "seoTags".`;

      const comboBulletsPerItemBg = isComboListing && comboItems.length >= 3 ? 3 : 4;
      const activeSystemPrompt = isComboListing ? `Eres un redactor comercial técnico y conciso para Facebook Marketplace en Nicaragua (MeltyDeays · The Wired Club).
Tu tarea es generar título, categoría, 20 etiquetas SEO y viñetas clave POR SEPARADO de cada producto de un COMBO (${comboItems.length} productos), optimizadas para lectura rápida en móvil.

REGLAS ESTRICTAS:
1. "marketTitle": Máximo 75 caracteres. Claro, atractivo y sin precios.
2. "comboItemsBullets": Arreglo de EXACTAMENTE ${comboItems.length} arreglos (uno por cada producto del combo, en el mismo orden).
   - Cada producto debe tener de 3 a ${comboBulletsPerItemBg} viñetas con sus mejores datos clave técnicos/funcionales (NUNCA mezcles datos de un producto en otro).
   - Cada viñeta debe ser una FRASE COMPLETA, RÁPIDA Y ESCANEABLE (~45 a 85 caracteres, máx. 1 línea), iniciando con 1 emoji contextual adecuado (📐, ⌨️, 🎯, ⚡, 🖐️, 🌈, 🔋, 🔌, 💻, etc.).
   - PROHIBIDO cortar palabras o frases, PROHIBIDO terminar con "..." o "etc.", PROHIBIDO relleno publicitario y PROHIBIDO mencionar precios, WhatsApp, envíos o garantía en las viñetas.
3. "categorySuggestion": Categoría recomendada de Facebook Marketplace.
4. "seoTags": EXACTAMENTE 20 búsquedas reales de compradores en Nicaragua en minúsculas, 100% específicas de los artículos del combo (marca, modelo, tipo exacto de cada producto incluido y ciudad). PROHIBIDO inventar categorías que NO pertenecen al combo (si es cargador y cable, PROHIBIDO "hub", "setup gamer", "power bank" o "laptop"). Máx. 3 palabras por tag, sin '#' ni comas.

Responde ÚNICAMENTE un objeto JSON válido con las claves: "marketTitle", "comboItemsBullets", "categorySuggestion", "seoTags".` : systemPrompt;

      const userPrompt = isComboListing
        ? `Combo (${comboItems.length} productos): ${title}\n\nProductos incluidos:\n${comboItems.map((it, idx) => `Producto ${idx + 1}: ${it?.title || it?.name || `Artículo ${idx + 1}`}\nDetalles: ${it?.description || "Sin detalles"}`).join("\n\n")}`
        : `Producto: ${title}${category ? `\nCategoría: ${category}` : ""}${brand ? `\nMarca: ${brand}` : ""}\nDetalles técnicos: ${description}`;

      for (const apiKey of GROQ_KEYS) {
        for (const model of ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"]) {
          try {
            const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${apiKey}`
              },
              body: JSON.stringify({
                model,
                temperature: 0.3,
                max_tokens: 900,
                response_format: { type: "json_object" },
                messages: [
                  { role: "system", content: activeSystemPrompt },
                  { role: "user", content: userPrompt }
                ]
              })
            });
            if (res.ok) {
              const data = await res.json();
              const content = data.choices?.[0]?.message?.content;
              if (content) {
                const parsed = JSON.parse(content);
                if (parsed && (parsed.marketDescription || parsed.comboItemsBullets || parsed.seoTags)) {
                  const aiTags = sanitizeSeoTags(parsed.seoTags, productMeta, 20);
                  const finalComboDesc = isComboListing
                    ? buildComboMarketplaceDescription({
                        title,
                        comboItems,
                        priceUsd,
                        priceNio,
                        aiBulletsByItem: parsed.comboItemsBullets
                      })
                    : (parsed.marketDescription || backendResult?.description || "");
                  sendResponse({
                    success: true,
                    description: finalComboDesc,
                    title: parsed.marketTitle || backendResult?.title || "",
                    tags: aiTags.length > 0 ? aiTags : buildLocalProductTags(productMeta),
                    category: parsed.categorySuggestion || backendResult?.category || ""
                  });
                  return;
                }
              }
            }
          } catch (e) {
            console.warn("Rotación de clave/modelo Groq en background:", e);
          }
        }
      }

      // 3. Respaldo local basado en datos del producto cuando no haya API disponible
      const localTags = buildLocalProductTags(productMeta);
      sendResponse({
        success: true,
        description: isComboListing ? (backendResult?.description || comboStructuredDesc) : (backendResult?.description || ""),
        title: backendResult?.title || "",
        tags: backendResult?.tags?.length > 0 ? backendResult.tags : localTags,
        category: backendResult?.category || "",
        source: backendResult ? "backend_local_tags" : "local_fallback"
      });
    })();
    return true;
  }

  if (request.action === "CONFIRM_TAG_IN_MAIN_WORLD") {
    const tabId = sender.tab?.id;
    const tagText = typeof request.tag === "string" ? request.tag.trim() : "";
    const needsActivation = Boolean(request.needsActivation);
    if (!tabId || !tagText || !chrome.scripting?.executeScript) {
      sendResponse({ success: false, error: "MAIN world execution unavailable" });
      return true;
    }

    chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      args: [tagText, needsActivation],
      func: async (tag, shouldActivate) => {
        const isEditableEl = (el) => Boolean(
          el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable || el.getAttribute?.("contenteditable") === "true" || el.getAttribute?.("role") === "textbox")
        );
        const readVal = (el) => (el.isContentEditable || el.getAttribute?.("contenteditable") === "true")
          ? String(el.innerText || el.textContent || "")
          : String(el.value ?? "");

        const waitReactFlush = (ms = 90) => new Promise((resolve) => {
          const raf = typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : (cb) => setTimeout(cb, 16);
          raf(() => raf(() => setTimeout(resolve, ms)));
        });

        const normKey = (s) => String(s || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, " ")
          .trim();

        const findInput = () => {
          const marked = document.querySelector('[data-haibane-tag-input="1"]');
          if (isEditableEl(marked)) return marked;
          const active = document.activeElement;
          const isTagEl = (el) => {
            if (!isEditableEl(el)) return false;
            const aria = (el.getAttribute("aria-label") || "").toLowerCase();
            const ph = (el.getAttribute("placeholder") || "").toLowerCase();
            if (aria.includes("marca") || ph.includes("marca")) return false;
            return aria.includes("etiqueta") || aria.includes("product tag") || ph.includes("etiqueta") || ph.includes("product tag");
          };
          if (isTagEl(active)) return active;
          const direct = Array.from(document.querySelectorAll('input, textarea, div[contenteditable="true"], div[role="textbox"]')).find(isTagEl);
          if (direct) return direct;
          const lbl = Array.from(document.querySelectorAll("label, div, span, p")).find(el => {
            const t = (el.innerText || el.textContent || "").trim().toLowerCase();
            return (t === "etiquetas de productos" || t === "product tags" || t.startsWith("etiquetas de productos")) && el.children.length <= 2;
          });
          if (lbl) {
            const box = lbl.closest("label") || lbl.closest('div[role="none"]') || lbl.parentElement;
            const inp = box?.querySelector('input:not([type="hidden"]):not([type="file"]), textarea, div[contenteditable="true"], div[role="textbox"]');
            if (inp) return inp;
          }
          return isEditableEl(active) ? active : null;
        };

        const findContainer = (el) => {
          const markedBox = document.querySelector('[data-haibane-tag-container="1"]');
          if (markedBox && el && markedBox.contains(el)) return markedBox;
          let cur = el?.closest?.("label") || el?.parentElement || null;
          for (let d = 0; cur && d < 5; d++) {
            const tagName = String(cur.tagName || "").toUpperCase();
            if (tagName === "FORM" || tagName === "BODY" || cur.getAttribute?.("role") === "main") break;
            const txt = (cur.innerText || cur.textContent || "").toLowerCase();
            if (/(?:l[ií]mite|limit)\s*:\s*20/i.test(txt) && !txt.includes("descrip") && !txt.includes("título")) {
              return cur;
            }
            cur = cur.parentElement;
          }
          return el?.closest?.("label") || el?.parentElement || document.body;
        };

        const getChipElements = (container, el) => {
          if (!container) return [];
          const nodes = Array.from(container.querySelectorAll('[data-haibane-tag-chip], [data-tag-value], [role="listitem"], [role="option"], span, div'));
          const matched = [];
          for (const node of nodes) {
            if (!node || node === el || node.contains(el) || el.contains(node)) continue;
            if (node.tagName === "BUTTON" || node.getAttribute?.("role") === "button") continue;
            const btns = Array.from(node.querySelectorAll('button, [role="button"], [aria-label*="eliminar" i], [aria-label*="quitar" i], [aria-label*="remove" i], [aria-label*="delete" i], [aria-label*="cerrar" i], [aria-label*="close" i]'));
            const removeBtn = btns.find(b => {
              const al = (b.getAttribute?.("aria-label") || "").toLowerCase();
              return !/(informaci[oó]n|help|ayuda|info|agregar|a[nñ]adir|add)/i.test(al);
            });
            const hasChipAttr = node.getAttribute?.("data-haibane-tag-chip") !== null || node.getAttribute?.("data-tag-value") !== null || node.getAttribute?.("role") === "listitem" || node.getAttribute?.("role") === "option";
            if (!hasChipAttr && !(btns.length === 1 && removeBtn)) continue;
            const rawTxt = (node.getAttribute?.("data-tag-value") || node.innerText || node.textContent || "").trim();
            const k = normKey(rawTxt);
            if (!k || k.length < 2 || k === "etiquetas de productos" || k === "product tags" || k.startsWith("opcional") || k.startsWith("limite 20") || k.startsWith("limit 20")) continue;
            matched.push(node);
          }
          return matched.filter((n, idx) => !matched.some((o, oIdx) => oIdx !== idx && n.contains(o)));
        };

        const countChips = (container, el) => getChipElements(container, el).length;

        const hasChipForTag = (container, el, targetTag) => {
          const targetKey = normKey(targetTag);
          if (!targetKey) return false;
          return getChipElements(container, el).some(node => {
            const raw = (node.getAttribute?.("data-tag-value") || node.innerText || node.textContent || "").replace(/[\u00d7\u2715\u2716]/g, " ");
            return normKey(raw) === targetKey || normKey(raw).includes(targetKey);
          });
        };

        const setControlledText = (el, val) => {
          el.focus();
          const isCE = Boolean(el.isContentEditable || el.getAttribute?.("contenteditable") === "true");
          if (val === "") {
            if (isCE) {
              el.textContent = "";
            } else {
              try {
                el.select?.();
                document.execCommand?.("selectAll", false, null);
                document.execCommand?.("delete", false, null);
              } catch (_) {}
              const proto = Object.getPrototypeOf(el);
              const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set || Object.getOwnPropertyDescriptor(el, "value")?.set;
              if (el._valueTracker && typeof el._valueTracker.setValue === "function") {
                el._valueTracker.setValue("__clear__");
              }
              if (setter) setter.call(el, "");
              else el.value = "";
            }
            el.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: false, data: null, inputType: "deleteContentBackward" }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return;
          }

          if (readVal(el) !== "") {
            setControlledText(el, "");
          }

          if (isCE) {
            try {
              document.execCommand?.("insertText", false, val);
            } catch (_) {}
            if (readVal(el).trim() !== val) {
              el.textContent = val;
            }
          } else {
            let insertedByExec = false;
            try {
              el.focus();
              insertedByExec = Boolean(document.execCommand?.("insertText", false, val));
            } catch (_) {}
            if (!insertedByExec || readVal(el).trim() !== val) {
              const proto = Object.getPrototypeOf(el);
              const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set || Object.getOwnPropertyDescriptor(el, "value")?.set;
              if (el._valueTracker && typeof el._valueTracker.setValue === "function") {
                el._valueTracker.setValue("");
              }
              if (setter) setter.call(el, val);
              else el.value = val;
            }
          }
          el.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: false, data: val, inputType: "insertText" }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        };

        const dispatchEnterEvents = (el) => {
          const init = { key: "Enter", code: "Enter", keyCode: 13, which: 13, charCode: 13, bubbles: true, cancelable: true, composed: true };
          el.dispatchEvent(new KeyboardEvent("keydown", init));
          el.dispatchEvent(new KeyboardEvent("keypress", init));
          el.dispatchEvent(new KeyboardEvent("keyup", init));
        };

        const invokeReactEnterHandlers = (el, container) => {
          const init = { key: "Enter", code: "Enter", keyCode: 13, which: 13, charCode: 13, bubbles: true, cancelable: true, composed: true };
          let cur = el;
          for (let d = 0; cur && d < 6; d++) {
            const propsKey = Object.keys(cur).find(k => k.startsWith("__reactProps$"));
            const props = propsKey ? cur[propsKey] : null;
            if (props) {
              for (const fnName of ["onKeyDown", "onKeyPress", "onKeyUp"]) {
                if (typeof props[fnName] === "function") {
                  let prevented = false;
                  const typeMap = { onKeyDown: "keydown", onKeyPress: "keypress", onKeyUp: "keyup" };
                  const nativeEvt = new KeyboardEvent(typeMap[fnName], init);
                  props[fnName]({
                    ...init,
                    type: typeMap[fnName],
                    defaultPrevented: false,
                    isDefaultPrevented: () => prevented,
                    preventDefault: () => { prevented = true; },
                    stopPropagation: () => {},
                    persist: () => {},
                    target: el,
                    currentTarget: cur,
                    nativeEvent: nativeEvt
                  });
                }
              }
            }
            if (cur === container) break;
            cur = cur.parentElement;
          }
        };

        const findAddButton = (container, el) => {
          if (!container) return null;
          const chipEls = getChipElements(container, el);
          const buttons = Array.from(container.querySelectorAll('button, [role="button"]')).filter(btn => {
            if (!btn || btn === el || btn.disabled || btn.getAttribute("aria-disabled") === "true") return false;
            if (chipEls.some(ch => ch.contains(btn))) return false;
            const aria = (btn.getAttribute("aria-label") || "").toLowerCase();
            if (/(eliminar|quitar|remove|delete|cerrar|close|informaci[oó]n|help|ayuda|info)/i.test(aria)) return false;
            const rect = typeof btn.getBoundingClientRect === "function" ? btn.getBoundingClientRect() : null;
            if (rect && (rect.width === 0 || rect.height === 0)) return false;
            return true;
          });
          if (!buttons.length) return null;
          return buttons.find(btn => /(agregar|a[nñ]adir|add|crear|etiqueta|tag)/i.test(btn.getAttribute("aria-label") || ""))
            || buttons.find(btn => (btn.innerText || btn.textContent || "").trim() === "+")
            || buttons.find(btn => Boolean(btn.querySelector("svg, i")))
            || null;
        };

        const activateFieldInMainWorld = async (el, container) => {
          if (!el) return el;
          const prevActive = document.activeElement;
          if (prevActive && prevActive !== el && typeof prevActive.blur === "function") {
            try { prevActive.blur(); } catch (_) {}
          }
          try { el.scrollIntoView?.({ block: "center", behavior: "instant" }); } catch (_) {}

          const dispatchClickSeq = (target) => {
            if (!target) return;
            const r = typeof target.getBoundingClientRect === "function" ? target.getBoundingClientRect() : null;
            const cx = r && r.width > 0 ? Math.round(r.left + r.width / 2) : 0;
            const cy = r && r.height > 0 ? Math.round(r.top + r.height / 2) : 0;
            const mouseOpts = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: 0, buttons: 1 };
            try { target.dispatchEvent(new PointerEvent("pointerdown", { ...mouseOpts, pointerId: 1, pointerType: "mouse" })); } catch (_) {}
            try { target.dispatchEvent(new MouseEvent("mousedown", mouseOpts)); } catch (_) {}
            try { target.focus?.({ preventScroll: true }); } catch (_) { try { target.focus?.(); } catch (__) {} }
            try { target.dispatchEvent(new FocusEvent("focus", { bubbles: false })); } catch (_) {}
            try { target.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); } catch (_) {}
            try { target.dispatchEvent(new PointerEvent("pointerup", { ...mouseOpts, buttons: 0, pointerId: 1, pointerType: "mouse" })); } catch (_) {}
            try { target.dispatchEvent(new MouseEvent("mouseup", { ...mouseOpts, buttons: 0 })); } catch (_) {}
            try { target.click?.(); } catch (_) {}
          };

          const labelTarget = el.closest?.("label") || container || el.parentElement;
          if (labelTarget && labelTarget !== el) {
            dispatchClickSeq(labelTarget);
          }
          dispatchClickSeq(el);
          await waitReactFlush(160);

          const activeAfter = document.activeElement;
          if (isEditableEl(activeAfter) && (!container || container.contains(activeAfter))) {
            return activeAfter;
          }
          return el;
        };

        let el = findInput();
        if (!el) return { success: false, reason: "Input not found" };
        let container = findContainer(el);
        if (shouldActivate || document.activeElement !== el) {
          el = await activateFieldInMainWorld(el, container);
          container = findContainer(el) || container;
        }
        const beforeChips = countChips(container, el);
        const isChipAdded = () => {
          container = findContainer(el) || container;
          return countChips(container, el) > beforeChips || hasChipForTag(container, el, tag);
        };

        if (readVal(el).trim() !== "") {
          setControlledText(el, "");
          await waitReactFlush(40);
        }

        // 1. Escribir etiqueta + esperar flush de React 18 + Enter nativo
        setControlledText(el, tag);
        await waitReactFlush(90);
        if (readVal(el).trim() !== tag) {
          const proto = Object.getPrototypeOf(el);
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set || Object.getOwnPropertyDescriptor(el, "value")?.set;
          if (el._valueTracker && typeof el._valueTracker.setValue === "function") {
            el._valueTracker.setValue("");
          }
          if (setter && !el.isContentEditable) setter.call(el, tag);
          else if (el.isContentEditable) el.textContent = tag;
          else el.value = tag;
          el.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: false, data: tag, inputType: "insertText" }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          await waitReactFlush(90);
        }
        if (readVal(el).trim() === "") return { success: false, reason: "Input rejected value" };

        dispatchEnterEvents(el);
        await waitReactFlush(120);
        if (isChipAdded()) return { success: true, method: "enter", chipCount: countChips(container, el) };

        // 2. Respaldo: React synthetic __reactProps$ Enter sobre input/ancestros
        if (readVal(el).trim() !== tag) {
          setControlledText(el, tag);
          await waitReactFlush(90);
        }
        invokeReactEnterHandlers(el, container);
        await waitReactFlush(120);
        if (isChipAdded()) return { success: true, method: "react-enter", chipCount: countChips(container, el) };

        // 3. Respaldo: clic en botón circular '+' dentro del campo
        if (readVal(el).trim() !== tag) {
          setControlledText(el, tag);
          await waitReactFlush(90);
        }
        const addBtn = findAddButton(container, el);
        if (addBtn) {
          addBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
          addBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
          addBtn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
          addBtn.click();
          await waitReactFlush(120);
          if (isChipAdded()) return { success: true, method: "add-button", chipCount: countChips(container, el) };
        }

        const remainingValue = readVal(el);
        if (remainingValue.trim() !== "") {
          setControlledText(el, "");
        }
        return { success: false, remainingValue };
      }
    }).then(results => {
      sendResponse({ success: true, result: results?.[0]?.result });
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (request.action === "CHECK_AUTORELIST_NOW") {
    (async () => {
      if (!(await isExtensionEnabled())) {
        sendResponse({ success: false, error: "Extensión apagada. Enciéndela desde Haibane Sync." });
        return;
      }
      chrome.tabs.query({ url: "*://*.facebook.com/marketplace/*" })
        .then(tabs => {
          if (tabs.length === 0) {
            chrome.tabs.create({ url: "https://www.facebook.com/marketplace/you/selling" }, (newTab) => {
              if (chrome.runtime?.lastError || !newTab?.id) return;
              setTimeout(() => {
                chrome.tabs.sendMessage(newTab.id, { action: "RUN_AUTO_RELIST", maxDays: request.maxDays || 7 }).catch(() => {});
              }, 4000);
            });
            sendResponse({ success: true, message: "Abriendo Marketplace para auditar publicaciones caducadas..." });
          } else {
            for (const tab of tabs) {
              chrome.tabs.sendMessage(tab.id, { action: "RUN_AUTO_RELIST", maxDays: request.maxDays || 7 }).catch(() => {});
            }
            sendResponse({ success: true, message: "Ciclo de re-publicación enviado a pestaña activa." });
          }
        })
        .catch(err => sendResponse({ success: false, error: err.message }));
    })();
    return true;
  }

  if (request.action === "EXPORT_LISTINGS_TO_WEB") {
    const { listings, collection } = request;
    chrome.storage?.local?.get(["targetCollection"], (stored) => {
      const rawCol = collection || stored?.targetCollection || "rewards_catalog";
      const targetCol = rawCol === "dev_rewards_catalog" ? "dev_rewards_catalog" : "rewards_catalog";
      fetch(`https://meltydeays-wired-club.vercel.app/api/sync-facebook?collection=${encodeURIComponent(targetCol)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listings })
      })
        .then(res => res.json())
        .then(data => sendResponse({ success: data.success, data }))
        .catch(error => sendResponse({ success: false, error: error.message }));
    });
    return true;
  }

  if (request.action === "SAVE_STORE_DRAFT_TO_FIRESTORE") {
    (async () => {
      try {
        if (!(await isExtensionEnabled())) {
          sendResponse({ success: false, error: "Extensión apagada. Enciéndela para guardar borradores." });
          return;
        }
        const stored = await chrome.storage?.local?.get(["targetCollection", "haibaneSyncEnv", "aiCopyEndpoint", "recentStoreDrafts"]);
        const rawCol = request.collection || stored?.targetCollection || "rewards_catalog";
        const col = rawCol === "dev_rewards_catalog" ? "dev_rewards_catalog" : "rewards_catalog";
        const env = stored?.haibaneSyncEnv || (col.startsWith("dev_") ? "DEV" : "PROD");
        const productName = String(request.productName || request.rawProduct?.optionalProductName || request.rawProduct?.productName || "").trim();
        const rawExtrasList = Array.isArray(request.extras_lista)
          ? request.extras_lista.map(x => String(x || "").trim().replace(/\.+$/g, "").trim()).filter(Boolean)
          : (Array.isArray(request.rawProduct?.extrasList) ? request.rawProduct.extrasList : []);
        const seenExtras = new Set();
        const extrasList = [];
        for (const ext of rawExtrasList) {
          const clean = String(ext || "").trim().replace(/\.+$/g, "").trim();
          if (!clean) continue;
          const key = clean.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
          if (seenExtras.has(key)) continue;
          seenExtras.add(key);
          extrasList.push(clean);
          if (extrasList.length >= 25) break;
        }
        const draft = normalizeStoreDraftPayload({
          ...(request.rawProduct || {}),
          ...(productName ? { optionalProductName: productName } : {}),
          ...(extrasList.length > 0 ? { extrasList } : {})
        }, request.sourceUrl || "");
        if (extrasList.length > 0) draft.extrasList = extrasList;
        if (productName) draft.optionalProductName = productName;

        const scrapedTitle = cleanStoreTitle(request.rawProduct?.title || request.titulo || "", draft.draftSource);
        const effectiveTitle = productName || draft.title;
        const rawDescInput = String(request.descripcion_cruda || draft.rawDescription || scrapedTitle || effectiveTitle).trim();

        // Limpieza IA opcional de descripción; si falla o expira, conserva viñetas extraídas
        const aiEndpoint = (stored?.aiCopyEndpoint && /^https?:\/\//i.test(stored.aiCopyEndpoint))
          ? stored.aiCopyEndpoint
          : "https://meltydeays-wired-club.vercel.app/api/groq-copy";
        if ((rawDescInput && rawDescInput.length >= 10) || (effectiveTitle && effectiveTitle.length >= 6)) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 55000);
          try {
            const aiRes = await fetch(aiEndpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "clean-catalog-description",
                title: effectiveTitle,
                titulo: effectiveTitle,
                brand: draft.detectedBrand || draft.brand || "",
                variant: draft.variant || "",
                description: rawDescInput,
                descripcion_cruda: rawDescInput,
                extras_lista: extrasList,
                ...(productName ? { productName } : {}),
                ...(scrapedTitle && productName && scrapedTitle !== productName ? { scrapedTitle } : {})
              }),
              signal: controller.signal
            });
            if (aiRes.ok) {
              const aiData = await aiRes.json();
              const cleaned = aiData?.descripcion || aiData?.catalogDescription || aiData?.cleanedDescription || "";
              const cleanTitleOut = aiData?.titulo_limpio || aiData?.suggestedTitle || "";
              const rawTagsOut = Array.isArray(aiData?.etiquetas)
                ? aiData.etiquetas
                : (Array.isArray(aiData?.seoTags) ? aiData.seoTags : (Array.isArray(aiData?.tags) ? aiData.tags : []));
              const normalizedTags = rawTagsOut
                .map(t => normalizeSeoTag(t))
                .filter(Boolean)
                .slice(0, 10);
              if (normalizedTags.length > 0) {
                draft.seoTags = normalizedTags;
                draft.tags = normalizedTags;
              }
              // Solo sobrescribir specs/título si respondió un modelo IA real (no el fallback genérico)
              if (aiData?.aiProvider) {
                if (cleaned && cleaned.trim().length >= 20) {
                  draft.description = cleaned.trim().slice(0, 4000);
                }
                if (typeof cleanTitleOut === "string" && cleanTitleOut.trim().length >= 4) {
                  const nextTitle = cleanStoreTitle(cleanTitleOut.trim(), draft.draftSource);
                  if (nextTitle.length >= 4) draft.title = nextTitle;
                }
                if (typeof aiData.detectedBrand === "string" && aiData.detectedBrand.trim().length >= 2) {
                  const nextBrand = extractOfficialBrand([aiData.detectedBrand], draft.title);
                  if (nextBrand) {
                    draft.detectedBrand = nextBrand;
                    draft.brand = nextBrand;
                  }
                }
              }
            }
          } catch (_) {
            // Respaldo silencioso con texto extraído del DOM
          } finally {
            clearTimeout(timer);
          }
        }

        const saved = await saveStoreDraft(draft, col);
        const summary = {
          id: saved.id,
          title: saved.title,
          brand: saved.detectedBrand || saved.brand || "",
          detectedBrand: saved.detectedBrand || saved.brand || "",
          variant: saved.variant || "",
          rewardType: saved.rewardType || "PARTIAL_DISCOUNT",
          source: saved.draftSource,
          sourceLabel: getStoreLabel(saved.draftSource),
          sourceUrl: saved.sourceUrl,
          priceUsd: saved.priceUsd,
          priceNio: saved.priceNio,
          sourcePriceUsd: saved.sourcePriceUsd || 0,
          sourcePriceNio: saved.sourcePriceNio || 0,
          purchasePriceUsd: saved.purchasePriceUsd || 0,
          imageCount: saved.images.length,
          thumb: saved.imageUrl || "",
          env,
          collection: col,
          createdAt: saved.createdAt
        };
        const prev = Array.isArray(stored?.recentStoreDrafts) ? stored.recentStoreDrafts : [];
        const updatedRecent = [summary, ...prev.filter(item => item && item.id !== saved.id)].slice(0, 5);
        await chrome.storage?.local?.set?.({ recentStoreDrafts: updatedRecent });

        sendResponse({ success: true, draft: summary, recentDrafts: updatedRecent });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (request.action === "SAVE_STORE_COMBO_DRAFT_TO_FIRESTORE") {
    (async () => {
      try {
        if (!(await isExtensionEnabled())) {
          sendResponse({ success: false, error: "Extensión apagada. Enciéndela para crear combos." });
          return;
        }
        const rawItems = Array.isArray(request.items) ? request.items : [];
        if (rawItems.length < 2) {
          sendResponse({ success: false, error: "Agrega al menos 2 productos para crear un borrador COMBO." });
          return;
        }
        const stored = await chrome.storage?.local?.get(["targetCollection", "haibaneSyncEnv", "aiCopyEndpoint", "recentStoreDrafts"]);
        const rawCol = request.collection || stored?.targetCollection || "rewards_catalog";
        const col = rawCol === "dev_rewards_catalog" ? "dev_rewards_catalog" : "rewards_catalog";
        const env = stored?.haibaneSyncEnv || (col.startsWith("dev_") ? "DEV" : "PROD");

        const normalizedItems = rawItems.map((it, idx) => {
          const norm = normalizeStoreDraftPayload(it, it.sourceUrl || "", { id: it.id || `item-${idx + 1}` });
          return {
            id: norm.id,
            title: norm.title,
            description: norm.rawDescription || norm.description || "",
            imageUrl: norm.imageUrl || norm.images[0] || "",
            images: norm.images,
            priceUsd: norm.priceUsd,
            sourcePriceUsd: norm.sourcePriceUsd || 0,
            residualPriceUsd: norm.priceUsd,
            residualDiscountPct: 0,
            brand: norm.detectedBrand || norm.brand || "",
            variant: norm.variant || "",
            sourceUrl: norm.sourceUrl,
            draftSource: norm.draftSource
          };
        });

        const combinedImages = [...new Set(
          normalizedItems.flatMap(it => (Array.isArray(it.images) && it.images.length ? it.images : [it.imageUrl])).filter(Boolean)
        )].slice(0, 20);
        const defaultTitle = String(request.title || "").trim() || `Combo ${normalizedItems.map(it => it.title.split(" ").slice(0, 3).join(" ")).slice(0, 2).join(" + ")}`.slice(0, 120);

        const aiEndpoint = (stored?.aiCopyEndpoint && /^https?:\/\//i.test(stored.aiCopyEndpoint))
          ? stored.aiCopyEndpoint
          : "https://meltydeays-wired-club.vercel.app/api/groq-copy";
        let finalTitle = defaultTitle;
        let finalDescription = normalizedItems.map((it, idx) => `• Producto ${idx + 1}: ${it.title}`).join("\n");

        const itemsContext = normalizedItems
          .map((it, idx) => `PRODUCTO #${idx + 1}: ${it.title}${it.brand ? ` (${it.brand})` : ""}${it.variant ? ` [${it.variant}]` : ""}\nDESCRIPCIÓN: ${it.description || it.title}`)
          .join("\n\n");

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 55000);
        try {
          const aiRes = await fetch(aiEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "combine-combo-descriptions",
              title: defaultTitle,
              comboItems: normalizedItems.map(it => ({
                title: it.title,
                brand: it.brand,
                variant: it.variant,
                description: it.description
              })),
              description: itemsContext
            }),
            signal: controller.signal
          });
          if (aiRes.ok) {
            const aiData = await aiRes.json();
            if (typeof aiData?.combinedDescription === "string" && aiData.combinedDescription.trim().length > 20) {
              finalDescription = aiData.combinedDescription.trim().slice(0, 4000);
            }
            if (!request.title && aiData?.aiProvider && typeof aiData?.suggestedComboTitle === "string" && aiData.suggestedComboTitle.trim().length >= 4) {
              finalTitle = cleanStoreTitle(aiData.suggestedComboTitle.trim()) || finalTitle;
            }
          }
        } catch (_) {
          // Respaldo con descripción básica combinada
        } finally {
          clearTimeout(timer);
        }

        const sumSourceUsd = Number(normalizedItems.reduce((acc, it) => acc + (Number(it.sourcePriceUsd) || 0), 0).toFixed(2));
        const explicitPromoUsd = Number(request.promoPriceUsd) > 0 ? Number(Number(request.promoPriceUsd).toFixed(2)) : 0;
        const primarySourceUrl = normalizedItems.find(it => it.sourceUrl)?.sourceUrl || "";
        const comboDraft = normalizeStoreDraftPayload(
          {
            title: finalTitle,
            brand: normalizedItems.map(it => it.brand).find(Boolean) || "",
            priceAmount: sumSourceUsd,
            priceCurrency: "USD",
            salePriceUsd: explicitPromoUsd,
            images: combinedImages,
            rawDescription: finalDescription,
            rewardType: "COMBO",
            comboData: {
              promoPriceUsd: explicitPromoUsd,
              maxDiscountPct: 0,
              items: normalizedItems
            }
          },
          primarySourceUrl
        );
        comboDraft.description = finalDescription;
        comboDraft.rawDescription = itemsContext.slice(0, 4000);

        const saved = await saveStoreDraft(comboDraft, col);
        const summary = {
          id: saved.id,
          title: saved.title,
          brand: saved.detectedBrand || saved.brand || "",
          rewardType: "COMBO",
          isCombo: true,
          itemCount: normalizedItems.length,
          source: saved.draftSource,
          sourceLabel: `Combo (${normalizedItems.length})`,
          sourceUrl: saved.sourceUrl,
          priceUsd: saved.priceUsd,
          priceNio: saved.priceNio,
          sourcePriceUsd: saved.sourcePriceUsd || 0,
          sourcePriceNio: saved.sourcePriceNio || 0,
          purchasePriceUsd: saved.purchasePriceUsd || 0,
          imageCount: saved.images.length,
          thumb: saved.imageUrl || "",
          env,
          collection: col,
          createdAt: saved.createdAt
        };
        const prev = Array.isArray(stored?.recentStoreDrafts) ? stored.recentStoreDrafts : [];
        const updatedRecent = [summary, ...prev.filter(item => item && item.id !== saved.id)].slice(0, 5);
        await chrome.storage?.local?.set?.({ recentStoreDrafts: updatedRecent });

        sendResponse({ success: true, draft: summary, recentDrafts: updatedRecent });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (request.action === "EXECUTE_CONFIRM_DELETE_IN_MAIN_WORLD") {
    const tabId = sender.tab?.id;
    if (!tabId) {
      sendResponse({ success: false, error: "No sender tab id" });
      return true;
    }

    chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: () => {
        const dialogs = Array.from(document.querySelectorAll('div[role="dialog"], [role="dialog"], [aria-modal="true"]'));
        const dialog = dialogs.slice().reverse().find(d => {
          const txt = (d.innerText || d.textContent || "").toLowerCase();
          return (txt.includes("eliminar") || txt.includes("delete") || txt.includes("vendiste este art") || txt.includes("prefiero no responder") || txt.includes("did you sell") || txt.includes("rather not answer") || txt.includes("prefer not to answer")) &&
                 !txt.includes("publicar en más lugares") &&
                 !txt.includes("publicar en mas lugares") &&
                 !d.closest?.("#haibane-floating-widget") &&
                 d.id !== "haibane-floating-widget";
        });
        if (!dialog) return { success: false, reason: "No delete confirmation dialog found" };

        const allBtns = Array.from(dialog.querySelectorAll('div[role="button"], button, [role="button"], a'));
        const isSafeConfirmCandidate = (b) => {
          if (!b || b.disabled === true) return false;
          const ariaDisabled = String(b.getAttribute?.("aria-disabled") || "").trim().toLowerCase();
          if (ariaDisabled === "true") return false;
          const disabledAttr = b.getAttribute?.("disabled");
          if (disabledAttr !== null && disabledAttr !== undefined && String(disabledAttr).toLowerCase() !== "false") return false;
          const tabIdx = String(b.getAttribute?.("tabindex") ?? "").trim();
          if (tabIdx === "-1") return false;
          if (b.closest?.('[aria-disabled="true"], [disabled]')) return false;
          if (b.style) {
            if (b.style.pointerEvents === "none" || b.style.display === "none" || b.style.visibility === "hidden" || b.style.cursor === "not-allowed") return false;
            const op = parseFloat(b.style.opacity);
            if (Number.isFinite(op) && op < 0.65) return false;
          }
          if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
            try {
              const cs = window.getComputedStyle(b);
              if (cs) {
                if (cs.pointerEvents === "none" || cs.display === "none" || cs.visibility === "hidden" || cs.cursor === "not-allowed") return false;
                const op = parseFloat(cs.opacity);
                if (Number.isFinite(op) && op < 0.65) return false;
              }
            } catch (_) {}
          }
          const tag = String(b.tagName || "").toUpperCase();
          const href = String(b.getAttribute?.("href") || "").toLowerCase();
          if (tag === "A" && href) return false;
          if (/\/marketplace\/edit|listing_id=|\/marketplace\/item/i.test(href)) return false;
          if (b.closest?.("a[href]")) return false;
          return true;
        };

        const triggerElementInMainWorld = (btn) => {
          const rect = btn.getBoundingClientRect();
          const cx = Math.floor(rect.left + rect.width / 2);
          const cy = Math.floor(rect.top + rect.height / 2);

          let reactTriggered = false;
          try {
            const candidateNodes = [btn, ...Array.from(btn.querySelectorAll('*')), btn.parentElement, btn.parentElement?.parentElement].filter(Boolean);
            for (const node of candidateNodes) {
              if (reactTriggered) break;
              const propsKey = Object.keys(node).find(k => k.startsWith('__reactProps$'));
              if (propsKey && node[propsKey]) {
                const p = node[propsKey];
                const syntheticEvt = {
                  bubbles: true,
                  cancelable: true,
                  defaultPrevented: false,
                  preventDefault: () => {},
                  stopPropagation: () => {},
                  target: node,
                  currentTarget: node,
                  nativeEvent: new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy })
                };
                if (typeof p.onClick === 'function') {
                  p.onClick(syntheticEvt);
                  reactTriggered = true;
                  break;
                }
                if (typeof p.onPress === 'function') {
                  p.onPress(syntheticEvt);
                  reactTriggered = true;
                  break;
                }
              }

              const fiberKey = Object.keys(node).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
              if (fiberKey && node[fiberKey]) {
                let cur = node[fiberKey];
                let depth = 0;
                while (cur && depth < 15 && !reactTriggered) {
                  const mp = cur.memoizedProps;
                  if (mp) {
                    const syntheticEvt = {
                      bubbles: true,
                      cancelable: true,
                      defaultPrevented: false,
                      preventDefault: () => {},
                      stopPropagation: () => {},
                      target: node,
                      currentTarget: node,
                      nativeEvent: new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy })
                    };
                    if (typeof mp.onPress === 'function') {
                      mp.onPress(syntheticEvt);
                      reactTriggered = true;
                      break;
                    }
                    if (typeof mp.onClick === 'function') {
                      mp.onClick(syntheticEvt);
                      reactTriggered = true;
                      break;
                    }
                  }
                  cur = cur.return;
                  depth++;
                }
              }
            }
          } catch (rErr) {
            console.warn("Haibane: Error en react trigger:", rErr);
          }

          if (!reactTriggered) {
            try {
              if (rect.width > 0 && rect.height > 0) {
                const rawHit = (cx > 0 && cy > 0) ? (document.elementFromPoint(cx, cy) || btn) : btn;
                const hitEl = (rawHit === btn || btn.contains(rawHit)) ? rawHit : btn;

                const pointerOpts = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, pointerId: 1, pointerType: 'mouse', isPrimary: true };
                const mouseOpts = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: 0 };

                hitEl.dispatchEvent(new PointerEvent('pointerover', pointerOpts));
                hitEl.dispatchEvent(new PointerEvent('pointerdown', { ...pointerOpts, buttons: 1 }));
                hitEl.dispatchEvent(new MouseEvent('mouseover', mouseOpts));
                hitEl.dispatchEvent(new MouseEvent('mousedown', { ...mouseOpts, buttons: 1 }));
                hitEl.dispatchEvent(new PointerEvent('pointerup', { ...pointerOpts, buttons: 0 }));
                hitEl.dispatchEvent(new MouseEvent('mouseup', { ...mouseOpts, buttons: 0 }));
                if (typeof hitEl.click === 'function') hitEl.click();
                else if (typeof btn.click === 'function') btn.click();
              } else {
                btn.click();
              }
            } catch (_) {}
          }

          return { reactTriggered, label: btn.innerText || btn.getAttribute("aria-label") };
        };

        const dialogLower = (dialog.innerText || dialog.textContent || "").toLowerCase();
        const isSurveyDialog =
          dialogLower.includes("vendiste este art") ||
          dialogLower.includes("prefiero no responder") ||
          dialogLower.includes("did you sell") ||
          dialogLower.includes("rather not answer") ||
          dialogLower.includes("prefer not to answer");

        if (isSurveyDialog) {
          const optCandidates = Array.from(dialog.querySelectorAll('div[role="radio"], input[type="radio"], label, div[role="button"], span'));
          const preferOpt = optCandidates.find(el => {
            const inner = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
            const aria = (el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().toLowerCase();
            return inner === "prefiero no responder" || aria === "prefiero no responder" ||
                   inner === "rather not answer" || aria === "rather not answer" ||
                   inner === "prefer not to answer" || aria === "prefer not to answer";
          });
          const isOptionAlreadySelected = (el) => {
            if (!el) return false;
            const ariaChecked = String(el.getAttribute?.("aria-checked") || "").trim().toLowerCase();
            const ariaSelected = String(el.getAttribute?.("aria-selected") || "").trim().toLowerCase();
            if (ariaChecked === "true" || ariaSelected === "true" || el.checked === true) return true;
            const nestedRadio = el.querySelector?.('input[type="radio"], [role="radio"]');
            if (nestedRadio && (nestedRadio.checked === true || String(nestedRadio.getAttribute?.("aria-checked") || "").trim().toLowerCase() === "true")) {
              return true;
            }
            return false;
          };
          if (preferOpt) {
            const optionTarget = preferOpt.closest?.('div[role="radio"], label, div[role="button"]') || preferOpt;
            if (!isOptionAlreadySelected(optionTarget) && !isOptionAlreadySelected(preferOpt)) {
              triggerElementInMainWorld(optionTarget);
            }
          }

          const findSurveyNext = () => {
            const btns = Array.from(dialog.querySelectorAll('div[role="button"], button, [role="button"]'));
            return btns.find(b => {
              if (!isSafeConfirmCandidate(b)) return false;
              const inner = (b.innerText || b.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
              const aria = (b.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().toLowerCase();
              if (inner.includes("cancelar") || aria.includes("cancelar") || inner.includes("cerrar") || aria.includes("cerrar") || inner.includes("editar") || inner.includes("publicar en")) return false;
              return inner === "siguiente" || aria === "siguiente" || inner === "next" || aria === "next" || inner === "enviar" || aria === "enviar" || inner === "listo" || aria === "listo";
            });
          };

          return new Promise((resolve) => {
            setTimeout(() => {
              const nextBtn = findSurveyNext();
              if (!nextBtn) {
                resolve({ success: Boolean(preferOpt), surveyHandled: true, nextClicked: false, reason: "Next button not found or still disabled" });
                return;
              }
              const res = triggerElementInMainWorld(nextBtn);
              resolve({ success: true, surveyHandled: true, nextClicked: true, ...res });
            }, 250);
          });
        }

        // 1. Coincidencia exacta de texto: "eliminar" o "delete"
        let btn = allBtns.find(b => {
          if (!isSafeConfirmCandidate(b)) return false;
          const inner = (b.innerText || b.textContent || "").trim().toLowerCase();
          const aria = (b.getAttribute("aria-label") || "").trim().toLowerCase();
          if (inner.includes("cancelar") || aria.includes("cancelar") || inner.includes("cerrar") || aria.includes("cerrar")) return false;
          return inner === "eliminar" || aria === "eliminar" || inner === "delete" || aria === "delete";
        });

        // 2. Si no es exacto, buscar que termine en "eliminar" o "eliminar definitivamente"
        if (!btn) {
          btn = allBtns.find(b => {
            if (!isSafeConfirmCandidate(b)) return false;
            const inner = (b.innerText || b.textContent || "").trim().toLowerCase();
            const aria = (b.getAttribute("aria-label") || "").trim().toLowerCase();
            if (inner.includes("cancelar") || aria.includes("cancelar") || inner.includes("cerrar") || aria.includes("cerrar") || inner.includes("publicaci")) return false;
            return inner.endsWith("eliminar") || inner.includes("eliminar definitivamente");
          });
        }

        // 3. Fallback: El último botón del diálogo que no sea Cancelar ni Cerrar ni Editar/Publicar ni enlace
        if (!btn) {
          const candidates = allBtns.filter(b => {
            if (!isSafeConfirmCandidate(b)) return false;
            const inner = (b.innerText || b.textContent || "").trim().toLowerCase();
            const aria = (b.getAttribute("aria-label") || "").trim().toLowerCase();
            return !inner.includes("cancelar") && !aria.includes("cancelar") &&
                   !inner.includes("cerrar") && !aria.includes("cerrar") &&
                   !inner.includes("publicaci") && !inner.includes("editar") && !aria.includes("editar") &&
                   !/\bedit\b/i.test(inner) && !/\bedit\b/i.test(aria) &&
                   !inner.includes("publicar en más") && !aria.includes("publicar en más") &&
                   !inner.includes("publicar en mas") && !aria.includes("publicar en mas") &&
                   !inner.includes("más información") && !inner.includes("mas informacion") &&
                   (inner.length > 0 || aria.length > 0);
          });
          if (candidates.length > 0) btn = candidates[candidates.length - 1];
        }

        if (!btn) return { success: false, reason: "Confirm button not found" };

        const trig = triggerElementInMainWorld(btn);
        return { success: true, ...trig };
      }
    }).then(results => {
      sendResponse({ success: true, result: results?.[0]?.result });
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }
});
