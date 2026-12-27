import { describe, expect, it } from "vitest";
import { untilFirstOk } from "@/lib/live/first-ok";

const after = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

describe("untilFirstOk", () => {
  it("returns when the first good check lands, without waiting for a dead one", async () => {
    const started = Date.now();
    const { done, pending } = await untilFirstOk(
      [{ ms: 40, ok: true }, { ms: 5_000, ok: false }],
      (item) => after(item.ms, item),
      (result) => result.ok,
      50,
    );
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(done.map((entry) => entry.result.ok)).toEqual([true]);
    expect(pending).toHaveLength(1);
  });

  it("keeps a second good answer that lands within the grace", async () => {
    const { done } = await untilFirstOk(
      [{ ms: 20, ok: true }, { ms: 40, ok: true }, { ms: 5_000, ok: true }],
      (item) => after(item.ms, item),
      (result) => result.ok,
      100,
    );
    expect(done).toHaveLength(2);
  });

  it("waits for every check when none passes, and survives a rejected one", async () => {
    const { done, pending } = await untilFirstOk(
      [1, 2, 3],
      (item) => (item === 2 ? Promise.reject(new Error("boom")) : after(10, { ok: false })),
      (result) => result.ok,
    );
    expect(done).toHaveLength(2);
    expect(pending).toHaveLength(0);
  });

  it("handles an empty list", async () => {
    await expect(untilFirstOk([], async () => 1, () => true)).resolves.toEqual({ done: [], pending: [] });
  });
});
