import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setupTestEnvironment } from './e2e/harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

async function run() {
  const { win, doc, localStorage } = setupTestEnvironment('index.html');
  const indexHtml = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf8');
  const clientCss = fs.readFileSync(path.join(PROJECT_ROOT, 'css/client.css'), 'utf8');

  // 1. Desktop & Mobile bell visibility and clean profile buttons in index.html + CSS
  assert.ok(indexHtml.includes('id="btn-mobile-notif-bell"'), 'Bell button must exist');
  assert.ok(indexHtml.includes('id="mobile-bell-notif-badge"'), 'Bell badge must exist');
  assert.ok(!clientCss.match(/\.btn-mobile-notif-bell\s*\{\s*display:\s*none;/), 'Bell button must not be hidden on desktop');
  assert.ok(indexHtml.includes('id="drawer-notifications"'), 'Dedicated notifications drawer must exist');
  assert.ok(!doc.getElementById('drawer-notifications').classList.contains('drawer-mobile-profile'), 'Notifications drawer must not share .drawer-mobile-profile');

  const menuToggle = doc.getElementById('btn-mobile-menu-toggle');
  const fabBtn = doc.getElementById('fab-mobile-menu');
  assert.ok(!menuToggle.innerHTML.includes('drawer-notif-badge-indicator'), 'Hamburger menu must not show notification badge');
  assert.ok(!fabBtn.innerHTML.includes('drawer-notif-badge-indicator'), 'FAB profile button must not show notification badge');

  // 2. Load UserModel, env, ModalHistoryManager, and CustomerProfileDrawer
  const { getStorageKey } = await import(pathToFileURL(path.join(PROJECT_ROOT, 'js/config/env.js')).href + `?t=${Date.now()}`);
  const { UserModel } = await import(pathToFileURL(path.join(PROJECT_ROOT, 'js/models/UserModel.js')).href + `?t=${Date.now()}`);
  const { initModalHistoryListener, closeTopmostOpenModal, isAnyModalOpen } = await import(
    pathToFileURL(path.join(PROJECT_ROOT, 'js/utils/ModalHistoryManager.js')).href + `?t=${Date.now()}`
  );
  const drawerMod = await import(pathToFileURL(path.join(PROJECT_ROOT, 'js/views/customer/CustomerProfileDrawer.js')).href + `?t=${Date.now()}`);

  win.openMobileProfileDrawer = drawerMod.openMobileProfileDrawer;
  win.closeMobileProfileDrawer = drawerMod.closeMobileProfileDrawer;
  win.openNotificationsCenter = drawerMod.openNotificationsCenter;
  win.closeNotificationsCenter = drawerMod.closeNotificationsCenter;
  initModalHistoryListener();

  const user = new UserModel({
    uid: 'u-notif-sep-1',
    displayName: 'Carlos Mendoza',
    phone: '88881234',
    wiredPoints: 500,
    readNotifications: []
  });
  const catalog = [
    { id: 'rew-1', title: 'Mouse Gamer RGB', status: 'ACTIVE', rewardType: 'PARTIAL_DISCOUNT', maxDiscountPct: 40, createdAt: '2026-01-01' },
    { id: 'rew-2', title: 'Combo Teclado + Mouse', status: 'ACTIVE', rewardType: 'COMBO', maxDiscountPct: 25, isCombo: () => true, createdAt: '2026-01-02' }
  ];
  const mockVm = { currentUser: user, preferredCurrency: 'USD', catalog, notify: () => {} };

  drawerMod.initCustomerProfileDrawer({ vm: mockVm, showToast: () => {} });

  // 3. Profile section & drawer contain NO notifications
  drawerMod.renderProfileSection();
  drawerMod.openMobileProfileDrawer();
  const profileTabHtml = doc.getElementById('profile-page-body').innerHTML;
  const profileDrawerHtml = doc.getElementById('drawer-profile-body').innerHTML;

  for (const forbidden of ['profile-notifications-list', 'profile-notifications-card', 'profile-notifications-section', 'CENTRO DE NOTIFICACIONES', 'markAllNotificationsRead']) {
    assert.ok(!profileTabHtml.includes(forbidden), `#profile-page-body must not contain ${forbidden}`);
    assert.ok(!profileDrawerHtml.includes(forbidden), `#drawer-profile-body must not contain ${forbidden}`);
  }
  assert.ok(profileTabHtml.includes('SEGURIDAD DE CUENTA') && profileTabHtml.includes('Carlos Mendoza'), 'Profile page preserves identity & security');
  assert.ok(profileDrawerHtml.includes('SEGURIDAD Y PIN') && profileDrawerHtml.includes('Carlos Mendoza'), 'Profile drawer preserves identity & security');

  // 4. Opening Notifications closes Profile Drawer and renders notifications exclusively in #notifications-center-body
  drawerMod.openMobileNotifications();
  const notifDrawer = doc.getElementById('drawer-notifications');
  const profileDrawer = doc.getElementById('drawer-mobile-profile');
  assert.ok(notifDrawer.classList.contains('open'), 'Notifications drawer opens');
  assert.ok(!profileDrawer.classList.contains('open'), 'Profile drawer closes when notifications open');
  assert.strictEqual(isAnyModalOpen(), true, 'ModalHistoryManager tracks notifications drawer');

  const notifBodyHtml = doc.getElementById('notifications-center-body').innerHTML;
  assert.ok(notifBodyHtml.includes('Mouse Gamer RGB') && notifBodyHtml.includes('profile-notifications-list'), 'Notifications center renders catalog notifications');

  // 5. Dual readNotifications persistence + badge update
  const bellBadge = doc.getElementById('mobile-bell-notif-badge');
  const initialUnread = Number(bellBadge.textContent);
  assert.ok(initialUnread > 0, `Bell badge must show unread count (got ${initialUnread})`);

  await drawerMod.handleNotificationClick('notif-new-rew-1');
  assert.ok(user.readNotifications.includes('notif-new-rew-1'), 'UserModel.readNotifications updated on click');
  const savedLocal = JSON.parse(localStorage.getItem(getStorageKey('melty_read_notifications_u-notif-sep-1')));
  assert.ok(Array.isArray(savedLocal) && savedLocal.includes('notif-new-rew-1'), 'localStorage scoped readNotifications updated');
  assert.ok(!notifDrawer.classList.contains('open'), 'Notifications drawer closes after clicking notification');

  // Re-open, test markAllNotificationsRead and back-navigation close
  drawerMod.openNotificationsCenter();
  await drawerMod.markAllNotificationsRead();
  assert.strictEqual(bellBadge.textContent, '0', 'Badge resets to 0 after marking all read');
  assert.strictEqual(bellBadge.style.display, 'none', 'Badge hides when 0 unread');
  assert.strictEqual(closeTopmostOpenModal(), true, 'Back navigation closes notifications drawer');
  assert.ok(!notifDrawer.classList.contains('open'), 'Notifications drawer closed via closeTopmostOpenModal');

  // 6. History stack consistency on rapid drawer <-> drawer & drawer -> modal transitions
  const historyStack = [{ modalOpen: false }];
  win.history = {
    get state() { return historyStack[historyStack.length - 1]; },
    pushState(s) { historyStack.push(s); },
    replaceState(s) { historyStack[historyStack.length - 1] = s; },
    back() { if (historyStack.length > 1) historyStack.pop(); }
  };
  drawerMod.openNotificationsCenter();
  drawerMod.openMobileProfileDrawer();
  drawerMod.openNotificationsCenter();
  assert.strictEqual(historyStack.length, 2, 'Switching drawers replaces state instead of piling history entries');
  assert.strictEqual(win.history.state?.modalId, 'drawer-notifications', 'Active history state tracks notifications drawer');
  closeTopmostOpenModal();
  win.history.back();
  assert.strictEqual(historyStack.length, 1, 'Single back returns cleanly to base state after switching drawers');
  assert.strictEqual(isAnyModalOpen(), false, 'No modal remains open after back navigation');

  console.log('✓ Separación Perfil/Notificaciones (PC y Móvil) y persistencia readNotifications: 100% OK');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
