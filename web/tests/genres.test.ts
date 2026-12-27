import { describe, expect, it } from "vitest";
import { genreEs } from "@/lib/vod/genres";

describe("genreEs", () => {
  it("traduce los géneros conocidos sin importar mayúsculas", () => {
    expect(genreEs("Documentary")).toBe("Documental");
    expect(genreEs("sci-fi")).toBe("Ciencia ficción");
  });

  it("deja tal cual un género desconocido", () => {
    expect(genreEs("Anime")).toBe("Anime");
  });
});
