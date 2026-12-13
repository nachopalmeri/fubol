import { describe, expect, it } from "vitest";
import { byRating } from "../src/lib/vod/service";

describe("Mejor puntuadas", () => {
  it("orders by IMDb rating and leaves unrated titles out", () => {
    const list = byRating([
      { name: "Art Detectives", imdbRating: "6.8" },
      { name: "Nocturne", imdbRating: "" },
      { name: "Dexter: Resurrection", imdbRating: "9.0" },
      { name: "The Simpsons", imdbRating: "8.6" },
    ]);
    expect(list.map((item) => item.name)).toEqual(["Dexter: Resurrection", "The Simpsons", "Art Detectives"]);
  });
});
