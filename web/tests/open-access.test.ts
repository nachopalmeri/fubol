import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined) }),
}));

const { getSession, validateLinkAccess } = await import("@/lib/auth");
const { maskAddonUrl } = await import("@/app/api/admin/addons/route");
const { createShareLink } = await import("@/lib/links");

beforeEach(() => cookieJar.clear());
afterEach(() => {
  delete process.env.FUBOL_OPEN_ACCESS;
});

describe("no-password mode", () => {
  it("keeps every check when the flag is off", async () => {
    expect(await getSession()).toBeNull();
  });

  it("lets anyone in as the house when FUBOL_OPEN_ACCESS=1", async () => {
    process.env.FUBOL_OPEN_ACCESS = "1";
    expect(await getSession()).toEqual({ role: "admin", open: true });
  });

  it("treats a garbage cookie like no cookie", async () => {
    process.env.FUBOL_OPEN_ACCESS = "1";
    cookieJar.set("fubol_session", "not-a-token");
    expect(await getSession()).toEqual({ role: "admin", open: true });
  });

  it("skips a link's PIN only while the flag is on", async () => {
    const link = await createShareLink({ label: "Con PIN", permissions: ["live"], pin: "4321" });
    expect(await validateLinkAccess(link.code, null)).toMatchObject({ ok: false, reason: "pin" });
    process.env.FUBOL_OPEN_ACCESS = "1";
    expect(await validateLinkAccess(link.code, null)).toEqual({ ok: true });
  });

  it("hides account tokens in addon URLs shown by the open panel", () => {
    expect(maskAddonUrl("https://sports.example.test/eyJzZWNyZXQiOiJ4In0/manifest.json")).toBe(
      "https://sports.example.test/…/manifest.json",
    );
    expect(maskAddonUrl("https://torrentio.example.test/manifest.json")).toBe("https://torrentio.example.test/manifest.json");
    expect(maskAddonUrl("not a url")).toBe("…");
  });
});
