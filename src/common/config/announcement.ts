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
  id: "v2.9.1",
  message: {
    title: "v2.9.1 更新公告",
    content: [
      "一、采集类利润估算修正（重要）",
      "1. 采集的产量和利润之前算得不准，现在已修正。只要有采集加成（采集茶、采集加成装备，或自带加成的预设），采集类条目的利润就会和之前不一样：按默认预设，首页利润榜有三十多条采集条目上调 5%～13%；「装备优化」页里采集相关装备的「提升量」也会跟着变。",
      "",
      "二、「链条自定义」测试版增强",
      "1. 自制上游：物品的获取方式新增「自制」选项（自制·制作 / 自制·分解 / 自制·转化），选中后会在上方自动长出生产它的步骤，可以一层层继续往上加。想退回购买：右键点击上方的紫色节点，选「删除节点」。",
      "2. 卖点对比：新增面板，列出「做到这一步就卖出」时整条链的每小时利润（沿途的副产品照常卖出），方便比较卖哪一步最划算。",
      "3. 导出码更短：长链路方案的导出码明显变短，以前的旧码仍然可以导入；粘贴了不对的导入码会提示「导入码无效」，不会再清空当前画布。",
      "4. 修复：添加物品或选「自制」后，节点不再叠在一起。",
      "",
      "三、问题修复",
      "1. 配装对比：预设不足两个时点「对比」会导致页面报错，现在会提示「预设不存在，请先保存预设后再对比」（涉及 8 个页面）。",
      "2. 贤者镜计算：披风等没有市价的物品，成本不再显示成异常数字，并提示「该物品无市价，请手动填写价格」；勾选「制作装备」后，方案里有没市价的材料时会提示这部分成本未计入。",
      "3. 「贤者路径计算」页勾选「买材料自制」后：材料按你喝了工匠茶的用量计算，茶水钱也计入成本，和首页一致。",
      "4. 卷轴开关补充了说明：勾选后卷轴的效果会算进利润；卷轴不能交易、没有市价，所以不计成本。",
      "5. 「继承打野工具」（冲S魔）排行榜：可以按售价上下限筛选；没有导入自己的强化数据时，页面会提醒当前是按默认数据计算。"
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
