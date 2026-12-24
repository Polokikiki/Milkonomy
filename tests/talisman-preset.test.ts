import * as fs from "node:fs"
import * as path from "node:path"
import { expect, it } from "vitest"
/**
 * 预设里的腰带 + 符石（游戏 2026-12-24 更新「符石」）：
 * 词条计入加成并乘上腰带的符石威力；5 条特殊词条按期望值进对应的计算器。
 * 运行：npx vitest run tests/talisman-preset.test.ts
 */

async function boot() {
  const fakeReq = (result: unknown) => {
    const r: any = { result, error: null }
    setTimeout(() => r.onsuccess && r.onsuccess({ target: r }), 0)
    return r
  }
  const fakeStore = { get: () => fakeReq(undefined), put: () => fakeReq(undefined), delete: () => fakeReq(undefined) }
  const fakeTx: any = { objectStore: () => fakeStore, onerror: null, oncomplete: null, onabort: null }
  const fakeDb = { transaction: () => fakeTx, close: () => {} }
  ;(globalThis as any).indexedDB = { open: () => fakeReq(fakeDb) }

  const { pinia } = await import("@/pinia")
  const { setActivePinia } = await import("pinia")
  const { useGameStore, updateMarketData } = await import("@/pinia/stores/game")
  const { defaultActionConfig, normalizeTalismans } = await import("@/pinia/stores/player")

  const root = process.cwd()
  const dataJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/data.json"), "utf8"))
  const marketJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/market.json"), "utf8"))

  setActivePinia(pinia)
  const game = useGameStore(pinia)
  game.gameData = dataJson
  await new Promise(resolve => setTimeout(resolve, 50))
  game.marketData = await updateMarketData(null, marketJson, dataJson)
  game.clearAllCaches()

  const { buildBuffMap, getBeltStateOf, getExpMultiplierOf, getTalismanStatOf, runWithPlayerContext } = await import("@/common/apis/player")
  const { GatherCalculator } = await import("@/calculator/gather")
  const { ManufactureCalculator } = await import("@/calculator/manufacture")
  const { EnhanceCalculator } = await import("@/calculator/enhance")
  const { TransmuteCalculator } = await import("@/calculator/alchemy")
  const { COIN_HRID } = await import("@/pinia/stores/game")
  const { getItemDetailOf } = await import("@/common/apis/game")
  return {
    buildBuffMap,
    getBeltStateOf,
    getExpMultiplierOf,
    getTalismanStatOf,
    runWithPlayerContext,
    GatherCalculator,
    ManufactureCalculator,
    EnhanceCalculator,
    TransmuteCalculator,
    COIN_HRID,
    getItemDetailOf,
    normalizeTalismans,
    dataJson,
    config: defaultActionConfig("符石", "#409eff") as any
  }
}

// 启动一次要几秒：所有用例共用同一个环境
const ctx = boot()
const TIMEOUT = 180000

const BELT_1 = "/items/talisman_belt" // 1 个槽，符石威力 +10%
const BELT_3 = "/items/orions_belt" // 3 个槽，符石威力 +20%
const GRADE_1 = 0.02 // 专业词条 1 级

type Mod = [name: string, grade: number]

/** 一颗生活符石 */
function skilling(...mods: Mod[]) {
  return { type: "skilling", modifiers: mods.map(([name, grade]) => ({ hrid: `/talisman_modifiers/${name}`, grade })) }
}

/** 一个不带任何装备、茶、房子、战斗房、符石的干净预设 */
function cleanConfig(config: any) {
  const clone = structuredClone(config)
  for (const actionConfig of clone.actionConfigMap.values()) {
    for (const slot of ["tool", "legs", "body", "back", "charm"]) {
      if (actionConfig[slot]) actionConfig[slot] = { ...actionConfig[slot], hrid: undefined, enhanceLevel: undefined }
    }
    actionConfig.tea = []
    actionConfig.houseLevel = 0
  }
  for (const slot of clone.specialEquimentMap.keys()) {
    clone.specialEquimentMap.set(slot, { ...clone.specialEquimentMap.get(slot), hrid: undefined, enhanceLevel: undefined })
  }
  clone.combatHouseLevel = 0
  clone.talismans = []
  return clone
}

