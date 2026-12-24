/**
 * 符石期望成本（src/calculator/talisman.ts）
 *
 * 规则依据：测试服客户端的 TalismanHelper、游戏内指南「符石」页与灵珠说明（2026-12-23）。
 * 前几组用例用人工构造的小词条池；多条词条的不放回抽取另有一个独立的暴力枚举做交叉验证。
 * 最后两组读 public/data/data.json 里的真实符石表，数值快照取自 2026-12-22 测试服数据——
 * 正式服上线后若数值调整，更新快照即可。
 *
 * 运行：npx vitest run tests/talisman-cost.test.ts
 */
import type { TalismanInfo, TalismanModifierDetail } from "~/game"
import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { CREATE_GRADE_CAP, estimateTalismanTarget, gradeAtLeast, gradeChances, gradeRollSources, isSpecialModifier, missProbability, TALISMAN_TYPE_COMBAT, TALISMAN_TYPE_SKILLING } from "@/calculator/talisman"

const MODE = "/talisman_reroll_modes"

function reroll(modeHrid: string, extra: Partial<TalismanInfo["rerollInputMap"][string]> = {}): TalismanInfo["rerollInputMap"][string] {
  return { modeHrid: `${MODE}/${modeHrid}`, gradeCap: 0, lineCount: 0, minUnlockedCount: 1, shiftDownChance: 0, shiftUpChance: 0, ...extra }
}

const info: TalismanInfo = {
  maxGrade: 6,
  maxModifierCount: 4,
  maxSlotCount: 3,
  maxCountPerCharacter: 60,
  maxGroupNumber: 9,
  focusWeight: 5,
  focusPickLimit: 10,
  createInputItemHrid: "/items/core",
  lockInputItemHrid: "/items/bind",
  addModifierInputMap: {
    2: { itemHrid: "/items/core", count: 5 },
    3: { itemHrid: "/items/adv", count: 1 },
    4: { itemHrid: "/items/exp", count: 1 }
  },
  rerollInputMap: {
    "/items/reshape": reroll("full", { gradeCap: 4 }),
    "/items/reforge": reroll("full", { gradeCap: 6 }),
    "/items/mutation": reroll("random_lines", { gradeCap: 6, lineCount: 2, minUnlockedCount: 2 }),
    "/items/focus": reroll("types_only"),
    "/items/exchange": reroll("permute", { minUnlockedCount: 2 }),
    "/items/attune": reroll("grade_shift", { shiftDownChance: 0.65, shiftUpChance: 0.15 })
  }
}

function modifier(key: string, weight: number, group = "speed"): TalismanModifierDetail {
  return {
    hrid: `/talisman_modifiers/${key}`,
    name: key,
    talismanTypeHrid: TALISMAN_TYPE_SKILLING,
    groupHrid: `/talisman_modifier_groups/${group}`,
    scopeHrid: "/talisman_modifier_scopes/universal",
    targetHrid: "/talisman_modifier_targets/noncombat_stat",
    keys: [key],
    isPercent: true,
    gradeValues: [0.02, 0.03, 0.04, 0.05, 0.06, 0.08],
    weight,
    sortIndex: 0
  }
}

/** 5 条普通词条（权重 1）+ 1 条特殊词条（权重 0.1），整池权重 5.1 */
const modifiers = [
  modifier("a", 1),
  modifier("b", 1),
  modifier("c", 1),
  modifier("d", 1),
  modifier("e", 1),
  modifier("s", 0.1, "special")
]
const W = 5.1

/**
 * 独立的暴力枚举：列出「不放回逐条抽 lines 条」的全部有序序列，
 * 累加一次都没抽到目标的概率。用来交叉验证被测实现的记忆化搜索。
 */
function bruteForceMiss(lines: number, targetWeight: number, others: number[]): number {
  let total = 0
  const walk = (left: number, remaining: number[], probability: number) => {
    if (left === 0) {
      total += probability
      return
    }
    const sum = remaining.reduce((s, w) => s + w, 0) + targetWeight
    for (let i = 0; i < remaining.length; i++) {
      walk(left - 1, [...remaining.slice(0, i), ...remaining.slice(i + 1)], probability * remaining[i] / sum)
    }
  }
  walk(lines, others, 1)
  return total
}

