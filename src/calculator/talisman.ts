import type { TalismanInfo, TalismanModifierDetail } from "~/game"

/**
 * 符石（Talisman）期望成本：指定词条 + 最低等级，平均要消耗多少核心 / 灵珠。
 *
 * 规则依据（2026-12-23 对照测试服客户端的 TalismanHelper、游戏内指南「符石」页与灵珠说明）：
 * - 词条：命中率 = 权重 ÷ 词条池总权重；同一词条在一颗符石上只会出现一次，
 *   所以已被保留的词条（锁定的那条、没被洗到的词条）不进词条池，多条词条是不放回逐条抽的。
 * - 等级：每高一级概率减半，即 [32,16,8,4,2,1]，超出该次抽取上限的等级直接去掉后归一化。
 * - 制作 / 加词条：等级上限 G3（客户端写死）；灵珠的上限读 talismanInfo.rerollInputMap 的 gradeCap。
 * - 洗练：整颗符石一起掷、整体二选一，灵珠无论接受与否都会消耗；锁定的词条不会被任何灵珠改变。
 * - 调谐：每条未锁定词条独立掷，降 / 不变 / 升的概率取 shiftDownChance 与 shiftUpChance。
 * - 专注：只洗类型、保留等级；勾选的普通词条权重 ×focusWeight，特殊词条不能勾选。
 * - 置换：只重新分配各未锁定词条的等级，词条类型和各等级本身不变，只是换个词条来对应。
 * 本模块是纯函数，词条表与规则参数全部由调用方从游戏数据传入。
 */

/** 等级权重（G1→G6）。游戏客户端写死，不在 data.json 里 */
export const GRADE_WEIGHTS: readonly number[] = [32, 16, 8, 4, 2, 1]
/** 制作 / 加词条的等级上限。同样是客户端写死（游戏内指南的「等级概率」表把两者与灵珠的分档列在一起） */
export const CREATE_GRADE_CAP = 3

export const TALISMAN_TYPE_COMBAT = "/talisman_types/combat"
export const TALISMAN_TYPE_SKILLING = "/talisman_types/skilling"
const SPECIAL_GROUP = "/talisman_modifier_groups/special"

const MODE_FULL = "/talisman_reroll_modes/full"
const MODE_RANDOM_LINES = "/talisman_reroll_modes/random_lines"
const MODE_TYPES_ONLY = "/talisman_reroll_modes/types_only"
const MODE_GRADE_SHIFT = "/talisman_reroll_modes/grade_shift"
const MODE_PERMUTE = "/talisman_reroll_modes/permute"

export type TalismanRowKind = "create" | "add" | "reroll-full" | "reroll-random" | "reroll-types" | "exchange" | "reroll-exchange" | "attune" | "create-attune"

export interface TalismanCostItem {
  itemHrid: string
  count: number
}

export interface TalismanTargetInput {
  typeHrid: string
  targetHrid: string
  /** 最低等级（1..maxGrade） */
  minGrade: number
  /** 洗练时未锁定的词条数（1..maxModifierCount） */
  unlockedCount: number
  /** 是否已锁定一条其它词条：它不会被洗练，也不进词条池 */
  lockedOther: boolean
  /** 目标词条当前的等级（1..maxGrade），只用于「调谐升等级」 */
  currentGrade: number
  /** 其它未锁定词条里已达到 minGrade 的条数，只用于「置换」；缺省按 1 条 */
  othersAtGrade?: number
}

export interface TalismanMethodRow {
  kind: TalismanRowKind
  /** 结果行的稳定键：制作为 "create"，加词条为 "add:<条数>"，置换为 "exchange"，重洗 + 置换为 "exchange:<灵珠>"，其余为灵珠 hrid */
  key: string
  /** 灵珠行对应的灵珠 */
  orbHrid?: string
  /** 「重洗 + 置换」行里后一步用的置换灵珠 */
  exchangeOrbHrid?: string
  /** 加词条行做满后的词条数 */
  lineCount?: number
  /** 每做一次的消耗 */
  cost: TalismanCostItem[]
  /** 这一步掷几条词条 */
  lines: number
  /** 这一步的等级上限（只洗类型时为 0） */
  gradeCap: number
  /** 单次命中率 */
  chance: number
  /** 平均要做多少次；不可行时为 -1 */
  expectedRolls: number
  /** 平均要消耗的物品 */
  expectedItems: TalismanCostItem[]
  /** 不可行的原因 */
  infeasible?: "gradeCap" | "needUnlocked" | "alreadyReached" | "noGradeToMove"
}

