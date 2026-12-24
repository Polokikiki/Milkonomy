import * as fs from "node:fs"
import * as path from "node:path"
import { expect, it } from "vitest"
/**
 * 100 级的「稀有伴生」采集动作（游戏 2026-12-24 更新）：永恒神圣牛 / 空灵光辉纤维 / 远古神秘树
 * 每次必得 1 个基础资源，再按 10% 掉一种新资源；新资源的物品名推不出动作名，靠对照表指过去。
 * 运行：npx vitest run tests/gather-rare-drops.test.ts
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

  const { GatherCalculator } = await import("@/calculator/gather")
  const { runWithPlayerContext } = await import("@/common/apis/player")
  const { getPriceOf } = await import("@/common/apis/game")
  return { GatherCalculator, runWithPlayerContext, getPriceOf, dataJson, config: defaultActionConfig("稀有伴生", "#409eff") as any }
}

// 启动一次要几秒：所有用例共用同一个环境
const ctx = boot()
const TIMEOUT = 180000

const CASES = [
  { action: "milking", project: "挤奶", item: "/items/eternal_milk", actionHrid: "/actions/milking/eternal_holy_cow", base: "/items/holy_milk", baseAction: "/actions/milking/holy_cow" },
  { action: "foraging", project: "采摘", item: "/items/ethereal_fiber", actionHrid: "/actions/foraging/ethereal_radiant_fiber", base: "/items/radiant_fiber", baseAction: "/actions/foraging/radiant_fiber" },
  { action: "woodcutting", project: "伐木", item: "/items/ancient_log", actionHrid: "/actions/woodcutting/ancient_arcane_tree", base: "/items/arcane_log", baseAction: "/actions/woodcutting/arcane_tree" }
] as const

it("三种新资源各自指到对应的 100 级动作，产物是整张掉落表", async () => {
  const { GatherCalculator, runWithPlayerContext, dataJson, config } = await ctx
  // 不带茶：加工茶会把一部分原料换成加工产物，这里直接看掉落表
  const clean = structuredClone(config)
  for (const actionConfig of clean.actionConfigMap.values()) actionConfig.tea = []
  for (const entry of CASES) {
    const result = runWithPlayerContext(clean, () => {
      const calc = new GatherCalculator({ hrid: entry.item, project: entry.project, action: entry.action as never, includeRare: false })
      return { available: calc.available, actionHrid: calc.actionItem?.hrid, products: calc.productList.map(product => ({ hrid: product.hrid, count: product.count })) }
    })
    expect(result.available).toBe(true)
    expect(result.actionHrid).toBe(entry.actionHrid)
    const dropTable = (dataJson.actionDetailMap as Record<string, any>)[entry.actionHrid].dropTable
    expect(dropTable).toHaveLength(2)
    expect(result.products.map(product => product.hrid).sort()).toEqual(dropTable.map((drop: any) => drop.itemHrid).sort())
    // 基础资源每次 1 个，新资源 10% 掉 1 个
    for (const product of result.products) {
      const drop = dropTable.find((d: any) => d.itemHrid === product.hrid)
      expect(product.count).toBeCloseTo((drop.minCount + drop.maxCount) / 2 * drop.dropRate, 12)
    }
  }
}, TIMEOUT)

it("新资源单独一行能进排行榜", async () => {
  const { GatherCalculator, getPriceOf } = await ctx
  for (const entry of CASES) {
    const calc = new GatherCalculator({ hrid: entry.item, project: entry.project, action: entry.action as never }).run()
    expect(calc.available).toBe(true)
    expect(calc.result.hrid).toBe(entry.item)
    // 仓库里的行情快照早于这次更新：新资源当时还没挂单；有挂单的话收益应为正
    if (getPriceOf(entry.item).bid > 0) expect(calc.result.incomePH).toBeGreaterThan(0)
  }
}, TIMEOUT)

it("基础资源那一行不受影响，还是原来的 80 级动作；对照表只在对应专业下生效", async () => {
  const { GatherCalculator, runWithPlayerContext, config } = await ctx
  const actionOf = (hrid: string, action: string) => runWithPlayerContext(config, () => new GatherCalculator({ hrid, project: "", action: action as never, includeRare: false }).actionItem?.hrid)
  for (const entry of CASES) {
    expect(actionOf(entry.base, entry.action)).toBe(entry.baseAction)
    expect(actionOf(entry.item, entry.action)).toBe(entry.actionHrid)
  }
  expect(actionOf("/items/eternal_milk", "foraging")).toBeUndefined()
  expect(actionOf("/items/ancient_log", "woodcutting")).toBe("/actions/woodcutting/ancient_arcane_tree")
}, TIMEOUT)
