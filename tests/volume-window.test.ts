import * as fs from "node:fs"
import * as path from "node:path"
import { expect, it } from "vitest"
/**
 * 成交量窗口：截至当前行情的最近 N 个整点小时里有数据的小时之和，缺数据的小时只是下限。
 * 运行：npx vitest run tests/volume-window.test.ts
 */

const H = 3600
const T0 = 1_800_000_000 // 当前行情的时间戳（整点）
const MILK = "/items/milk" // 行情里每小时成交量 100
const APPLE = "/items/apple" // 行情里有挂单但没有 v（这一小时没成交）
const BERRY = "/items/blueberry" // 旧缓存里有上一小时的成交量 777，当前行情没有 v（仍有挂单）
const LEAF = "/items/black_tea_leaf" // 行情和快照里都没有
const listed = (a: number, b: number, v?: number) => ({ 0: { a, b, p: b, ...(v === undefined ? {} : { v }) } })

interface Snap {
  ts: number
  v: Record<string, number>
}
const snap = (ts: number, v: Record<string, number>): Snap => ({ ts, v })

/** 由旧到新、都落在整点上；故意缺 T0 − 3H 那一小时（定时任务没跑），另有一条远在窗口之外 */
function history(): Snap[] {
  return [
    snap(T0 - 9 * H, { [`${MILK}@0`]: 7 }),
    snap(T0 - 5 * H, { [`${MILK}@0`]: 1000 }),
    snap(T0 - 4 * H, { [`${MILK}@0`]: 100 }),
    snap(T0 - 2 * H, { [`${MILK}@0`]: 10, [`${APPLE}@0`]: 4, [`${BERRY}@0`]: 300 }),
    snap(T0 - H, { [`${MILK}@0`]: 5, [`${APPLE}@0`]: 7 }),
    // 和当前行情同一小时：当前小时取行情，这条不算
    snap(T0, { [`${MILK}@0`]: 9999 })
  ]
}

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
  const { useGameStore, updateMarketData, mergeVolHistory } = await import("@/pinia/stores/game")

  const root = process.cwd()
  const dataJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/data.json"), "utf8"))
  const tick = () => new Promise(resolve => setTimeout(resolve, 80))

  setActivePinia(pinia)
  const game = useGameStore(pinia)
  game.gameData = dataJson
  await tick()
  // 先有上一小时的行情（蓝莓成交量 777），再换成当前行情（蓝莓没有 v）
  game.marketData = await updateMarketData(null, { timestamp: T0 - H, marketData: { [MILK]: listed(10, 9, 50), [BERRY]: listed(20, 18, 777) } }, dataJson)
  await tick()
  game.marketData = await updateMarketData(game.marketData, { timestamp: T0, marketData: { [MILK]: listed(10, 9, 100), [APPLE]: listed(5, 4), [BERRY]: listed(20, 18) } }, dataJson)
  await tick()
  game.clearAllCaches()

  const { getVolOf, getVolWindow, normalizeVolHours } = await import("@/common/apis/game")
  const { handleVolume1hSearch } = await import("@/common/apis/utils")
  const { volWindow } = await import("@/common/utils/format")
  return { game, getVolOf, getVolWindow, normalizeVolHours, handleVolume1hSearch, volWindow, mergeVolHistory }
}

// 启动要几秒：所有用例共用同一个环境
const ctx = boot()
const TIMEOUT = 180000

it("1 小时沿用当前行情的 vol（带回填的旧值）", async () => {
  const { game, getVolOf } = await ctx
  game.volHistory = history()
  expect(getVolOf(MILK, 0, 1)).toBe(100)
  // 旧缓存里蓝莓上一小时的成交量被回填进来——这是原有行为，窗口计算不能把它当成这一小时的
  expect(getVolOf(BERRY, 0, 1)).toBe(777)
  expect(getVolOf(LEAF, 0, 1)).toBe(-1)
}, TIMEOUT)

it("窗口按整点算：只取落在窗口里的快照，缺的小时不算有数据", async () => {
  const { game, getVolWindow } = await ctx
  game.volHistory = history()
  // T0、T0−1H、T0−2H 三个小时都有
  expect(getVolWindow(MILK, 0, 3)).toEqual({ vol: 115, covered: 3, hours: 3 })
  // 6 小时里 T0−3H 没有快照；T0−9H 在窗口之外
  expect(getVolWindow(MILK, 0, 6)).toEqual({ vol: 1215, covered: 5, hours: 6 })
  // 和当前行情同一小时的那条快照不重复算
  expect(getVolWindow(MILK, 0, 2)).toEqual({ vol: 105, covered: 2, hours: 2 })
}, TIMEOUT)

it("当前小时用行情的原始值，回填的旧缓存不会让同一个小时算两次", async () => {
  const { game, getVolWindow } = await ctx
  game.volHistory = history()
  // 这一小时 0（行情里没有 v）+ 上一小时 0（快照里没有）+ 前两小时 300
  expect(getVolWindow(BERRY, 0, 3)).toEqual({ vol: 300, covered: 3, hours: 3 })
  expect(getVolWindow(BERRY, 0, 1)).toEqual({ vol: 0, covered: 1, hours: 1 })
}, TIMEOUT)

it("有行情或快照、但没有 v 的小时按没有成交（0）计", async () => {
  const { game, getVolWindow } = await ctx
  game.volHistory = history()
  expect(getVolWindow(APPLE, 0, 3)).toEqual({ vol: 11, covered: 3, hours: 3 })
  // T0−3H 没有快照：这一小时不知道
  expect(getVolWindow(APPLE, 0, 4)).toEqual({ vol: 11, covered: 3, hours: 4 })
}, TIMEOUT)

