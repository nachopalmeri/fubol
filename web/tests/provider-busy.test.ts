import { describe, expect, it, vi } from "vitest";
import { AddonRateLimited } from "@/lib/addons";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  requireSession: vi.fn(async () => ({ role: "admin" })),
}));
vi.mock("@/lib/live/session", () => ({
  buildLiveSession: vi.fn(async () => {
    throw new AddonRateLimited(1);
  }),
}));

const { GET } = await import("@/app/api/live/session/route");

describe("the provider's request limit", () => {
  it("is reported as a short wait, not as a missing configuration", async () => {
    const response = await GET(new Request("http://localhost/api/live/session?channel=abc"), undefined as never);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    const body = await response.json();
    expect(body.code).toBe("provider_busy");
    expect(body.retryAfterS).toBe(60);
    expect(body.error).not.toMatch(/configur/i);
  });
});
