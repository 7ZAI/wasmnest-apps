/** 最小测试替身：可调用 fn（带 .mock.calls）与轮询 waitFor（替代 vitest 的 vi） */
export interface MockFn<A extends unknown[] = unknown[], R = unknown> {
  (...args: A): R;
  mock: { calls: A[] };
}

export function fn<A extends unknown[] = unknown[], R = unknown>(
  impl?: (...args: A) => R,
): MockFn<A, R> {
  const calls: A[] = [];
  const wrapped = ((...args: A) => {
    calls.push(args);
    return impl ? impl(...args) : (undefined as R);
  }) as MockFn<A, R>;
  wrapped.mock = { calls };
  return wrapped;
}

export async function waitFor(condition: () => void, timeout = 3000): Promise<void> {
  const started = Date.now();
  // 轮询直到断言通过或超时（替代 vi.waitFor）
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      condition();
      return;
    } catch (error) {
      if (Date.now() - started > timeout) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
  }
}
