export interface MarketData {
  marketData: Market
  timestamp: number
  /** 官方行情本小时的原始成交量（"hrid@level" → v），回填旧缓存之前记下的；成交量窗口用。旧缓存里没有这一项 */
  feedVol?: Record<string, number>
}

/** 一小时的成交量快照（GitHub 的 data/vol-history.json / rt.milkonomy.top 的 vol-history.json 里的每一项） */
export interface VolSnapshot {
  /** 快照时间戳（秒）= 官方行情文件自己的时间戳，每小时 :06 一份 */
  ts: number
  /** "hrid@level" → 那一小时的成交量；没有的物品 = 那一小时没有成交 */
  v: Record<string, number>
}

export interface Market {
  [hrid: string]: MarketItem
}

export interface MarketItem {
  [level: string]: MarketItemPrice
}

export interface MarketItemPrice {
  ask: number
  bid: number
  /** marketplace.json: p (average) */
  avg?: number
  /** marketplace.json: v (volume) */
  vol?: number
}

export interface MarketDataPlain {
  marketData: {
    [hrid: string]: {
      [level: string]: {
        /** ask */
        a?: number
        /** bid */
        b?: number
        /** average */
        p?: number
        /** volume */
        v?: number
      }
    }
  }
  timestamp: number
}
