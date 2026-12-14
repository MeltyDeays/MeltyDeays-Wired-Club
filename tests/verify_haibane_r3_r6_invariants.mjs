import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.cwd();
const csPath = path.join(root, "extensions/marketplace-sync/content-script.js");
const csSrc = fs.readFileSync(csPath, "utf8");

assert.ok(!/^\s*export\s+/m.test(csSrc), "content-script.js must remain a classic MV3 script without export");

const ctx = {
  window: { location: { href: "" }, addEventListener: () => {} },
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
  chrome: {},
  console: { log: () => {}, warn: () => {}, error: () => {} },
  Math, Date, Set, Map, Array, RegExp, URLSearchParams,
  setTimeout, clearTimeout, setInterval, clearInterval
};
ctx.globalThis = ctx;
vm.runInNewContext(csSrc, ctx, { filename: "content-script.js" });

const H = ctx.__haibaneHelpers;
assert.ok(H, "__haibaneHelpers should be exposed on globalThis");

// 1. R3: Drag vs Click threshold (> 5 px) & Viewport Clamping
assert.equal(H.isDragMovement(3, 4), false);
assert.equal(H.isDragMovement(6, 0), true);
const clamped = H.clampWidgetPosition(2000, 900, 290, 200, 1280, 720);
assert.equal(clamped.x, 1280 - 290 - 8);
assert.equal(clamped.y, 720 - 200 - 8);
const clampedMin = H.clampWidgetPosition(-50, -10, 130, 32, 1280, 720);
assert.equal(clampedMin.x, 8);
assert.equal(clampedMin.y, 8);

// 2. R4: Parser (Publicado el DD/MM + year rollover, estado, clics) & Filters
const evalNow = new Date(2026, 0, 4); // 04 Jan 2026
const m7 = H.parseMarketplaceListingMeta("Mouse Gamer X5\nDisponible · Publicado el 28/12\n3 clics en la publicación", [], evalNow);
assert.equal(m7.publishedDateLabel, "28/12");
assert.equal(m7.daysElapsed, 7);
assert.equal(m7.clicksCount, 3);
assert.equal(m7.listingStatus, "Disponible");

const mSold = H.parseMarketplaceListingMeta("Teclado K552\nAgotado · Publicado el 10/11\n12 clics", [], evalNow);
assert.equal(mSold.listingStatus, "Agotado");
assert.equal(mSold.daysElapsed, 55);
assert.equal(mSold.clicksCount, 12);

const sample = [
  { id: 1, daysElapsed: 7, clicksCount: 3, listingStatus: "Disponible" },
  { id: 2, daysElapsed: 14, clicksCount: 9, listingStatus: "Disponible" },
  { id: 3, daysElapsed: 22, clicksCount: 2, listingStatus: "Agotado" },
  { id: 4, daysElapsed: 18, clicksCount: 1, listingStatus: "Vendido" },
  { id: 5, daysElapsed: 15, clicksCount: 0, listingStatus: "Pendiente" },
  { id: 6, daysElapsed: 12, clicksCount: 2, listingStatus: "Disponible", stock: 0 },
  { id: 7, daysElapsed: 16, clicksCount: 1, listingStatus: "Disponible", twinStatus: "SOLD_OUT" }
];
assert.equal(H.filterMarketplaceListings(sample, "all").length, 2);
assert.equal(H.filterMarketplaceListings(sample, "7d").length, 2);
assert.equal(H.filterMarketplaceListings(sample, "14d").length, 1);
assert.equal(H.filterMarketplaceListings(sample, "20d").length, 0);
assert.equal(H.filterMarketplaceListings(sample, "stagnant").length, 1);
assert.equal(H.filterMarketplaceListings(sample, "sold_out").length, 0);

const mPending = H.parseMarketplaceListingMeta("Audífonos Pro\nPendiente · Publicado el 28/12\n2 clics", [], evalNow);
assert.equal(mPending.listingStatus, "Pendiente");
assert.equal(H.isListingAvailable("Audífonos Pro\nPendiente · Publicado el 28/12", ["Audífonos Pro", "Pendiente · Publicado el 28/12"]), false);

// 3. R4: Atomic 4-step delete guard
assert.equal(H.canDeleteOldListing({ oldListingId: "111", newListingId: null, requiresFirestoreUpdate: true, firestoreUpdated: false }), false);
assert.equal(H.canDeleteOldListing({ oldListingId: "111", newListingId: "111", requiresFirestoreUpdate: false, firestoreUpdated: false }), false);
assert.equal(H.canDeleteOldListing({ oldListingId: "111", newListingId: "222999888777", requiresFirestoreUpdate: true, firestoreUpdated: false }), false);
assert.equal(H.canDeleteOldListing({ oldListingId: "111", newListingId: "222999888777", requiresFirestoreUpdate: true, firestoreUpdated: true }), true);

// 4. R5: Persistent queue pendingTwinLinks[] & normalized title+price match
let queue = H.enqueuePendingTwinLink([], { productId: "p1", title: "Mouse Gamer X5", oldListingId: "1001", priceNio: 850 });
queue = H.enqueuePendingTwinLink(queue, { productId: "p2", title: "Teclado Mecanico K552", oldListingId: "1002", priceNio: 1500 });
assert.equal(queue.length, 2);
assert.equal(queue[0].productId, "p1");
assert.equal(queue[1].productId, "p2");

const fbRows = [
  { fbListingId: "1001", fbTitle: "Mouse Gamer X5", priceLine: "C$ 850" },
  { fbListingId: "9001", fbTitle: "Mouse Gamer X5", priceLine: "C$ 850" },
  { fbListingId: "9002", fbTitle: "Teclado Mecánico K552", priceLine: "C$ 1.500" }
];
const matched1 = H.matchPendingTwinToListing(queue[0], fbRows, new Set());
assert.equal(matched1.fbListingId, "9001"); // skips oldListingId "1001"
const matched2 = H.matchPendingTwinToListing(queue[1], fbRows, new Set([matched1.fbListingId]));
assert.equal(matched2.fbListingId, "9002");
const unrelatedRows = [
  { fbListingId: "1001", fbTitle: "Mouse Gamer X5", priceLine: "C$ 850" },
  { fbListingId: "9999", fbTitle: "Zapatos Deportivos Nike", priceLine: "C$ 2.400" }
];
assert.equal(H.matchPendingTwinToListing(queue[0], unrelatedRows, new Set()), null);

// 5. R4: Safe deletion guard never matches newListingId by title fallback
assert.equal(H.isSafeDeletionTarget({ fbListingId: "9001", fbTitle: "Mouse Gamer X5" }, "1001", "9001", "Mouse Gamer X5"), false);
assert.equal(H.isSafeDeletionTarget({ fbListingId: "9001", fbTitle: "Mouse Gamer X5" }, "1001", "", "Mouse Gamer X5"), false);
assert.equal(H.isSafeDeletionTarget({ fbListingId: "1001", fbTitle: "Mouse Gamer X5" }, "1001", "9001", "Mouse Gamer X5"), true);
assert.equal(H.isSafeDeletionTarget({ fbListingId: null, fbTitle: "Mouse Gamer X5" }, "1001", "9001", "Mouse Gamer X5"), true);

