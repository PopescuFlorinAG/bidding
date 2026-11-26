// server/tests/lock.test.ts
// Unit tests for server/lib/lock.ts — per-Lot FIFO mutex (D-004).

import { describe, expect, it } from 'vitest';
import { LotLockManager } from '../lib/lock.ts';

describe('LotLockManager', () => {
  it('runs tasks for the same lotId in strict FIFO order', async () => {
    const mgr = new LotLockManager();
    const order: number[] = [];

    // Schedule 10 tasks with varying artificial delays; they must complete in submission order.
    const tasks = Array.from({ length: 10 }, (_, i) =>
      mgr.runExclusive('lot-1', async () => {
        // Simulate some async work (variable delay, but FIFO order must still hold).
        await new Promise<void>((r) => setTimeout(r, (10 - i) * 2));
        order.push(i);
      }),
    );

    await Promise.all(tasks);
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('does not block tasks for different lotIds', async () => {
    const mgr = new LotLockManager();
    const finished: string[] = [];

    const p1 = mgr.runExclusive('lot-A', async () => {
      await new Promise<void>((r) => setTimeout(r, 30));
      finished.push('A');
    });

    const p2 = mgr.runExclusive('lot-B', async () => {
      await new Promise<void>((r) => setTimeout(r, 5));
      finished.push('B');
    });

    await Promise.all([p1, p2]);

    // B finished before A because they ran in parallel on different keys.
    expect(finished).toEqual(['B', 'A']);
  });

  it('hasActiveOrQueued returns true while tasks are queued and false after all drain', async () => {
    const mgr = new LotLockManager();

    let release!: () => void;
    const blocker = new Promise<void>((r) => { release = r; });

    // Start two tasks; second queues behind the first.
    const p1 = mgr.runExclusive('lot-X', () => blocker);
    const p2 = mgr.runExclusive('lot-X', async () => { /* no-op */ });

    // Both are active/queued.
    expect(mgr.hasActiveOrQueued('lot-X')).toBe(true);

    release();
    await Promise.all([p1, p2]);

    // Queue fully drained.
    expect(mgr.hasActiveOrQueued('lot-X')).toBe(false);
  });

  it('propagates errors from fn without blocking the queue', async () => {
    const mgr = new LotLockManager();
    const order: string[] = [];

    const p1 = mgr
      .runExclusive('lot-err', async () => {
        order.push('start-1');
        throw new Error('boom');
      })
      .catch(() => { order.push('caught-1'); });

    const p2 = mgr.runExclusive('lot-err', async () => {
      order.push('ran-2');
    });

    await Promise.all([p1, p2]);
    expect(order).toEqual(['start-1', 'caught-1', 'ran-2']);
    expect(mgr.hasActiveOrQueued('lot-err')).toBe(false);
  });

  it('returns the value resolved by fn', async () => {
    const mgr = new LotLockManager();
    const result = await mgr.runExclusive('lot-ret', async () => 42);
    expect(result).toBe(42);
  });

  it('runs 50 concurrent tasks on one lotId in submission order', async () => {
    const mgr = new LotLockManager();
    const order: number[] = [];

    await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        mgr.runExclusive('lot-stress', async () => {
          order.push(i);
        }),
      ),
    );

    expect(order).toEqual(Array.from({ length: 50 }, (_, i) => i));
  });
});
