import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { effectScope } from "vue"
import { useLatestTask } from "@/common/composables/useLatestTask"

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe("页面数据刷新调度", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("合并同一轮数据就绪与预设变更", async () => {
    const scope = effectScope()
    const task = vi.fn(async () => {})
    const refresh = scope.run(() => useLatestTask(task))!
    refresh()
    refresh()
    refresh()
    await vi.advanceTimersByTimeAsync(299)
    expect(task).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(task).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it("不并发计算，过期结果不落地，随后按最新状态补算一次", async () => {
    const scope = effectScope()
    const gate = deferred()
    const applied: number[] = []
    let calls = 0
    let firstIsCurrent!: () => boolean
    const refresh = scope.run(() => useLatestTask(async (isCurrent) => {
      const call = ++calls
      if (call === 1) {
        firstIsCurrent = isCurrent
        await gate.promise
      }
      if (isCurrent()) applied.push(call)
    }))!
    refresh()
    await vi.advanceTimersByTimeAsync(300)
    expect(firstIsCurrent()).toBe(true)
    refresh()
    refresh()
    expect(firstIsCurrent()).toBe(false)
    await vi.advanceTimersByTimeAsync(600)
    expect(calls).toBe(1)
    gate.resolve()
    await vi.advanceTimersByTimeAsync(300)
    expect(calls).toBe(2)
    expect(applied).toEqual([2])
    scope.stop()
  })

  it("离开页面时取消排队任务，丢弃正在运行的结果", async () => {
    const scope = effectScope()
    const gate = deferred()
    const applied = vi.fn()
    const task = vi.fn(async (isCurrent: () => boolean) => {
      await gate.promise
      if (isCurrent()) applied()
    })
    const refresh = scope.run(() => useLatestTask(task))!
    refresh()
    await vi.advanceTimersByTimeAsync(300)
    refresh()
    scope.stop()
    gate.resolve()
    refresh()
    await vi.advanceTimersByTimeAsync(600)
    expect(task).toHaveBeenCalledTimes(1)
    expect(applied).not.toHaveBeenCalled()
  })

  it("失败后释放执行状态，下一次刷新可以重试", async () => {
    const scope = effectScope()
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const task = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("failed")).mockResolvedValue(undefined)
    const refresh = scope.run(() => useLatestTask(task))!
    refresh()
    await vi.advanceTimersByTimeAsync(300)
    refresh()
    await vi.advanceTimersByTimeAsync(300)
    expect(task).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledTimes(1)
    scope.stop()
  })
})