// 6. R1 & R2: Cooldown, disabled attributes, forbidden actions, and exact renew labels
assert.equal(H.isRenewActionLabel("Renovar"), true);
assert.equal(H.isRenewActionLabel("Renovar publicación"), true);
assert.equal(H.isRenewActionLabel("Renovar en Marketplace"), true);
assert.equal(H.isRenewActionLabel("Renew"), true);
assert.equal(H.isRenewActionLabel("Renew listing"), true);
assert.equal(H.isRenewActionLabel("Renovar (7 días)"), false);
assert.equal(H.isRenewActionLabel("Renovar (3 días)"), false);
assert.equal(H.isRenewActionLabel("Renovar en 5 días"), false);
assert.equal(H.isRenewActionLabel("Renew (7 days)"), false);
assert.equal(H.isRenewActionLabel("Renew in 3 days"), false);
assert.equal(H.isRenewActionLabel("Editar publicación"), false);
assert.equal(H.isRenewActionLabel("Publicar en más lugares"), false);
assert.equal(H.isRenewActionLabel("Eliminar publicación"), false);
assert.equal(H.isRenewActionLabel("Marcar como pendiente"), false);
assert.equal(H.isRenewActionLabel("Volver a publicar este artículo", false), false);
assert.equal(H.isRenewActionLabel("Volver a publicar este artículo", true), true);
assert.equal(H.isRenewActionLabel("Relist", true), true);

const makeMockEl = (opts = {}) => {
  const attrs = { ...(opts.attrs || {}) };
  return {
    tagName: opts.tagName || "DIV",
    id: opts.id || "",
    disabled: Boolean(opts.disabled),
    style: opts.style || {},
    innerText: opts.text ?? "",
    textContent: opts.text ?? "",
    children: opts.children || [],
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    closest: (sel) => {
      if (opts.closestMap && sel in opts.closestMap) return opts.closestMap[sel];
      return null;
    },
    querySelector: (sel) => (opts.queryMap && opts.queryMap[sel]) || null,
    querySelectorAll: (sel) => (opts.queryAllMap && opts.queryAllMap[sel]) || [],
    contains: (other) => other === opts.self || (opts.contained || []).includes(other),
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 80, height: 30 }),
    scrollIntoView: () => {},
    focus: () => {},
    click: () => { if (opts.onClick) opts.onClick(); },
    dispatchEvent: (ev) => { if (opts.onEvent) opts.onEvent(ev); return true; }
  };
};

assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar (7 días)" })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar", attrs: { "aria-disabled": "true" } })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar", disabled: true })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar", attrs: { tabindex: "-1" } })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar", style: { pointerEvents: "none" } })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar", style: { opacity: "0.4" } })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ tagName: "A", text: "Renovar", attrs: { href: "/marketplace/edit/?listing_id=123" } })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Editar publicación" })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Publicar en más lugares" })), false);
assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar", attrs: { role: "menuitem", tabindex: "0" } })), true);

// 7. R2 & R4: findCardMenuButton never picks 'Publicar en más lugares' or 'Editar publicación' or /marketplace/edit/
const editLinkBtn = makeMockEl({ tagName: "A", text: "Editar publicación", attrs: { role: "button", href: "/marketplace/edit/?listing_id=123" } });
const publishMoreBtn = makeMockEl({ text: "Publicar en más lugares", attrs: { role: "button", "aria-label": "Publicar en más lugares" } });
const realThreeDotsBtn = makeMockEl({ text: "", attrs: { role: "button", "aria-label": "Más opciones para Mouse Gamer", "aria-haspopup": "menu" } });
const mockCardForMenu = makeMockEl({
  queryAllMap: {
    'div[role="button"], button': [editLinkBtn, publishMoreBtn, realThreeDotsBtn]
  }
});
assert.equal(H.findCardMenuButton(mockCardForMenu), realThreeDotsBtn);

// isSafeDeleteMenuItem blocks Edit and Publish in more places
assert.equal(H.isSafeDeleteMenuItem(makeMockEl({ text: "Eliminar publicación", attrs: { role: "menuitem" } })), true);
assert.equal(H.isSafeDeleteMenuItem(makeMockEl({ text: "Editar publicación", attrs: { role: "menuitem" } })), false);
assert.equal(H.isSafeDeleteMenuItem(makeMockEl({ text: "Publicar en más lugares", attrs: { role: "menuitem" } })), false);
assert.equal(H.isSafeDeleteMenuItem(makeMockEl({ text: "Eliminar publicación", attrs: { role: "menuitem", "aria-disabled": "true" } })), false);

