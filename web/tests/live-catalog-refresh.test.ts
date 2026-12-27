import { afterEach, expect, it, vi } from "vitest";
import { getAllChannels, upsertLiveSource, invalidateChannelCache } from "@/lib/live/sources";
import { writeIndexSnapshot } from "@/lib/live/index-snapshot";

vi.mock("@/lib/live/index-snapshot", () => ({
  readIndexSnapshot: vi.fn(async () => null),
  writeIndexSnapshot: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  invalidateChannelCache();
});

it("refreshes live listings once for all viewers and only shares fresh results", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  vi.stubGlobal("fetch", async (url: string) => {
    if (String(url).includes("manifest.json")) {
      return Response.json({ id: "sports", name: "Sports", catalogs: [{ id: "today", type: "sports" }] });
    }
    calls++;
    if (calls === 3) return new Response("Unavailable", { status: 404 });
    if (calls > 1) await gate;
    return Response.json({ metas: [{ id: "game", name: calls === 1 ? "Old" : "Rosario Central vs River" }] });
  });
  await upsertLiveSource({
    id: "live-refresh", name: "Live", kind: "addon", url: "http://1.1.1.1/sports/manifest.json",
    config: { catalogId: "today" },
  });
  const names = async () => (await getAllChannels()).map((item) => item.name);
  expect(await names()).toEqual(["Old"]);
  vi.setSystemTime(Date.now() + 4 * 60_000);
  expect(await names()).toEqual(["Old"]);
  expect(calls).toBe(1);
  vi.mocked(writeIndexSnapshot).mockClear();
  vi.setSystemTime(Date.now() + 61_000);
  expect(await Promise.all([names(), names(), names()])).toEqual([["Old"], ["Old"], ["Old"]]);
  release();
  expect(writeIndexSnapshot).not.toHaveBeenCalled();
  await vi.waitFor(async () => expect(await names()).toEqual(["Rosario Central vs River"]));
  expect(calls).toBe(2);
  expect(writeIndexSnapshot).toHaveBeenCalledTimes(1);

  // The next refresh fails. Do not publish yesterday's listing with a new timestamp.
  vi.setSystemTime(Date.now() + 301_000);
  expect(await names()).toEqual(["Rosario Central vs River"]);
  await vi.waitFor(() => expect(calls).toBe(3));
  vi.setSystemTime(Date.now() + 61_000);
  expect(await names()).toEqual(["Rosario Central vs River"]);
  await vi.waitFor(() => expect(calls).toBe(4));
  await vi.waitFor(() => expect(writeIndexSnapshot).toHaveBeenCalledTimes(2));
});