/** 整池里除目标外的词条权重：普通 normalCount 条 + 特殊 1 条 */
const others = (normalCount: number) => [...Array.from({ length: normalCount }, () => 1), 0.1]
/** 目标权重 1、普通词条剩 normalCount 条时，lines 条里抽到目标的概率 */
const hitNormal = (lines: number, normalCount: number) => 1 - bruteForceMiss(lines, 1, others(normalCount))
/** 目标被专注勾选（权重 5）时 */
const hitFocused = (lines: number, normalCount: number) => 1 - bruteForceMiss(lines, 5, others(normalCount))

function estimate(overrides: Partial<Parameters<typeof estimateTalismanTarget>[0]> = {}) {
  const result = estimateTalismanTarget(
    { typeHrid: TALISMAN_TYPE_SKILLING, targetHrid: "/talisman_modifiers/a", minGrade: 1, unlockedCount: 1, lockedOther: false, currentGrade: 1, ...overrides },
    info,
    modifiers
  )
  expect(result).not.toBeNull()
  return result!
}
function row(result: ReturnType<typeof estimate>, key: string) {
  const found = result.rows.find(r => r.key === key)
  expect(found, `缺少结果行 ${key}`).toBeDefined()
  return found!
}
function count(items: { itemHrid: string, count: number }[] | undefined, hrid: string) {
  return (items || []).filter(i => i.itemHrid === hrid).reduce((sum, i) => sum + i.count, 0)
}

describe("等级概率", () => {
  it("每高一级减半，按上限截断后归一化", () => {
    gradeChances(3).forEach((p, i) => expect(p).toBeCloseTo([4 / 7, 2 / 7, 1 / 7][i], 12))
    gradeChances(6).forEach((p, i) => expect(p).toBeCloseTo([32, 16, 8, 4, 2, 1][i] / 63, 12))
    expect(gradeChances(0)).toEqual([])
    expect(gradeChances(7)).toEqual([])
  })

  it("等级 ≥ minGrade 的概率；超出上限为 0", () => {
    expect(gradeAtLeast(3, 1)).toBeCloseTo(1, 12)
    expect(gradeAtLeast(6, 5)).toBeCloseTo(3 / 63, 12)
    expect(gradeAtLeast(6, 6)).toBeCloseTo(1 / 63, 12)
    expect(gradeAtLeast(4, 5)).toBe(0)
  })

  it("等级概率表：制作 / 加词条 G3 一档，灵珠按上限分档", () => {
    expect(gradeRollSources(info)).toEqual([
      { itemHrids: [], gradeCap: CREATE_GRADE_CAP, isCreate: true },
      { itemHrids: ["/items/reshape"], gradeCap: 4, isCreate: false },
      { itemHrids: ["/items/reforge", "/items/mutation"], gradeCap: 6, isCreate: false }
    ])
  })

  it("特殊词条按分组识别", () => {
    expect(isSpecialModifier(modifiers[0])).toBe(false)
    expect(isSpecialModifier(modifiers[5])).toBe(true)
  })
})

