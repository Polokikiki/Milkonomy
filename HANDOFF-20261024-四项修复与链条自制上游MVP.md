# HANDOFF 2026-10-24/25 轮：四项修复 + 链条「自制上游」MVP

## 〇、一句话状态

5 个任务：4 个完成（死代码清理 / 贤者镜修复A / 石头页工匠茶 / 配装对比爆炸），链条「自制上游」MVP 完成待真机补测 B 类，「卖点对比」已拍板未实施。**全部改动未 commit（等老板下令）**。质量门：eslint ✅ / vue-tsc ✅ / build:public ✅（59.5s）/ vitest ❌（Node24 环境问题，与代码无关，见第七节）。

## 一、任务1：死代码清理（修改记录 #14）

- **删除 `src/pages/junglest/index.vue`**（-809 行）：全站无任何 import 引用、从未挂路由的旧副本，三个功能在活页面都有。
- **`src/common/apis/jungle/junglerit.ts`** +2 行：`/junglerit` 排行榜支持售价 ≥/≤ 过滤。注意数据结构与 junglest.ts 不同——junglerit 的列表项是 `item.calculator.productListWithPrice[0].price`（多一层 `.calculator`）。
- **`src/pages/junglest/inherit.vue`**（即 /junglerit 活页面）+22 行：①表单加「售价 ≥」「售价 ≤」输入框（放在 风险≤ 与 不逃逸 之间）②补「强化专业未配置本人数据」警告条（带响应式修复：显式读 store config 建立依赖，抄 jungle/index.vue:467 同款）③import 补 `isDefaultEnhancingConfigActive`。

## 二、任务2：贤者镜修复 A（披风等无市价物品）

背景：披风全品类无市价+无制造配方（迷宫产出），底材价恒 -1，制造模式成本合计被 -1 毒化，玩家看到的是空表+无提示。

- **`src/pages/philosopher/index.vue`**：新增 `sumIngredientCost(list)`——合计时**跳过无价行(price<0)并标记 priceless**；`recalcManufacturePlan` 与 `watch(manufactureIngredients)` 两处 reduce 换用之。新增 `gearPriceMissing` / `pricelessMaterialInPlan` computed；装备成本卡尾部两条警示：「该物品无市价，请手动填写价格」/「制作方案含无市价材料，这部分成本未计入，请手动填写价格」——手填价输入框本来就有（TieredPriceInput），现在玩家知道为什么填。
- 装备优化页（philosopherCostOf）未动：披风按 isTradable 过滤本来就排除，口径自洽。
- 方案 B（硬编码迷宫兑换价）未做——需要老板提供游戏内数字。

## 三、任务3：石头页「买材料自制」补工匠茶（贤者路径 bug，09-28 已拍板）

玩家逗号君报的"没算加工茶"实指工匠茶；老板拍板与首页同口径。

- **`src/common/apis/game/craft.ts`**：
  - `CraftPlayerCostContext` 接口 + `setCraftPlayerCostContext()`——玩家口径取数由 player 模块**单向注入**，避开「game 桶重导出 craft → craft 不能反 import player」的循环引用（09-28 记录的坑1）。
  - `topStepExtras(ad, action)`：顶步材料 ×(1−工匠buff) + 茶水钱。茶耗公式全量复刻：`speed=1+buff(Speed)`、`efficiency=1+max(0,(playerLevel−actionLevel)×0.01)+buff(Efficiency)`、`effectiveTimeCost=max(baseTimeCost/speed, 3e9)`、`consumePH=(3.6e12/effectiveTimeCost)×efficiency`、每杯茶=`3600/300/consumePH×(1+浓度)×ask`。茶无市价(ask<0)跳过不计负。
  - `materialCostRecursive` 顶步：inputs ×inputFactor + teaCost；`getMaterialCostOf` 缓存键加 `configVersion`（坑2：改配置/换预设自动重算）。
