/**
 * Runs every check at once and stops waiting as soon as one passes.
 *
 * Opening a channel used to wait for the slowest candidate: a dead mirror
 * held a working one for its whole timeout, and a failed first round was
 * retried one candidate at a time, so two candidates could cost 7 + 12 + 12
 * seconds (measured 2026-12-08: 24–30 s of probing on Sports Streams). Now the
 * first good answer wins, with a short grace so a second good one can still
 * be ranked against it. Checks still running are not awaited.
 */
export async function untilFirstOk<T, R>(
  items: T[],
  run: (item: T) => Promise<R>,
  isOk: (result: R) => boolean,
  graceMs = 1500,
): Promise<{ done: { item: T; result: R }[]; pending: T[] }> {
  const done: { item: T; result: R }[] = [];
  const finished = new Set<number>();
  if (items.length === 0) return { done, pending: [] };

  await new Promise<void>((resolve) => {
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const settle = () => {
      if (graceTimer) clearTimeout(graceTimer);
      resolve();
    };
    items.forEach((item, index) => {
      run(item).then(
        (result) => {
          done.push({ item, result });
          finished.add(index);
          if (finished.size === items.length) settle();
          else if (isOk(result) && !graceTimer) graceTimer = setTimeout(settle, graceMs);
        },
        () => {
          finished.add(index);
          if (finished.size === items.length) settle();
        },
      );
    });
  });

  return { done, pending: items.filter((_, index) => !finished.has(index)) };
}
