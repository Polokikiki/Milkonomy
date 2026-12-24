import type Calculator from "@/calculator"
import type { DecomposeCalculator } from "@/calculator/alchemy"
import type { EnhanceCalculator } from "@/calculator/enhance"
import type { ManufactureCalculator } from "@/calculator/manufacture"

import type { WorkflowCalculator } from "@/calculator/workflow"
import type { Action, GameData, NoncombatStatsKey } from "~/game"
import type { Market, MarketData, MarketDataPlain, MarketItemPrice, VolSnapshot } from "~/market"
import { defineStore } from "pinia"
import { getIndexedDbValue, setIndexedDbValue } from "@/common/utils/cache/indexed-db"
import locales, { getTrans } from "@/locales"
import { pinia } from "@/pinia"

const { t } = locales.global

export const COIN_HRID = "/items/coin"

export const ACTION_LIST = [
  "milking",
  "foraging",
  "woodcutting",
  "cheesesmithing",
  "crafting",
  "tailoring",
  "cooking",
  "brewing",
  "alchemy",
  "enhancing"
] as const

export const EQUIPMENT_LIST = [
  "head",
  "body",
  "legs",
  "feet",
  "hands",

  "ring",
  "neck",
  "earrings",
  "back",
  "off_hand",
  "pouch",
  // 'main_hand'
  "charm",
  // 腰带：装符石的新槽位，本身没有生活属性
  "belt"
] as const

export const COMMUNITY_BUFF_LIST = [
  "moo_card",
  "experience",
  "gathering_quantity",
  "production_efficiency",
  "enhancing_speed"
]

export const ACHIEVEMENT_TIER_LIST = [
  "beginner",
  "novice",
  "adept",
  "veteran",
  "elite",
  "champion"
] as const

const DEFAULT_HOUSE = {
  Efficiency: 0.015,
  Experience: 0.0005,
  RareFind: 0.002
}
export const HOUSE_MAP: Record<Action, Partial<Record<NoncombatStatsKey, number>>> = {
  milking: { ...DEFAULT_HOUSE },
  foraging: { ...DEFAULT_HOUSE },
  woodcutting: { ...DEFAULT_HOUSE },
  cheesesmithing: { ...DEFAULT_HOUSE },
  crafting: { ...DEFAULT_HOUSE },
  tailoring: { ...DEFAULT_HOUSE },
  brewing: { ...DEFAULT_HOUSE },
  cooking: { ...DEFAULT_HOUSE },
  alchemy: { ...DEFAULT_HOUSE },
  enhancing: {
    Speed: 0.01,
    Success: 0.0005,
    Experience: 0.0005,
    RareFind: 0.002
  }
}

export enum PriceStatus {
  // 左价
  ASK = "ASK",
  // 右价
  BID = "BID",
  // 比左价低一档
  ASK_LOW = "ASK_LOW",
  // 比右价高一档
  BID_HIGH = "BID_HIGH",
  // 市场价格：不做档位换算的原始参考价（ask 侧取左价原值、bid 侧取右价原值）
  MARKET = "MARKET"
}

export const PRICE_STATUS_LIST = [
  { value: PriceStatus.ASK, label: getTrans("左价") },
  { value: PriceStatus.ASK_LOW, label: `${getTrans("左价")}-` },
  { value: PriceStatus.BID, label: getTrans("右价") },
  { value: PriceStatus.BID_HIGH, label: `${getTrans("右价")}+` },
  { value: PriceStatus.MARKET, label: getTrans("市场价格") }
]

