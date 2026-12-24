<script lang="ts" setup>
import type Calculator from "@/calculator"
import { getLeaderboardDataApi } from "@@/apis/leaderboard"
import { normalizeProject, supportsTierFilter, TIER_CHAINS } from "@@/apis/leaderboard/tierChains"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import { usePagination } from "@@/composables/usePagination"
import { ArrowDown, Close, Delete, Edit, Plus, Search, Setting, Star, StarFilled, Warning } from "@element-plus/icons-vue"
import { ElMessage, ElMessageBox, type FormInstance, type Sort } from "element-plus"
import { cloneDeep, debounce } from "lodash-es"

import { addFavoriteApi, deleteFavoriteApi, getFavoriteDataApi } from "@/common/apis/favorite"
import { getVolWindow, normalizeVolHours, VOLUME_WINDOW_PRESETS } from "@/common/apis/game"
import { getActionConfigOf } from "@/common/apis/player"
import { useMemory } from "@/common/composables/useMemory"
import { usePriceStatus } from "@/common/composables/usePriceStatus"
import * as Format from "@/common/utils/format"
import { useFavoriteStore } from "@/pinia/stores/favorite"
import { useGameStore } from "@/pinia/stores/game"
import { usePlayerStore } from "@/pinia/stores/player"
import { usePriceStore } from "@/pinia/stores/price"
import ActionConfig from "./components/ActionConfig.vue"
import ActionDetail from "./components/ActionDetail.vue"
import ActionPrice from "./components/ActionPrice.vue"

import ColumnSettings from "./components/ColumnSettings.vue"
import GameInfo from "./components/GameInfo.vue"
import ManualPriceCard from "./components/ManualPriceCard.vue"
import PriceStatusSelect from "./components/PriceStatusSelect.vue"

// #region 查
const favoriteStore = useFavoriteStore()
const { paginationData: paginationDataLD, handleCurrentChange: handleCurrentChangeLD, handleSizeChange: handleSizeChangeLD } = usePagination({}, "dashboard-leaderboard-pagination")

const leaderboardData = ref<Calculator[]>([])

// 列设置：勾选显隐 + 拖拽排序（与超炼页同款）
const ldColumnVisible = useMemory("ld-column-visible", {
  action: true,
  reqLevel: true,
  profitPD: true,
  profitPH: true,
  profitRate: true,
  profitPP: true,
  expPH: true,
  expPerAction: true,
  vol: true,
  detail: true,
  favorite: true
} as Record<string, boolean>)
const ldColumnOrder = useMemory("ld-column-order", [
  "action",
  "reqLevel",
  "profitPD",
  "profitPH",
  "profitRate",
  "profitPP",
  "expPH",
  "expPerAction",
  "vol",
  "detail",
  "favorite"
])

// 旧列顺序存为数组，useMemory 不会自动补列。
if (!ldColumnOrder.value.includes("expPerAction")) {
  ldColumnOrder.value.splice(ldColumnOrder.value.indexOf("expPH") + 1, 0, "expPerAction")
}

const xpNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
function formatExpPerAction(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? xpNumber.format(value) : "—"
}

// 预设对比 (N-way)
const isComparing = ref(false)
const showCompareSelector = ref(false)
const comparePresets = ref<number[]>([0, 1])
const compareDataSets = ref<Record<string, Calculator>[]>([])
const compareNames = ref<string[]>([])
const COMPARE_TYPES = ["primary", "warning", "success", "danger", "info"] as const
const compareIdxA = ref(0)
let _compareResolve: (() => void) | null = null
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

function addCompareSlot() {
  const ps = usePlayerStore()
  const next = comparePresets.value.length
  comparePresets.value.push(next < ps.presets.length ? next : 0)
}

function removeCompareSlot(index: number) {
  if (comparePresets.value.length <= 2) return
  comparePresets.value.splice(index, 1)
}

function startNCompare() {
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
  let currentIdx = 0

  function captureNext() {
    if (currentIdx >= unique.length) {
      const expanded = comparePresets.value.map((pidx) => {
        const idx = unique.indexOf(pidx)
        return compareDataSets.value[idx >= 0 ? idx : 0]
      })
      compareDataSets.value = expanded
      isComparing.value = true
      _compareResolve = null
      usePlayerStore().switchTo(compareIdxA.value)
      return
    }

    const pidx = unique[currentIdx]
    currentIdx++

    // If already on this preset, capture immediately without waiting for switch
    if (pidx === usePlayerStore().presetIndex) {
      captureCompareMap().then((map) => {
        compareDataSets.value.push(map)
        captureNext()
      })
    } else {
      _compareResolve = captureNext
      usePlayerStore().switchTo(pidx)
    }
  }

  captureNext()
}

