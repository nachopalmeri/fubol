import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LivePage from "@/app/live/page";
import { getFavoriteFixtures, getFixtures, type Fixture } from "@/lib/live/fixtures";
import { getAllChannels } from "@/lib/live/sources";

vi.mock("@/lib/auth", () => ({ requirePageSession: async () => ({ role: "link" }) }));
vi.mock("@/components/ChannelBrowser", () => ({ default: () => null, LiveRefresh: () => null }));
vi.mock("@/lib/live/sources", async (original) => ({
  ...await original<typeof import("@/lib/live/sources")>(),
  getAllChannels: vi.fn(),
}));
vi.mock("@/lib/live/fixtures", async (original) => ({
  ...await original<typeof import("@/lib/live/fixtures")>(),
  getFixtures: vi.fn(),
  getFavoriteFixtures: vi.fn(),
}));

const game: Fixture = {
  id: "espn:401938808",
  home: "Rosario Central",
  away: "River Plate",
  title: "Rosario Central vs River Plate",
  league: "Liga Profesional de Fútbol",
  kickoff: Date.now() + 60 * 60_000,
  status: "scheduled",
  source: "espn",
};
const other = { ...game, id: "espn:123", home: "Lanús", title: "Lanús vs River Plate" };

async function render(partido?: string) {
  return renderToStaticMarkup(await LivePage({ searchParams: Promise.resolve({ partido }) }));
}

function sharedSection(html: string) {
  const start = html.indexOf("Partido compartido");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(start).toBeLessThan(html.indexOf("Ahora en cancha"));
  return html.slice(start, html.indexOf("</section>", start));
}

describe("shared match on the live page", () => {
  beforeEach(() => {
    vi.mocked(getFixtures).mockResolvedValue([other, game]);
    vi.mocked(getFavoriteFixtures).mockResolvedValue([other]);
    vi.mocked(getAllChannels).mockResolvedValue([]);
  });

  it("keeps the requested match in front when its signal appears", async () => {
    const before = sharedSection(await render(game.id));
    expect(before).toContain(game.title);
    expect(before).toContain("Copiar enlace del partido");
    expect(before).toContain("Todavía no hay señal");
    expect(before).not.toContain("/watch/live/");

    vi.mocked(getFixtures).mockResolvedValue([{ ...game, rawStatus: "live", status: "live" }]);
    vi.mocked(getAllChannels).mockResolvedValue([{
      id: "river-live", name: game.title, group: "Football", kind: "addon",
      sourceId: "sports", sourceName: "Sports", urls: [],
    }]);
    const live = sharedSection(await render(game.id));
    expect(live).toContain(game.title);
    expect(live).toContain('href="/watch/live/river-live"');
  });

  it("hides stale playback links for a finished match", async () => {
    vi.mocked(getFixtures).mockResolvedValue([{ ...game, rawStatus: "FT", status: "finished", score: "1-1" }]);
    vi.mocked(getAllChannels).mockResolvedValue([{
      id: "old", name: game.title, group: "Football", kind: "addon",
      sourceId: "sports", sourceName: "Sports", urls: [],
    }]);
    const finished = sharedSection(await render(game.id));
    expect(finished).toContain("Final");
    expect(finished).toContain("1 – 1");
    expect(finished).not.toContain("/watch/live/");
  });

  it("finds the exact match in favorites when missing from the agenda", async () => {
    vi.mocked(getFixtures).mockResolvedValue([other]);
    vi.mocked(getFavoriteFixtures).mockResolvedValue([other, game]);
    expect(sharedSection(await render(game.id))).toContain(game.title);
  });

  it("does not silently substitute a different River match", async () => {
    vi.mocked(getFixtures).mockResolvedValue([other]);
    const missing = sharedSection(await render(game.id));
    expect(missing).toContain("Este partido ya no figura en la agenda.");
    expect(missing).not.toContain(other.title);
  });

  it("distinguishes a temporary agenda failure from an expired match", async () => {
    vi.mocked(getFixtures).mockRejectedValueOnce(new Error("timeout"));
    const failed = sharedSection(await render(game.id));
    expect(failed).toContain("No pudimos consultar el partido.");
    expect(failed).not.toContain("Este partido ya no figura en la agenda.");
  });

  it("preserves the usual favorite shelf without a shared link", async () => {
    const normal = await render();
    expect(normal).toContain("Tu equipo");
    expect(normal).toContain(other.title);
    expect(normal).not.toContain("Partido compartido");
  });
});
