import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSession } from "@/lib/auth";
import { GET as stream } from "@/app/api/stream/route";
import { GET as subtitles } from "@/app/api/subtitles/proxy/route";
import { GET as relay } from "@/app/api/relay/[token]/[[...file]]/route";
import { GET as familyLink } from "@/app/f/[code]/route";
import { POST as linkLogin } from "@/app/api/auth/link/route";
import { assertSafeUrl, UpstreamError } from "@/lib/http";
import { createShareLink } from "@/lib/links";
import { resetRateLimits } from "@/lib/rate-limit";
import { signRelayUrl, signStreamUrl, signSubtitleUrl, verifyStreamToken } from "@/lib/stream-token";
import { readBytesCapped } from "@/lib/subs/service";
import { setTorrentServerBase } from "@/lib/vod/torrent";

vi.mock("@/lib/auth", async (original) => ({
  ...await original<typeof import("@/lib/auth")>(),
  getSession: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));

const admin = { role: "admin" as const, label: "Admin", permissions: ["live", "vod"] as ("live" | "vod")[] };

beforeEach(() => {
  resetRateLimits();
  vi.mocked(getSession).mockReset();
  vi.mocked(getSession).mockResolvedValue(admin as never);
});

function tokenOf(signed: string): string {
  return new URL(signed, "http://local").searchParams.get("t") ?? signed.split("/")[3]!;
}

describe("a token only opens the endpoint it was signed for", () => {
  it("keeps the three purposes apart", () => {
    const streamToken = tokenOf(signStreamUrl("https://cdn.example.test/a.m3u8", { kind: "live" }));
    const subToken = tokenOf(signSubtitleUrl("https://subs.example.test/a.srt"));
    const relayToken = tokenOf(signRelayUrl("https://cdn.example.test/a.m3u8"));

    expect(verifyStreamToken(streamToken, "stream")).not.toBeNull();
    expect(verifyStreamToken(streamToken, "relay")).toBeNull();
    expect(verifyStreamToken(streamToken, "sub")).toBeNull();
    expect(verifyStreamToken(subToken, "stream")).toBeNull();
    expect(verifyStreamToken(relayToken, "stream")).toBeNull();
    expect(verifyStreamToken(relayToken, "relay")).not.toBeNull();
  });

  it("refuses a subtitle token on the video proxy and a video token on the others", async () => {
    const subToken = tokenOf(signSubtitleUrl("https://subs.example.test/a.srt"));
    const streamToken = tokenOf(signStreamUrl("https://cdn.example.test/a.m3u8", { kind: "live" }));

    const asVideo = await stream(new Request(`http://localhost/api/stream?t=${encodeURIComponent(subToken)}`));
    expect(asVideo.status).toBe(401);

    const asSubtitle = await subtitles(
      new Request(`http://localhost/api/subtitles/proxy?t=${encodeURIComponent(streamToken)}`),
    );
    expect(asSubtitle.status).toBe(401);

    const asRelay = await relay(new Request("http://localhost/api/relay/x/index.m3u8"), {
      params: Promise.resolve({ token: streamToken, file: ["index.m3u8"] }),
    });
    expect(asRelay.status).toBe(401);
  });
});

describe("SSRF guard", () => {
  it("blocks IPv4 addresses written as IPv6", async () => {
    const blocked = [
      "http://[::ffff:127.0.0.1]/a",
      "http://[::ffff:7f00:1]/a",
      "http://[::ffff:192.168.1.10]/a",
      "http://[::ffff:a9fe:a9fe]/latest/meta-data",
      "http://[64:ff9b::7f00:1]/a",
    ];
    for (const url of blocked) {
      await expect(assertSafeUrl(url), url).rejects.toBeInstanceOf(UpstreamError);
    }
  });

  it("trusts only the exact resolver origin the operator configured", async () => {
    setTorrentServerBase("http://127.0.0.1:11470");
    try {
      const url = await assertSafeUrl("http://127.0.0.1:11470/abc/0");
      expect(url.port).toBe("11470");
      await expect(assertSafeUrl("http://127.0.0.1:11471/abc/0")).rejects.toBeInstanceOf(UpstreamError);
      await expect(assertSafeUrl("http://192.168.1.10:11470/abc")).rejects.toBeInstanceOf(UpstreamError);
    } finally {
      setTorrentServerBase(undefined);
    }
    await expect(assertSafeUrl("http://127.0.0.1:11470/abc/0")).rejects.toBeInstanceOf(UpstreamError);
  });

  it("still allows a public address written as IPv6", async () => {
    const url = await assertSafeUrl("http://[::ffff:1.1.1.1]/a");
    expect(url.protocol).toBe("http:");
  });
});

describe("subtitle downloads", () => {
  it("stops at the cap instead of buffering the whole body", async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(1000));
      },
    });
    await expect(readBytesCapped(new Response(body), 5000)).rejects.toThrow("demasiado grande");
    expect(sent).toBeLessThan(20);
  });

  it("refuses by declared size before reading", async () => {
    const response = new Response("x", { headers: { "content-length": "999999999" } });
    await expect(readBytesCapped(response, 5000)).rejects.toThrow("demasiado grande");
  });

  it("returns a small body whole", async () => {
    const bytes = await readBytesCapped(new Response("hola"), 5000);
    expect(new TextDecoder().decode(bytes)).toBe("hola");
  });
});

describe("family link with PIN", () => {
  function login(code: string, pin: string): Promise<Response> {
    return linkLogin(
      new Request("http://localhost/api/auth/link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, pin }),
      }),
      undefined as never,
    );
  }

  it("never accepts the PIN in the URL, even the right one", async () => {
    const link = await createShareLink({ label: "Mamá", permissions: ["live", "vod"], pin: "4821" });
    const response = await familyLink(new Request(`http://localhost/f/${link.code}?pin=4821`), {
      params: Promise.resolve({ code: link.code }),
    });
    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.headers.get("location")).toContain("/entrar?codigo=");
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("opens a link without PIN straight away", async () => {
    const link = await createShareLink({ label: "Sin PIN", permissions: ["live"] });
    const response = await familyLink(new Request(`http://localhost/f/${link.code}`), {
      params: Promise.resolve({ code: link.code }),
    });
    expect(response.headers.get("location")).toBe("http://localhost/");
    expect(response.headers.get("set-cookie")).toContain("=");
  });

  it("locks the link after repeated wrong PINs, then refuses even the right one for a while", async () => {
    const link = await createShareLink({ label: "Mamá", permissions: ["live"], pin: "4821" });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const wrong = await login(link.code, "0000");
      expect(wrong.status).toBe(401);
    }
    const locked = await login(link.code, "4821");
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBeTruthy();
  });

  it("lets the right PIN in and clears the count", async () => {
    const link = await createShareLink({ label: "Mamá", permissions: ["live"], pin: "4821" });
    expect((await login(link.code, "1111")).status).toBe(401);
    const ok = await login(link.code, "4821");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toContain("=");
  });
});