// 8. R1 & R2 End-to-End Deterministic Simulation: Count & Auto-Renew with Escape-only menu close
{
  const clicks = [];
  const escapeTargets = [];
  let bodyClicked = false;
  let openMenu = null;

  const makeMenu = (items) => ({
    style: {},
    querySelectorAll: () => items,
    dispatchEvent: (ev) => {
      if (ev?.type === "keydown" && ev?.key === "Escape") {
        escapeTargets.push("menu");
        openMenu = null;
      }
      return true;
    }
  });

  const cooldownCardBtn = makeMockEl({
    text: "",
    attrs: { role: "button", "aria-haspopup": "menu", "aria-label": "Más opciones" },
    onClick: () => {
      openMenu = makeMenu([
        makeMockEl({ text: "Renovar (7 días)", attrs: { role: "menuitem", "aria-disabled": "true", tabindex: "-1" }, onClick: () => clicks.push("cooldown-renew") }),
        makeMockEl({ text: "Publicar en más lugares", attrs: { role: "menuitem" }, onClick: () => clicks.push("publish-more") }),
        makeMockEl({ text: "Editar publicación", attrs: { role: "menuitem" }, onClick: () => clicks.push("edit-listing") })
      ]);
    }
  });

  const availableCardBtn = makeMockEl({
    text: "",
    attrs: { role: "button", "aria-haspopup": "menu", "aria-label": "Más opciones" },
    onClick: () => {
      openMenu = makeMenu([
        makeMockEl({ text: "Publicar en más lugares", attrs: { role: "menuitem" }, onClick: () => clicks.push("publish-more-2") }),
        makeMockEl({ text: "Renovar", attrs: { role: "menuitem", tabindex: "0" }, onClick: () => clicks.push("enabled-renew") }),
        makeMockEl({ text: "Editar publicación", attrs: { role: "menuitem" }, onClick: () => clicks.push("edit-listing-2") })
      ]);
    }
  });

  const makeCard = (title, menuBtn, listingId = "123456789012345") => {
    const editAnchor = makeMockEl({ tagName: "A", text: title, attrs: { href: `/marketplace/edit/?listing_id=${listingId}` }, onClick: () => clicks.push("edit-href") });
    const img = { offsetWidth: 80, offsetHeight: 80, naturalWidth: 80, naturalHeight: 80, src: "https://scontent.xx.fbcdn.net/item.jpg", alt: title, parentElement: null };
    const card = {
      innerText: `${title}\nC$ 700\nDisponible · Publicado el 20/11\nMarcar como agotado`,
      textContent: `${title}\nC$ 700\nDisponible · Publicado el 20/11\nMarcar como agotado`,
      innerHTML: `<a href="/marketplace/item/${listingId}/">${title}</a>`,
      parentElement: null,
      contains: (x) => x === menuBtn || x === editAnchor,
      closest: () => null,
      querySelector: (sel) => (sel === "img" ? img : (sel === "a" ? editAnchor : null)),
      querySelectorAll: (sel) => {
        if (sel.includes("button")) return [makeMockEl({ text: "Publicar en más lugares", attrs: { "aria-label": "Publicar en más lugares" }, onClick: () => clicks.push("card-publish-more") }), menuBtn];
        if (sel === "a[href]") return [editAnchor];
        if (sel === "img") return [img];
        return [];
      }
    };
    img.parentElement = card;
    return card;
  };

  const card1 = makeCard("Combo Gamer White", cooldownCardBtn, "111111111111111");
  const card2 = makeCard("Mini Jet Fan 2 en 1", availableCardBtn, "222222222222222");
  const bodyObj = {
    contains: () => true,
    appendChild: () => {},
    click: () => { bodyClicked = true; }
  };
  card1.parentElement = bodyObj;
  card2.parentElement = bodyObj;

  const simCtx = {
    window: { location: { href: "https://www.facebook.com/marketplace/you/selling" }, screenX: 0, screenY: 0, addEventListener: () => {}, scrollTo: () => {}, dispatchEvent: () => true },
    document: {
      body: bodyObj,
      activeElement: null,
      getElementById: () => null,
      elementFromPoint: () => null,
      dispatchEvent: (ev) => {
        if (ev?.type === "keydown" && ev?.key === "Escape") {
          escapeTargets.push("document");
          openMenu = null;
        }
        return true;
      },
      createElement: () => ({ style: {}, setAttribute: () => {}, remove: () => {} }),
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === "img") return [card1.querySelector("img"), card2.querySelector("img")];
        if (sel === 'div[role="menu"]' || sel.includes('div[role="menu"]')) {
          return openMenu ? (sel === 'div[role="menu"]' ? [openMenu] : openMenu.querySelectorAll()) : [];
        }
        if (sel.includes('div[role="button"]')) return [];
        return [];
      }
    },
    KeyboardEvent: class KeyboardEvent { constructor(type, init = {}) { this.type = type; this.key = init.key || ""; } },
    PointerEvent: class PointerEvent { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    MouseEvent: class MouseEvent { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    chrome: {},
    console: { log: () => {}, warn: () => {}, error: () => {} },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    Math, Date, Set, Map, Array, RegExp, URLSearchParams,
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout, setInterval, clearInterval
  };
  simCtx.globalThis = simCtx;
  vm.runInNewContext(csSrc, simCtx, { filename: "content-script.js" });

  // Dry-run count only
  const countRes = await simCtx.__haibaneHelpers.autoClickFacebookRenewButtons({ includeRelist: false, dryRunCountOnly: true });
  assert.equal(countRes.success, true);
  assert.equal(countRes.availableCount, 1); // ONLY card2 ("Renovar"), NOT card1 ("Renovar (7 días)")
  assert.equal(countRes.count, 0);
  assert.equal(bodyClicked, false, "dryRunCountOnly must close menus via Escape, never document.body.click()");
  assert.ok(escapeTargets.length >= 2, "dryRunCountOnly must dispatch Escape to close opened menus");
  assert.deepEqual(clicks, [], "dryRunCountOnly must never click any renew, edit, or publish-in-more-places item");

  // Auto-renew click pass
  const renewRes = await simCtx.__haibaneHelpers.autoClickFacebookRenewButtons({ includeRelist: false, dryRunCountOnly: false });
  assert.equal(renewRes.success, true);
  assert.equal(renewRes.count, 1);
  assert.deepEqual(clicks, ["enabled-renew"], "Auto-renew must only click the enabled 'Renovar' menuitem");

  // Nested Strategy 4 card wrapper (article containing card2) must NOT double-count card2
  const outerWrapper2 = {
    ...card2,
    contains: (x) => x === card2 || card2.contains(x)
  };
  const itemAnchor2 = makeMockEl({
    tagName: "A",
    text: "Mini Jet Fan 2 en 1",
    attrs: { href: "/marketplace/item/987654321012345/" },
    closestMap: { 'div[role="article"]': outerWrapper2 }
  });
  const origQueryAll = simCtx.document.querySelectorAll;
  simCtx.document.querySelectorAll = (sel) => {
    if (sel.includes('a[href*="/marketplace/item/"]')) return [itemAnchor2];
    return origQueryAll(sel);
  };
  const dedupCountRes = await simCtx.__haibaneHelpers.autoClickFacebookRenewButtons({ includeRelist: false, dryRunCountOnly: true });
  assert.equal(dedupCountRes.availableCount, 1, "Nested Strategy 4 wrapper must never double-count the same card");
}