describe("不放回逐条抽取", () => {
  it("单条就是 权重 ÷ 总权重", () => {
    expect(missProbability(1, 1, [{ weight: 1, count: 4 }, { weight: 0.1, count: 1 }])).toBeCloseTo(4.1 / 5.1, 12)
    expect(missProbability(0, 1, [{ weight: 1, count: 4 }])).toBe(1)
  })

  it("等权池退化为 超几何：6 抽 4 命中 4/6", () => {
    expect(1 - missProbability(4, 1, [{ weight: 1, count: 5 }])).toBeCloseTo(4 / 6, 12)
  })

  it("与暴力枚举一致（普通 / 特殊两档权重，1–5 条）", () => {
    for (let lines = 1; lines <= 5; lines++) {
      expect(missProbability(lines, 1, [{ weight: 1, count: 4 }, { weight: 0.1, count: 1 }])).toBeCloseTo(bruteForceMiss(lines, 1, others(4)), 12)
      expect(missProbability(lines, 5, [{ weight: 1, count: 4 }, { weight: 0.1, count: 1 }])).toBeCloseTo(bruteForceMiss(lines, 5, others(4)), 12)
    }
  })

  it("「条数 × 单条命中率」近似只在目标权重占比很低时成立", () => {
    // 专注把目标权重放大到 5 / 9.1，4 条全中的真实概率远低于 4 × 5 / 9.1（后者甚至超过 2）
    expect(4 * 5 / 9.1).toBeGreaterThan(2)
    expect(hitFocused(4, 4)).toBeLessThan(1)
    // 真实技能符石池（连目标在内 35 普通 + 5 特殊，总权重 35.5）：两者只差千分之一左右
    const realOthers: number[] = [...Array.from({ length: 34 }, () => 1), ...Array.from({ length: 5 }, () => 0.1)]
    const exact = 1 - bruteForceMiss(4, 1, realOthers)
    expect(exact / (4 / 35.5)).toBeGreaterThan(0.999)
    expect(exact / (4 / 35.5)).toBeLessThan(1.001)
  })
})

describe("核心类：制作与加词条", () => {
  it("新做符石：命中率 = 权重 / 整池权重，平均 1 个核心 × 次数", () => {
    const result = estimate()
    expect(result.poolWeight).toBeCloseTo(W, 12)
    expect(result.targetWeight).toBe(1)
    expect(result.targetChance).toBeCloseTo(1 / W, 12)
    const create = row(result, "create")
    expect(create.chance).toBeCloseTo(1 / W, 12)
    expect(create.expectedRolls).toBeCloseTo(W, 12)
    expect(count(create.expectedItems, "/items/core")).toBeCloseTo(W, 12)
    expect(create.gradeCap).toBe(CREATE_GRADE_CAP)
  })

  it("要求 G3：再乘上制作档里 G3 的概率", () => {
    const create = row(estimate({ minGrade: 3 }), "create")
    expect(create.chance).toBeCloseTo(1 / W / 7, 12)
    expect(create.expectedRolls).toBeCloseTo(W * 7, 12)
  })

  it("制作上限 G3，要求更高等级时不可行", () => {
    const create = row(estimate({ minGrade: 4 }), "create")
    expect(create.infeasible).toBe("gradeCap")
    expect(create.expectedRolls).toBe(-1)
    expect(create.expectedItems).toEqual([])
  })

  it("特殊词条按 0.1 权重算", () => {
    const create = row(estimate({ targetHrid: "/talisman_modifiers/s" }), "create")
    expect(create.chance).toBeCloseTo(0.1 / W, 12)
    expect(create.expectedRolls).toBeCloseTo(W / 0.1, 12)
  })

  it("加词条：做满 n 条的命中率按不放回逐条抽算，消耗按制作 + 逐条累加", () => {
    const result = estimate()
    const add2 = row(result, "add:2")
    expect(add2.chance).toBeCloseTo(hitNormal(2, 4), 12)
    expect(add2.expectedRolls).toBeCloseTo(1 / hitNormal(2, 4), 12)
    expect(count(add2.expectedItems, "/items/core")).toBeCloseTo(6 / hitNormal(2, 4), 12)

    const add4 = row(result, "add:4")
    expect(add4.chance).toBeCloseTo(hitNormal(4, 4), 12)
    expect(count(add4.expectedItems, "/items/core")).toBeCloseTo(6 / hitNormal(4, 4), 12)
    expect(count(add4.expectedItems, "/items/adv")).toBeCloseTo(1 / hitNormal(4, 4), 12)
    expect(count(add4.expectedItems, "/items/exp")).toBeCloseTo(1 / hitNormal(4, 4), 12)
    // 第二条词条用的核心与制作相同，消耗里同种物品并成一项
    expect(add4.cost).toEqual([
      { itemHrid: "/items/core", count: 6 },
      { itemHrid: "/items/adv", count: 1 },
      { itemHrid: "/items/exp", count: 1 }
    ])
    expect(result.rows.filter(r => r.kind === "add").map(r => r.lineCount)).toEqual([2, 3, 4])
  })

  it("条数不会超过池子大小", () => {
    const small = estimateTalismanTarget(
      { typeHrid: TALISMAN_TYPE_SKILLING, targetHrid: "/talisman_modifiers/a", minGrade: 1, unlockedCount: 1, lockedOther: false, currentGrade: 1 },
      info,
      modifiers.slice(0, 2)
    )!
    expect(small.rows.filter(r => r.kind === "add").map(r => r.lineCount)).toEqual([2])
    // 池里只有目标 + 1 条，做满 2 条必中
    expect(small.rows.find(r => r.key === "add:2")!.chance).toBeCloseTo(1, 12)
  })
})