/** 穿上腰带并镶上符石 */
function withTalismans(config: any, beltHrid: string, enhanceLevel = 0, talismans: any[] = []) {
  config.specialEquimentMap.set("belt", { type: "belt", hrid: beltHrid, enhanceLevel })
  config.talismans = talismans
  return config
}

function diff(withTalisman: Record<string, number>, bare: Record<string, number>, key: string) {
  return (withTalisman[key] || 0) - (bare[key] || 0)
}

it("符石词条计入加成，并乘上腰带的符石威力", async () => {
  const { buildBuffMap, config } = await ctx
  const bare = buildBuffMap(cleanConfig(config))
  const belt1 = buildBuffMap(withTalismans(cleanConfig(config), BELT_1, 0, [skilling(["milking_efficiency", 1])]))
  expect(diff(belt1, bare, "milkingEfficiency")).toBeCloseTo(GRADE_1 * 1.1, 12)
  // 只影响对应的专业
  expect(diff(belt1, bare, "foragingEfficiency")).toBe(0)

  const belt3 = buildBuffMap(withTalismans(cleanConfig(config), BELT_3, 0, [skilling(["milking_efficiency", 1])]))
  expect(diff(belt3, bare, "milkingEfficiency")).toBeCloseTo(GRADE_1 * 1.2, 12)
}, TIMEOUT)

it("预设里有一件当前游戏数据没有的装备（如数据还没同步到新版时的腰带）：当作没穿，不影响其它加成", async () => {
  const { buildBuffMap, config, dataJson } = await ctx
  const unknown = "/items/not_in_this_game_data"
  expect(dataJson.itemDetailMap[unknown]).toBeUndefined()
  const bare = cleanConfig(config)
  const stale = withTalismans(structuredClone(bare), unknown, 5)
  stale.specialEquimentMap.set("neck", { type: "neck", hrid: unknown, enhanceLevel: 3 })
  expect(() => buildBuffMap(stale)).not.toThrow()
  expect(buildBuffMap(stale)).toEqual(buildBuffMap(bare))
}, TIMEOUT)

it("强化腰带提高符石威力", async () => {
  const { buildBuffMap, getBeltStateOf, dataJson, config } = await ctx
  const table = dataJson.enhancementLevelTotalBonusMultiplierTable
  const belt = withTalismans(cleanConfig(config), BELT_1, 10, [skilling(["skilling_speed", 1])])
  const power = getBeltStateOf(belt)!.power
  expect(power).toBeCloseTo(0.1 + 0.002 * table[10], 12)
  expect(diff(buildBuffMap(belt), buildBuffMap(cleanConfig(config)), "skillingSpeed")).toBeCloseTo(0.01 * (1 + power), 12)
}, TIMEOUT)

it("同一词条在不同符石上相加；超出腰带槽数的符石不生效", async () => {
  const { buildBuffMap, config } = await ctx
  const bare = buildBuffMap(cleanConfig(config))
  const two = [skilling(["milking_efficiency", 1]), skilling(["milking_efficiency", 1])]
  expect(diff(buildBuffMap(withTalismans(cleanConfig(config), BELT_3, 0, two)), bare, "milkingEfficiency")).toBeCloseTo(2 * GRADE_1 * 1.2, 12)
  // 1 个槽的腰带：第二颗不生效
  expect(diff(buildBuffMap(withTalismans(cleanConfig(config), BELT_1, 0, two)), bare, "milkingEfficiency")).toBeCloseTo(GRADE_1 * 1.1, 12)
}, TIMEOUT)

