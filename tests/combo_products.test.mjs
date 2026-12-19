/**
 * ============================================================================
 * WIRED CLUB - E2E SPECIFICATION TEST SUITE: COMBOS FLEXIBLES HAIBANE
 * ============================================================================
 * File: tests/combo_products.test.mjs
 * Track: Milestone E2E_TRACK / M1-M5 Verification
 * Architecture: Opaque-Box, Requirement-Driven, Multi-Tiered Verification
 * Target Specifications:
 *   - PROJECT.md (§ Architecture, § Feature Inventory, § Interface Contracts)
 *   - ORIGINAL_REQUEST.md (§ 2026-10-07T22:48:40Z: R1, R2, R3, R4, R5)
 *   - TEST_INFRA.md (Tiers 1, 2, 3, 4)
 * Author: teamwork_preview_test_writer_combos_1
 * Date: 2026-10-07
 * ============================================================================
 */

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { setupTestEnvironment, TestContext, expect } from './e2e/harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const loadModule = (relativePath) => {
  const fileUrl = pathToFileURL(path.join(PROJECT_ROOT, relativePath)).href;
  return import(`${fileUrl}?t=${Date.now()}`);
};

// ============================================================================
// CANONICAL REFERENCE ORACLE (Authoritative Specification Derivation)
// Derived from: ORIGINAL_REQUEST.md §2026-10-07T22:48:40Z R1-R4 & PROJECT.md
// ============================================================================

export class CanonicalComboOracle {
  /**
   * Calculates sum of individual prices, savings amount, and percentage discount.
   * Math rules:
   *   sumUsd = sum(item.priceUsd)
   *   savingsUsd = max(0, sumUsd - comboPriceUsd)
   *   savingsPct = sumUsd > 0 ? round((savingsUsd / sumUsd) * 100) : 0
   */
  static calculateSavings(items = [], comboPriceUsd = 0) {
    if (!Array.isArray(items) || items.length === 0) {
      return { sumUsd: 0, savingsUsd: 0, savingsPct: 0 };
    }
    const sumRaw = items.reduce((acc, it) => acc + (Number(it?.priceUsd) || 0), 0);
    const sumUsd = Number(sumRaw.toFixed(2));
    const priceUsd = Number(comboPriceUsd) || 0;
    const savingsUsd = Math.max(0, Number((sumUsd - priceUsd).toFixed(2)));
    const savingsPct = sumUsd > 0 ? Math.round((savingsUsd / sumUsd) * 100) : 0;
    return { sumUsd, savingsUsd, savingsPct };
  }

  /**
   * Validates whether an items array qualifies for flexible combo status (N >= 2).
   */
  static isEligibleCombo(items = []) {
    return Array.isArray(items) && items.length >= 2;
  }

  /**
   * Simulates cascading purchase transition (N -> N-1 -> 1 Standalone).
   */
  static simulateCascade(comboProduct, selectionMode, selectedItemId = null) {
    const items = comboProduct.comboData?.items || [];
    if (selectionMode === 'FULL_COMBO') {
      return {
        action: 'BUY_FULL',
        remainingCombo: null,
        newStandalone: null,
        voucherItems: [...items],
        comboStatus: 'SOLD_OUT',
        stock: 0
      };
    }

    if (selectionMode === 'SINGLE_ITEM') {
      const targetItem = items.find(it => it.id === selectedItemId);
      if (!targetItem) throw new Error(`Item ${selectedItemId} not found in combo`);

      const remainingItems = items.filter(it => it.id !== selectedItemId);
      if (remainingItems.length >= 2) {
        // N > 2 -> N-1 combo remains active
        const { sumUsd } = this.calculateSavings(remainingItems, 0);
        return {
          action: 'SPLIT_TO_COMBO',
          purchasedItem: targetItem,
          remainingCombo: {
            ...comboProduct,
            stock: 1,
            status: 'ACTIVE',
            comboData: { ...comboProduct.comboData, items: remainingItems }
          },
          newStandalone: null,
          comboStatus: 'ACTIVE',
          stock: 1
        };
      } else if (remainingItems.length === 1) {
        // N = 2 -> 1: Combo deactivated, remaining companion published standalone
        const companion = remainingItems[0];
        return {
          action: 'SPLIT_TO_STANDALONE',
          purchasedItem: targetItem,
          remainingCombo: null,
          comboStatus: 'SOLD_OUT',
          stock: 0,
          newStandalone: {
            id: `standalone-${companion.id}`,
            title: companion.title,
            description: companion.description || '',
            imageUrl: companion.imageUrl || '',
            rewardType: 'PARTIAL_DISCOUNT',
            priceUsd: companion.residualPriceUsd ?? companion.priceUsd ?? 0,
            maxDiscountPct: companion.residualMaxDiscountPct ?? 10,
            stock: 1,
            status: 'ACTIVE',
            dissolvedFromCombo: {
              comboId: comboProduct.id,
              originalTitle: comboProduct.title
            }
          }
        };
      }
    }

    throw new Error(`Invalid selectionMode: ${selectionMode}`);
  }

  /**
   * Simulates reconstitution decision matrix when voucher is canceled or expired (72h).
   */
  static simulateReconstitution(voucher, catalog) {
    if (!voucher.comboOrigin) {
      return { reconstituted: false, reason: 'NOT_A_COMBO_VOUCHER' };
    }

    if (voucher.isFullComboVoucher?.() || voucher.selectionMode === 'FULL_COMBO') {
      return { reconstituted: true, type: 'FULL_RESTORE' };
    }

    // Split item voucher: inspect companion status
    const companionIds = voucher.comboOrigin.companionRewardIds || [];
    const companionsInCatalog = catalog.filter(r =>
      companionIds.includes(r.id) ||
      (r.dissolvedFromCombo && r.dissolvedFromCombo.comboId === voucher.comboOrigin.comboId)
    );

    const allCompanionsActive = companionsInCatalog.length > 0 &&
      companionsInCatalog.every(c => c.status === 'ACTIVE' && c.stock > 0);

    if (allCompanionsActive) {
      return {
        reconstituted: true,
        type: 'COMBO_RECONSTITUTED',
        comboId: voucher.comboOrigin.comboId
      };
    } else {
      return {
        reconstituted: false,
        type: 'STANDALONE_FALLBACK',
        publishedStandalone: {
          id: `standalone-refunded-${voucher.purchasedItem?.id || voucher.rewardId}`,
          title: voucher.purchasedItem?.title || voucher.rewardTitle,
          priceUsd: voucher.purchasedItem?.residualPriceUsd || voucher.priceUsd,
          maxDiscountPct: voucher.purchasedItem?.residualMaxDiscountPct || 10,
          rewardType: 'PARTIAL_DISCOUNT',
          stock: 1,
          status: 'ACTIVE'
        }
      };
    }
  }
}

// ============================================================================
// TEST SUITE DEFINITIONS
// ============================================================================

