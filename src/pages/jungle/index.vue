<script lang="ts" setup>
import type Calculator from "@/calculator"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import { usePagination } from "@@/composables/usePagination"
import { ArrowDown, Close, Edit, Plus, Search, Setting } from "@element-plus/icons-vue"
import { ElMessage, ElMessageBox, type FormInstance, type Sort, ClickOutside as vClickOutside } from "element-plus"
import { cloneDeep, debounce } from "lodash-es"
import { useRouter } from "vue-router"

import { getVolWindow, normalizeVolHours, VOLUME_WINDOW_PRESETS } from "@/common/apis/game"
import { getDataApi as getJungleDataApi } from "@/common/apis/jungle"
import { getDataApi as getSuperJungleDataApi } from "@/common/apis/jungle/junglest"
import { isDefaultEnhancingConfigActive } from "@/common/apis/player"
import { useMemory } from "@/common/composables/useMemory"
import { usePriceStatus } from "@/common/composables/usePriceStatus"
import * as Format from "@/common/utils/format"
import { useGameStore } from "@/pinia/stores/game"
import { usePlayerStore } from "@/pinia/stores/player"
import { usePriceStore } from "@/pinia/stores/price"
import ActionConfig from "../dashboard/components/ActionConfig.vue"
import ActionDetail from "../dashboard/components/ActionDetail.vue"
import ActionPrice from "../dashboard/components/ActionPrice.vue"
import ColumnSettings from "../dashboard/components/ColumnSettings.vue"
import GameInfo from "../dashboard/components/GameInfo.vue"
import ManualPriceCard from "../dashboard/components/ManualPriceCard.vue"
import PriceStatusSelect from "../dashboard/components/PriceStatusSelect.vue"

// #region 查
const { paginationData: paginationDataLD, handleCurrentChange: handleCurrentChangeLD, handleSizeChange: handleSizeChangeLD } = usePagination({}, "jungle-leaderboard-pagination")
const leaderboardData = ref<Calculator[]>([])
// 预设对比 (N-way)
const isComparing = ref(false)
const showCompareSelector = ref(false)
const comparePresets = ref<number[]>([0, 1])
const compareDataSets = ref<Record<string, Calculator>[]>([])
const compareNames = ref<string[]>([])
const COMPARE_TYPES = ["primary", "warning", "success", "danger", "info"] as const
const compareIdxA = ref(0)
// 对比捕获进行中：暂停分页监听器触发的常规刷新，避免与全量捕获并发重复计算
const isCapturing = ref(false)
const compareSelectorRef = ref<HTMLElement>()

function onCompareSelectorClickOutside(e: MouseEvent) {
  if (compareSelectorRef.value && !compareSelectorRef.value.contains(e.target as Node)) {
    const target = e.target as HTMLElement
    if (target.closest(".el-popper") || target.closest(".el-dropdown-menu")) return
    if (showCompareSelector.value) showCompareSelector.value = false
  }
}

watch(showCompareSelector, (val) => {
  if (val) {
    setTimeout(() => document.addEventListener("click", onCompareSelectorClickOutside), 0)
  } else {
    document.removeEventListener("click", onCompareSelectorClickOutside)
  }
})

const ldSearchFormRef = ref<FormInstance | null>(null)
const dataSource = useMemory("jungle-data-source", { type: "jungle" })
// 成交量窗口（小时）：与首页、超级强化计算共用同一个设置，下拉里也可以直接输入数字
const volumeHoursRaw = useMemory("volume-window-hours", 1)
const volumeHours = computed(() => normalizeVolHours(volumeHoursRaw.value))
// 输入的数超出 1–24（小时快照只保留最近 25 条）或不是数时，收回合法范围
watch(volumeHoursRaw, (value) => {
  if (value !== volumeHours.value) volumeHoursRaw.value = volumeHours.value
})

// 列设置：勾选显隐 + 拖拽排序（与首页/炼金同款）
const jgColumnVisible = useMemory("jg-column-visible", {
  action: true,
  profitPH: true,
  expPH: true,
  costPH: true,
  risk: true,
  profitRate: true,
  profitPP: true,
  sellPrice: true,
  vol: true,
  expTime: true,
  toEnhancer: true,
  detail: true
} as Record<string, boolean>)
const jgColumnOrder = useMemory("jg-column-order", [
  "action",
  "profitPH",
  "expPH",
  "costPH",
  "risk",
  "profitRate",
  "profitPP",
  "sellPrice",
  "vol",
  "expTime",
  "toEnhancer",
  "detail"
])

const ldSearchData = useMemory("jungle-leaderboard-search-data", {
  name: "",
  project: "",
  profitRate: "",
  maxLevel: 20,
  minLevel: 1,
  minOriginLevel: undefined,
  maxOriginLevel: undefined,
  banEquipment: false,
  banCharm: false,
  onlySkillingEquipment: false,
  onlyCombatEquipment: false,
  onlySkillingTool: false,
  onlySkillingGear: false,
  maxItemLevel: undefined,
  minSellPrice: undefined,
  maxSellPrice: undefined,
  noEscape: false,
  bestManufacture: false,
  exactLevelValues: [5, 7, 10, 12, 15],
  exactLevelActive: [false, false, false, false, false]
})

