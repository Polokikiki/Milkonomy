import type { MultistepPlan } from "../types"

/** 导出码 v1：瘦身 JSON + deflate-raw 压缩 + base64url，前缀 "1:"；旧码（裸 base64 JSON）导入兼容 */
const V1_PREFIX = "1:"

function slimForExport(plan: MultistepPlan) {
  const nodes = plan.nodes.map((n) => {
    const rest: Record<string, unknown> = { ...n }
    delete rest.x
    delete rest.y
    return rest
  })
  return { name: plan.name, rows: plan.rows, nodes, wires: plan.wires }
}

function b64urlEncode(bytes: Uint8Array): string {
  let s = ""
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function b64urlDecode(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/")
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function deflate(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function inflate(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"))
  return await new Response(stream).text()
}

export async function encodePlanCode(plan: MultistepPlan): Promise<string> {
  try {
    return V1_PREFIX + b64urlEncode(await deflate(JSON.stringify(slimForExport(plan))))
  } catch {
    // 旧内核（iOS<16.4 等）没有 CompressionStream("deflate-raw")：退回旧格式（完整 JSON 的裸 base64，与改造前的导出码逐字节同口径），任何版本都能导入
    return btoa(unescape(encodeURIComponent(JSON.stringify(plan))))
  }
}

/** 形状校验：合法 JSON 不等于配方（误粘别的码），放行会把当前画布清空还提示导入成功 */
function assertPlan(value: unknown): MultistepPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not a plan")
  const plan = value as Partial<MultistepPlan>
  if (!Array.isArray(plan.nodes) || !Array.isArray(plan.wires)) throw new Error("not a plan")
  if (plan.rows !== undefined && !Array.isArray(plan.rows)) throw new Error("not a plan")
  return plan as MultistepPlan
}

export async function decodePlanCode(code: string): Promise<MultistepPlan> {
  const text = code.trim()
  if (text.startsWith(V1_PREFIX)) {
    const plan = assertPlan(JSON.parse(await inflate(b64urlDecode(text.slice(V1_PREFIX.length)))))
    for (const n of plan.nodes) {
      if (n.x == null) n.x = 0
      if (n.y == null) n.y = 0
    }
    return plan
  }
  return assertPlan(JSON.parse(decodeURIComponent(escape(atob(text)))))
}
