import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAllChannels, upsertLiveSource } from "../src/lib/live/sources";

const previousAllowPrivate = process.env.FUBOL_ALLOW_PRIVATE_SOURCES;
let server: http.Server;
let base: string;
let version = 1;
let delayMs = 0;
let requests = 0;

beforeAll(async () => {
  process.env.FUBOL_ALLOW_PRIVATE_SOURCES = "1";
  server = http.createServer((_request, response) => {
    requests += 1;
    const body = `#EXTM3U\n#EXTINF:-1,Canal v${version}\n${base}/valid.m3u8\n`;
    setTimeout(() => {
      response.setHeader("content-type", "audio/x-mpegurl");
      response.end(body);
    }, delayMs);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  vi.useRealTimers();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  if (previousAllowPrivate === undefined) delete process.env.FUBOL_ALLOW_PRIVATE_SOURCES;
  else process.env.FUBOL_ALLOW_PRIVATE_SOURCES = previousAllowPrivate;
});

const names = async (sourceId: string) =>
  (await getAllChannels()).filter((channel) => channel.sourceId === sourceId).map((channel) => channel.name);

describe("live channel list", () => {
  it("serves the previous list at once when it expires, and refreshes behind it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const source = await upsertLiveSource({ id: "swr-test", kind: "m3u", name: "SWR", url: `${base}/list.m3u` });
    expect(await names(source.id)).toEqual(["Canal v1"]);

    // Eleven minutes later the origin has a new list but answers slowly.
    version = 2;
    delayMs = 800;
    vi.setSystemTime(Date.now() + 11 * 60_000);
    const before = requests;
    const started = performance.now();
    expect(await names(source.id)).toEqual(["Canal v1"]);
    expect(performance.now() - started).toBeLessThan(400);

    // The refresh finishes in the background; the next read sees it.
    await vi.waitFor(() => expect(requests).toBeGreaterThan(before), { timeout: 3_000 });
    await new Promise((resolve) => setTimeout(resolve, delayMs + 200));
    vi.setSystemTime(Date.now() + 61_000);
    expect(await names(source.id)).toEqual(["Canal v2"]);
    vi.useRealTimers();
  });
});
