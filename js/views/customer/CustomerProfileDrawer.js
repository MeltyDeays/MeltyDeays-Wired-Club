/**
 * Subcontrolador: Drawer Lateral de Perfil Móvil, Personalización y Notificaciones
 * The Wired Club - Mobile Experience (v2026)
 */
import { FirestoreService } from "../../services/FirestoreService.js";
import { PushNotificationService } from "../../services/PushNotificationService.js";
import { getStorageKey } from "../../config/env.js";

let vm = null;
let showToast = () => {};
let openAuthModal = () => {};
let setAppCurrency = () => {};
let openClientCameraScanner = () => {};
let openClaimModal = () => {};
let isPinFormOpen = false;
let isEditingProfileName = false;
let isEditingPageName = false;
let isNotificationsOpen = false;
let isLogoutConfirmOpen = false;

export const DEFAULT_NEUTRAL_AVATAR_SVG = "data:image/svg+xml;utf8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><rect width="128" height="128" rx="64" fill="#e2e8f0"/><circle cx="64" cy="46" r="24" fill="#94a3b8"/><path d="M20 116c4-25 22-38 44-38s40 13 44 38" fill="#94a3b8"/></svg>'
);

export function initCustomerProfileDrawer(deps) {
  if (deps) {
    if (deps.vm) vm = deps.vm;
    if (deps.showToast) showToast = deps.showToast;
    if (deps.openAuthModal) openAuthModal = deps.openAuthModal;
    if (deps.setAppCurrency) setAppCurrency = deps.setAppCurrency;
    if (deps.openClientCameraScanner) openClientCameraScanner = deps.openClientCameraScanner;
    if (deps.openClaimModal) openClaimModal = deps.openClaimModal;
  }
}

