import { afterEach, expect, it, vi } from "vitest";
import { register } from "../src/instrumentation";

const boot = vi.hoisted(() => ({
  serverless: false,
  rows: vi.fn(async () => []),
  channels: vi.fn(async () => []),
  setting: vi.fn(async () => undefined),
}));

vi.mock("../src/lib/env", () => ({
  dataDir: "test",
  get serverless() { return boot.serverless; },
  ensureDataDir: vi.fn(), getSecret: vi.fn(), getAdminPassword: vi.fn(),
}));
vi.mock("../src/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));
vi.mock("../src/lib/state/settings", () => ({ getSetting: boot.setting }));
vi.mock("../src/lib/vod/torrent", () => ({
  setTorrentServerBase: vi.fn(), setTorrentServerMediaBase: vi.fn(),
}));
vi.mock("../src/lib/vod/service", () => ({ getHomeRows: boot.rows }));
vi.mock("../src/lib/live/sources", () => ({ getAllChannels: boot.channels }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each([true, false])("warms catalogs only on a home server (serverless %s)", async (serverless) => {
  boot.serverless = serverless;
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  await register();
  await vi.dynamicImportSettled();
  expect(boot.setting).toHaveBeenCalledTimes(2);
  expect(boot.rows).toHaveBeenCalledTimes(serverless ? 0 : 1);
  expect(boot.channels).toHaveBeenCalledTimes(serverless ? 0 : 1);
});
