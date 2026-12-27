import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined),
  }),
}));

const { signToken } = await import("@/lib/crypto");
const { getLiveSource, upsertLiveSource } = await import("@/lib/live/sources");
const { addAddon, listAddonRows } = await import("@/lib/vod/store");
const debridRoute = await import("@/app/api/admin/debrid/route");
const sourcesRoute = await import("@/app/api/admin/sources/route");
const sourceByIdRoute = await import("@/app/api/admin/sources/[id]/route");
const addonsRoute = await import("@/app/api/admin/addons/route");
const addonByIdRoute = await import("@/app/api/admin/addons/[id]/route");
const diagnosticsRoute = await import("@/app/api/admin/addons/diagnostics/route");

const SYNTHETIC_XTREAM_PASS = "synthetic-xtream-pass-987654";
const SYNTHETIC_HEADER_SECRET = "Bearer synthetic-header-token-123456";
const SYNTHETIC_ADDON_TOKEN = "torbox=SYNTHETIC_DEBRID_TOKEN_XYZ987";
const SYNTHETIC_LIVE_TOKEN = "eyJzeW50aGV0aWMiOiJsaXZlLXRva2VuIn0";

let stubServer: http.Server;
let stubBase: string;
const prevAllowPrivate = process.env.FUBOL_ALLOW_PRIVATE_SOURCES;

function setAdminCookie() {
  const token = signToken({ r: "a" }, 3600_000);
  cookieJar.set("fubol_session", token);
}

