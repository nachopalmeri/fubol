import { describe, expect, it } from "vitest";
import { SNAPSHOT_MAX_AGE_MS, usableSnapshot } from "@/lib/live/index-snapshot";

const channel = { id: "a", name: "Canal", group: "Live Now", sourceId: "s", sourceName: "S", kind: "addon" };

describe("shared channel index", () => {
  it("uses a recent snapshot", () => {
    const now = Date.now();
    expect(usableSnapshot({ at: now - 60_000, channels: [channel] }, now)?.channels).toHaveLength(1);
  });

  it("ignores an old, empty, future or malformed one", () => {
    const now = Date.now();
    expect(usableSnapshot({ at: now - SNAPSHOT_MAX_AGE_MS - 1, channels: [channel] }, now)).toBeNull();
    expect(usableSnapshot({ at: now, channels: [] }, now)).toBeNull();
    expect(usableSnapshot({ at: now + 5 * 60_000, channels: [channel] }, now)).toBeNull();
    expect(usableSnapshot({ channels: [channel] }, now)).toBeNull();
    expect(usableSnapshot(null, now)).toBeNull();
  });
});
