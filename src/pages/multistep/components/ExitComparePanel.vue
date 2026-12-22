<script lang="ts" setup>
import type { useMultistepGraph } from "../composables/useMultistepGraph"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import * as Format from "@@/utils/format"
import { computed, watch } from "vue"
import { getGameDataApi, getItemDetailOf } from "@/common/apis/game"
import { getTrans } from "@/locales"
import { computeExitComparison, type ExitRow } from "../utils/exitCompare"

const props = defineProps<{ graph: ReturnType<typeof useMultistepGraph> }>()
const { t } = useI18n()

const exitRows = ref<ExitRow[]>([])

const structureKey = computed(() => JSON.stringify([
  props.graph.nodes.value.map(n => [n.id, n.hrid, n.count, n.varKind, n.funcClass, n.actionHrid, n.mainItemHrid, n.catalystRank]),
  props.graph.wires.value.map(w => [w.fromPinId, w.toPinId]).sort()
]))

let timer: ReturnType<typeof setTimeout> | null = null
watch([structureKey, () => props.graph.summary.value.hourlyProfit], () => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    if (!getGameDataApi()) return
    exitRows.value = computeExitComparison(props.graph.nodes.value, props.graph.wires.value, props.graph.rows.value)
  }, 600)
}, { immediate: true })

const bestProfit = computed(() => exitRows.value[0]?.hourlyProfit ?? null)
function nameOf(hrid: string) {
  return getTrans(getItemDetailOf(hrid)?.name ?? "")
}
function vsBest(row: ExitRow) {
  if (bestProfit.value == null || row.hourlyProfit == null) return ""
  const diff = row.hourlyProfit - bestProfit.value
  return diff >= -1e-9 ? t("最优") : `−${Format.money(-diff)}`
}
</script>

<template>
  <el-card v-if="exitRows.length" class="mt-4">
    <template #header>
      <span class="title">{{ t('卖点对比') }}</span>
      <span class="font-size-12px color-gray-500 ml-2">{{ t('卖到这里为止的整链每小时利润，含搭头产物照卖') }}</span>
    </template>
    <el-table :data="exitRows" size="small" :cell-style="{ padding: '2px 0' }" style="--el-table-border-color:none">
      <el-table-column :label="t('卖点')">
        <template #default="{ row }">
          <ItemIcon :hrid="row.hrid" :width="22" :height="22" />
          <span class="ml-1">{{ nameOf(row.hrid) }}</span>
        </template>
      </el-table-column>
      <el-table-column :label="t('状态')" width="90" align="center">
        <template #default="{ row }">
          <el-tag v-if="row.isCurrentExit" size="small" type="success" effect="plain">
            {{ t('当前卖点') }}
          </el-tag>
          <el-tag v-else size="small" type="info" effect="plain">
            {{ t('继续加工中') }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column :label="t('利润 / h')" width="130" align="right">
        <template #default="{ row }">
          {{ row.hourlyProfit == null ? '--' : Format.money(row.hourlyProfit) }}
        </template>
      </el-table-column>
      <el-table-column :label="t('相比最优')" width="130" align="right">
        <template #default="{ row }">
          <span :style="vsBest(row) === t('最优') ? 'color:var(--el-color-success)' : ''">{{ vsBest(row) }}</span>
        </template>
      </el-table-column>
    </el-table>
  </el-card>
</template>