it("没穿腰带、或镶的是战斗符石时，不产生任何生活加成", async () => {
  const { buildBuffMap, config } = await ctx
  const bare = buildBuffMap(cleanConfig(config))
  const noBelt = cleanConfig(config)
  noBelt.talismans = [skilling(["milking_efficiency", 1])]
  expect(buildBuffMap(noBelt)).toEqual(bare)

  const combat = { ...skilling(["milking_efficiency", 1]), type: "combat" }
  expect(buildBuffMap(withTalismans(cleanConfig(config), BELT_3, 0, [combat]))).toEqual(bare)
}, TIMEOUT)

it("特殊词条不叠加：同时只生效等级最高的一条", async () => {
  const { buildBuffMap, config } = await ctx
  const low = withTalismans(cleanConfig(config), BELT_3, 0, [skilling(["abundance", 1])])
  const both = withTalismans(cleanConfig(config), BELT_3, 0, [skilling(["abundance", 1]), skilling(["abundance", 3])])
  // 丰饶 1 级 1%、3 级 2%
  expect(buildBuffMap(low).abundance).toBeCloseTo(0.01 * 1.2, 12)
  expect(buildBuffMap(both).abundance).toBeCloseTo(0.02 * 1.2, 12)
}, TIMEOUT)

it("通用经验按「经验」相加，专业经验按独立的「行动经验」倍率相乘", async () => {
  const { buildBuffMap, getExpMultiplierOf, runWithPlayerContext, config } = await ctx
  const bare = buildBuffMap(cleanConfig(config))
  const belt = withTalismans(cleanConfig(config), BELT_1, 0, [skilling(["skilling_experience", 1], ["milking_experience", 1])])
  const map = buildBuffMap(belt)
  expect(diff(map, bare, "skillingExperience")).toBeCloseTo(0.01 * 1.1, 12)
  expect(diff(map, bare, "milkingActionExperience")).toBeCloseTo(GRADE_1 * 1.1, 12)
  expect(diff(map, bare, "milkingExperience")).toBe(0)
  const multiplier = runWithPlayerContext(belt, () => getExpMultiplierOf("milking"))
  expect(multiplier).toBeCloseTo((1 + 0.011) * (1 + 0.022), 12)
}, TIMEOUT)

it("顿悟：经验倍率再乘 (1 + 顿悟)", async () => {
  const { getExpMultiplierOf, getTalismanStatOf, runWithPlayerContext, config } = await ctx
  const belt = withTalismans(cleanConfig(config), BELT_1, 0, [skilling(["epiphany", 1])])
  const multiplier = runWithPlayerContext(belt, () => {
    // 经验加成本身不受顿悟影响
    expect(getTalismanStatOf("Epiphany")).toBeCloseTo(0.011, 12)
    return getExpMultiplierOf("cheesesmithing")
  })
  expect(multiplier).toBeCloseTo(1.011, 12)
}, TIMEOUT)

it("振奋：只按期望放大烹饪 / 冲泡的茶，其它来源和专业不受影响", async () => {
  const { buildBuffMap, config } = await ctx
  const cooking = (withInvigoration: boolean) => {
    const c = cleanConfig(config)
    c.actionConfigMap.get("cooking").tea = ["/items/gourmet_tea", "/items/artisan_tea", "/items/efficiency_tea"]
    c.actionConfigMap.get("tailoring").tea = ["/items/artisan_tea", "/items/efficiency_tea"]
    return buildBuffMap(withInvigoration ? withTalismans(c, BELT_1, 0, [skilling(["invigoration", 1])]) : c)
  }
  const plain = cooking(false)
  const boosted = cooking(true)
  // 振奋 1 级 3%，乘上符石威力
  const scale = 1 + 0.03 * 1.1
  expect(boosted.cookingGourmet / plain.cookingGourmet).toBeCloseTo(scale, 12)
  expect(boosted.cookingArtisan / plain.cookingArtisan).toBeCloseTo(scale, 12)
  expect(boosted.cookingEfficiency / plain.cookingEfficiency).toBeCloseTo(scale, 12)
  // 裁缝的茶不变
  expect(boosted.tailoringArtisan).toBe(plain.tailoringArtisan)
  expect(boosted.tailoringEfficiency).toBe(plain.tailoringEfficiency)
}, TIMEOUT)