export const useGameStore = defineStore("game", {
  state: () => ({
    gameData: null as GameData | null,
    marketData: null as MarketData | null,
    leaderboardCache: {} as { [key: string]: Calculator[] },
    enhanposerCache: {} as { [key: string]: WorkflowCalculator[] },
    manualchemyCache: {} as { [key: string]: Calculator[] },
    superAlchemyCache: {} as { [key: string]: any[] },
    /** 成交量历史快照：GitHub 那份和 rt.milkonomy.top 那份合并后的结果（见 mergeVolHistory） */
    volHistory: [] as VolSnapshot[],
    /** 已经取过辅助数据（成交量历史 / 价格中位数）的行情时间戳，同一小时内不重复取 */
    hourlyDataTs: 0,
    /** 近 14 天 ask/bid 滚动中位数（update-market workflow 每日生成），key = "hrid@level" */
    priceMedian: null as { ts: number, m: Record<string, { a?: number, b?: number }> } | null,
    realtimeData: null as { ts: number, data: Record<string, { a: number, b: number, t: number }> } | null,
    /** 社区Buff实时数据（搭 realtime.json 顺风车下发），hrid → 等级 */
    communityBuffsLive: null as { ts: number, buffs: Record<string, number> } | null,
    realtimeProbeAfter: 0,
    jungleCache: {} as { [key: string]: WorkflowCalculator[] },
    junglestCache: {} as { [key: string]: EnhanceCalculator[] },
    inheritCache: {} as { [time: number]: ManufactureCalculator[] },
    decomposeCache: {} as { [time: number]: DecomposeCalculator[] },
    secret: loadSecret(),
    buyStatus: loadBuyStatus(),
    sellStatus: loadSellStatus(),
    persistentDataHydrated: false
  }),
  actions: {
    async pollRealtime() {
      // 退避期内直接跳过：公开通道空数据（PUBLIC=0）或 429 额度耗尽时，
      // 全站访客继续 60s 轮询纯属烧 Worker 免费档额度，数据一个都拿不到
      if (Date.now() < this.realtimeProbeAfter) return
      try {
        // 未公开阶段：本地开发改走带密钥的内部接口，公开接口对外只回空数据（Worker 端 PUBLIC 开关控制）
        const internal = import.meta.env.DEV ? import.meta.env.VITE_RT_INTERNAL : ""
        const headers: Record<string, string> = {}
        if (internal) {
          if (import.meta.env.VITE_RT_TOKEN) headers["x-token"] = import.meta.env.VITE_RT_TOKEN
        }
        const res = await fetch(internal || "https://rt.milkonomy.top/realtime.json", {
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
          headers
        })
        if (!res.ok) {
          // 429 = 免费档额度耗尽（CF 1027）：10 分钟探测一次，额度重置后自动恢复
          if (res.status === 429) this.realtimeProbeAfter = Date.now() + 10 * 60 * 1000
          return
        }
        const data = await res.json()
        const hasData = data && data.data && Object.keys(data.data).length > 0
        const hasBuffs = data && data.buffs && typeof data.buffs === "object" && Object.keys(data.buffs).length > 0
        if (hasData) {
          this.realtimeData = data
        }
        if (hasBuffs) {
          const buffTs = data.buffTs || data.ts || Date.now()
          // KV 里旧 buff 永不过期（最后上报者胜），超 12h 无人上报视为已下线，回退预设手动值
          if (Date.now() - buffTs < 12 * 3600 * 1000) {
            this.communityBuffsLive = { ts: buffTs, buffs: data.buffs }
          } else {
            this.communityBuffsLive = null
          }
        }
        if (hasData || hasBuffs) {
          this.realtimeProbeAfter = 0
        } else {
          // 空数据多为边缘缓存 30s 窗口内的旧副本或瞬时抖动，公开常态下 3 分钟后即恢复轮询
          // （历史值 1h 是 PUBLIC=0 收集期防烧额度用的，公开后过时）
          this.realtimeProbeAfter = Date.now() + 3 * 60 * 1000
        }
      } catch {
        // 域名未生效/网络不可达时静默
      }
    },
    async hydratePersistentData() {
      if (this.persistentDataHydrated) {
        return
      }

      // 存储被拒（隐私模式/配额满）时按无缓存处理，不能让异常打断数据加载链
      const [gameData, marketData] = await Promise.all([
        getGameData().catch(() => null),
        getMarketData().catch(() => null)
      ])

      this.gameData = gameData
      this.marketData = marketData
      this.persistentDataHydrated = true
    },
    async tryFetchData() {
      let retryCount = 5
      while (retryCount--) {
        try {
          await this.fetchData(retryCount)
          break
        } catch (e) {
          console.error(`获取数据第${5 - retryCount}次失败`, e)
          ElMessage.error(t("获取数据第{0}次失败，正在重试...", [5 - retryCount]))
        }
      }
      if (retryCount < 0) {
        // 5 次全部失败：有缓存则降级用缓存，否则只能报错
        if (this.gameData && this.marketData) {
          ElMessage.error(t("数据获取失败，直接使用缓存数据"))
          return
        }
        ElMessage.error(t("数据获取失败，请检查网络连接"))
        throw new Error("强制宕机")
      }
    },
    async fetchData(offset: number) {
      // 如果数据time晚于30min前，无需更新，减少流量
      // if (this.gameData && this.marketData && this.marketData.timestamp * 1000 > Date.now() - 1000 * 60 * 30) {
      //   return
      // }
      const url = import.meta.env.MODE === "development" ? "/" : "./"
      const MARKET_URLS = [
        // "https://mooket.qi-e.top/market/api.json",
        "https://www.milkywayidle.com/game_data/marketplace.json"
      ]
      const LAST_MARKET_URL = `${url}data/market.json`
      const DATA_URL = `${url}data/data.json`
      const marketUrl = MARKET_URLS[(4 - offset) % MARKET_URLS.length]

      // 官方 marketplace.json 响应带约 1h 的 HTTP 缓存头，必须 no-store，
      // 否则挂机轮询永远命中缓存、时间戳停在首次打开时刻
      const fetchMarket = async (u: string) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 10_000)
        try {
          return await fetch(u, { cache: "no-store", signal: controller.signal })
        } finally {
          clearTimeout(timer)
        }
      }
      // 官方格式：数字 timestamp + marketData 对象（拒绝 MWIApi 旧格式 market/time）
      const isOfficialMarket = (d: unknown): d is MarketDataPlain =>
        typeof (d as MarketDataPlain)?.timestamp === "number"
        && !!(d as MarketDataPlain)?.marketData

      const dataPromise = fetch(DATA_URL).then(async (res) => {
        if (!res.ok) throw new Error("Response not ok")
        return res.json() as Promise<GameData>
      })

      let newMarketData: MarketDataPlain
      try {
        const marketResponse = await fetchMarket(marketUrl)
        if (!marketResponse.ok) throw new Error("Response not ok")
        const official = await marketResponse.json()
        if (!isOfficialMarket(official)) throw new Error("invalid marketplace.json")
        newMarketData = official
      } catch (e) {
        // 国内直连官方接口失败/超时：回退同源快照（gh-pages 上由 update-market workflow 每小时刷新）
        console.warn("官方市场数据获取失败，回退本地快照", e)
        const snapshotResponse = await fetchMarket(LAST_MARKET_URL)
        if (!snapshotResponse.ok) throw new Error("Snapshot response not ok")
        const snapshot = await snapshotResponse.json()
        if (!isOfficialMarket(snapshot)) throw new Error("invalid market snapshot")
        newMarketData = snapshot
      }
      const newGameData = await dataPromise
      // 仅当 gameData 版本真的变化时才更新 pinia 状态并清空衍生缓存，
      // 避免每次轮询都触发整棵响应链；
      // 历史上注释写的"防止国际化数据被覆"已不再成立——i18n 走静态映射，不会回写 gameData
      const gameVersionChanged = !this.gameData
        || this.gameData.gameVersion !== newGameData.gameVersion
        || this.gameData.versionTimestamp !== newGameData.versionTimestamp
      if (gameVersionChanged) {
        this.gameData = newGameData
        this.clearAllCaches()
      }
      await setGameData(newGameData)

      // 如果缓存数据的时间戳与新数据相同，则不更新
      const sameTimestamp = this.marketData?.timestamp && this.marketData?.timestamp === newMarketData.timestamp
      // 兼容：老缓存 marketData 里没有 avg/vol 字段，但 timestamp 可能相同，导致无法触发结构升级
      if (sameTimestamp && hasAvgVolFields(this.marketData)) {
        this.loadHourlyData(newMarketData.timestamp)
        return
      }

      this.marketData = await updateMarketData(this.marketData, newMarketData, newGameData)
      this.clearAllCaches()
      this.loadHourlyData(newMarketData.timestamp)
    },

    /**
     * 每小时才变一次的辅助数据：成交量历史快照 + 近 14 天价格中位数。
     * 不能只挂在「行情时间戳变了」的分支上：启动时先用浏览器缓存的行情，同一小时内刷新页面时间戳没变，
     * 那个分支走不到，这些数据就一直缺到下一个整点。所以每个行情时间戳取一次，拿不到的来源静默跳过
     */
    loadHourlyData(timestamp: number) {
      if (this.hourlyDataTs === timestamp) return
      this.hourlyDataTs = timestamp
      const url = import.meta.env.MODE === "development" ? "/" : "./"

      // 成交量历史快照，两处来源按 ts 合并（文件不存在 / 接口没上线时静默跳过）：
      // - GitHub 那份：update-market workflow 生成，但 GitHub 不保证按时触发，一天只存到几次
      // - rt.milkonomy.top 那份：Worker 的 cron 在每小时 :06 官方行情刷新后抓一次
      const fetchJsonOr = async (u: string, init?: RequestInit) => {
        const res = await fetch(u, init)
        return res.ok ? res.json() : null
      }
      Promise.all([
        fetchJsonOr(`${url}data/vol-history.json`).catch(() => null),
        fetchJsonOr("https://rt.milkonomy.top/vol-history.json", { cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null)
      ]).then(([github, worker]) => {
        const hist = mergeVolHistory(github, worker)
        if (hist.length > 0 && !sameVolHistory(this.volHistory, hist)) {
          this.volHistory = hist
        }
      })

      // 近 14 天价格中位数参考（update-market workflow 每日生成；文件不存在时静默跳过）
      fetch(`${url}data/market-median.json`, { cache: "no-store" })
        .then(async (res) => {
          if (!res.ok) return
          const med = await res.json()
          if (med && typeof med.ts === "number" && med.m && typeof med.m === "object") {
            this.priceMedian = med
          }
        })
        .catch(() => { /* 尚未生成，忽略 */ })
    },

    savePriceStatus() {
      // saveBuyStatus(this.buyStatus)
      // saveSellStatus(this.sellStatus)
      this.clearAllCaches()
    },
    resetPriceStatus() {
      this.buyStatus = loadBuyStatus()
      this.sellStatus = loadSellStatus()
    },
    getLeaderboardCache(key?: string) {
      const cacheKey = key ?? String(this.marketData!.timestamp)
      return this.leaderboardCache[cacheKey]
    },
    setLeaderBoardCache(list: Calculator[], key?: string) {
      const cacheKey = key ?? String(this.marketData!.timestamp)
      this.leaderboardCache[cacheKey] = list
    },
    clearLeaderBoardCache(key?: string) {
      if (key) {
        delete this.leaderboardCache[key]
        return
      }
      this.leaderboardCache = {}
    },
    getEnhanposerCache(key?: string) {
      const cacheKey = key ?? String(this.marketData!.timestamp)
      return this.enhanposerCache[cacheKey]
    },
    setEnhanposerCache(list: WorkflowCalculator[], key?: string) {
      const cacheKey = key ?? String(this.marketData!.timestamp)
      this.enhanposerCache[cacheKey] = list
    },
    clearEnhanposerCache(key?: string) {
      if (key) {
        delete this.enhanposerCache[key]
        return
      }
      this.enhanposerCache = {}
    },
    getManualchemyCache(key?: string) {
      const cacheKey = key ?? String(this.marketData!.timestamp)
      return this.manualchemyCache[cacheKey]
    },
    setManualchemyCache(list: Calculator[], key?: string) {
      const cacheKey = key ?? String(this.marketData!.timestamp)
      this.manualchemyCache[cacheKey] = list
    },
    clearManualchemyCache() {
      this.manualchemyCache = {}
    },
    getSuperAlchemyCache(key?: string) {
      const cacheKey = key ?? String(this.marketData!.timestamp)
      return this.superAlchemyCache[cacheKey]
    },
    setSuperAlchemyCache(list: any[], key?: string) {
      this.clearSuperAlchemyCache()
      this.superAlchemyCache[key ?? String(this.marketData!.timestamp)] = list
    },
    clearSuperAlchemyCache() {
      this.superAlchemyCache = {}
    },
    getJungleCache(key: string) {
      return this.jungleCache[key]
    },
    setJungleCache(list: WorkflowCalculator[], key: string) {
      this.jungleCache[key] = list
    },
    clearJungleCache(key?: string) {
      if (key) {
        delete this.jungleCache[key]
      } else {
        this.jungleCache = {}
      }
    },
    getJunglestCache() {
      return this.junglestCache[this.marketData!.timestamp]
    },
    getJunglestCacheByKey(key: string) {
      return this.junglestCache[key]
    },
    setJunglestCache(list: EnhanceCalculator[]) {
      this.clearJunglestCache()
      this.junglestCache[this.marketData!.timestamp] = list
    },
    setJunglestCacheByKey(list: EnhanceCalculator[], key: string) {
      this.junglestCache[key] = list
    },
    clearJunglestCache() {
      this.junglestCache = {}
    },
    getInheritCache() {
      return this.inheritCache[this.marketData!.timestamp]
    },
    setInheritCache(list: ManufactureCalculator[]) {
      this.clearInheritCache()
      this.inheritCache[this.marketData!.timestamp] = list
    },
    clearInheritCache() {
      this.inheritCache = {}
    },
    getDecomposeCache() {
      return this.decomposeCache[this.marketData!.timestamp]
    },
    setDecomposeCache(list: DecomposeCalculator[]) {
      this.clearDecomposeCache()
      this.decomposeCache[this.marketData!.timestamp] = list
    },
    clearDecomposeCache() {
      this.decomposeCache = {}
    },
    setSecret(value: string) {
      this.secret = value
      saveSecret(value)
    },
    checkSecret() {
      return true
      // return import.meta.env.VITE_BUILD_MODE === "private"
    },

    clearAllCaches() {
      this.clearLeaderBoardCache()
      this.clearManualchemyCache()
      this.clearInheritCache()
      this.clearDecomposeCache()
      this.clearEnhanposerCache()
      this.clearJungleCache()
      this.clearJunglestCache()
    }
  }
})