// 对比列必须取「未过滤全量」：正常榜单走了搜索过滤+分页切片，预设里利润率/排名
// 不达标的物品会从 map 里消失，对比列就整列空（详见 getLeaderboardDataApi fullList 注释）
async function captureCompareMap(): Promise<Record<string, Calculator>> {
  const data = await getLeaderboardDataApi({
    currentPage: 1,
    size: 1,
    includeTax: includeTax.value,
    includeRare: includeRare.value,
    crossStepBalance: crossStepBalance.value,
    fullList: true
  })
  const map: Record<string, Calculator> = {}
  for (const item of data.list) map[compareRowKey(item)] = item
  return map
}

// Watch leaderboardData: capture data for comparison
watch(leaderboardData, () => {
  if (_compareResolve) {
    const resolve = _compareResolve
    _compareResolve = null
    captureCompareMap().then((map) => {
      compareDataSets.value.push(map)
      resolve()
    })
  }
})

function compareRowKey(row: Calculator) {
  return `${row.id}:${row.catalystRank ?? ""}`
}

function exitCompare() {
  isComparing.value = false
  compareDataSets.value = []
  _compareResolve = null
}

const displayLeaderboardData = computed(() => {
  if (!isComparing.value || compareDataSets.value.length === 0) return leaderboardData.value
  return leaderboardData.value.map((row) => {
    const dataSets = compareDataSets.value
    const result: any = { ...row, _compareData: [] as (Calculator | null)[] }
    for (const ds of dataSets) {
      result._compareData.push(ds[compareRowKey(row)] || null)
    }
    return result
  })
})

const ldSearchFormRef = ref<FormInstance | null>(null)

const ldSearchData = useMemory("dashboard-leaderboard-search-data", {
  name: "",
  project: "",
  profitRate: 10,
  maxItemLevel: undefined,
  minVolume1h: undefined,
  maxVolume1h: undefined,
  banEquipment: true,
  banCharm: false,
  tierChainKey: "",
  startTierLevel: "",
  endTierLevel: "",
  pureOnly: false,
  bestStepOnly: false
})

const includeTax = useMemory("dashboard-include-tax", true)
const includeRare = useMemory("dashboard-include-rare", true)
const crossStepBalance = useMemory("dashboard-cross-step-balance", false)
// 成交量窗口（小时）：与打野工具、超级强化计算共用同一个设置，下拉里也可以直接输入数字
const volumeHoursRaw = useMemory("volume-window-hours", 1)
const volumeHours = computed(() => normalizeVolHours(volumeHoursRaw.value))
// 输入的数超出 1–24（小时快照只保留最近 25 条）或不是数时，收回合法范围
watch(volumeHoursRaw, (value) => {
  if (value !== volumeHours.value) volumeHoursRaw.value = volumeHours.value
})

const loadingLD = ref(false)

const getLeaderboardData = debounce(() => {
  loadingLD.value = true
  getLeaderboardDataApi({
    currentPage: paginationDataLD.currentPage,
    size: paginationDataLD.pageSize,
    includeTax: includeTax.value,
    includeRare: includeRare.value,
    crossStepBalance: crossStepBalance.value,
    volumeHours: volumeHours.value,
    ...ldSearchData.value,
    sort: sortLD.value
  }).then((data) => {
    paginationDataLD.total = data.total
    leaderboardData.value = data.list
  }).catch((e) => {
    console.error(e)
    leaderboardData.value = []
  }).finally(() => {
    loadingLD.value = false
  })
}, 300)

function handleSearchLD() {
  paginationDataLD.currentPage === 1 ? getLeaderboardData() : (paginationDataLD.currentPage = 1)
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
  () => includeTax.value,
  () => includeRare.value,
  () => crossStepBalance.value,
  () => useGameStore().marketData,
  () => usePlayerStore().config,
  () => useGameStore().buyStatus,
  () => useGameStore().sellStatus,
  () => volumeHours.value
], getLeaderboardData, { immediate: true })

