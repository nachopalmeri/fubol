import { describe, expect, it } from "vitest";
import {
  fixtureFromEspn,
  fixturesFromChannels,
  leagueLabel,
  matchFixtureChannels,
  mergeChannelFixtures,
  sameTeam,
  type Fixture,
} from "../src/lib/live/fixtures";
import { officialOptions } from "../src/lib/live/official";
import type { Channel } from "../src/lib/live/types";

function channel(name: string, group = "Football"): Channel {
  return { id: `id-${name}-${group}`, name, group, sourceId: "s", sourceName: "Sports Streams", kind: "addon", urls: [] };
}

function fixture(home: string, away: string, extra: Partial<Fixture> = {}): Fixture {
  return {
    id: `f:${home}-${away}`,
    title: `${home} vs ${away}`,
    home,
    away,
    league: "Fútbol",
    kickoff: Date.now(),
    status: "live",
    source: "espn",
    ...extra,
  };
}

describe("ESPN scoreboard", () => {
  const event = {
    id: "1",
    date: "2026-12-06T22:00Z",
    competitions: [
      {
        venue: { fullName: "Estadio Más Monumental" },
        status: { type: { state: "post", name: "STATUS_FULL_TIME", completed: true } },
        competitors: [
          { homeAway: "home" as const, score: "6", team: { displayName: "River Plate", logo: "https://x/16.png" } },
          { homeAway: "away" as const, score: "1", team: { displayName: "Independiente", logo: "https://x/11.png" } },
        ],
      },
    ],
  };

  it("maps a finished Argentine match with score, crests and venue", () => {
    const parsed = fixtureFromEspn(event, "Liga Profesional de Fútbol");
    expect(parsed).toMatchObject({
      home: "River Plate",
      away: "Independiente",
      score: "6-1",
      status: "finished",
      source: "espn",
      venue: "Estadio Más Monumental",
      homeLogo: "https://x/16.png",
    });
  });

  it("does not show a score before kickoff", () => {
    const pre = structuredClone(event);
    pre.competitions[0]!.status.type = { state: "pre", name: "STATUS_SCHEDULED", completed: false };
    pre.date = new Date(Date.now() + 86_400_000).toISOString();
    const parsed = fixtureFromEspn(pre, "Liga Profesional de Fútbol");
    expect(parsed?.score).toBeUndefined();
    expect(parsed?.status).toBe("scheduled");
  });
});

describe("channel agenda keeps to football", () => {
  it("drops events whose sport-specific listing is not football", () => {
    const fixtures = fixturesFromChannels([
      channel("Alabama vs Houston", "Today"),
      channel("Alabama vs Houston", "Basketball"),
      channel("Army vs Navy", "American Football"),
      channel("PDC World Championships - Day 1 Evening Session", "Darts"),
      channel("Roma vs Sporting CP", "Football"),
    ]);
    expect(fixtures.map((item) => item.title)).toEqual(["Roma vs Sporting CP"]);
  });

  it("labels catch-all groups in Spanish", () => {
    expect(leagueLabel("Football")).toBe("Fútbol");
    expect(leagueLabel("Live Now")).toBe("Fútbol");
    expect(leagueLabel("Eredivisie")).toBe("Eredivisie");
  });
});