describe("灵珠类：洗练", () => {
  it("整颗重洗：所有未锁定词条一起掷", () => {
    const one = row(estimate({ minGrade: 6, unlockedCount: 1 }), "/items/reforge")
    expect(one.kind).toBe("reroll-full")
    expect(one.chance).toBeCloseTo(1 / W / 63, 12)
    expect(one.expectedRolls).toBeCloseTo(W * 63, 12)
    expect(count(one.expectedItems, "/items/reforge")).toBeCloseTo(W * 63, 12)

    const four = row(estimate({ minGrade: 6, unlockedCount: 4 }), "/items/reforge")
    expect(four.lines).toBe(4)
    expect(four.chance).toBeCloseTo(hitNormal(4, 4) / 63, 12)
    expect(four.expectedRolls).toBeCloseTo(63 / hitNormal(4, 4), 12)
  })

  it("锁定了其它词条：它不进词条池，命中率略高（锁一条后最多 3 条未锁定）", () => {
    const locked = row(estimate({ minGrade: 6, unlockedCount: 3, lockedOther: true }), "/items/reforge")
    expect(locked.lines).toBe(3)
    expect(locked.chance).toBeCloseTo(hitNormal(3, 3) / 63, 12)
    expect(locked.chance).toBeGreaterThan(row(estimate({ minGrade: 6, unlockedCount: 3 }), "/items/reforge").chance)
  })

  it("重塑上限 G4，要求 G5 及以上时不可行", () => {
    expect(row(estimate({ minGrade: 5 }), "/items/reshape").infeasible).toBe("gradeCap")
    const ok = row(estimate({ minGrade: 4 }), "/items/reshape")
    expect(ok.gradeCap).toBe(4)
    expect(ok.chance).toBeCloseTo(1 / W * (1 / 15), 12)
  })

  it("突变：只洗 2 条，没洗到的和锁定的都不进词条池", () => {
    const two = row(estimate({ minGrade: 6, unlockedCount: 2 }), "/items/mutation")
    expect(two.kind).toBe("reroll-random")
    expect(two.lines).toBe(2)
    expect(two.chance).toBeCloseTo(hitNormal(2, 4) / 63, 12)

    // 3 条未锁定 + 1 条锁定，洗 2 条：没洗到的那 1 条和锁定的那条都不进池，
    // 普通词条只剩 4 − 2 = 2 条
    const four = row(estimate({ minGrade: 6, unlockedCount: 4, lockedOther: true }), "/items/mutation")
    expect(four.lines).toBe(2)
    expect(four.chance).toBeCloseTo(hitNormal(2, 2) / 63, 12)
  })

  it("突变至少要 2 条未锁定词条", () => {
    expect(row(estimate({ unlockedCount: 1 }), "/items/mutation").infeasible).toBe("needUnlocked")
  })

  it("专注：只洗类型、等级不变，勾选的普通词条权重 ×5", () => {
    const one = row(estimate({ unlockedCount: 1 }), "/items/focus")
    expect(one.kind).toBe("reroll-types")
    expect(one.gradeCap).toBe(0)
    // 勾选目标后目标权重 5，池里还有 4 条普通 + 1 条特殊
    expect(one.chance).toBeCloseTo(5 / 9.1, 12)
    expect(one.expectedRolls).toBeCloseTo(9.1 / 5, 12)

    const four = row(estimate({ unlockedCount: 4 }), "/items/focus")
    expect(four.lines).toBe(4)
    expect(four.chance).toBeCloseTo(hitFocused(4, 4), 12)
  })

  it("专注要求最低等级时：只能靠一条已达标的词条换成目标", () => {
    const focus = row(estimate({ minGrade: 4, unlockedCount: 4 }), "/items/focus")
    expect(focus.lines).toBe(1)
    expect(focus.chance).toBeCloseTo(5 / 9.1, 12)
  })

  it("专注不能勾选特殊词条，权重不放大", () => {
    const focus = row(estimate({ targetHrid: "/talisman_modifiers/s" }), "/items/focus")
    expect(focus.chance).toBeCloseTo(0.1 / W, 12)
  })
})