// Presets de imágenes de avatar y portadas temáticas
export const AVATAR_PRESETS = [
  { id: "neutro", label: "Neutro", url: DEFAULT_NEUTRAL_AVATAR_SVG },
  { id: "lain", label: "Lain", url: "https://images.unsplash.com/photo-1578632767115-351597cf2477?auto=format&fit=crop&w=300&q=80" },
  { id: "runner", label: "Runner", url: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=300&q=80" },
  { id: "hacker", label: "Tech", url: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=300&q=80" }
];

export const BANNER_PRESETS = [
  { id: "neon", label: "Neon Grid", url: "https://images.unsplash.com/photo-1508739773434-c26b3d09e071?auto=format&fit=crop&w=900&q=80" },
  { id: "shibuya", label: "Cyber City", url: "https://images.unsplash.com/photo-1514565131-fce0801e5785?auto=format&fit=crop&w=900&q=80" },
  { id: "circuit", label: "Dark Circuit", url: "https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?auto=format&fit=crop&w=900&q=80" },
  { id: "wired", label: "Glie Sky", url: "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=900&q=80" }
];

function handleDrawerKeyDown(e) {
  if (e.key === "Escape") {
    closeMobileProfileDrawer();
  }
}

export function openMobileProfileDrawer() {
  const drawer = document.getElementById("drawer-mobile-profile");
  const overlay = document.getElementById("drawer-profile-overlay");
  const fab = document.getElementById("fab-mobile-menu");
  if (!drawer) return;

  if (typeof window !== "undefined" && window._modalHistoryManager) {
    window._modalHistoryManager.pushModalHistory("drawer-mobile-profile");
  }

  if (fab) {
    fab.classList.add("is-hidden");
    fab.style.setProperty("display", "none", "important");
  }
  document.body.classList.add("drawer-open");
  renderProfileDrawer();
  drawer.classList.add("open");
  if (overlay) overlay.classList.add("open");
  document.body.style.overflow = "hidden";
  document.addEventListener("keydown", handleDrawerKeyDown);
}

export function closeMobileProfileDrawer(options = {}) {
  const fromPopState = options && options.fromPopState === true;
  const drawer = document.getElementById("drawer-mobile-profile");
  const overlay = document.getElementById("drawer-profile-overlay");
  const fab = document.getElementById("fab-mobile-menu");
  if (!drawer) return;

  document.removeEventListener("keydown", handleDrawerKeyDown);
  cancelProfilePinUpdate(false);
  cancelProfileNameEditing();
  isNotificationsOpen = false;
  drawer.classList.remove("open");
  if (overlay) overlay.classList.remove("open");
  if (fab) {
    fab.classList.remove("is-hidden");
    if (typeof fab.style.removeProperty === "function") {
      fab.style.removeProperty("display");
    } else {
      fab.style.display = "";
    }
  }
  document.body.classList.remove("drawer-open");
  document.body.style.overflow = "";

  if (!fromPopState && typeof window !== "undefined" && window._modalHistoryManager) {
    window._modalHistoryManager.popModalHistory("drawer-mobile-profile");
  }
}

export const openClientProfileDrawer = openMobileProfileDrawer;
export const closeClientProfileDrawer = closeMobileProfileDrawer;

export function openMobileNotifications() {
  isNotificationsOpen = true;
  openMobileProfileDrawer();
  setTimeout(() => {
    const notifSection = document.getElementById("profile-notifications-section");
    if (notifSection && typeof notifSection.scrollIntoView === "function") {
      notifSection.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, 60);
}

export function renderProfileDrawer() {
  const user = vm ? vm.currentUser : null;
  const drawerContent = document.getElementById("drawer-profile-body");
  if (!drawerContent) return;

  // Actualizar badge de notificaciones en el botón flotante / header
  updateNotificationsBadge();

  if (!user) {
    drawerContent.innerHTML = `
      <div class="drawer-guest-box">
        <div class="drawer-guest-icon">👤</div>
        <h3 class="drawer-guest-title">THE WIRED CLUB</h3>
        <p class="drawer-guest-desc">Inicia sesión con tu teléfono o crea tu CyberPass para canjear recompensas, consultar tus puntos y personalizar tu perfil de socio.</p>
        <button type="button" class="btn-primary drawer-auth-btn" onclick="closeMobileProfileDrawer(); openAuthModal('login');">
          ⚡ INICIAR SESIÓN / REGISTRO
        </button>
        <div class="drawer-quick-actions" style="margin-top: 1.5rem;">
          <button type="button" class="drawer-action-btn" onclick="closeMobileProfileDrawer(); openClientCameraScanner();">
            <span>📷</span> <span>Escanear QR de Factura</span>
          </button>
          <button type="button" class="drawer-action-btn" onclick="closeMobileProfileDrawer(); openClaimModal();">
            <span>➕</span> <span>Reclamar Factura Manual</span>
          </button>
        </div>
      </div>
    `;
    return;
  }

  const currentCurrency = (vm.preferredCurrency || user.currency || "USD").toUpperCase();
  const avatarUrl = user.avatarUrl || DEFAULT_NEUTRAL_AVATAR_SVG;
  const bannerUrl = user.bannerUrl || "https://images.unsplash.com/photo-1508739773434-c26b3d09e071?auto=format&fit=crop&w=900&q=80";
  const userNotifications = getComputedUserNotifications(user);
  const unreadCount = userNotifications.filter(n => !n.read).length;
  const pushPerm = PushNotificationService.getPermission();
  const isPushGranted = pushPerm === "granted";

  drawerContent.innerHTML = `
    <!-- CABECERA DE PERFIL: BANNER + AVATAR -->
    <div class="profile-banner-wrap" style="background-image: url('${bannerUrl}');">
      <div class="profile-banner-overlay"></div>
      <button type="button" class="btn-edit-banner" onclick="toggleBannerPresetPicker()" title="Cambiar imagen de portada">
        <span>🖼️ Cambiar Fondo</span>
      </button>
      <div class="banner-presets-dropdown" id="banner-presets-dropdown" style="display:none;">
        <div class="presets-grid">
          ${BANNER_PRESETS.map(b => `
            <div class="preset-item" onclick="selectBannerPreset('${b.url}')" style="background-image: url('${b.url}');">
              <span>${b.label}</span>
            </div>
          `).join("")}
        </div>
        <label class="preset-upload-label">
          📁 Subir mi propia imagen
          <input type="file" accept="image/*" style="display:none;" onchange="handleBannerFileInput(this)" aria-label="Subir imagen de banner">
        </label>
      </div>

      <div class="profile-avatar-wrap">
        <img src="${avatarUrl}" alt="Avatar del socio" width="64" height="64" class="profile-avatar-img" onerror="this.onerror=null;this.src='${DEFAULT_NEUTRAL_AVATAR_SVG}'">
        <button type="button" class="btn-edit-avatar" onclick="toggleAvatarPresetPicker()" title="Cambiar foto de perfil">
          📷
        </button>
        <div class="avatar-presets-dropdown" id="avatar-presets-dropdown" style="display:none;">
          <div class="avatar-presets-grid">
            ${AVATAR_PRESETS.map(a => `
              <img src="${a.url}" alt="${a.label}" width="40" height="40" loading="lazy" decoding="async" class="avatar-preset-opt" onclick="selectAvatarPreset('${a.id === 'neutro' ? '' : a.url}')" title="${a.label}">
            `).join("")}
          </div>
          <label class="preset-upload-label" style="font-size: 0.65rem; margin-top: 4px;">
            📁 Subir foto
            <input type="file" accept="image/*" style="display:none;" onchange="handleAvatarFileInput(this)" aria-label="Subir foto de avatar">
          </label>
          ${user.avatarUrl ? `
            <button type="button" class="preset-upload-label" style="width: 100%; font-size: 0.62rem; margin-top: 4px; background: #0f172a; color: #cbd5e1; border-style: solid;" onclick="resetAvatarToDefault()">
              ↺ Silueta neutra
            </button>
          ` : ''}
        </div>
      </div>
    </div>

    <!-- DATOS DE SOCIO -->
    <div class="profile-info-block">
      <!-- MODO VISTA POR DEFECTO -->
      <div id="profile-name-view-box" class="profile-name-view-box ${isEditingProfileName ? 'hidden' : ''}" style="display: ${isEditingProfileName ? 'none' : 'flex'};">
        <h3 class="profile-display-name">${escapeHtml(user.displayName)}</h3>
        <button type="button" class="btn-edit-name-trigger" onclick="enableProfileNameEditing()" title="Modificar nombre de socio">
          <span>✏️</span> <span>Editar</span>
        </button>
      </div>

      <!-- MODO EDICIÓN ACTIVABLE CON GUARDAR Y CANCELAR -->
      <div id="profile-name-edit-box" class="profile-name-edit-box ${isEditingProfileName ? 'active' : ''}" style="display: ${isEditingProfileName ? 'flex' : 'none'};">
        <input type="text" id="input-profile-name" class="profile-name-input" value="${escapeHtml(user.displayName)}" placeholder="Tu nombre" maxlength="35" onkeydown="if(event.key==='Enter') saveProfileDisplayName(); if(event.key==='Escape') cancelProfileNameEditing();" aria-label="Nombre del socio">
        <div class="profile-name-edit-actions">
          <button type="button" class="btn-cancel-name" onclick="cancelProfileNameEditing()" title="Cancelar edición">
            ✕ Cancelar
          </button>
          <button type="button" class="btn-save-name" onclick="saveProfileDisplayName()" title="Guardar cambios">
            💾 Guardar
          </button>
        </div>
      </div>
      <div class="profile-meta-badges">
        <span class="profile-tier-badge">${user.tier || 'NAVI_USER'}</span>
        <span class="profile-code-badge">${user.memberCode || 'MC-DEMO'}</span>
        <span class="profile-pts-badge">${user.wiredPoints.toLocaleString()} WP</span>
      </div>
    </div>

    <!-- SELECTOR DE MONEDA CON PERSISTENCIA EN BD -->
    <div class="drawer-section">
      <div class="drawer-section-title">
        <span>💵 MONEDA PREFERIDA (PERSISTENTE)</span>
        <span class="section-tag-live">SYNC BD</span>
      </div>
      <div class="profile-currency-selector">
        <button type="button" class="currency-chip ${currentCurrency === 'USD' ? 'active' : ''}" onclick="applyDrawerCurrency('USD')">
          <span class="chip-symbol">$</span>
          <span class="chip-text">Dólares (USD)</span>
        </button>
        <button type="button" class="currency-chip ${currentCurrency === 'NIO' ? 'active' : ''}" onclick="applyDrawerCurrency('NIO')">
          <span class="chip-symbol">C$</span>
          <span class="chip-text">Córdobas (NIO · 1:37)</span>
        </button>
      </div>
      <div class="profile-field-hint">Tu preferencia se guardará en tu cuenta y se mantendrá en todos tus dispositivos.</div>
    </div>

    <!-- CENTRO DE NOTIFICACIONES COLAPSABLE -->
    <div class="drawer-section" id="profile-notifications-section">
      <div class="profile-security-header" onclick="toggleProfileNotifications()" style="cursor: pointer; user-select: none;">
        <div class="drawer-section-title" style="margin: 0; display: flex; align-items: center; gap: 6px;">
          <span>🔔 NOTIFICACIONES</span>
          ${unreadCount > 0 ? `<span class="notifications-count-badge">${unreadCount} NUEVAS</span>` : ''}
        </div>
        <button type="button" class="btn-toggle-pin-form ${isNotificationsOpen ? 'active' : ''}" id="btn-toggle-notifications" onclick="event.stopPropagation(); toggleProfileNotifications();">
          <span id="notif-toggle-label">${isNotificationsOpen ? '✕ Ocultar' : `👁️ Ver (${userNotifications.length})`}</span>
          <span id="notif-toggle-icon">${isNotificationsOpen ? '▴' : '▾'}</span>
        </button>
      </div>

      <div id="profile-notifications-body" style="display: ${isNotificationsOpen ? 'block' : 'none'}; margin-top: 0.65rem;">
        ${unreadCount > 0 ? `
          <div style="display: flex; justify-content: flex-end; margin-bottom: 0.45rem;">
            <button type="button" class="btn-mark-all-read" onclick="markAllNotificationsRead()" title="Marcar todas como leídas">
              ✓ Marcar todas leídas
            </button>
          </div>
        ` : ''}

        <!-- LISTA DE NOTIFICACIONES INTERACTIVAS (SIN SCROLL INTERNO / CERO BLOQUEO) -->
        <div class="profile-notifications-list">
          ${userNotifications.map(n => `
            <div class="profile-notification-card ${n.read ? 'read' : 'unread'}" onclick="handleNotificationClick('${n.id}')" title="${n.read ? 'Notificación leída (Tocar para ver)' : 'Tocar para ir directamente al producto'}">
              <div class="notif-icon-col">${n.icon}</div>
              <div class="notif-body-col">
                <div class="notif-title-row">
                  <span class="notif-title">${n.title}</span>
                  <div style="display: flex; align-items: center; gap: 4px;">
                    ${!n.read ? '<span class="notif-unread-dot" title="No leída">●</span>' : ''}
                    <span class="notif-time">${n.time}</span>
                  </div>
                </div>
                <div class="notif-desc">${n.desc}</div>
                <div class="notif-action-row">
                  ${n.badgeText ? `<span class="notif-badge-pill">${n.badgeText}</span>` : ''}
                  ${n.targetRewardId ? `<span class="notif-link-hint">Ver producto ➔</span>` : ''}
                </div>
              </div>
            </div>
          `).join("")}
        </div>

        <!-- NOTIFICACIONES WEB PUSH EN GOOGLE CHROME (MÓVIL / SISTEMA) -->
        <div class="chrome-push-box ${isPushGranted ? 'granted' : 'pending'}" style="margin-top: 0.75rem;">
          <div class="chrome-push-header">
            <span class="chrome-push-icon">${isPushGranted ? '🟢' : '📲'}</span>
            <span class="chrome-push-title">${isPushGranted ? 'Avisos en Google Chrome: ACTIVOS' : 'Avisos en Google Chrome (Móvil)'}</span>
          </div>
          <div class="chrome-push-desc">
            ${isPushGranted 
              ? 'Recibirás avisos en tu teléfono sobre nuevos artículos y descuentos en MeltyDeays aunque tengas otra aplicación abierta.'
              : 'Activa los avisos de Chrome para enterarte inmediatamente cuando hayan nuevos productos o promociones especiales en tu teléfono.'}
          </div>
          ${isPushGranted ? `
            <button type="button" class="btn-chrome-push-test" onclick="testChromePushNotification()">
              🔔 Probar aviso en mi teléfono
            </button>
          ` : `
            <button type="button" class="btn-chrome-push-enable" onclick="requestChromePushPermission()">
              ⚡ Activar Avisos en Chrome
            </button>
          `}
        </div>
      </div>
    </div>

    <!-- SEGURIDAD: ACTUALIZAR PIN CON CANCELAR MEJORADO -->
    <div class="drawer-section">
      <div class="profile-security-header" onclick="toggleProfilePinForm()">
        <div class="drawer-section-title" style="margin: 0; cursor: pointer;">
          <span>🔒 SEGURIDAD Y PIN</span>
        </div>
        <button type="button" class="btn-toggle-pin-form ${isPinFormOpen ? 'active' : ''}" id="btn-toggle-pin-form" onclick="event.stopPropagation(); toggleProfilePinForm();">
          <span id="pin-toggle-label">${isPinFormOpen ? '✕ Cerrar' : '🔑 Cambiar PIN'}</span>
          <span id="pin-toggle-icon">${isPinFormOpen ? '▴' : '▾'}</span>
        </button>
      </div>

      <form id="profile-pin-form-body" class="profile-security-form-box" onsubmit="event.preventDefault(); executeProfilePinUpdate();" autocomplete="on" style="display: ${isPinFormOpen ? 'block' : 'none'};">
        <input type="text" name="username" value="${user.phone || 'client'}" autocomplete="username" style="display: none;" tabindex="-1" aria-hidden="true" aria-label="Usuario">
        <div class="pin-vault-badge">
          <span class="vault-badge-icon">🛡️</span>
          <span class="vault-badge-text">Protege tus Wired Points y validaciones de canje</span>
        </div>

        <div class="pin-field-group">
          <label class="pin-field-label" for="input-pin-current">
            <span>🔑 PIN Actual</span>
          </label>
          <div class="pin-input-wrapper">
            <input type="password" id="input-pin-current" name="current_pin" class="profile-pin-input" maxlength="8" placeholder="Ingresa tu PIN actual" autocomplete="current-password" inputmode="numeric" aria-label="PIN actual">
            <button type="button" class="btn-pin-toggle-visibility" onclick="toggleClientPinVisibility('input-pin-current', this)" title="Ver / ocultar PIN">👁️</button>
          </div>
        </div>

        <div class="pin-field-group">
          <div class="pin-label-row">
            <label class="pin-field-label" for="input-pin-new">
              <span>✨ Nuevo PIN</span>
            </label>
            <span class="pin-label-helper">4 a 6 dígitos</span>
          </div>
          <div class="pin-input-wrapper">
            <input type="password" id="input-pin-new" name="new_pin" class="profile-pin-input" maxlength="6" placeholder="Define 4-6 dígitos" autocomplete="new-password" inputmode="numeric" aria-label="Nuevo PIN">
            <button type="button" class="btn-pin-toggle-visibility" onclick="toggleClientPinVisibility('input-pin-new', this)" title="Ver / ocultar PIN">👁️</button>
          </div>
        </div>

        <div class="pin-field-group">
          <label class="pin-field-label" for="input-pin-confirm">
            <span>🔒 Confirmar Nuevo PIN</span>
          </label>
          <div class="pin-input-wrapper">
            <input type="password" id="input-pin-confirm" name="confirm_pin" class="profile-pin-input" maxlength="6" placeholder="Repite tu nuevo PIN" autocomplete="new-password" inputmode="numeric" aria-label="Confirmar nuevo PIN">
            <button type="button" class="btn-pin-toggle-visibility" onclick="toggleClientPinVisibility('input-pin-confirm', this)" title="Ver / ocultar PIN">👁️</button>
          </div>
        </div>

        <div class="pin-actions-row">
          <button type="submit" class="btn-save-pin">
            <span>✓</span> <span>Actualizar PIN</span>
          </button>
          <button type="button" class="btn-cancel-pin" onclick="cancelProfilePinUpdate(true)">
            <span>✕</span> <span>Cancelar</span>
          </button>
        </div>
      </form>
    </div>

    <!-- ACCIONES RÁPIDAS Y CERRAR SESIÓN -->
    <div class="drawer-section" style="border-bottom: none; margin-bottom: 2rem;">
      <div class="drawer-quick-actions">
        <button type="button" class="drawer-action-btn" onclick="closeMobileProfileDrawer(); if(typeof switchTab === 'function') switchTab('profile');">
          <span>👤</span> <span>Abrir Apartado de Mi Perfil</span>
        </button>
        <button type="button" class="drawer-action-btn" onclick="closeMobileProfileDrawer(); openClientCameraScanner();">
          <span>📷</span> <span>Escanear QR de Factura</span>
        </button>
        <button type="button" class="drawer-action-btn" onclick="closeMobileProfileDrawer(); openClaimModal();">
          <span>➕</span> <span>Reclamar Factura Manual</span>
        </button>
        <button type="button" class="drawer-action-btn btn-danger-action" onclick="closeMobileProfileDrawer(); logoutClient();">
          <span>🚪</span> <span>Cerrar Sesión</span>
        </button>
      </div>
    </div>
  `;
}

export function toggleProfileNotifications() {
  isNotificationsOpen = !isNotificationsOpen;
  const body = document.getElementById("profile-notifications-body");
  const toggleBtn = document.getElementById("btn-toggle-notifications");
  const label = document.getElementById("notif-toggle-label");
  const icon = document.getElementById("notif-toggle-icon");

  if (body) {
    body.style.display = isNotificationsOpen ? "block" : "none";
  }
  if (toggleBtn) {
    if (isNotificationsOpen) {
      toggleBtn.classList.add("active");
    } else {
      toggleBtn.classList.remove("active");
    }
  }
  if (label && icon) {
    const user = vm ? vm.currentUser : null;
    const notifs = getComputedUserNotifications(user);
    label.textContent = isNotificationsOpen ? "✕ Ocultar" : `👁️ Ver (${notifs.length})`;
    icon.textContent = isNotificationsOpen ? "▴" : "▾";
  }
}

export function toggleProfilePinForm() {
  isPinFormOpen = !isPinFormOpen;
  const formBody = document.getElementById("profile-pin-form-body");
  const toggleBtn = document.getElementById("btn-toggle-pin-form");
  if (formBody) {
    formBody.style.display = isPinFormOpen ? "block" : "none";
  }
  if (toggleBtn) {
    toggleBtn.innerHTML = isPinFormOpen
      ? `<span>✕ Cerrar</span> <span>▴</span>`
      : `<span>🔑 Cambiar PIN</span> <span>▾</span>`;
    if (isPinFormOpen) {
      toggleBtn.classList.add("active");
    } else {
      toggleBtn.classList.remove("active");
    }
  }
}

export function cancelProfilePinUpdate(showAlert = true) {
  isPinFormOpen = false;
  const curEl = document.getElementById("input-pin-current");
  const newEl = document.getElementById("input-pin-new");
  const confEl = document.getElementById("input-pin-confirm");
  const formBody = document.getElementById("profile-pin-form-body");
  const toggleBtn = document.getElementById("btn-toggle-pin-form");

  if (curEl) curEl.value = "";
  if (newEl) newEl.value = "";
  if (confEl) confEl.value = "";
  if (formBody) formBody.style.display = "none";
  if (toggleBtn) {
    toggleBtn.innerHTML = `<span>🔑 Cambiar PIN</span> <span>▾</span>`;
    toggleBtn.classList.remove("active");
  }
  if (showAlert) {
    showToast("Modificación de PIN cancelada", "info");
  }
}

export function enableProfileNameEditing(scope = "drawer") {
  const prefix = scope === "page" ? "page-" : "";
  if (scope === "page") isEditingPageName = true;
  else isEditingProfileName = true;
  const viewBox = document.getElementById(`${prefix}profile-name-view-box`);
  const editBox = document.getElementById(`${prefix}profile-name-edit-box`);
  const input = document.getElementById(`${prefix}input-profile-name`);
  if (viewBox) {
    viewBox.classList.add("hidden");
    viewBox.style.setProperty("display", "none", "important");
  }
  if (editBox) {
    editBox.classList.add("active");
    editBox.style.setProperty("display", "flex", "important");
  }
  if (input) {
    input.focus();
    input.select();
  }
}

export function cancelProfileNameEditing(scope = "drawer") {
  const prefix = scope === "page" ? "page-" : "";
  if (scope === "page") isEditingPageName = false;
  else isEditingProfileName = false;
  const viewBox = document.getElementById(`${prefix}profile-name-view-box`);
  const editBox = document.getElementById(`${prefix}profile-name-edit-box`);
  const input = document.getElementById(`${prefix}input-profile-name`);
  if (input && vm && vm.currentUser) {
    input.value = vm.currentUser.displayName || "";
  }
  if (editBox) {
    editBox.classList.remove("active");
    editBox.style.setProperty("display", "none", "important");
  }
  if (viewBox) {
    viewBox.classList.remove("hidden");
    viewBox.style.setProperty("display", "flex", "important");
  }
}

export async function saveProfileDisplayName(scope = "drawer") {
  if (!vm || !vm.currentUser) return;
  const prefix = scope === "page" ? "page-" : "";
  const input = document.getElementById(`${prefix}input-profile-name`);
  if (!input) return;
  const newName = input.value.trim();
  if (!newName) {
    showToast("Por favor ingresa un nombre válido", "error");
    return;
  }

  vm.currentUser.displayName = newName;
  try {
    await FirestoreService.saveUser(vm.currentUser.toJSON());
    vm.notify();
    if (scope === "page") isEditingPageName = false;
    else isEditingProfileName = false;
    showToast("✓ Nombre de socio actualizado exitosamente", "success");
    renderProfileDrawer();
    renderProfileSection();
  } catch (e) {
    showToast("Error al guardar: " + e.message, "error");
  }
}

if (typeof window !== "undefined") {
  window.enableProfileNameEditing = enableProfileNameEditing;
  window.cancelProfileNameEditing = cancelProfileNameEditing;
}

export async function applyDrawerCurrency(newCurr) {
  if (!vm) return;
  try {
    await vm.setCurrency(newCurr);
    if (vm.currentUser) {
      vm.currentUser.setCurrency(newCurr);
      await FirestoreService.saveUser(vm.currentUser.toJSON());
    }
    showToast(`✓ Moneda establecida a ${newCurr} y guardada en tu cuenta`, "success");
    renderProfileDrawer();
    renderProfileSection();
  } catch (e) {
    showToast("Error al actualizar moneda: " + e.message, "error");
  }
}

export function toggleBannerPresetPicker(scope = "drawer") {
  const el = document.getElementById(scope === "page" ? "page-banner-presets-dropdown" : "banner-presets-dropdown");
  if (el) el.style.display = el.style.display === "none" ? "block" : "none";
}

export function toggleAvatarPresetPicker(scope = "drawer") {
  const el = document.getElementById(scope === "page" ? "page-avatar-presets-dropdown" : "avatar-presets-dropdown");
  if (el) el.style.display = el.style.display === "none" ? "block" : "none";
}

export async function selectBannerPreset(url) {
  if (!vm || !vm.currentUser) return;
  vm.currentUser.bannerUrl = url;
  try {
    await FirestoreService.saveUser(vm.currentUser.toJSON());
    showToast("✓ Fondo de portada actualizado", "success");
    renderProfileDrawer();
    renderProfileSection();
  } catch (e) {
    showToast("Error al guardar fondo: " + e.message, "error");
  }
}

export async function selectAvatarPreset(url) {
  if (!vm || !vm.currentUser) return;
  vm.currentUser.avatarUrl = url || "";
  try {
    await FirestoreService.saveUser(vm.currentUser.toJSON());
    showToast(url ? "✓ Foto de perfil actualizada" : "✓ Avatar restaurado a silueta neutra", "success");
    renderProfileDrawer();
    renderProfileSection();
  } catch (e) {
    showToast("Error al guardar foto: " + e.message, "error");
  }
}

export async function resetAvatarToDefault() {
  return selectAvatarPreset("");
}

export function handleAvatarFileInput(input) {
  if (!input.files || !input.files[0]) return;
  compressAndSaveImage(input.files[0], 240, 240, async (base64) => {
    if (!vm || !vm.currentUser) return;
    vm.currentUser.avatarUrl = base64;
    try {
      await FirestoreService.saveUser(vm.currentUser.toJSON());
      showToast("✓ Foto de perfil actualizada", "success");
      renderProfileDrawer();
      renderProfileSection();
    } catch (e) {
      showToast("Error al guardar imagen: " + e.message, "error");
    }
  });
}

export function handleBannerFileInput(input) {
  if (!input.files || !input.files[0]) return;
  compressAndSaveImage(input.files[0], 700, 260, async (base64) => {
    if (!vm || !vm.currentUser) return;
    vm.currentUser.bannerUrl = base64;
    try {
      await FirestoreService.saveUser(vm.currentUser.toJSON());
      showToast("✓ Fondo de portada actualizado", "success");
      renderProfileDrawer();
      renderProfileSection();
    } catch (e) {
      showToast("Error al guardar imagen: " + e.message, "error");
    }
  });
}

function compressAndSaveImage(file, maxW, maxH, callback) {
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      let w = img.width;
      let h = img.height;
      if (w > maxW || h > maxH) {
        const ratio = Math.min(maxW / w, maxH / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      callback(dataUrl);
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function validateNewPinStrength(newPin, currentPin) {
  if (!/^\d{4,6}$/.test(newPin)) {
    return "El nuevo PIN debe ser numérico de 4 a 6 dígitos";
  }
  if (newPin === String(currentPin)) {
    return "El nuevo PIN debe ser diferente a tu PIN actual";
  }
  if (/^(\d)\1+$/.test(newPin)) {
    return "Por seguridad, evita repetir el mismo dígito (ej: 0000 o 1111)";
  }
  const asc = "0123456789";
  const desc = "9876543210";
  if (asc.includes(newPin) || desc.includes(newPin)) {
    return "Por seguridad, evita secuencias predecibles (ej: 1234 o 4321)";
  }
  return null;
}

export async function executeProfilePinUpdate(scope = "drawer") {
  if (!vm || !vm.currentUser) return;
  const prefix = scope === "page" ? "page-" : "";
  const curEl = document.getElementById(`${prefix}input-pin-current`);
  const newEl = document.getElementById(`${prefix}input-pin-new`);
  const confEl = document.getElementById(`${prefix}input-pin-confirm`);

  const currentPin = curEl ? curEl.value.trim() : "";
  const newPin = newEl ? newEl.value.trim() : "";
  const confirmPin = confEl ? confEl.value.trim() : "";

  if (!currentPin) {
    showToast("Ingresa tu PIN actual", "error");
    return;
  }
  if (currentPin !== String(vm.currentUser.pin)) {
    showToast("El PIN actual es incorrecto", "error");
    return;
  }
  const strengthError = validateNewPinStrength(newPin, currentPin);
  if (strengthError) {
    showToast(strengthError, "error");
    return;
  }
  if (newPin !== confirmPin) {
    showToast("Los nuevos PIN no coinciden", "error");
    return;
  }

  vm.currentUser.pin = newPin;
  try {
    await FirestoreService.saveUser(vm.currentUser.toJSON());
    showToast("✓ PIN de seguridad actualizado con éxito", "success");
    if (curEl) curEl.value = "";
    if (newEl) newEl.value = "";
    if (confEl) confEl.value = "";
    if (scope !== "page") cancelProfilePinUpdate(false);
    renderProfileSection();
  } catch (e) {
    showToast("Error al actualizar PIN: " + e.message, "error");
  }
}

function getUserNotifStorageKey(user) {
  const baseKey = user && user.uid ? `melty_read_notifications_${user.uid}` : "melty_read_notifications_guest";
  return getStorageKey(baseKey);
}

function getMergedReadNotificationIds(user) {
  let scopedList = [];
  const storageKey = getUserNotifStorageKey(user);
  const legacyGlobalKey = getStorageKey("melty_read_notifications");
  let hasScoped = false;
  try {
    const rawScoped = localStorage.getItem(storageKey);
    if (rawScoped !== null) {
      hasScoped = true;
      const parsed = JSON.parse(rawScoped);
      if (Array.isArray(parsed)) scopedList = parsed;
    }
    if (!hasScoped && user && user.uid) {
      const legacyRaw = localStorage.getItem(legacyGlobalKey) || localStorage.getItem("melty_read_notifications");
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw);
        if (Array.isArray(legacyParsed) && legacyParsed.length > 0) {
          scopedList = legacyParsed;
          localStorage.setItem(storageKey, JSON.stringify(Array.from(new Set(legacyParsed.map(String)))));
          localStorage.removeItem(legacyGlobalKey);
          localStorage.removeItem("melty_read_notifications");
        }
      }
    }
  } catch (e) {}

  const modelList = (user && Array.isArray(user.readNotifications)) ? user.readNotifications : [];
  return Array.from(new Set([...modelList, ...scopedList].map(id => String(id)).filter(Boolean)));
}

async function persistReadNotificationIds(user, newIds) {
  const existing = getMergedReadNotificationIds(user);
  const merged = Array.from(new Set([...existing, ...(newIds || []).map(id => String(id)).filter(Boolean)]));
  const legacyGlobalKey = getStorageKey("melty_read_notifications");
  try {
    localStorage.setItem(getUserNotifStorageKey(user), JSON.stringify(merged));
    localStorage.removeItem(legacyGlobalKey);
    localStorage.removeItem("melty_read_notifications");
  } catch (e) {}
  if (user) {
    user.readNotifications = merged;
    try {
      await FirestoreService.saveUser(user.toJSON());
    } catch (e) {}
  }
  return merged;
}

function getCatalogProductsList() {
  if (vm && Array.isArray(vm.catalog) && vm.catalog.length > 0) {
    return vm.catalog;
  }
  try {
    const snap = FirestoreService.getSnapshot();
    if (snap && snap.rewards) {
      return Object.values(snap.rewards);
    }
  } catch (e) {}
  return [];
}

function getComputedUserNotifications(user) {
  const readList = getMergedReadNotificationIds(user);
  const pts = user ? (user.wiredPoints || 0) : 0;
  const products = getCatalogProductsList();
  
  const notifs = [];

  // Filtrar productos del catálogo activos (no agotados) con orden determinista
  const activeProducts = products
    .filter(p => p.status !== "SOLD_OUT" && p.rewardType !== "INCOMING")
    .sort((a, b) => {
      const da = String(a.createdAt || a.created_at || "");
      const db = String(b.createdAt || b.created_at || "");
      if (da !== db) return da.localeCompare(db);
      return String(a.id || "").localeCompare(String(b.id || ""));
    });

  // 1. PRODUCTOS EN CAMINO / PREVENTA (INCOMING)
  const incomingProds = products
    .filter(p => p.rewardType === "INCOMING" || p.status === "INCOMING")
    .sort((a, b) => String(a.id || "").localeCompare(String(b.id || "")));
  incomingProds.forEach(prod => {
    const notifId = `notif-incoming-${prod.id}`;
    notifs.push({
      id: notifId,
      icon: "📦",
      title: "Próximamente en Camino",
      desc: `"${prod.title}" viene en camino al club. ¡Prepara tus puntos para reservarlo!`,
      time: "En camino",
      targetRewardId: prod.id,
      badgeText: "PREVENTA",
      read: readList.includes(notifId)
    });
  });

  // 2. NUEVOS PRODUCTOS REALES EN CATÁLOGO
  if (activeProducts.length > 0) {
    const recentProds = activeProducts.slice(-2).reverse();
    recentProds.forEach(prod => {
      const notifId = `notif-new-${prod.id}`;
      notifs.push({
        id: notifId,
        icon: "🎁",
        title: "Nuevo en Catálogo",
        desc: `"${prod.title}" ya disponible para canje en The Wired Club.`,
        time: "Nuevo",
        targetRewardId: prod.id,
        badgeText: "NUEVO",
        read: readList.includes(notifId)
      });
    });
  }

  // 3. CAMBIOS DE PRECIO / DESCUENTOS DISPONIBLES CON PUNTOS
  if (activeProducts.length > 0) {
    const bestDiscountProd = [...activeProducts].sort((a, b) => (b.maxDiscountPct || 0) - (a.maxDiscountPct || 0))[0];
    const maxDiscount = bestDiscountProd.maxDiscountPct || 50;

    if (pts > 0) {
      const notifId = `notif-pts-discount-${bestDiscountProd.id}`;
      notifs.push({
        id: notifId,
        icon: "🏷️",
        title: "Descuento con tus Puntos",
        desc: `Tienes ${pts.toLocaleString()} Wired Points listos para aplicar hasta un ${maxDiscount}% de descuento en "${bestDiscountProd.title}".`,
        time: "Hoy",
        targetRewardId: bestDiscountProd.id,
        badgeText: `${maxDiscount}% OFF`,
        read: readList.includes(notifId)
      });
    } else {
      const notifId = `notif-pts-explore-${bestDiscountProd.id}`;
      notifs.push({
        id: notifId,
        icon: "🏷️",
        title: "Descuentos Disponibles",
        desc: `Acumula puntos en tus compras para canjear hasta un ${maxDiscount}% de descuento en artículos como "${bestDiscountProd.title}".`,
        time: "Hoy",
        targetRewardId: bestDiscountProd.id,
        badgeText: `${maxDiscount}% OFF`,
        read: readList.includes(notifId)
      });
    }
  }

  // 4. COMBOS Y AHORRO ESPECIAL
  const comboProds = products
    .filter(p => p.rewardType === "COMBO" || (typeof p.isCombo === "function" && p.isCombo()))
    .sort((a, b) => String(a.id || "").localeCompare(String(b.id || "")));
  comboProds.forEach(prod => {
    const notifId = `notif-combo-${prod.id}`;
    notifs.push({
      id: notifId,
      icon: "⚡",
      title: "Combo Especial Gaming",
      desc: `"${prod.title}" disponible en paquete con precio y ahorro especial.`,
      time: "Oferta",
      targetRewardId: prod.id,
      badgeText: "COMBO",
      read: readList.includes(notifId)
    });
  });

  // 5. ESTADO DE CYBERPASS DEL SOCIO
  if (user && user.displayName) {
    const notifId = `notif-pass-${user.uid || user.phone || "active"}`;
    notifs.push({
      id: notifId,
      icon: "⚡",
      title: "CyberPass Activo",
      desc: `Socio ${user.displayName} (${user.tier || 'NAVI_USER'}) verificado en The Wired Club.`,
      time: "Reciente",
      targetRewardId: null,
      badgeText: "ACTIVO",
      read: readList.includes(notifId)
    });
  }

  return notifs;
}

export async function handleNotificationClick(notifId) {
  const user = vm ? vm.currentUser : null;
  await persistReadNotificationIds(user, [notifId]);
  updateNotificationsBadge();

  const notifs = getComputedUserNotifications(user);
  const notif = notifs.find(n => n.id === notifId);

  // Cerrar el drawer si estaba abierto y refrescar vistas
  closeMobileProfileDrawer();
  renderProfileSection();

  // Si tiene un producto destino, abrir directamente su vista detallada
  if (notif && notif.targetRewardId) {
    setTimeout(() => {
      if (typeof window.openProductSpecsModal === "function") {
        window.openProductSpecsModal(notif.targetRewardId);
      }
    }, 200);
  } else {
    showToast("✓ " + (notif ? notif.title : "Notificación leída"), "info");
  }
}

export async function markAllNotificationsRead() {
  const user = vm ? vm.currentUser : null;
  const notifs = getComputedUserNotifications(user);
  const notifIds = notifs.map(n => n.id);
  await persistReadNotificationIds(user, notifIds);
  updateNotificationsBadge();
  showToast("✓ Todas las notificaciones marcadas como leídas", "info");
  renderProfileDrawer();
  renderProfileSection();
}

export function updateNotificationsBadge() {
  const user = vm ? vm.currentUser : null;
  let unread = 0;
  if (user) {
    const list = getComputedUserNotifications(user);
    unread = list.filter(n => !n.read).length;
  }

  const badgeEls = document.querySelectorAll(".drawer-notif-badge-indicator");
  badgeEls.forEach(el => {
    if (unread > 0) {
      el.textContent = String(unread);
      el.style.display = "inline-flex";
      if (el.classList) el.classList.remove("is-empty");
    } else {
      el.textContent = "0";
      el.style.display = "none";
      if (el.classList) el.classList.add("is-empty");
    }
  });
}

export function toggleProfileLogoutConfirm() {
  isLogoutConfirmOpen = !isLogoutConfirmOpen;
  renderProfileSection();
}

export function renderProfileSection() {
  const container = document.getElementById("profile-page-body");
  if (!container) return;

  const user = vm ? vm.currentUser : null;
  updateNotificationsBadge();

  if (!user) {
    container.innerHTML = `
      <div class="lain-card profile-guest-panel">
        <div class="tech-corner top-left">+</div>
        <div class="tech-corner top-right">+</div>
        <div class="tech-corner bottom-left">+</div>
        <div class="tech-corner bottom-right">+</div>
        <div class="profile-guest-avatar-preview">
          <img src="${DEFAULT_NEUTRAL_AVATAR_SVG}" alt="Avatar neutro por defecto" width="84" height="84" class="profile-page-avatar-img">
        </div>
        <h2 class="profile-guest-heading">Tu Apartado de Perfil y Seguridad</h2>
        <p class="profile-guest-sub">Inicia sesión con tu número de WhatsApp o crea tu CyberPass para personalizar tu avatar, gestionar tu PIN de seguridad y consultar tus notificaciones sincronizadas.</p>
        <div class="profile-guest-cta-row">
          <button type="button" class="btn-primary" onclick="openAuthModal('login')">⚡ Iniciar Sesión / Registro</button>
          <button type="button" class="btn-secondary" onclick="openClientCameraScanner()">📷 Escanear Factura</button>
        </div>
      </div>
    `;
    return;
  }

  const currentCurrency = (vm.preferredCurrency || user.currency || "USD").toUpperCase();
  const avatarUrl = user.avatarUrl || DEFAULT_NEUTRAL_AVATAR_SVG;
  const bannerUrl = user.bannerUrl || "https://images.unsplash.com/photo-1508739773434-c26b3d09e071?auto=format&fit=crop&w=900&q=80";
  const userNotifications = getComputedUserNotifications(user);
  const unreadCount = userNotifications.filter(n => !n.read).length;
  const pushPerm = PushNotificationService.getPermission();
  const isPushGranted = pushPerm === "granted";
  const phoneDisplay = user.phone ? `+505 ${FirestoreService.formatPhoneDisplay(user.phone)}` : "No registrado";

  container.innerHTML = `
    <div class="profile-page-grid">
      <div class="profile-page-col-main">
        <div class="lain-card profile-identity-card">
          <div class="tech-corner top-left">+</div>
          <div class="tech-corner top-right">+</div>
          <div class="profile-banner-wrap profile-page-banner" style="background-image: url('${bannerUrl}');">
            <div class="profile-banner-overlay"></div>
            <button type="button" class="btn-edit-banner" onclick="toggleBannerPresetPicker('page')" title="Cambiar imagen de portada">
              <span>🖼️ Cambiar Fondo</span>
            </button>
            <div class="banner-presets-dropdown" id="page-banner-presets-dropdown" style="display:none;">
              <div class="presets-grid">
                ${BANNER_PRESETS.map(b => `
                  <div class="preset-item" onclick="selectBannerPreset('${b.url}')" style="background-image: url('${b.url}');">
                    <span>${b.label}</span>
                  </div>
                `).join("")}
              </div>
              <label class="preset-upload-label">
                📁 Subir mi propia imagen
                <input type="file" accept="image/*" style="display:none;" onchange="handleBannerFileInput(this)" aria-label="Subir portada personalizada">
              </label>
            </div>

            <div class="profile-avatar-wrap profile-page-avatar-wrap">
              <img src="${avatarUrl}" alt="Avatar del socio" width="84" height="84" class="profile-avatar-img" onerror="this.onerror=null;this.src='${DEFAULT_NEUTRAL_AVATAR_SVG}'">
              <button type="button" class="btn-edit-avatar" onclick="toggleAvatarPresetPicker('page')" title="Cambiar foto de perfil">📷</button>
              <div class="avatar-presets-dropdown" id="page-avatar-presets-dropdown" style="display:none;">
                <div class="avatar-presets-grid">
                  ${AVATAR_PRESETS.map(a => `
                    <img src="${a.url}" alt="${a.label}" width="40" height="40" loading="lazy" decoding="async" class="avatar-preset-opt" onclick="selectAvatarPreset('${a.id === 'neutro' ? '' : a.url}')" title="${a.label}">
                  `).join("")}
                </div>
                <label class="preset-upload-label" style="font-size: 0.65rem; margin-top: 4px;">
                  📁 Subir foto
                  <input type="file" accept="image/*" style="display:none;" onchange="handleAvatarFileInput(this)" aria-label="Subir foto de perfil">
                </label>
                ${user.avatarUrl ? `
                  <button type="button" class="preset-upload-label" style="width: 100%; font-size: 0.62rem; margin-top: 4px; background: #0f172a; color: #cbd5e1; border-style: solid;" onclick="resetAvatarToDefault()">
                    ↺ Silueta neutra
                  </button>
                ` : ''}
              </div>
            </div>
          </div>

          <div class="profile-page-identity-body">
            <div id="page-profile-name-view-box" class="profile-name-view-box ${isEditingPageName ? 'hidden' : ''}" style="display: ${isEditingPageName ? 'none' : 'flex'};">
              <h3 class="profile-display-name" style="font-size: 1.25rem;">${escapeHtml(user.displayName)}</h3>
              <button type="button" class="btn-edit-name-trigger" onclick="enableProfileNameEditing('page')" title="Modificar nombre de socio">
                <span>✏️</span> <span>Editar nombre</span>
              </button>
            </div>

            <div id="page-profile-name-edit-box" class="profile-name-edit-box ${isEditingPageName ? 'active' : ''}" style="display: ${isEditingPageName ? 'flex' : 'none'};">
              <label class="pin-field-label" for="page-input-profile-name">Nombre visible</label>
              <input type="text" id="page-input-profile-name" class="profile-name-input" value="${escapeHtml(user.displayName)}" placeholder="Tu nombre" maxlength="35" onkeydown="if(event.key==='Enter') saveProfileDisplayName('page'); if(event.key==='Escape') cancelProfileNameEditing('page');" aria-label="Nombre visible del socio">
              <div class="profile-name-edit-actions">
                <button type="button" class="btn-cancel-name" onclick="cancelProfileNameEditing('page')">✕ Cancelar</button>
                <button type="button" class="btn-save-name" onclick="saveProfileDisplayName('page')">💾 Guardar</button>
              </div>
            </div>

            <div class="profile-meta-badges" style="margin-bottom: 0.85rem;">
              <span class="profile-tier-badge">${user.tier || 'NAVI_USER'}</span>
              <span class="profile-code-badge">${user.memberCode || 'MC-DEMO'}</span>
              <span class="profile-pts-badge">${user.wiredPoints.toLocaleString()} WP</span>
            </div>

            <div class="profile-summary-stats-grid">
              <div class="profile-summary-stat">
                <span class="stat-k">Teléfono WhatsApp</span>
                <span class="stat-v">${phoneDisplay}</span>
              </div>
              <div class="profile-summary-stat">
                <span class="stat-k">Equivalente en Canjes</span>
                <span class="stat-v">$${(user.wiredPoints / 50).toFixed(2)} USD</span>
              </div>
            </div>

            <div class="profile-page-subsection">
              <div class="drawer-section-title" style="margin-bottom: 0.45rem;">
                <span>💵 MONEDA PREFERIDA</span>
                <span class="section-tag-live">SYNC BD</span>
              </div>
              <div class="profile-currency-selector">
                <button type="button" class="currency-chip ${currentCurrency === 'USD' ? 'active' : ''}" onclick="applyDrawerCurrency('USD')">
                  <span class="chip-symbol">$</span>
                  <span class="chip-text">Dólares (USD)</span>
                </button>
                <button type="button" class="currency-chip ${currentCurrency === 'NIO' ? 'active' : ''}" onclick="applyDrawerCurrency('NIO')">
                  <span class="chip-symbol">C$</span>
                  <span class="chip-text">Córdobas (NIO · 1:37)</span>
                </button>
              </div>
            </div>

            <div class="profile-page-subsection">
              <div class="profile-avatar-actions-row">
                <label class="btn-secondary profile-upload-btn" style="cursor: pointer;">
                  📷 Subir Foto Propia
                  <input type="file" accept="image/*" style="display:none;" onchange="handleAvatarFileInput(this)" aria-label="Cargar foto de perfil">
                </label>
                ${user.avatarUrl ? `
                  <button type="button" class="btn-secondary" onclick="resetAvatarToDefault()">↺ Usar Silueta Neutra</button>
                ` : ''}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="profile-page-col-side">
        <div class="lain-card profile-security-card">
          <div class="tech-corner top-left">+</div>
          <div class="tech-corner top-right">+</div>
          <div class="profile-card-head">
            <span class="badge-navi">SEGURIDAD DE CUENTA</span>
            <span class="profile-session-pill">🟢 Sesión Activa</span>
          </div>

          <div class="profile-session-info-box">
            <div class="session-info-row">
              <span>Dispositivo actual:</span>
              <strong>Navegador conectado (${escapeHtml(user.memberCode || 'CyberPass')})</strong>
            </div>
            <div class="session-info-row">
              <span>Método de acceso:</span>
              <strong>WhatsApp + PIN numérico</strong>
            </div>
            <p class="session-info-note">Tu sesión permanece activa en este navegador. Nunca compartas tu PIN ni códigos de factura con terceros.</p>
          </div>

          <form id="page-pin-form-body" class="profile-security-form-box" onsubmit="event.preventDefault(); executeProfilePinUpdate('page');" autocomplete="on">
            <input type="text" name="username" value="${user.phone || 'client'}" autocomplete="username" style="display: none;" tabindex="-1" aria-hidden="true" aria-label="Usuario">
            <div class="pin-vault-badge">
              <span class="vault-badge-icon">🛡️</span>
              <span class="vault-badge-text">Define un PIN numérico de 4 a 6 dígitos (no trivial ni repetido)</span>
            </div>

            <div class="pin-field-group">
              <label class="pin-field-label" for="page-input-pin-current">🔑 PIN Actual</label>
              <div class="pin-input-wrapper">
                <input type="password" id="page-input-pin-current" name="current_pin" class="profile-pin-input" maxlength="8" placeholder="Ingresa tu PIN actual" autocomplete="current-password" inputmode="numeric" aria-label="PIN actual">
                <button type="button" class="btn-pin-toggle-visibility" onclick="toggleClientPinVisibility('page-input-pin-current', this)" title="Ver / ocultar PIN">👁️</button>
              </div>
            </div>

            <div class="pin-field-group">
              <div class="pin-label-row">
                <label class="pin-field-label" for="page-input-pin-new">✨ Nuevo PIN</label>
                <span class="pin-label-helper">4 a 6 dígitos</span>
              </div>
              <div class="pin-input-wrapper">
                <input type="password" id="page-input-pin-new" name="new_pin" class="profile-pin-input" maxlength="6" placeholder="Ej: 4829" autocomplete="new-password" inputmode="numeric" aria-label="Nuevo PIN">
                <button type="button" class="btn-pin-toggle-visibility" onclick="toggleClientPinVisibility('page-input-pin-new', this)" title="Ver / ocultar PIN">👁️</button>
              </div>
            </div>

            <div class="pin-field-group">
              <label class="pin-field-label" for="page-input-pin-confirm">🔒 Confirmar Nuevo PIN</label>
              <div class="pin-input-wrapper">
                <input type="password" id="page-input-pin-confirm" name="confirm_pin" class="profile-pin-input" maxlength="6" placeholder="Repite tu nuevo PIN" autocomplete="new-password" inputmode="numeric" aria-label="Confirmar nuevo PIN">
                <button type="button" class="btn-pin-toggle-visibility" onclick="toggleClientPinVisibility('page-input-pin-confirm', this)" title="Ver / ocultar PIN">👁️</button>
              </div>
            </div>

            <div class="pin-actions-row">
              <button type="submit" class="btn-save-pin">✓ Actualizar PIN de Seguridad</button>
            </div>
          </form>

          <div class="profile-recovery-box">
            <span class="recovery-title">¿Olvidaste tu PIN o cambiaste de teléfono?</span>
            <p class="recovery-desc">Solicita restablecimiento presencial en el mostrador de MeltyDeays Juigalpa o mediante nuestro <a href="https://api.whatsapp.com/send?phone=50558438412&text=Hola%20MeltyDeays%2C%20necesito%20recuperar%20mi%20PIN%20de%20socio" target="_blank" rel="noopener noreferrer">WhatsApp de soporte (+505 5843-8412)</a>.</p>
          </div>

          <div class="profile-logout-zone">
            ${isLogoutConfirmOpen ? `
              <div class="logout-confirm-box">
                <span>¿Confirmas cerrar tu sesión en este navegador?</span>
                <div class="logout-confirm-btns">
                  <button type="button" class="btn-secondary" onclick="toggleProfileLogoutConfirm()">Cancelar</button>
                  <button type="button" class="btn-primary" style="background: #dc2626; border-color: #991b1b;" onclick="toggleProfileLogoutConfirm(); logoutClient();">Sí, Cerrar Sesión</button>
                </div>
              </div>
            ` : `
              <button type="button" class="drawer-action-btn btn-danger-action" onclick="toggleProfileLogoutConfirm()">
                <span>🚪</span> <span>Cerrar Sesión en este Navegador</span>
              </button>
            `}
          </div>
        </div>

        <div class="lain-card profile-notifications-card">
          <div class="tech-corner top-left">+</div>
          <div class="tech-corner top-right">+</div>
          <div class="profile-card-head">
            <span class="badge-navi">🔔 CENTRO DE NOTIFICACIONES</span>
            ${unreadCount > 0 ? `<button type="button" class="btn-mark-all-read" onclick="markAllNotificationsRead()">✓ Marcar todas leídas (${unreadCount})</button>` : '<span class="profile-all-read-tag">✓ Al día</span>'}
          </div>

          <div class="profile-notifications-list">
            ${userNotifications.map(n => `
              <div class="profile-notification-card ${n.read ? 'read' : 'unread'}" onclick="handleNotificationClick('${n.id}')">
                <div class="notif-icon-col">${n.icon}</div>
                <div class="notif-body-col">
                  <div class="notif-title-row">
                    <span class="notif-title">${n.title}</span>
                    <div style="display: flex; align-items: center; gap: 4px;">
                      ${!n.read ? '<span class="notif-unread-dot" title="No leída">●</span>' : ''}
                      <span class="notif-time">${n.time}</span>
                    </div>
                  </div>
                  <div class="notif-desc">${n.desc}</div>
                  <div class="notif-action-row">
                    ${n.badgeText ? `<span class="notif-badge-pill">${n.badgeText}</span>` : ''}
                    ${n.targetRewardId ? `<span class="notif-link-hint">Ver producto ➔</span>` : ''}
                  </div>
                </div>
              </div>
            `).join("")}
          </div>

          <div class="chrome-push-box ${isPushGranted ? 'granted' : 'pending'}" style="margin-top: 0.75rem;">
            <div class="chrome-push-header">
              <span class="chrome-push-icon">${isPushGranted ? '🟢' : '📲'}</span>
              <span class="chrome-push-title">${isPushGranted ? 'Avisos en Google Chrome: ACTIVOS' : 'Avisos en Google Chrome (Móvil)'}</span>
            </div>
            ${isPushGranted ? `
              <button type="button" class="btn-chrome-push-test" onclick="testChromePushNotification()">🔔 Probar aviso en mi teléfono</button>
            ` : `
              <button type="button" class="btn-chrome-push-enable" onclick="requestChromePushPermission()">⚡ Activar Avisos en Chrome</button>
            `}
          </div>
        </div>
      </div>
    </div>
  `;
}

export async function requestChromePushPermission() {
  const res = await PushNotificationService.requestPermission();
  if (res === "granted") {
    showToast("✓ ¡Avisos de Google Chrome activados con éxito!", "success");
    const products = getCatalogProductsList();
    const targetProd = products.find(r => r.status !== "SOLD_OUT") || products[0];
    await PushNotificationService.sendNotification({
      title: "⚡ MeltyDeays · The Wired Club",
      body: targetProd 
        ? `🎉 ¡Avisos en Chrome activados! Recibirás alertas inmediatas sobre novedades como "${targetProd.title}" y cambios de precio.`
        : "🎉 ¡Avisos en Chrome activados! Te avisaremos de nuevos productos y descuentos gaming en tu teléfono.",
      rewardId: targetProd?.id || null
    });
    renderProfileDrawer();
    renderProfileSection();
  } else if (res === "denied") {
    showToast("Las notificaciones están bloqueadas en tu Google Chrome. Habilítalas en Configuración de sitios.", "error");
  }
}

export async function testChromePushNotification() {
  const products = getCatalogProductsList();
  const targetProd = products.find(r => r.status !== "SOLD_OUT") || products[0];
  const sent = await PushNotificationService.sendNotification({
    title: "🔥 ¡Novedades MeltyDeays!",
    body: targetProd
      ? `🎮 "${targetProd.title}" con hasta ${targetProd.maxDiscountPct || 50}% OFF disponible en The Wired Club.`
      : "🎮 Nuevos artículos y descuentos disponibles en The Wired Club.",
    rewardId: targetProd?.id || null
  });
  if (sent) {
    showToast("✓ Aviso enviado a tu teléfono vía Google Chrome", "success");
  } else {
    showToast("No se pudo enviar. Verifica los permisos de tu navegador.", "error");
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
