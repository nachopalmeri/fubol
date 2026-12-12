import { describe, expect, it } from "vitest";
import { tidyChannels } from "@/lib/live/tidy";
import type { Channel } from "@/lib/live/types";

const ch = (id: string, name: string, group: string, sourceId = "s"): Channel =>
  ({ id, name, group, sourceId, sourceName: "S", kind: "addon", urls: [] }) as Channel;

describe("tidyChannels", () => {
  it("shows a channel once per section but keeps it in other sections", () => {
    const out = tidyChannels([
      ch("1", "SKY SPORTS", "Football"),
      ch("2", "Sky Sports ", "Football"),
      ch("3", "SKY SPORTS", "Live Now"),
    ]);
    expect(out.map((c) => c.id)).toEqual(["1", "3"]);
  });

  it("drops sections nobody watches", () => {
    const out = tidyChannels([
      ch("1", "A vs B", "Darts"),
      ch("2", "C vs D", "Cricket"),
      ch("3", "E vs F", "American Football"),
      ch("4", "River vs Boca", "Football"),
      ch("5", "Pumas", "Rugby"),
    ]);
    expect(out.map((c) => c.id)).toEqual(["4", "5"]);
  });
});

describe("tidyChannels in mixed sections", () => {
  it("drops an event from Live Now when a hidden section lists it", () => {
    const out = tidyChannels([
      ch("1", "Boston Bruins vs New Jersey Devils", "Hockey"),
      ch("2", "Boston Bruins vs New Jersey Devils", "Live Now"),
      ch("3", "PDC World Championships - Day 2", "Today"),
      ch("4", "(FHD) : SKY SPORTS CRICKET", "Live Now"),
      ch("5", "Como vs Bologna", "Live Now"),
    ]);
    expect(out.map((c) => c.id)).toEqual(["5"]);
  });
});

it("keeps the same channel from another source as a backup", () => {
  const out = tidyChannels([ch("1", "ESPN", "Canales", "a"), ch("2", "ESPN", "Canales", "b")]);
  expect(out.map((c) => c.id)).toEqual(["1", "2"]);
});
