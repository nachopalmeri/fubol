import { describe, expect, it } from "vitest";
import { opponentsFromName, sameMatchName } from "../src/lib/live/fixtures";

describe("sameMatchName", () => {
  it("pairs the same match across providers that spell clubs differently", () => {
    expect(sameMatchName("Brighton & Hove Albion vs Everton", "Brighton vs Everton · RoxieStreams")).toBe(true);
    expect(sameMatchName("(FHD) : Arsenal vs AFC Bournemouth", "Arsenal vs Bournemouth")).toBe(true);
    expect(sameMatchName("Everton vs Brighton", "Brighton vs Everton")).toBe(true);
  });

  it("does not pair different matches or plain channels", () => {
    expect(sameMatchName("Swansea City vs Leeds", "Birmingham City vs Leeds")).toBe(false);
    expect(sameMatchName("Arsenal vs Chelsea", "Arsenal vs Bournemouth")).toBe(false);
    expect(sameMatchName("TNT Sports", "TNT Sports Premium")).toBe(false);
    expect(opponentsFromName("Sky Sports Premier League")).toBeNull();
  });
});