describe("置换：把别处达标的等级换到目标词条上", () => {
  /**
   * 独立的暴力枚举：列出整颗重洗的全部结果（词条按不放回逐条抽、等级独立），
   * 「出了目标且至少一条等级达标」即接受，再按达标条数 k 算平均还要置换 lines ÷ k − 1 颗。
   */
  function bruteForceRerollExchange(lines: number, normalCount: number, cap: number, minGrade: number) {
    const chances = gradeChances(cap)
    let accept = 0
    let exchange = 0
    const walk = (left: number, pool: number[], targetDrawn: boolean, qualified: number, probability: number) => {
      if (left === 0) {
        if (targetDrawn && qualified > 0) {
          accept += probability
          exchange += probability * (lines / qualified - 1)
        }
        return
      }
      // pool[0] 是目标词条
      const total = pool.reduce((sum, w) => sum + w, 0)
      pool.forEach((weight, index) => {
        const rest = [...pool.slice(0, index), ...pool.slice(index + 1)]
        chances.forEach((gradeChance, grade) => {
          walk(left - 1, rest, targetDrawn || index === 0, qualified + (grade + 1 >= minGrade ? 1 : 0), probability * weight / total * gradeChance)
        })
      })
    }
    walk(lines, [1, ...others(normalCount)], false, 0, 1)
    return { chance: accept, exchangePerAccept: exchange / accept }
  }

  it("单用置换：命中率 = 达标条数 ÷ 未锁定条数，平均 1 ÷ 命中率 颗", () => {
    const one = row(estimate({ minGrade: 3, unlockedCount: 4, othersAtGrade: 1 }), "exchange")
    expect(one.kind).toBe("exchange")
    expect(one.gradeCap).toBe(0)
    expect(one.lines).toBe(4)
    expect(one.chance).toBeCloseTo(1 / 4, 12)
    expect(one.expectedRolls).toBeCloseTo(4, 12)
    expect(count(one.expectedItems, "/items/exchange")).toBeCloseTo(4, 12)

    const three = row(estimate({ minGrade: 3, unlockedCount: 4, othersAtGrade: 3 }), "exchange")
    expect(three.chance).toBeCloseTo(3 / 4, 12)
    expect(three.expectedRolls).toBeCloseTo(4 / 3, 12)
  })

  it("置换的不可行情形：目标已达标 / 未锁定不足 2 条 / 别的词条没有达标的等级", () => {
    expect(row(estimate({ minGrade: 3, unlockedCount: 4, currentGrade: 3 }), "exchange").infeasible).toBe("alreadyReached")
    expect(row(estimate({ minGrade: 3, unlockedCount: 1 }), "exchange").infeasible).toBe("needUnlocked")
    expect(row(estimate({ minGrade: 2, unlockedCount: 2, othersAtGrade: 0 }), "exchange").infeasible).toBe("noGradeToMove")
    // 达标条数超过「未锁定 − 1」时夹回上限
    expect(row(estimate({ minGrade: 3, unlockedCount: 4, othersAtGrade: 99 }), "exchange").chance).toBeCloseTo(3 / 4, 12)
    // 缺省按 1 条达标
    expect(row(estimate({ minGrade: 3, unlockedCount: 2 }), "exchange").chance).toBeCloseTo(1 / 2, 12)
  })

  it("重洗 + 置换：与暴力枚举一致", () => {
    // 4 条未锁定，重塑灵珠（上限 G4）要求 G3
    const reshape = row(estimate({ minGrade: 3, unlockedCount: 4 }), "exchange:/items/reshape")
    expect(reshape.kind).toBe("reroll-exchange")
    expect(reshape.exchangeOrbHrid).toBe("/items/exchange")
    expect(reshape.lines).toBe(4)
    const brute4 = bruteForceRerollExchange(4, 4, 4, 3)
    expect(reshape.chance).toBeCloseTo(brute4.chance, 10)
    expect(reshape.expectedRolls).toBeCloseTo(1 / brute4.chance, 8)
    expect(count(reshape.expectedItems, "/items/reshape")).toBeCloseTo(1 / brute4.chance, 8)
    expect(count(reshape.expectedItems, "/items/exchange")).toBeCloseTo(brute4.exchangePerAccept / brute4.chance, 8)

    // 锁定一条后 3 条未锁定，重铸灵珠（上限 G6）要求 G5
    const reforge = row(estimate({ minGrade: 5, unlockedCount: 3, lockedOther: true }), "exchange:/items/reforge")
    const brute3 = bruteForceRerollExchange(3, 3, 6, 5)
    expect(reforge.chance).toBeCloseTo(brute3.chance, 10)
    expect(count(reforge.expectedItems, "/items/reforge")).toBeCloseTo(1 / brute3.chance, 8)
    expect(count(reforge.expectedItems, "/items/exchange")).toBeCloseTo(brute3.exchangePerAccept / brute3.chance, 8)
  })

  it("组合行比重塑单纯重洗少用重塑灵珠，置换另计", () => {
    const plain = row(estimate({ minGrade: 3, unlockedCount: 4 }), "/items/reshape")
    const combo = row(estimate({ minGrade: 3, unlockedCount: 4 }), "exchange:/items/reshape")
    expect(combo.chance).toBeGreaterThan(plain.chance)
    expect(count(combo.expectedItems, "/items/reshape")).toBeLessThan(plain.expectedRolls)
    expect(count(combo.expectedItems, "/items/exchange")).toBeGreaterThan(0)
    expect(combo.cost).toEqual([
      { itemHrid: "/items/reshape", count: 1 },
      { itemHrid: "/items/exchange", count: 1 }
    ])
  })

  it("每条都达标（只要求 G1）、只有 1 条未锁定、或该灵珠到不了要求等级时，没有组合行", () => {
    expect(estimate({ unlockedCount: 4 }).rows.some(r => r.kind === "reroll-exchange")).toBe(false)
    expect(estimate({ minGrade: 6, unlockedCount: 1 }).rows.some(r => r.kind === "reroll-exchange")).toBe(false)
    // 要求 G6：重塑上限 G4 不出组合行，只剩重铸的
    const top = estimate({ minGrade: 6, unlockedCount: 3 }).rows.filter(r => r.kind === "reroll-exchange")
    expect(top.map(r => r.key)).toEqual(["exchange:/items/reforge"])
  })

  it("数据里没有置换灵珠时，不出现置换相关的行", () => {
    const noExchange: TalismanInfo = { ...info, rerollInputMap: { "/items/reshape": info.rerollInputMap["/items/reshape"] } }
    const result = estimateTalismanTarget(
      { typeHrid: TALISMAN_TYPE_SKILLING, targetHrid: "/talisman_modifiers/a", minGrade: 3, unlockedCount: 4, lockedOther: false, currentGrade: 1 },
      noExchange,
      modifiers
    )!
    expect(result.rows.some(r => r.key.startsWith("exchange"))).toBe(false)
  })
})