/**
 * 合并两处成交量历史：GitHub 的 data/vol-history.json 和 rt.milkonomy.top 的 Worker 快照。
 * ts 相同的合并，按时间升序；坏条目丢弃，某个来源拿不到（null）就当没有
 */
export function mergeVolHistory(...sources: unknown[]): VolSnapshot[] {
  const byTs = new Map<number, VolSnapshot>()
  for (const list of sources) {
    if (!Array.isArray(list)) continue
    for (const snap of list) {
      if (!snap || typeof snap.ts !== "number" || !Number.isFinite(snap.ts)) continue
      if (!snap.v || typeof snap.v !== "object" || Array.isArray(snap.v)) continue
      const cur = byTs.get(snap.ts)
      byTs.set(snap.ts, cur ? { ts: snap.ts, v: { ...cur.v, ...snap.v } } : { ts: snap.ts, v: { ...snap.v } })
    }
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts)
}

export function sameVolHistory(a: VolSnapshot[], b: VolSnapshot[]): boolean {
  return a.length === b.length && a.every((snap, i) => snap.ts === b[i].ts && Object.keys(snap.v).length === Object.keys(b[i].v).length)
}

function hasAvgVolFields(data: MarketData | null | undefined) {
  const market = data?.marketData
  if (!market) return false
  for (const hrid in market) {
    const item = market[hrid]
    if (!item) continue
    for (const level in item) {
      const price: any = (item as any)[level]
      if (price && (Object.prototype.hasOwnProperty.call(price, "avg") || Object.prototype.hasOwnProperty.call(price, "vol"))) {
        return true
      }
    }
  }
  return false
}