const loadingLD = ref(false)

// 防抖处理
const getLeaderboardData = debounce(() => {
  loadingLD.value = true

  const dataApi = dataSource.value.type === "junglest" ? getSuperJungleDataApi : getJungleDataApi
  dataApi({
    currentPage: paginationDataLD.currentPage,
    size: paginationDataLD.pageSize,
    ...ldSearchData.value,
    sort: sortLD.value
  }).then((data) => {
    // 对比模式下总数由并集行数管理，避免被普通刷新覆盖
    if (!isComparing.value) paginationDataLD.total = data.total
    leaderboardData.value = data.list
  }).catch((e) => {
    console.error(e)
    leaderboardData.value = []
  }).finally(() => {
    loadingLD.value = false
  })
}, 300)
const exactEditMode = ref(false)

// 迁移旧版精确等级数据到新的默认按钮组
if (
  !Array.isArray(ldSearchData.value.exactLevelValues)
  || ldSearchData.value.exactLevelValues.length < 2
  || ldSearchData.value.exactLevelValues.every((v: any) => v === null || v === undefined)
) {
  ldSearchData.value.exactLevelValues = [5, 7, 10, 12, 15]
  ldSearchData.value.exactLevelActive = [false, false, false, false, false]
}

function toggleExactEdit() {
  exactEditMode.value = !exactEditMode.value
}

function addExactLevel() {
  ldSearchData.value.exactLevelValues.push(1)
  ldSearchData.value.exactLevelActive.push(false)
}

function removeExactLevel(idx: number) {
  ldSearchData.value.exactLevelValues.splice(idx, 1)
  ldSearchData.value.exactLevelActive.splice(idx, 1)
  handleSearchLD()
}

function exitExactEdit() {
  if (exactEditMode.value) {
    exactEditMode.value = false
    // 退出编辑时按等级从小到大排序（values 与 active 保持对应）
    const d = ldSearchData.value
    const pairs = d.exactLevelValues.map((v: any, i: number) => ({ v, a: d.exactLevelActive[i] }))
    pairs.sort((x: any, y: any) => (Number(x.v) || 0) - (Number(y.v) || 0))
    d.exactLevelValues = pairs.map((p: any) => p.v)
    d.exactLevelActive = pairs.map((p: any) => p.a)
    handleSearchLD()
  }
}

function toggleExactLevel(idx: number) {
  if (exactEditMode.value) return
  const d = ldSearchData.value
  const v = d.exactLevelValues[idx]
  if (v === null || v === undefined || v === ("" as any)) return
  d.exactLevelActive[idx] = !d.exactLevelActive[idx]
  handleSearchLD()
}

function handleEnhanceLevelChange(source: "min" | "max") {
  const d = ldSearchData.value
  const min = d.minLevel
  const max = d.maxLevel
  if (min != null && max != null && min > max) {
    if (source === "min") {
      d.maxLevel = min
    } else {
      d.minLevel = max
    }
  }
  handleSearchLD()
}

function handleSearchLD() {
  paginationDataLD.currentPage === 1 ? getLeaderboardData() : (paginationDataLD.currentPage = 1)
}

function handleDataSourceChange() {
  if (dataSource.value.type === "junglest") {
    ldSearchData.value.project = ""
  }
  handleSearchLD()
}

const manualPriceMemoryKey = computed(() => (
  dataSource.value.type === "junglest" ? "junglest" : "jungle"
))

function getEquipmentFilterMode() {
  if (ldSearchData.value.onlySkillingEquipment) return "skilling"
  if (ldSearchData.value.onlyCombatEquipment) return "combat"
  return "all"
}

function getSkillingSubFilterMode() {
  if (ldSearchData.value.onlySkillingTool) return "tool"
  if (ldSearchData.value.onlySkillingGear) return "gear"
  return "all"
}

function handleEquipmentFilterModeChange(value: string | number | boolean | undefined) {
  const mode = String(value)
  ldSearchData.value.onlySkillingEquipment = mode === "skilling"
  ldSearchData.value.onlyCombatEquipment = mode === "combat"
  if (mode !== "skilling") {
    ldSearchData.value.onlySkillingTool = false
    ldSearchData.value.onlySkillingGear = false
  }
  handleSearchLD()
}

function handleSkillingSubFilterModeChange(value: string | number | boolean | undefined) {
  const mode = String(value)
  ldSearchData.value.onlySkillingTool = mode === "tool"
  ldSearchData.value.onlySkillingGear = mode === "gear"
  handleSearchLD()
}

const sortLD: Ref<Sort | undefined> = ref()
function handleSortLD(sort: Sort) {
  sortLD.value = sort
  getLeaderboardData()
}

// 监听分页参数的变化
watch([
  () => paginationDataLD.currentPage,
  () => paginationDataLD.pageSize,
  () => useGameStore().marketData,
  () => usePlayerStore().config,
  () => useGameStore().buyStatus,
  () => useGameStore().sellStatus

], () => {
  // 对比模式下主表格用并集数据，切预设/参数变化不再触发无用的重算
  if (!isCapturing.value && !isComparing.value) getLeaderboardData()
}, { immediate: true })

// #endregion

// #region deepWatch

watch(() => usePriceStore(), () => {
  getLeaderboardData()
}, { deep: true })
// #endregion