// 9. R3: Popup 'Re-publicar de cero' excludes agotados, vendidos y pendientes completely
if (typeof globalThis.document === "undefined") {
  globalThis.document = { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
}
if (typeof globalThis.chrome === "undefined") {
  globalThis.chrome = { runtime: { sendMessage: () => {}, lastError: null }, storage: { local: { get: () => {} } }, tabs: { query: () => Promise.resolve([]) } };
}
const { filterRelistItems, isRelistEligibleItem } = await import("../extensions/marketplace-sync/popup.js");
const relistPool = [
  { fbListingId: "1", fbTitle: "Disponible OK", listingStatus: "Disponible", daysElapsed: 15, clicksCount: 2 },
  { fbListingId: "2", fbTitle: "Producto Agotado", listingStatus: "Agotado", daysElapsed: 26, clicksCount: 30 },
  { fbListingId: "3", fbTitle: "Producto Vendido", listingStatus: "Vendido", daysElapsed: 18, clicksCount: 1 },
  { fbListingId: "4", fbTitle: "Producto Pendiente", listingStatus: "Pendiente", daysElapsed: 16, clicksCount: 0 },
  { fbListingId: "5", fbTitle: "Stock Cero Web", listingStatus: "Disponible", twinStock: 0, daysElapsed: 14, clicksCount: 1 }
];
assert.equal(isRelistEligibleItem(relistPool[0]), true);
assert.equal(isRelistEligibleItem(relistPool[1]), false);
assert.equal(isRelistEligibleItem(relistPool[2]), false);
assert.equal(isRelistEligibleItem(relistPool[3]), false);
assert.equal(isRelistEligibleItem(relistPool[4]), false);
assert.deepEqual(filterRelistItems(relistPool, "all").map(x => x.fbListingId), ["1"]);
assert.deepEqual(filterRelistItems(relistPool, "sold_out"), []);

const popupHtmlSrc = fs.readFileSync(path.join(root, "extensions/marketplace-sync/popup.html"), "utf8");
assert.ok(!popupHtmlSrc.includes('data-filter="sold_out"'), "popup.html must not show an 'Agotados' filter pill in Re-publicar de cero");

// 9b. R3 adversarial status formats & empty twinStock edge cases
assert.equal(H.isListingAvailable("Producto X\nPublicado el 7/11 · Agotado", ["Producto X", "Publicado el 7/11 · Agotado"]), false);
assert.equal(H.isListingAvailable("Producto X\nAgotada · Publicado el 7/11", ["Producto X", "Agotada · Publicado el 7/11"]), false);
assert.equal(H.isListingAvailable("Producto X\nPublicado el 7/11 · Pendiente", ["Producto X", "Publicado el 7/11 · Pendiente"]), false);
assert.equal(isRelistEligibleItem({ fbListingId: "6", fbTitle: "Empty twinStock", listingStatus: "Disponible", twinStock: "" }), true);
assert.equal(isRelistEligibleItem({ fbListingId: "7", fbTitle: "Agotada", listingStatus: "Agotada" }), false);
assert.equal(isRelistEligibleItem({ fbListingId: "8", fbTitle: "Card text sold", listingStatus: "Disponible", textContent: "Marcar como disponible" }), false);

// 9c. R2 & R4: triggerFacebookClick fires single click (never double-click toggle), deleteListingFromSellingPage blocks 'Revisando' fallback & avoids Edit/PublishMore
{
  let singleClicks = 0;
  let dispatchClicks = 0;
  const singleBtn = makeMockEl({
    text: "⋯",
    onClick: () => { singleClicks++; },
    onEvent: (ev) => { if (ev?.type === "click") dispatchClicks++; }
  });
  await H.triggerFacebookClick(singleBtn);
  assert.equal(singleClicks + dispatchClicks, 1, "triggerFacebookClick must fire exactly 1 click event, never 2-3");

  // Full deleteListingFromSellingPage VM simulation: blocks Edit/PublishMore, allows roving tabindex="-1" on Eliminar publicación, refuses deleting only a 'Revisando' card when excludeListingId is set
  const delClicks = [];
  let delMenu = null;
  let delDialog = null;
  let cardRemoved = false;

  const makeDelEl = (opts = {}) => ({
    tagName: opts.tagName || "DIV",
    id: opts.id || "",
    disabled: Boolean(opts.disabled),
    style: opts.style || {},
    innerText: opts.text ?? "",
    textContent: opts.text ?? "",
    getAttribute: (k) => (opts.attrs && k in opts.attrs ? opts.attrs[k] : null),
    setAttribute: () => {},
    closest: (sel) => (opts.closestMap && sel in opts.closestMap ? opts.closestMap[sel] : null),
    querySelector: () => null,
    querySelectorAll: (sel) => (opts.queryAllMap && sel in opts.queryAllMap ? opts.queryAllMap[sel] : []),
    contains: (x) => Boolean(opts.contained && opts.contained.includes(x)),
    getBoundingClientRect: () => ({ left: 50, top: 50, width: 60, height: 24 }),
    scrollIntoView: () => {},
    focus: () => {},
    click: () => { if (opts.onClick) opts.onClick(); },
    dispatchEvent: () => true
  });

  const confirmDeleteBtn = makeDelEl({
    text: "Eliminar",
    attrs: { role: "button" },
    onClick: () => { delClicks.push("confirm-delete"); delDialog = null; cardRemoved = true; }
  });
  const cancelBtn = makeDelEl({
    text: "Cancelar",
    attrs: { role: "button" },
    onClick: () => { delClicks.push("cancel"); delDialog = null; }
  });
  const delMenuBtn = makeDelEl({
    text: "",
    attrs: { role: "button", "aria-haspopup": "menu", "aria-label": "Más opciones" },
    onClick: () => {
      delClicks.push("open-menu");
      delMenu = {
        style: {},
        querySelectorAll: () => [
          makeDelEl({ text: "Publicar en más lugares", attrs: { role: "menuitem" }, onClick: () => delClicks.push("bad-publish-more") }),
          makeDelEl({ text: "Editar publicación", attrs: { role: "menuitem" }, onClick: () => delClicks.push("bad-edit") }),
          makeDelEl({ text: "Eliminar publicación", attrs: { role: "menuitem", tabindex: "-1" }, onClick: () => {
            delClicks.push("menu-delete");
            delMenu = null;
            delDialog = {
              id: "",
              classList: { contains: () => false },
              closest: () => null,
              innerText: "¿Eliminar publicación?\nCancelar\nEliminar",
              textContent: "¿Eliminar publicación?\nCancelar\nEliminar",
              querySelectorAll: () => [cancelBtn, confirmDeleteBtn]
            };
          }})
        ],
        dispatchEvent: (ev) => { if (ev?.key === "Escape") delMenu = null; return true; }
      };
    }
  });
  const oldImg = { offsetWidth: 80, offsetHeight: 80, naturalWidth: 80, naturalHeight: 80, src: "https://scontent.xx.fbcdn.net/old.jpg", parentElement: null };
  const oldCard = {
    innerText: "Mouse Gamer X5\nC$ 850\nDisponible · Publicado el 01/11\nMarcar como agotado",
    textContent: "Mouse Gamer X5\nC$ 850\nDisponible · Publicado el 01/11\nMarcar como agotado",
    innerHTML: '<a href="/marketplace/item/100100100100/">Mouse Gamer X5</a>',
    style: {},
    parentElement: null,
    getAttribute: () => null,
    setAttribute: () => {},
    closest: () => null,
    contains: () => true,
    querySelector: (sel) => (sel === "img" ? oldImg : null),
    querySelectorAll: (sel) => {
      if (sel.includes("button")) return [
        makeDelEl({ text: "Publicar en más lugares", attrs: { "aria-label": "Publicar en más lugares" }, onClick: () => delClicks.push("card-publish-more") }),
        delMenuBtn
      ];
      if (sel === "a[href]") return [makeDelEl({ tagName: "A", text: "Editar", attrs: { href: "/marketplace/item/100100100100/" }, onClick: () => delClicks.push("bad-anchor") })];
      if (sel === "img") return [oldImg];
      return [];
    },
    scrollIntoView: () => {}
  };
  oldImg.parentElement = oldCard;

  const delBody = { contains: (n) => n === oldCard || n === delDialog, appendChild: () => {}, click: () => {} };
  oldCard.parentElement = delBody;

  const delCtx = {
    window: { location: { href: "https://www.facebook.com/marketplace/you/selling" }, screenX: 0, screenY: 0, addEventListener: () => {}, scrollTo: () => {}, dispatchEvent: () => true },
    document: {
      body: delBody,
      activeElement: null,
      getElementById: () => null,
      elementFromPoint: () => null,
      dispatchEvent: () => true,
      createElement: () => ({ style: {}, setAttribute: () => {}, remove: () => {} }),
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === "img") return [oldImg];
        if (sel === 'div[role="menu"]') return delMenu ? [delMenu] : [];
        if (sel.includes('role="menu"')) return delMenu ? delMenu.querySelectorAll() : [];
        if (sel.includes('role="dialog"') || sel.includes('aria-modal')) return delDialog ? [delDialog] : [];
        return [];
      }
    },
    KeyboardEvent: class KeyboardEvent { constructor(type, init = {}) { this.type = type; this.key = init.key || ""; } },
    PointerEvent: class PointerEvent { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    MouseEvent: class MouseEvent { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    chrome: {},
    console: { log: () => {}, warn: () => {}, error: () => {} },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    Math, Date, Set, Map, Array, RegExp, URLSearchParams,
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout, setInterval, clearInterval
  };
  delCtx.globalThis = delCtx;
  vm.runInNewContext(csSrc, delCtx, { filename: "content-script.js" });

  const delRes = await delCtx.__haibaneHelpers.deleteListingFromSellingPage("100100100100", "Mouse Gamer X5", null, { excludeListingId: "900900900900" });
  assert.equal(delRes.success, true, `Expected deleteListingFromSellingPage to succeed, got: ${JSON.stringify(delRes)} clicks=${JSON.stringify(delClicks)} menu=${Boolean(delMenu)}`);
  assert.equal(cardRemoved, true);
  assert.deepEqual(delClicks, ["open-menu", "menu-delete", "confirm-delete"]);

  // Now simulate only a newly created card in review (no matching oldListingId) -> MUST NOT delete
  oldCard.innerText = "Mouse Gamer X5\nC$ 850\nRevisando · Publicado hoy\nMarcar como agotado";
  oldCard.textContent = oldCard.innerText;
  oldCard.innerHTML = "";
  oldCard.querySelectorAll = (sel) => (sel === "img" ? [oldImg] : []);
  delClicks.length = 0;
  const blockedRes = await delCtx.__haibaneHelpers.deleteListingFromSellingPage("100100100100", "Mouse Gamer X5", null, { excludeListingId: "900900900900" });
  assert.equal(blockedRes.success, false);
  assert.deepEqual(delClicks, []);
}

// 9d. R1/R2 edge cases: popover role="dialog" wrapping role="menu", cursor: not-allowed, child aria-disabled, capitalized Spanish card text
{
  const popoverDialog = {
    innerText: "Renovar\nPublicar en más lugares\nEditar publicación\nEliminar publicación",
    textContent: "Renovar\nPublicar en más lugares\nEditar publicación\nEliminar publicación"
  };
  const menuWrapper = { role: "menu" };
  const enabledMenuInPopover = makeMockEl({
    text: "Renovar",
    attrs: { role: "menuitem", tabindex: "0" },
    closestMap: {
      'div[role="dialog"]': popoverDialog,
      'div[role="menu"], [role="menu"]': menuWrapper
    }
  });
  assert.equal(H.isSafeRenewElement(enabledMenuInPopover), true, "Enabled 'Renovar' inside role=menu nested in popover role=dialog must NOT be blocked by sibling menuitem text");

  const publishMoreModalItem = makeMockEl({
    text: "Renovar",
    attrs: { role: "button", tabindex: "0" },
    closestMap: { 'div[role="dialog"]': popoverDialog }
  });
  assert.equal(H.isSafeRenewElement(publishMoreModalItem), false, "Button inside non-menu 'Publicar en más lugares' dialog must still be blocked");
  assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar", style: { cursor: "not-allowed" } })), false);
  assert.equal(H.isSafeRenewElement(makeMockEl({ text: "Renovar", queryMap: { '[aria-disabled="true"], [disabled]': makeMockEl({}) } })), false);

  // Strategy 1 capitalized Spanish card text ("Disponible · Publicado el 7/11" without lowercase "agotado"/"clics")
  const capImg = { offsetWidth: 80, offsetHeight: 80, naturalWidth: 80, naturalHeight: 80, src: "https://scontent.xx.fbcdn.net/cap.jpg", parentElement: null };
  const capCard = {
    innerText: "Teclado Mecanico K552\nC$ 1.500\nDisponible · Publicado el 7/11\nPromocionar publicación",
    textContent: "Teclado Mecanico K552\nC$ 1.500\nDisponible · Publicado el 7/11\nPromocionar publicación",
    innerHTML: '<a href="/marketplace/item/555444333222/">Teclado Mecanico K552</a>',
    parentElement: null,
    getAttribute: () => null,
    closest: () => null,
    contains: () => false,
    querySelector: (sel) => (sel === "img" ? capImg : null),
    querySelectorAll: () => []
  };
  capImg.parentElement = capCard;
  const capCtx = {
    window: { location: { href: "https://www.facebook.com/marketplace/you/selling" }, addEventListener: () => {} },
    document: {
      body: { contains: () => true },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === "img" ? [capImg] : [])
    },
    chrome: {},
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Math, Date, Set, Map, Array, RegExp, URLSearchParams,
    setTimeout, clearTimeout, setInterval, clearInterval
  };
  capCtx.globalThis = capCtx;
  vm.runInNewContext(csSrc, capCtx, { filename: "content-script.js" });
  const capScanned = capCtx.__haibaneHelpers.getScannableListings(true, false);
  assert.equal(capScanned.length, 1);
  assert.equal(capScanned[0].fbListingId, "555444333222");
}