it("窗口里一个小时都没数据就是 -1；没有快照时只剩当前小时", async () => {
  const { game, getVolWindow, getVolOf } = await ctx
  game.volHistory = []
  // 没有快照、行情里也没有：6 小时全是未知
  expect(getVolWindow(LEAF, 0, 6)).toEqual({ vol: -1, covered: 0, hours: 6 })
  expect(getVolOf(LEAF, 0, 6)).toBe(-1)
  expect(getVolWindow(MILK, 0, 6)).toEqual({ vol: 100, covered: 1, hours: 6 })
  expect(getVolWindow(APPLE, 0, 6)).toEqual({ vol: 0, covered: 1, hours: 6 })
  // 有快照的小时里都没成交：是 0，不是未知；缺快照的小时仍然未知
  game.volHistory = history()
  expect(getVolWindow(LEAF, 0, 6)).toEqual({ vol: 0, covered: 4, hours: 6 })
}, TIMEOUT)

it("窗口规整成 1–24 的整数小时", async () => {
  const { normalizeVolHours } = await ctx
  expect(normalizeVolHours(6)).toBe(6)
  expect(normalizeVolHours("6")).toBe(6)
  expect(normalizeVolHours(2.6)).toBe(3)
  expect(normalizeVolHours(0)).toBe(1)
  expect(normalizeVolHours(48)).toBe(24)
  expect(normalizeVolHours("abc")).toBe(1)
  expect(normalizeVolHours(undefined)).toBe(1)
}, TIMEOUT)

it("显示：窗口里有小时没数据时加「≥」", async () => {
  const { volWindow } = await ctx
  expect(volWindow({ vol: 115, covered: 3, hours: 3 })).toBe("115")
  expect(volWindow({ vol: 1215, covered: 5, hours: 6 })).toBe("≥1,215")
  expect(volWindow({ vol: 1234567, covered: 2, hours: 6 })).toBe("≥1,234,567")
  expect(volWindow({ vol: 0, covered: 1, hours: 6 })).toBe("≥0")
  expect(volWindow({ vol: -1, covered: 0, hours: 6 })).toBe("-")
}, TIMEOUT)

it("成交量筛选按同一个窗口算", async () => {
  const { game, handleVolume1hSearch } = await ctx
  game.volHistory = history()
  const rows = [{ hrid: MILK }, { hrid: BERRY }, { hrid: LEAF }] as any[]
  const names = (list: any[]) => list.map(r => r.hrid)
  expect(names(handleVolume1hSearch(rows, { minVolume1h: 110, volumeHours: 3 }))).toEqual([MILK, BERRY])
  expect(names(handleVolume1hSearch(rows, { minVolume1h: 1200, volumeHours: 6 }))).toEqual([MILK])
  // 上限筛选：窗口里成交量为 0 的物品也算在内，未知（-1）的仍然排除
  expect(names(handleVolume1hSearch(rows, { maxVolume1h: 300, volumeHours: 3 }))).toEqual([MILK, BERRY, LEAF])
  // 不给窗口时按 1 小时（带回填的旧值）
  expect(names(handleVolume1hSearch(rows, { minVolume1h: 110 }))).toEqual([BERRY])
  // 没设上下限就不筛
  expect(handleVolume1hSearch(rows, { volumeHours: 6 }).length).toBe(3)
}, TIMEOUT)

it("两处成交量历史按 ts 合并：GitHub 漏掉的小时由 Worker 那份补上", async () => {
  const { game, mergeVolHistory, getVolWindow, volWindow } = await ctx
  // GitHub 那份缺 T0−3H、T0−H；Worker 那份有，T0−2H 两处都有（Worker 那份多一个物品）
  const github = [{ ts: T0 - 5 * H, v: { [`${MILK}@0`]: 1000 } }, { ts: T0 - 2 * H, v: { [`${MILK}@0`]: 10 } }]
  const worker = [{ ts: T0 - H, v: { [`${MILK}@0`]: 5 } }, { ts: T0 - 3 * H, v: { [`${MILK}@0`]: 3 } }, { ts: T0 - 2 * H, v: { [`${APPLE}@0`]: 4 } }]
  const merged = mergeVolHistory(github, worker)
  expect(merged.map(snap => snap.ts)).toEqual([T0 - 5 * H, T0 - 3 * H, T0 - 2 * H, T0 - H])
  expect(merged[2].v).toEqual({ [`${MILK}@0`]: 10, [`${APPLE}@0`]: 4 })
  // 只用 GitHub 那份：4 小时里只有 2 小时有数据
  game.volHistory = mergeVolHistory(github)
  expect(getVolWindow(MILK, 0, 4)).toEqual({ vol: 110, covered: 2, hours: 4 })
  // 合并后 4 小时都有：100（当前行情）+ 5 + 10 + 3，不再是下限
  game.volHistory = merged
  expect(getVolWindow(MILK, 0, 4)).toEqual({ vol: 118, covered: 4, hours: 4 })
  expect(volWindow(getVolWindow(MILK, 0, 4))).toBe("118")
}, TIMEOUT)

it("合并时丢弃坏条目；某个来源拿不到就当没有", async () => {
  const { mergeVolHistory } = await ctx
  expect(mergeVolHistory([{ ts: T0, v: { a: 1 } }, { ts: "x" }, null, { ts: T0 - H }], null, "oops")).toEqual([{ ts: T0, v: { a: 1 } }])
  expect(mergeVolHistory(null, null)).toEqual([])
}, TIMEOUT)
