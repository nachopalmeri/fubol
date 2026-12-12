import { json, readJson, requireAdmin, route } from "@/lib/api";
import { setSetting } from "@/lib/state/settings";
import { withTimeout } from "@/lib/http";
import {
  fetchDiary,
  fetchWatchlist,
  letterboxdUser,
  LETTERBOXD_USER_KEY,
  normalizeLetterboxdUser,
  toMetas,
} from "@/lib/letterboxd";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = route("admin_letterboxd_get", async () => {
  await requireAdmin();
  return json({ user: (await letterboxdUser()) ?? null });
});

/** Links a Letterboxd profile. Checked against its RSS before it is saved. */
export const POST = route("admin_letterboxd_set", async (request) => {
  await requireAdmin();
  const body = await readJson<{ user?: string }>(request);
  const raw = (body.user ?? "").trim();
  if (!raw) {
    await setSetting(LETTERBOXD_USER_KEY, null);
    return json({ ok: true, user: null });
  }
  const user = normalizeLetterboxdUser(raw);
  if (!user) return json({ error: "Ese usuario o link de Letterboxd no es válido" }, { status: 400 });
  // Saved first: linking must not depend on Letterboxd answering quickly.
  // The lists load in the background and the pages fill in when they arrive.
  await setSetting(LETTERBOXD_USER_KEY, user);
  const diary = await withTimeout(fetchDiary(user), 20_000, "diario").catch(() => null);
  if (diary === null) {
    return json({ ok: true, user, pending: true });
  }
  const matched = await withTimeout(
    fetchWatchlist(user).then(async (films) => ({ total: films.length, metas: await toMetas(films, 400) })),
    25_000,
    "watchlist",
  ).catch(() => null);
  return json({
    ok: true,
    user,
    diary: diary.length,
    watchlist: matched?.total ?? null,
    matched: matched?.metas.length ?? null,
    pending: matched === null,
  });
});