// 9e. R4 Creation & Batch Handoff Flow: injectPublishAssistantHud (#haibane-btn-do-autofill), watchForPublishCompletion, checkActiveBatchOnSellingPage, and background.js MAIN world confirm delete
{
  const listeners = {};
  const hudEl = { id: "", style: {}, innerHTML: "", remove: () => {} };
  const statusEl = { textContent: "", innerHTML: "" };
  const sentMsgs = [];
  const storageState = {
    haibaneEnabled: true,
    pendingTwinLinks: [],
    pendingSafeDeletion: null,
    activeRelistBatch: {
      queue: [
        { productId: "prod-1", oldListingId: "111000111000", title: "Mouse X5" },
        { productId: "prod-2", oldListingId: "222000222000", title: "Teclado K552" }
      ],
      currentIndex: 0,
      status: "PROCESSING",
      step: "CREATING",
      startedAt: Date.now()
    }
  };
  let linkShouldSucceed = false;

  const r4Ctx = {
    window: {
      location: {
        href: "https://www.facebook.com/marketplace/create/item?haibane_id=prod-1&old_listing_id=111000111000&batch_active=true",
        pathname: "/marketplace/create/item",
        search: "?haibane_id=prod-1&old_listing_id=111000111000&batch_active=true"
      },
      addEventListener: () => {}
    },
    document: {
      body: { appendChild: () => {}, contains: () => false },
      createElement: () => ({ ...hudEl }),
      getElementById: (id) => {
        if (id === "haibane-autofill-status") return statusEl;
        if (id === "haibane-btn-do-autofill") return { addEventListener: (ev, fn) => { listeners.doAutofill = fn; } };
        if (id?.startsWith("haibane-")) return { addEventListener: () => {}, remove: () => {}, style: {} };
        return null;
      },
      querySelector: () => null,
      querySelectorAll: () => []
    },
    chrome: {
      runtime: {
        id: "test-ext-id",
        sendMessage: (msg, cb) => {
          sentMsgs.push(msg);
          if (typeof cb === "function") {
            if (msg?.action === "LINK_PRODUCT_TO_FB") {
              cb({ success: linkShouldSucceed });
            } else {
              cb({ success: true });
            }
          }
        }
      },
      storage: {
        local: {
          get: (keys, cb) => {
            const res = {};
            const list = Array.isArray(keys) ? keys : [keys];
            for (const k of list) res[k] = storageState[k];
            if (typeof cb === "function") cb(res);
            return Promise.resolve(res);
          },
          set: (obj, cb) => {
            Object.assign(storageState, obj);
            if (typeof cb === "function") cb();
            return Promise.resolve();
          },
          remove: (keys, cb) => {
            const list = Array.isArray(keys) ? keys : [keys];
            for (const k of list) delete storageState[k];
            if (typeof cb === "function") cb();
            return Promise.resolve();
          }
        }
      }
    },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    Math, Date, Set, Map, Array, RegExp, URLSearchParams,
    setTimeout: (fn) => setTimeout(fn, 0), clearTimeout,
    setInterval: (fn) => { r4Ctx._lastIntervalFn = fn; return 42; },
    clearInterval: () => {}
  };
  r4Ctx.globalThis = r4Ctx;
  vm.runInNewContext(csSrc, r4Ctx, { filename: "content-script.js" });

  // 1) injectPublishAssistantHud + clicking Re-inyectar must NOT throw ReferenceError: prod is not defined
  r4Ctx.__haibaneHelpers.injectPublishAssistantHud(
    { id: "prod-1", title: "Mouse X5", priceNio: 850, priceUsd: 23, images: ["https://example.com/1.jpg"], _collection: "rewards_catalog" },
    { batchIndex: 0, batchTotal: 2, oldListingId: "111000111000" }
  );
  assert.equal(typeof listeners.doAutofill, "function", "injectPublishAssistantHud must bind click handler to #haibane-btn-do-autofill");
  listeners.doAutofill(); // Throws if 'prod' bug exists

  // 2) watchForPublishCompletion when LINK_PRODUCT_TO_FB fails -> must NOT set pendingSafeDeletion
  r4Ctx.window.location.href = "https://www.facebook.com/marketplace/item/999888777666/";
  await r4Ctx._lastIntervalFn();
  assert.equal(storageState.pendingSafeDeletion, null, "Must NOT schedule deletion of old listing if Firestore LINK_PRODUCT_TO_FB fails");

  // 3) watchForPublishCompletion when LINK_PRODUCT_TO_FB succeeds -> schedules pendingSafeDeletion and redirects
  linkShouldSucceed = true;
  r4Ctx.window.location.href = "https://www.facebook.com/marketplace/item/999888777666/";
  r4Ctx.__haibaneHelpers.watchForPublishCompletion("prod-1", "rewards_catalog", "111000111000", "Mouse X5");
  await r4Ctx._lastIntervalFn();
  assert.equal(storageState.pendingSafeDeletion?.oldListingId, "111000111000");
  assert.equal(storageState.pendingSafeDeletion?.newListingId, "999888777666");
  assert.equal(storageState.pendingSafeDeletion?.firestoreUpdated, true);
  assert.equal(r4Ctx.window.location.href, "https://www.facebook.com/marketplace/you/selling");

  // 4) checkActiveBatchOnSellingPage advances to next batch item after handling selling page
  sentMsgs.length = 0;
  await r4Ctx.__haibaneHelpers.checkActiveBatchOnSellingPage();
  assert.ok(sentMsgs.some(m => m?.action === "PROCESS_NEXT_BATCH_ITEM"), "checkActiveBatchOnSellingPage must advance batch after selling page check");
}