function addCompareSlot() {
  const ps = usePlayerStore()
  const next = comparePresets.value.length
  comparePresets.value.push(next < ps.presets.length ? next : 0)
}

function removeCompareSlot(index: number) {
  if (comparePresets.value.length <= 2) return
  comparePresets.value.splice(index, 1)
}

async function startNCompare() {
  const ps = usePlayerStore()
  if (comparePresets.value.length < 2) {
    ElMessage.warning(t("请选择至少2个预设进行对比"))
    return
  }
  if (comparePresets.value.some(i => !ps.presets[i])) {
    ElMessage.warning(t("预设不存在，请先保存预设后再对比"))
    return
  }

  compareNames.value = comparePresets.value.map(i => ps.presets[i]?.name || `预设${i}`)
  compareIdxA.value = ps.presetIndex
  compareDataSets.value = []

  const unique = [...new Set(comparePresets.value)]
  isCapturing.value = true
  loadingLD.value = true
  try {
    for (const pidx of unique) {
      // 每个预设直接全量拉取（绕过分页），保证对比列数据齐全
      ps.switchTo(pidx)
      const dataApi = dataSource.value.type === "junglest" ? getSuperJungleDataApi : getJungleDataApi
      const data = await dataApi({
        currentPage: 1,
        size: 999999,
        ...ldSearchData.value,
        sort: sortLD.value
      })
      const map: Record<string, Calculator> = {}
      for (const item of data.list) map[item.key] = item
      compareDataSets.value.push(map)
    }
  } catch (e) {
    console.error(e)
    ElMessage.error(t("计算失败或结果为空，请打开控制台查看错误"))
  } finally {
    isCapturing.value = false
    loadingLD.value = false
  }

  if (compareDataSets.value.length === 0) {
    usePlayerStore().switchTo(compareIdxA.value)
    getLeaderboardData()
    return
  }

  // 选择器里可能重复选同一预设：展开成与 comparePresets 一一对应的数据集
  compareDataSets.value = comparePresets.value.map((pidx) => {
    const idx = unique.indexOf(pidx)
    return compareDataSets.value[idx >= 0 ? idx : 0]
  })

  // 对比行 = 各预设数据的并集，总数用于分页
  const unionKeys = new Set<string>()
  for (const ds of compareDataSets.value) {
    for (const key of Object.keys(ds)) unionKeys.add(key)
  }
  paginationDataLD.currentPage = 1
  paginationDataLD.total = unionKeys.size
  isComparing.value = true

  // 切回原预设；对比模式表格用并集数据，无需重算原预设（退出对比时会重新拉取）
  usePlayerStore().switchTo(compareIdxA.value)
}

function exitCompare() {
  isComparing.value = false
  compareDataSets.value = []
  getLeaderboardData()
}

const compareUnionRows = computed<any[]>(() => {
  if (!isComparing.value || compareDataSets.value.length === 0) return []
  const rows: any[] = []
  const seen = new Set<string>()
  for (const ds of compareDataSets.value) {
    for (const item of Object.values(ds)) {
      if (seen.has(item.key)) continue
      seen.add(item.key)
      // 必须直接用 Calculator 实例做行：{...item} 展开会丢原型 getter（key/calculatorList 等）
      ;(item as any)._compareData = [] as (Calculator | null)[]
      rows.push(item)
    }
  }
  for (const row of rows) {
    for (const ds of compareDataSets.value) row._compareData.push(ds[row.key] || null)
  }
  return rows
})

const displayLeaderboardData = computed(() => {
  if (!isComparing.value || compareUnionRows.value.length === 0) return leaderboardData.value
  const { currentPage, pageSize } = paginationDataLD
  return compareUnionRows.value.slice((currentPage - 1) * pageSize, currentPage * pageSize)
})

// 对比模式：当前预设相对第一个预设的每小时利润变化百分比（基准无效或自身时返回 null）
function compareDeltaOf(row: any, ci: number): { text: string, positive: boolean } | null {
  if (ci === 0) return null
  const base = row._compareData?.[0]?.result?.profitPH
  const cur = row._compareData?.[ci]?.result?.profitPH
  if (!base || base <= 0 || !cur) return null
  const pct = ((cur - base) / base) * 100
  return { text: `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`, positive: pct >= 0 }
}

const currentRow = ref<Calculator>()
const detailVisible = ref<boolean>(false)
async function showDetail(row: Calculator) {
  currentRow.value = cloneDeep(row)
  detailVisible.value = true
}

const priceVisible = ref<boolean>(false)
const currentPriceRow = ref<Calculator>()
function setPrice(row: Calculator) {
  const activated = usePriceStore().activated
  if (!activated) {
    ElMessageBox.confirm(t("是否确定开启自定义价格？"), t("需先开启自定义价格"), {
      confirmButtonText: t("确定"),
      cancelButtonText: t("取消"),
      closeOnClickModal: true
    }).then(() => {
      usePriceStore().setActivated(true)
    })
    return
  }
  currentPriceRow.value = cloneDeep(row)
  priceVisible.value = true
}

const { t } = useI18n()

const router = useRouter()