export async function updateMarketData(oldData: MarketData | null, newData: MarketDataPlain, newGameData: GameData): Promise<MarketData> {
  const oldMarket = oldData?.marketData || {}
  const newMarket: Market = { }

  // 将 MarketDataPlain 转成 MarketData 的结构
  for (const hrid in newData.marketData) {
    const levels = newData.marketData[hrid]
    if (!levels) continue
    newMarket[hrid] = {}
    for (const level in levels) {
      const plain = levels[level] || {}
      newMarket[hrid][level] = {
        ask: plain.a ?? -1,
        bid: plain.b ?? -1,
        avg: plain.p ?? -1,
        vol: plain.v ?? -1
      }
    }
  }

  // 官方行情本小时的原始成交量，在回填旧缓存之前记下来：成交量窗口要的是这一小时真实成交了多少，
  // 否则回填进来的旧值会让同一个小时的成交量被算两次
  const feedVol: Record<string, number> = {}
  for (const hrid in newData.marketData) {
    const levels = newData.marketData[hrid]
    if (!levels) continue
    for (const level in levels) {
      const plain = levels[level]
      if (plain && typeof plain.v === "number") feedVol[`${hrid}@${level}`] = plain.v
    }
  }

  // 取得name->isEquipment的映射
  const itemDetailMap = newGameData.itemDetailMap
  const isEquipmentMap: Record<string, boolean> = {}
  for (const key in itemDetailMap) {
    const item = itemDetailMap[key]
    isEquipmentMap[item.hrid] = item.categoryHrid === "/item_categories/equipment"
  }
  for (const hrid in newMarket) {
    // 装备不留旧值；非装备且无旧数据的物品也无从回填，跳过
    if (isEquipmentMap[hrid] || !oldMarket[hrid]) {
      continue
    }
    for (const level in newMarket[hrid]) {
      const price = newMarket[hrid][level]
      if (price.ask === -1) {
        price.ask = (oldMarket[hrid]?.[level] as MarketItemPrice)?.ask || -1
      }
      if (price.bid === -1) {
        price.bid = (oldMarket[hrid]?.[level] as MarketItemPrice)?.bid || -1
      }
      if ((price.avg ?? -1) === -1) {
        price.avg = (oldMarket[hrid]?.[level] as MarketItemPrice)?.avg ?? -1
      }
      if ((price.vol ?? -1) === -1) {
        price.vol = (oldMarket[hrid]?.[level] as MarketItemPrice)?.vol ?? -1
      }
    }
  }

  // 有些物品可能是oldMarket有的，newMarket没有的
  // for (const key in oldMarket) {
  //   if (!newMarket[key] && !isEquipmentMap[key]) {
  //     newMarket[key] = JSON.parse(JSON.stringify(oldMarket[key]))
  //   }
  // }

  const result: MarketData = {
    timestamp: newData.timestamp,
    marketData: newMarket,
    feedVol
  }
  await setMarketData(result)

  return result
}