const { paginationData: paginationDataMN, handleCurrentChange: handleCurrentChangeFR, handleSizeChange: handleSizeChangeFR } = usePagination({}, "dashboard-favorite-pagination")
const favoriteData = ref<Calculator[]>([])
const frSearchFormRef = ref<FormInstance | null>(null)
const frSearchData = useMemory("dashboard-favorite-search-data", {
  name: "",
  project: "",
  minVolume1h: undefined,
  maxVolume1h: undefined,
  banCharm: false
})

const loadingFR = ref(false)
function getFavoriteData() {
  loadingFR.value = true
  getFavoriteDataApi({
    currentPage: paginationDataMN.currentPage,
    size: paginationDataMN.pageSize,
    includeTax: includeTax.value,
    includeRare: includeRare.value,
    crossStepBalance: crossStepBalance.value,
    volumeHours: volumeHours.value,
    ...frSearchData.value
  }).then((data) => {
    paginationDataMN.total = data.total
    favoriteData.value = data.list
  }).catch(() => {
    favoriteData.value = []
  }).finally(() => {
    loadingFR.value = false
  })
}

function handleSearchMN() {
  paginationDataMN.currentPage === 1 ? getFavoriteData() : (paginationDataMN.currentPage = 1)
}

function handleIncludeTaxChange() {
  handleSearchLD()
  handleSearchMN()
}
// 监听分页参数的变化
watch([
  () => paginationDataMN.currentPage,
  () => paginationDataMN.pageSize,
  () => includeTax.value,
  () => includeRare.value,
  () => crossStepBalance.value,
  () => useGameStore().marketData,
  () => usePlayerStore().config,
  () => useGameStore().buyStatus,
  () => useGameStore().sellStatus,
  () => volumeHours.value
], getFavoriteData, { immediate: true })

// #endregion

// #region deepWatch
watch(() => favoriteStore.list, () => {
  getLeaderboardData()
  getFavoriteData()
}, { deep: true })

watch(() => usePriceStore(), () => {
  getLeaderboardData()
  getFavoriteData()
}, { deep: true })
// #endregion

const currentRow = ref<Calculator>()
const detailVisible = ref<boolean>(false)
async function showDetail(row: Calculator) {
  currentRow.value = cloneDeep(row)
  detailVisible.value = true
}
function addFavorite(row: Calculator) {
  const r = row || currentRow.value!
  try {
    addFavoriteApi(r)
    detailVisible.value = false
  } catch (e: any) {
    ElMessage.error(e.message)
  }
}

