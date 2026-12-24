import type { CalculatorConfig, Ingredient, Product } from "."
import { getActionDetailOf, getPriceOf, getProcessingProduct } from "@/common/apis/game"
import { getBuffOf, getTalismanStatOf, getTeaIngredientList } from "@/common/apis/player"
import Calculator from "."

/**
 * 稀有伴生采集（游戏 2026-12-24 更新）：三个 100 级动作用基础资源命名（永恒神圣牛、空灵光辉纤维、远古神秘树），
 * 每次必得 1 个基础资源，再按 10% 掉一种新资源。新资源的物品名推不出动作名，这里按新资源指到对应动作；
 * 排行榜上这一行的收益是整张掉落表（基础资源 + 新资源）
 */
const RARE_GATHER_ACTIONS: Record<string, string> = {
  "/items/eternal_milk": "/actions/milking/eternal_holy_cow",
  "/items/ethereal_fiber": "/actions/foraging/ethereal_radiant_fiber",
  "/items/ancient_log": "/actions/woodcutting/ancient_arcane_tree"
}

export class GatherCalculator extends Calculator {
  get className() {
    return "GatherCalculator"
  }

  get actionLevel(): number {
    return this.actionItem.levelRequirement.level
  }

  get available(): boolean {
    return !!this.actionItem
  }

  constructor(config: CalculatorConfig) {
    super(config)
    this.includeRare = config.includeRare !== false
  }

  readonly includeRare: boolean

  get actionItem() {
    // 彩虹奶酪是特例
    if (this.item.hrid === "/items/rainbow_milk" && this.action === "milking") {
      return getActionDetailOf(`/actions/milking/unicow`)
    }
    // 稀有伴生采集：新资源 → 对应的 100 级动作
    const rareAction = RARE_GATHER_ACTIONS[this.item.hrid]
    if (rareAction?.startsWith(`/actions/${this.action}/`)) {
      return getActionDetailOf(rareAction)
    }
    const actionKey = this.key?.replace(/milk$/, "cow").replace(/log$/, "tree")
    return getActionDetailOf(`/actions/${this.action}/${actionKey}`)
  }

  get timeCost(): number {
    return this.actionItem.baseTimeCost / this.speed
  }

  get ingredientList(): Ingredient[] {
    return getTeaIngredientList(this) || []
  }

  get productList(): Product[] {
    const gatheringBuff = getBuffOf(this.action, "Gathering")
    const processingBuff = getBuffOf(this.action, "Processing")

    const processingInfo = getProcessingProduct(this.hrid)
    // 丰饶（符石特殊词条）：每次行动有几率让采到的资源变三倍，期望 × (1 + 2 × 丰饶)；稀有掉落和精华不受影响
    const abundanceMultiplier = 1 + 2 * getTalismanStatOf("Abundance")
    let list = this.actionItem.dropTable!.map((output) => {
      // 采集区（星带/闪光湖等）每条产物是独立 30%/40% 掉率判定，期望须乘 dropRate
      const baseCount = (output.maxCount + output.minCount) / 2 * (output.dropRate ?? 1)
      // 主产物只在存在加工映射时才被加工茶吃掉
      const effectiveProcessingBuff = processingInfo && output.itemHrid === this.hrid ? processingBuff : 0
      return {
        hrid: output.itemHrid,
        // 采集茶补正：乘法倍率 base×(1+加成)，与 MWI Profit Panel II 及游戏内 tooltip 一致（wiki 专页加法版已被证伪）
        count: baseCount * (1 + gatheringBuff) * (1 - effectiveProcessingBuff) * abundanceMultiplier,
        marketPrice: getPriceOf(output.itemHrid).bid
      }
    })

    // 加工茶：被吃掉的原料按配方比例（一般 2:1）转化成加工产物
    if (processingInfo && processingBuff) {
      const rawDrop = this.actionItem.dropTable!.find(d => d.itemHrid === this.hrid)
      if (rawDrop) {
        const baseCount = (rawDrop.maxCount + rawDrop.minCount) / 2 * (rawDrop.dropRate ?? 1)
        list.push({
          hrid: processingInfo.hrid,
          count: baseCount * (1 + gatheringBuff) * processingBuff / processingInfo.inputCount * abundanceMultiplier,
          marketPrice: getPriceOf(processingInfo.hrid).bid
        })
      }
    }

    if (this.includeRare) {
      list = list.concat(this.actionItem.essenceDropTable?.map(essence => ({
        hrid: essence.itemHrid,
        count: essence.maxCount,
        rate: essence.dropRate * (1 + this.essenceRatio),
        marketPrice: getPriceOf(essence.itemHrid).bid
      })) || [])
      list = list.concat(this.actionItem.rareDropTable?.map(rare => ({
        hrid: rare.itemHrid,
        count: rare.maxCount,
        rate: rare.dropRate * (1 + this.rareRatio),
        marketPrice: getPriceOf(rare.itemHrid).bid
      })) || [])
    }
    return list
  }
}
