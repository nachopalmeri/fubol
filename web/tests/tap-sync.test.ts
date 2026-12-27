import { describe, expect, it } from "vitest";
import { nearbyCues, offsetFromHeard } from "@/lib/subs/tap-sync";

const cues = [
  { start: 10_000, end: 12_000, text: "Hola" },
  { start: 20_000, end: 22_000, text: "<i>¿Dónde estabas?</i>" },
  { start: 30_000, end: 32_000, text: "En la cancha" },
  { start: 30_000, end: 32_000, text: "En la cancha" },
  { start: 40_000, end: 42_000, text: "   " },
  { start: 120_000, end: 122_000, text: "Mucho después" },
];

describe("tap to sync", () => {
  it("lists the lines around the shifted video time, in order, without tags or repeats", () => {
    const list = nearbyCues(cues, 25_000, 0);
    expect(list.map((c) => c.text)).toEqual(["Hola", "¿Dónde estabas?", "En la cancha"]);
  });

  it("uses the current shift to find the lines", () => {
    const list = nearbyCues(cues, 125_000, 5_000, 1);
    expect(list[0]?.text).toBe("Mucho después");
  });

  it("computes the shift from the moment the line was heard", () => {
    // Line starts at 20 s in the file, heard at 23.3 s of video → +3 s.
    expect(offsetFromHeard(20_000, 23_300)).toBe(3_000);
    expect(offsetFromHeard(20_000, 18_300)).toBe(-2_000);
    expect(offsetFromHeard(20_000, 20_300)).toBe(0);
  });

  it("never goes past the limit the server accepts", () => {
    expect(offsetFromHeard(0, 10_000_000)).toBe(600_000);
  });
});
