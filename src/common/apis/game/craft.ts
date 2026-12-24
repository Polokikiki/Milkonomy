import type { Action, ActionDetail, NoncombatStatsKey, TalismanSpecialStat } from "~/game"
import { getActionDetailOf, getItemDetailOf, getPriceOf } from "@/common/apis/game"
import { useGameStoreOutside } from "@/pinia/stores/game"

/** 制造系动作（锻造/制造/裁缝），与强化页 calcBestManufacturePlan 同口径 */
const MANUFACTURE_ACTIONS = ["cheesesmithing", "crafting", "tailoring"] as const

/** 与 calculator/index.ts 的 MIN_ACTION_TIME_COST 同值；直接 import 会引入循环引用 */
const MIN_ACTION_TIME_COST = 3 * 1000000000

/**
 * 玩家口径取数（buff/等级/茶水/配置版本）由 player 模块注入：
 * craft 被 game 数据桶重导出，反向 import player 会成环。
 */
export interface CraftPlayerCostContext {
  getBuffOf: (action: Action, key: NoncombatStatsKey) => number
  getPlayerLevelOf: (action: Action) => number
  getTeasOf: (action: Action) => string[]
  getDrinkConcentration: () => number
  getTalismanStatOf?: (stat: TalismanSpecialStat) => number
  getConfigVersion: () => number
}

let playerCostContext: CraftPlayerCostContext | null = null

export function setCraftPlayerCostContext(context: CraftPlayerCostContext) {
  playerCostContext = context
}

/**
 * 顶步自制的玩家口径补正（对齐首页 ManufactureCalculator.ingredientList）：
 * 材料量乘 (1−工匠buff)，并按每小时茶耗把茶水钱摊进单次成本。
 */
function topStepExtras(ad: ActionDetail, action: Action): { inputFactor: number, teaCost: number } {
  const ctx = playerCostContext
  if (!ctx) return { inputFactor: 1, teaCost: 0 }
  const speed = 1 + ctx.getBuffOf(action, "Speed")
  const playerLevel = ctx.getPlayerLevelOf(action)
  const efficiency = 1 + Math.max(0, (playerLevel - ad.levelRequirement.level) * 0.01) + ctx.getBuffOf(action, "Efficiency")
  const effectiveTimeCost = Math.max(ad.baseTimeCost / speed, MIN_ACTION_TIME_COST)
  const consumePH = (3.6e12 / effectiveTimeCost) * efficiency
  const concentration = 1 + ctx.getDrinkConcentration()
  let teaCost = 0
  for (const teaHrid of ctx.getTeasOf(action)) {
    const ask = getPriceOf(teaHrid).ask
    if (ask >= 0) teaCost += 3600 / 300 / consumePH * concentration * ask
  }
  // 招财（符石特殊词条）：每次成功有几率额外拿到产出物商店价的金币，从成本里扣（与首页 ManufactureCalculator 一致）
  const prosperity = ctx.getTalismanStatOf?.("Prosperity") ?? 0
  const coinGain = prosperity > 0
    ? prosperity * ad.outputItems.reduce((sum, output) => sum + getItemDetailOf(output.itemHrid).sellPrice * output.count, 0)
    : 0
  return { inputFactor: 1 - ctx.getBuffOf(action, "Artisan"), teaCost: Math.max(0, teaCost - coinGain) }
}

const craftCostCache = new Map<string, number>()

/**
 * 递归估算：有卖单直接用卖单价；无卖单按配方原料逐级自制
 * （无卖单的中间品继续往下递归），深度耗尽仍无法定价返回 -1。
 * 估算口径：忽略茶水补正与工匠折减。
 */
function craftCostRecursive(hrid: string, depth: number): number {
  const ask = getPriceOf(hrid, 0).ask
  if (ask >= 0) return ask
  if (depth <= 0) return -1
  const key = hrid.substring(hrid.lastIndexOf("/") + 1)
  let best = -1
  for (const action of MANUFACTURE_ACTIONS) {
    const ad = getActionDetailOf(`/actions/${action}/${key}`)
    if (!ad) continue
    let cost = 0
    let ok = true
    if (ad.upgradeItemHrid) {
      const p = craftCostRecursive(ad.upgradeItemHrid, depth - 1)
      if (p < 0) {
        ok = false
        break
      }
      cost += p
    }
    for (const input of ad.inputItems) {
      const p = craftCostRecursive(input.itemHrid, depth - 1)
      if (p < 0) {
        ok = false
        break
      }
      cost += p * input.count
    }
    if (ok && (best < 0 || cost < best)) best = cost
  }
  return best
}

/**
 * 无卖单物品的制造成本（有卖单时返回卖单价本身）。
 * 买价侧专用：买不到就自己造，按配方估算。
 * 返回 -1 = 既无卖单也算不出自制成本。
 * 结果按市场数据时间戳缓存，市场刷新自动失效。
 */
export function getCraftCostOf(hrid: string): number {
  const ts = useGameStoreOutside().marketData?.timestamp ?? 0
  const cacheKey = `${ts}|${hrid}`
  const cached = craftCostCache.get(cacheKey)
  if (cached !== undefined) return cached
  const value = craftCostRecursive(hrid, 3)
  craftCostCache.set(cacheKey, value)
  return value
}

/**
 * 买材料自制的材料成本：顶层不取卖单价，按配方把材料买齐（材料有卖单直接买，
 * 无卖单的中间品继续往下递归），多配方取最便宜。顶步与首页同口径：
 * 材料受工匠茶折减，茶水钱计入成本。无制造配方返回 -1。
 */
function materialCostRecursive(hrid: string, depth: number): number {
  if (depth <= 0) return -1
  const key = hrid.substring(hrid.lastIndexOf("/") + 1)
  let best = -1
  for (const action of MANUFACTURE_ACTIONS) {
    const ad = getActionDetailOf(`/actions/${action}/${key}`)
    if (!ad) continue
    const { inputFactor, teaCost } = topStepExtras(ad, action)
    let cost = 0
    let ok = true
    if (ad.upgradeItemHrid) {
      const p = craftCostRecursive(ad.upgradeItemHrid, depth - 1)
      if (p < 0) {
        ok = false
        break
      }
      cost += p
    }
    for (const input of ad.inputItems) {
      const p = craftCostRecursive(input.itemHrid, depth - 1)
      if (p < 0) {
        ok = false
        break
      }
      cost += p * input.count * inputFactor
    }
    if (!ok) continue
    cost += teaCost
    if (best < 0 || cost < best) best = cost
  }
  return best
}

const materialCostCache = new Map<string, number>()

export function getMaterialCostOf(hrid: string): number {
  const ts = useGameStoreOutside().marketData?.timestamp ?? 0
  // 含玩家配置（茶水/工匠buff），配置版本号变了要重算
  const cacheKey = `${ts}|${playerCostContext?.getConfigVersion() ?? 0}|${hrid}`
  const cached = materialCostCache.get(cacheKey)
  if (cached !== undefined) return cached
  const value = materialCostRecursive(hrid, 3)
  materialCostCache.set(cacheKey, value)
  return value
}
