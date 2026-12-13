import { afterEach, describe, expect, it } from "vitest";
import { env } from "@/lib/env";
import { formatKickoffTime, todaysFixtures, type Fixture } from "@/lib/live/fixtures";

const vars = process.env;
const saved = { TZ: vars.TZ, FUBOL_TIMEZONE: vars.FUBOL_TIMEZONE };
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete vars[key];
    else vars[key] = value;
  }
});

describe("kickoff times use the family's clock", () => {
  it("ignores the UTC clock of the hosting server", () => {
    delete vars.FUBOL_TIMEZONE;
    vars.TZ = ":UTC";
    expect(env.timezone).toBe("America/Argentina/Buenos_Aires");
    // Rosario Central vs River, 22:00Z
    expect(formatKickoffTime(Date.parse("2026-12-12T22:00:00Z"))).toBe("19:00");
  });

  it("changes the agenda day at Argentine midnight even on a UTC server", () => {
    delete vars.FUBOL_TIMEZONE;
    vars.TZ = "Etc/UTC";
    const midnight = Date.parse("2026-12-13T03:00:00Z");
    const game: Fixture = {
      id: "late", title: "A vs B", home: "A", away: "B", league: "Liga",
      kickoff: midnight - 1, status: "scheduled", source: "espn",
    };
    expect(todaysFixtures([game], midnight - 1)).toEqual([game]);
    expect(todaysFixtures([game], midnight)).toEqual([]);
    vars.FUBOL_TIMEZONE = "UTC";
    expect(formatKickoffTime(midnight)).toBe("03:00");
  });

  it("keeps a real local zone and lets FUBOL_TIMEZONE override it", () => {
    vars.TZ = "Europe/Madrid";
    expect(env.timezone).toBe("Europe/Madrid");
    vars.FUBOL_TIMEZONE = "America/Montevideo";
    expect(env.timezone).toBe("America/Montevideo");
  });
});