// 9f. R4 background.js MAIN world delete executor in VM: skips 'Publicar en más lugares' dialog, clicks 'Eliminar' only
{
  const bgSrc = fs.readFileSync(path.join(root, "extensions/marketplace-sync/background.js"), "utf8");
  let capturedMainWorldFunc = null;
  let capturedListener = null;
  const bgCtx = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Date, Math, Array, Set, Map, RegExp, Object, Promise, JSON, Number, String, Boolean, encodeURIComponent,
    chrome: {
      runtime: { id: "ext-id", onInstalled: { addListener: () => {} }, onStartup: { addListener: () => {} }, onMessage: { addListener: (fn) => { capturedListener = fn; } } },
      storage: { local: { get: async () => ({ haibaneEnabled: false }), set: async () => {} } },
      action: { setBadgeText: () => {}, setBadgeBackgroundColor: () => {} },
      alarms: { clear: () => {}, onAlarm: { addListener: () => {} } },
      declarativeNetRequest: { updateEnabledRulesets: async () => {}, updateDynamicRules: async () => {} },
      scripting: { executeScript: async (opts) => { capturedMainWorldFunc = opts.func; return [{ result: opts.func() }]; } }
    }
  };
  const bgStripped = bgSrc.replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];\s*/m, "");
  vm.runInNewContext(bgStripped, bgCtx, { filename: "background.js" });
  assert.equal(typeof capturedListener, "function");

  const mwClicks = [];
  const makeMwBtn = (text, tagName = "DIV", extra = {}) => ({
    tagName,
    innerText: text,
    textContent: text,
    disabled: Boolean(extra.disabled),
    getAttribute: (k) => (extra.attrs && k in extra.attrs ? extra.attrs[k] : null),
    closest: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 50, height: 24 }),
    click: () => { mwClicks.push(text); },
    dispatchEvent: () => true
  });
  const publishMoreDlg = {
    id: "",
    innerText: "Publicar en más lugares\nEliminar borrador",
    textContent: "Publicar en más lugares\nEliminar borrador",
    closest: () => null,
    querySelectorAll: () => [makeMwBtn("Eliminar", "DIV")]
  };
  const deleteDlg = {
    id: "",
    innerText: "¿Eliminar publicación?\nCancelar\nEliminar",
    textContent: "¿Eliminar publicación?\nCancelar\nEliminar",
    closest: () => null,
    querySelectorAll: () => [makeMwBtn("Cancelar"), makeMwBtn("Editar", "A", { attrs: { href: "/marketplace/edit/?listing_id=1" } }), makeMwBtn("Eliminar")]
  };

  bgCtx.document = {
    querySelectorAll: (sel) => (sel.includes("dialog") ? [deleteDlg, publishMoreDlg] : []),
    elementFromPoint: () => null
  };
  bgCtx.window = {};
  bgCtx.PointerEvent = class PointerEvent {};
  bgCtx.MouseEvent = class MouseEvent {};

  await new Promise((resolve) => {
    capturedListener({ action: "EXECUTE_CONFIRM_DELETE_IN_MAIN_WORLD" }, { tab: { id: 7 } }, resolve);
  });
  assert.equal(typeof capturedMainWorldFunc, "function");
  assert.deepEqual(mwClicks, ["Eliminar"], "MAIN world delete must ignore 'Publicar en más lugares' dialog and click only 'Eliminar' in delete dialog");
}

// 10. R5: Preserved prior security/manifest/power invariants
const rulesJson = JSON.parse(fs.readFileSync(path.join(root, "extensions/marketplace-sync/rules.json"), "utf8"));
const manifestJson = JSON.parse(fs.readFileSync(path.join(root, "extensions/marketplace-sync/manifest.json"), "utf8"));
const bgSrc = fs.readFileSync(path.join(root, "extensions/marketplace-sync/background.js"), "utf8");
assert.ok(!bgSrc.includes("dialogs[dialogs.length - 1]"), "background.js MAIN world delete must not fall back to unrelated dialogs");
assert.ok(rulesJson.every(r => Array.isArray(r.condition?.initiatorDomains) && r.condition.initiatorDomains.includes("facebook.com")));
assert.equal(manifestJson.declarative_net_request?.rule_resources?.[0]?.enabled, false);
assert.ok(!bgSrc.includes("chrome.alarms.create"));
assert.ok(csSrc.includes("let extensionPowerEnabled = false;"));
assert.ok(csSrc.includes("clearInterval(urlWatcherInterval)"));
assert.ok(csSrc.includes("haibaneWidgetPos") && csSrc.includes("pendingTwinLinks"));

// 11. 4xx Client Error prevention: create/item uses #hash without thumb_url/title in HTTP query
assert.ok(bgSrc.includes("/marketplace/create/item#"), "background.js must place Haibane params in #hash to avoid 4xx Client Error");
assert.ok(!bgSrc.includes("thumb_url="), "background.js must NOT put thumb_url= in create/item URL");
assert.ok(!bgSrc.includes("&title=${encodeURIComponent"), "background.js must NOT put title= in create/item URL");

