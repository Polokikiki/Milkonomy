/**
 * 链条导入/导出码：v1 压缩码往返、旧码兼容、非配方 JSON 拒绝、旧内核导出回退
 *
 * 背景：导入码只做 JSON.parse，误粘「是合法 JSON 但不是配方」的码会把当前画布清空，
 * 还提示导入成功且无法撤销。decodePlanCode 现在校验形状，不合规一律按「导入码无效」处理。
 *
 * 运行：npx vitest run tests/multistep-plan-code.test.ts
 */
import type { MultistepPlan } from "@/pages/multistep/types"
import { afterEach, describe, expect, it, vi } from "vitest"
import { decodePlanCode, encodePlanCode } from "@/pages/multistep/utils/planCode"

const legacyEncode = (value: unknown) => btoa(unescape(encodeURIComponent(JSON.stringify(value))))

const plan: MultistepPlan = {
  name: "测试方案",
  rows: [{ uid: 1, hrid: "/items/cheese_sword", count: 1 }],
  nodes: [
    { id: "node1", kind: "var", varKind: "red", hrid: "/items/cheese_sword", rowUid: 1, x: 120, y: 40 },
    { id: "node2", kind: "func", hrid: "", funcClass: "B", mainItemHrid: "/items/cheese_sword", actionHrid: "/actions/alchemy/decompose", x: 120, y: 240 }
  ],
  wires: [{ id: "wire1", fromPinId: "node1:out:main", toPinId: "node2:in:main" }],
  savedAt: 1760000000000
}
const slim = { name: plan.name, rows: plan.rows, nodes: plan.nodes.map(({ x: _x, y: _y, ...rest }) => ({ ...rest, x: 0, y: 0 })), wires: plan.wires }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("planCode 导出码", () => {
  it("v1 码：1: 前缀 + base64url，可原样导回且节点坐标归零", async () => {
    const code = await encodePlanCode(plan)
    expect(code.startsWith("1:")).toBe(true)
    expect(/^[\w-]+$/.test(code.slice(2))).toBe(true)
    // 中文名与二进制内容都能无损往返
    expect(await decodePlanCode(code)).toEqual(slim)
  })

  it("旧码（完整 JSON 的裸 base64）仍可导入", async () => {
    expect(await decodePlanCode(legacyEncode(plan))).toEqual(plan)
    // 首尾空白容错
    expect(await decodePlanCode(`  ${legacyEncode(plan)}\n`)).toEqual(plan)
  })

  it("不是配方的码一律拒绝：坏 base64 / 坏压缩 / 合法 JSON 但非配方", async () => {
    for (const bad of ["abc", "1:zzzz", "", legacyEncode({ foo: 1 }), legacyEncode([]), legacyEncode(null), legacyEncode({ nodes: "x", wires: [] }), legacyEncode({ nodes: [], wires: [], rows: 1 })]) {
      await expect(decodePlanCode(bad)).rejects.toThrow()
    }
  })

  it("旧内核没有 CompressionStream：导出退回旧格式，任何版本都能导入", async () => {
    vi.stubGlobal("CompressionStream", undefined)
    const code = await encodePlanCode(plan)
    expect(code.startsWith("1:")).toBe(false)
    expect(await decodePlanCode(code)).toEqual(plan)
  })
})