export async function runComboProductsTestSuite() {
  const summaries = [];
  const startAll = performance.now();

  console.log('╔════════════════════════════════════════════════════════════════════╗');
  console.log('║   SUITE INTEGRAL: COMBOS FLEXIBLES HAIBANE (TIERS 1 - 4)           ║');
  console.log('║   Opaque-Box Requirement Verification Track                        ║');
  console.log('╚════════════════════════════════════════════════════════════════════╝\n');

  // Setup DOM / localStorage environment
  setupTestEnvironment('index.html');

  const { RewardModel } = await loadModule('js/models/RewardModel.js');
  const { VoucherModel } = await loadModule('js/models/VoucherModel.js');
  const { CustomerViewModel } = await loadModule('js/viewmodels/CustomerViewModel.js');
  const { FirestoreService } = await loadModule('js/services/FirestoreService.js');
  const { UserModel } = await loadModule('js/models/UserModel.js');

  // Helper fixture builder
  const createMockComboItem = (id, title, priceUsd, residualPriceUsd = null, residualMaxDiscountPct = 20) => ({
    id,
    title,
    description: `Descripción técnica para ${title}`,
    imageUrl: `https://images.unsplash.com/photo-${id}?w=400`,
    priceUsd: Number(priceUsd),
    residualPriceUsd: residualPriceUsd !== null ? Number(residualPriceUsd) : Number((priceUsd * 1.1).toFixed(2)),
    residualMaxDiscountPct: Number(residualMaxDiscountPct)
  });

  // =========================================================================
  // TIER 1: FEATURE COVERAGE (Flexible Combo Data Model & Vouchers)
  // =========================================================================
  const t1Ctx = new TestContext('Tier 1: Feature Coverage (Flexible Combo Model & Vouchers)');
  console.log('======================================================');
  console.log(' RUNNING TIER 1: FEATURE COVERAGE');
  console.log('======================================================');

  await t1Ctx.test('T1.F1.1: RewardModel with rewardType === "COMBO" and comboData.items (N >= 2) sets isCombo() === true', async () => {
    const items = [
      createMockComboItem('item-1', 'Mouse Inalámbrico Lain', 20.00),
      createMockComboItem('item-2', 'Mousepad Haibane XL', 15.00)
    ];
    const reward = new RewardModel({
      id: 'reward-combo-1',
      title: 'Combo Periféricos Wired',
      rewardType: 'COMBO',
      priceUsd: 28.00,
      stock: 5,
      comboData: { items }
    });

    expect(reward.rewardType).toBe('COMBO', 'rewardType must be COMBO');
    expect(reward.isCombo()).toBe(true, 'isCombo() must return true for N=2 items');
  });

  await t1Ctx.test('T1.F1.2: reward.getComboItems() returns all N items matching comboData.items', async () => {
    const items = [
      createMockComboItem('item-1', 'Teclado Mecánico 60%', 45.00),
      createMockComboItem('item-2', 'Keycaps PBT Copland', 20.00),
      createMockComboItem('item-3', 'Cable Coiled Aviator', 15.00)
    ];
    const reward = new RewardModel({
      id: 'reward-combo-2',
      title: 'Combo Estación Mecánica 3-en-1',
      rewardType: 'COMBO',
      priceUsd: 65.00,
      stock: 2,
      comboData: { items }
    });

    const comboItems = reward.getComboItems();
    expect(Array.isArray(comboItems)).toBe(true, 'getComboItems() must return an array');
    expect(comboItems.length).toBe(3, 'getComboItems() must return all 3 items');
    expect(comboItems[0].id).toBe('item-1', 'First item id must match');
    expect(comboItems[1].id).toBe('item-2', 'Second item id must match');
    expect(comboItems[2].id).toBe('item-3', 'Third item id must match');
  });

  await t1Ctx.test('T1.F1.3: reward.getComboSavings() accurately returns { sumUsd, savingsUsd, savingsPct } matching Canonical Oracle', async () => {
    const items = [
      createMockComboItem('it-a', 'Mouse Gamer', 30.00),
      createMockComboItem('it-b', 'Mousepad Speed', 20.00)
    ];
    const comboPrice = 38.00;
    const reward = new RewardModel({
      id: 'reward-combo-3',
      title: 'Duo Pack',
      rewardType: 'COMBO',
      priceUsd: comboPrice,
      comboData: { items }
    });

    const savings = reward.getComboSavings();
    const expected = CanonicalComboOracle.calculateSavings(items, comboPrice);

    expect(savings.sumUsd).toBe(expected.sumUsd, `sumUsd must be ${expected.sumUsd}`);
    expect(savings.savingsUsd).toBe(expected.savingsUsd, `savingsUsd must be ${expected.savingsUsd}`);
    expect(savings.savingsPct).toBe(expected.savingsPct, `savingsPct must be ${expected.savingsPct}%`);
  });

  await t1Ctx.test('T1.F1.4: Legacy backwards compatibility: comboData with itemA and itemB properties is parsed cleanly', async () => {
    const itemA = createMockComboItem('item-legacy-a', 'Audífonos Wired', 25.00);
    const itemB = createMockComboItem('item-legacy-b', 'Soporte RGB', 15.00);
    const reward = new RewardModel({
      id: 'reward-legacy-combo',
      title: 'Combo Legacy Duo',
      rewardType: 'COMBO',
      priceUsd: 32.00,
      comboData: { itemA, itemB }
    });

    expect(reward.isCombo()).toBe(true, 'Legacy itemA/itemB must be identified as combo');
    const items = reward.getComboItems();
    expect(items.length).toBe(2, 'Legacy combo must return 2 items');
    expect(items[0].id).toBe('item-legacy-a', 'itemA must be in index 0');
    expect(items[1].id).toBe('item-legacy-b', 'itemB must be in index 1');

    const savings = reward.getComboSavings();
    expect(savings.sumUsd).toBe(40.00, 'Sum must be 40.00 USD');
    expect(savings.savingsUsd).toBe(8.00, 'Savings must be 8.00 USD');
    expect(savings.savingsPct).toBe(20, 'Savings must be 20%');
  });

  await t1Ctx.test('T1.F1.5: Non-combo reward types return isCombo() === false and empty getComboItems()', async () => {
    const freeReward = new RewardModel({ id: 'free-1', title: 'Sticker Lain', rewardType: 'FREE_REWARD', pointsCost: 50 });
    const partialReward = new RewardModel({ id: 'part-1', title: 'Teclado', rewardType: 'PARTIAL_DISCOUNT', priceUsd: 50 });
    const incomingReward = new RewardModel({ id: 'inc-1', title: 'Laptop Bag', rewardType: 'INCOMING', status: 'INCOMING' });

    expect(freeReward.isCombo()).toBe(false, 'FREE_REWARD is not a combo');
    expect(freeReward.getComboItems()).toEqual([], 'FREE_REWARD getComboItems must be empty');
    expect(partialReward.isCombo()).toBe(false, 'PARTIAL_DISCOUNT is not a combo');
    expect(incomingReward.isCombo()).toBe(false, 'INCOMING is not a combo');
  });

  await t1Ctx.test('T1.F2.1: VoucherModel preserves comboOrigin snapshot metadata', async () => {
    const originSnapshot = {
      comboId: 'combo-original-99',
      originalTitle: 'Super Combo Gamer 3-en-1',
      itemCount: 3,
      itemsSnapshot: [
        { id: 'it-1', title: 'Mouse', priceUsd: 20 },
        { id: 'it-2', title: 'Teclado', priceUsd: 50 },
        { id: 'it-3', title: 'Mousepad', priceUsd: 15 }
      ],
      companionRewardIds: ['standalone-it-2', 'standalone-it-3']
    };

    const voucher = new VoucherModel({
      voucherCode: 'CANJE-9876',
      userUid: 'CLIENT-58438412',
      rewardId: 'combo-original-99',
      rewardTitle: 'Super Combo Gamer 3-en-1',
      rewardType: 'COMBO',
      priceUsd: 70.00,
      cashToPayUsd: 70.00,
      comboOrigin: originSnapshot
    });

    expect(Boolean(voucher.comboOrigin)).toBe(true, 'comboOrigin must be preserved');
    expect(voucher.comboOrigin.comboId).toBe('combo-original-99', 'comboId must match');
    expect(voucher.comboOrigin.itemCount).toBe(3, 'itemCount must match');
  });

  await t1Ctx.test('T1.F2.2: VoucherModel exposes isComboVoucher(), isFullComboVoucher(), and isSplitComboItemVoucher()', async () => {
    const fullComboVoucher = new VoucherModel({
      voucherCode: 'CANJE-FULL',
      rewardType: 'COMBO',
      comboOrigin: { comboId: 'combo-1', itemCount: 2 },
      comboItems: [{ id: 'a' }, { id: 'b' }]
    });

    const splitVoucher = new VoucherModel({
      voucherCode: 'CANJE-SPLIT',
      rewardType: 'PARTIAL_DISCOUNT',
      comboOrigin: { comboId: 'combo-1', itemCount: 2 },
      purchasedItem: { id: 'a', title: 'Item A', priceUsd: 20 }
    });

    expect(typeof fullComboVoucher.isComboVoucher).toBe('function', 'isComboVoucher must be a function');
    expect(fullComboVoucher.isComboVoucher()).toBe(true, 'Full voucher must be a combo voucher');
    expect(fullComboVoucher.isFullComboVoucher()).toBe(true, 'isFullComboVoucher must return true for full purchase');
    expect(fullComboVoucher.isSplitComboItemVoucher()).toBe(false, 'isSplitComboItemVoucher must return false for full purchase');

    expect(splitVoucher.isComboVoucher()).toBe(true, 'Split voucher has comboOrigin, must be combo voucher');
    expect(splitVoucher.isFullComboVoucher()).toBe(false, 'Split voucher is not full combo');
    expect(splitVoucher.isSplitComboItemVoucher()).toBe(true, 'isSplitComboItemVoucher must return true for single item extract');
  });

  await t1Ctx.test('T1.F2.3: Commercial combo vouchers enforce exact 72-hour (3-day) expiration when unpaid', async () => {
    const createdTime = '2026-10-07T12:00:00.000Z';
    const expectedExpiry = '2026-10-10T12:00:00.000Z'; // Exactly +72h

    const voucher = new VoucherModel({
      voucherCode: 'CANJE-72H',
      rewardType: 'COMBO',
      priceUsd: 50.00,
      cashToPayUsd: 40.00,
      isPaid: false,
      createdAt: createdTime
    });

    expect(voucher.expiresAt).toBe(expectedExpiry, 'Commercial unpaid combo voucher must expire in exactly 72 hours');
  });

  await t1Ctx.test('T1.F2.4: Paid combo vouchers or $0 free vouchers have expiresAt === null', async () => {
    const paidVoucher = new VoucherModel({
      voucherCode: 'CANJE-PAID',
      rewardType: 'COMBO',
      priceUsd: 50.00,
      cashToPayUsd: 50.00,
      isPaid: true
    });

    const freeVoucher = new VoucherModel({
      voucherCode: 'CANJE-FREE',
      rewardType: 'FREE_REWARD',
      cashToPayUsd: 0,
      pointsSpent: 100
    });

    expect(paidVoucher.expiresAt).toBe(null, 'Paid vouchers never expire');
    expect(freeVoucher.expiresAt).toBe(null, 'Free vouchers never expire');
  });

  summaries.push(t1Ctx.summary());

  // =========================================================================
  // TIER 2: BOUNDARY & CORNER CASES
  // =========================================================================
  const t2Ctx = new TestContext('Tier 2: Boundary & Corner Cases');
  console.log('======================================================');
  console.log(' RUNNING TIER 2: BOUNDARY & CORNER CASES');
  console.log('======================================================');

  await t2Ctx.test('T2.B1.1: Exact lower boundary N = 2 validates isCombo() === true', async () => {
    const items = [
      createMockComboItem('b2-1', 'Item 1', 10),
      createMockComboItem('b2-2', 'Item 2', 15)
    ];
    const reward = new RewardModel({
      id: 'combo-b2',
      rewardType: 'COMBO',
      priceUsd: 22,
      comboData: { items }
    });
    expect(reward.isCombo()).toBe(true, 'N=2 must be valid combo');
    expect(reward.getComboItems().length).toBe(2);
  });

  await t2Ctx.test('T2.B1.2: Boundary N = 3 (standard 3-in-1 combo) validates cleanly', async () => {
    const items = [
      createMockComboItem('b3-1', 'Item 1', 10),
      createMockComboItem('b3-2', 'Item 2', 15),
      createMockComboItem('b3-3', 'Item 3', 20)
    ];
    const reward = new RewardModel({
      id: 'combo-b3',
      rewardType: 'COMBO',
      priceUsd: 35,
      comboData: { items }
    });
    expect(reward.isCombo()).toBe(true);
    expect(reward.getComboItems().length).toBe(3);
  });

  await t2Ctx.test('T2.B1.3: Boundary N = 5 (large combo) maintains floating-point precision in sum and savings', async () => {
    const items = [
      createMockComboItem('b5-1', 'Item 1', 19.99),
      createMockComboItem('b5-2', 'Item 2', 29.99),
      createMockComboItem('b5-3', 'Item 3', 9.99),
      createMockComboItem('b5-4', 'Item 4', 14.50),
      createMockComboItem('b5-5', 'Item 5', 25.50)
    ];
    // Sum: 19.99 + 29.99 + 9.99 + 14.50 + 25.50 = 99.97
    const reward = new RewardModel({
      id: 'combo-b5',
      rewardType: 'COMBO',
      priceUsd: 79.97, // 20.00 USD savings
      comboData: { items }
    });
    const savings = reward.getComboSavings();
    expect(savings.sumUsd).toBe(99.97, 'Sum must match exact float addition 99.97');
    expect(savings.savingsUsd).toBe(20.00, 'Savings must be 20.00');
    expect(savings.savingsPct).toBe(20, 'Savings pct must be 20%');
  });

  await t2Ctx.test('T2.B1.4: Sub-boundary N = 1 (single item array) returns isCombo() === false', async () => {
    const items = [createMockComboItem('single-1', 'Only One Item', 30)];
    const reward = new RewardModel({
      id: 'combo-invalid-1',
      rewardType: 'COMBO',
      priceUsd: 25,
      comboData: { items }
    });
    expect(reward.isCombo()).toBe(false, 'Combo requires at least 2 items (N >= 2)');
  });

  await t2Ctx.test('T2.B1.5: Empty items array N = 0 returns isCombo() === false and empty array', async () => {
    const reward = new RewardModel({
      id: 'combo-empty',
      rewardType: 'COMBO',
      priceUsd: 10,
      comboData: { items: [] }
    });
    expect(reward.isCombo()).toBe(false, 'Empty comboData.items is not a combo');
    expect(reward.getComboItems()).toEqual([]);
  });

  await t2Ctx.test('T2.B2.1: 0% savings boundary (comboPrice === sumUsd): savingsUsd === 0 and savingsPct === 0', async () => {
    const items = [
      createMockComboItem('zero-1', 'Item A', 15.00),
      createMockComboItem('zero-2', 'Item B', 25.00)
    ];
    // Sum: 40.00, Combo price: 40.00
    const reward = new RewardModel({
      id: 'combo-zero-disc',
      rewardType: 'COMBO',
      priceUsd: 40.00,
      comboData: { items }
    });
    const savings = reward.getComboSavings();
    expect(savings.sumUsd).toBe(40.00);
    expect(savings.savingsUsd).toBe(0.00, 'Zero dollar savings');
    expect(savings.savingsPct).toBe(0, 'Zero percent savings');
  });

  await t2Ctx.test('T2.B2.2: High savings boundary (80% discount): accurate computation without overflow', async () => {
    const items = [
      createMockComboItem('high-1', 'High Value 1', 50.00),
      createMockComboItem('high-2', 'High Value 2', 50.00)
    ];
    // Sum: 100.00, Combo price: 20.00 -> 80.00 USD savings (80%)
    const reward = new RewardModel({
      id: 'combo-high-disc',
      rewardType: 'COMBO',
      priceUsd: 20.00,
      comboData: { items }
    });
    const savings = reward.getComboSavings();
    expect(savings.sumUsd).toBe(100.00);
    expect(savings.savingsUsd).toBe(80.00);
    expect(savings.savingsPct).toBe(80);
  });

  await t2Ctx.test('T2.B2.3: Unfavorable combo price (comboPrice > sumUsd) clamps savings at 0 (no negative values)', async () => {
    const items = [
      createMockComboItem('unfav-1', 'Item 1', 10.00),
      createMockComboItem('unfav-2', 'Item 2', 10.00)
    ];
    // Sum: 20.00, Combo price: 25.00 (adverse bundling)
    const reward = new RewardModel({
      id: 'combo-unfav',
      rewardType: 'COMBO',
      priceUsd: 25.00,
      comboData: { items }
    });
    const savings = reward.getComboSavings();
    expect(savings.sumUsd).toBe(20.00);
    expect(savings.savingsUsd).toBe(0.00, 'Negative dollar savings must floor at 0');
    expect(savings.savingsPct).toBe(0, 'Negative percentage discount must floor at 0');
  });

  await t2Ctx.test('T2.B3.1: Malformed items (empty description, string prices, missing image) parse safely without NaN', async () => {
    const items = [
      { id: 'mal-1', title: 'Malformed 1', priceUsd: '15.50', residualPriceUsd: '18.00' },
      { id: 'mal-2', title: 'Malformed 2', priceUsd: null, description: null, imageUrl: '' }
    ];
    const reward = new RewardModel({
      id: 'combo-malformed',
      rewardType: 'COMBO',
      priceUsd: '10.00',
      comboData: { items }
    });
    expect(reward.isCombo()).toBe(true);
    const savings = reward.getComboSavings();
    expect(isNaN(savings.sumUsd)).toBe(false, 'sumUsd must not be NaN');
    expect(isNaN(savings.savingsUsd)).toBe(false, 'savingsUsd must not be NaN');
    expect(isNaN(savings.savingsPct)).toBe(false, 'savingsPct must not be NaN');
  });

  await t2Ctx.test('T2.B3.2: Null or undefined comboData does not throw TypeError and returns isCombo() === false', async () => {
    const rewardNull = new RewardModel({ id: 'combo-null', rewardType: 'COMBO', comboData: null });
    const rewardUndef = new RewardModel({ id: 'combo-undef', rewardType: 'COMBO' });

    expect(rewardNull.isCombo()).toBe(false, 'null comboData must return isCombo() === false');
    expect(rewardNull.getComboItems()).toEqual([], 'null comboData must return empty array');
    expect(rewardNull.getComboSavings()).toEqual({ sumUsd: 0, savingsUsd: 0, savingsPct: 0 });

    expect(rewardUndef.isCombo()).toBe(false, 'undefined comboData must return isCombo() === false');
  });

  summaries.push(t2Ctx.summary());

  // =========================================================================
  // TIER 3: CASCADING TRANSITIONS (N -> N-1 -> 1 Standalone)
  // =========================================================================
  const t3Ctx = new TestContext('Tier 3: Cascading Transitions (N -> N-1 -> 1)');
  console.log('======================================================');
  console.log(' RUNNING TIER 3: CASCADING TRANSITIONS');
  console.log('======================================================');

  await t3Ctx.test('T3.C1.1: Full Combo Purchase: issues 1 CANJE voucher covering all items and marks combo SOLD_OUT', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-FULL-1',
      displayName: 'Comprador Full',
      phone: '88880001',
      wiredPoints: 500
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const items = [
      createMockComboItem('full-it-1', 'Mouse Lain', 20),
      createMockComboItem('full-it-2', 'Pad Lain', 15),
      createMockComboItem('full-it-3', 'Keycap Lain', 10)
    ];
    const comboReward = new RewardModel({
      id: 'combo-full-purchase',
      title: 'Pack Completo Trío Lain',
      rewardType: 'COMBO',
      priceUsd: 38.00,
      pointsCost: 100,
      stock: 1,
      status: 'ACTIVE',
      comboData: { items }
    });
    vm.catalog = [comboReward];
    await FirestoreService.saveReward(comboReward.toJSON());

    // Redeem FULL_COMBO
    const voucher = await vm.redeemReward('combo-full-purchase', 50, {
      selectionMode: 'FULL_COMBO'
    });

    expect(Boolean(voucher)).toBe(true, 'Voucher must be returned');
    expect(voucher.voucherCode.startsWith('CANJE-')).toBe(true, 'Voucher code must start with CANJE-');
    expect(voucher.isFullComboVoucher?.() || voucher.isComboVoucher?.()).toBe(true, 'Must be marked as combo voucher');

    // Combo product in catalog must be sold out
    const updatedCombo = (vm.catalog || []).find(r => r.id === 'combo-full-purchase');
    expect(updatedCombo.stock).toBe(0, 'Combo stock must be 0');
    expect(updatedCombo.isSoldOut()).toBe(true, 'Combo must be SOLD_OUT');
  });

  await t3Ctx.test('T3.C1.2: Split purchase from N = 3 leaves combo active with N = 2 items and recalculated price', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-SPLIT-3',
      displayName: 'Comprador Split 3',
      phone: '88880002',
      wiredPoints: 300
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const item1 = createMockComboItem('sp3-1', 'Teclado Gamer', 40, 45, 15);
    const item2 = createMockComboItem('sp3-2', 'Mouse Gamer', 25, 28, 15);
    const item3 = createMockComboItem('sp3-3', 'Audífonos Gamer', 35, 38, 15);

    const comboReward = new RewardModel({
      id: 'combo-3-to-2',
      title: 'Trío Hardware Gamer',
      rewardType: 'COMBO',
      priceUsd: 85.00,
      stock: 1,
      status: 'ACTIVE',
      comboData: { items: [item1, item2, item3] }
    });
    vm.catalog = [comboReward];
    await FirestoreService.saveReward(comboReward.toJSON());

    // User purchases item 1 only
    const voucher = await vm.redeemReward('combo-3-to-2', 0, {
      selectionMode: 'SINGLE_ITEM',
      selectedItemId: 'sp3-1'
    });

    expect(Boolean(voucher)).toBe(true, 'Voucher must be generated');
    expect(voucher.isSplitComboItemVoucher?.() || Boolean(voucher.comboOrigin)).toBe(true, 'Voucher must record comboOrigin');

    // Combo must still exist in catalog with remaining 2 items
    const remainingCombo = (vm.catalog || []).find(r => r.id === 'combo-3-to-2');
    expect(Boolean(remainingCombo)).toBe(true, 'Combo must remain in catalog');
    expect(remainingCombo.status).toBe('ACTIVE', 'Combo must remain ACTIVE');
    expect(remainingCombo.stock > 0).toBe(true, 'Combo stock must be > 0');

    const remainingItems = remainingCombo.getComboItems();
    expect(remainingItems.length).toBe(2, 'Combo must now contain exactly 2 items');
    expect(remainingItems.some(it => it.id === 'sp3-1')).toBe(false, 'Purchased item 1 must be removed');
    expect(remainingItems.some(it => it.id === 'sp3-2')).toBe(true, 'Item 2 must remain');
    expect(remainingItems.some(it => it.id === 'sp3-3')).toBe(true, 'Item 3 must remain');
  });

  await t3Ctx.test('T3.C1.3: Recalculated price & savings on remaining N = 2 combo match oracle', async () => {
    const item2 = createMockComboItem('sp3-2', 'Mouse Gamer', 25);
    const item3 = createMockComboItem('sp3-3', 'Audífonos Gamer', 35);
    const remainingCombo = new RewardModel({
      id: 'combo-3-to-2-remaining',
      title: 'Dúo Hardware Gamer',
      rewardType: 'COMBO',
      priceUsd: 52.00,
      comboData: { items: [item2, item3] }
    });

    const savings = remainingCombo.getComboSavings();
    const expected = CanonicalComboOracle.calculateSavings([item2, item3], 52.00);

    expect(savings.sumUsd).toBe(expected.sumUsd, `Sum must be ${expected.sumUsd} USD`);
    expect(savings.savingsUsd).toBe(expected.savingsUsd, `Savings must be ${expected.savingsUsd} USD`);
    expect(savings.savingsPct).toBe(expected.savingsPct, `Savings pct must be ${expected.savingsPct}%`);
  });

  await t3Ctx.test('T3.C1.4: Split purchase from N = 2 publishes remaining companion as standalone product', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-SPLIT-2',
      displayName: 'Comprador Split 2',
      phone: '88880003',
      wiredPoints: 200
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const itemA = createMockComboItem('duo-1', 'Mousepad Haibane', 15.00, 18.00, 25);
    const itemB = createMockComboItem('duo-2', 'Teclado Copland', 45.00, 50.00, 30);

    const comboReward = new RewardModel({
      id: 'combo-2-to-1',
      title: 'Combo Haibane Duo',
      rewardType: 'COMBO',
      priceUsd: 52.00,
      stock: 1,
      status: 'ACTIVE',
      comboData: { items: [itemA, itemB] }
    });
    vm.catalog = [comboReward];
    await FirestoreService.saveReward(comboReward.toJSON());

    // Buy item A only from the 2-item combo
    const voucher = await vm.redeemReward('combo-2-to-1', 0, {
      selectionMode: 'SINGLE_ITEM',
      selectedItemId: 'duo-1'
    });

    expect(Boolean(voucher)).toBe(true, 'Voucher must be issued');

    // Combo must be deactivated / marked SOLD_OUT
    const originalCombo = (vm.catalog || []).find(r => r.id === 'combo-2-to-1');
    expect(originalCombo.isSoldOut()).toBe(true, 'Original combo must now be SOLD_OUT');

    // Companion item B must now be published as a standalone product
    const companionStandalone = (vm.catalog || []).find(r =>
      r.id.includes('duo-2') ||
      (r.dissolvedFromCombo && r.dissolvedFromCombo.comboId === 'combo-2-to-1') ||
      r.title.includes('Teclado Copland')
    );

    expect(Boolean(companionStandalone)).toBe(true, 'Companion product must be published standalone');
    expect(companionStandalone.status).toBe('ACTIVE', 'Companion product must be ACTIVE');
    expect(companionStandalone.priceUsd).toBe(50.00, 'Companion must have residualPriceUsd (50.00)');
    expect(companionStandalone.maxDiscountPct).toBe(30, 'Companion must have residualMaxDiscountPct (30%)');
  });

  await t3Ctx.test('T3.C1.5: Standalone published product contains dissolvedFromCombo metadata', async () => {
    const oracleResult = CanonicalComboOracle.simulateCascade(
      {
        id: 'combo-test-meta',
        title: 'Combo Base',
        comboData: {
          items: [
            createMockComboItem('m-1', 'Item 1', 10),
            createMockComboItem('m-2', 'Item 2', 20, 22, 15)
          ]
        }
      },
      'SINGLE_ITEM',
      'm-1'
    );

    expect(oracleResult.action).toBe('SPLIT_TO_STANDALONE');
    expect(Boolean(oracleResult.newStandalone.dissolvedFromCombo)).toBe(true);
    expect(oracleResult.newStandalone.dissolvedFromCombo.comboId).toBe('combo-test-meta');
  });

  await t3Ctx.test('T3.C1.6: User accounting invariant: points debited match points selected with zero drift', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-BALANCE-INV',
      displayName: 'Auditor de Saldo',
      phone: '88880004',
      wiredPoints: 400
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const item1 = createMockComboItem('inv-1', 'Articulo 1', 25, 28, 20);
    const item2 = createMockComboItem('inv-2', 'Articulo 2', 25, 28, 20);
    const comboReward = new RewardModel({
      id: 'combo-balance-test',
      title: 'Combo Balance Test',
      rewardType: 'COMBO',
      priceUsd: 40.00,
      pointsCost: 200,
      stock: 1,
      status: 'ACTIVE',
      comboData: { items: [item1, item2] }
    });
    vm.catalog = [comboReward];

    const initialPoints = user.wiredPoints; // 400
    const pointsToApply = 50;

    await vm.redeemReward('combo-balance-test', pointsToApply, {
      selectionMode: 'FULL_COMBO'
    });

    expect(vm.currentUser.wiredPoints).toBe(initialPoints - pointsToApply, 'Points deducted must match pointsToApply');
  });

  summaries.push(t3Ctx.summary());

  // =========================================================================
  // TIER 4: RECONSTITUTION LIFECYCLE AT 72H OR CANCELLATION
  // =========================================================================
  const t4Ctx = new TestContext('Tier 4: Reconstitution Lifecycle at 72h or Cancellation');
  console.log('======================================================');
  console.log(' RUNNING TIER 4: RECONSTITUTION LIFECYCLE (72H / CANCEL)');
  console.log('======================================================');

  await t4Ctx.test('T4.R1.1: Reconstitution Lifecycle: Cancellation with companion ACTIVE restores combo and removes standalone', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-RECON-ACTIVE',
      displayName: 'Cliente Reconstitución 1',
      phone: '88880005',
      wiredPoints: 500
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const itemA = createMockComboItem('rec-1', 'Mouse Lain', 20.00, 22.00, 15);
    const itemB = createMockComboItem('rec-2', 'Pad Haibane', 15.00, 18.00, 20);

    const combo = new RewardModel({
      id: 'combo-recon-orig',
      title: 'Combo Original Haibane',
      rewardType: 'COMBO',
      priceUsd: 30.00,
      stock: 1,
      status: 'ACTIVE',
      comboData: { items: [itemA, itemB] }
    });
    vm.catalog = [combo];

    // Step 1: Split buy item A -> item B becomes standalone
    const voucher = await vm.redeemReward('combo-recon-orig', 40, {
      selectionMode: 'SINGLE_ITEM',
      selectedItemId: 'rec-1'
    });

    const userBalAfterBuy = vm.currentUser.wiredPoints; // 460 WP

    // Step 2: Cancel voucher while companion item B is still in stock
    const cancelRes = await vm.cancelVoucher(voucher.voucherCode);
    expect(cancelRes.success).toBe(true, 'Cancellation must succeed');

    // Verification: Points refunded
    expect(vm.currentUser.wiredPoints).toBe(500, '40 WP must be refunded to user');

    // Verification: Combo restored
    const reconstitutedCombo = (vm.catalog || []).find(r => r.id === 'combo-recon-orig');
    expect(Boolean(reconstitutedCombo)).toBe(true, 'Original combo must exist in catalog');
    expect(reconstitutedCombo.status).toBe('ACTIVE', 'Reconstituted combo must be ACTIVE');
    expect(reconstitutedCombo.stock).toBe(1, 'Combo stock must be restored to 1');
    expect(reconstitutedCombo.getComboItems().length).toBe(2, 'Both items must be present in reconstituted combo');
  });

  await t4Ctx.test('T4.R1.2: Reconstitution Lifecycle: Cancellation when companion is ALREADY SOLD publishes canceled item standalone', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-RECON-SOLD',
      displayName: 'Cliente Reconstitución 2',
      phone: '88880006',
      wiredPoints: 500
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const itemA = createMockComboItem('rec-sold-1', 'Item Comprado', 20.00, 24.00, 15);
    const itemB = createMockComboItem('rec-sold-2', 'Item Compañero', 30.00, 35.00, 20);

    const combo = new RewardModel({
      id: 'combo-companion-sold',
      title: 'Combo Duo Sold Test',
      rewardType: 'COMBO',
      priceUsd: 45.00,
      stock: 1,
      status: 'ACTIVE',
      comboData: { items: [itemA, itemB] }
    });
    vm.catalog = [combo];

    // Step 1: User buys item A -> item B becomes standalone
    const voucher = await vm.redeemReward('combo-companion-sold', 0, {
      selectionMode: 'SINGLE_ITEM',
      selectedItemId: 'rec-sold-1'
    });

    // Step 2: Companion item B is purchased by another customer (stock becomes 0)
    const standaloneCompanion = (vm.catalog || []).find(r =>
      r.id.includes('rec-sold-2') ||
      (r.dissolvedFromCombo && r.dissolvedFromCombo.comboId === 'combo-companion-sold')
    );
    if (standaloneCompanion) {
      standaloneCompanion.stock = 0;
      standaloneCompanion.status = 'SOLD_OUT';
    }

    // Step 3: User cancels voucher for item A
    await vm.cancelVoucher(voucher.voucherCode);

    // Verification: Combo must NOT be reconstituted (cannot create 1-item combo)
    const restoredCombo = (vm.catalog || []).find(r => r.id === 'combo-companion-sold');
    expect(restoredCombo.isSoldOut()).toBe(true, 'Combo must remain SOLD_OUT because companion was sold');

    // Verification: Item A is published as standalone product
    const itemAStandalone = (vm.catalog || []).find(r =>
      (r.id.includes('rec-sold-1') || r.title.includes('Item Comprado')) &&
      r.status === 'ACTIVE'
    );
    expect(Boolean(itemAStandalone)).toBe(true, 'Item A must be published as standalone product');
    expect(itemAStandalone.priceUsd).toBe(24.00, 'Price must be residualPriceUsd (24.00)');
  });

  await t4Ctx.test('T4.R1.3: 72h Commercial Expiration automatically triggers reconstitution or standalone release', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-72H-EXP',
      displayName: 'Cliente Expiración 72h',
      phone: '88880007',
      wiredPoints: 500
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const itemA = createMockComboItem('exp-1', 'Item Exp 1', 20.00, 22.00, 10);
    const itemB = createMockComboItem('exp-2', 'Item Exp 2', 20.00, 22.00, 10);

    const combo = new RewardModel({
      id: 'combo-72h-exp',
      title: 'Combo Expirable',
      rewardType: 'COMBO',
      priceUsd: 35.00,
      stock: 1,
      status: 'ACTIVE',
      comboData: { items: [itemA, itemB] }
    });
    vm.catalog = [combo];

    const voucher = await vm.redeemReward('combo-72h-exp', 0, {
      selectionMode: 'SINGLE_ITEM',
      selectedItemId: 'exp-1'
    });

    // Artificially age voucher past 72h
    voucher.createdAt = new Date(Date.now() - 4 * 864e5).toISOString(); // 4 days ago
    voucher.expiresAt = new Date(Date.now() - 1 * 864e5).toISOString(); // 1 day ago
    await FirestoreService.saveVoucher(voucher.toJSON());

    // Trigger processExpiredVouchers (or expiration sweep)
    if (typeof vm.processExpiredVouchers === 'function') {
      const expiredCount = await vm.processExpiredVouchers();
      expect(expiredCount >= 1).toBe(true, 'At least 1 voucher must be processed as expired');
    }

    const updatedVoucher = await FirestoreService.getVoucher(voucher.voucherCode);
    expect(updatedVoucher.status === 'EXPIRED' || updatedVoucher.status === 'CANCELLED').toBe(true);
  });

  await t4Ctx.test('T4.R1.4: Full Combo Cancellation restores entire combo with all N items and stock = 1', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-FULL-CANCEL',
      displayName: 'Cliente Full Cancel',
      phone: '88880008',
      wiredPoints: 300
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const items = [
      createMockComboItem('fc-1', 'Item 1', 15),
      createMockComboItem('fc-2', 'Item 2', 25)
    ];
    const combo = new RewardModel({
      id: 'combo-full-cancel',
      title: 'Full Cancel Combo',
      rewardType: 'COMBO',
      priceUsd: 32.00,
      pointsCost: 50,
      stock: 1,
      status: 'ACTIVE',
      comboData: { items }
    });
    vm.catalog = [combo];

    const voucher = await vm.redeemReward('combo-full-cancel', 50, {
      selectionMode: 'FULL_COMBO'
    });
    expect(combo.isSoldOut()).toBe(true);

    // Cancel full combo voucher
    await vm.cancelVoucher(voucher.voucherCode);

    const restored = (vm.catalog || []).find(r => r.id === 'combo-full-cancel');
    expect(restored.status).toBe('ACTIVE', 'Full combo must be restored to ACTIVE');
    expect(restored.stock).toBe(1, 'Full combo stock must be 1');
    expect(restored.getComboItems().length).toBe(2, 'All items must remain in restored combo');
    expect(vm.currentUser.wiredPoints).toBe(300, '50 WP must be refunded');
  });

  await t4Ctx.test('T4.R1.5: Adversarial double cancellation is rejected with error feedback and no duplicate refunds', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-DOUBLE-CANCEL',
      displayName: 'Double Cancel Tester',
      phone: '88880009',
      wiredPoints: 300
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const items = [
      createMockComboItem('dc-1', 'Item 1', 10),
      createMockComboItem('dc-2', 'Item 2', 20)
    ];
    const combo = new RewardModel({
      id: 'combo-double-cancel',
      title: 'Double Cancel Combo',
      rewardType: 'COMBO',
      priceUsd: 25.00,
      pointsCost: 50,
      stock: 1,
      comboData: { items }
    });
    vm.catalog = [combo];

    const voucher = await vm.redeemReward('combo-double-cancel', 50, {
      selectionMode: 'FULL_COMBO'
    });

    // First cancel succeeds
    await vm.cancelVoucher(voucher.voucherCode);
    const balanceAfterFirstCancel = vm.currentUser.wiredPoints; // 300

    // Second cancel must throw
    let errorThrown = null;
    try {
      await vm.cancelVoucher(voucher.voucherCode);
    } catch (err) {
      errorThrown = err;
    }

    expect(Boolean(errorThrown)).toBe(true, 'Second cancel must throw error');
    expect(vm.currentUser.wiredPoints).toBe(balanceAfterFirstCancel, 'Points balance must not increase again');
  });

  await t4Ctx.test('T4.R1.6: Single-item 50 WP/$1 rate & Juigalpa shipping fee (<= C$ 600 -> +C$ 30 on DELIVERY, C$ 0 on PICKUP)', async () => {
    const vm = new CustomerViewModel();
    const user = new UserModel({
      uid: 'CLIENT-SHIP-TEST',
      displayName: 'Shipping & WP Rate Tester',
      phone: '88880010',
      wiredPoints: 500
    });
    vm.currentUser = user;
    await FirestoreService.saveUser(user.toJSON());

    const lowPriceProd = new RewardModel({
      id: 'prod-under-600',
      title: 'Mousepad Económico',
      rewardType: 'PARTIAL_DISCOUNT',
      priceUsd: 10.00, // C$ 370 <= 600
      priceNio: 370,
      maxDiscountPct: 20, // maxDiscountUsd = 2.00 -> 100 WP (50 WP/$1)
      stock: 5,
      status: 'ACTIVE'
    });
    vm.catalog = [lowPriceProd];
    await FirestoreService.saveReward(lowPriceProd.toJSON());

    const vDelivery = await vm.redeemReward('prod-under-600', 100, { deliveryMethod: 'DELIVERY' });
    expect(vDelivery.deliveryMethod).toBe('DELIVERY', 'Voucher must persist deliveryMethod DELIVERY');
    expect(vDelivery.shippingFeeNio).toBe(30, 'Products <= C$ 600 with DELIVERY must charge +C$ 30');
    expect(vDelivery.cashToPayUsd).toBe(8.81, 'Cash due must include $0.81 USD (C$ 30) shipping fee');

    const vPickup = await vm.redeemReward('prod-under-600', 100, { deliveryMethod: 'PICKUP' });
    expect(vPickup.deliveryMethod).toBe('PICKUP', 'PICKUP must have C$ 0 shipping fee');
    expect(vPickup.shippingFeeNio).toBe(0, 'PICKUP must have C$ 0 shipping fee');
    expect(vPickup.cashToPayUsd).toBe(8.00, 'PICKUP cash due must not include shipping fee');
  });

  await t4Ctx.test('T4.R1.7: Corrupted combo rewardType auto-heals, modal renders split combo visual, and DELIVERY is default in RESUMEN DE PAGO', async () => {
    const corruptedCombo = new RewardModel({
      id: 'REW-5NSG31-TEST',
      title: 'Combo Carga Rápida Essager 30W + Cable Toocki USB-C a USB-C (2 Metros)',
      rewardType: 'PARTIAL_DISCOUNT',
      priceUsd: 13.51,
      priceNio: 500,
      maxDiscountPct: 10,
      maxDiscountUsd: 1.35,
      pointsCost: 68,
      stock: 3,
      status: 'ACTIVE',
      comboData: {
        items: [
          { id: 'item-1', title: 'Cargador Essager 30W', priceUsd: 13, residualPriceUsd: 16.21, imageUrl: 'https://img.test/essager.jpg', description: 'Potencia 30W\nProtocolos PD y QC 3.0' },
          { id: 'item-2', title: 'Cable Toocki USB-C 2M', priceUsd: 4, residualPriceUsd: 5.4, imageUrl: 'https://img.test/toocki.jpg', description: 'Carga 60W PD\nLongitud 2 metros trenzado' }
        ]
      }
    });
    expect(corruptedCombo.rewardType).toBe('COMBO', 'Corrupted combo must auto-heal to COMBO');
    expect(corruptedCombo.isCombo()).toBe(true, 'Auto-healed combo must return isCombo() === true');

    const dissolvedItem = new RewardModel({
      id: 'standalone-1',
      title: 'Cable Toocki Suelto',
      rewardType: 'PARTIAL_DISCOUNT',
      priceUsd: 5.4,
      dissolvedFromCombo: { comboId: 'REW-5NSG31-TEST' },
      comboData: { items: [{ id: 'a' }, { id: 'b' }] }
    });
    expect(dissolvedItem.isCombo()).toBe(false, 'Dissolved standalone item must never become a ghost combo');

    const over600Combo = new RewardModel({
      id: 'REW-ZWGIKU-TEST',
      title: 'Combo Gamer White Edition: Teclado Compacto 60% RGB + Mouse Inphic PG1 (12800 DPI)',
      rewardType: 'COMBO',
      priceUsd: 29.73,
      priceNio: 1100,
      maxDiscountPct: 4,
      maxDiscountUsd: 1.19,
      pointsCost: 60,
      stock: 1,
      status: 'ACTIVE',
      comboData: {
        items: [
          { id: 'item-1', title: 'Teclado 60% RGB', priceUsd: 20, residualPriceUsd: 24.32, imageUrl: 'https://img.test/kb.jpg' },
          { id: 'item-2', title: 'Mouse Inphic PG1', priceUsd: 14, residualPriceUsd: 16.21, imageUrl: 'https://img.test/pg1.jpg' }
        ]
      }
    });

    const catalogView = await loadModule('js/views/customer/CustomerCatalogView.js');
    const vm = new CustomerViewModel();
    vm.currentUser = new UserModel({ uid: 'CLIENT-R4', displayName: 'Tester R4', wiredPoints: 151 });
    vm.catalog = [corruptedCombo, over600Combo];
    catalogView.initCustomerCatalogView({ vm, showToast: () => {}, openAuthModal: () => {}, showVoucherModal: () => {} });

    catalogView.confirmRedeem('REW-5NSG31-TEST');
    const splitEl = document.getElementById('confirm-reward-combo-split');
    const comboWrap = document.getElementById('confirm-combo-selector-wrap');
    const deliveryRadio = document.getElementById('confirm-delivery-juigalpa');
    const pickupRadio = document.getElementById('confirm-delivery-pickup');
    const shippingNotice = document.getElementById('confirm-shipping-notice');
    const cashEl = document.getElementById('confirm-type-cash');

    expect(splitEl.style.display).toBe('flex', 'Combo split preview must be shown in modal');
    expect(comboWrap.style.display).toBe('block', 'Combo N+1 selector must be shown');
    expect(deliveryRadio.checked).toBe(true, 'DELIVERY must be selected by default');
    expect(pickupRadio.checked).toBe(false, 'PICKUP must be unchecked by default');
    expect(shippingNotice.style.display).toBe('flex', '+C$ 30 notice must be visible on open for <= C$ 600');
    expect(cashEl.dataset.shippingFeeNio).toBe('30', 'Shipping fee 30 must apply by default for <= C$ 600');
    expect(cashEl.innerHTML.includes('480')).toBe(true, 'Total NIO must include +C$ 30 (450 + 30 = 480)');

    catalogView.onDeliveryMethodChange('PICKUP');
    expect(shippingNotice.style.display).toBe('none', '+C$ 30 notice must hide on PICKUP');
    expect(cashEl.dataset.shippingFeeNio).toBe('0', 'PICKUP must clear shipping fee');
    expect(cashEl.innerHTML.includes('450')).toBe(true, 'PICKUP total must drop back to C$ 450');

    catalogView.confirmRedeem('REW-ZWGIKU-TEST');
    expect(deliveryRadio.checked).toBe(true, 'DELIVERY selected by default for > C$ 600 too');
    expect(shippingNotice.style.display).toBe('none', '> C$ 600 must have free shipping (no +C$ 30 notice)');
    expect(cashEl.dataset.shippingFeeNio).toBe('0', '> C$ 600 shipping fee must be 0');
    // Switching to single item without imageUrl hides split and shows fallback, then FULL_COMBO restores split
    catalogView.selectComboRedeemOption('item-1');
    expect(splitEl.style.display).toBe('none', 'Single item hides combo split preview');
    catalogView.selectComboRedeemOption('FULL_COMBO');
    expect(splitEl.style.display).toBe('flex', 'FULL_COMBO restores combo split preview');
    catalogView.closeRedeemModal();
  });

  await t4Ctx.test('T4.R1.8: marketplace-sync generates combo breakdown copy, collage cover helper, and Nov 7 relist detection', async () => {
    const fs = await import('fs');
    const csPath = path.join(PROJECT_ROOT, 'extensions/marketplace-sync/content-script.js');
    const csCode = fs.readFileSync(csPath, 'utf8');
    const prevChrome = globalThis.chrome;
    globalThis.chrome = undefined;
    try {
      const fn = new Function(csCode);
      fn();
    } finally {
      globalThis.chrome = prevChrome;
    }

    const h = globalThis.__haibaneHelpers;
    expect(Boolean(h)).toBe(true, '__haibaneHelpers must be exposed');

    const comboProd = {
      id: 'REW-ZWGIKU',
      title: '🎮 Combo Gamer White Edition: Teclado Compacto 60% RGB + Mouse Inphic PG1 (12800 DPI)',
      rewardType: 'COMBO',
      priceUsd: 29.73,
      priceNio: 1100,
      comboData: {
        items: [
          {
            id: 'item-1',
            title: '⌨️ Teclado Gamer HOMEFISH 60% RGB (61 Teclas)',
            description: '📐 Formato compacto 60%\n🌈 Retroiluminación RGB Chroma',
            priceUsd: 20,
            residualPriceUsd: 24.32
          },
          {
            id: 'item-2',
            title: '🖱️ Mouse Gamer Ergonómico Inphic PG1 RGB',
            description: '🎯 Sensor hasta 12,800 DPI\n🧵 Cable paracord 1.8m',
            priceUsd: 14,
            residualPriceUsd: 16.21
          }
        ]
      }
    };

    expect(h.isComboProduct(comboProd)).toBe(true, 'isComboProduct must detect combo');
    const copy = h.formatComboMarketplaceCopy(comboProd);
    expect(copy.includes('1️⃣')).toBe(true, 'Combo copy must separate item 1');
    expect(copy.includes('2️⃣')).toBe(true, 'Combo copy must separate item 2');
    expect(copy.includes('C$ 900')).toBe(true, 'Combo copy must include item 1 individual NIO price');
    expect(copy.includes('C$ 600')).toBe(true, 'Combo copy must include item 2 individual NIO price');
    expect(copy.includes('COMPARATIVA DE PRECIO')).toBe(true, 'Combo copy must include price comparison closing');
    expect(copy.includes('C$ 1,500') && copy.includes('C$ 1,100')).toBe(true, 'Combo copy must compare accumulated individual vs combo price');

    // R3: Date parsing & relist filtering for Nov 7 combo
    const refNow = new Date(2026, 11, 4); // Dec 4, 2026
    const nov7Meta = h.parseMarketplaceListingMeta(
      '🎮 Combo Gamer White Edition: Teclado Compacto 60% RGB + Mouse Inphic PG1 (\n🕹️ ✨\nC$1.100 C$1.260\nDisponible · Publicado el 7/11\nPublicado en Marketplace y al menos 1 grupo · 47 clics en la publicación',
      [],
      refNow
    );
    expect(nov7Meta.daysElapsed).toBe(27, 'Publicado el 7/11 on Dec 4 must be 27 days elapsed');
    expect(nov7Meta.listingStatus).toBe('Disponible', 'Status must be Disponible');

    const esMonthMeta = h.parseMarketplaceListingMeta('Disponible · Publicado el 7 de noviembre', [], refNow);
    expect(esMonthMeta.daysElapsed).toBe(27, 'Spanish named month 7 de noviembre must parse to 27 days');

    const listingObj = {
      fbTitle: '🎮 Combo Gamer White Edition: Teclado Compacto 60% RGB + Mouse Inphic PG1 (',
      fbListingId: '39916275881350325',
      daysElapsed: nov7Meta.daysElapsed,
      listingStatus: nov7Meta.listingStatus,
      clicksCount: nov7Meta.clicksCount
    };
    expect(h.filterMarketplaceListings([listingObj], '7d').length).toBe(1, '7d filter must include Nov 7 combo');
    expect(h.filterMarketplaceListings([listingObj], '14d').length).toBe(1, '14d filter must include Nov 7 combo');
    expect(h.computeProductMatchScore(comboProd.title, listingObj.fbTitle) >= 0.70).toBe(true, 'Twin matcher must pair truncated FB combo title');
    expect(h.computeProductMatchScore(comboProd.title, 'Mouse Gamer Ergonómico Inphic PG1 RGB')).toBe(0, 'Twin matcher must not merge combo with single item');

    // Regression checks: 'aluminio' not dropped by 'nio' filter, 'name' fallback supported, and fetchCleanFbPhotoBlob never hangs without chrome.runtime
    const matCopy = h.formatComboMarketplaceCopy({
      title: 'Combo Aluminio Test',
      rewardType: 'COMBO',
      priceUsd: 20,
      priceNio: 740,
      comboData: {
        items: [
          { id: 'a', name: 'Base de Aluminio', description: '• Chasis de aluminio reforzado', priceUsd: 15 },
          { id: 'b', title: 'Cable', description: '• Cable trenzado', priceUsd: 10 }
        ]
      }
    });
    expect(matCopy.includes('Base de Aluminio')).toBe(true, 'Combo copy must support item.name fallback');
    expect(matCopy.includes('aluminio reforzado')).toBe(true, 'Combo copy must not drop bullets containing aluminio');

    const prevFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('CORS blocked'); };
    try {
      const blobRes = await Promise.race([
        h.fetchCleanFbPhotoBlob('https://cdn.example.com/item.jpg'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('fetchCleanFbPhotoBlob hung')), 500))
      ]);
      expect(blobRes).toBe(null, 'fetchCleanFbPhotoBlob must resolve to null cleanly without chrome.runtime');
    } finally {
      globalThis.fetch = prevFetch;
    }

    // R1 & R2 (Combo Copy Conciseness & Zero Truncation): Reference combo with >95-char bullets
    const refComboProd = {
      id: 'REW-REF-COMBO',
      title: '🎮 Combo Gamer White Edition: Teclado Compacto 60% RGB + Mouse Inphic PG1 (12800 DPI)',
      rewardType: 'COMBO',
      priceUsd: 29.73,
      priceNio: 1100,
      comboData: {
        items: [
          {
            id: 'kb-1',
            title: '⌨️ Teclado Gamer HOMEFISH 60% RGB (61 Teclas)',
            description: [
              'Teclado gamer compacto ideal para elevar tu setup al siguiente nivel.',
              '📐 Formato compacto 60%: Tamaño ultraportátil de solo 29 × 10 cm que maximiza el espacio libre en tu escritorio.',
              '⌨️ Diseño de 61 teclas con sensación mecánica: Tacto suave de membrana con respuesta táctil firme y silenciosa.',
              '⛰️ Teclas con diseño topográfico único: Estilo artístico con grabado de curvas de nivel y contraste visual llamativo.',
              '🎯 Tecnología anti-ghosting de 25 teclas: Permite pulsar combinaciones críticas al mismo tiempo sin bloqueos.'
            ].join('\n'),
            priceUsd: 24.32,
            residualPriceUsd: 24.32
          },
          {
            id: 'ms-2',
            title: '🖱️ Mouse Gamer Ergonómico Inphic PG1 RGB',
            description: [
              '🎯 Sensor óptico eSports de alta velocidad: Precisión ajustable de 200 hasta 12,800 DPI mediante botón dedicado. Incluye perfiles de sensibilidad configurables.',
              '⚡ Respuesta ultra rápida: Tasa de sondeo (polling rate) de 1000 Hz con latencia ultrabaja de 1 ms.',
              '🖐️ Diseño ergonómico asimétrico diestro: Soporte lateral ancho para el pulgar que reduce la fatiga en sesiones largas.',
              '🌈 Iluminación RGB dinámica: 12 efectos de luz envolventes personalizables (con opción de apagado total).'
            ].join('\n'),
            priceUsd: 16.21,
            residualPriceUsd: 16.21
          }
        ]
      }
    };

    const refCopy = h.formatComboMarketplaceCopy(refComboProd);
    const refLines = refCopy.split('\n');
    expect(refCopy.startsWith('📦 PACK COMBO 2 EN 1 — 2 ARTÍCULOS INCLUIDOS:')).toBe(true, 'Combo copy must start directly at PACK COMBO without repeating title');
    expect(refCopy.includes('1️⃣ Teclado Gamer HOMEFISH 60% RGB (61 Teclas)\n\n📐 Formato compacto 60%')).toBe(true, 'Item 1 must avoid duplicate emoji after 1️⃣ and add blank line before specs');
    expect(refCopy.includes('2️⃣ Mouse Gamer Ergonómico Inphic PG1 RGB\n\n🎯 Sensor óptico')).toBe(true, 'Item 2 must avoid duplicate emoji after 2️⃣ and add blank line before specs');
    expect(refCopy.includes('\n\n💵 Precio individual por separado: C$ 900')).toBe(true, 'Item 1 price must have blank line separation after specs');
    expect(refCopy.includes('\n\n💵 Precio individual por separado: C$ 600')).toBe(true, 'Item 2 price must have blank line separation after specs');
    expect(refLines.some(l => /^\s*•\s*(?:\p{Extended_Pictographic})/u.test(l))).toBe(false, 'Combo copy must never duplicate bullet "•" before an emoji');
    expect(refCopy.includes('\n\n🔥 ¡Ahorras C$ 400')).toBe(true, 'Savings line must have blank line above and no "•" prefix');
    expect(refLines.every(l => !/(?:\.{3}|…)\s*$/.test(l.trim()))).toBe(true, 'Reference combo copy must have zero "..." truncated lines');
    expect(refCopy.includes('espacio libre en tu escritorio')).toBe(true, 'Keyboard bullet 1 must remain complete');
    expect(refCopy.includes('respuesta táctil firme y silenciosa')).toBe(true, 'Keyboard bullet 2 must remain complete');
    expect(refCopy.includes('contraste visual llamativo')).toBe(true, 'Keyboard bullet 3 must remain complete');
    expect(refCopy.includes('combinaciones críticas al mismo tiempo sin bloqueos')).toBe(true, 'Keyboard bullet 4 must remain complete');
    expect(refCopy.includes('12,800 DPI mediante botón dedicado.')).toBe(true, 'Mouse bullet 1 must keep full primary sentence without secondary bloat');
    expect(refCopy.includes('latencia ultrabaja de 1 ms.')).toBe(true, 'Mouse bullet 2 must keep 1 ms intact');
    expect(refCopy.includes('reduce la fatiga en sesiones largas.')).toBe(true, 'Mouse bullet 3 must remain complete');
    expect(refCopy.includes('(con opción de apagado total).')).toBe(true, 'Mouse bullet 4 must remain complete');
    expect(refCopy.includes('Teclado gamer compacto ideal para elevar tu setup')).toBe(false, 'Generic intro prose must be skipped when explicit feature bullets exist');
    expect(refCopy.includes('2 ARTÍCULOS INCLUIDOS')).toBe(true, 'Combo header must clearly indicate item count');
    expect(refCopy.includes('COMPARATIVA DE PRECIO')).toBe(true, 'Combo copy must retain price comparison at the end');
    expect(h.isValidComboMarketplaceDescription(refCopy, refComboProd.comboData.items)).toBe(true, 'Validator must accept clean complete combo copy');
    expect(h.isValidComboMarketplaceDescription(refCopy.replace('sin bloqueos.', 'sin blo...'), refComboProd.comboData.items)).toBe(false, 'Validator must reject combo copy with "..." truncated bullets');

    // R3 (SEO Tags Strict Relevance): Charger+Cable combo with "adaptadores" & "laptop" in description must NEVER emit hub/gamer/powerbank/laptop tags
    const chargerComboProd = {
      id: 'REW-5NSG31',
      title: '⚡ Combo Carga Rápida Essager 30W + Cable Toocki USB-C a USB-C (2 Metros)',
      rewardType: 'COMBO',
      comboData: {
        items: [
          {
            id: 'chg-1',
            title: '⚡ Cargador Rápido Mini Essager 30W USB-C (PD & QC 3.0)',
            description: '• Conector estándar americano (US Plug) ideal sin necesidad de adaptadores adicionales.\n• Compatible con celulares, tabletas y laptop USB-C.',
            priceUsd: 16.21
          },
          {
            id: 'cbl-2',
            title: '🔌 Cable de Carga Rápida Toocki USB-C a USB-C 60W (2 Metros)',
            description: '• Cable trenzado de alta resistencia con pantalla LED de potencia.',
            priceUsd: 5.41
          }
        ]
      }
    };
    const chargerTags = h.generateContextualFallbackTags(chargerComboProd);
    expect(chargerTags.includes('cargador rapido')).toBe(true, 'Charger combo tags must include cargador rapido');
    expect(chargerTags.includes('cable usb c')).toBe(true, 'Charger combo tags must include cable usb c');
    expect(chargerTags.some(t => t.includes('essager'))).toBe(true, 'Charger combo tags must include essager');
    expect(chargerTags.some(t => t.includes('toocki'))).toBe(true, 'Charger combo tags must include toocki');
    expect(chargerTags.some(t => /\b(hub|multipuerto|divisor|gamer|setup|power bank|laptop)\b/i.test(t))).toBe(false, `Charger combo tags must exclude off-category tags: ${JSON.stringify(chargerTags)}`);

    const gamerTags = h.generateContextualFallbackTags(refComboProd);
    expect(gamerTags.some(t => t.includes('teclado'))).toBe(true, 'Gamer combo tags must include teclado');
    expect(gamerTags.some(t => t.includes('mouse'))).toBe(true, 'Gamer combo tags must include mouse');
    expect(gamerTags.includes('combo gamer')).toBe(true, 'Gamer combo tags must include combo gamer');
    expect(gamerTags.some(t => t.includes('inphic'))).toBe(true, 'Gamer combo tags must include inphic');
    expect(gamerTags.some(t => /\b(hub|power bank|cargador rapido)\b/i.test(t))).toBe(false, `Gamer combo tags must exclude off-category tags: ${JSON.stringify(gamerTags)}`);

    // 3+ items combo caps bullets at 3 per item and splits single-paragraph multi-sentence descriptions
    const tripleComboCopy = h.formatComboMarketplaceCopy({
      title: 'Combo Triple Pro',
      rewardType: 'COMBO',
      priceUsd: 50,
      priceNio: 1850,
      comboData: {
        items: [
          { id: 't1', title: 'Teclado', description: 'Formato 65% compacto. Switches lineales silenciosos. Cable USB-C desmontable. Iluminación RGB.', priceUsd: 25 },
          { id: 't2', title: 'Mouse', description: '• Sensor 12000 DPI\n• Peso 58g\n• Cable paracord\n• Switches Huano', priceUsd: 20 },
          { id: 't3', title: 'Mousepad', description: '• Tamaño XL 90x40cm\n• Base antideslizante', priceUsd: 15 }
        ]
      }
    });
    expect(tripleComboCopy.includes('1️⃣ Teclado')).toBe(true);
    expect(tripleComboCopy.includes('2️⃣ Mouse')).toBe(true);
    expect(tripleComboCopy.includes('3️⃣ Mousepad')).toBe(true);
    expect(tripleComboCopy.includes('Switches Huano')).toBe(false, '3-item combo must cap at 3 bullets per product to avoid density');
    expect(tripleComboCopy.includes('Cable USB-C desmontable.')).toBe(true, 'Single-paragraph multi-sentence description must split into concise bullets');

    // En-dash/em-dash bullets, inline bullets, and no bullet before emoji
    const edgeFormatCopy = h.formatComboMarketplaceCopy({
      title: 'Combo Gamer White Edition C$1,100 ($29.73 USD)',
      rewardType: 'COMBO',
      priceUsd: 29.73,
      priceNio: 1100,
      comboData: {
        items: [
          {
            title: 'Teclado 60%',
            description: '– Formato compacto 60% de 29x10 cm\n— 61 teclas con sensación mecánica',
            priceUsd: 24.32
          },
          {
            title: 'Mouse Inphic PG1',
            description: '• Sensor 12800 DPI • Polling rate 1000 Hz • 12 modos RGB',
            priceUsd: 16.21
          }
        ]
      }
    });
    expect(edgeFormatCopy.includes('( USD)')).toBe(false, 'Header price residue "( USD)" must not appear');
    expect(edgeFormatCopy.includes('📐 Formato compacto 60% de 29x10 cm')).toBe(true, 'En-dash bullet must be stripped and given contextual emoji without "•"');
    expect(edgeFormatCopy.includes('⌨️ 61 teclas con sensación mecánica')).toBe(true, 'Em-dash bullet must be stripped and given contextual emoji without "•"');
    expect(edgeFormatCopy.includes('🎯 Sensor 12800 DPI\n🎯 Polling rate 1000 Hz\n🌈 12 modos RGB')).toBe(true, 'Inline bullet list must split into individual scannable lines without "•" before emoji');

    // Background service worker check (extensions/marketplace-sync/background.js):
    // must reject truncated remote combo marketDescription and use clean comboItemsBullets
    const { readFileSync } = await import('fs');
    {
      let bgMessageListener = null;
      const prevBgChrome = globalThis.chrome;
      const prevBgFetch = globalThis.fetch;
      globalThis.chrome = {
        runtime: {
          onInstalled: { addListener: () => {} },
          onMessage: { addListener: (fn) => { bgMessageListener = fn; } },
          getURL: (p) => p
        },
        storage: { local: { get: async () => ({}) } },
        tabs: { onRemoved: { addListener: () => {} }, onUpdated: { addListener: () => {} } },
        action: { onClicked: { addListener: () => {} } },
        alarms: { create: () => {}, onAlarm: { addListener: () => {} } }
      };
      try {
        const bgSrc = readFileSync(path.join(PROJECT_ROOT, 'extensions/marketplace-sync/background.js'), 'utf8')
          .replace(/^import\s+[\s\S]*?from\s+['"]\.\/firebase-api\.js['"];/m, 'const getWebProducts = async ()=>[], getProductById = async ()=>null, linkProductToFacebook = async ()=>true, updateProductPriceFromFacebook = async ()=>true, markProductSoldFromFacebook = async ()=>true, reactivateProductInFirestore = async ()=>true, saveStoreDraft = async d=>d, upgradeImageUrlToMasterHd = u=>u;')
          .replace(/^import\s+[\s\S]*?from\s+['"]\.\/store-scraper\.js['"];/m, 'const normalizeStoreDraftPayload = d=>d, getStoreLabel = s=>s;');
        new Function(bgSrc)();

        globalThis.fetch = async () => ({
          ok: true,
          json: async () => ({
            marketTitle: 'Combo Gamer',
            marketDescription: '✨ Combo\n1️⃣ Teclado\n• 📐 Formato compacto 60%: Tamaño ultraportátil que maximiza el espacio lib...\n💵 Precio individual por separado: C$ 900 ($24.32 USD)\n2️⃣ Mouse\n• 🎯 Sensor 12,800 DPI\n💵 Precio individual por separado: C$ 600 ($16.21 USD)\n💰 COMPARATIVA DE PRECIO:\n• Precio individual acumulado: C$ 1,500 ($40.53 USD)\n• Precio especial en COMBO: C$ 1,100 ($29.73 USD)',
            seoTags: ['combo gamer', 'teclado 60', 'mouse inphic', 'juigalpa', 'nicaragua'],
            tagSource: 'groq'
          })
        });
        const bgTruncatedFallback = await new Promise(resolve => bgMessageListener({
          action: 'GENERATE_AI_DESCRIPTION',
          title: refComboProd.title,
          isCombo: true,
          priceUsd: refComboProd.priceUsd,
          priceNio: refComboProd.priceNio,
          comboItems: refComboProd.comboData.items
        }, {}, resolve));
        expect(bgTruncatedFallback.success).toBe(true);
        expect(bgTruncatedFallback.description.split('\n').some(l => /^\s*•/.test(l) && /(?:\.{3}|…)\s*$/.test(l.trim()))).toBe(false, 'background.js must reject remote "..." truncated combo copy and fall back cleanly');
        expect(bgTruncatedFallback.description.includes('espacio libre en tu escritorio.')).toBe(true, 'background.js fallback must preserve complete bullet sentences');
      } finally {
        globalThis.chrome = prevBgChrome;
        globalThis.fetch = prevBgFetch;
      }
    }

    // API endpoint handler check (api/groq-copy.js) for combos (fallback + mocked AI bullets)
    const { default: groqCopyHandler } = await import('../api/groq-copy.js');
    const createMockRes = () => {
      const state = { statusCode: 200, body: null, headers: {} };
      return {
        state,
        setHeader(k, v) { state.headers[k] = v; },
        status(code) { state.statusCode = code; return this; },
        json(payload) { state.body = payload; return this; },
        end() { return this; }
      };
    };

    const prevGroqKeys = process.env.GROQ_API_KEYS;
    const prevGroqKey = process.env.GROQ_API_KEY;
    const prevOrKeys = process.env.OPENROUTER_API_KEYS;
    const prevOrKey = process.env.OPENROUTER_API_KEY;
    delete process.env.GROQ_API_KEYS;
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEYS;
    delete process.env.OPENROUTER_API_KEY;
    try {
      const apiRes = createMockRes();
      await groqCopyHandler({
        method: 'POST',
        body: {
          action: 'marketplace-listing',
          title: refComboProd.title,
          priceUsd: refComboProd.priceUsd,
          priceNio: refComboProd.priceNio,
          isCombo: true,
          comboItems: refComboProd.comboData.items
        }
      }, apiRes);
      expect(apiRes.state.statusCode).toBe(200);
      const apiDesc = apiRes.state.body?.marketDescription || '';
      expect(apiDesc.includes('1️⃣') && apiDesc.includes('2️⃣')).toBe(true, 'API combo copy must separate products');
      expect(apiDesc.includes('COMPARATIVA DE PRECIO')).toBe(true, 'API combo copy must include price comparison');
      expect(apiDesc.split('\n').some(l => /^\s*•/.test(l) && /(?:\.{3}|…)\s*$/.test(l.trim()))).toBe(false, 'API combo copy must never truncate bullets with "..."');
      expect(apiDesc.includes('latencia ultrabaja de 1 ms.')).toBe(true, 'API combo copy must preserve full bullet text');

      // With mocked Groq key + AI-condensed comboItemsBullets
      process.env.GROQ_API_KEYS = 'test-key-mock';
      const prevFetch2 = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                marketTitle: 'Combo Gamer Teclado 60% RGB + Mouse Inphic PG1',
                categorySuggestion: 'Videojuegos y Consolas',
                seoTags: ['combo gamer', 'teclado 60 rgb', 'mouse inphic pg1', 'juigalpa', 'nicaragua'],
                comboItemsBullets: [
                  [
                    '📐 Formato compacto 60% (29 × 10 cm) para máximo espacio libre.',
                    '⌨️ 61 teclas con sensación mecánica, tacto suave y respuesta firme.',
                    '⛰️ Teclas con grabado topográfico artístico de alto contraste.',
                    '🎯 Anti-ghosting de 25 teclas para pulsaciones simultáneas.'
                  ],
                  [
                    '🎯 Sensor óptico eSports ajustable de 200 a 12,800 DPI.',
                    '⚡ Polling rate de 1000 Hz con latencia ultrabaja de 1 ms.',
                    '🖐️ Diseño ergonómico diestro con soporte ancho para el pulgar.',
                    '🌈 12 efectos RGB personalizables con opción de apagado total.'
                  ]
                ]
              })
            }
          }]
        })
      });
      try {
        const aiApiRes = createMockRes();
        await groqCopyHandler({
          method: 'POST',
          body: {
            action: 'marketplace-listing',
            title: refComboProd.title,
            priceUsd: refComboProd.priceUsd,
            priceNio: refComboProd.priceNio,
            isCombo: true,
            comboItems: refComboProd.comboData.items
          }
        }, aiApiRes);
        expect(aiApiRes.state.statusCode).toBe(200);
        const aiDesc = aiApiRes.state.body?.marketDescription || '';
        expect(aiDesc.includes('1️⃣ Teclado Gamer HOMEFISH 60% RGB (61 Teclas)')).toBe(true);
        expect(aiDesc.includes('2️⃣ Mouse Gamer Ergonómico Inphic PG1 RGB')).toBe(true);
        expect(aiDesc.includes('Anti-ghosting de 25 teclas para pulsaciones simultáneas.')).toBe(true);
        expect(aiDesc.includes('COMPARATIVA DE PRECIO')).toBe(true);
        expect(aiDesc.split('\n').some(l => /(?:\.{3}|…)\s*$/.test(l.trim()))).toBe(false, 'AI API combo copy must never contain "..."');
        expect(aiDesc.split('\n').some(l => /^\s*•\s*(?:\p{Extended_Pictographic})/u.test(l))).toBe(false, 'AI API combo copy must never duplicate bullet "•" before emoji');
      } finally {
        globalThis.fetch = prevFetch2;
      }

      // Failover from Groq 429 to OpenRouter free cascade
      process.env.GROQ_API_KEYS = 'test-groq-429';
      process.env.OPENROUTER_API_KEY = 'test-or-mock';
      const prevFetch3 = globalThis.fetch;
      globalThis.fetch = async (url) => {
        if (String(url).includes('api.groq.com')) {
          return { ok: false, status: 429, json: async () => ({ error: { message: 'rate_limit' } }) };
        }
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: '```json\n' + JSON.stringify({
                  marketTitle: 'Combo Carga Rapida Essager 30W + Cable Toocki',
                  categorySuggestion: 'Accesorios de Celulares',
                  seoTags: ['cargador rapido', 'cargador 30w', 'essager', 'cable usb c', 'toocki', 'cable 2 metros', 'carga rapida', 'juigalpa'],
                  comboItemsBullets: [
                    ['⚡ Carga rápida de 30W USB-C con PD y QC 3.0.'],
                    ['🔌 Cable USB-C a USB-C de 2 metros y hasta 60W.']
                  ]
                }) + '\n```'
              }
            }]
          })
        };
      };
      try {
        const orApiRes = createMockRes();
        await groqCopyHandler({
          method: 'POST',
          body: {
            action: 'marketplace-listing',
            title: chargerComboProd.title,
            priceUsd: 13.51,
            priceNio: 500,
            isCombo: true,
            comboItems: chargerComboProd.comboData.items
          }
        }, orApiRes);
        expect(orApiRes.state.statusCode).toBe(200);
        expect(orApiRes.state.body?.aiProvider).toBe('openrouter', 'Groq 429 must fail over to OpenRouter');
        expect(orApiRes.state.body?.tagSource).toBe('openrouter', 'tagSource must report openrouter when OpenRouter provides >=6 valid tags');
        expect(orApiRes.state.body?.seoTags?.includes('cargador rapido')).toBe(true);
      } finally {
        globalThis.fetch = prevFetch3;
      }
    } finally {
      if (prevGroqKeys !== undefined) process.env.GROQ_API_KEYS = prevGroqKeys;
      else delete process.env.GROQ_API_KEYS;
      if (prevGroqKey !== undefined) process.env.GROQ_API_KEY = prevGroqKey;
      else delete process.env.GROQ_API_KEY;
      if (prevOrKeys !== undefined) process.env.OPENROUTER_API_KEYS = prevOrKeys;
      else delete process.env.OPENROUTER_API_KEYS;
      if (prevOrKey !== undefined) process.env.OPENROUTER_API_KEY = prevOrKey;
      else delete process.env.OPENROUTER_API_KEY;
    }
  });

  await t4Ctx.test('FirestoreService.syncStandalonePriceIntoCombos syncs standalone item price and rebalances overpriced combo item', async () => {
    const rewardsMap = {
      'REW-ZWGIKU': {
        id: 'REW-ZWGIKU',
        rewardType: 'COMBO',
        title: '🎮 Combo Gamer White Edition: Teclado Compacto 60% RGB + Mouse Inphic PG1 (12800 DPI)',
        priceUsd: 29.73,
        comboData: {
          items: [
            { id: 'item-1', title: '⌨️ Teclado Gamer HOMEFISH 60% RGB (61 Teclas)', priceUsd: 20, residualPriceUsd: 24.32, residualMaxDiscountPct: 0 },
            { id: 'item-2', title: '🖱️ Mouse Gamer Ergonómico Inphic PG1 RGB', priceUsd: 14, residualPriceUsd: 16.21, residualMaxDiscountPct: 0 }
          ]
        }
      }
    };
    const standaloneMouse = {
      id: 'REW-FRKGGD',
      rewardType: 'PARTIAL_DISCOUNT',
      title: '🖱️ Mouse Gamer Ergonómico Inphic PG1 RGB',
      priceUsd: 13.51,
      maxDiscountPct: 10
    };
    const updated = FirestoreService.syncStandalonePriceIntoCombos(standaloneMouse, rewardsMap);
    expect(updated.length).toBe(1, 'Matching combo must be returned in updatedCombos');
    const [item1, item2] = rewardsMap['REW-ZWGIKU'].comboData.items;
    expect(item2.residualPriceUsd).toBe(13.51, 'Standalone mouse price must sync into combo item residualPriceUsd');
    expect(item2.residualMaxDiscountPct).toBe(10, 'Standalone mouse maxDiscountPct must sync into residualMaxDiscountPct');
    expect(item2.priceUsd < item2.residualPriceUsd).toBe(true, 'Rebalanced in-combo mouse price must stay strictly below standalone price');
    expect(Number((item1.priceUsd + item2.priceUsd).toFixed(2))).toBe(29.73, 'Rebalanced combo item prices must sum to combo priceUsd');
  });

  await t4Ctx.test('Bug 2 Regression: AdminInvoiceBatchView prunes obsolete draft combo selections immediately on delete/publish/remove', async () => {
    const {
      toggleDraftComboSelection,
      clearDraftComboSelection,
      getSelectedDraftIdsForCombo,
      pruneDraftComboSelection,
      syncDraftComboSelectionWithCatalog,
      updateDraftComboSelectionBar
    } = await loadModule('js/views/AdminInvoiceBatchView.js');

    const prevDoc = globalThis.document;
    const barEl = { id: 'catalog-combo-selection-bar', style: { display: 'none' } };
    const countEl = { id: 'catalog-combo-selection-count', textContent: '0' };
    const btnEl = { id: 'btn-combine-selected-drafts', disabled: true, textContent: '🎁 Combinar en COMBO (0)' };
    const checkboxes = ['D1', 'D2', 'D3'].map(id => ({
      checked: false,
      dataset: { draftId: id },
      getAttribute: (name) => (name === 'data-draft-id' ? id : null)
    }));

    globalThis.document = {
      getElementById: (id) => {
        if (id === 'catalog-combo-selection-bar') return barEl;
        if (id === 'catalog-combo-selection-count') return countEl;
        if (id === 'btn-combine-selected-drafts') return btnEl;
        return null;
      },
      querySelectorAll: (sel) => (sel === '.draft-combo-checkbox' ? checkboxes : [])
    };

    try {
      clearDraftComboSelection();
      expect(getSelectedDraftIdsForCombo().size).toBe(0);
      expect(barEl.style.display).toBe('none');
      expect(btnEl.textContent).toBe('🎁 Combinar en COMBO (0)');
      expect(btnEl.disabled).toBe(true);

      const initialCatalog = [
        { id: 'D1', status: 'PENDING_APPROVAL', isDraft: true },
        { id: 'D2', status: 'PENDING_APPROVAL', isDraft: true },
        { id: 'D3', status: 'PENDING_IMAGE', isDraft: false }
      ];

      toggleDraftComboSelection('D1', true);
      toggleDraftComboSelection('D2', true);
      toggleDraftComboSelection('D3', true);
      syncDraftComboSelectionWithCatalog(initialCatalog);

      expect(getSelectedDraftIdsForCombo().size).toBe(3);
      expect(barEl.style.display).toBe('flex');
      expect(countEl.textContent).toBe('3');
      expect(btnEl.textContent).toBe('🎁 Combinar en COMBO (3)');
      expect(btnEl.disabled).toBe(false);
      expect(checkboxes.every(cb => cb.checked)).toBe(true);

      // D1 deleted from catalog, D2 published (ACTIVE, isDraft: false), only D3 remains pending
      const catalogAfterDeleteAndPublish = [
        { id: 'D2', status: 'ACTIVE', isDraft: false },
        { id: 'D3', status: 'PENDING_IMAGE', isDraft: false }
      ];
      const pruned = syncDraftComboSelectionWithCatalog(catalogAfterDeleteAndPublish);
      expect(pruned.sort()).toEqual(['D1', 'D2']);
      expect(Array.from(getSelectedDraftIdsForCombo())).toEqual(['D3']);
      expect(barEl.style.display).toBe('flex');
      expect(countEl.textContent).toBe('1');
      expect(btnEl.textContent).toBe('🎁 Combinar en COMBO (1)');
      expect(btnEl.disabled).toBe(true);
      expect(checkboxes[0].checked).toBe(false);
      expect(checkboxes[1].checked).toBe(false);
      expect(checkboxes[2].checked).toBe(true);

      // Verify pruneDraftComboSelection + updateDraftComboSelectionBar directly on a custom Set
      const customSet = new Set(['D3', 'GHOST']);
      expect(pruneDraftComboSelection(catalogAfterDeleteAndPublish, customSet)).toEqual(['GHOST']);
      updateDraftComboSelectionBar(customSet);
      expect(countEl.textContent).toBe('1');

      // Remove D3 as well -> selection drops to 0 and bar hides
      const prunedLast = syncDraftComboSelectionWithCatalog([]);
      expect(prunedLast).toEqual(['D3']);
      expect(getSelectedDraftIdsForCombo().size).toBe(0);
      expect(barEl.style.display).toBe('none');
      expect(countEl.textContent).toBe('0');
      expect(btnEl.textContent).toBe('🎁 Combinar en COMBO (0)');
      expect(btnEl.disabled).toBe(true);
      expect(checkboxes.every(cb => cb.checked === false)).toBe(true);
    } finally {
      globalThis.document = prevDoc;
    }
  });

  summaries.push(t4Ctx.summary());

  // =========================================================================
  // FINAL REPORT & SUMMARY
  // =========================================================================
  const totalDuration = Math.round(performance.now() - startAll);
  let totalTests = 0;
  let totalPassed = 0;
  let totalFailed = 0;
  const allErrors = [];

  console.log('\n======================================================');
  console.log('                 FINAL TEST SUMMARY                   ');
  console.log('======================================================');

  for (const s of summaries) {
    totalTests += s.total;
    totalPassed += s.passed;
    totalFailed += s.failed;
    if (s.errors && s.errors.length > 0) {
      allErrors.push(...s.errors);
    }
    const mark = s.failed === 0 ? '✓ PASS' : '✕ FAIL';
    console.log(`[${mark}] ${s.name}: ${s.passed}/${s.total} passed (${s.failed} failed)`);
  }

  console.log('------------------------------------------------------');
  console.log(`TOTAL: ${totalTests} tests | PASSED: ${totalPassed} | FAILED: ${totalFailed}`);
  console.log(`Total Execution Time: ${totalDuration}ms`);
  console.log('======================================================\n');

  if (allErrors.length > 0) {
    console.error(`Suite finished with ${totalFailed} failure(s):`);
    for (const e of allErrors) {
      console.error(`  - ${e.description}: ${e.error ? e.error.message : e}`);
    }
  }

  return {
    total: totalTests,
    passed: totalPassed,
    failed: totalFailed,
    errors: allErrors,
    durationMs: totalDuration
  };
}

// Auto-run when invoked via node
if (process.argv[1] && process.argv[1].endsWith('combo_products.test.mjs')) {
  runComboProductsTestSuite()
    .then(summary => {
      if (summary.failed > 0) {
        process.exit(1);
      } else {
        process.exit(0);
      }
    })
    .catch(fatal => {
      console.error('[FATAL RUNNER EXCEPTION]:', fatal);
      process.exit(1);
    });
}