describe("调谐：只升等级", () => {
  it("只接受升档：每升一级平均 1 / 0.15 颗", () => {
    const attune = row(estimate({ minGrade: 3, currentGrade: 1 }), "attune")
    expect(attune.kind).toBe("attune")
    expect(attune.chance).toBeCloseTo(0.15, 12)
    expect(attune.expectedRolls).toBeCloseTo(2 / 0.15, 12)
    expect(count(attune.expectedItems, "/items/attune")).toBeCloseTo(2 / 0.15, 12)
  })

  it("已经达到目标等级时无需调谐", () => {
    const attune = row(estimate({ minGrade: 3, currentGrade: 3 }), "attune")
    expect(attune.infeasible).toBe("alreadyReached")
    expect(attune.expectedRolls).toBe(-1)
  })

  it("制作到目标词条再调谐：按制作档 G1–G3 的分布算平均还要升几级", () => {
    const combo = row(estimate({ minGrade: 3 }), "create-attune")
    expect(combo.kind).toBe("create-attune")
    // 做出目标词条（不看等级）平均 W 颗
    expect(count(combo.expectedItems, "/items/core")).toBeCloseTo(W, 12)
    // G1 4/7 要升 2 级、G2 2/7 要升 1 级、G3 1/7 不用升
    expect(count(combo.expectedItems, "/items/attune")).toBeCloseTo((4 / 7 * 2 + 2 / 7 * 1) / 0.15, 12)
  })

  it("只要求 G1 时不需要调谐，不出现组合行", () => {
    expect(estimate().rows.some(r => r.kind === "create-attune")).toBe(false)
  })
})