it("丰饶：采集产物期望 × (1 + 2 × 丰饶)，稀有掉落和精华不变", async () => {
  const { GatherCalculator, runWithPlayerContext, dataJson, config } = await ctx
  const run = (withAbundance: boolean) => runWithPlayerContext(
    withAbundance ? withTalismans(cleanConfig(config), BELT_1, 0, [skilling(["abundance", 2])]) : cleanConfig(config),
    () => new GatherCalculator({ hrid: "/items/milk", project: "挤奶", action: "milking" }).productList
  )
  const plain = run(false)
  const boosted = run(true)
  const dropHrids = new Set(dataJson.actionDetailMap["/actions/milking/cow"].dropTable.map((d: any) => d.itemHrid))
  expect(boosted).toHaveLength(plain.length)
  // 丰饶 2 级 1.5%，乘上符石威力
  const factor = 1 + 2 * 0.015 * 1.1
  plain.forEach((product, index) => {
    if (dropHrids.has(product.hrid)) {
      expect(boosted[index].count / product.count).toBeCloseTo(factor, 12)
    } else {
      // 稀有掉落 / 精华：数量不变，掉率也不变
      expect(boosted[index].count).toBe(product.count)
      expect(boosted[index].rate).toBe(product.rate)
    }
  })
}, TIMEOUT)

it("招财：锻造 / 制作 / 裁缝按期望额外获得产出物商店价的金币，其它技能没有", async () => {
  const { ManufactureCalculator, runWithPlayerContext, dataJson, getItemDetailOf, COIN_HRID, config } = await ctx
  const recipe = Object.values(dataJson.actionDetailMap).find((action: any) =>
    action.hrid.startsWith("/actions/crafting/") && !action.upgradeItemHrid && action.inputItems.length > 0
  ) as any
  const hrid = recipe.outputItems[0].itemHrid
  const belt = withTalismans(cleanConfig(config), BELT_1, 0, [skilling(["prosperity", 3])])
  const products = runWithPlayerContext(belt, () => new ManufactureCalculator({ hrid, project: "制作", action: "crafting" }).productListWithPrice)
  const coin = products.filter(product => product.hrid === COIN_HRID)
  expect(coin).toHaveLength(1)
  // 招财 3 级 6%，乘上符石威力
  const expected = 0.06 * 1.1 * recipe.outputItems.reduce((sum: number, output: any) => sum + getItemDetailOf(output.itemHrid).sellPrice * output.count, 0)
  expect(coin[0].count).toBeCloseTo(expected, 12)
  // 金币就按 1 金币计价
  expect(coin[0].price).toBe(1)

  // 烹饪不享受招财
  const cooking = Object.values(dataJson.actionDetailMap).find((action: any) => action.hrid.startsWith("/actions/cooking/")) as any
  const cookingProducts = runWithPlayerContext(belt, () => new ManufactureCalculator({ hrid: cooking.outputItems[0].itemHrid, project: "烹饪", action: "cooking" }).productList)
  expect(cookingProducts.some(product => product.hrid === COIN_HRID)).toBe(false)
}, TIMEOUT)

it("节用：炼金催化剂与强化垫子按期望消耗", async () => {
  const { TransmuteCalculator, EnhanceCalculator, runWithPlayerContext, dataJson, config } = await ctx
  const transmutable = Object.values(dataJson.itemDetailMap).find((item: any) => item.alchemyDetail?.transmuteDropTable != null) as any
  const belt = withTalismans(cleanConfig(config), BELT_1, 0, [skilling(["conservation", 2])])
  const conservation = 0.03 * 1.1 // 节用 2 级 3%，乘上符石威力

  const catalystCount = (withConservation: boolean) => runWithPlayerContext(
    withConservation ? belt : cleanConfig(config),
    () => new TransmuteCalculator({ hrid: transmutable.hrid, catalystRank: 1 }).ingredientList.find(item => item.hrid.includes("catalyst"))!.count
  )
  expect(catalystCount(true) / catalystCount(false)).toBeCloseTo(1 - conservation, 12)

  const protectionCount = (withConservation: boolean) => runWithPlayerContext(
    withConservation ? belt : cleanConfig(config),
    () => new EnhanceCalculator({ hrid: "/items/cheese_sword", enhanceLevel: 10, protectLevel: 8 }).ingredientList[1].count
  )
  expect(protectionCount(true) / protectionCount(false)).toBeCloseTo(1 - conservation, 12)
}, TIMEOUT)

