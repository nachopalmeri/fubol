import { json, readJson, requireAdmin, route } from "@/lib/api";
import {
  isOpenAdminSession,
  maskLiveSourceForResponse,
  mergeLiveSourceConfig,
} from "@/lib/admin-redaction";
import { deleteLiveSource, getLiveSource, upsertLiveSource } from "@/lib/live/sources";
import type { LiveSourceConfig } from "@/lib/live/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = route<{ params: Promise<{ id: string }> }>(
  "admin_sources_update",
  async (request, context) => {
    const session = await requireAdmin();
    const open = isOpenAdminSession(session);
    const { id } = await context.params;
    const existing = await getLiveSource(id);
    if (!existing) return json({ error: "Fuente no encontrada" }, { status: 404 });
    const body = await readJson<{
      enabled?: boolean;
      priority?: number;
      name?: string;
      url?: string;
      config?: LiveSourceConfig;
    }>(request);

    // Under open access, source URLs are masked in GET so saving a URL back
    // would overwrite the real credentialed URL; URL edits wait for a password.
    if (open && (body.url !== undefined || body.config?.channels !== undefined)) {
      return json({ error: "Cambiar la URL de una fuente necesita entrar con contraseña." }, { status: 403 });
    }

    // The manifest URL is the part that changes when a provider hands out a
    // personal manifest after its one-time verification. Without this the
    // only way to swap it was deleting the source and creating it again.
    let url = existing.url;
    if (body.url?.trim() && body.url.trim() !== existing.url) {
      const candidate = body.url.trim();
      if (!/^https:\/\//i.test(candidate)) {
        return json({ error: "La URL del manifest tiene que ser https" }, { status: 400 });
      }
      url = candidate;
    }

    const config = mergeLiveSourceConfig(existing.config, body.config);

    const source = await upsertLiveSource({
      id,
      kind: existing.kind,
      name: body.name?.trim() || existing.name,
      url,
      config,
      enabled: body.enabled ?? existing.enabled,
      priority: body.priority ?? existing.priority,
    });
    return json({ source: maskLiveSourceForResponse(source, open) });
  },
);

export const DELETE = route<{ params: Promise<{ id: string }> }>(
  "admin_sources_delete",
  async (_request, context) => {
    await requireAdmin();
    const { id } = await context.params;
    await deleteLiveSource(id);
    return json({ ok: true });
  },
);
