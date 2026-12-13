/**
 * Runs once when the server starts. It materializes the data directory and the
 * secrets that must exist before the first request (session HMAC and admin
 * password). Generated secrets are written with restrictive permissions and
 * are never logged.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const [{ ensureDataDir, getAdminPassword, getSecret, dataDir, serverless }, { logger }] =
    await Promise.all([import("./lib/env"), import("./lib/logger")]);

  ensureDataDir();
  if (serverless && !process.env.FUBOL_SECRET) {
    // Sessions are signed per instance: without a fixed secret every cold
    // start logs the family out.
    logger.warn("fubol_secret_missing", { hint: "set FUBOL_SECRET" });
  } else {
    getSecret();
  }
  if (serverless && !process.env.FUBOL_ADMIN_PASSWORD) {
    logger.warn("fubol_admin_password_missing", { hint: "set FUBOL_ADMIN_PASSWORD" });
  } else {
    getAdminPassword();
  }
  logger.info("fubol_boot", { dataDir, serverless });

  // The torrent resolver can be pointed at a different host from the panel;
  // the setting has to be in memory before the first stream is normalized.
  void (async () => {
    try {
      const [{ getSetting }, { setTorrentServerBase, setTorrentServerMediaBase }] = await Promise.all([
        import("./lib/state/settings"),
        import("./lib/vod/torrent"),
      ]);
      setTorrentServerBase(await getSetting("torrentServer"));
      setTorrentServerMediaBase(await getSetting("torrentServerMediaBase"));
    } catch (error) {
      logger.warn("torrent_server_setting_failed", { error });
    }
  })();

  // Warm the catalog behind the boot so the first visitor does not pay for it.
  // Building the home rows validates availability across every VOD provider
  // and takes about six seconds on an empty cache; afterwards it is served
  // from SQLite in tens of milliseconds. Failures here are not fatal: the page
  // computes the same data on demand.
  void (async () => {
    try {
      const { getHomeRows } = await import("./lib/vod/service");
      const started = Date.now();
      const rows = await getHomeRows(12);
      logger.info("catalog_warm", { rows: rows.length, ms: Date.now() - started });
    } catch (error) {
      logger.warn("catalog_warm_failed", { error });
    }
  })();

  // Same for the live channels on the home server: the slow sports addons
  // take ~40 s to list cold, and afterwards the list refreshes behind the
  // scenes (see loadChannels). Not on serverless, where every cold instance
  // would fire the whole burst at those origins again.
  if (!serverless) {
    void (async () => {
      try {
        const { getAllChannels } = await import("./lib/live/sources");
        const started = Date.now();
        const channels = await getAllChannels();
        logger.info("live_channels_warm", { channels: channels.length, ms: Date.now() - started });
      } catch (error) {
        logger.warn("live_channels_warm_failed", { error });
      }
    })();
  }
}
