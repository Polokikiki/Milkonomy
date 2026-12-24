<script setup lang="ts">
import { assistantInstallUrl } from "@@/config/announcement"
import { useI18n } from "vue-i18n"

const { locale } = useI18n()
const notes = {
  zh: [
    ["预设与符石", "可设置腰带、强化等级和符石词条。导入、导出保留配置，首页利润与经验计入加成。"],
    ["强化计算", "强化、超级强化、贤者镜和装备优化计入对应符石效果。切换预设后，贤者镜方案自动重算。"],
    ["装备与排行", "刷新强化页面可恢复上次选择的装备。连续切换配置时，分解排行只显示最后一次的结果。"],
    ["新版道具", "补全腰带、探索家装备和符石材料。排行榜新增永恒牛奶、空灵纤维和远古原木。"],
    ["网页启动与收藏夹修复", "修复开发预览版本号空白、行情未加载时显示 Invalid Date，以及行情加载期间收藏夹误显示暂无数据的问题。"]
  ],
  en: [
    ["Presets and talismans", "Set belt levels and talisman modifiers. Imports and exports keep these settings; homepage profit and XP include their bonuses."],
    ["Enhancement calculations", "Enhancement, Super Enhancement, Philosopher and Gear Optimizer apply the relevant talisman bonuses. Philosopher plans update when you switch presets."],
    ["Selection and rankings", "Refreshing restores the selected item. After quick changes, the decomposition ranking shows only the last selection."],
    ["New items", "Updated belts, Explorer gear and talisman materials. Rankings now include Eternal Milk, Ethereal Fiber and Ancient Log."],
    ["Startup and favorites fixes", "Fixed the blank preview version, Invalid Date while market data is loading, and favorites appearing empty during startup."]
  ]
}
</script>

<template>
  <div class="release-notes">
    <p class="install">
      <a :href="assistantInstallUrl" target="_blank" rel="noopener noreferrer">
        <strong>{{ locale === 'en' ? 'Install Milkonomy Assistant' : '安装利润网助手' }}</strong>
        <span>{{ assistantInstallUrl }}</span>
      </a>
    </p>
    <ol class="changes">
      <li v-for="[title, body] in notes[locale === 'en' ? 'en' : 'zh']" :key="title">
        <strong>{{ title }}</strong>
        <p>{{ body }}</p>
      </li>
    </ol>
    <aside class="thanks">
      <strong>{{ locale === 'en' ? 'Acknowledgements' : '鸣谢' }}</strong>
      <p><strong>{{ locale === 'en' ? 'Thank you to Joey for sponsoring Agent access for this release!' : '感谢赞助商 Joey 为本期更新提供 Agent 赞助，特此鸣谢！' }}</strong></p>
    </aside>
  </div>
</template>

<style scoped>
.release-notes {
  display: grid;
  gap: 16px;
  min-width: 0;
  text-align: start;
  font-size: 14px;
  line-height: 1.55;
}
.release-notes p {
  margin: 0;
}
.install a {
  display: inline-block;
  color: var(--el-color-primary);
  overflow-wrap: anywhere;
}
.install span {
  display: block;
  font-size: 13px;
}
.changes {
  margin: 0;
  padding-inline-start: 1.65em;
  display: grid;
  gap: 12px;
}
.changes li::marker {
  font-weight: 700;
}
.changes p,
.thanks p {
  margin-top: 3px;
}
.changes p {
  color: var(--el-text-color-regular);
}
.thanks {
  padding: 10px 14px;
  color: #803d13;
  background: #fff4e5;
  border-inline-start: 3px solid #bf712e;
  border-radius: 4px;
}
.thanks strong {
  font-weight: 700;
}
:global(.dark) .thanks {
  color: #ffdaac;
  background: #372919;
  border-color: #e9a35b;
}
</style>
