import type { GradeRollSource, TalismanCostItem, TalismanMethodRow, TalismanTargetInput } from "@/calculator/talisman"
import type { TalismanInfo, TalismanModifierDetail, TalismanTypeDetail } from "~/game"
import { estimateTalismanTarget, gradeRollSources } from "@/calculator/talisman"
import { getGameDataApi } from "@/common/apis/game"
import { getCraftCostOf } from "@/common/apis/game/craft"

/** 游戏数据里是否已有符石表（2026-12 之前的 data.json 没有） */
export function hasTalismanData(): boolean {
  const data = getGameDataApi()
  return !!(data?.talismanInfo && data?.talismanModifierDetailMap)
}

export function getTalismanInfo(): TalismanInfo | undefined {
  return getGameDataApi()?.talismanInfo
}

/** 符石类型（战斗 / 生活），按游戏内的排序 */
export function getTalismanTypes(): TalismanTypeDetail[] {
  return Object.values(getGameDataApi()?.talismanTypeDetailMap || {}).sort((a, b) => a.sortIndex - b.sortIndex)
}

export interface TalismanBelt {
  hrid: string
  /** 符石威力（0.15 = +15%），乘在已装备符石的所有词条上 */
  power: number
  /** 每强化一级追加的符石威力 */
  enhanceBonus: number
  /** 解锁的符石槽位数 */
  slots: number
}

/** 带符石威力的腰带，按物品等级排序 */
export function getTalismanBelts(): TalismanBelt[] {
  return Object.values(getGameDataApi()?.itemDetailMap || {})
    .filter(item => item.equipmentDetail?.type === "/equipment_types/belt" && item.equipmentDetail.combatStats?.talismanPower !== undefined)
    .sort((a, b) => a.itemLevel - b.itemLevel)
    .map((item) => {
      const detail = item.equipmentDetail!
      return {
        hrid: item.hrid,
        power: Number(detail.combatStats.talismanPower),
        enhanceBonus: Number(detail.combatEnhancementBonuses?.talismanPower ?? 0),
        slots: Number(detail.combatStats.talismanSlots ?? 0)
      }
    })
}

/** 腰带可强化的等级 0..N，长度跟游戏的强化累计倍率表走 */
export function getTalismanEnhanceLevels(): number[] {
  return (getGameDataApi()?.enhancementLevelTotalBonusMultiplierTable || []).map((_, level) => level)
}

/** 强化到某一级时的符石威力：基础值 + 每级追加 × 强化累计倍率 */
export function getTalismanPowerOf(belt: TalismanBelt, enhanceLevel: number): number {
  const table = getGameDataApi()?.enhancementLevelTotalBonusMultiplierTable || []
  return belt.power + belt.enhanceBonus * (table[enhanceLevel] || 0)
}

/** 某一类型的全部词条，按游戏内的排序 */
export function getTalismanModifiersOf(typeHrid: string): TalismanModifierDetail[] {
  return Object.values(getGameDataApi()?.talismanModifierDetailMap || {})
    .filter(m => m.talismanTypeHrid === typeHrid)
    .sort((a, b) => a.sortIndex - b.sortIndex)
}

/** 等级概率表（制作 / 加词条 + 各灵珠的分档） */
export function getTalismanRollSources(): GradeRollSource[] {
  const info = getTalismanInfo()
  return info ? gradeRollSources(info) : []
}

export interface PricedCostItem extends TalismanCostItem {
  /** 买价侧单价；无法定价为 -1 */
  unitPrice: number
  /** 单价 × 数量；无法定价为 -1 */
  coin: number
}

export interface TalismanMethodLine extends TalismanMethodRow {
  expected: PricedCostItem[]
  /** 平均消耗折合金币；有物品无法定价时为 -1 */
  coin: number
}

export interface TalismanEstimateView {
  poolWeight: number
  targetWeight: number
  targetChance: number
  target: TalismanModifierDetail
  rows: TalismanMethodLine[]
}

/**
 * 各方式拿到目标词条的平均消耗，并按买价侧折成金币。
 * 单价沿用站内「买不到就自己造」的口径（getCraftCostOf）。
 * 游戏数据里没有符石表、或目标不在该类型的词条池里时返回 null。
 */
export function estimateTalismanTargetApi(input: TalismanTargetInput): TalismanEstimateView | null {
  const data = getGameDataApi()
  if (!data?.talismanInfo || !data.talismanModifierDetailMap) return null
  const result = estimateTalismanTarget(input, data.talismanInfo, Object.values(data.talismanModifierDetailMap))
  if (!result) return null
  const rows: TalismanMethodLine[] = result.rows.map((row) => {
    const expected: PricedCostItem[] = row.expectedItems.map((item) => {
      const unitPrice = getCraftCostOf(item.itemHrid)
      return { ...item, unitPrice, coin: unitPrice > 0 ? unitPrice * item.count : -1 }
    })
    const coin = expected.length > 0 && expected.every(item => item.coin >= 0) ? expected.reduce((sum, item) => sum + item.coin, 0) : -1
    return { ...row, expected, coin }
  })
  return {
    poolWeight: result.poolWeight,
    targetWeight: result.targetWeight,
    targetChance: result.targetChance,
    target: data.talismanModifierDetailMap[input.targetHrid],
    rows
  }
}
