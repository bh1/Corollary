import { runTask } from '../calc/engine'
import type { Task, TaskResult } from '../calc/engine'
import type { FireInputs } from '../types/index'

interface Chunk { id: number; tasks: readonly Task[] }
interface ChunkResult { id: number; results: TaskResult[] }

/** A helper's side: runs each chunk of tasks it is sent on the plan `I` and sends the results back. */
export function serveTasks(I: FireInputs, port: MessagePort): void {
  port.onmessage = (e: MessageEvent<Chunk>) => {
    port.postMessage({ id: e.data.id, results: e.data.tasks.map(t => runTask(I, t)) } satisfies ChunkResult)
  }
}

/**
 * Shares batches of tasks between the helpers at the other end of `ports`. The returned `ask` resolves to the results in
 * the batch's own order, whichever helper finished first. One batch at a time. `onTask` is called as results come in.
 */
export function shareTasks(ports: readonly MessagePort[], onTask?: (task: Task) => void): (tasks: readonly Task[]) => Promise<TaskResult[]> {
  return tasks => new Promise(resolve => {
    const results = new Array<TaskResult>(tasks.length)
    let next = 0
    let left = tasks.length
    if (left === 0) { resolve(results); return }
    const send = (port: MessagePort): void => {
      if (next >= tasks.length) return
      // Large chunks first and single tasks at the end, so the helpers finish the batch together.
      const size = Math.ceil((tasks.length - next) / (2 * ports.length))
      port.postMessage({ id: next, tasks: tasks.slice(next, next + size) } satisfies Chunk)
      next += size
    }
    for (const port of ports) {
      port.onmessage = (e: MessageEvent<ChunkResult>) => {
        e.data.results.forEach((r, i) => {
          results[e.data.id + i] = r
          onTask?.(tasks[e.data.id + i]!)
        })
        left -= e.data.results.length
        if (left === 0) resolve(results)
        else send(port)
      }
      send(port)
    }
  })
}
