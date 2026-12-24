import type { ActionConfig } from "@/pinia/stores/player"
import { calculatePhilosopherEnhanceFlow } from "@/calculator/enhance"
import { getItemDetailOf, getPriceOf } from "@/common/apis/game"
import { getCraftCostOf } from "@/common/apis/game/craft"
import { runWithPlayerContext } from "@/common/apis/player"
import { useGameStoreOutside } from "@/pinia/stores/game"
import { usePlayerStoreOutside } from "@/pinia/stores/player"

export interface PhilosopherCostOptions {
  /** 起点底材等级，默认 0 */
  originLevel?: number
  /** 福气口径（undefined = 跟随全局 buff，与 philosopher 页默认一致） */
  useBlessedInPhilosopher?: boolean
}

export interface PhilosopherCostResult {
  /** 最优方案的纯料成本（不含时薪/税，与市场买价同口径可比） */
  totalCost: number
  mirrorCount: number
  philosopherProtectLevel: number
  protectLevel: number
}

/** 买价侧无卖单时回退制造成本（买不到就自己造），与 calculator handlePrice 同口径 */
function effectiveAskOf(hrid: string, level: number = 0): number {
  let price = getPriceOf(hrid, level).ask
  if (price < 0) {
    const craft = getCraftCostOf(hrid)
    if (craft >= 0) price = craft
  }
  return price
}

/** 垫子单位成本：本体/指定垫子/守护镜三者取最低（与 EnhanceCalculator.protectionItem 同口径） */
function protectionUnitCostOf(hrid: string): number {
  const item = getItemDetailOf(hrid)
  const hrids = [hrid, ...(item.protectionItemHrids ?? []), "/items/mirror_of_protection"]
  let best = -1
  for (const p of hrids) {
    const price = effectiveAskOf(p)
    if (price >= 0 && (best < 0 || price < best)) best = price
  }
  return best
}

// 镜子成本随玩家配置变（福气茶、强化成功率、节用等），所以每份配置各存一份缓存：
// 按配置对象识别，预设被编辑后会换成新对象，旧缓存自然不再命中
const cache = new WeakMap<ActionConfig, { generation: number, entries: Map<string, PhilosopherCostResult | null> }>()
// 市场价或游戏数据变化后代数 +1，旧代数的条目全部作废
let cacheGeneration = 0
watch(() => useGameStoreOutside().marketData, () => cacheGeneration++)
watch(() => useGameStoreOutside().gameData, () => cacheGeneration++)

/**
 * 「买低级 + 贤者镜冲到 targetLevel」的最优纯料成本。
 * 内部遍历 philosopherProtectLevel × protectLevel 候选取最低方案，
 * 引擎复用 calculatePhilosopherEnhanceFlow（线性方程组求期望动作数）。
 * 任何关键单价（底材/镜子/强化材料）拿不到时返回 null。
 * config：按哪份玩家配置的强化加成来算，缺省为当前预设。
 */
export function philosopherCostOf(hrid: string, targetLevel: number, opts: PhilosopherCostOptions = {}, config: ActionConfig = usePlayerStoreOutside().config): PhilosopherCostResult | null {
  if (targetLevel <= 1) return null
  const originLevel = opts.originLevel ?? 0
  const key = `${hrid}|${targetLevel}|${originLevel}|${String(opts.useBlessedInPhilosopher)}`

  let bucket = cache.get(config)
  if (!bucket || bucket.generation !== cacheGeneration) {
    bucket = { generation: cacheGeneration, entries: new Map() }
    cache.set(config, bucket)
  }
  if (bucket.entries.has(key)) return bucket.entries.get(key)!

  let result: PhilosopherCostResult | null = null
  try {
    result = runWithPlayerContext(config, () => {
      const baseCost = effectiveAskOf(hrid, originLevel)
      const mirrorUnitCost = effectiveAskOf("/items/philosophers_mirror")
      const protCost = protectionUnitCostOf(hrid)
      let enhUnitCost = 0
      for (const ic of getItemDetailOf(hrid).enhancementCosts ?? []) {
        const unit = effectiveAskOf(ic.itemHrid)
        if (unit < 0) {
          enhUnitCost = -1
          break
        }
        enhUnitCost += unit * ic.count
      }
      if (baseCost < 0 || mirrorUnitCost < 0 || enhUnitCost < 0) return null

      let best: PhilosopherCostResult | null = null
      for (let philosopherProtectLevel = 1; philosopherProtectLevel < targetLevel; philosopherProtectLevel++) {
        for (let protectLevel = 1; protectLevel <= philosopherProtectLevel; protectLevel++) {
          const flow = calculatePhilosopherEnhanceFlow({
            hrid,
            targetLevel,
            protectLevel,
            philosopherProtectLevel,
            useBlessedInPhilosopher: opts.useBlessedInPhilosopher
          })
          if (!flow) continue
          if (flow.protectionCount > 1e-10 && protCost < 0) continue

          const totalCost = flow.baseItemCount * baseCost
            + flow.totalActions * enhUnitCost
            + flow.protectionCount * (protCost < 0 ? 0 : protCost)
            + flow.mirrorCount * mirrorUnitCost
          if (!best || totalCost < best.totalCost) {
            best = {
              totalCost,
              mirrorCount: flow.mirrorCount,
              philosopherProtectLevel,
              protectLevel
            }
          }
        }
      }
      return best
    })
  } catch {
    result = null
  }
  bucket.entries.set(key, result)
  return result
}
