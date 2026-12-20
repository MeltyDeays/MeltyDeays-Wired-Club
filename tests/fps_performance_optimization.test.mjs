/**
 * TEST SUITE: OPTIMIZACIÓN DE RENDIMIENTO Y 60/120 FPS (HAIBANE EN CAMINO & CATÁLOGO)
 * Valida técnicamente las optimizaciones de aceleración gráfica por hardware (GPU),
 * desacoplamiento de reflows, descarte de filtros continuos y eliminación de bloqueos de scroll.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { setupTestEnvironment } from './e2e/harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

let totalChecks = 0;
let passedChecks = 0;
let failedChecks = 0;

function check(condition, message) {
  totalChecks++;
  if (!condition) {
    failedChecks++;
    console.error(`  ❌ FAILED: ${message}`);
    throw new Error(message);
  } else {
    passedChecks++;
    console.log(`  ✓ ${message}`);
  }
}

async function runTestSuite() {
  console.log('╔════════════════════════════════════════════════════════════════════╗');
  console.log('║   TEST SUITE: OPTIMIZACIÓN TÉCNICA DE FPS Y RENDERIZADO GPU        ║');
  console.log('╚════════════════════════════════════════════════════════════════════╝\n');

  // =========================================================================
  // 1. VERIFICACIÓN DE CSS CONTAINMENT Y ACELERACIÓN GPU EN css/client.css
  // =========================================================================
  console.log('--- 1. CSS CONTAINMENT Y HARDWARE ACCELERATION EN client.css ---');
  const clientCss = fs.readFileSync(path.join(PROJECT_ROOT, 'css/client.css'), 'utf8');

  check(clientCss.includes('content-visibility: auto'),
    '.reward-card declara content-visibility: auto para renderizado diferido de tarjetas fuera de pantalla');
  check(clientCss.includes('contain-intrinsic-size: 0 420px'),
    '.reward-card declara contain-intrinsic-size para preservar altura de scroll sin reflow');
  check(clientCss.includes('contain: layout paint'),
    '.reward-incoming-stamp-container declara contain: layout paint para aislar animaciones');
  check(clientCss.includes('will-change: transform, opacity'),
    '.godray-beam y .haibane-sparkle cuentan con will-change para capas dedicadas en GPU');

  // Comprobar que no hay animación de left en shimmer
  const shimmerMatch = clientCss.match(/@keyframes haibaneShimmerSweep\s*\{([\s\S]*?)\}/);
  check(shimmerMatch !== null, 'Keyframe haibaneShimmerSweep encontrado');
  check(shimmerMatch[1].includes('transform: translateX'),
    'haibaneShimmerSweep anima transform: translateX (compositor GPU) en vez de left (reflow CPU)');
  check(!shimmerMatch[1].includes('left:'),
    'haibaneShimmerSweep no contiene propiedades de posicionamiento left');

  // Comprobar que los destellos no animan filter: drop-shadow
  const sparkleMatch = clientCss.match(/@keyframes haibaneSparkle\s*\{([\s\S]*?)\}/);
  check(sparkleMatch !== null, 'Keyframe haibaneSparkle encontrado');
  check(!sparkleMatch[1].includes('drop-shadow'),
    'haibaneSparkle no recalcula filter: drop-shadow en su bucle infinito');

  // Comprobar que el relicario de cuenta regresiva no fuerza backdrop-filter en 98% opacidad
  const relicMatch = clientCss.match(/\.haibane-relic-countdown\s*\{([\s\S]*?)\}/);
  check(relicMatch !== null, 'Regla .haibane-relic-countdown encontrada');
  check(!relicMatch[1].includes('backdrop-filter: blur'),
    '.haibane-relic-countdown no usa backdrop-filter: blur innecesario en caja casi opaca');

  // Comprobar que los rayos celestiales no usan blur en fragment shaders
  const godrayMatch = clientCss.match(/\.godray-beam-1\s*\{([\s\S]*?)\}/);
  check(godrayMatch !== null && !godrayMatch[1].includes('filter: blur'),
    '.godray-beam no utiliza filter: blur pesado; usa gradientes suaves de alto rendimiento');

  // Comprobar que haibaneFloat levita puramente en Y sin rotaciones que fuercen re-rasterización de sombras
  const floatMatch = clientCss.match(/@keyframes haibaneFloat\s*\{([\s\S]*?)\}/);
  check(floatMatch !== null, 'Keyframe haibaneFloat encontrado');
  check(floatMatch[1].includes('translateY') && !floatMatch[1].includes('rotate'),
    'haibaneFloat levita puramente en translateY (Quad 2D en GPU) sin rotación que fuerce re-rasterización');

  // =========================================================================
  // 2. ELIMINACIÓN DE BLOQUEO DE SCROLL EN js/app.js
  // =========================================================================
  console.log('\n--- 2. HILO COMPOSITOR Y EVENTOS TÁCTILES EN js/app.js ---');
  const appJs = fs.readFileSync(path.join(PROJECT_ROOT, 'js/app.js'), 'utf8');

  check(!appJs.includes('document.addEventListener("touchmove"'),
    'No existe listener touchmove bloqueante no-pasivo en el objeto document');
  check(/document\.addEventListener\("gesturestart"[\s\S]*?passive:\s*(?:false|true)/.test(appJs),
    'Los gestos multitáctiles (gesturestart) están registrados sin listeners touchmove bloqueantes');

  // =========================================================================
  // 3. OPTIMIZACIÓN DE REFLOWS E IMÁGENES EN CustomerCatalogView.js
  // =========================================================================
  console.log('\n--- 3. REFLOWS Y DECODIFICACIÓN ASÍNCRONA EN CustomerCatalogView.js ---');
  const catalogJs = fs.readFileSync(path.join(PROJECT_ROOT, 'js/views/customer/CustomerCatalogView.js'), 'utf8');

  check(catalogJs.includes('loading="lazy"') && catalogJs.includes('decoding="async"'),
    'Las imágenes del catálogo cuentan con loading="lazy" y decoding="async"');
  check(!catalogJs.includes('firstChild.scrollIntoView'),
    'openProductSpecsModal no ejecuta scrollIntoView ni genera reflows en cascada');
  check(!catalogJs.includes('setTimeout(resetSpecsScroll, 120)'),
    'openProductSpecsModal no usa timers redundantes que congelen el hilo UI');

  // =========================================================================
  // 4. NAVBAR STICKY Y CACHE BUSTERS
  // =========================================================================
  console.log('\n--- 4. NAVBAR STICKY Y CACHE BUSTERS SINCRONIZADOS ---');
  const coreCss = fs.readFileSync(path.join(PROJECT_ROOT, 'css/core.css'), 'utf8');
  const navbarMatch = coreCss.match(/\.navbar\s*\{([\s\S]*?)\}/);
  check(navbarMatch !== null, 'Regla .navbar encontrada en core.css');
  check(!navbarMatch[1].includes('backdrop-filter: blur'),
    '.navbar no ejecuta backdrop-filter durante el scroll continuo');
  check(navbarMatch[1].includes('transform: translateZ(0)'),
    '.navbar cuenta con capa acelerada por hardware (transform: translateZ(0))');

  const stylesCss = fs.readFileSync(path.join(PROJECT_ROOT, 'styles.css'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf8');
  check(/v=2\.9\.\d+/.test(stylesCss), 'styles.css sincronizado con cache buster v>=2.9.x');
  check(/styles\.css\?v=2\.9\.\d+/.test(indexHtml), 'index.html sincronizado con cache buster v>=2.9.x');

  // =========================================================================
  // 5. R3: MODAL DE PRODUCTO, COUNTDOWN EN CACHÉ Y PAUSA DE ANIMACIONES
  // =========================================================================
  console.log('\n--- 5. R3: MODAL PRODUCTO, COUNTDOWN CACHEADO Y ANIMACIONES EN PAUSA ---');
  const modalBaseCss = fs.readFileSync(path.join(PROJECT_ROOT, 'css/modals/base.css'), 'utf8');
  const modalOverlayMatch = modalBaseCss.match(/\.modal-overlay\s*\{([\s\S]*?)\}/);
  check(modalOverlayMatch !== null && !modalOverlayMatch[1].includes('backdrop-filter: blur'),
    '.modal-overlay en css/modals/base.css no ejecuta backdrop-filter: blur costoso en GPU');

  const specsRelicBoxMatch = clientCss.match(/\.haibane-specs-relic-box\s*\{([\s\S]*?)\}/);
  const specsRelicSegMatch = clientCss.match(/\.specs-relic-seg\s*\{([\s\S]*?)\}/);
  check(specsRelicBoxMatch !== null && specsRelicBoxMatch[1].includes('contain: layout style paint'),
    '.haibane-specs-relic-box declara contain: layout style paint');
  check(specsRelicSegMatch !== null && specsRelicSegMatch[1].includes('contain: layout style paint'),
    '.specs-relic-seg declara contain: layout style paint');
  check(clientCss.includes('body.modal-open .catalog-grid .haibane-levitating') &&
    clientCss.includes('animation-play-state: paused'),
    'body.modal-open pausa animaciones infinitas del catálogo en segundo plano');

  check(catalogJs.includes('resolveConnectedEl(') && catalogJs.includes('cacheActiveSpecsCountdownRefs('),
    'CustomerCatalogView.js cachea referencias DOM de cuenta regresiva');
  check(catalogJs.includes('if (specsOpen && !isActiveModalItem)'),
    'tickCatalogCountdowns omite tarjetas de fondo cuando el modal de specs está abierto');

  // =========================================================================
  // 6. MOBILE COLD-LOAD INVARIANTS & VERIFICACIÓN FUNCIONAL DE COUNTDOWN
  // =========================================================================
  console.log('\n--- 6. MOBILE COLD-LOAD & FUNCIONALIDAD DE COUNTDOWN EN MODAL ---');
  const adminHtml = fs.readFileSync(path.join(PROJECT_ROOT, 'admin.html'), 'utf8');

  for (const cssHref of ['./css/core.css', './css/client.css', './css/responsive.css', './css/modals/index.css', './css/modals/base.css']) {
    check(indexHtml.includes(`rel="preload" as="style" href="${cssHref}`),
      `index.html precarga CSS modular ${cssHref}`);
  }
  for (const modHref of ['./js/app.js', './js/viewmodels/CustomerViewModel.js', './js/services/FirestoreService.js']) {
    check(indexHtml.includes(`rel="modulepreload" href="${modHref}"`),
      `index.html incluye modulepreload para ${modHref}`);
  }
  const fontMatch = indexHtml.match(/fonts\.googleapis\.com\/css2\?family=JetBrains\+Mono:wght@([^&]+)&family=Outfit:wght@([^"&]+)/);
  check(fontMatch !== null && fontMatch[1].split(';').length <= 4 && fontMatch[2].split(';').length <= 4,
    'Google Fonts en index.html está podado a <= 4 pesos por familia');
  check(adminHtml.includes('<script defer src="https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js"') &&
    adminHtml.includes('<script defer src="https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js"'),
    'admin.html carga scripts externos con defer');
  check(catalogJs.includes('cardIdx < 2 ? \'loading="eager" fetchpriority="high"\' : \'loading="lazy"\''),
    'CustomerCatalogView.js prioriza LCP en primeras 2 tarjetas (loading="eager" fetchpriority="high")');

  // Verificación funcional con harness DOM de tickCatalogCountdowns y openProductSpecsModal
  const { doc } = setupTestEnvironment('index.html');
  const origRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  try {
    const loadMod = (rel) => import(pathToFileURL(path.join(PROJECT_ROOT, rel)).href);
    const { RewardModel } = await loadMod('js/models/RewardModel.js');
    const catalogView = await loadMod('js/views/customer/CustomerCatalogView.js');

    const futureIso = new Date(Date.now() + 2 * 86400000 + 3600000 + 65000).toISOString();
    const incA = new RewardModel({ id: 'INC-FPS-A', title: 'Mouse A', status: 'INCOMING', isIncoming: true, estimatedArrival: futureIso, priceUsd: 40, stock: 1, imageUrl: 'https://example.com/a.jpg' });
    const incB = new RewardModel({ id: 'INC-FPS-B', title: 'Mouse B', status: 'INCOMING', isIncoming: true, estimatedArrival: futureIso, priceUsd: 50, stock: 1, imageUrl: 'https://example.com/b.jpg' });
    const normalC = new RewardModel({ id: 'NORM-FPS-C', title: 'Pad C', status: 'ACTIVE', priceUsd: 15, stock: 2, imageUrl: 'https://example.com/c.jpg' });

    catalogView.initCustomerCatalogView({ vm: { catalog: [incA, incB, normalC], currentUser: null, preferredCurrency: 'USD' } });
    catalogView.renderCatalog([incA, incB, normalC], null);

    const gridHtml = doc.getElementById('catalog-container').innerHTML;
    const eagerCount = (gridHtml.match(/fetchpriority="high"/g) || []).length;
    check(eagerCount === 2, `Renderizado inicial asigna fetchpriority="high" exactamente a las primeras 2 tarjetas (actual: ${eagerCount})`);

    const makeConnectedClock = (prefix, id) => {
      for (const unit of ['days', 'hours', 'mins', 'secs']) {
        let el = doc.getElementById(`${prefix}-${unit}-${id}`);
        if (!el) {
          el = doc.createElement('span');
          el.id = `${prefix}-${unit}-${id}`;
          doc.body.appendChild(el);
        }
        el.isConnected = true;
      }
    };
    makeConnectedClock('cd', 'INC-FPS-A');
    makeConnectedClock('cd', 'INC-FPS-B');

    catalogView.setupCatalogCountdowns([incA, incB]);
    const bgBeforeOpen = doc.getElementById('cd-secs-INC-FPS-B').textContent;

    catalogView.openProductSpecsModal('INC-FPS-A');
    makeConnectedClock('specs-cd', 'INC-FPS-A');
    catalogView.tickCatalogCountdowns();

    doc.getElementById('cd-secs-INC-FPS-B').textContent = 'STALE';
    let lookupCount = 0;
    const origGetById = doc.getElementById.bind(doc);
    doc.getElementById = (id) => {
      lookupCount++;
      return origGetById(id);
    };
    catalogView.tickCatalogCountdowns();
    doc.getElementById = origGetById;

    check(doc.getElementById('cd-secs-INC-FPS-B').textContent === 'STALE',
      'tickCatalogCountdowns con modal abierto omite actualizar tarjetas de fondo (INC-FPS-B)');
    check(lookupCount <= 1,
      `tickCatalogCountdowns reutiliza referencias cacheadas sin re-consultar los 8 nodos DOM (lookups: ${lookupCount})`);

    catalogView.closeProductSpecsModal({ updateHash: false });
    check(doc.getElementById('cd-secs-INC-FPS-B').textContent === bgBeforeOpen,
      'closeProductSpecsModal resincroniza relojes del catálogo al cerrar el modal');
  } finally {
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    const mod = await import(pathToFileURL(path.join(PROJECT_ROOT, 'js/views/customer/CustomerCatalogView.js')).href);
    mod.setupCatalogCountdowns([]);
  }

  console.log('\n======================================================');
  console.log(`TOTAL CHECKS: ${totalChecks}`);
  console.log(`PASSED: ${passedChecks} | FAILED: ${failedChecks}`);
  console.log('======================================================');
  console.log('>>> SUITE DE RENDIMIENTO Y FPS COMPLETADA (100% OK) <<<\n');
}

runTestSuite().catch(err => {
  console.error('Suite execution error:', err);
  process.exit(1);
});