function getEnhanceLevelOfRow(row: any): number | undefined {
  const raw = row?.calculator?.enhanceLevel ?? row?.enhanceLevel
  const level = Math.floor(Number(raw))
  if (!Number.isFinite(level)) return undefined
  if (level < 1 || level > 20) return undefined
  return level
}

function goToEnhancer(row: any) {
  const hrid = row?.hrid
  if (!hrid) return
  const enhanceLevel = getEnhanceLevelOfRow(row)
  router.push({
    path: "/enhancer",
    query: {
      hrid,
      enhanceLevel: enhanceLevel !== undefined ? String(enhanceLevel) : undefined
    }
  })
}

// 列名、筛选项都跟着窗口变：成交量(6h) 这样。列设置面板拿到的也是这个名字
// （面板会对它再调一次 t()，查不到就原样返回）
const volumeLabel = computed(() => t("成交量({0}h)", [volumeHours.value]))

function formatVolume1h(row: any) {
  const hrid = row?.hrid
  const level = row?.calculator?.enhanceLevel ?? 0
  return Format.volWindow(getVolWindow(hrid, level, volumeHours.value))
}

function formatExpectedTime(row: any) {
  const products = row?.productListWithPrice
  if (!Array.isArray(products) || products.length === 0) return "-"

  const targetLevel = getEnhanceLevelOfRow(row) ?? 0
  const targetProduct = products.find((item: any) => (
    item?.hrid === row?.hrid && (item?.level ?? 0) === targetLevel
  )) ?? products[0]

  const countPH = Number(targetProduct?.countPH)
  if (!Number.isFinite(countPH) || countPH <= 0) return "-"

  const seconds = 3600 / countPH
  return Format.costTime(seconds * 1000000000)
}

const onPriceStatusChange = usePriceStatus("jungle-price-status")

// 玩家反馈「显示的强化属性不是本人的」：配置仍是默认预设时提醒，不静默。
// isDefaultEnhancingConfigActive 读的是模块级配置，Vue 追踪不到——
// 显式读一次 store 配置建立响应式依赖，预设加载/切换后才会重算
const showDefaultConfigWarning = computed(() => {
  void usePlayerStore().config
  return isDefaultEnhancingConfigActive()
})

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

const projectFilterOptions = computed(() => [
  {
    label: t("强化"),
    value: `^${escapeRegExp(t("强化"))}\\+`
  },
  {
    label: `${t("缝纫")}${t("强化")}`,
    value: escapeRegExp(t("裁缝"))
  },
  {
    label: `${t("制作")}${t("强化")}`,
    value: escapeRegExp(t("制造"))
  },
  {
    label: `${t("锻造")}${t("强化")}`,
    value: escapeRegExp(t("锻造"))
  }
])

const isSuperJungle = computed(() => dataSource.value.type === "junglest")
</script>

