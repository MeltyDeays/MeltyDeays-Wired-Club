/* Service Worker en segundo plano (Manifest V3) */
import { getWebProducts, getProductById, linkProductToFacebook, updateProductPriceFromFacebook, markProductSoldFromFacebook, reactivateProductInFirestore, upgradeImageUrlToMasterHd } from "./firebase-api.js";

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
    const { productId, fbListingId, fbUrl, collection } = request;
    chrome.storage?.local?.get(["targetCollection", "pendingTwinLinks"], (stored) => {
      const col = collection || stored?.targetCollection || "rewards_catalog";
      linkProductToFacebook(productId, fbListingId, fbUrl, col)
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
    const { productId, newPrice, newPriceUsd, newPriceNio, fbListingId, maxDiscountPct, collection } = request;
    const finalUsd = newPriceUsd !== undefined ? newPriceUsd : newPrice;
    const finalNio = newPriceNio !== undefined ? newPriceNio : Math.round(Number(finalUsd) * 37.0);
    const finalPct = maxDiscountPct !== undefined ? maxDiscountPct : 10;
    chrome.storage?.local?.get(["targetCollection"], (stored) => {
      const col = collection || stored?.targetCollection || "rewards_catalog";
      updateProductPriceFromFacebook(productId, finalUsd, finalNio, fbListingId, finalPct, col)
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
    fetch(upgradedUrl)
      .catch(() => fetch(request.url))
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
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

  if (request.action === "GENERATE_AI_DESCRIPTION" || request.action === "GENERATE_AI_TAGS") {
    (async () => {
      const { title = "", description = "" } = request;
      // 1. Intentar primero a través de la API oficial backend sin exponer claves
      try {
        const backendRes = await fetch("https://meltydeays-wired-club.vercel.app/api/groq-copy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "marketplace-listing", title, description })
        });
        if (backendRes.ok) {
          const bData = await backendRes.json();
          if (bData && (bData.marketDescription || bData.seoTags)) {
            sendResponse({
              success: true,
              description: bData.marketDescription || "",
              title: bData.marketTitle || "",
              tags: Array.isArray(bData.seoTags) ? bData.seoTags : [],
              category: bData.categorySuggestion || ""
            });
            return;
          }
        }
      } catch (err) {
        console.warn("Fallo llamando endpoint seguro de copy, intentando con llaves configuradas:", err);
      }

      // 2. Fallback local / autónomo con Groq Cloud usando claves configuradas en chrome.storage.local
      const stored = await chrome.storage.local.get(["groqApiKey", "groqApiKeys"]);
      const GROQ_KEYS = [
        ...(Array.isArray(stored.groqApiKeys) ? stored.groqApiKeys : []),
        ...(stored.groqApiKey ? [stored.groqApiKey] : [])
      ].filter(Boolean);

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

      for (const apiKey of GROQ_KEYS) {
        for (const model of ["qwen/qwen3.8-27b", "openai/gpt-oss-120b"]) {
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
                max_tokens: 800,
                response_format: { type: "json_object" },
                messages: [
                  { role: "system", content: systemPrompt },
                  { role: "user", content: `Producto: ${title}\nDetalles técnicos: ${description}` }
                ]
              })
            });
            if (res.ok) {
              const data = await res.json();
              const content = data.choices?.[0]?.message?.content;
              if (content) {
                const parsed = JSON.parse(content);
                if (parsed && (parsed.marketDescription || parsed.seoTags)) {
                  sendResponse({
                    success: true,
                    description: parsed.marketDescription || "",
                    title: parsed.marketTitle || "",
                    tags: Array.isArray(parsed.seoTags) ? parsed.seoTags : [],
                    category: parsed.categorySuggestion || ""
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

      sendResponse({ success: false, error: "Fallo en IA" });
    })();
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
    const { listings } = request;
    fetch("https://meltydeays-wired-club.vercel.app/api/sync-facebook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listings })
    })
      .then(res => res.json())
      .then(data => sendResponse({ success: data.success, data }))
      .catch(error => sendResponse({ success: false, error: error.message }));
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