function deleteFavorite(row: Calculator) {
  try {
    deleteFavoriteApi(row)
  } catch (e: any) {
    ElMessage.error(e.message)
  }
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

// 逐级制作 / 起始材质
const showTierFilter = computed(() => supportsTierFilter(ldSearchData.value.project))
const tierChains = computed(() => TIER_CHAINS[normalizeProject(ldSearchData.value.project)] || [])
const currentChain = computed(() => {
  const chains = tierChains.value
  if (chains.length === 0) return null
  const found = chains.find(c => c.key === ldSearchData.value.tierChainKey)
  return found || chains[0]
})
const tierOptions = computed(() => {
  // 多链（裁缝）未选链时合并，用统一等级名
  if (!ldSearchData.value.tierChainKey) {
    const chains = tierChains.value
    const allTiers: { itemLevel: number, label: string, shopCost?: number }[] = []
    const seen = new Set<number>()
    for (const chain of chains) {
      for (const tier of chain.tiers) {
        if (!seen.has(tier.itemLevel) && tier.itemLevel <= 95) {
          seen.add(tier.itemLevel)
          allTiers.push({ ...tier, label: chains.length > 1 ? `Lv${tier.itemLevel}` : tier.label })
        }
      }
    }
    allTiers.sort((a, b) => a.itemLevel - b.itemLevel)
    return allTiers
  }
  return currentChain.value?.tiers || []
})

function handleProjectChange() {
  ldSearchData.value.tierChainKey = ""
  ldSearchData.value.startTierLevel = ""
  ldSearchData.value.endTierLevel = ""
  handleSearchLD()
}
function handleTierChainChange() {
  ldSearchData.value.startTierLevel = ""
  ldSearchData.value.endTierLevel = ""
  handleSearchLD()
}

// 列名、筛选项都跟着窗口变：成交量(6h) 这样。列设置面板拿到的也是这个名字
// （面板会对它再调一次 t()，查不到就原样返回）
const volumeLabel = computed(() => t("成交量({0}h)", [volumeHours.value]))

function formatVolume1h(row: any) {
  const hrid = row?.hrid
  const level = row?.calculator?.enhanceLevel ?? row?.enhanceLevel ?? 0
  return Format.volWindow(getVolWindow(hrid, level, volumeHours.value))
}

const onPriceStatusChange = usePriceStatus("dashboard-price-status")
// 离开页面时重置
</script>

<template>
  <div class="app-container">
    <div class="game-info">
      <GameInfo />
      <div>
        <ActionConfig :show-compare="true" @toggle-compare="!isComparing && (showCompareSelector = !showCompareSelector)" />
      </div>

      <PriceStatusSelect
        @change="onPriceStatusChange"
      />

      <el-checkbox v-model="includeTax" @change="handleIncludeTaxChange">
        {{ t('计算税率') }}
      </el-checkbox>

      <el-checkbox v-model="includeRare">
        {{ t('稀有发现') }}
      </el-checkbox>

      <el-tooltip placement="top" effect="light">
        <template #content>
          {{ t('#多步产量修正提示') }}
        </template>
        <el-checkbox v-model="crossStepBalance" @change="handleIncludeTaxChange">
          {{ t('多步产量修正') }}
        </el-checkbox>
      </el-tooltip>
    </div>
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
              <el-form-item prop="phone" :label="t('动作')">
                <el-select v-model="ldSearchData.project" :placeholder="t('请选择')" style="width:100px" clearable @change="handleProjectChange">
                  <el-option :label="t('挤奶')" value="挤奶" />
                  <el-option :label="t('采摘')" value="采摘" />
                  <el-option :label="t('伐木')" value="伐木" />
                  <el-option :label="t('锻造')" value="锻造" />
                  <el-option :label="t('制造')" value="制造" />
                  <el-option :label="t('裁缝')" value="裁缝" />
                  <el-option :label="t('烹饪')" value="烹饪" />
                  <el-option :label="t('冲泡')" value="冲泡" />
                  <el-option :label="t('点金')" value="点金" />
                  <el-option :label="t('分解')" value="分解" />
                  <el-option :label="t('转化')" value="转化" />
                </el-select>
              </el-form-item>

              <!-- 逐级制作 / 起始材质（仅锻造/制造/裁缝） -->
              <template v-if="showTierFilter">
                <el-form-item v-if="tierChains.length > 1" :label="t('材质链')">
                  <el-radio-group v-model="ldSearchData.tierChainKey" size="small" @change="handleTierChainChange">
                    <el-radio-button label="" class="tier-chain-btn">
                      {{ t('全部') }}
                    </el-radio-button>
                    <el-radio-button v-for="c in tierChains" :key="c.key" :label="c.key" class="tier-chain-btn">
                      {{ t(c.label) }}
                    </el-radio-button>
                  </el-radio-group>
                </el-form-item>

                <el-form-item :label="t('起始材质')">
                  <el-select v-model="ldSearchData.startTierLevel" :placeholder="t('不限')" style="width:120px" clearable @change="handleSearchLD">
                    <template v-for="tier in tierOptions" :key="tier.itemLevel">
                      <el-option :label="t(tier.label)" :value="tier.itemLevel" />
                      <el-option v-if="tier.shopCost" :label="t(tier.label) + t('（商店）')" :value="`${tier.itemLevel}_shop`" />
                    </template>
                  </el-select>
                </el-form-item>

                <el-form-item :label="t('制作到')">
                  <el-select v-model="ldSearchData.endTierLevel" :placeholder="t('不限')" style="width:90px" clearable @change="handleSearchLD">
                    <el-option v-for="tier in tierOptions" :key="tier.itemLevel" :label="t(tier.label)" :value="tier.itemLevel" />
                  </el-select>
                </el-form-item>

                <el-form-item :label="t('纯净火车')">
                  <el-switch v-model="ldSearchData.pureOnly" @change="handleSearchLD" />
                  <el-tooltip :content="t('仅显示所有原料均来自当前材质链的产物，排除混入战斗/稀有掉落（精通之油、洞察之枝、专精之线）的装备')" placement="top">
                    <el-icon style="margin-left:6px;cursor:help;color:#909399">
                      <QuestionFilled />
                    </el-icon>
                  </el-tooltip>
                </el-form-item>
              </template>

              <el-form-item :label="t('最高利润步骤')">
                <el-checkbox v-model="ldSearchData.bestStepOnly" @change="handleSearchLD" />
                <el-tooltip :content="t('同一产物有多条步数路径（如2步/5步锻造）时，只保留利润/h最高的一条')" placement="top">
                  <el-icon style="margin-left:6px;cursor:help;color:#909399">
                    <QuestionFilled />
                  </el-icon>
                </el-tooltip>
              </el-form-item>

              <el-form-item prop="name" :label="`${t('利润率')} >`">
                <el-input style="width:60px" v-model="ldSearchData.profitRate" :placeholder="t('请输入')" clearable @input="handleSearchLD" />&nbsp;%
              </el-form-item>
              <!-- 要求等级 >= -->
              <el-form-item :label="`${t('要求等级')} ≥`">
                <el-input-number
                  v-model="ldSearchData.actionLevel"
                  :min="0"
                  :max="200"
                  :controls="false"
                  @change="handleSearchLD"
                  style="width: 60px;"
                />
              </el-form-item>

              <el-form-item :label="`${t('物品等级')} ≤`">
                <el-input-number
                  v-model="ldSearchData.maxItemLevel"
                  :controls="false"
                  @change="handleSearchLD"
                  style="width: 80px;"
                />
              </el-form-item>

              <el-form-item :label="t('成交量窗口')">
                <el-select v-model="volumeHoursRaw" filterable allow-create default-first-option style="width: 96px;">
                  <el-option v-for="hours in VOLUME_WINDOW_PRESETS" :key="hours" :value="hours" :label="`${hours}h`" />
                </el-select>
              </el-form-item>

              <el-form-item :label="`${volumeLabel} ≥`">
                <el-input-number
                  v-model="ldSearchData.minVolume1h"
                  :min="0"
                  :controls="false"
                  @change="handleSearchLD"
                  style="width: 90px;"
                />
              </el-form-item>

              <el-form-item :label="`${volumeLabel} ≤`">
                <el-input-number
                  v-model="ldSearchData.maxVolume1h"
                  :min="0"
                  :controls="false"
                  @change="handleSearchLD"
                  style="width: 90px;"
                />
              </el-form-item>

              <el-form-item>
                <el-checkbox v-model="ldSearchData.banEquipment" @change="handleSearchLD">
                  {{ t('排除装备') }}
                </el-checkbox>
              </el-form-item>

              <el-form-item>
                <el-checkbox v-model="ldSearchData.banCharm" @change="handleSearchLD">
                  {{ t('排除护符') }}
                </el-checkbox>
              </el-form-item>
            </el-form>
          </template>
          <template #default>
            <!-- N-way 对比选择器 -->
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
            <el-table :data="displayLeaderboardData" v-loading="loadingLD" @sort-change="handleSortLD" style="overflow-x:auto">
              <el-table-column width="54" fixed="left">
                <template #header>
                  <ColumnSettings
                    :columns="[
                      { key: 'action', label: '动作' },
                      { key: 'reqLevel', label: '要求等级' },
                      { key: 'profitPD', label: '利润 / 天' },
                      { key: 'profitPH', label: '利润 / h' },
                      { key: 'profitRate', label: '利润率' },
                      { key: 'profitPP', label: '利润 / 次' },
                      { key: 'expPH', label: '经验 / h' },
                      { key: 'expPerAction', label: '经验 / 次' },
                      { key: 'vol', label: volumeLabel },
                      { key: 'detail', label: '详情' },
                      { key: 'favorite', label: '收藏' },
                    ]" :visible="ldColumnVisible" :order="ldColumnOrder"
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
              <el-table-column width="54">
                <template #default="{ row }">
                  <ItemIcon v-if="row.catalyst" :hrid="`/items/${row.catalyst}`" />
                </template>
              </el-table-column>
              <template v-for="colKey in ldColumnOrder" :key="colKey">
                <el-table-column v-if="colKey === 'action' && ldColumnVisible.action" prop="project" :label="t('动作')" />
                <el-table-column v-if="colKey === 'reqLevel' && ldColumnVisible.reqLevel" prop="actionLevel" :label="t('要求等级')" align="center">
                  <template #default="{ row }">
                    <div :class="row.actionLevel > getActionConfigOf(row.action).playerLevel ? 'red' : ''">
                      {{ row.actionLevel }}
                    </div>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'profitPD' && ldColumnVisible.profitPD" prop="result.profitPD" sortable="custom" :sort-orders="['descending', null]" :label="t('利润 / 天')" align="center" min-width="120">
                  <template #default="{ row }">
                    <span :class="row.hasManualPrice ? 'manual' : ''">
                      <template v-if="isComparing && row._compareData?.length">
                        <template v-for="(cd, ci) in row._compareData" :key="ci">
                          <span v-if="ci > 0"> / </span>
                          <span v-if="cd" :style="{ color: ['#409eff', '#e6a23c', '#16ab1b', '#f56c6c', '#909399'][ci % 5] }">{{ cd.result.profitPDFormat }}</span>
                          <span v-else class="color-gray-500" title="该预设的榜单未包含此物品">—</span>
                        </template>
                      </template>
                      <span v-else style="word-break:break-all;display:inline-block;max-width:200px">{{ row.result.profitPDFormat }}</span>&nbsp;
                    </span>
                    <el-link type="primary" :icon="Edit" @click="setPrice(row)">
                      {{ t('自定义') }}
                    </el-link>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'profitPH' && ldColumnVisible.profitPH" prop="result.profitPH" sortable="custom" :sort-orders="['descending', null]" :label="t('利润 / h')" align="center" min-width="120">
                  <template #default="{ row }">
                    <template v-if="isComparing && row._compareData?.length">
                      <template v-for="(cd, ci) in row._compareData" :key="ci">
                        <span v-if="ci > 0"> / </span>
                        <span v-if="cd" :style="{ color: ['#409eff', '#e6a23c', '#16ab1b', '#f56c6c', '#909399'][ci % 5] }">{{ cd.result.profitPHFormat }}</span>
                        <span v-else class="color-gray-500" title="该预设的榜单未包含此物品">—</span>
                      </template>
                    </template><span v-else style="word-break:break-all;display:inline-block;max-width:180px">{{ row.result.profitPHFormat }}</span>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'profitRate' && ldColumnVisible.profitRate" prop="result.profitRate" :label="t('利润率')" min-width="120" align="center" sortable="custom" :sort-orders="['descending', null]">
                  <template #default="{ row }">
                    <template v-if="isComparing && row._compareData?.length">
                      <template v-for="(cd, ci) in row._compareData" :key="ci">
                        <span v-if="ci > 0"> / </span>
                        <span v-if="cd" :style="{ color: ['#409eff', '#e6a23c', '#16ab1b', '#f56c6c', '#909399'][ci % 5] }">{{ cd.result.profitRateFormat }}</span>
                        <span v-else class="color-gray-500" title="该预设的榜单未包含此物品">—</span>
                      </template>
                    </template>
                    <span v-else>{{ row.result.profitRateFormat }}</span>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'profitPP' && ldColumnVisible.profitPP" prop="result.profitPP" sortable="custom" :sort-orders="['descending', null]" align="center" min-width="120">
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
                <el-table-column v-if="colKey === 'expPH' && ldColumnVisible.expPH" prop="result.expPH" sortable="custom" :sort-orders="['descending', null]" min-width="120" :label="t('经验 / h')" align="center">
                  <template #default="{ row }">
                    <div style="display: flex; justify-content: center; align-items: center; gap: 5px">
                      <div>
                        <template v-if="isComparing && row._compareData?.length">
                          <template v-for="(cd, ci) in row._compareData" :key="ci">
                            <span v-if="ci > 0"> / </span>
                            <span v-if="cd" :style="{ color: ['#409eff', '#e6a23c', '#16ab1b', '#f56c6c', '#909399'][ci % 5] }">{{ cd.result.expPHFormat }}</span>
                            <span v-else class="color-gray-500" title="该预设的榜单未包含此物品">—</span>
                          </template>
                        </template>
                        <span v-else>{{ row.result.expPHFormat }}</span>
                      </div>
                      <el-tooltip v-if="row.expList?.length > 1" placement="top" effect="light">
                        <template #content>
                          <div v-for="(item, i) in row.expList" :key="i" style="display: flex; gap:10px">
                            <div>{{ t(item.action) }}</div>
                            <div>{{ item.expPHFormat }}</div>
                          </div>
                        </template>
                        <el-icon><Warning /></el-icon>
                      </el-tooltip>
                    </div>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'expPerAction' && ldColumnVisible.expPerAction" prop="result.expPerAction" sortable="custom" :sort-orders="['descending', null]" :label="t('经验 / 次')" align="center" min-width="120">
                  <template #default="{ row }">
                    <template v-if="isComparing && row._compareData?.length">
                      <template v-for="(cd, ci) in row._compareData" :key="ci">
                        <span v-if="ci > 0"> / </span>
                        <span :style="{ color: ['#409eff', '#e6a23c', '#16ab1b', '#f56c6c', '#909399'][ci % 5] }">{{ formatExpPerAction(cd?.result.expPerAction) }}</span>
                      </template>
                    </template>
                    <span v-else>{{ formatExpPerAction(row.result.expPerAction) }}</span>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'vol' && ldColumnVisible.vol" :label="volumeLabel" align="center" min-width="120">
                  <template v-if="volumeHours > 1" #header>
                    <div style="display: flex; justify-content: center; align-items: center; gap: 5px">
                      <div>{{ volumeLabel }}</div>
                      <el-tooltip placement="top" effect="light" :content="t('带 ≥ 的数值只统计了窗口内有数据的小时（网站不是每个小时都存到成交量）')">
                        <el-icon>
                          <Warning />
                        </el-icon>
                      </el-tooltip>
                    </div>
                  </template>
                  <template #default="{ row }">
                    <span>{{ formatVolume1h(row) }}</span>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'detail' && ldColumnVisible.detail" :label="t('详情')" align="center">
                  <template #default="{ row }">
                    <el-link type="primary" :icon="Search" @click="showDetail(row)">
                      {{ t('查看') }}
                    </el-link>
                  </template>
                </el-table-column>
                <el-table-column v-if="colKey === 'favorite' && ldColumnVisible.favorite" prop="favorite" :label="t('收藏')" align="center" sortable="custom" :sort-orders="['descending', null]">
                  <template #default="{ row }">
                    <el-link v-if="!favoriteStore.hasFavorite(row)" :underline="false" type="warning" :icon="Star" @click="addFavorite(row)" style="font-size:24px" />
                    <el-link v-else :underline="false" :icon="StarFilled" type="warning" @click="deleteFavorite(row)" style="font-size:28px" />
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
        <ManualPriceCard memory-key="dashboard" />
      </el-col>

      <el-col :xs="24" :sm="24" :md="24" :lg="24" :xl="16">
        <el-card>
          <template #header>
            <el-form class="rank-card" ref="frSearchFormRef" :inline="true" :model="frSearchData">
              <div class="title">
                {{ t('收藏夹') }}
              </div>
              <el-form-item prop="name" :label="t('物品')">
                <el-input style="width:100px" v-model="frSearchData.name" :placeholder="t('请输入')" clearable @input="handleSearchMN" />
              </el-form-item>
              <el-form-item prop="phone" :label="t('动作')">
                <el-select v-model="frSearchData.project" :placeholder="t('请选择')" style="width:100px" clearable @change="handleSearchMN">
                  <el-option :label="t('挤奶')" value="挤奶" />
                  <el-option :label="t('采摘')" value="采摘" />
                  <el-option :label="t('伐木')" value="伐木" />
                  <el-option :label="t('锻造')" value="锻造" />
                  <el-option :label="t('制造')" value="制造" />
                  <el-option :label="t('裁缝')" value="裁缝" />
                  <el-option :label="t('烹饪')" value="烹饪" />
                  <el-option :label="t('冲泡')" value="冲泡" />
                  <el-option :label="t('点金')" value="点金" />
                  <el-option :label="t('分解')" value="分解" />
                  <el-option :label="t('转化')" value="转化" />
                </el-select>
              </el-form-item>

              <el-form-item>
                <el-checkbox v-model="frSearchData.banCharm" @change="handleSearchMN">
                  {{ t('排除护符') }}
                </el-checkbox>
              </el-form-item>

              <el-form-item :label="t('成交量窗口')">
                <el-select v-model="volumeHoursRaw" filterable allow-create default-first-option style="width: 96px;">
                  <el-option v-for="hours in VOLUME_WINDOW_PRESETS" :key="hours" :value="hours" :label="`${hours}h`" />
                </el-select>
              </el-form-item>

              <el-form-item :label="`${volumeLabel} ≥`">
                <el-input-number
                  v-model="frSearchData.minVolume1h"
                  :min="0"
                  :controls="false"
                  @change="handleSearchMN"
                  style="width: 90px;"
                />
              </el-form-item>

              <el-form-item :label="`${volumeLabel} ≤`">
                <el-input-number
                  v-model="frSearchData.maxVolume1h"
                  :min="0"
                  :controls="false"
                  @change="handleSearchMN"
                  style="width: 90px;"
                />
              </el-form-item>
            </el-form>
          </template>
          <template #default>
            <el-table :data="favoriteData" v-loading="loadingFR">
              <el-table-column width="54" fixed="left">
                <template #default="{ row }">
                  <ItemIcon :hrid="row.hrid" />
                </template>
              </el-table-column>
              <el-table-column prop="result.name" :label="t('物品')" />
              <el-table-column width="54">
                <template #default="{ row }">
                  <ItemIcon v-if="row.catalyst" :hrid="`/items/${row.catalyst}`" />
                </template>
              </el-table-column>
              <el-table-column prop="project" :label="t('动作')" />
              <el-table-column :label="t('利润 / 天')">
                <template #default="{ row }">
                  <span :class="row.hasManualPrice ? 'manual' : ''">
                    <span style="word-break:break-all;display:inline-block;max-width:200px">{{ row.result.profitPDFormat }}</span>&nbsp;
                  </span>
                  <el-link v-if="usePriceStore().activated" type="primary" :icon="Edit" @click="setPrice(row)">
                    {{ t('自定义') }}
                  </el-link>
                </template>
              </el-table-column>
              <el-table-column prop="result.profitPHFormat" :label="t('利润 / h')" align="center" min-width="120" />
              <el-table-column prop="result.expPHFormat" :label="t('经验 / h')" align="center" min-width="120" />
              <el-table-column :label="t('经验 / 次')" align="center" min-width="120">
                <template #default="{ row }">
                  {{ formatExpPerAction(row.result.expPerAction) }}
                </template>
              </el-table-column>
              <el-table-column prop="result.profitRateFormat" :label="t('利润率')" align="center" min-width="120" />
              <el-table-column align="center" min-width="120">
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
              <el-table-column :label="volumeLabel" align="center" min-width="120">
                <template #default="{ row }">
                  {{ formatVolume1h(row) }}
                </template>
              </el-table-column>
              <el-table-column :label="t('详情')">
                <template #default="{ row }">
                  <el-link type="primary" :icon="Search" @click="showDetail(row)">
                    {{ t('查看') }}
                  </el-link>
                </template>
              </el-table-column>
              <el-table-column :label="t('操作')">
                <template #default="{ row }">
                  <el-link type="danger" :icon=" Delete" @click="deleteFavorite(row)">
                    {{ t('删除') }}
                  </el-link>
                </template>
              </el-table-column>
            </el-table>
          </template>
          <template #footer>
            <div class="pager-wrapper">
              <el-pagination
                background
                :layout="paginationDataMN.layout"
                :page-sizes="paginationDataMN.pageSizes"
                :total="paginationDataMN.total"
                :page-size="paginationDataMN.pageSize"
                :current-page="paginationDataMN.currentPage"
                @size-change="handleSizeChangeFR"
                @current-change="handleCurrentChangeFR"
              />
            </div>
          </template>
        </el-card>
      </el-col>
    </el-row>
    <ActionDetail v-model="detailVisible" :data="currentRow" />

    <ActionPrice v-model="priceVisible" :data="currentPriceRow" />
  </div>
</template>

<style lang="scss" scoped>
.rank-card {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  .title {
    width: 160px;
    margin-bottom: 12px;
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

.red {
  color: #f56c6c;
}
.green {
  color: #67c23a;
}
.tier-chain-btn :deep(.el-radio-button__inner) {
  width: 56px;
  text-align: center;
  padding-left: 0;
  padding-right: 0;
}
</style>
