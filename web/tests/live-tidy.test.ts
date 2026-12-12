import { describe, expect, it } from "vitest";
import { tidyChannels } from "@/lib/live/tidy";
import type { Channel } from "@/lib/live/types";

const ch = (id: string, name: string, group: string): Channel =>
  ({ id, name, group, sourceId: "s", sourceName: "S", kind: "addon", urls: [] }) as Channel;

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