{
  const hashCtx = {
    window: {
      location: {
        href: "https://www.facebook.com/marketplace/create/item#haibane_id=REW_893UMK&auto_publish=true&old_listing_id=29053076927696890",
        pathname: "/marketplace/create/item",
        search: "",
        hash: "#haibane_id=REW_893UMK&auto_publish=true&old_listing_id=29053076927696890"
      },
      addEventListener: () => {}
    },
    document: {
      body: { innerText: "4xx Client Error\nThe request could not be processed." },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    chrome: { runtime: { id: "test-ext-id" }, storage: { local: { get: () => {} } } },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    Math, Date, Set, Map, Array, RegExp, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval
  };
  hashCtx.globalThis = hashCtx;
  vm.runInNewContext(csSrc, hashCtx, { filename: "content-script.js" });
  const parsed = hashCtx.__haibaneHelpers.getHaibaneCreateParams();
  assert.equal(parsed.get("haibane_id"), "REW_893UMK");
  assert.equal(parsed.get("old_listing_id"), "29053076927696890");
  assert.equal(hashCtx.__haibaneHelpers.isFacebookHttpErrorPage(), true);
}

// 12. Encuesta 'Prefiero no responder' -> 'Siguiente', detección de 'parece un duplicado' y filtro 'duplicate_blocked'
{
  const dupText = "No se publicó porque parece un duplicado. Elimínala y vuelve a intentarlo.\nCombo Gamer 4 en 1 Marvo CM416\nC$1.100\nDisponible · Publicado el 4/12\n0 clics en la publicación";
  const dupMeta = ctx.__haibaneHelpers.parseMarketplaceListingMeta(dupText, dupText.split("\n"));
  assert.equal(dupMeta.isDuplicateRejected, true);
  assert.equal(dupMeta.listingStatus, "Disponible");

  const dupFiltered = ctx.__haibaneHelpers.filterMarketplaceListings([
    { fbTitle: "Normal", listingStatus: "Disponible", isDuplicateRejected: false },
    { fbTitle: "Combo Gamer 4 en 1 Marvo CM416", listingStatus: "Disponible", isDuplicateRejected: true }
  ], "duplicate_blocked");
  assert.equal(dupFiltered.length, 1);
  assert.equal(dupFiltered[0].fbTitle, "Combo Gamer 4 en 1 Marvo CM416");

  // Survey helper in content-script.js
  const makeSurveyBtn = (txt, disabled = false) => ({
    tagName: "DIV",
    innerText: txt,
    textContent: txt,
    disabled,
    getAttribute: (k) => (k === "aria-disabled" ? (disabled ? "true" : "false") : null),
    closest: () => null
  });
  const optPrefer = makeSurveyBtn("Prefiero no responder");
  const optOther = makeSurveyBtn("Sí, lo vendí en Facebook");
  const btnNext = makeSurveyBtn("Siguiente", false);
  const surveyDlg = {
    innerText: "Eliminar publicación\n¿Vendiste este artículo?\nSí, lo vendí en Facebook\nPrefiero no responder\nSiguiente",
    textContent: "Eliminar publicación\n¿Vendiste este artículo?\nSí, lo vendí en Facebook\nPrefiero no responder\nSiguiente",
    querySelectorAll: (sel) => {
      if (sel.includes("radio")) return [optOther, optPrefer];
      return [btnNext];
    }
  };
  assert.equal(ctx.__haibaneHelpers.isDeleteSurveyDialog(surveyDlg), true);
  assert.equal(ctx.__haibaneHelpers.findPreferNotToAnswerOption(surveyDlg), optPrefer);
  assert.equal(ctx.__haibaneHelpers.findSurveyNextButton(surveyDlg), btnNext);

  // MAIN world survey executor in background.js
  let capturedSurveyListener = null;
  const surveyClicks = [];
  const bgSurveyCtx = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Date, Math, Array, Set, Map, RegExp, Object, Promise, JSON, Number, String, Boolean, encodeURIComponent, URLSearchParams,
    setTimeout, clearTimeout,
    chrome: {
      runtime: { id: "ext-id", onInstalled: { addListener: () => {} }, onStartup: { addListener: () => {} }, onMessage: { addListener: (fn) => { capturedSurveyListener = fn; } } },
      storage: { local: { get: async () => ({ haibaneEnabled: false }), set: async () => {} } },
      action: { setBadgeText: () => {}, setBadgeBackgroundColor: () => {} },
      alarms: { clear: () => {}, onAlarm: { addListener: () => {} } },
      declarativeNetRequest: { updateEnabledRulesets: async () => {}, updateDynamicRules: async () => {} },
      scripting: { executeScript: async (opts) => [{ result: await opts.func() }] }
    }
  };
  const makeBgNode = (text) => ({
    tagName: "DIV",
    innerText: text,
    textContent: text,
    disabled: false,
    getAttribute: () => null,
    closest: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 50, height: 24 }),
    click: () => { surveyClicks.push(text); },
    dispatchEvent: () => true
  });
  const bgPrefer = makeBgNode("Prefiero no responder");
  const bgNext = makeBgNode("Siguiente");
  const bgSurveyDlg = {
    id: "",
    innerText: "Eliminar publicación\n¿Vendiste este artículo?\nPrefiero no responder\nSiguiente",
    textContent: "Eliminar publicación\n¿Vendiste este artículo?\nPrefiero no responder\nSiguiente",
    closest: () => null,
    querySelectorAll: (sel) => (sel.includes("radio") ? [bgPrefer] : [bgNext])
  };
  bgSurveyCtx.document = { querySelectorAll: (sel) => (sel.includes("dialog") ? [bgSurveyDlg] : []), elementFromPoint: () => null };
  bgSurveyCtx.window = {};
  bgSurveyCtx.PointerEvent = class PointerEvent {};
  bgSurveyCtx.MouseEvent = class MouseEvent {};
  const bgStripped = bgSrc.replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];\s*/m, "");
  vm.runInNewContext(bgStripped, bgSurveyCtx, { filename: "background.js" });
  await new Promise((resolve) => {
    capturedSurveyListener({ action: "EXECUTE_CONFIRM_DELETE_IN_MAIN_WORLD" }, { tab: { id: 9 } }, resolve);
  });
  assert.deepEqual(surveyClicks, ["Prefiero no responder", "Siguiente"]);

  // Verify deleteFirst wiring in popup.js & background.js
  const popupJsSrc = fs.readFileSync(path.join(root, "extensions/marketplace-sync/popup.js"), "utf8");
  assert.ok(popupJsSrc.includes("deleteFirst: true"));
  assert.ok(bgSrc.includes("openBatchPreDeleteOnSellingPage"));
}