export interface TalismanEstimate {
  /** 词条池总权重（整池，不扣保留词条） */
  poolWeight: number
  /** 目标词条权重 */
  targetWeight: number
  /** 整池里单次掷出目标词条（不看等级）的概率 */
  targetChance: number
  rows: TalismanMethodRow[]
}

export interface GradeRollSource {
  /** 这一档对应的灵珠（制作档没有对应物品） */
  itemHrids: string[]
  gradeCap: number
  isCreate: boolean
}

export interface WeightClass {
  weight: number
  count: number
}

type RowBase = Omit<TalismanMethodRow, "chance" | "expectedRolls" | "expectedItems" | "infeasible">

/** 某个上限下各等级（G1 起）的概率，长度 = 上限 */
export function gradeChances(cap: number): number[] {
  if (cap < 1 || cap > GRADE_WEIGHTS.length) return []
  const weights = GRADE_WEIGHTS.slice(0, cap)
  const total = weights.reduce((sum, w) => sum + w, 0)
  return weights.map(w => w / total)
}

/** 某个上限下等级 ≥ minGrade 的概率；超出上限为 0 */
export function gradeAtLeast(cap: number, minGrade: number): number {
  return gradeChances(cap).slice(minGrade - 1).reduce((sum, p) => sum + p, 0)
}

export function isSpecialModifier(modifier: TalismanModifierDetail): boolean {
  return modifier.groupHrid === SPECIAL_GROUP
}

/**
 * 不放回逐条抽 lines 条、一次都没抽到目标的概率。
 * 每一步按剩余权重抽一条并移出池子。池子按权重分档（游戏里只有普通 / 特殊两档），
 * 分档后状态很少，直接记忆化搜索；lines 最多 4 条。
 * 不能用「条数 × 单条命中率」近似：目标权重占比较高时（如专注灵珠 ×5）会明显偏高甚至超过 1。
 */
export function missProbability(lines: number, targetWeight: number, classes: WeightClass[]): number {
  if (lines <= 0) return 1
  if (targetWeight <= 0) return 1
  const weights = classes.map(c => c.weight)
  const memo = new Map<string, number>()
  const solve = (left: number, counts: number[]): number => {
    if (left === 0) return 1
    const memoKey = `${left}|${counts.join(",")}`
    const cached = memo.get(memoKey)
    if (cached !== undefined) return cached
    const total = counts.reduce((sum, count, i) => sum + count * weights[i], 0) + targetWeight
    let result = 0
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] <= 0) continue
      const pick = counts[i] * weights[i] / total
      counts[i]--
      result += pick * solve(left - 1, counts)
      counts[i]++
    }
    memo.set(memoKey, result)
    return result
  }
  return solve(lines, classes.map(c => c.count))
}

/** 等级概率表的行：制作 / 加词条一档，其余按灵珠的等级上限分档（与游戏内指南同一张表） */
export function gradeRollSources(info: TalismanInfo): GradeRollSource[] {
  const groups = new Map<number, GradeRollSource>()
  const groupOf = (cap: number) => {
    let group = groups.get(cap)
    if (!group) {
      group = { itemHrids: [], gradeCap: cap, isCreate: false }
      groups.set(cap, group)
    }
    return group
  }
  const createCap = Math.min(CREATE_GRADE_CAP, info.maxGrade)
  if (gradeChances(createCap).length) groupOf(createCap).isCreate = true
  for (const [orbHrid, reroll] of Object.entries(info.rerollInputMap || {})) {
    if (gradeChances(reroll.gradeCap).length) groupOf(reroll.gradeCap).itemHrids.push(orbHrid)
  }
  return [...groups.values()].sort((a, b) => a.gradeCap - b.gradeCap)
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(Math.max(Math.round(value), min), Math.max(min, max))
}

