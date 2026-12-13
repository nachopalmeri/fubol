import { describe, expect, it } from "vitest";
import { mutateState, readState } from "../src/lib/state";
import { listProgress, saveProgress } from "../src/lib/state/progress";
import { enableAllLiveSources, listLiveSources, upsertLiveSource } from "../src/lib/live/sources";

describe("mutateState", () => {
  it("keeps every change when mutations overlap", async () => {
    await mutateState((doc) => {
      doc.settings.counter = "0";
    });

    // The slow callbacks used to read the same copy and overwrite each other.
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        mutateState(async (doc) => {
          await new Promise((resolve) => setTimeout(resolve, index % 3));
          doc.settings.counter = String(Number(doc.settings.counter ?? "0") + 1);
        }),
      ),
    );

    expect((await readState(true)).settings.counter).toBe("12");
  });

  it("keeps running after one mutation throws", async () => {
    await expect(
      mutateState(() => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    await mutateState((doc) => {
      doc.settings.afterFailure = "ok";
    });
    expect((await readState(true)).settings.afterFailure).toBe("ok");
  });
});

describe("progress", () => {
  it("pruning one viewer's history leaves the other viewer's rows alone", async () => {
    await saveProgress("viewer-b", { type: "movie", id: "shared-0", name: "Compartida", position: 60, duration: 6000 });

    // Viewer A goes over the cap; "shared-0" is A's oldest row and gets dropped.
    for (let index = 0; index < 42; index++) {
      await saveProgress("viewer-a", {
        type: "movie",
        id: `shared-${index}`,
        name: `Titulo ${index}`,
        position: 60,
        duration: 6000,
      });
    }

    const mine = await listProgress("viewer-a");
    expect(mine).toHaveLength(40);
    expect(mine.some((item) => item.id === "shared-0")).toBe(false);

    const theirs = await listProgress("viewer-b");
    expect(theirs.map((item) => item.id)).toEqual(["shared-0"]);
  });
});

describe("enableAllLiveSources", () => {
  it("turns disabled sources on without touching anything else", async () => {
    const off = await upsertLiveSource({
      kind: "hls",
      name: "Apagada",
      url: "https://example.com/off.m3u8",
      config: { group: "Deportes" },
      enabled: false,
      priority: 7,
    });
    const on = await upsertLiveSource({
      kind: "hls",
      name: "Prendida",
      url: "https://example.com/on.m3u8",
      priority: 3,
    });

    const result = await enableAllLiveSources();
    expect(result.enabled).toEqual(["Apagada"]);

    const sources = await listLiveSources(true);
    const after = sources.find((source) => source.id === off.id)!;
    expect(after.enabled).toBe(true);
    expect(after.url).toBe(off.url);
    expect(after.config).toEqual(off.config);
    expect(after.priority).toBe(7);
    expect(sources.find((source) => source.id === on.id)!.enabled).toBe(true);

    // Second run: nothing left to switch.
    expect((await enableAllLiveSources()).enabled).toEqual([]);
  });
});
