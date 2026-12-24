import type { Sort } from "element-plus"
import type Calculator from "@/calculator"

export interface RequestData {
  /** 当前页码 */
  currentPage: number
  /** 查询条数 */
  size: number
  /** 查询参数：名称 */
  name?: string
  /** 查询参数：项目 */
  project?: string
  /** 查询参数：利润率% */
  profitRate?: number
  /** 查询参数：排除装备 */
  banEquipment?: boolean
  /** 查询参数：排除护符(charm) */
  banCharm?: boolean
  /** 是否计算市场卖出税率(4%)；默认 true */
  includeTax?: boolean
  /** 多步产量修正：开启后多步工作流按跨步用料平衡重新分配工时 */
  crossStepBalance?: boolean
  enhanposer?: boolean
  sort?: Sort
  actionLevel?: number
  maxItemLevel?: number
  minVolume1h?: number
  maxVolume1h?: number
  /** 成交量窗口（小时）：成交量筛选按最近 N 小时的累计量算 */
  volumeHours?: number
  includeRare?: boolean
  /** 逐级制作：材质链 key（裁缝分皮/布） */
  tierChainKey?: string
  /** 起始材质档位（itemLevel） */
  startTierLevel?: number | string
  /** 逐级制作终点档位（itemLevel） */
  endTierLevel?: number | string
  /** 纯净火车：仅显示名称匹配当前材质链的产物 */
  pureOnly?: boolean
  /** 最高利润步骤：同一产物多条步数路径（1步买料/N步火车）只保留利润/h 最高的一条 */
  bestStepOnly?: boolean
  /** 对比模式：返回未经搜索/排序/分页的全量列表（首页对比列按物品 join 取数，过滤会把预设列滤成空） */
  fullList?: boolean
}

export type ResponseData = ApiResponseData<{
  list: LeaderboardData[]
  total: number
}>

export interface LeaderboardData {
  calculator: Calculator
  // todo
  calculatorList?: Calculator[]
  resultList?: any[]
  workMultiplier?: number[]

  hrid: string
  name: string
  project: string
  successRate: number
  costPH: number
  consumePH: number
  gainPH: number
  incomePH: number
  profitPH: number
  profitRate: number

  costPHFormat: string
  incomePHFormat: string
  profitPHFormat: string
  profitPDFormat: string
  profitRateFormat: string
  efficiencyFormat: string
  timeCostFormat: string
  successRateFormat: string

}