beforeAll(async () => {
  process.env.FUBOL_ALLOW_PRIVATE_SOURCES = "1";
  stubServer = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url?.endsWith("/manifest.json")) {
      res.end(
        JSON.stringify({
          id: "synthetic.vod.addon",
          name: "Synthetic VOD Addon",
          version: "1.0.0",
          types: ["movie"],
          resources: ["stream"],
        }),
      );
      return;
    }
    if (req.url?.includes("/stream/")) {
      res.end(JSON.stringify({ streams: [{ url: `${stubBase}/video.mp4`, title: "Synthetic HD" }] }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise<void>((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
  stubBase = `http://127.0.0.1:${(stubServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => stubServer.close(() => resolve()));
  if (prevAllowPrivate === undefined) delete process.env.FUBOL_ALLOW_PRIVATE_SOURCES;
  else process.env.FUBOL_ALLOW_PRIVATE_SOURCES = prevAllowPrivate;
});

beforeEach(() => {
  cookieJar.clear();
  delete process.env.FUBOL_OPEN_ACCESS;
});

afterEach(() => {
  cookieJar.clear();
  delete process.env.FUBOL_OPEN_ACCESS;
});

describe("Finding 4: live source edits preserve unshown fields and never return secrets", () => {
  it("preserves Xtream password and unshown config fields when PATCH omits them, and masks secrets in response", async () => {
    setAdminCookie();
    const created = await upsertLiveSource({
      kind: "xtream",
      name: "Synthetic Xtream",
      url: "https://xtream.example.test",
      priority: 50,
      enabled: true,
      config: {
        username: "synth-user",
        password: SYNTHETIC_XTREAM_PASS,
        relay: true,
        relayHeight: 720,
        groupFilter: "Deportes",
        referer: "https://referer.example.test",
        headers: {
          Authorization: SYNTHETIC_HEADER_SECRET,
          "User-Agent": "SyntheticAgent/1.0",
        },
        channels: [{ name: "Canal Sintético", url: "https://cdn.example.test/live.m3u8" }],
      } as never,
    });

    // Simulate AdminPanel form edit: omits password (left blank to keep) and unshown fields
    const req = new Request(`http://localhost/api/admin/sources/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Synthetic Xtream Renamed",
        priority: 40,
        enabled: true,
        config: {
          username: "synth-user",
          groupFilter: "Fútbol",
        },
      }),
    });

    const res = await sourceByIdRoute.PATCH(req, { params: Promise.resolve({ id: created.id }) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: { name: string; priority: number; config: Record<string, unknown> } };
    const serialized = JSON.stringify(body);

    // Response must NEVER leak the plaintext password or Authorization header secret
    expect(serialized).not.toContain(SYNTHETIC_XTREAM_PASS);
    expect(serialized).not.toContain(SYNTHETIC_HEADER_SECRET);
    expect(body.source.config.password).toBe("__SET__");
    expect((body.source.config.headers as Record<string, string>)?.Authorization).toBe("__SET__");
    expect((body.source.config.headers as Record<string, string>)?.["User-Agent"]).toBe("SyntheticAgent/1.0");

    // Stored source must preserve password AND all unshown config fields
    const stored = await getLiveSource(created.id);
    expect(stored).not.toBeNull();
    const storedConfig = stored!.config as Record<string, unknown>;
    expect(stored!.name).toBe("Synthetic Xtream Renamed");
    expect(stored!.priority).toBe(40);
    expect(storedConfig.groupFilter).toBe("Fútbol");
    expect(storedConfig.password).toBe(SYNTHETIC_XTREAM_PASS);
    expect(storedConfig.relay).toBe(true);
    expect(storedConfig.relayHeight).toBe(720);
    expect(storedConfig.referer).toBe("https://referer.example.test");
    expect((storedConfig.headers as Record<string, string>)?.Authorization).toBe(SYNTHETIC_HEADER_SECRET);
    expect((storedConfig.channels as unknown[])?.length).toBe(1);

    // Updating password to a new synthetic value must persist it without leaking it in PATCH JSON,
    // and clearing groupFilter ("") must remove groupFilter while still keeping unshown fields.
    const nextPass = "synthetic-xtream-pass-rotated-77";
    const rotateRes = await sourceByIdRoute.PATCH(
      new Request(`http://localhost/api/admin/sources/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          config: {
            username: "synth-user",
            password: nextPass,
            groupFilter: "",
          },
        }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(rotateRes.status).toBe(200);
    const rotateText = await rotateRes.text();
    expect(rotateText).not.toContain(nextPass);
    expect(rotateText).not.toContain(SYNTHETIC_HEADER_SECRET);
    expect(JSON.parse(rotateText).source.config.password).toBe("__SET__");

    const rotated = await getLiveSource(created.id);
    const rotatedConfig = rotated!.config as Record<string, unknown>;
    expect(rotatedConfig.password).toBe(nextPass);
    expect(rotatedConfig.groupFilter).toBeUndefined();
    expect(rotatedConfig.relay).toBe(true);
    expect((rotatedConfig.headers as Record<string, string>)?.Authorization).toBe(SYNTHETIC_HEADER_SECRET);
  });

  it("masks sensitive headers and URL tokens on GET/PATCH sources under FUBOL_OPEN_ACCESS=1 and blocks URL overwrite", async () => {
    const created = await upsertLiveSource({
      kind: "addon",
      name: "Synthetic Sports Addon",
      url: `https://sports.example.test/${SYNTHETIC_LIVE_TOKEN}/manifest.json`,
      priority: 10,
      enabled: true,
      config: {
        catalogId: "sports",
        catalogType: "sports",
        relay: true,
        headers: { "X-Api-Key": "synthetic-api-key-555" },
      },
    });

    process.env.FUBOL_OPEN_ACCESS = "1";

    const getRes = await sourcesRoute.GET(new Request("http://localhost/api/admin/sources"), undefined);
    expect(getRes.status).toBe(200);
    const getText = await getRes.text();
    expect(getText).not.toContain(SYNTHETIC_LIVE_TOKEN);
    expect(getText).not.toContain("synthetic-api-key-555");

    // Changing URL under open access must be rejected (matches addon PATCH policy)
    const badPatch = await sourceByIdRoute.PATCH(
      new Request(`http://localhost/api/admin/sources/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://attacker.example.test/manifest.json" }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(badPatch.status).toBe(403);

    // Toggling enabled under open access succeeds and does not leak URL token or header secret
    const okPatch = await sourceByIdRoute.PATCH(
      new Request(`http://localhost/api/admin/sources/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(okPatch.status).toBe(200);
    const patchText = await okPatch.text();
    expect(patchText).not.toContain(SYNTHETIC_LIVE_TOKEN);
    expect(patchText).not.toContain("synthetic-api-key-555");

    const stored = await getLiveSource(created.id);
    expect(stored!.url).toContain(SYNTHETIC_LIVE_TOKEN);
    expect(stored!.enabled).toBe(false);
  });
});

describe("Finding 7: open-access addon diagnostics and mutations never leak embedded tokens", () => {
  it("masks addon url and hides token-bearing configureUrl in /api/admin/addons/diagnostics under FUBOL_OPEN_ACCESS=1", async () => {
    const addon = await addAddon({
      url: `${stubBase}/${SYNTHETIC_ADDON_TOKEN}/manifest.json`,
      kind: "vod",
      name: `${stubBase}/${SYNTHETIC_ADDON_TOKEN}/manifest.json`,
    });

    process.env.FUBOL_OPEN_ACCESS = "1";

    const diagRes = await diagnosticsRoute.GET(new Request("http://localhost/api/admin/addons/diagnostics"), undefined);
    expect(diagRes.status).toBe(200);
    const diagText = await diagRes.text();
    expect(diagText).not.toContain(SYNTHETIC_ADDON_TOKEN);

    const diagBody = JSON.parse(diagText) as {
      addons: { id: string; url: string; name: string; configureUrl: string | null }[];
    };
    const entry = diagBody.addons.find((item) => item.id === addon.id);
    expect(entry).toBeDefined();
    expect(entry!.url).toContain("/…/manifest.json");
    expect(entry!.name).toContain("/…/manifest.json");
    expect(entry!.configureUrl).toBeNull();

    // PATCH /api/admin/addons/[id] under open access must also mask returned addon URL
    const patchRes = await addonByIdRoute.PATCH(
      new Request(`http://localhost/api/admin/addons/${addon.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      }),
      { params: Promise.resolve({ id: addon.id }) },
    );
    expect(patchRes.status).toBe(200);
    const patchText = await patchRes.text();
    expect(patchText).not.toContain(SYNTHETIC_ADDON_TOKEN);

    // Sanity check: GET /api/admin/addons remains masked too
    const listRes = await addonsRoute.GET(new Request("http://localhost/api/admin/addons"), undefined);
    expect(listRes.status).toBe(200);
    expect(await listRes.text()).not.toContain(SYNTHETIC_ADDON_TOKEN);

    // POST /api/admin/addons under open access also masks the echoed URL
    const postRes = await addonsRoute.POST(
      new Request("http://localhost/api/admin/addons", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: `${stubBase}/${SYNTHETIC_ADDON_TOKEN}-post/manifest.json`,
          kind: "vod",
        }),
      }),
      undefined,
    );
    expect(postRes.status).toBe(200);
    expect(await postRes.text()).not.toContain(`${SYNTHETIC_ADDON_TOKEN}-post`);
  });

  it("keeps full diagnostics URLs for password-authenticated admin sessions", async () => {
    setAdminCookie();
    const diagRes = await diagnosticsRoute.GET(new Request("http://localhost/api/admin/addons/diagnostics"), undefined);
    expect(diagRes.status).toBe(200);
    const diagBody = (await diagRes.json()) as {
      addons: { url: string; configureUrl: string | null }[];
    };
    expect(diagBody.addons.some((item) => item.url.includes(SYNTHETIC_ADDON_TOKEN) && item.configureUrl?.endsWith("/configure"))).toBe(true);
  });
});

describe("open access: tokens in any path position, and replacing by id", () => {
  it("hides a single-segment or trailing-segment token, the Xtream user and the referer", async () => {
    for (const url of [
      `https://a.example.test/${SYNTHETIC_LIVE_TOKEN}`,
      `https://a.example.test/playlist/${SYNTHETIC_LIVE_TOKEN}.m3u8`,
    ]) {
      await upsertLiveSource({ kind: "m3u", name: "Synthetic list", url, priority: 90, enabled: true, config: {} });
    }
    await upsertLiveSource({
      kind: "xtream",
      name: "Synthetic account",
      url: "https://x.example.test",
      priority: 91,
      enabled: true,
      config: {
        username: "synth-account-name",
        password: SYNTHETIC_XTREAM_PASS,
        referer: `https://r.example.test/${SYNTHETIC_LIVE_TOKEN}`,
      } as never,
    });
    process.env.FUBOL_OPEN_ACCESS = "1";

    const text = await (await sourcesRoute.GET(new Request("http://localhost/api/admin/sources"), undefined)).text();
    expect(text).not.toContain(SYNTHETIC_LIVE_TOKEN);
    expect(text).not.toContain("synth-account-name");
    expect(text).not.toContain(SYNTHETIC_XTREAM_PASS);
  });

  it("refuses to apply a debrid manifest over stored addon URLs", async () => {
    const stored = `${stubBase}/eyJzeW50aGV0aWMiOiJkZWJyaWQifQ/manifest.json`;
    const addon = await addAddon({ url: stored, kind: "vod" });
    process.env.FUBOL_OPEN_ACCESS = "1";

    const res = await debridRoute.POST(
      new Request("http://localhost/api/admin/debrid", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ manifestUrl: `https://127.0.0.1/manifest.json`, apply: true }),
      }),
      undefined,
    );
    expect(res.status).toBe(403);
    expect((await listAddonRows(undefined, true)).find((row) => row.id === addon.id)!.url).toBe(stored);
  });

  it("refuses to replace a source by id, and never stores the placeholder", async () => {
    const created = await upsertLiveSource({
      kind: "xtream",
      name: "Synthetic keep",
      url: "https://keep.example.test",
      priority: 92,
      enabled: true,
      config: { username: "keep-user", password: SYNTHETIC_XTREAM_PASS, headers: { Authorization: SYNTHETIC_HEADER_SECRET } } as never,
    });
    const replace = () =>
      sourcesRoute.POST(
        new Request("http://localhost/api/admin/sources", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: created.id,
            kind: "xtream",
            name: "Synthetic keep",
            url: "https://other.example.test",
            config: { username: "__SET__", password: "__SET__", headers: { authorization: "__SET__" } },
          }),
        }),
        undefined,
      );

    process.env.FUBOL_OPEN_ACCESS = "1";
    expect((await replace()).status).toBe(403);
    expect((await getLiveSource(created.id))!.url).toBe("https://keep.example.test");

    delete process.env.FUBOL_OPEN_ACCESS;
    setAdminCookie();
    expect((await replace()).status).toBe(200);
    const config = (await getLiveSource(created.id))!.config as Record<string, unknown>;
    expect(config.username).toBe("keep-user");
    expect(config.password).toBe(SYNTHETIC_XTREAM_PASS);
    expect(JSON.stringify(config.headers)).toContain(SYNTHETIC_HEADER_SECRET);
    expect(JSON.stringify(config)).not.toContain("__SET__");
  });
});
