// server/lib/lock.ts
// Per-Lot FIFO promise-chain mutex (D-004).
//
// LotLockManager guarantees that all Bid/ProxyBid submissions for a given lot
// execute serially in the exact order they arrived at the mutex, regardless of
// async delays inside each handler. This is the in-process layer; the DB layer
// uses SELECT ... FOR UPDATE inside each transaction for defense-in-depth.
//
// Design:
//   - `tails`  — Map<lotId, Promise<void>> chaining each new task onto the last.
//   - `counts` — Map<lotId, number> tracking active+queued count for the scheduler.
//
// The scheduler (D-005) calls hasActiveOrQueued(lotId) before closing a lot.
// A lot is not closed while any bid is in-flight or queued.

export class LotLockManager {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly counts = new Map<string, number>();

  /**
   * Runs `fn` exclusively for `lotId`, serialized in FIFO arrival order.
   * Returns the value fn resolves to, or re-throws if fn rejects.
   */
  runExclusive<T>(lotId: string, fn: () => Promise<T>): Promise<T> {
    // Increment synchronously before the first await so hasActiveOrQueued
    // is accurate the moment the caller schedules the task.
    this.counts.set(lotId, (this.counts.get(lotId) ?? 0) + 1);

    const previous = this.tails.get(lotId) ?? Promise.resolve();

    // We need two independent promise handles for the same work:
    //   1. `result`  — returned to the caller (carries T or rejection).
    //   2. `nextTail`— stored in tails; must ALWAYS resolve (never reject)
    //                  so the queue never stalls on a failed task.
    let resolveNext!: () => void;
    const nextTail = new Promise<void>((res) => { resolveNext = res; });
    this.tails.set(lotId, nextTail);

    // Wire cleanup: decrement count and unblock the next queued task
    // regardless of whether fn succeeded or failed.
    const cleanup = () => {
      const remaining = (this.counts.get(lotId) ?? 1) - 1;
      if (remaining <= 0) {
        this.counts.delete(lotId);
        if (this.tails.get(lotId) === nextTail) {
          this.tails.delete(lotId);
        }
      } else {
        this.counts.set(lotId, remaining);
      }
      resolveNext();
    };

    // Build the actual result promise: wait for previous, then run fn.
    // The void-cast on the previous chain ensures an unhandled rejection in
    // a *previous* fn doesn't surface here — the queue always advances.
    const result = new Promise<T>((resolve, reject) => {
      previous.then(
        () => { fn().then(resolve, reject); },
        // If the previous task's tail somehow rejects (should never happen
        // since nextTail is a fresh Promise that only resolves), still run fn.
        () => { fn().then(resolve, reject); },
      );
    });

    result.then(cleanup, cleanup);

    return result;
  }

  /**
   * Returns true when at least one task for lotId is in-flight or queued.
   * Used by the closing scheduler (D-005) to skip a lot until its queue drains.
   */
  hasActiveOrQueued(lotId: string): boolean {
    return (this.counts.get(lotId) ?? 0) > 0;
  }
}
