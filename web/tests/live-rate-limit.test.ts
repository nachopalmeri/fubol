import { afterEach, describe, expect, it, vi } from "vitest";
import { AddonRateLimited, getStreams, usableAddonStreams } from "@/lib/addons";

afterEach(() => {
  vi.unstubAllGlobals();
});

const placeholder = {
  name: "Rate limit reached",
  title: "Too many stream requests in a short time.\nPlease wait 2 min and try again.",
  url: "https://sports.highfly.to/configure",
};

describe("live provider rate limit", () => {
  it("is reported as a wait, not as a match without broadcast", () => {
    let error: unknown;
    try {
      usableAddonStreams([placeholder]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AddonRateLimited);
    expect((error as AddonRateLimited).waitMinutes).toBe(2);
  });

  it("never offers the placeholder as a playable stream", () => {
    const real = { name: "HD", url: "https://cdn.example/live.m3u8" };
    expect(usableAddonStreams([placeholder, real])).toEqual([real]);
  });

  it("asks the provider once when several viewers open the same channel", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return new Response(JSON.stringify({ streams: [{ name: "HD", url: "https://cdn.example/live.m3u8" }] }), {
        headers: { "content-type": "application/json" },
      });
    });
    const addon = { id: "live-test", name: "Live", url: "http://1.1.1.1/live-reuse/manifest.json", kind: "live" as const };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => getStreams(addon, "sport", "match-1", { fresh: true, reuseMs: 20_000 })),
    );
    expect(calls).toBe(1);
    expect(results.every((streams) => streams[0]?.url === "https://cdn.example/live.m3u8")).toBe(true);
    // A forced re-resolution (after the provider rejected the URL) asks again.
    await getStreams(addon, "sport", "match-1", { fresh: true });
    expect(calls).toBe(2);
  });

  it("does not keep sharing a rate-limit answer", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return new Response(JSON.stringify({ streams: [placeholder] }), { headers: { "content-type": "application/json" } });
    });
    const addon = { id: "live-test-2", name: "Live", url: "http://1.1.1.1/live-limit/manifest.json", kind: "live" as const };
    await expect(getStreams(addon, "sport", "m", { fresh: true, reuseMs: 20_000 })).rejects.toBeInstanceOf(AddonRateLimited);
    await expect(getStreams(addon, "sport", "m", { fresh: true, reuseMs: 20_000 })).rejects.toBeInstanceOf(AddonRateLimited);
    expect(calls).toBe(2);
  });
});
