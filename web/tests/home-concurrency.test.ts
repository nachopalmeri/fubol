import { afterEach, expect, it, vi } from "vitest";
import { cacheDelete, cacheSize } from "../src/lib/cache";
import { getHomeRows } from "../src/lib/vod/service";

const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("../src/lib/vod/store", () => ({ listAddonRows: async () => [] }));
vi.mock("../src/lib/vod/open-films", () => ({
  openFilmsEnabled: () => true,
  getOpenFilmMetas: load,
  OPEN_FILM_ADDON: { id: "fixture" },
}));

afterEach(() => {
  cacheDelete("vod:home:");
  vi.resetAllMocks();
});

it("shares cold home loads by limit and serves a warm hit without another sweep", async () => {
  load.mockResolvedValue([]);
  const [first, second] = await Promise.all([getHomeRows(12), getHomeRows(12), getHomeRows(30)]);
  expect(load).toHaveBeenCalledTimes(2);
  expect(second).toEqual(first);
  expect(second).not.toBe(first);
  await getHomeRows(12);
  expect(load).toHaveBeenCalledTimes(2);
});

it("releases a failed load and serves stale rows during the next refresh", async () => {
  load.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([]);
  const results = await Promise.allSettled([getHomeRows(), getHomeRows()]);
  expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(await getHomeRows()).toEqual([]);
  cacheDelete("vod:home:v1:");
  let finish!: (rows: never[]) => void;
  load.mockReturnValueOnce(new Promise<never[]>((resolve) => { finish = resolve; }));
  expect(await Promise.all([getHomeRows(), getHomeRows()])).toEqual([[], []]);
  // Stale rows return before the background sweep reaches the loader.
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  const before = cacheSize();
  finish([]);
  await vi.waitFor(() => expect(cacheSize()).toBe(before + 1));
  expect(await getHomeRows()).toEqual([]);
  expect(load).toHaveBeenCalledTimes(3);
});