it("节用：贤者镜方案里只有普通强化阶段的垫子按期望消耗，贤者镜数量和动作数不变", async () => {
  const { runWithPlayerContext, config } = await ctx
  const { calculatePhilosopherEnhanceFlow } = await import("@/calculator/enhance")
  const plan = { hrid: "/items/cheese_sword", targetLevel: 10, protectLevel: 6, philosopherProtectLevel: 8 }
  const flow = (withConservation: boolean) => runWithPlayerContext(
    withConservation ? withTalismans(cleanConfig(config), BELT_1, 0, [skilling(["conservation", 2])]) : cleanConfig(config),
    () => calculatePhilosopherEnhanceFlow(plan)!
  )
  const plain = flow(false)
  const saved = flow(true)
  expect(plain.protectionCount).toBeGreaterThan(0)
  // 节用 2 级 3%，乘上符石威力
  expect(saved.protectionCount / plain.protectionCount).toBeCloseTo(1 - 0.03 * 1.1, 12)
  // 只影响消耗，不影响走向：贤者镜和强化次数不变
  expect(saved.mirrorCount).toBe(plain.mirrorCount)
  expect(saved.totalActions).toBe(plain.totalActions)
  // 分步明细里的垫子只出现在普通强化阶段，合计等于总数
  const steps = saved.steps as any[]
  expect(steps.filter(step => step.mode === "normal").reduce((sum, step) => sum + step.protectionCount, 0)).toBeCloseTo(saved.protectionCount, 12)
  expect(steps.filter(step => step.mode === "philosopher").every(step => step.protectionCount === 0)).toBe(true)
}, TIMEOUT)

