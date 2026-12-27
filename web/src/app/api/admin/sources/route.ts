import { json, readJson, requireAdmin, route } from "@/lib/api";
import {
  isOpenAdminSession,
  maskLiveSourceConfig,
  maskLiveSourceForResponse,
  mergeLiveSourceConfig,
} from "@/lib/admin-redaction";
import { enableAllLiveSources, getLiveSource, listLiveSources, upsertLiveSource } from "@/lib/live/sources";
import type { LiveSourceConfig, LiveSourceKind } from "@/lib/live/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS: LiveSourceKind[] = ["hls", "m3u", "xtream", "addon"];

export function maskConfig(config: LiveSourceConfig): LiveSourceConfig {
  return maskLiveSourceConfig(config);
}

export const GET = route("admin_sources", async () => {
  const session = await requireAdmin();
  const open = isOpenAdminSession(session);
  const sources = (await listLiveSources(true)).map((source) => maskLiveSourceForResponse(source, open));
  return json({ sources });
});

export const POST = route("admin_sources_upsert", async (request) => {
  const session = await requireAdmin();
  const body = await readJson<{
    id?: string;
    kind?: LiveSourceKind;
    name?: string;
    url?: string;
    config?: LiveSourceConfig;
    enabled?: boolean;
    priority?: number;
  }>(request);

  if (!body.kind || !KINDS.includes(body.kind)) {
    return json({ error: "Tipo de fuente inválido" }, { status: 400 });
  }
  if (!body.name?.trim() || !body.url?.trim()) {
    return json({ error: "Nombre y URL son obligatorios" }, { status: 400 });
  }
  if (body.kind === "xtream") {
    const config = body.config as LiveSourceConfig & { username?: string; password?: string };
    if (!config?.username || !config?.password) {
      return json({ error: "Xtream necesita usuario y password" }, { status: 400 });
    }
  }
  if (body.kind === "addon" && !body.config?.catalogId) {
    return json({ error: "El addon de vivo necesita catalogId" }, { status: 400 });
  }

  // POST with a known id replaces a source. Under open access that would skip
  // the URL-edit block of PATCH and overwrite a credentialed URL.
  const existing = body.id ? await getLiveSource(body.id) : null;
  if (existing && isOpenAdminSession(session)) {
    return json({ error: "Reemplazar una fuente necesita entrar con contraseña." }, { status: 403 });
  }

  const source = await upsertLiveSource({
    id: body.id,
    kind: body.kind,
    name: body.name.trim().slice(0, 80),
    url: body.url.trim(),
    config: existing ? mergeLiveSourceConfig(existing.config, body.config) : (body.config ?? {}),
    enabled: body.enabled,
    priority: body.priority,
  });
  return json({ source: maskLiveSourceForResponse(source, isOpenAdminSession(session)) });
});

/** Bulk switch: `{ enabled: true }` turns every source on without editing it. */
export const PATCH = route("admin_sources_enable_all", async (request) => {
  await requireAdmin();
  const body = await readJson<{ enabled?: boolean }>(request);
  if (body.enabled !== true) {
    return json({ error: "Solo se puede activar todo: mandá { enabled: true }" }, { status: 400 });
  }
  return json(await enableAllLiveSources());
});