describe("matching a match to its channel", () => {
  it("does not offer another match that only shares 'City' or 'United'", () => {
    const channels = [
      channel("Swansea City vs Bolton Wanderers"),
      channel("Birmingham City vs Watford"),
      channel("Blackburn Rovers vs Norwich City"),
    ];
    const match = matchFixtureChannels(fixture("Blackburn Rovers", "Norwich City"), channels);
    expect(match.channels.map((item) => item.name)).toEqual(["Blackburn Rovers vs Norwich City"]);
  });

  it("does not pair clubs from another sport that share a city", () => {
    const match = matchFixtureChannels(fixture("Minnesota", "Illinois"), [channel("Minnesota Wild vs Edmonton Oilers")]);
    expect(match.channels).toHaveLength(0);
  });

  it("keeps different opponents separate even when the broadcaster matches", () => {
    const other = channel("Boca Juniors vs River Plate");
    for (const tv of [[], ["ESPN Premium"]]) {
      const game = fixture("Rosario Central", "River Plate", { tv });
      const wrong = [other, channel("Rosario Central vs Lanús"), channel("ESPN Premium: Racing vs Lanús")];
      expect(matchFixtureChannels(game, wrong).channels).toEqual([]);
      expect(mergeChannelFixtures([game], [other])).toHaveLength(2);
    }
  });

  it("prioritizes both clubs over a generic station", () => {
    const game = fixture("Rosario Central", "River Plate", { tv: ["ESPN Premium"] });
    const event = channel("River vs Rosario");
    expect(matchFixtureChannels(game, [channel("ESPN Premium"), event]).channels[0]).toBe(event);
  });

  it("does not count repeated broadcast listings as extra evidence", () => {
    const game = fixture("Rosario Central", "River Plate", { tv: ["ESPN", "ESPN Premium", "ESPN Premium"] });
    const event = channel("River Plate vs Rosario Central");
    const station = channel("ESPN Premium");
    expect(matchFixtureChannels(game, [station, event]).channels).toEqual([event, station]);
  });

  it("merges the same match spelled differently by two feeds", () => {
    const merged = mergeChannelFixtures(
      [fixture("Viking FK", "Feyenoord Rotterdam", { source: "espn" })],
      [channel("Viking vs Feyenoord")],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]?.source).toBe("espn");
  });

  it("merges and matches when a feed translates one club's name", () => {
    const channels = [channel("Napoli vs Club Brugge")];
    const espn = fixture("Napoli", "Club Brujas", { source: "espn" });
    expect(mergeChannelFixtures([espn], channels)).toHaveLength(1);
    expect(matchFixtureChannels(espn, channels).channels).toHaveLength(1);
  });

  it("finds tonight's Argentine match however the provider spells it", () => {
    const espn = fixture("Rosario Central", "River Plate", { source: "espn", league: "Liga Profesional de Fútbol" });
    for (const name of [
      "Rosario Central vs River Plate",
      "River Plate vs Rosario Central",
      "CA Rosario Central vs CA River Plate",
      "Rosario Central vs River",
      "Rosario Central v River Plate",
    ]) {
      const channels = [channel(name), channel("Boca Juniors vs Racing Club"), channel("Central Córdoba vs Platense")];
      expect(matchFixtureChannels(espn, channels).channels.map((item) => item.name), name).toEqual([name]);
      expect(mergeChannelFixtures([espn], [channel(name)]), name).toHaveLength(1);
    }
  });

  it("recognises the same club across spellings", () => {
    expect(sameTeam("River Plate", "CA River Plate")).toBe(true);
    expect(sameTeam("Boca Juniors", "River Plate")).toBe(false);
    expect(sameTeam("Manchester City", "Swansea City")).toBe(false);
  });
});

describe("official link-out", () => {
  it("points Liga Profesional matches to the rights holders", () => {
    expect(officialOptions({ league: "Liga Profesional de Fútbol" }).map((item) => item.name)).toEqual([
      "TNT Sports",
      "ESPN Premium",
    ]);
  });

  it("prefers the feed's own TV data", () => {
    expect(officialOptions({ league: "Liga Profesional de Fútbol", tv: ["TNT Sports"] }).map((item) => item.name)).toEqual([
      "TNT Sports",
    ]);
  });

  it("offers nothing for leagues without confirmed rights", () => {
    expect(officialOptions({ league: "Premier League" })).toEqual([]);
  });
});

import { sameTeam as sameClub } from "@/lib/live/fixtures";
describe("Spanish club names", () => {
  it("matches the agenda's Spanish names with the channel list", () => {
    expect(sameClub("Bolonia", "Bologna")).toBe(true);
    expect(sameClub("Niza", "Nice")).toBe(true);
    expect(sameClub("Bayern Múnich", "Bayern Munchen")).toBe(true);
    expect(sameClub("Club Brujas", "Club Brugge")).toBe(true);
    expect(sameClub("Bolonia", "Napoli")).toBe(false);
  });
});
