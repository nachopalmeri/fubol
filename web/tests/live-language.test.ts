import { describe, expect, it } from "vitest";
import { audioLanguages, detectLanguage } from "@/lib/live/language";

describe("narration language", () => {
  it("reads Spanish from stream names, flags and channels", () => {
    expect(detectLanguage("Stream 2 · Spanish")).toBe("es");
    expect(detectLanguage("ES : DAZN LaLiga")).toBe("es");
    expect(detectLanguage("🇦🇷 Partido")).toBe("es");
    expect(detectLanguage("ESPN Deportes")).toBe("es");
    expect(detectLanguage("El Trece (1080p)", "TV abierta Argentina")).toBe("es");
    expect(detectLanguage("[ESP] HD")).toBe("es");
    expect(detectLanguage("DAZN LALIGA 1", "TvVoo · España")).toBe("es");
    expect(detectLanguage("LaLiga: Real Madrid vs Getafe")).toBeNull();
  });
  it("reads other languages and stays quiet when unsure", () => {
    expect(detectLanguage("UK : Sky Sports Premier League")).toBe("en");
    expect(detectLanguage("ESPN 2")).toBe("en");
    expect(detectLanguage("Lazio vs Roma")).toBeNull();
    expect(detectLanguage("Real Madrid vs Getafe")).toBeNull();
    expect(detectLanguage("Sky Sport Calcio")).toBe("it");
  });
  it("lists audio tracks of an HLS master", () => {
    const master = [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="eng",DEFAULT=YES,URI="en.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Español",LANGUAGE="spa",URI="es.m3u8"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Fr",LANGUAGE="fr",URI="fr.m3u8"',
    ].join("\n");
    expect(audioLanguages(master)).toEqual(["en", "es"]);
  });
});