<template>
  <div class="app-container">
    <div class="game-info">
      <GameInfo />
      <div>
        <ActionConfig :show-compare="true" :actions="['enhancing', 'cheesesmithing', 'crafting', 'tailoring']" :equipments="['off_hand', 'hands', 'neck', 'earrings', 'ring', 'pouch']" @toggle-compare="!isComparing && (showCompareSelector = !showCompareSelector)" />
      </div>
      <PriceStatusSelect
        @change="onPriceStatusChange"
      />
      <div>
        {{ t('打野爽！') }}
      </div>
      <div>
        <el-radio-group v-model="dataSource.type" @change="handleDataSourceChange" size="small" class="filter-segment">
          <el-radio-button label="jungle">
            {{ t('打野工具') }}
          </el-radio-button>
          <el-radio-button label="junglest">
            {{ t('超级打野工具') }}
          </el-radio-button>
        </el-radio-group>
      </div>
    </div>
    <el-alert
      v-if="showDefaultConfigWarning"
      type="warning"
      :closable="true"
      class="mb-2"
      :title="t('强化专业未配置本人数据：当前按默认预设计算（工具+10/等级100/房屋4/默认特殊装备），显示的强化属性不是你的。请到首页「一键导入」。')"
    />
    <el-row :gutter="20" class="row">
      <el-col :xs="24" :sm="24" :md="24" :lg="24" :xl="16">
        <el-card>
          <template #header>
            <el-form class="rank-card" ref="ldSearchFormRef" :inline="true" :model="ldSearchData">
              <div class="title">
                {{ t('利润排行') }}
              </div>
              <el-form-item prop="name" :label="t('物品')">
                <el-input style="width:100px" v-model="ldSearchData.name" :placeholder="t('请输入')" clearable @input="handleSearchLD" />
              </el-form-item>

              <el-form-item v-if="!isSuperJungle" prop="project" :label="t('动作')">
                <el-select style="width: 130px" v-model="ldSearchData.project" clearable @change="handleSearchLD">
                  <el-option
                    v-for="option in projectFilterOptions"
                    :key="option.value"
                    :label="option.label"
                    :value="option.value"
                  />
                </el-select>
              </el-form-item>

              <el-form-item :label="t('目标等级从')">
                <el-input-number style="width:80px" :min="1" :max="ldSearchData.maxLevel || 20" v-model="ldSearchData.minLevel" placeholder="1" clearable @change="handleEnhanceLevelChange('min')" controls-position="right" />&nbsp;{{ t('到') }}&nbsp;
                <el-input-number style="width:80px" :min="ldSearchData.minLevel || 1" :max="20" v-model="ldSearchData.maxLevel" placeholder="20" clearable @change="handleEnhanceLevelChange('max')" controls-position="right" />
              </el-form-item>

              <el-form-item :label="t('精确等级')">
                <span class="exact-level-box" v-click-outside="exitExactEdit">
                  <template v-if="!exactEditMode">
                    <el-button
                      v-for="(v, idx) in ldSearchData.exactLevelValues"
                      :key="idx"
                      size="small"
                      class="exact-level-btn"
                      :class="{ 'is-active': ldSearchData.exactLevelActive[idx] }"
                      @click="toggleExactLevel(idx)"
                    >{{ v }}</el-button>
                  </template>
                  <template v-else>
                    <span
                      v-for="(v, idx) in ldSearchData.exactLevelValues"
                      :key="idx"
                      class="exact-level-edit-wrap"
                    >
                      <el-input-number
                        class="exact-level-edit"
                        style="width:52px;"
                        :min="1" :max="20"
                        v-model="ldSearchData.exactLevelValues[idx]"
                        :controls="false"
                      />
                      <span class="exact-del-badge" @click="removeExactLevel(idx)">
                        <el-icon><Close /></el-icon>
                      </span>
                    </span>
                    <el-button size="small" :icon="Plus" plain class="exact-add-btn" @click="addExactLevel" />
                  </template>
                  <el-icon class="exact-gear" @click="toggleExactEdit"><Setting /></el-icon>
                </span>
              </el-form-item>

              <el-form-item v-if="isSuperJungle" :label="t('起始等级从')">
                <el-input-number style="width:80px" :min="1" :max="20" v-model="ldSearchData.minOriginLevel" placeholder="1" clearable @change="handleSearchLD" controls-position="right" />&nbsp;{{ t('到') }}&nbsp;
                <el-input-number style="width:80px" :min="1" :max="20" v-model="ldSearchData.maxOriginLevel" placeholder="20" clearable @change="handleSearchLD" controls-position="right" />
              </el-form-item>

              <el-form-item :label="`${t('售价')} ≥`">
                <el-input-number style="width:80px" v-model="ldSearchData.minSellPrice" placeholder="0" clearable @change="handleSearchLD" :controls="false" />&nbsp;M
              </el-form-item>

              <el-form-item :label="`${t('售价')} ≤`">
                <el-input-number style="width:80px" v-model="ldSearchData.maxSellPrice" placeholder="" clearable @change="handleSearchLD" :controls="false" />&nbsp;M
              </el-form-item>

              <div style="display:flex; flex-wrap:nowrap; align-items:baseline;">
                <el-form-item :label="`${t('物品等级')} ≥`">
                  <el-input-number style="width:80px" v-model="ldSearchData.minItemLevel" placeholder="0" clearable @change="handleSearchLD" :controls="false" />
                </el-form-item>
                <el-form-item :label="`${t('物品等级')} ≤`">
                  <el-input-number style="width:80px" v-model="ldSearchData.maxItemLevel" placeholder="" clearable @change="handleSearchLD" :controls="false" />
                </el-form-item>
                <el-form-item :label="`${t('风险')} ≤`">
                  <el-input-number style="width:80px" v-model="ldSearchData.maxRisk" clearable @change="handleSearchLD" :controls="false" />
                </el-form-item>
                <el-form-item :label="t('成交量窗口')">
                  <el-select v-model="volumeHoursRaw" filterable allow-create default-first-option style="width: 96px">
                    <el-option v-for="hours in VOLUME_WINDOW_PRESETS" :key="hours" :value="hours" :label="`${hours}h`" />
                  </el-select>
                </el-form-item>
              </div>

              <el-form-item v-if="!isSuperJungle">
                <el-checkbox v-model="ldSearchData.bestManufacture" @change="handleSearchLD">
                  {{ t('最佳制作方案') }}
                </el-checkbox>
              </el-form-item>

              <el-form-item v-if="isSuperJungle">
                <el-tooltip :content="t('不逃逸：失败跌级后不停止，一路强化到目标等级（默认关闭=自动选最优逃逸等级）')" placement="top">
                  <el-checkbox v-model="ldSearchData.noEscape" @change="handleSearchLD">
                    {{ t('不逃逸') }}
                  </el-checkbox>
                </el-tooltip>
              </el-form-item>

              <el-form-item>
                <el-checkbox v-model="ldSearchData.banCharm" @change="handleSearchLD">
                  {{ t('排除护符') }}
                </el-checkbox>
              </el-form-item>

              <el-form-item :label="t('装备筛选')">
                <el-radio-group
                  :model-value="getEquipmentFilterMode()"
                  @change="handleEquipmentFilterModeChange"
                  size="small"
                  class="filter-segment"
                >
                  <el-radio-button label="all">
                    {{ t('全部') }}
                  </el-radio-button>
                  <el-radio-button label="skilling">
                    {{ t('只看生活装备') }}
                  </el-radio-button>
                  <el-radio-button label="combat">
                    {{ t('只看战斗装备') }}
                  </el-radio-button>
                </el-radio-group>
              </el-form-item>

              <el-form-item v-if="ldSearchData.onlySkillingEquipment" :label="t('生活细分')">
                <el-radio-group
                  :model-value="getSkillingSubFilterMode()"
                  @change="handleSkillingSubFilterModeChange"
                  size="small"
                  class="filter-segment"
                >
                  <el-radio-button label="all">
                    {{ t('全部') }}
                  </el-radio-button>
                  <el-radio-button label="tool">
                    {{ t('只看工具') }}
                  </el-radio-button>
                  <el-radio-button label="gear">
                    {{ t('只看装备') }}
                  </el-radio-button>
                </el-radio-group>
              </el-form-item>
            </el-form>
          </template>
          <template #default>
            <!-- 数据表格 -->            <!-- N-way 对比选择器 -->
            <div
              v-if="showCompareSelector || isComparing"
              ref="compareSelectorRef"
              style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;padding:10px 16px;border:1px solid var(--el-border-color);border-radius:4px"
            >
              <template v-for="(pidx, si) in comparePresets" :key="si">
                <span v-if="si > 0" style="font-weight:bold;color:var(--el-text-color-secondary)">vs</span>
                <el-dropdown trigger="click" @command="(i: number) => comparePresets[si] = i">
                  <el-button size="small" :type="COMPARE_TYPES[si % 5]" plain style="min-width:80px;text-align:center">
                    {{ usePlayerStore().presets[pidx]?.name || `预设${pidx}` }}
                    <el-icon class="el-icon--right">
                      <ArrowDown />
                    </el-icon>
                  </el-button>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item
                        v-for="(p, i) in usePlayerStore().presets"
                        :key="i"
                        :command="i"
                        :class="{ 'is-active': pidx === i }"
                      >
                        {{ p.name || `预设${i}` }}
                      </el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
                <el-button
                  v-if="comparePresets.length > 2"
                  size="small"
                  :icon="Close"
                  circle
                  @click.stop="removeCompareSlot(si)"
                  style="margin-left:-4px"
                />
              </template>
              <el-button size="small" :icon="Plus" circle @click.stop="addCompareSlot" />
              <el-button size="small" type="primary" @click.stop="startNCompare()">
                {{ t("开始对比") }}
              </el-button>
              <el-button size="small" plain @click.stop="exitCompare(); showCompareSelector = false" style="margin-left:auto">
                {{ t("退出对比") }}
              </el-button>
            </div>
            <el-table :data="displayLeaderboardData" v-loading="loadingLD" @sort-change="handleSortLD">
              <el-table-column width="54">
                <template #header>
                  <ColumnSettings
                    :columns="[
                      { key: 'action', label: '动作' },
                      { key: 'profitPH', label: '利润 / h' },
                      { key: 'expPH', label: '经验 / h' },
                      { key: 'costPH', label: '损耗 / h' },
                      { key: 'risk', label: '风险系数' },
                      { key: 'profitRate', label: '利润率' },
                      { key: 'profitPP', label: '利润 / 次' },
                      { key: 'sellPrice', label: '售价' },
                      { key: 'vol', label: volumeLabel },
                      { key: 'expTime', label: '期望耗时' },
                      { key: 'toEnhancer', label: '到强化工具中查看' },
                      { key: 'detail', label: '详情' },
                    ]" :visible="jgColumnVisible" :order="jgColumnOrder"
                  >
                    <template #reference>
                      <el-icon :size="18" style="cursor: pointer" :title="t('列设置')">
                        <Setting />
                      </el-icon>
                    </template>
                  </ColumnSettings>
                </template>
                <template #default="{ row }">
                  <ItemIcon :hrid="row.hrid" />
                </template>
              </el-table-column>
              <el-table-column prop="result.name" :label="t('物品')" />
              <el-table-column min-width="70">
                <template #default="{ row }">
                  <div style="display:flex;">
                    <ItemIcon v-if="row.calculatorList && row.calculatorList[row.calculatorList.length - 1].protectLevel < row.calculatorList[row.calculatorList.length - 1].enhanceLevel" :hrid="row.calculatorList[row.calculatorList.length - 1].protectionItem.hrid" />
                    <ItemIcon v-if=" row.protectLevel < row.enhanceLevel" :hrid="row.protectionItem.hrid" />
                    <ItemIcon v-if="row.catalyst" :hrid="`/items/${row.catalyst}`" />
                  </div>
                  <div v-if="row.calculatorList && row.calculatorList[row.calculatorList.length - 1].protectLevel < row.calculatorList[row.calculatorList.length - 1].enhanceLevel">
                    {{ t('从{0}保护', [row.calculatorList[row.calculatorList.length - 1].protectLevel]) }}
                  </div>

                  <div v-if="row.protectLevel < row.enhanceLevel">
                    {{ t('从{0}保护', [row.protectLevel]) }}
                  </div>
                </template>
              </el-table-column>
              <template v-for="colKey in jgColumnOrder" :key="colKey">
                <el-table-column v-if="colKey === 'action' && jgColumnVisible.action" prop="project" :label="t('动作')" />

                <el-table-column v-if="colKey === 'profitPH' && jgColumnVisible.profitPH" prop="result.profitPH" :label="t('利润 / h')" align="center" min-width="120" sortable="custom" :sort-orders="['ascending', null]">
                  <template #default="{ row }">
                    <span :class="row.hasManualPrice ? 'manual' : ''">
                      <template v-if="isComparing && row._compareData?.length">
                        <template v-for="(cd, ci) in row._compareData" :key="ci">
                          <span v-if="cd">
                            <span v-if="ci > 0"> / </span>
                            <span :style="{ color: ['#409eff', '#e6a23c', '#16ab1b', '#f56c6c', '#909399'][ci % 5] }">{{ cd.result.profitPHFormat }}</span>
                            <span
                              v-if="compareDeltaOf(row, ci)"
                              :style="{ color: compareDeltaOf(row, ci)!.positive ? '#16ab1b' : '#f56c6c', fontSize: '12px' }"
                            >
                              ({{ compareDeltaOf(row, ci)!.text }})
                            </span>
                          </span>
                        </template>
                      </template>
                      <span v-else style="word-break:break-all;display:inline-block;max-width:180px">{{ row.result.profitPHFormat }}</span>&nbsp;
                    </span>
                    <el-link type="primary" :icon="Edit" @click="setPrice(row)">
                      {{ t('自定义') }}
                    </el-link>
                  </template>
                </el-table-column>

                <el-table-column v-if="colKey === 'expPH' && jgColumnVisible.expPH" prop="result.expPH" min-width="120" :label="t('经验 / h')" align="center" sortable="custom" :sort-orders="['descending', 'ascending', null]">
                  <template #default="{ row }">
                    <div style="display: flex; justify-content: center; align-items: center; gap: 5px">
                      <div>{{ row.result.expPHFormat }}</div>
                      <el-tooltip v-if="row.expList?.length > 1" placement="top" effect="light">
                        <template #content>
                          <div v-for="(item, i) in row.expList" :key="i" style="display: flex; gap:10px">
                            <div>
                              {{ t(item.action) }}
                            </div>
                            <div>
                              {{ item.expPHFormat }}
                            </div>
                          </div>
                        </template>
                        <el-icon>
                          <Warning />
                        </el-icon>
                      </el-tooltip>
                    </div>
                  </template>
                </el-table-column>

                <el-table-column v-if="colKey === 'costPH' && jgColumnVisible.costPH" :label="t('损耗 / h')" align="center">
                  <template #default="{ row }">
                    {{ row.result.cost4EnhancePHFormat }}
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'risk' && jgColumnVisible.risk" align="center" min-width="120">
                  <template #header>
                    <div style="display: flex; justify-content: center; align-items: center; gap: 5px">
                      <div>{{ t('风险系数') }}</div>
                      <el-tooltip placement="top" effect="light">
                        <template #content>
                          {{ t('损耗 ÷ 利润') }}
                        </template>
                        <el-icon>
                          <Warning />
                        </el-icon>
                      </el-tooltip>
                    </div>
                  </template>
                  <template #default="{ row }">
                    <!-- 7以上是红色，5以下是绿色 -->
                    <span
                      :class="{
                        error: row.result.risk > 7,
                        success: row.result.risk < 5,
                      }"
                    >
                      {{ row.result.profitPH > 0 ? row.result.riskFormat : '' }}
                    </span>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'profitRate' && jgColumnVisible.profitRate" prop="result.profitRate" align="center" :label="t('利润率')" sortable="custom" :sort-orders="['descending', 'ascending', null]">
                  <template #default="{ row }">
                    <span :class="row.hasManualPrice ? 'manual' : ''">
                      <template v-if="isComparing && row._compareData?.length">
                        <template v-for="(cd, ci) in row._compareData" :key="ci">
                          <span v-if="cd">
                            <span v-if="ci > 0"> / </span>
                            <span :style="{ color: ['#409eff', '#e6a23c', '#16ab1b', '#f56c6c', '#909399'][ci % 5] }">{{ cd.result.profitRateFormat }}</span>
                          </span>
                        </template>
                      </template>
                      <span v-else>{{ row.result.profitRateFormat }}</span>&nbsp;
                    </span>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'profitPP' && jgColumnVisible.profitPP" align="center" min-width="120">
                  <template #header>
                    <div style="display: flex; justify-content: center; align-items: center; gap: 5px">
                      <div>{{ t('利润 / 次') }}</div>
                      <el-tooltip placement="top" effect="light">
                        <template #content>
                          {{ t('单次动作产生的利润。') }}
                          <br>
                          {{ t('#多步动作利润提示') }}
                          <br>
                          {{ t('#多步动作利润举例') }}
                        </template>
                        <el-icon>
                          <Warning />
                        </el-icon>
                      </el-tooltip>
                    </div>
                  </template>
                  <template #default="{ row }">
                    <span :class="row.hasManualPrice ? 'manual' : ''">
                      {{ row.result.profitPPFormat }}&nbsp;
                    </span>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'sellPrice' && jgColumnVisible.sellPrice" :label="t('售价')" align="center">
                  <template #default="{ row }">
                    <span>
                      {{ Format.price(row.calculator.productListWithPrice[0].price) }}
                    </span>
                  </template>
                </el-table-column>

                <el-table-column v-if="colKey === 'vol' && jgColumnVisible.vol" :label="volumeLabel" align="center" min-width="120">
                  <template #default="{ row }">
                    {{ formatVolume1h(row) }}
                  </template>
                </el-table-column>

                <el-table-column v-if="colKey === 'expTime' && jgColumnVisible.expTime" :label="t('期望耗时')" align="center" min-width="110">
                  <template #default="{ row }">
                    {{ formatExpectedTime(row) }}
                  </template>
                </el-table-column>

                <el-table-column v-if="colKey === 'toEnhancer' && jgColumnVisible.toEnhancer" :label="t('到强化工具中查看')" align="center" min-width="140">
                  <template #default="{ row }">
                    <el-link type="primary" @click="goToEnhancer(row)">
                      {{ t('到强化工具中查看') }}
                    </el-link>
                  </template>
                </el-table-column>

                <!-- <el-table-column :label="t('时效')" align="center">
                <template #header>
                  <div style="display: flex; justify-content: center; align-items: center; gap: 5px">
                    <div>{{ t('时效') }}</div>
                    <el-tooltip placement="top" effect="light">
                      <template #content>
                        {{ t('收单市场时间距离现在多久') }}
                      </template>
                      <el-icon>
                        <Warning />
                      </el-icon>
                    </el-tooltip>
                  </div>
                </template>
                <template #default="{ row }">
                  <el-tooltip placement="top" effect="light">
                    <template #content>
                      {{ t('市场时间') }}: {{ new Date(row.calculator.productListWithPrice[0].marketTime * 1000).toLocaleString() }}
                    </template>
                    <span>
                      {{ Format.number((new Date().getTime() - row.calculator.productListWithPrice[0].marketTime * 1000) / (1000 * 60 * 60), 2) }}h
                    </span>
                  </el-tooltip>
                </template>
              </el-table-column> -->
                <el-table-column v-if="colKey === 'detail' && jgColumnVisible.detail" :label="t('详情')" align="center">
                  <template #default="{ row }">
                    <el-link type="primary" :icon="Search" @click="showDetail(row)">
                      {{ t('查看') }}
                    </el-link>
                  </template>
                </el-table-column>
              </template>
            </el-table>
          </template>
          <template #footer>
            <div class="pager-wrapper">
              <el-pagination
                background
                :layout="paginationDataLD.layout"
                :page-sizes="paginationDataLD.pageSizes"
                :total="paginationDataLD.total"
                :page-size="paginationDataLD.pageSize"
                :current-page="paginationDataLD.currentPage"
                @size-change="handleSizeChangeLD"
                @current-change="handleCurrentChangeLD"
              />
            </div>
          </template>
        </el-card>
      </el-col>

      <el-col :xs="24" :sm="24" :md="24" :lg="24" :xl="8">
        <ManualPriceCard :memory-key="manualPriceMemoryKey" />
      </el-col>
    </el-row>
    <ActionDetail v-model="detailVisible" :data="currentRow" />

    <ActionPrice v-model="priceVisible" :data="currentPriceRow" />
  </div>
