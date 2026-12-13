import { afterEach, describe, expect, it, vi } from "vitest";
import { getManifest } from "@/lib/addons";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getManifest", () => {
  it("asks a slow origin once when many sources need the same manifest", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return new Response(JSON.stringify({ id: "sports", name: "Sports", version: "1.0.0", resources: [], types: [] }), {
        headers: { "content-type": "application/json" },
      });
    });
    const url = "http://1.1.1.1/inflight-test/manifest.json";
    const results = await Promise.all(Array.from({ length: 18 }, () => getManifest(url)));
    expect(calls).toBe(1);
    expect(results.every((manifest) => manifest.id === "sports")).toBe(true);
  });

  it("lets the next caller try again after a failure", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return calls === 1
        ? new Response("nope", { status: 500 })
        : new Response(JSON.stringify({ id: "ok", name: "Ok", version: "1.0.0", resources: [], types: [] }), {
            headers: { "content-type": "application/json" },
          });
    });
    const url = "http://1.1.1.1/inflight-retry/manifest.json";
    await expect(getManifest(url)).rejects.toBeTruthy();
    await expect(getManifest(url)).resolves.toMatchObject({ id: "ok" });
  });
});

describe("catalog request pacing", () => {
  it("never runs more than six requests to one host at once", async () => {
    const { withHostSlot } = await import("@/lib/addons");
    let active = 0;
    let peak = 0;
    const task = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
    };
    await Promise.all(Array.from({ length: 18 }, () => withHostSlot("http://slow.example.test/c.json", task)));
    expect(peak).toBe(6);
  });

  it("retries an origin 5xx once, but not a timeout", async () => {
    const { retryTransient } = await import("@/lib/addons");
    const { UpstreamError } = await import("@/lib/http");
    let calls = 0;
    await expect(
      retryTransient(async () => {
        calls += 1;
        if (calls === 1) throw new UpstreamError("El origen respondió 525", 502);
        return "ok";
      }, 1),
    ).resolves.toBe("ok");
    let timeouts = 0;
    await expect(
      retryTransient(async () => {
        timeouts += 1;
        throw new UpstreamError("Timeout del origen", 504);
      }, 1),
    ).rejects.toThrow("Timeout");
    expect(timeouts).toBe(1);
  });
});
