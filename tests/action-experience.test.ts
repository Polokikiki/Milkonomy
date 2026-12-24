import * as fs from "node:fs"
import * as path from "node:path"
import { expect, it } from "vitest"
/**
 * 行动经验（游戏 2026-12-24 更新）：装备提供的专业经验是独立的相乘倍率，不再与通用「经验」相加
 * 运行：npx vitest run tests/action-experience.test.ts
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
  const { defaultActionConfig } = await import("@/pinia/stores/player")

  const root = process.cwd()
  const dataJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/data.json"), "utf8"))
  const marketJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/market.json"), "utf8"))

  setActivePinia(pinia)
  const game = useGameStore(pinia)
  game.gameData = dataJson
  await new Promise(resolve => setTimeout(resolve, 50))
  game.marketData = await updateMarketData(null, marketJson, dataJson)
  game.clearAllCaches()

  const { buildBuffMap, getExpMultiplierOf, runWithPlayerContext } = await import("@/common/apis/player")
  const { GatherCalculator } = await import("@/calculator/gather")
  const { getActionDetailOf, getItemDetailOf } = await import("@/common/apis/game")
  return { buildBuffMap, getExpMultiplierOf, runWithPlayerContext, GatherCalculator, getActionDetailOf, getItemDetailOf, dataJson, config: defaultActionConfig("行动经验", "#409eff") as any }
}

// 启动一次要几秒：所有用例共用同一个环境
const ctx = boot()
const TIMEOUT = 180000

const CHARM = "/items/basic_milking_charm" // 挤奶经验 +2%，强化每级 +0.2%
const NECKLACE = "/items/necklace_of_wisdom" // 全局生活经验

/** 一个不带任何装备、茶、房子、战斗房的干净预设 */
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
  return clone
}

it("装备上的专业经验记为行动经验，不再混进相加的经验", async () => {
  const { buildBuffMap, config, dataJson } = await ctx
  expect(dataJson.itemDetailMap[CHARM].equipmentDetail.noncombatStats.milkingExperience).toBeCloseTo(0.02, 12)

  const bare = buildBuffMap(cleanConfig(config))
  const withCharm = cleanConfig(config)
  withCharm.actionConfigMap.get("milking").charm = { type: "charm", hrid: CHARM, enhanceLevel: 0 }
  const map = buildBuffMap(withCharm)

  // 2% 进了独立的行动经验
  expect((map.milkingActionExperience || 0) - (bare.milkingActionExperience || 0)).toBeCloseTo(0.02, 12)
  // 相加的经验不因为这件装备而变
  expect((map.milkingExperience || 0) - (bare.milkingExperience || 0)).toBe(0)
  expect((map.skillingExperience || 0) - (bare.skillingExperience || 0)).toBe(0)
}, TIMEOUT)

it("强化等级带来的专业经验同样记为行动经验", async () => {
  const { buildBuffMap, config, dataJson } = await ctx
  const table = dataJson.enhancementLevelTotalBonusMultiplierTable
  const withCharm = cleanConfig(config)
  withCharm.actionConfigMap.get("milking").charm = { type: "charm", hrid: CHARM, enhanceLevel: 10 }
  const map = buildBuffMap(withCharm)
  expect(map.milkingActionExperience).toBeCloseTo(0.02 + 0.002 * table[10], 12)
}, TIMEOUT)

it("装备上的全局生活经验仍按经验相加", async () => {
  const { buildBuffMap, getItemDetailOf, config } = await ctx
  const stat = getItemDetailOf(NECKLACE).equipmentDetail!.noncombatStats.skillingExperience!
  const bare = buildBuffMap(cleanConfig(config))
  const withNecklace = cleanConfig(config)
  withNecklace.specialEquimentMap.set("neck", { type: "neck", hrid: NECKLACE, enhanceLevel: 0 })
  const map = buildBuffMap(withNecklace)
  expect((map.skillingExperience || 0) - (bare.skillingExperience || 0)).toBeCloseTo(stat, 12)
  expect(map.skillingActionExperience).toBeUndefined()
}, TIMEOUT)

it("经验倍率 = (1 + 经验) × (1 + 行动经验)，采集经验按此计算", async () => {
  const { buildBuffMap, getExpMultiplierOf, runWithPlayerContext, GatherCalculator, getActionDetailOf, config } = await ctx
  const withCharm = cleanConfig(config)
  withCharm.actionConfigMap.get("milking").charm = { type: "charm", hrid: CHARM, enhanceLevel: 0 }
  withCharm.combatHouseLevel = 20 // 战斗房每级全局经验 +0.05%

  const map = buildBuffMap(withCharm)
  expect(map.skillingExperience).toBeCloseTo(0.01, 12)
  const multiplier = runWithPlayerContext(withCharm, () => getExpMultiplierOf("milking"))
  expect(multiplier).toBeCloseTo(1.01 * 1.02, 12)

  const exp = runWithPlayerContext(withCharm, () => new GatherCalculator({ hrid: "/items/milk", project: "挤奶", action: "milking" }).exp)
  expect(exp).toBeCloseTo(getActionDetailOf("/actions/milking/cow").experienceGain!.value * 1.01 * 1.02, 12)
}, TIMEOUT)

it("冲泡榜同一预设的经验/次与经验/时一致，切换预设不会改写已算出的行", async () => {
  const { config, getActionDetailOf, runWithPlayerContext } = await ctx
  const { ManufactureCalculator } = await import("@/calculator/manufacture")
  const recipe = getActionDetailOf("/actions/brewing/alchemy_tea")
  const bare = cleanConfig(config)
  const withCharm = structuredClone(bare)
  withCharm.actionConfigMap.get("brewing").charm = { type: "charm", hrid: "/items/basic_brewing_charm", enhanceLevel: 0 }
  const calculate = (preset: typeof bare) => runWithPlayerContext(preset, () => {
    const calc = new ManufactureCalculator({ hrid: "/items/alchemy_tea", action: "brewing", project: "冲泡" })
    calc.run()
    return { result: calc.result, actions: calc.actionsPH }
  })
  const a = calculate(bare)
  const b = calculate(withCharm)
  expect(a.result.expPerAction).toBeCloseTo(recipe.experienceGain!.value)
  expect(b.result.expPerAction).toBeCloseTo(recipe.experienceGain!.value * 1.02)
  for (const row of [a, b]) expect(row.result.expPerAction * row.actions).toBeCloseTo(row.result.expPH)
}, TIMEOUT)