// 13. R1-R4 surgical bugfix regression guards
{
  // 13a. enqueuePendingTwinLink preserves existing title/priceNio/oldListingId when updated with empty values
  let q = H.enqueuePendingTwinLink([], { productId: "p1", title: "Mouse Gamer X5", oldListingId: "1001", priceNio: 850 });
  q = H.enqueuePendingTwinLink(q, { productId: "p1", title: "", oldListingId: "", priceNio: 0 });
  assert.equal(q.length, 1);
  assert.equal(q[0].title, "Mouse Gamer X5");
  assert.equal(q[0].oldListingId, "1001");
  assert.equal(q[0].priceNio, 850);

  // 13b. Duplicate-rejected card without 'Disponible'/'Publicado' + 'Requiere atención' noise line + same-title active card
  const activeImg = { offsetWidth: 80, offsetHeight: 80, naturalWidth: 80, naturalHeight: 80, src: "https://scontent.xx.fbcdn.net/a.jpg", parentElement: null };
  const dupImg = { offsetWidth: 80, offsetHeight: 80, naturalWidth: 80, naturalHeight: 80, src: "https://scontent.xx.fbcdn.net/b.jpg", parentElement: null };
  const makeListCard = (txt, href, img) => {
    const c = {
      innerText: txt,
      textContent: txt,
      innerHTML: `<a href="${href}">item</a>`,
      parentElement: null,
      getAttribute: () => null,
      closest: () => null,
      contains: () => false,
      querySelector: (sel) => (sel === "img" ? img : null),
      querySelectorAll: () => []
    };
    img.parentElement = c;
    return c;
  };
  makeListCard("Combo Gamer X5\nC$ 950\nDisponible · Publicado el 4/12\nMarcar como agotado", "/marketplace/item/111111111111/", activeImg);
  makeListCard("Requiere atención\nCombo Gamer X5\nC$ 950\nNo se publicó porque parece un duplicado. Elimínala y vuelve a intentarlo.\nEliminar", "/marketplace/item/222222222222/", dupImg);

  const dupCtx = {
    window: { location: { href: "https://www.facebook.com/marketplace/you/selling" }, addEventListener: () => {} },
    document: {
      body: { contains: () => true },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === "img" ? [activeImg, dupImg] : [])
    },
    chrome: {},
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Math, Date, Set, Map, Array, RegExp, URLSearchParams,
    setTimeout, clearTimeout, setInterval, clearInterval
  };
  dupCtx.globalThis = dupCtx;
  vm.runInNewContext(csSrc, dupCtx, { filename: "content-script.js" });
  const scannedAll = dupCtx.__haibaneHelpers.getScannableListings(true, false);
  assert.equal(scannedAll.length, 2, "Must detect both active card and duplicate-rejected card sharing title without 'Disponible'");
  assert.equal(scannedAll[1].fbTitle, "Combo Gamer X5");
  assert.equal(scannedAll[1].isDuplicateRejected, true);

  // 13c. completeDeleteSurveyDialog skips already-selected radio & skips fallback 'Siguiente' if MAIN world clicked it
  const surveyClicks = [];
  const selectedOpt = {
    tagName: "DIV",
    innerText: "Prefiero no responder",
    textContent: "Prefiero no responder",
    disabled: false,
    getAttribute: (k) => (k === "aria-checked" ? "true" : null),
    closest: () => null,
    querySelector: () => null,
    click: () => surveyClicks.push("opt"),
    dispatchEvent: () => true,
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 40, height: 20 })
  };
  const fallbackNext = {
    tagName: "DIV",
    innerText: "Siguiente",
    textContent: "Siguiente",
    disabled: false,
    style: {},
    getAttribute: () => null,
    closest: () => null,
    click: () => surveyClicks.push("next-fallback"),
    dispatchEvent: () => true,
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 40, height: 20 })
  };
  const surveyDlgObj = {
    innerText: "Eliminar publicación\n¿Vendiste este artículo?\nPrefiero no responder\nSiguiente",
    textContent: "Eliminar publicación\n¿Vendiste este artículo?\nPrefiero no responder\nSiguiente",
    querySelectorAll: (sel) => (sel.includes("radio") ? [selectedOpt] : [fallbackNext])
  };
  const svCtx = {
    window: { location: { href: "" }, addEventListener: () => {} },
    document: { body: { contains: () => true }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    chrome: { runtime: { sendMessage: async () => ({ success: true, result: { surveyHandled: true, nextClicked: true } }) } },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Math, Date, Set, Map, Array, RegExp, URLSearchParams,
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout, setInterval, clearInterval
  };
  svCtx.globalThis = svCtx;
  vm.runInNewContext(csSrc, svCtx, { filename: "content-script.js" });
  const svOk = await svCtx.__haibaneHelpers.completeDeleteSurveyDialog(surveyDlgObj);
  assert.equal(svOk, true);
  assert.deepEqual(surveyClicks, [], "Must neither re-click selected radio nor double-click Siguiente after MAIN world clicked it");

  // 13d. checkActiveBatchOnSellingPage must NOT skip currentIndex on CREATING without safeDeletion, and must NOT set preDeleted=true when 0 cards deleted
  const bMsgs = [];
  const bState = {
    haibaneEnabled: true,
    pendingSafeDeletion: null,
    activeRelistBatch: null
  };
  const bCtx = {
    window: { location: { href: "https://www.facebook.com/marketplace/you/selling" }, screenX: 0, screenY: 0, addEventListener: () => {}, removeEventListener: () => {} },
    document: {
      body: { contains: () => true, appendChild: () => {} },
      createElement: () => ({ id: "", title: "", innerHTML: "", style: {}, setAttribute: () => {}, addEventListener: () => {}, appendChild: () => {}, remove: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 40 }) }),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    chrome: {
      runtime: { id: "ext", sendMessage: (m) => bMsgs.push(m) },
      storage: {
        local: {
          get: (ks, cb) => {
            const r = {};
            for (const k of (Array.isArray(ks) ? ks : [ks])) r[k] = bState[k];
            if (cb) cb(r);
            return Promise.resolve(r);
          },
          set: (o, cb) => { Object.assign(bState, o); if (cb) cb(); return Promise.resolve(); }
        }
      }
    },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Math, Date, Set, Map, Array, RegExp, URLSearchParams,
    setTimeout: (fn) => setTimeout(fn, 0), clearTimeout, setInterval: () => 1, clearInterval: () => {}
  };
  bCtx.globalThis = bCtx;
  vm.runInNewContext(csSrc, bCtx, { filename: "content-script.js" });
  await new Promise((r) => setTimeout(r, 30));
  bMsgs.length = 0;
  bState.activeRelistBatch = {
    queue: [{ productId: "p1", oldListingId: "111", title: "Item 1", deleteFirst: true }],
    currentIndex: 0,
    status: "PROCESSING",
    step: "CREATING",
    startedAt: Date.now()
  };
  await bCtx.__haibaneHelpers.checkActiveBatchOnSellingPage();
  assert.equal(bState.activeRelistBatch.currentIndex, 0, "Must NOT skip item 0 when step is CREATING without safeDeletion");
  assert.equal(bMsgs.length, 0);

  bState.activeRelistBatch.step = "DELETING_OLD";
  await bCtx.__haibaneHelpers.checkActiveBatchOnSellingPage();
  assert.equal(Boolean(bState.activeRelistBatch.queue[0].preDeleted), false, "Must NOT mark preDeleted=true when 0 copies were deleted");
  assert.equal(bState.activeRelistBatch.step, "NAVIGATING_NEXT");
  assert.ok(bMsgs.some(m => m?.action === "PROCESS_NEXT_BATCH_ITEM"));
}

console.log("PASS: All R1-R6 Haibane invariants verified.");
