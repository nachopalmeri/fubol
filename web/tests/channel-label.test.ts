import { describe, expect, it } from "vitest";
import { channelLabel } from "@/lib/live/display-name";

describe("channelLabel", () => {
  it("moves quality and country out of the name", () => {
    expect(channelLabel("(FHD) : SKY SPORTS NEWS HQ")).toEqual({ name: "Sky Sports News HQ", quality: "FHD", region: undefined });
    expect(channelLabel("US : ESPN HD")).toEqual({ name: "ESPN", quality: "HD", region: "US" });
    expect(channelLabel("CA : TSN 1")).toEqual({ name: "TSN 1", quality: undefined, region: "CA" });
    expect(channelLabel("(4K) : SKY SPORTS F1").name).toBe("Sky Sports F1");
  });

  it("leaves match names alone", () => {
    expect(channelLabel("Como vs Bologna")).toEqual({ name: "Como vs Bologna", quality: undefined, region: undefined });
    expect(channelLabel("Multicast: Ligue 1").name).toBe("Multicast: Ligue 1");
  });
});

import { sectionLabel } from "@/lib/live/display-name";
it("shows provider sections in Spanish", () => {
  expect(sectionLabel("Live Now")).toBe("En vivo ahora");
  expect(sectionLabel("Fight (UFC, Boxing)")).toBe("Combate (UFC, boxeo)");
  expect(sectionLabel("Canales")).toBe("Canales");
  expect(sectionLabel("TvVoo • Spain")).toBe("España");
  expect(sectionLabel("Live Events")).toBe("Eventos en vivo");
});

import { metaLine } from "@/lib/live/display-name";
it("does not repeat the section in the meta line", () => {
  expect(metaLine("Football", "Sports Streams · Fútbol")).toBe("Sports Streams · Fútbol");
  expect(metaLine("Live Now", "Sports Streams · Fútbol")).toBe("En vivo ahora · Sports Streams · Fútbol");
});