/** 二项系数 C(n, k) */
function binomial(n: number, k: number) {
  let result = 1
  for (let i = 1; i <= k; i += 1) result = (result * (n - k + i)) / i
  return result
}

/**
 * 估算各方式拿到「目标词条且等级 ≥ minGrade」的平均消耗。
 * 保留的其它词条按普通词条里的最小权重计（偏保守：池子略大、命中率略低）。
 * 目标不在该类型的词条池里时返回 null。
 */
export function estimateTalismanTarget(input: TalismanTargetInput, info: TalismanInfo, modifiers: TalismanModifierDetail[]): TalismanEstimate | null {
  const pool = modifiers.filter(m => m.talismanTypeHrid === input.typeHrid)
  const target = pool.find(m => m.hrid === input.targetHrid)
  if (!target) return null

  const minGrade = clamp(input.minGrade, 1, info.maxGrade)
  // 一颗符石最多 maxModifierCount 条，锁定占了其中一条
  const unlocked = clamp(input.unlockedCount, 1, Math.max(1, info.maxModifierCount - (input.lockedOther ? 1 : 0)))
  const currentGrade = clamp(input.currentGrade, 1, info.maxGrade)
  const normalWeights = pool.filter(m => !isSpecialModifier(m)).map(m => m.weight).filter(w => w > 0)
  const normalWeight = normalWeights.length ? Math.min(...normalWeights) : 1
  const poolWeight = pool.reduce((sum, m) => sum + m.weight, 0)
  const targetSpecial = isSpecialModifier(target)
  const createCap = Math.min(CREATE_GRADE_CAP, info.maxGrade)
  const createCost: TalismanCostItem[] = [{ itemHrid: info.createInputItemHrid, count: 1 }]

  const rows: TalismanMethodRow[] = []
  const add = (base: RowBase, chance: number, expectedRolls: number, expectedItems?: TalismanCostItem[]) => {
    rows.push({ ...base, chance: Math.min(1, chance), expectedRolls, expectedItems: expectedItems ?? base.cost.map(item => ({ itemHrid: item.itemHrid, count: item.count * expectedRolls })) })
  }
  const addInfeasible = (base: RowBase, reason: NonNullable<TalismanMethodRow["infeasible"]>) => {
    rows.push({ ...base, chance: 0, expectedRolls: -1, expectedItems: [], infeasible: reason })
  }

  // 目标以外的词条按权重分档；保留的其它词条从普通档里拿掉
  const classCounts = new Map<number, number>()
  let removable = 0
  for (const m of pool) {
    if (m.hrid === target.hrid) continue
    classCounts.set(m.weight, (classCounts.get(m.weight) || 0) + 1)
    if (m.weight === normalWeight) removable++
  }
  const otherClasses = (kept: number) => {
    const take = Math.min(kept, removable)
    return [...classCounts.entries()]
      .map(([weight, count]) => ({ weight, count: weight === normalWeight ? count - take : count }))
      .filter(c => c.count > 0)
  }

  /** 这一步命中（类型 + 等级）的概率。lines = 掷几条；kept = 不进词条池的其它词条数；focus = 目标被专注勾选 */
  const hit = (lines: number, gradeCap: number, kept: number, focus = false) => {
    const classes = otherClasses(kept)
    const available = classes.reduce((sum, c) => sum + c.count, 0)
    if (lines <= 0 || available <= 0) return 0
    const weight = focus && !targetSpecial ? target.weight * info.focusWeight : target.weight
    // 候选 = 目标 + 池里其余词条；条数超过其余词条数时目标必出
    const drawn = Math.min(lines, available + 1)
    const typeChance = drawn > available ? 1 : 1 - missProbability(drawn, weight, classes)
    return typeChance * (gradeCap > 0 ? gradeAtLeast(gradeCap, minGrade) : 1)
  }
  const targetChance = target.weight / poolWeight

  // 新做一颗符石：1 个核心、1 条词条
  const createBase: RowBase = { kind: "create", key: "create", lines: 1, gradeCap: createCap, cost: createCost }
  const createChance = hit(1, createCap, 0)
  if (createChance > 0) {
    add(createBase, createChance, 1 / createChance)
  } else {
    addInfeasible(createBase, "gradeCap")
  }

  // 加词条：做满到 n 条再整颗丢掉，n 条里出目标的概率按不放回逐条抽精确算
  const addCost = createCost.map(item => ({ ...item }))
  // 第二条词条用的就是制作用的核心，同种物品的数量要并在一起
  const addCostItem = (item: TalismanCostItem) => {
    const same = addCost.find(c => c.itemHrid === item.itemHrid)
    if (same) same.count += item.count
    else addCost.push({ ...item })
  }
  for (let n = 2; n <= info.maxModifierCount; n++) {
    // 词条各不相同，条数不可能超过池子大小
    if (n > pool.length) break
    const inputItem = (info.addModifierInputMap || {})[String(n)]
    if (!inputItem) break
    addCostItem(inputItem)
    const chance = hit(n, createCap, 0)
    const base: RowBase = { kind: "add", key: `add:${n}`, lineCount: n, lines: n, gradeCap: createCap, cost: addCost }
    if (chance > 0) {
      add(base, chance, 1 / chance)
    } else {
      addInfeasible(base, "gradeCap")
    }
  }

  const keptByLock = input.lockedOther ? 1 : 0
  let attuneOrb: string | undefined
  let attuneUp = 0
  let exchangeOrb: string | undefined
  let exchangeMinUnlocked = 2
  /** 整颗重洗的灵珠及其等级上限，用于「重洗 + 置换」 */
  const fullRerolls: { orbHrid: string, gradeCap: number }[] = []

  for (const [orbHrid, reroll] of Object.entries(info.rerollInputMap || {})) {
    const cost: TalismanCostItem[] = [{ itemHrid: orbHrid, count: 1 }]
    const gradeCap = reroll.modeHrid === MODE_TYPES_ONLY ? 0 : Math.max(1, reroll.gradeCap || info.maxGrade)
    const base: RowBase = { kind: "reroll-full", key: orbHrid, orbHrid, lines: unlocked, gradeCap, cost }
    switch (reroll.modeHrid) {
      case MODE_FULL: {
        // 整颗重洗：所有未锁定词条一起掷，锁定的那条不进词条池
        fullRerolls.push({ orbHrid, gradeCap })
        if (minGrade > gradeCap) {
          addInfeasible(base, "gradeCap")
        } else {
          const chance = hit(unlocked, gradeCap, keptByLock)
          add(base, chance, 1 / chance)
        }
        break
      }
      case MODE_RANDOM_LINES: {
        // 只洗随机的几条：没洗到的词条和锁定的那条都不进词条池
        const lines = Math.min(reroll.lineCount, unlocked)
        const randomBase: RowBase = { ...base, kind: "reroll-random", lines }
        if (unlocked < reroll.minUnlockedCount) {
          addInfeasible(randomBase, "needUnlocked")
        } else if (minGrade > gradeCap) {
          addInfeasible(randomBase, "gradeCap")
        } else {
          const chance = hit(lines, gradeCap, keptByLock + (unlocked - lines))
          add(randomBase, chance, 1 / chance)
        }
        break
      }
      case MODE_TYPES_ONLY: {
        // 只洗类型、等级不变：目标词条勾选后权重 ×focusWeight。
        // 要求最低等级时，得靠一条本来就已达标的高等级词条换成目标
        const lines = minGrade > 1 ? 1 : unlocked
        const typesBase: RowBase = { ...base, kind: "reroll-types", lines }
        const chance = hit(lines, 0, keptByLock, true)
        if (chance > 0) {
          add(typesBase, chance, 1 / chance)
        } else {
          addInfeasible(typesBase, "gradeCap")
        }
        break
      }
      case MODE_GRADE_SHIFT: {
        attuneOrb = orbHrid
        attuneUp = reroll.shiftUpChance || 0
        break
      }
      case MODE_PERMUTE:
        exchangeOrb = orbHrid
        exchangeMinUnlocked = Math.max(2, reroll.minUnlockedCount)
        break
    }
  }

  if (exchangeOrb) {
    const cost: TalismanCostItem[] = [{ itemHrid: exchangeOrb, count: 1 }]
    const exchangeBase: RowBase = { kind: "exchange", key: "exchange", orbHrid: exchangeOrb, lines: unlocked, gradeCap: 0, cost }
    const others = clamp(input.othersAtGrade ?? 1, 0, Math.max(0, unlocked - 1))
    if (currentGrade >= minGrade) {
      addInfeasible(exchangeBase, "alreadyReached")
    } else if (unlocked < exchangeMinUnlocked) {
      addInfeasible(exchangeBase, "needUnlocked")
    } else if (others <= 0) {
      addInfeasible(exchangeBase, "noGradeToMove")
    } else {
      // 置换后各等级随机落到各词条上，目标词条拿到达标等级的概率 = 达标条数 ÷ 未锁定条数
      const chance = others / unlocked
      add(exchangeBase, chance, 1 / chance)
    }

    // 重洗到「出了目标词条、且至少一条等级达标」就接受，再用置换把达标的等级换到目标词条上。
    // 等级与类型独立，「出目标」和「至少一条达标」相互独立；达标条数 k 服从二项分布（去掉 k = 0）。
    // 接受后目标词条自己就达标的概率是 k ÷ 未锁定条数，否则每次置换的命中率也是 k ÷ 未锁定条数，平均再置换（条数 ÷ k − 1）颗
    for (const { orbHrid, gradeCap } of fullRerolls) {
      const qualifying = gradeAtLeast(gradeCap, minGrade)
      const present = hit(unlocked, 0, keptByLock)
      // 每条都达标、或只有 1 条未锁定时置换帮不上忙，和单纯重洗一样
      if (unlocked <= 1 || qualifying <= 0 || qualifying >= 1 || present <= 0) continue
      const chance = present * (1 - (1 - qualifying) ** unlocked)
      const weights: number[] = []
      for (let k = 1; k <= unlocked; k += 1) {
        weights.push(binomial(unlocked, k) * qualifying ** k * (1 - qualifying) ** (unlocked - k))
      }
      const total = weights.reduce((sum, w) => sum + w, 0)
      const exchangePerAccept = weights.reduce((sum, w, i) => sum + w * (unlocked / (i + 1) - 1), 0) / total
      const rerollRolls = 1 / chance
      add(
        { kind: "reroll-exchange", key: `exchange:${orbHrid}`, orbHrid, exchangeOrbHrid: exchangeOrb, lines: unlocked, gradeCap, cost: [{ itemHrid: orbHrid, count: 1 }, { itemHrid: exchangeOrb, count: 1 }] },
        chance,
        rerollRolls,
        [{ itemHrid: orbHrid, count: rerollRolls }, { itemHrid: exchangeOrb, count: exchangePerAccept * rerollRolls }]
      )
    }
  }

  if (attuneOrb && attuneUp > 0) {
    const cost: TalismanCostItem[] = [{ itemHrid: attuneOrb, count: 1 }]
    // 只接受升档：每颗灵珠升一级的概率就是 shiftUpChance
    const levels = minGrade - currentGrade
    const attuneBase: RowBase = { kind: "attune", key: "attune", orbHrid: attuneOrb, lines: 1, gradeCap: 0, cost }
    if (levels > 0) {
      add(attuneBase, attuneUp, levels / attuneUp)
    } else {
      addInfeasible(attuneBase, "alreadyReached")
    }

    // 新做符石直到出目标词条，再用调谐升到 minGrade（这颗符石只留这一条未锁定词条）
    const levelsAfterCreate = gradeChances(createCap).reduce((sum, p, i) => sum + p * Math.max(0, minGrade - (i + 1)), 0)
    if (targetChance > 0 && levelsAfterCreate > 0) {
      const createRolls = 1 / targetChance
      add(
        { kind: "create-attune", key: "create-attune", orbHrid: attuneOrb, lines: 1, gradeCap: createCap, cost: createCost },
        targetChance,
        createRolls,
        [{ itemHrid: info.createInputItemHrid, count: createRolls }, { itemHrid: attuneOrb, count: levelsAfterCreate / attuneUp }]
      )
    }
  }

  return { poolWeight, targetWeight: target.weight, targetChance, rows }
}