const KEY_PREFIX = "game-"
const GAME_DATA_KEY = `${KEY_PREFIX}game-data`
const MARKET_DATA_KEY = `${KEY_PREFIX}market-data`

function readLegacyLocalStorageJson<T>(key: string): T | null {
  const raw = localStorage.getItem(key)
  if (!raw) {
    return null
  }
  return JSON.parse(raw) as T
}

async function getMarketData() {
  const cached = await getIndexedDbValue<MarketData>(MARKET_DATA_KEY)
  if (cached) {
    return cached
  }

  const legacy = readLegacyLocalStorageJson<MarketData>(MARKET_DATA_KEY)
  if (legacy) {
    await setIndexedDbValue(MARKET_DATA_KEY, legacy)
    localStorage.removeItem(MARKET_DATA_KEY)
  }
  return legacy
}

async function setMarketData(value: MarketData) {
  await setIndexedDbValue(MARKET_DATA_KEY, value)
  localStorage.removeItem(MARKET_DATA_KEY)
}

async function getGameData() {
  const cached = await getIndexedDbValue<GameData>(GAME_DATA_KEY)
  if (cached) {
    return cached
  }

  const legacy = readLegacyLocalStorageJson<GameData>(GAME_DATA_KEY)
  if (legacy) {
    await setIndexedDbValue(GAME_DATA_KEY, legacy)
    localStorage.removeItem(GAME_DATA_KEY)
  }
  return legacy
}

async function setGameData(value: GameData) {
  await setIndexedDbValue(GAME_DATA_KEY, value)
  localStorage.removeItem(GAME_DATA_KEY)
}

function loadSecret() {
  return localStorage.getItem(`${KEY_PREFIX}secrete`) || ""
}

function saveSecret(value: string) {
  localStorage.setItem(`${KEY_PREFIX}secrete`, value)
}

function loadBuyStatus() {
  return PriceStatus.ASK
}
function loadSellStatus() {
  return PriceStatus.BID
}

export function useGameStoreOutside() {
  return useGameStore(pinia)
}