describe("边界", () => {
  it("目标不在该类型的词条池里时返回 null", () => {
    expect(estimateTalismanTarget(
      { typeHrid: TALISMAN_TYPE_COMBAT, targetHrid: "/talisman_modifiers/a", minGrade: 1, unlockedCount: 1, lockedOther: false, currentGrade: 1 },
      info,
      modifiers
    )).toBeNull()
  })

  it("越界的输入被夹回合法范围", () => {
    const result = estimate({ minGrade: 99, unlockedCount: 99, currentGrade: 0 })
    expect(row(result, "create").infeasible).toBe("gradeCap")
    expect(row(result, "/items/focus").lines).toBe(1)
    expect(row(result, "/items/reforge").lines).toBe(info.maxModifierCount)
  })
})

describe("真实符石表（public/data/data.json）", () => {
  const data = JSON.parse(fs.readFileSync(path.join(process.cwd(), "public/data/data.json"), "utf8"))
  const realInfo: TalismanInfo | undefined = data.talismanInfo
  const realModifiers: TalismanModifierDetail[] = Object.values(data.talismanModifierDetailMap || {})
  const input = (typeHrid: string, targetHrid: string, minGrade: number, unlockedCount = 1) =>
    ({ typeHrid, targetHrid, minGrade, unlockedCount, lockedOther: false, currentGrade: 1 })
  const weightOf = (typeHrid: string) => realModifiers.filter(m => m.talismanTypeHrid === typeHrid).reduce((sum, m) => sum + m.weight, 0)

  it("数据里有符石表", () => {
    expect(realInfo).toBeDefined()
    expect(realModifiers.length).toBeGreaterThan(0)
  })

  it("单条抽取：期望次数 = 池总权重 ÷ 目标权重 ÷ 等级倍数", () => {
    const skilling = estimateTalismanTarget(input(TALISMAN_TYPE_SKILLING, "/talisman_modifiers/crafting_speed", 6), realInfo!, realModifiers)!
    const reforge6 = skilling.rows.find(r => r.kind === "reroll-full" && r.gradeCap === 6)!
    expect(reforge6.expectedRolls).toBeCloseTo(weightOf(TALISMAN_TYPE_SKILLING) * 63, 6)
    // 重塑只到 G4，拿不到 G6
    expect(skilling.rows.find(r => r.key === "/items/reshaping_orb")?.infeasible).toBe("gradeCap")

    const combat = estimateTalismanTarget(input(TALISMAN_TYPE_COMBAT, "/talisman_modifiers/max_hitpoints", 3), realInfo!, realModifiers)!
    expect(combat.rows.find(r => r.key === "create")!.expectedRolls).toBeCloseTo(weightOf(TALISMAN_TYPE_COMBAT) * 7, 6)
  })

  it("多条抽取与暴力枚举一致（技能符石 40 条，专注洗 2 条）", () => {
    const target = "/talisman_modifiers/crafting_speed"
    const othersWeights = realModifiers.filter(m => m.talismanTypeHrid === TALISMAN_TYPE_SKILLING && m.hrid !== target).map(m => m.weight)
    const focus = estimateTalismanTarget(input(TALISMAN_TYPE_SKILLING, target, 1, 2), realInfo!, realModifiers)!.rows.find(r => r.key === "/items/focus_orb")!
    expect(focus.chance).toBeCloseTo(1 - bruteForceMiss(2, 5, othersWeights), 10)
  })

  it("数据里的每颗灵珠都有对应的结果行，置换灵珠单独成行", () => {
    const result = estimateTalismanTarget(input(TALISMAN_TYPE_SKILLING, "/talisman_modifiers/crafting_speed", 3, 2), realInfo!, realModifiers)!
    const orbHrids = new Set(result.rows.map(r => r.orbHrid))
    for (const orbHrid of Object.keys(realInfo!.rerollInputMap)) {
      expect(orbHrids.has(orbHrid), orbHrid).toBe(true)
    }
    const exchange = result.rows.find(r => r.key === "exchange")!
    expect(exchange.kind).toBe("exchange")
    expect(exchange.chance).toBeCloseTo(1 / 2, 12)
  })

  it("数值快照：2026-12-22 测试服数据（正式服上线后若调整，更新这里）", () => {
    expect(weightOf(TALISMAN_TYPE_SKILLING)).toBeCloseTo(35.5, 10)
    expect(weightOf(TALISMAN_TYPE_COMBAT)).toBeCloseTo(42.6, 10)
    expect(realModifiers.filter(m => m.talismanTypeHrid === TALISMAN_TYPE_SKILLING && isSpecialModifier(m)).length).toBe(5)

    const skilling = estimateTalismanTarget(input(TALISMAN_TYPE_SKILLING, "/talisman_modifiers/crafting_speed", 3), realInfo!, realModifiers)!
    expect(skilling.rows.find(r => r.key === "create")!.expectedRolls).toBeCloseTo(248.5, 1)
    expect(skilling.rows.find(r => r.key === "add:4")!.infeasible).toBeUndefined()
    // 制作 / 加词条上限 G3，G4 及以上只能靠灵珠
    const g4 = estimateTalismanTarget(input(TALISMAN_TYPE_SKILLING, "/talisman_modifiers/crafting_speed", 4), realInfo!, realModifiers)!
    expect(g4.rows.find(r => r.key === "create")!.infeasible).toBe("gradeCap")
    expect(g4.rows.find(r => r.key === "add:4")!.infeasible).toBe("gradeCap")

    const top = estimateTalismanTarget(input(TALISMAN_TYPE_SKILLING, "/talisman_modifiers/crafting_speed", 6), realInfo!, realModifiers)!
    expect(top.rows.find(r => r.key === "/items/reforging_orb")!.expectedRolls).toBeCloseTo(2236.5, 1)
    expect(top.rows.some(r => r.kind === "create-attune")).toBe(true)
    expect(realInfo?.createInputItemHrid).toBe("/items/basic_talisman_core")
    expect(realInfo?.addModifierInputMap["4"]).toEqual({ itemHrid: "/items/expert_talisman_core", count: 1 })
  })
})
