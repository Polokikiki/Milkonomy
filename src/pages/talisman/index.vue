<script lang="ts" setup>
import type { TalismanMethodLine } from "@/common/apis/talisman"
import type { TalismanModifierDetail } from "~/game"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import { useMemory } from "@@/composables/useMemory"
import * as Format from "@@/utils/format"
import { ElMessage } from "element-plus"
import { computed, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import { gradeChances, isSpecialModifier } from "@/calculator/talisman"
import { getItemDetailOf } from "@/common/apis/game"
import { estimateTalismanTargetApi, getTalismanBelts, getTalismanEnhanceLevels, getTalismanInfo, getTalismanModifiersOf, getTalismanPowerOf, getTalismanRollSources, getTalismanTypes, hasTalismanData } from "@/common/apis/talisman"
import { usePriceStatus } from "@/common/composables/usePriceStatus"
import { useGameStore } from "@/pinia/stores/game"
import GameInfo from "../dashboard/components/GameInfo.vue"
import PriceStatusSelect from "../dashboard/components/PriceStatusSelect.vue"

const { t } = useI18n()
const gameStore = useGameStore()

const typeHrid = useMemory("talisman-type", "")
const targetHrid = useMemory("talisman-target", "")
const minGrade = useMemory("talisman-min-grade", 3)
const unlockedCount = useMemory("talisman-unlocked", 1)
const lockedOther = useMemory("talisman-locked", false)
const currentGrade = useMemory("talisman-current-grade", 1)
const othersAtGrade = useMemory("talisman-others-at-grade", 1)
// 「不选腰带」用占位值而不是空字符串：下拉框对空值显示的是占位提示，不是选项文字
const NO_BELT = "none"
const beltHrid = useMemory("talisman-belt", NO_BELT)
const beltEnhance = useMemory("talisman-belt-enhance", 0)
const keyword = ref("")

const onPriceStatusChange = usePriceStatus("talisman-price-status")

// 游戏数据放在非响应式的模块变量里，用版本号让下面读它的 computed 在数据到达后重算
const dataVersion = ref(0)
watch(() => gameStore.gameData, () => {
  dataVersion.value++
})

const available = computed(() => {
  void dataVersion.value
  return hasTalismanData()
})
const info = computed(() => {
  void dataVersion.value
  return getTalismanInfo()
})
const types = computed(() => {
  void dataVersion.value
  return getTalismanTypes()
})
const maxGrade = computed(() => info.value?.maxGrade ?? 6)
const maxLines = computed(() => info.value?.maxModifierCount ?? 4)
// 锁定占了其中一条，未锁定的最多少一条
const maxUnlocked = computed(() => (lockedOther.value ? maxLines.value - 1 : maxLines.value))
const grades = computed(() => Array.from({ length: maxGrade.value }, (_, i) => i + 1))
const unlockedOptions = computed(() => Array.from({ length: Math.max(1, maxUnlocked.value) }, (_, i) => i + 1))

/** 记住的类型不在当前数据里（如换了数据）时退回第一个 */
const activeType = computed(() => (types.value.some(type => type.hrid === typeHrid.value) ? typeHrid.value : (types.value[0]?.hrid ?? "")))
const modifiers = computed(() => {
  void dataVersion.value
  return activeType.value ? getTalismanModifiersOf(activeType.value) : []
})
const activeTarget = computed(() => (modifiers.value.some(m => m.hrid === targetHrid.value) ? targetHrid.value : (modifiers.value[0]?.hrid ?? "")))
// 记忆里没有（首次访问）、或记住的已不在当前列表里时，选中项跟随实际生效的那一条。
// 游戏数据到达前列表是空的（生效项为空串），这时不能动记忆里的值
watch(activeType, (value) => {
  if (value && typeHrid.value !== value) typeHrid.value = value
}, { immediate: true })
watch(activeTarget, (value) => {
  if (value && targetHrid.value !== value) targetHrid.value = value
}, { immediate: true })
const activeUnlocked = computed(() => Math.min(unlockedCount.value, maxUnlocked.value))
// 置换要把别处达标的等级换到目标上：别的未锁定词条最多 activeUnlocked − 1 条
const othersOptions = computed(() => Array.from({ length: Math.max(0, activeUnlocked.value - 1) }, (_, i) => i + 1))
const activeOthers = computed(() => Math.min(othersAtGrade.value, Math.max(0, activeUnlocked.value - 1)))
const filteredModifiers = computed(() => {
  const word = keyword.value.trim().toLowerCase()
  if (!word) return modifiers.value
  return modifiers.value.filter(m => modifierName(m).toLowerCase().includes(word) || m.name.toLowerCase().includes(word))
})

const result = ref<ReturnType<typeof estimateTalismanTargetApi>>(null)
const bestKey = computed(() => {
  let best: { key: string, coin: number } | null = null
  for (const row of result.value?.rows || []) {
    if (row.infeasible || row.coin < 0) continue
    if (!best || row.coin < best.coin) best = { key: row.key, coin: row.coin }
  }
  return best?.key ?? ""
})

const rollSources = computed(() => {
  void dataVersion.value
  return getTalismanRollSources()
})
const belts = computed(() => {
  void dataVersion.value
  return getTalismanBelts()
})
const enhanceLevels = computed(() => {
  void dataVersion.value
  return getTalismanEnhanceLevels()
})
/** 选中的腰带；没选（或数据里没有这件）为 undefined */
const activeBelt = computed(() => {
  void dataVersion.value
  return belts.value.find(b => b.hrid === beltHrid.value)
})
/** 选中的腰带强化后的符石威力（0.15 = +15%）；没选为 0 */
const beltPower = computed(() => (activeBelt.value ? getTalismanPowerOf(activeBelt.value, beltEnhance.value) : 0))
const beltLabel = computed(() => (activeBelt.value ? `${itemName(activeBelt.value.hrid)}${beltEnhance.value > 0 ? ` +${beltEnhance.value}` : ""}` : ""))
/** 整池权重，词条库的「单次命中率」列用 */
const poolWeight = computed(() => result.value?.poolWeight ?? 0)

const GROUP_KEYS: Record<string, string> = {
  defense: "防御",
  offense: "进攻",
  utility: "通用",
  special: "特殊",
  efficiency: "效率",
  experience: "经验",
  rare_find: "稀有发现",
  other: "其他",
  speed: "速度"
}

function itemName(hrid?: string) {
  return hrid ? t(getItemDetailOf(hrid)?.name ?? hrid) : ""
}

function modifierName(modifier: TalismanModifierDetail) {
  return t(modifier.name)
}

function groupName(modifier: TalismanModifierDetail) {
  const key = modifier.groupHrid.split("/").pop() || ""
  return GROUP_KEYS[key] ? t(GROUP_KEYS[key]) : key
}

/** 概率：4 位有效数字，0.0447% 这种小数不能四舍五入成 0% */
function fmtChance(p: number) {
  if (!(p > 0)) return "—"
  const value = p * 100
  if (value >= 99.995) return "100%"
  const digits = Math.max(2, 4 - (Math.floor(Math.log10(value)) + 1))
  return `${Number(value.toFixed(Math.min(digits, 8)))}%`
}

function fmtValue(modifier: TalismanModifierDetail, index: number) {
  const value = modifier.gradeValues[index]
  if (value === undefined) return "—"
  // 选了腰带时乘上符石威力：游戏里符石上显示的数值不含符石威力
  const effective = value * (1 + beltPower.value)
  return modifier.isPercent ? `${Number((effective * 100).toFixed(4))}%` : String(beltPower.value ? Number(effective.toPrecision(12)) : effective)
}

function rowLabel(row: TalismanMethodLine) {
  switch (row.kind) {
    case "create":
      return t("新做符石")
    case "add":
      return t("做满 {0} 条词条", [row.lineCount])
    case "create-attune":
      return t("新做符石 + 调谐升等级")
    case "reroll-exchange":
      return `${itemName(row.orbHrid)} + ${itemName(row.exchangeOrbHrid)}`
    default:
      return itemName(row.orbHrid)
  }
}

function rowHint(row: TalismanMethodLine) {
  switch (row.kind) {
    case "create":
      return t("1 颗核心起 1 条词条")
    case "add":
      return t("做满后整颗符石里出目标的概率")
    case "reroll-full":
      return t("整颗重洗")
    case "reroll-random":
      return t("随机洗 {0} 条", [row.lines])
    case "reroll-types":
      return t("只洗类型、等级不变")
    case "exchange":
      return t("已有目标词条，把别处达标的等级换到目标词条上")
    case "reroll-exchange":
      return t("重洗到出目标且有一条达到 G{0}，再用置换换到目标上", [minGrade.value])
    case "attune":
      return t("已有目标词条，只升等级")
    case "create-attune":
      return t("做出目标词条后用调谐升到 G{0}", [minGrade.value])
    default:
      return ""
  }
}

function infeasibleText(row: TalismanMethodLine) {
  switch (row.infeasible) {
    case "gradeCap":
      return row.gradeCap > 0 ? t("这种方式到不了 G{0}", [minGrade.value]) : t("这种方式拿不到这个等级")
    case "needUnlocked":
      return t("至少需要 {0} 条未锁定词条", [info.value?.rerollInputMap[row.orbHrid ?? ""]?.minUnlockedCount ?? 2])
    case "alreadyReached":
      return t("已达到目标等级")
    case "noGradeToMove":
      return t("别的词条里没有达到 G{0} 的等级", [minGrade.value])
    default:
      return ""
  }
}

const shiftChances = computed(() => {
  const shift = Object.values(info.value?.rerollInputMap || {}).find(r => r.modeHrid.endsWith("/grade_shift"))
  return { down: fmtChance(shift?.shiftDownChance ?? 0), up: fmtChance(shift?.shiftUpChance ?? 0) }
})

const legendLines = computed(() => [
  t("命中率：一次操作就拿到「目标词条且等级不低于要求」的概率；平均次数 = 1 ÷ 命中率。"),
  t("新做符石：1 颗基础符石核心起 1 条词条。加词条按第 2 / 3 / 4 条的核心花费累加，算的是做满后整颗符石里出目标的概率。"),
  t("灵珠：洗练后整颗符石二选一，灵珠无论接受与否都会消耗，所以按「不出就继续洗」算平均颗数。锁定的词条不会被洗练，也不进词条池。"),
  t("等级：制作和加词条最高 G3，重塑灵珠最高 G4，重铸和突变灵珠最高 G6；要更高等级只能靠灵珠，或做出词条后用调谐灵珠一级级升。"),
  t("专注灵珠只换类型、保留等级，这里按「只勾选目标词条」算（多勾会摊薄概率）；要求最低等级时，默认已有一条达到该等级的词条来换。"),
  t("调谐灵珠：每颗让每条未锁定词条 {0} 升一级、{1} 降一级，只接受升档就能稳步升级；多词条符石是整体二选一，实际消耗会更高。", [shiftChances.value.up, shiftChances.value.down]),
  t("置换灵珠只重新分配各未锁定词条的等级，词条类型和各等级本身不变，只是换个词条来对应。单用置换按「其它词条达标条数」算，把别处达标的等级换到目标词条上；和重洗配合时，先洗到出目标且至少一条达标，再把达标的等级换到目标词条上。"),
  t("符石威力：腰带按百分比提升已装备符石上的所有词条，游戏里符石上显示的数值不含符石威力。选一条腰带（可带强化）后，这里的词条数值就是实际生效的数值。"),
  t("词条池里保留着的其它词条按普通词条估算，实际命中率会略高一点。"),
  t("折合金币：各物品买价（无卖单时按材料成本估算）× 平均消耗；有物品无法定价时显示「—」。")
])

function compute() {
  // 游戏数据 / 行情未就绪时跳过，等 watcher 触发
  if (!available.value || !gameStore.marketData || !activeTarget.value) {
    result.value = null
    return
  }
  try {
    result.value = estimateTalismanTargetApi({
      typeHrid: activeType.value,
      targetHrid: activeTarget.value,
      minGrade: minGrade.value,
      unlockedCount: activeUnlocked.value,
      lockedOther: lockedOther.value,
      currentGrade: currentGrade.value,
      othersAtGrade: activeOthers.value
    })
  } catch (e) {
    console.error(e)
    ElMessage.error(t("计算失败，请打开控制台查看错误"))
  }
}

// 进页面即算；设置变化、市场数据刷新、买卖价侧切换自动重算
watch([activeType, activeTarget, minGrade, activeUnlocked, activeOthers, lockedOther, currentGrade], compute, { immediate: true })
watch(() => gameStore.marketData?.timestamp, compute)
watch(() => [gameStore.buyStatus, gameStore.sellStatus], compute)
</script>

<template>
  <div class="app-container">
    <div class="game-info">
      <GameInfo />
    </div>

    <el-card>
      <template #header>
        <div class="flex items-center justify-between flex-wrap gap-2">
          <span class="font-bold">{{ t('符石计算器') }}</span>
          <a href="https://mwi-talisman-simulator.pages.dev/" target="_blank" rel="noopener noreferrer">{{ t('单步洗练模拟器（第三方）') }}</a>
        </div>
      </template>

      <el-empty v-if="!available" :description="t('当前游戏数据里还没有符石信息，正式服更新上线后会自动出现。')" />
      <template v-else>
        <div class="flex flex-wrap items-center gap-4">
          <div class="flex items-center flex-wrap gap-2">
            <span>{{ t('符石类型') }}</span>
            <el-radio-group v-model="typeHrid" size="small">
              <el-radio-button v-for="type in types" :key="type.hrid" :label="type.hrid">
                {{ type.hrid.endsWith('/combat') ? t('战斗符石') : t('生活符石') }}
              </el-radio-button>
            </el-radio-group>
          </div>
          <div class="flex items-center gap-2">
            <span>{{ t('目标词条') }}</span>
            <el-select v-model="targetHrid" filterable style="width: 210px">
              <el-option v-for="modifier in modifiers" :key="modifier.hrid" :value="modifier.hrid" :label="modifierName(modifier)" />
            </el-select>
          </div>
          <div class="flex items-center gap-2">
            <span>{{ t('最低等级') }}</span>
            <el-select v-model="minGrade" style="width: 90px">
              <el-option v-for="grade in grades" :key="grade" :value="grade" :label="`G${grade}`" />
            </el-select>
          </div>
          <div class="flex items-center gap-2">
            <span>{{ t('未锁定词条数') }}</span>
            <el-select v-model="unlockedCount" style="width: 90px">
              <el-option v-for="count in unlockedOptions" :key="count" :value="count" :label="String(count)" />
            </el-select>
          </div>
          <el-checkbox v-model="lockedOther" :label="t('已锁定一条其它词条')" />
          <div class="flex items-center gap-2">
            <span>{{ t('目标词条当前等级') }}</span>
            <el-select v-model="currentGrade" style="width: 90px">
              <el-option v-for="grade in grades" :key="grade" :value="grade" :label="`G${grade}`" />
            </el-select>
          </div>
          <div v-if="othersOptions.length" class="flex items-center gap-2">
            <span>{{ t('其它词条达标条数') }}</span>
            <el-select v-model="othersAtGrade" style="width: 90px">
              <el-option v-for="count in othersOptions" :key="count" :value="count" :label="String(count)" />
            </el-select>
          </div>
          <div v-if="belts.length" class="flex items-center gap-2">
            <span>{{ t('腰带') }}</span>
            <el-select v-model="beltHrid" style="width: 250px">
              <el-option :value="NO_BELT" :label="t('不选腰带')" />
              <el-option v-for="belt in belts" :key="belt.hrid" :value="belt.hrid" :label="`${itemName(belt.hrid)} +${Format.percent(getTalismanPowerOf(belt, beltEnhance))}`" />
            </el-select>
            <el-select v-if="activeBelt" v-model="beltEnhance" style="width: 90px">
              <el-option v-for="level in enhanceLevels" :key="level" :value="level" :label="`+${level}`" />
            </el-select>
          </div>
          <PriceStatusSelect @change="onPriceStatusChange" />
        </div>

        <div v-if="result" class="font-size-13px" style="margin-top: 12px; line-height: 1.8">
          <span class="flex items-center flex-wrap gap-2">
            <ItemIcon hrid="/items/basic_talisman_core" :width="18" :height="18" />
            <span class="font-bold">{{ modifierName(result.target) }}</span>
            <el-tag v-if="isSpecialModifier(result.target)" size="small" type="warning">
              ✦ {{ t('特殊词条') }}
            </el-tag>
            <span>{{ t('权重') }} {{ result.targetWeight }}</span>
            <span>{{ t('单次命中率') }} {{ fmtChance(result.targetChance) }}</span>
          </span>
          <span class="color-gray-500">
            {{ t('词条数值') }}：
            <span v-for="(grade, index) in grades" :key="grade">G{{ grade }} {{ fmtValue(result.target, index) }}{{ index < grades.length - 1 ? ' · ' : '' }}</span>
            <span v-if="beltPower > 0">{{ t('已计入 {0} 的符石威力 +{1}', [beltLabel, Format.percent(beltPower)]) }}</span>
          </span>
        </div>

        <div class="font-size-12px color-gray-500" style="line-height: 2; margin-top: 8px">
          <div class="font-bold">
            {{ t('名词说明') }}
          </div>
          <div v-for="line in legendLines" :key="line">
            · {{ line }}
          </div>
        </div>
      </template>
    </el-card>

    <el-card v-if="result" class="mt-4">
      <el-table :data="result.rows" size="small">
        <el-table-column :label="t('方式')" min-width="210">
          <template #default="{ row }">
            <span class="flex items-center gap-1">
              <ItemIcon v-if="row.orbHrid" :hrid="row.orbHrid" :width="20" :height="20" />
              <ItemIcon v-if="row.exchangeOrbHrid" :hrid="row.exchangeOrbHrid" :width="20" :height="20" />
              <ItemIcon v-if="!row.orbHrid" hrid="/items/basic_talisman_core" :width="20" :height="20" />
              <span>
                <div :class="{ 'font-bold': row.key === bestKey }">
                  {{ rowLabel(row) }}
                  <el-tag v-if="row.key === bestKey" size="small" type="success">
                    {{ t('最省') }}
                  </el-tag>
                </div>
                <div class="font-size-12px color-gray-500">
                  {{ row.infeasible ? infeasibleText(row) : rowHint(row) }}
                </div>
              </span>
            </span>
          </template>
        </el-table-column>
        <el-table-column :label="t('掷几条')" align="center" width="75">
          <template #default="{ row }">
            {{ row.lines }}
          </template>
        </el-table-column>
        <el-table-column :label="t('等级上限')" align="center" width="85">
          <template #default="{ row }">
            {{ row.gradeCap > 0 ? `G${row.gradeCap}` : t('等级不变') }}
          </template>
        </el-table-column>
        <el-table-column :label="t('单次命中率')" align="right" width="110">
          <template #default="{ row }">
            {{ row.infeasible ? '—' : fmtChance(row.chance) }}
          </template>
        </el-table-column>
        <el-table-column :label="t('平均次数')" align="right" width="100">
          <template #default="{ row }">
            {{ row.expectedRolls >= 0 ? Format.number(row.expectedRolls, 2) : '—' }}
          </template>
        </el-table-column>
        <el-table-column :label="t('平均消耗')" min-width="230">
          <template #default="{ row }">
            <span v-if="row.expected.length" class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span v-for="item in row.expected" :key="item.itemHrid" class="flex items-center gap-1">
                <el-tooltip placement="top" effect="light" :content="`${itemName(item.itemHrid)} ${item.unitPrice > 0 ? Format.price(item.unitPrice) : '—'}`">
                  <span class="flex items-center gap-1">
                    <ItemIcon :hrid="item.itemHrid" :width="20" :height="20" />
                    {{ Format.number(item.count, 2) }}
                  </span>
                </el-tooltip>
              </span>
            </span>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('折合金币')" align="right" width="130">
          <template #default="{ row }">
            <span v-if="row.coin >= 0" :class="{ 'font-bold color-green': row.key === bestKey }">{{ Format.price(row.coin) }}</span>
            <el-tooltip v-else-if="!row.infeasible" placement="top" effect="light" :content="t('有物品无法定价')">
              <span>—</span>
            </el-tooltip>
            <span v-else>—</span>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card v-if="available" class="mt-4">
      <template #header>
        <span class="font-bold">{{ t('等级概率') }}</span>
      </template>
      <el-table :data="rollSources" size="small">
        <el-table-column :label="t('抽取来源')" min-width="230">
          <template #default="{ row }">
            <span v-if="row.isCreate" class="flex items-center gap-1">
              <ItemIcon hrid="/items/basic_talisman_core" :width="20" :height="20" />
              {{ t('制作 / 加词条') }}
            </span>
            <span v-else class="flex items-center gap-1">
              <span v-for="hrid in row.itemHrids" :key="hrid" class="flex items-center gap-1">
                <ItemIcon :hrid="hrid" :width="20" :height="20" />
                {{ itemName(hrid) }}
              </span>
            </span>
          </template>
        </el-table-column>
        <el-table-column v-for="grade in grades" :key="grade" :label="`G${grade}`" align="right" width="90">
          <template #default="{ row }">
            {{ row.gradeCap >= grade ? fmtChance(gradeChances(row.gradeCap)[grade - 1]) : '—' }}
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card v-if="available" class="mt-4">
      <template #header>
        <div class="flex items-center justify-between flex-wrap gap-2">
          <span class="font-bold">{{ t('词条库') }}</span>
          <div class="flex items-center gap-3">
            <span class="font-size-12px color-gray-500">{{ t('点击词条行即可设为目标') }}</span>
            <el-input v-model="keyword" size="small" clearable :placeholder="t('搜索词条')" style="width: 180px" />
          </div>
        </div>
      </template>
      <el-table
        class="modifier-table"
        :data="filteredModifiers"
        size="small"
        max-height="520"
        :row-class-name="({ row }) => (row.hrid === activeTarget ? 'is-target' : '')"
        @row-click="(row: TalismanModifierDetail) => (targetHrid = row.hrid)"
      >
        <el-table-column :label="t('词条')" min-width="200">
          <template #default="{ row }">
            <span class="flex items-center gap-1">
              <span class="font-bold">{{ modifierName(row) }}</span>
              <el-tag v-if="isSpecialModifier(row)" size="small" type="warning">
                ✦ {{ t('特殊词条') }}
              </el-tag>
            </span>
          </template>
        </el-table-column>
        <el-table-column :label="t('分组')" align="center" width="100">
          <template #default="{ row }">
            {{ groupName(row) }}
          </template>
        </el-table-column>
        <el-table-column :label="t('权重')" align="right" width="70">
          <template #default="{ row }">
            {{ row.weight }}
          </template>
        </el-table-column>
        <el-table-column :label="t('单次命中率')" align="right" width="110">
          <template #default="{ row }">
            {{ poolWeight > 0 ? fmtChance(row.weight / poolWeight) : '—' }}
          </template>
        </el-table-column>
        <el-table-column v-for="(grade, index) in grades" :key="grade" :label="`G${grade}`" align="right" width="85">
          <template #default="{ row }">
            {{ fmtValue(row, index) }}
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<style lang="scss" scoped>
.modifier-table {
  :deep(.el-table__row) {
    cursor: pointer;
  }

  :deep(.is-target) {
    background-color: var(--el-color-primary-light-9);
  }
}
</style>
