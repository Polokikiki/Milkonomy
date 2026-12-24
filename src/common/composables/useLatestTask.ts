import { debounce } from "lodash-es"
import { onScopeDispose } from "vue"

/** 合并短时间内的刷新；串行执行，并让调用方拒绝已过期的结果。 */
export function useLatestTask(task: (isCurrent: () => boolean) => Promise<void>, delay = 300) {
  let revision = 0
  let running = false
  let disposed = false
  const run = debounce(async () => {
    if (running || disposed) return
    running = true
    const current = revision
    const isCurrent = () => !disposed && current === revision
    try {
      await task(isCurrent)
    } catch (error) {
      if (isCurrent()) console.error(error)
    } finally {
      running = false
      if (!disposed && current !== revision) run()
    }
  }, delay)

  onScopeDispose(() => {
    disposed = true
    revision++
    run.cancel()
  })

  return () => {
    if (disposed) return
    revision++
    run()
  }
}