- **`src/common/apis/player/index.ts`** 文件尾注册 hook（getBuffOf / getPlayerLevelOf / 茶单 / getDrinkConcentration / configVersion 五个函数引用）。已核验：game/* 模块无人 import player，新边不构成环。
- **`src/pages/stone/index.vue`** 名词说明加「工匠茶」一条。
- 未做：changelog/公告（发布时随版本一起写）。

## 四、任务4：强化配装对比「两个相同配置开对比就爆炸」（8 页面通病）

- **根因**（无头复现实证）：`startNCompare` 默认对比槽 `[0,1]`，预设不足两个时 `switchTo(1)` 里 `this.config = this.presets[1]` = **undefined** → 渲染层 `Cannot read properties of undefined (reading 'communityBuffMap'/'actionConfigMap')` 两声 TypeError → 页面弹「[全局错误] render function TypeError」——就是玩家说的"爆炸"。ghost 槽位 UI 还显示「预设1」假名字，加重误判。
- **修复两层**：
  - 根修 `src/pinia/stores/player.ts` `switchTo`：`if (!this.presets[index]) return`（所有调用方受益）。
  - 8 个页面的 `startNCompare` 统一加校验：`comparePresets.some(i => !ps.presets[i])` → 友好提示「预设不存在，请先保存预设后再对比」。涉及 dashboard / decompose / enhanposer / inherit / jungle / jungle/pickout / junglest/inherit / manualchemy（8 份拷贝代码同锚点统一打补丁，`ps` 变量 8/8 核验存在）。
- **验证**（Edge 无头）：①幽灵预设路径 0 报错+友好提示；②真·两个完全相同预设（pinia state 克隆注入）对比正常渲染 `"193K / 193K"` 并排。

## 五、任务5：链条自定义「自制上游」（MVP 完成）

社区需求：冲S魔链里的 太阳碎/紫水晶碎片 只能购买，想自己买太阳石来碎只能整链删掉重建。老板定稿交互：**红节点「获取方式」下拉加「自制」选项 → 列出产出它的制作方式 → 选中自动长出上游，可逐层递归上升**。

### 实现要点

- **`utils/recipes.ts`**：`ProducingSource` 接口 + `findProducingSourcesOf(hrid)`——懒建全库反查索引（watch gameData 失效），只收**主产物**（A=outputItems[0]、碎=decomposeItems[0]、转化=transmuteDropTable[0]，与 out:main 引脚语义一一对应），上限 6 条，A 类仅在配方唯一时可用（与 resolveFuncA 判定一致）。
- **`composables/useMultistepGraph.ts`**：
  - `selfMakeUpstream(target, kind, sourceHrid)`：上游侧摆位（竖向 y−220 / 横向 x−320，20px 吸附）；A 类=建未解析 A 节点 + `tryConnect(out:main→target.in:main)` 触发现成的 `resolveFuncA` 全自动；B 类=设字段→`resolveFuncB` 展开→`reattachAutoOutput` 原子替换。
  - `reattachAutoOutput(func, target)`（新）：把展开自动生成的同名产物绿节点原子换成目标节点（镜像 `reattachAutoInput` 的摘线-换线-删节点手法），目标原地变绿/蓝、清购买行。
  - 改完弹 `ElMessage.success("已改为自制，上游可继续选择自制逐层上升")`。
- **`components/GraphNode.vue`**：获取方式下拉加 `el-option-group label="自制"`（有来源才显示组）；label = `动作·来源名`（锻造/制造/裁缝/烹饪/冲泡/碎/转化）。
- **`components/NodeCanvas.vue`**：`@set-obtain` 改走 `onSetObtain`，`self:` 前缀路由到 `graph.selfMakeUpstream`。
- 三语词条：自制 / 已改为自制提示 ×3。

### 验证（Edge 无头，截图 `Desktop\测试截图-利润网-20261024\`）

- **玩家场景= A 类实证闭环**：crushed 宝石全部是「制造」配方产出（`/actions/crafting/crushed_sunstone` 输入=太阳石，共 8 个 crushed 配方），即 太阳碎自制=「制造·太阳石」、紫水晶碎片=「制造·紫水晶」，正是社区对话的卡点。
- 演示链红杉弩：下拉出现「制造·银杏弩」→ 选中 11→16 节点、func 摆在上游侧、原节点转「继续处理」、零报错。**递归上升天然成立**（银杏弩→制造·紫心弩→…整条升级梯）。
- 奶酪剑预置：「锻造·奶酪」正常。此用例抓出真 bug：`upgradeItemHrid` 缺失时是**空字符串**（`??` 不兜底）且锻造配方 inputItems[0] 常是金币——来源取 `upgradeItemHrid || 第一个非金币输入 || ""` + 无名来源不收。
- **B 类（碎·/转化·）代码完成+lint/tsc 绿，无头没验成**：el-select-v2 虚拟列表中文过滤在无头下打不中（试 2 次按 3 次即停规则收手）。**真机 1 分钟**：全屏（`#/multistep?fs=1`）→ 添加物品「星光碎片」→ 获取方式 → 应有「转化·太阳石」。

### 已知限制（体验评估结论，待拍板是否扩展）

1. 只收主产物来源；非主产物需换引脚（out:N），工作量中等。
2. B 类手动拖线自救不支持（tryConnect 的 函数→变量 分支只放行未解析 A）。
3. 指南/FAQ 还没补「自制」用法和「拖引脚可手动连线」提示（玩家普遍不知道拖线功能已存在——pin-drag+tryConnect 全套本来就有）。

## 六、任务6：卖点对比（已拍板，未实施）

玩家需求：护目镜→放大镜→搓瞄准护腕后，自动显示「继续搓暗影护腕 / 火车到神射护腕 / 直接卖瞄准护腕」各方案整链利润，决定最终卖什么。

已定方案：链条自定义页加「卖点对比」面板——枚举每个中间产物作为链终点，每个卖点=子图重配平（只留上游）后 revenue(该节点)−上游成本，按 m/h 排序展示，不替玩家选（符合纯模拟定位）。链 ≤15 节点，每卖点重解一次配平性能可接受（防抖）。

## 七、环境与坑（重要）

1. **Node v24.16.0 × vitest 2.1.8 不兼容**（机器 Node 半路升级所致）：所有 worker `Timeout calling "fetch" with "/@vite/env"`，`no tests` 收集。试过：裸跑 / 摘代理变量 / `--pool=forks` 全失败。与代码无关（10-09 v2.9.0 时全绿）。**等老板拍板：A=装 Node22 并用它跑测试（推荐，不动仓库）/ B=升 vitest 3.x（动依赖，boot 测试可能要跟着改）/ C=本轮跳过**。
2. 无头测试技巧沉淀：
   - el-select 打开：对 `.el-select__wrapper` 派发原生 `MouseEvent('click')` 可靠；puppeteer `.click()` 偶尔不开。
   - teleport 下拉选项必须按 `offsetParent !== null` 过滤可见项（DOM 里残留大量隐藏弹层，3505 条物品项会混进选择器）。
   - el-select-v2（虚拟列表）中文输入过滤无头打不中，别再试。
   - dev server 别用 `| head` 管道跑（head 退出会连带杀进程），直接后台裸跑。
   - 杀掉超时的后台 cp 任务后，残留 cp.exe 进程会锁住目录，`taskkill //F //PID` 后再清。
3. 备份：`Desktop\milkonomy-work-备份-20261024`（robocopy，无 node_modules/.git）；已按滚动 3 份清到 3（旧 0927/0929/0929晚/1001 已删，内容均在 git 历史）。
4. dev server 在 3333 端口（后台任务）；无头脚本在 `%TEMP%\pptr-milkonomy\`（repro-compare*.js、demo-selfmake*.js，可复用）。

## 八、改动文件总账（git status 口径，14 文件 +1 新 HANDOFF）

```
M  src/common/apis/game/craft.ts        任务3（+58）
M  src/common/apis/jungle/junglerit.ts  任务1（+2）
M  src/common/apis/player/index.ts      任务3（+10）
M  src/pinia/stores/player.ts           任务4（switchTo 守卫）
M  src/locales/lang/en.ts               任务2/3/4/5 词条
M  src/locales/lang/zh-cn.ts            同上
M  src/locales/lang/zh-tw.ts            同上
D  src/pages/junglest/index.vue         任务1（-809）
M  src/pages/junglest/inherit.vue       任务1+4
M  src/pages/philosopher/index.vue      任务2（+45/−8）
M  src/pages/stone/index.vue            任务3（+1）
M  src/pages/dashboard/index.vue        任务4
M  src/pages/decompose/index.vue        任务4
M  src/pages/enhanposer/index.vue       任务4
M  src/pages/inherit/index.vue          任务4
M  src/pages/jungle/index.vue           任务4
M  src/pages/jungle/pickout.vue         任务4
M  src/pages/manualchemy/index.vue      任务4
M  src/pages/multistep/utils/recipes.ts             任务5
M  src/pages/multistep/composables/useMultistepGraph.ts  任务5
M  src/pages/multistep/components/GraphNode.vue     任务5
M  src/pages/multistep/components/NodeCanvas.vue    任务5
+  HANDOFF-20261024-四项修复与链条自制上游MVP.md（本文件）
```

## 九、待办

1. **vitest 三选一**（A 装 Node22 / B 升 vitest3 / C 跳过）——跑全量测试（含对拍口径测试）的唯一拦路虎。
2. B 类自制真机 1 分钟验证（星光碎片→转化·太阳石）。
3. 任务5B：指南/FAQ 补「自制」+「拖引脚连线」词条（三语）。
4. 任务6：卖点对比实施（方案已拍板，见第六节）。
5. 发布时统一补：changelog / 公告 / 版本号 / 链条页指南配图（p11/p11_2 仍欠）。
6. 等老板命令 commit（建议按任务分组提交，配装对比修复可独立成一条）。

## 十、2026-10-25 追加轮

1. **自制上游散乱排布修复**（用户实测反馈）：根因=`addFuncNode` 会把新节点「钉」在落位坐标（手动位置语义，doLayout 里 pinned 跳过重排），叠加手改坐标+钉 target 三层失误。修法=自制路径创建紫节点后解除钉住、不钉 target、删手改坐标，完全交给全局分层。无头双例验证（太阳石碎片/红杉弩）。
2. **导出码压缩**（玩家私聊发不出去）：`utils/planCode.ts`——瘦身（丢 x/y/快照）+ deflate-raw + base64url，前缀 `1:`，旧码导入全兼容。实测贤者之路 8 节点链 2300+ → **621 字符（-73%）**，导出→导入回环验证。顺手修 zh-cn 缺「已导入配方 {0}」词条。
3. **卖点对比**（玩家需求「卖瞄准护腕还是搓到暗影/神射」）：`utils/exitCompare.ts`（每个产物节点=卖点：深拷贝剪祖先子图→出线剪断变出售叶→varKind 重扫→子图重解配平，搭头产物照卖）+ `ExitComparePanel.vue`（用时占比下方，600ms 防抖自动算，gameData 空守卫）+ 三语。实测贤者之路链：贤者之石 161M 最优 > 星光碎片 7.93M > 月亮石 146K > 原料直卖 −212M。坑：驱动行 rowUid 不能清；仅 tri 回流输入的原料要排除出候选。
4. **线上数据疑云裁决**：线上 game data=v1.20260309 确实 7 个月没更新，但逐项 diff 证明实际影响≈零（+9 公会物品不可交易、38 配方仅 name 字段 (R)↔★、marketplaceLimits 缺失但代码不读、强化两表/配方内容逐字节相同）。降级为卫生项：下次发版顺手推 0927 数据 + 修 update-data.yml 停摆 + deploy 保留逻辑（market 保留、data.json 跟新构建）。市场数据每小时正常。
5. **内存排查结论**：无泄漏（clearAllCaches 覆盖 7/8 缓存+1 个自清；市场刷新即清）。峰值画像：首页基线 106MB、jungle 页 +188MB（全装备强化矩阵）、multistep +120MB（演示链 DOM）。砍峰值=大手术，暂不做。
6. **暴饮之囊追查**：机制已实锤=drinkConcentration 0.1 基础+0.002/级×乘数，站点 buildBuffMap 线性建模一直在算（茶级=flatBoost×(1+浓度)）。争议=游戏端可能离散取整（5×1.1=5.5→生效 6 级）。**等用户游戏内验证 +7/+10 超级茶等级是整数跳还是小数**；若取整→加一行 Math.floor/ceil。
7. **task11/12 审阅**：gcaxe「税前/税后多步配方自动推荐」需求史。可偷：紧凑配方码（已做）/分页/搜索参数化；自动推荐主功能与「纯模拟不推荐」定位冲突，慎入。

### 10-25 待办增量

- 用户游戏内验证暴饮取整（10 秒）
- B 类自制（碎/转化）真机 1 分钟：全屏加星光碎片→获取方式→转化·太阳石
- 发布时：data/data.json 推 gh-pages + update-data.yml 修复
- vitest 的 A/B/C 决定仍在等

## 十一、2026-11-01 追记：B 类来源 6 条上限截断 bug（已修）

- **现象**：无头数据层验证发现 `findProducingSourcesOf(星光碎片)` 不含「转化·太阳石」——游戏数据实锤太阳石转化主产物=星光碎片 x10（琥珀/紫水晶仅 x1），却缺席。
- **根因**：`recipes.ts` push() 里 `list.length >= 6` 上限，星光碎片真实来源 28 条（8 转化+20 碎），按 JSON 顺序第 7 条起被静默丢弃，太阳石排后面被截。
- **修复**：删掉上限行（全游戏最大来源数=brewing_essence 71 条，下拉靠滚动可控）；同 dedup 防重仍在。
- **验证**：无头重跑=28 条含 `/items/sunstone`、pageErrors 0；eslint/vue-tsc 绿。备份=备份-20261101（滚动 3 份已清 1008）。
- **待用户真机**：HMR 已推送，选「转化·太阳石」后 resolveFuncB 展开+reattachAutoOutput 的运行时路径仍未目验过。

## 十二、2026-11-01 追记②：自制转化后节点堆叠（已修，用户实测反馈）

- **现象**（用户真机）：添加星光碎片→获取方式选「转化·太阳石」后几个节点窗口叠在一起。
- **无头复现**（走用户真实路径 `addRow(true)`）：星光碎片红节点被钉在视野中央 (657,678)，正好压在演示链第二层绿节点行 (y=646) 上——2 对盒子相交。归因两条独立缺口：
  1. `placeInViewport`（添加物品落点）不做避让，视口中央有节点就往上砸；
  2. UI 路径 `addRow(true)` 把目标钉住（手动位语义），而 doLayout 分槽不感知钉住节点的实际坐标；自制是结构性变更却只解钉了紫节点没解目标（10-25 修复的盲区，当时验证走的是 `addRow(false)` 无钉路径）。
     另有第三隐患：`applyResolvedRecipe` 里全部产物绿节点初始坐标同一 `(func.x, func.y+200)`，自动排版一关就永久同点堆叠。
- **修复**（useMultistepGraph.ts）：
  1. 新增 `dodgeDownstream(node)`——沿流向顺移直到与现有节点盒子不相交（留 LAYOUT_X_GAP）；`addRow(viewport=true)` 落点吸附后调用；
  2. `selfMakeUpstream` 解钉紫节点的同时**解钉目标节点**（结构性变更交给全局分层，与 10-25 哲学对齐）；
  3. `applyResolvedRecipe` 输入/输出节点出生位按扇形索引铺开（输入在紫节点上游侧、产物在下游侧，间距=卡片宽+X_GAP），自动排版关闭时也不再同点出生。
- **验证**（Edge 无头，走组件实例直调 graph API，脚本 %TEMP%\pptr-milk2\repro-b-stacking.mjs 及变体，截图 Desktop\测试截图-利润网-20261101\）：用户路径 0 重叠；自动排版关 0 重叠且出生位扇形；A 类回归（crushed_sunstone←制造·太阳石）0 重叠 0 报错。eslint/vue-tsc 绿。
- **无头新技巧**：`#app.__vue_app__` 存在但元素上无 `__vue_parent_component`；递归 vnode 树（component.subTree+suspense+children 数组）找 `setupState.graph`（含 selfMakeUpstream 的即 multistep 实例）；注意 composable 不返回 `positions`（内部状态，外部拿不到）。
- **2026-11-01 追记③：获取方式下拉「自制」按操作类型分组（已实施，用户拍板方案A）**：GraphNode.vue 拆三个 el-option-group——「自制·转化」（组内按目标产出量降序，>1 显示「（产出×N）」角标；**数据实锤贤者之石转化=星光碎片×50000 排第一**，太阳石×10 第二）、「自制·分解」（站内既有词，弃用「碎」自造词）、「自制·制作」（保留「动作·来源」标签）；选项带来源物品图标。词条补 zh-cn/zh-tw「制作」。无头全链路验证：下拉打开、29 项分组正确、点「太阳石（产出×10）」→ selfMakeUpstream → 0 重叠 0 报错（截图同目录）。
- **2026-11-01 追记④：暴饮之囊取整争议销账（用户游戏内实测）**：缝纫茶=缝纫等级+3.39、超级缝纫茶=+6.77——**游戏显示小数不取整**；反推 3×1.13=3.39、6×1.13=6.78≈6.77（浓度乘数1.13=0.1基础+0.002×15级），与站点 buildBuffMap 线性公式吻合。**零代码改动，建模正确，此议题关闭**。
- **2026-11-01 追记⑤：自制分组改折叠式（用户第二轮反馈「要收起来的」）**：el-option-group 常开改为组头行+点开展开——下拉初始只有「购买」+三个组头「自制·转化（8）/自制·分解（20）/自制·制作（N）」（带数量+▸箭头旋转），点组头展开组内选项（每节点独立记忆 expandedGroups）；组头样式必须走全局 style 块（teleport 老坑）。无头验证：初始 1 选项+2 组头、点开转化出 8 项、点太阳石全链路 0 重叠 0 报错（截图「自制分组-折叠展开后.png」）。
- **2026-11-01 追记⑥（挂起，用户说处理下个问题）**：用户反馈「拖动后整体乱，想要可勾选的统一对齐选项」。现状：拖动已带 20px 网格吸附（NodeCanvas onMove）；**autoLayout 开关未在 UI 暴露**（全站无模板引用）；`setAutoLayout(true)` 本身=清空手动钉位+整体重排，直接接个 el-checkbox 就是现成的「一键对齐」。待用户回来拍板交互形态（锁定不可拖 / 勾上即整理 / 整理按钮）。

## 十三、2026-11-01 轮状态汇总（当日四项收尾后）

当日完成：①B类来源6条上限截断修复（第十一节）②自制转化节点堆叠三缺口修复（第十二节）③获取方式下拉按操作类型分组+④折叠式改版（第十二节追记③⑤）⑤暴饮之囊验证销账（追记④）。质量门：eslint/vue-tsc 全绿（本轮改动文件：recipes.ts / useMultistepGraph.ts / GraphNode.vue / zh-cn.ts / zh-tw.ts）。备份=milkonomy-work-备份-20261101。

剩余待办：

1. vitest 三选一（A=装 Node22 推荐 / B=升 vitest3 / C=跳过）——全量对拍测试唯一拦路虎。
2. 用户硬刷新后复核星光碎片获取方式下拉（29 项分组）——待回报；若仍空需 F12 红字。
3. 发布时统一补：changelog/公告/版本号、data.json 推 gh-pages + update-data.yml 修停摆、链条页指南配图 p11/p11_2、「自制+拖引脚」词条。
4. 挂起：贤者镜方案B（等游戏内兑换价）、自制上游两已知限制扩展、gcaxe task11/12（定位冲突慎入）。
5. 等老板 commit 命令（建议按任务分组：截断修复/堆叠修复/分组/词条 各一条，或合并为一条 2026-11-01 轮）。

## 十四、2026-11-01 追记⑦：vitest 全量测试复绿——「Node24 不兼容」是误诊，真凶=glob include

- **结论**：`npm test`（系统 Node 24）现已全绿：**5 文件 8 测试通过 + 1 刻意 skip**（gen-preset-plans 的生成器步骤，更新预置时手动开跑）。两条关键对拍：链条页(分解/转化) vs 超炼页 42s ✓、链条页 vs 首页利润 profitPP 恒等式 ✓。Node 22.14.0 也验证过同样全绿（比 24 慢 15 秒），**无需装 Node 22**（已下载又删除）。
- **真凶**：`test.include` 用 glob（`tests/**/*.test.{ts,js}` 或 `tests/*.test.ts`）时，vitest 2.1.8 全部 worker 在 fetch /@vite/env 的 birpc 上 60 秒超时吊死（总时长 65-80s、错误数=worker 数）；**同样的文件清单写成显式路径数组就正常**。与 Node 版本、代理、防火墙、worker_threads、happy-dom、dev server、插件链全部无关（逐一证伪）。
- **修复**：vite.config.ts 的 test.include 改成 6 个显式路径+注释（新增测试文件要手动补清单）。
- **排查路径留档**（下次别再走弯路）：最小配置→二分插件（全清白）→二分 base/define/build（全清白）→include 单文件 vs 多文件 vs glob 显式清单定位。bisect 用的临时配置已删。
- **顺带修正**：10-24 第七节「Node v24.16.0 × vitest 2.1.8 不兼容」结论作废。

## 十五、2026-11-08 追记：卷轴（封印）成本口径拍板与标注

- **需求**：用户提出「添加使用卷轴的利润计算+可勾选」。核查结论：**勾选与 buff 传导早已上线**（v2.1/v2.3 时代的「封印」卡片，ActionConfig.vue；buff 经 buildBuffMap player/index.ts:436-448 按动作类型摊入，全站生效），唯一缺口=**成本白嫖**（茶有摊销 getTeaIngredientList，卷轴没有）。
- **用户拍板**：成本计 0，界面标注。依据：卷轴（seal_of_*）与迷宫代币均不可交易（marketplaceLimits 无此二者，无市价可扣）；每张 buff 30 分钟=每小时 2 张，若将来要实扣成本，按此速率摊（复用茶的模式，注意卷轴不受暴饮浓度影响）。
- **改动**：ActionConfig.vue 封印卡片 header 下加灰色小字「勾选后卷轴的效果会算进利润；卷轴本身的成本没有算进去（卷轴不能交易，没有市价）」+ 三语词条（en/zh-cn/zh-tw）。备份=milkonomy-work-备份-20261108（滚动 2 份：1101+1108）。
- **顺带甄别存档（wiki）**：官方 wiki=milkywayidle.wiki.gg（fandom 已死）；其 Foraging 技能页「数量=Random×(1+采集加成)」乘法公式与自家 Gathering/Gathering_Quantity 专页（floor+mod 加法）矛盾，我站 gather.ts:55 加法口径与专页一致判为对；采集区掉落=每产物独立 30% 判定，wiki 技能页漏标概率（照它算采集区利润虚高约 3.3 倍）；essence/稀有掉率/速度公式/效率语义/4% 税已逐项对官方 data.json 核对全对。10 分钟实测裁决法：喝 15% 采集茶采糖 500 次，加法口径仅 +2%，乘法 +15%。
