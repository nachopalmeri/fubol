import { json, readJson, requireAdmin, route } from "@/lib/api";
import { addAddon, listAddonRows, toggleAddon, type AddonKind } from "@/lib/vod/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS: AddonKind[] = ["vod", "subs", "meta", "live"];

/**
 * Manifest URLs can carry an account token in their path. With the panel open
 * to anyone, showing them would let a stranger reuse the account (the live
 * provider allows one stream at a time), so only the host is shown.
 */
export function maskAddonUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const parts = url.pathname.split("/").filter(Boolean);
    const hidden = parts.length > 1 ? "/\u2026" : "";
    return `${url.origin}${hidden}/${parts.at(-1) ?? ""}`;
  } catch {
    return "\u2026";
  }
}

export const GET = route("admin_addons", async () => {
  const session = await requireAdmin();
  const addons = await listAddonRows(undefined, true);
  if (session.role === "admin" && session.open) {
    return json({
      addons: addons.map((addon) => ({
        ...addon,
        url: maskAddonUrl(addon.url),
        name: addon.name === addon.url ? maskAddonUrl(addon.url) : addon.name,
      })),
    });
  }
  return json({ addons });
});

export const POST = route("admin_addons_create", async (request) => {
  await requireAdmin();
  const body = await readJson<{ url?: string; kind?: AddonKind; name?: string }>(request);
  if (!body.url) return json({ error: "Falta la URL del manifest" }, { status: 400 });
  const kind = body.kind && KINDS.includes(body.kind) ? body.kind : "vod";
  const addon = await addAddon({ url: body.url, kind, name: body.name });
  return json({ addon });
});

export const PATCH = route("admin_addons_toggle", async (request) => {
  await requireAdmin();
  const body = await readJson<{ id?: string; enabled?: boolean }>(request);
  if (!body.id || typeof body.enabled !== "boolean") {
    return json({ error: "Faltan datos" }, { status: 400 });
  }
  await toggleAddon(body.id, body.enabled);
  return json({ ok: true });
});
