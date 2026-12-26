import { afterEach, expect, it, vi } from "vitest";
import { cacheDelete } from "../src/lib/cache";
import { getFixtures } from "../src/lib/live/fixtures";

const { fetchJson, warn } = vi.hoisted(() => ({ fetchJson: vi.fn(), warn: vi.fn() }));
vi.mock(import("../src/lib/http"), async (original) => ({ ...await original(), fetchJson }));
vi.mock("../src/lib/logger", () => ({ logger: { warn } }));
vi.mock("../src/lib/state/settings", () => ({ getSetting: async () => undefined }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  cacheDelete("fixtures:");
});

it("shares each scoreboard miss, keeps stale scores on failure and retries immediately", async () => {
  vi.stubEnv("FUBOL_ICS_URLS", "");
  vi.stubEnv("FUBOL_INCLUDE_INTERNATIONAL", "1");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T16:00:00Z"));
  const event = {
    id: "1", date: "2026-12-26T18:00:00Z",
    competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: "River Plate" } },
      { homeAway: "away", team: { displayName: "Boca Juniors" } },
    ] }],
  };
  fetchJson.mockImplementation(async (url: string) => ({
    data: { events: url.includes("/arg.1/") ? [event] : [] },
  }));
  const load = () => getFixtures({ daysForward: 0 });
  const [first, second] = await Promise.all([load(), load()]);
  const requests = fetchJson.mock.calls.map(([url]) => url);
  expect(requests.some((url) => url.includes("thesportsdb"))).toBe(true);
  expect(new Set(requests).size).toBe(requests.length);
  expect(first).toHaveLength(1);
  expect(second).toEqual(first);
  expect(second[0]).not.toBe(first[0]);
  await load();
  expect(fetchJson).toHaveBeenCalledTimes(requests.length);

  vi.advanceTimersByTime(10 * 60_000 + 1);
  fetchJson.mockClear().mockRejectedValue(new Error("offline"));
  expect(await Promise.all([load(), load()])).toEqual([first, first]);
  expect(warn).toHaveBeenCalledTimes(requests.length);
  expect(fetchJson).toHaveBeenCalledTimes(requests.length);
  fetchJson.mockResolvedValue({ data: { events: [] } });
  expect(await load()).toEqual([]);
  expect(fetchJson).toHaveBeenCalledTimes(2 * requests.length);
});