it("装备优化的贤者镜成本按各自的预设算：缓存按预设分开，行情变了作废", async () => {
  const { runWithPlayerContext, dataJson, config } = await ctx
  const { philosopherCostOf } = await import("@/common/apis/upgrade/philosopherCost")
  const { calculatePhilosopherEnhanceFlow } = await import("@/calculator/enhance")
  const { getPriceOf } = await import("@/common/apis/game")
  const { pinia } = await import("@/pinia")
  const { useGameStore } = await import("@/pinia/stores/game")
  const { nextTick } = await import("vue")
  const plainConfig = cleanConfig(config)
  const savedConfig = withTalismans(cleanConfig(config), BELT_1, 0, [skilling(["conservation", 2])])
  const LEVEL = 10

  // 找一件底材、强化材料、镜子都有卖价的装备
  const target = (Object.values(dataJson.itemDetailMap) as any[]).find((item) => {
    if (!item.enhancementCosts || !item.isTradable || getPriceOf(item.hrid, 0).ask < 0) return false
    return item.enhancementCosts.every((cost: any) => getPriceOf(cost.itemHrid, 0).ask >= 0) && philosopherCostOf(item.hrid, LEVEL, {}, plainConfig) != null
  }) as any
  expect(target).toBeTruthy()

  const plain = philosopherCostOf(target.hrid, LEVEL, {}, plainConfig)!
  const saved = philosopherCostOf(target.hrid, LEVEL, {}, savedConfig)!
  expect(saved.totalCost).toBeLessThan(plain.totalCost)
  // 同一个方案换到带节用的预设，省下的 = 少用的垫子 × 垫子单价；最优方案可能因垫子变便宜而调整，所以实际省的只多不少
  const plan = { hrid: target.hrid, targetLevel: LEVEL, protectLevel: plain.protectLevel, philosopherProtectLevel: plain.philosopherProtectLevel }
  const protectionUsed = (cfg: any) => runWithPlayerContext(cfg, () => calculatePhilosopherEnhanceFlow(plan)!.protectionCount)
  const protectionUnit = Math.min(...[target.hrid, ...(target.protectionItemHrids ?? []), "/items/mirror_of_protection"]
    .map((hrid: string) => getPriceOf(hrid, 0).ask)
    .filter((price: number) => price >= 0))
  expect(plain.totalCost - saved.totalCost).toBeGreaterThanOrEqual((protectionUsed(plainConfig) - protectionUsed(savedConfig)) * protectionUnit - 1e-6)

  // 再问一遍，两份预设各自拿到各自的结果（缓存没有串）
  expect(philosopherCostOf(target.hrid, LEVEL, {}, plainConfig)!.totalCost).toBe(plain.totalCost)
  expect(philosopherCostOf(target.hrid, LEVEL, {}, savedConfig)!.totalCost).toBe(saved.totalCost)

  // 行情变了作废：贤者镜涨价 10 倍后，同一份预设下的成本高于涨价前
  // （站内监听器会 structuredClone 整份行情，所以这里必须用原始对象拼，不能带响应式代理）
  const game = useGameStore(pinia) as any
  const { toRaw } = await import("vue")
  const original = game.marketData
  const raw = toRaw(original)
  const mirror = raw.marketData["/items/philosophers_mirror"]
  game.marketData = {
    ...raw,
    marketData: { ...raw.marketData, "/items/philosophers_mirror": { ...mirror, 0: { ...mirror[0], ask: mirror[0].ask * 10 } } }
  }
  game.clearAllCaches()
  await nextTick()
  expect(philosopherCostOf(target.hrid, LEVEL, {}, savedConfig)!.totalCost).toBeGreaterThan(saved.totalCost)

  game.marketData = original
  game.clearAllCaches()
}, TIMEOUT)

it("插件导出的符石整理成预设数组：按槽位排、空槽补位、认不出的词条丢弃", async () => {
  const { normalizeTalismans } = await ctx
  const list = normalizeTalismans([
    { slotIndex: 2, talismanTypeHrid: "/talisman_types/skilling", modifiers: [{ hrid: "/talisman_modifiers/milking_speed", grade: 9 }, { hrid: "/talisman_modifiers/no_such_modifier", grade: 1 }] },
    { slotIndex: 3, type: "combat", modifiers: [{ hrid: "/talisman_modifiers/melee_damage", grade: 2 }] },
    { slotIndex: 1, modifiers: [{ hrid: "/talisman_modifiers/skilling_experience", grade: 1 }, { hrid: "/talisman_modifiers/skilling_speed", grade: 0 }] }
  ])
  expect(list).toEqual([
    { type: "skilling", modifiers: [{ hrid: "/talisman_modifiers/skilling_experience", grade: 1 }] },
    { type: "skilling", modifiers: [{ hrid: "/talisman_modifiers/milking_speed", grade: 6 }] },
    { type: "combat", modifiers: [{ hrid: "/talisman_modifiers/melee_damage", grade: 2 }] }
  ])
  // 中间的空槽补空符石，末尾的空槽不留
  expect(normalizeTalismans([{ slotIndex: 2, modifiers: [{ hrid: "/talisman_modifiers/skilling_speed", grade: 1 }] }])).toEqual([
    { type: "skilling", modifiers: [] },
    { type: "skilling", modifiers: [{ hrid: "/talisman_modifiers/skilling_speed", grade: 1 }] }
  ])
  expect(normalizeTalismans([{ slotIndex: 1, modifiers: [{ hrid: "/talisman_modifiers/no_such_modifier", grade: 1 }] }])).toEqual([])
  expect(normalizeTalismans(undefined)).toEqual([])
  expect(normalizeTalismans("x")).toEqual([])
}, TIMEOUT)
