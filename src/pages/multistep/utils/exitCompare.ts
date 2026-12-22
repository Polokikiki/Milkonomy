import type { GraphNode, GraphWire, UpupItemRow } from "../types"
import { balanceAndMutate } from "./balance"

export interface ExitRow {
  nodeId: string
  hrid: string
  hourlyProfit: number | null
  dailyProfit: number | null
  profitRate: number
  /** 当前图里已经是出售叶（无下游） */
  isCurrentExit: boolean
}

/**
 * 卖点对比：枚举每个产物节点作为「卖到这里为止」的整链利润。
 * 每个卖点 = 深拷贝图剪到该节点及其祖先 → 该节点出线剪掉变出售叶 →
 * 沿途紫节点的搭头产物留作出售叶（出线一并剪断，照卖）→
 * 重扫 varKind（下游全被剪掉的中间节点原地变绿计收入）→ 子图重解配平。
 * 同炉搭头产物在游戏里必然一并产出，照卖才与实际一致。
 */
export function computeExitComparison(nodes: GraphNode[], wires: GraphWire[], rows: UpupItemRow[]): ExitRow[] {
  const nodeById = new Map(nodes.map(n => [n.id, n]))
  const candidates = nodes.filter(n => n.kind === "var" && n.hrid && n.varKind !== "red"
    && wires.some(w => w.toPinId.startsWith(`${n.id}:in:`) && !w.toPinId.endsWith(":tri")))
  const out: ExitRow[] = []
  for (const exit of candidates) {
    const kept = new Set<string>([exit.id])
    const queue = [exit.id]
    while (queue.length) {
      const id = queue.shift()!
      for (const w of wires) {
        if (w.toPinId.split(":")[0] !== id) continue
        const srcId = w.fromPinId.split(":")[0]
        if (srcId !== id && !kept.has(srcId)) {
          kept.add(srcId)
          queue.push(srcId)
        }
      }
    }
    // 搭头照卖：保留下来的紫节点，其不在上游闭包里的直接产物留作出售叶
    const byProducts = new Set<string>()
    for (const w of wires) {
      const src = nodeById.get(w.fromPinId.split(":")[0])
      const dstId = w.toPinId.split(":")[0]
      if (src?.kind === "func" && kept.has(src.id) && !kept.has(dstId) && nodeById.get(dstId)?.kind === "var") {
        kept.add(dstId)
        byProducts.add(dstId)
      }
    }
    // 卖点与搭头出线全剪：卖点不再被下游加工，搭头不再继续处理
    const cutFrom = new Set<string>([exit.id, ...byProducts])
    const cNodes: GraphNode[] = JSON.parse(JSON.stringify(nodes.filter(n => kept.has(n.id))))
    const cWires: GraphWire[] = wires
      .filter(w => kept.has(w.fromPinId.split(":")[0]) && kept.has(w.toPinId.split(":")[0])
        && !cutFrom.has(w.fromPinId.split(":")[0]))
      .map(w => ({ ...w }))
    const keptRowUids = new Set(cNodes.filter(n => n.rowUid != null).map(n => n.rowUid))
    // 行对象浅拷贝：balanceAndMutate 会回写 rows[0].count，不能让它碰到原图的行
    let cRows: UpupItemRow[] = rows.filter(r => keptRowUids.has(r.uid)).map(r => ({ ...r }))
    // 驱动行沿用原图第一行（在子图内时），否则取第一个存活行
    const origDriverUid = rows[0]?.uid
    const idx = cRows.findIndex(r => r.uid === origDriverUid)
    if (idx > 0) cRows = [cRows[idx], ...cRows.filter((_, i) => i !== idx)]
    // 重扫 varKind/三角标记：出线被剪光的节点原地转绿计入收入，购买行仅红节点保留
    for (const v of cNodes) {
      if (v.kind !== "var") continue
      // 与 maintainInvariants 同口径：只认 in:main / out:main。回流线接进购买节点时若也算「有输入」，
      // 驱动红节点会被误判成蓝色，购买成本整笔漏计，卖点利润虚高
      const hasIn = cWires.some(w => w.toPinId === `${v.id}:in:main`)
      const hasOut = cWires.some(w => w.fromPinId === `${v.id}:out:main`)
      v.varKind = hasIn && hasOut ? "blue" : hasIn ? "green" : "red"
      if (!cWires.some(w => w.toPinId === `${v.id}:in:tri`)) v.triIn = false
      if (!cWires.some(w => w.fromPinId === `${v.id}:out:tri`)) v.triOut = false
    }
    const res = balanceAndMutate(cNodes, cWires, cRows)
    out.push({
      nodeId: exit.id,
      hrid: exit.hrid!,
      hourlyProfit: res.hourlyProfit,
      dailyProfit: res.dailyProfit,
      profitRate: res.profitRate,
      isCurrentExit: !wires.some(w => w.fromPinId.startsWith(`${exit.id}:out:`))
    })
  }
  return out.sort((a, b) => (b.hourlyProfit ?? -1e18) - (a.hourlyProfit ?? -1e18))
}
