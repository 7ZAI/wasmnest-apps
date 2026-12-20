/**
 * 自动保存控制器（实时防抖 / 失焦 / 手动；无框架依赖，供界面与无头测试复用）
 *
 * - `schedule(id, content)` 在每次输入后调用：实时模式重置防抖计时器；
 * - `flushOnBlur()` 在编辑器失焦时调用：仅失焦模式且存在未保存内容时落盘；
 * - `saveNow(id, content)` 供 Ctrl+S / 切换笔记前强制保存，任何模式下都生效；
 * - 保存失败时状态置 `error`，但**不丢弃**待保存内容。
 *
 * **并发纪律**：
 * 1. 所有落盘串行化（`saveChain`）——防抖 / 保存 / 切换笔记 / 插入分隔符可能同时
 *    触发保存，两次写乱序会让旧内容后落、覆盖新内容；
 * 2. 保存完成只在待保存目标仍等于本次目标时清空并置 `saved`。保存期间继续输入会把
 *    待保存内容推进到新内容；此时旧保存完成不能清空待保存标记，否则新内容再也不会
 *    被防抖计时器取到（状态栏还会谎报「已保存」）。
 */
import {
  MAX_AUTO_SAVE_DEBOUNCE,
  MIN_AUTO_SAVE_DEBOUNCE,
  type AutoSaveMode,
  type SaveStatus,
} from "./types";

export interface AutoSaveOptions {
  mode: () => AutoSaveMode;
  debounceMs: () => number;
  save: (id: string, content: string) => Promise<void>;
  scheduler?: (fn: () => void, delay: number) => unknown;
  clearScheduler?: (handle: unknown) => void;
  /** 状态或错误变化时回调（界面把状态同步到 signal） */
  onChange?: () => void;
}

interface PendingSave {
  id: string;
  content: string;
}

function sameTarget(a: PendingSave, b: PendingSave): boolean {
  return a.id === b.id && a.content === b.content;
}

export class AutoSaveController {
  status: SaveStatus = "idle";
  lastError: string | null = null;

  private readonly options: AutoSaveOptions;
  private timer: unknown = null;
  private pending: PendingSave | null = null;
  /** 落盘串行链：保证写入顺序与调用顺序一致（失败不断链） */
  private saveChain: Promise<void> = Promise.resolve();

  constructor(options: AutoSaveOptions) {
    this.options = options;
  }

  private notify(): void {
    this.options.onChange?.();
  }

  private scheduleFn(fn: () => void, delay: number): unknown {
    const scheduler = this.options.scheduler;
    if (scheduler) return scheduler(fn, delay);
    return setTimeout(fn, delay);
  }

  private clearFn(handle: unknown): void {
    const clear = this.options.clearScheduler;
    if (clear) {
      clear(handle);
      return;
    }
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  }

  cancel(): void {
    if (this.timer !== null) {
      this.clearFn(this.timer);
      this.timer = null;
    }
  }

  private clampDelay(delay: number): number {
    if (!Number.isFinite(delay)) return MIN_AUTO_SAVE_DEBOUNCE;
    return Math.min(MAX_AUTO_SAVE_DEBOUNCE, Math.max(MIN_AUTO_SAVE_DEBOUNCE, delay));
  }

  /** 立即保存；返回是否成功（失败不抛，状态可展示） */
  async saveNow(id: string, content: string): Promise<boolean> {
    this.cancel();
    const target: PendingSave = { id, content };
    this.pending = target;
    this.status = "saving";
    this.lastError = null;
    this.notify();

    const job = this.saveChain.then(() => this.options.save(id, content));
    // 单次失败不能断链：下一次保存仍要能执行；错误由本次调用的 catch 呈现
    this.saveChain = job.catch(() => {});

    try {
      await job;
      if (this.pending && sameTarget(this.pending, target)) {
        this.pending = null;
        this.status = "saved";
        this.notify();
      }
      return true;
    } catch (error) {
      this.status = "error";
      this.lastError = error instanceof Error ? error.message : String(error);
      this.notify();
      return false;
    }
  }

  /** 内容变化后调度（实时模式防抖；其余模式只标记未保存） */
  schedule(id: string, content: string): void {
    this.pending = { id, content };
    this.status = "unsaved";
    this.notify();
    if (this.options.mode() !== "realtime") return;
    this.cancel();
    this.timer = this.scheduleFn(() => {
      this.timer = null;
      const current = this.pending;
      if (current) void this.saveNow(current.id, current.content);
    }, this.clampDelay(this.options.debounceMs()));
  }

  /** 编辑器失焦：失焦模式下落盘未保存内容（重复落盘同一内容是幂等的） */
  flushOnBlur(): void {
    if (this.options.mode() !== "onBlur") return;
    const current = this.pending;
    if (current) void this.saveNow(current.id, current.content);
  }

  /** 是否有尚未落盘的内容 */
  hasPending(): boolean {
    return this.pending !== null;
  }
}