</template>

<style lang="scss" scoped>
.error {
  color: #f56c6c;
}
.success {
  color: #67c23a;
}
.rank-card {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  .title {
    width: 100%;
    margin-bottom: 12px;
  }
}

.exact-level-box {
  display: inline-flex;
  align-items: center;
  padding: 3px 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background-color: var(--el-fill-color-blank);
}
.exact-level-btn {
  min-width: 36px;
  margin-left: 4px !important;
  padding-left: 6px;
  padding-right: 6px;
}
.exact-level-btn.is-active {
  background-color: #409eff;
  border-color: #409eff;
  color: #fff;
}
.exact-level-btn.is-active:hover {
  background-color: #66b1ff;
  border-color: #66b1ff;
  color: #fff;
}
.exact-level-edit-wrap {
  position: relative;
  display: inline-flex;
  margin-right: 8px;
}
.exact-del-badge {
  position: absolute;
  top: -7px;
  right: -7px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background-color: #f56c6c;
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  z-index: 2;
}
.exact-del-badge .el-icon {
  font-size: 11px;
}
.exact-del-badge:hover {
  background-color: #f78989;
}
.exact-add-btn {
  margin-left: 2px !important;
}
.exact-gear {
  cursor: pointer;
  margin-left: 8px;
  color: #909399;
}
.exact-gear:hover {
  color: #409eff;
}

.calculation-loading {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 350px;
  background: linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%);
  border-radius: 12px;
  margin: 20px 0;

  .loading-content {
    text-align: center;
    padding: 40px;
    max-width: 400px;

    .loading-icon {
      font-size: 56px;
      color: #409eff;
      margin-bottom: 24px;
      animation: rotate 2s linear infinite;
    }

    .loading-title {
      font-size: 20px;
      font-weight: 600;
      color: #303133;
      margin-bottom: 20px;
    }

    .loading-tips {
      font-size: 14px;
      color: #606266;
      line-height: 1.8;
      text-align: left;

      div {
        margin-bottom: 8px;
        padding-left: 8px;
      }
    }
  }
}

@keyframes rotate {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
.pager-wrapper {
  display: flex;
  justify-content: center;
}

.row {
  .el-col {
    margin-bottom: 20px;
  }
}
// 蓝色
.manual {
  color: #409eff;
}

.filter-segment {
  :deep(.el-radio-button__inner) {
    min-width: 74px;
    border-radius: 999px;
  }
}
</style>
