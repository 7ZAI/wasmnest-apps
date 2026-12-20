/**
 * 响应事件流（协议与 pi-ai 的 EventStream / AssistantMessageEventStream 同形）
 *
 * 负载是 `AssistantMessageEvent`：`done` / `error` 为终止事件；`result()` 等终止
 * 事件的最终消息；异步迭代按 push 顺序消费。`AssistantMessageEventStream` 记录
 * 每次响应耗时（`durationMs`），仅当消息没有自带耗时且时间戳不早于流创建时。
 */
import type { AssistantMessage, AssistantMessageEvent } from '../pi/types'

interface QueueItem<T> {
  value: T | undefined
  done: boolean
}

class FifoQueue<T> {
  private incoming: T[] = []
  private outgoing: T[] = []

  get length(): number {
    return this.incoming.length + this.outgoing.length
  }

  enqueue(value: T): void {
    this.incoming.push(value)
  }

  dequeue(): T | undefined {
    if (this.outgoing.length === 0) {
      while (this.incoming.length > 0) {
        const next = this.incoming.pop()
        if (next !== undefined) this.outgoing.push(next)
      }
    }
    return this.outgoing.pop()
  }
}

type Waiter<T> = (result: QueueItem<T>) => void

export class EventStream<T, R = T> implements AsyncIterable<T> {
  private queue = new FifoQueue<T>()
  private waiting = new FifoQueue<Waiter<T>>()
  protected done = false
  private finalResultPromise: Promise<R>
  private resolveFinalResult!: (value: R) => void
  private isComplete: (event: T) => boolean
  private extractResult: (event: T) => R

  constructor(isComplete: (event: T) => boolean, extractResult: (event: T) => R) {
    this.isComplete = isComplete
    this.extractResult = extractResult
    this.finalResultPromise = new Promise<R>((resolve) => {
      this.resolveFinalResult = resolve
    })
  }

  push(event: T): void {
    if (this.done) return
    if (this.isComplete(event)) {
      this.done = true
      this.resolveFinalResult(this.extractResult(event))
    }
    const waiter = this.waiting.dequeue()
    if (waiter) {
      waiter({ value: event, done: false })
    } else {
      this.queue.enqueue(event)
    }
  }

  end(result?: R): void {
    this.done = true
    if (result !== undefined) this.resolveFinalResult(result)
    while (this.waiting.length > 0) {
      const waiter = this.waiting.dequeue()
      waiter?.({ value: undefined, done: true })
    }
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    while (true) {
      if (this.queue.length > 0) {
        yield this.queue.dequeue() as T
      } else if (this.done) {
        return
      } else {
        const result = await new Promise<QueueItem<T>>((resolve) => this.waiting.enqueue(resolve))
        if (result.done) return
        yield result.value as T
      }
    }
  }

  result(): Promise<R> {
    return this.finalResultPromise
  }
}

/**
 * 单条助手响应的事件流。终止事件（`done` / `error`）的最终消息补上 `durationMs`。
 */
export class AssistantMessageEventStream extends EventStream<
  AssistantMessageEvent,
  AssistantMessage
> {
  private startedAt = Date.now()
  private startedAtMonotonic = performance.now()

  constructor() {
    super(
      (event) => event.type === 'done' || event.type === 'error',
      (event) => {
        if (event.type === 'done') return event.message
        if (event.type === 'error') return event.error
        throw new Error('Unexpected event type for final result')
      },
    )
  }

  push(event: AssistantMessageEvent): void {
    if (event.type === 'done') this.time(event.message)
    else if (event.type === 'error') this.time(event.error)
    super.push(event)
  }

  end(result?: AssistantMessage): void {
    if (result !== undefined) this.time(result)
    super.end(result)
  }

  private time(message: AssistantMessage): void {
    if (this.done || message.durationMs !== undefined || message.timestamp < this.startedAt) return
    message.durationMs = Math.max(0, Math.round(performance.now() - this.startedAtMonotonic))
  }
}

export function createAssistantMessageEventStream(): AssistantMessageEventStream {
  return new AssistantMessageEventStream()
}
