import { describe, expect, it } from "vitest";
import { rewritePlaylist } from "@/lib/live/playlist";
import { directAddress, directFirstLoader } from "@/lib/live/direct-loader";

describe("live segments can skip the proxy", () => {
  it("tells media segments apart from playlists and tags", () => {
    const roles: string[] = [];
    rewritePlaylist(
      `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="key.bin"
#EXTINF:6,
seg1.ts
#EXTINF:6,
next/index.m3u8?x=1
`,
      "https://cdn.example/live/index.m3u8",
      (url, role) => {
        roles.push(`${role}:${url.split("/").pop()}`);
        return url;
      },
    );
    expect(roles).toEqual(["tag:key.bin", "media:seg1.ts", "playlist:index.m3u8?x=1"]);
  });

  it("treats every entry of a master playlist as a playlist", () => {
    const roles: string[] = [];
    rewritePlaylist(
      `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1
variant-720
`,
      "https://cdn.example/live/master.m3u8",
      (_url, role) => {
        roles.push(role);
        return "x";
      },
    );
    expect(roles).toEqual(["playlist"]);
  });

  it("reads only https direct addresses", () => {
    expect(directAddress(`/api/stream?t=abc&d=${encodeURIComponent("https://w1.cdn.test/a.ts")}`)).toBe("https://w1.cdn.test/a.ts");
    expect(directAddress(`/api/stream?t=abc&d=${encodeURIComponent("http://w1.cdn.test/a.ts")}`)).toBeNull();
    expect(directAddress("/api/stream?t=abc")).toBeNull();
  });

  it("falls back to the proxy when the CDN refuses, and stops trying that host", () => {
    const requested: string[] = [];
    class FakeLoader {
      load(context: { url: string }, _config: unknown, callbacks: { onSuccess: (...a: unknown[]) => void; onError: (...a: unknown[]) => void }) {
        requested.push(context.url);
        if (context.url.startsWith("https://blocked.cdn.test")) callbacks.onError({ code: 403 });
        else callbacks.onSuccess({ data: "ok" });
      }
      abort() {}
      destroy() {}
    }
    const Loader = directFirstLoader(FakeLoader);
    const proxied = `/api/stream?t=abc&d=${encodeURIComponent("https://blocked.cdn.test/seg1.ts")}`;
    let ok = 0;
    const callbacks = { onSuccess: () => ok++, onError: () => {}, onTimeout: () => {} };
    new Loader({}).load({ url: proxied }, {}, callbacks);
    expect(requested).toEqual(["https://blocked.cdn.test/seg1.ts", proxied]);
    expect(ok).toBe(1);

    requested.length = 0;
    const second = `/api/stream?t=def&d=${encodeURIComponent("https://blocked.cdn.test/seg2.ts")}`;
    new Loader({}).load({ url: second }, {}, callbacks);
    expect(requested).toEqual([second]);
  });
});
