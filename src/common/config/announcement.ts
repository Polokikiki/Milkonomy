/**
 * 公告配置
 * 用于在页面顶部展示全局公告信息
 */

export interface AnnouncementConfig {
  /** 是否启用公告 */
  enabled: boolean
  /** 公告唯一标识，用于localStorage记录关闭状态，修改id可让已关闭的用户重新看到公告 */
  id: string
  /** 公告消息的i18n key */
  message: {
    title: string
    content: string
  }
  /** 相关链接 */
  link?: {
    url: string
    text: string
  }
}

export const announcementConfig: AnnouncementConfig = {
  enabled: true,
  id: "v3.0.0",
  message: {
    title: "v3.0.0 更新公告",
    content: [
      "一、新栏目「符石计算器」（测试版，仅供参考）",
      "1. 跟进游戏的符石系统：选好符石类型（战斗 / 生活）、想要的词条和最低等级，页面会列出每种做法——新做符石、加词条和各种灵珠（重塑 / 重铸 / 突变 / 专注 / 调谐 / 置换）——平均要洗多少次、消耗多少材料，并折算成金币，最省的一种会标出来。",
      "2. 可以选腰带（带强化也可以）：腰带的「符石威力」会计入词条数值；「特殊词条」会单独标出。",
      "3. 页面下方有「等级概率」和「词条库」：在词条库里点一下任意词条就能把它设为目标，支持搜索。",
      "4. 新物品刚上线时市场上还没有挂单，「折合金币」一栏会先显示「—」并提示「有物品无法定价」，等市场有人挂单就会自动算出来。",
      "",
      "二、经验与利润跟随游戏更新",
      "1. 装备上的技能专属经验加成（例如「挤奶经验」）现在和其它经验加成分开计算：两者都有时，对应条目的「经验 / h」会比之前略高。",
      "2. 游戏把「加工」个人加成从 20% 调到了 16%，网站数据已同步：按默认预设，首页利润榜里挤奶、伐木条目和部分采集条目的利润会下降约 2%～12%。",
      "",
      "三、数据与图标",
      "1. 新增本次更新的 62 个物品（符石核心、各种灵珠、腰带、探索家装备、巨龙星球和星座神殿材料等）及图标，市场有人挂单后就能在首页查到。"
    ].join("\n")
  },
  link: {
    url: "https://www.milkonomy.top/#/changelog",
    text: "查看详情"
  }
}

const STORAGE_KEY = "announcement-dismissed-2026"

/**
 * 检查公告是否应该显示
 */
export function shouldShowAnnouncement(): boolean {
  if (!announcementConfig.enabled) return false
  const dismissed = localStorage.getItem(STORAGE_KEY)
  return dismissed !== announcementConfig.id
}

/**
 * 关闭/忽略公告
 */
export function dismissAnnouncement(): void {
  localStorage.setItem(STORAGE_KEY, announcementConfig.id)
}
