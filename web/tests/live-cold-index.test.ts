import { afterEach, expect, it, vi } from "vitest";

const snapshot = vi.hoisted(() => vi.fn());
const publish = vi.hoisted(() => vi.fn());
vi.mock("@/lib/live/index-snapshot", async (original) => ({
  ...await original<typeof import("@/lib/live/index-snapshot")>(),
  readIndexSnapshot: snapshot,
  writeIndexSnapshot: publish,
}));
vi.mock("@/lib/state", () => ({
  readState: async () => ({ sources: [
    { id: "sports", name: "Sports", enabled: true, kind: "addon", config: {}, url: "https://example.org/manifest.json" },
    { id: "local", name: "Local", enabled: true, kind: "hls", config: {}, url: "https://example.org/local" },
  ] }),
}));
const saved = () => ({ at: Date.now(), channels: [
  { name: "Sports", sourceId: "sports" }, { name: "Removed", sourceId: "removed" },
] });

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
  vi.clearAllMocks();
});

it("retains only active sources from a recent snapshot when a cold catalog fails", async () => {
  const { getAllChannels } = await import("@/lib/live/sources");
  vi.useFakeTimers({ toFake: ["Date"] });
  snapshot.mockResolvedValueOnce(saved());
  const names = async () => (await getAllChannels()).map((item) => item.name);
  await names();
  await vi.waitFor(async () => expect(await names()).toEqual(["Sports", "Local"]));
  vi.setSystemTime(Date.now() + 16 * 60_000);
  expect(await names()).toEqual(["Local"]);
  expect(publish).not.toHaveBeenCalled();
});

it("discards a shared index that arrives after sources change", async () => {
  const { getAllChannels, invalidateChannelCache } = await import("@/lib/live/sources");
  let finish!: (value: ReturnType<typeof saved>) => void;
  snapshot.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const pending = getAllChannels();
  invalidateChannelCache();
  finish(saved());
  expect((await pending).map((item) => item.name)).toEqual(["Local"]);
});
