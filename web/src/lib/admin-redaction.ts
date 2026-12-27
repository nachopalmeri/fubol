import type { Session } from "./auth";
import type { DirectChannel, LiveSource, LiveSourceConfig } from "./live/types";
import type { AddonDiagnostic } from "./vod/service";

export const SECRET_SENTINEL = "__SET__";

const SENSITIVE_HEADER =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|x-access-token|x-token|token)$/i;

const URL_IN_TEXT = /https?:\/\/[^\s"'<>)]+/gi;

export function isOpenAdminSession(session: Session): boolean {
  return session.role === "admin" && session.open === true;
}

/**
 * Manifest/source URLs can carry account tokens in their path, query, or
 * userinfo. With the open panel enabled, hide everything except the origin and
 * trailing filename segment.
 */
export function maskUrlToken(raw: string): string {
  try {
    const url = new URL(raw);
    const parts = url.pathname.split("/").filter(Boolean);
    const hidden = parts.length > 1 ? "/\u2026" : "";
    return `${url.origin}${hidden}/${parts.at(-1) ?? ""}`;
  } catch {
    return "\u2026";
  }
}

export function redactUrlsInText(text: string | undefined): string | undefined {
  if (!text) return text;
  return text.replace(URL_IN_TEXT, (match) => maskUrlToken(match));
}

function maskHeaders(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!headers) return undefined;
  const masked: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    masked[key] = SENSITIVE_HEADER.test(key.trim()) && value ? SECRET_SENTINEL : value;
  }
  return masked;
}

function restoreHeaders(
  incoming: Record<string, string>,
  existing: Record<string, string> | undefined,
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value === SECRET_SENTINEL && existing && typeof existing[key] === "string") {
      merged[key] = existing[key];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

function maskChannels(channels: DirectChannel[] | undefined, maskUrls: boolean): DirectChannel[] | undefined {
  if (!channels) return undefined;
  return channels.map((channel) => ({
    ...channel,
    ...(maskUrls ? { url: maskUrlToken(channel.url) } : {}),
    ...(channel.headers ? { headers: maskHeaders(channel.headers) } : {}),
  }));
}

export function maskLiveSourceConfig(config: LiveSourceConfig, options: { maskUrls?: boolean } = {}): LiveSourceConfig {
  const raw = config as LiveSourceConfig & { password?: string };
  const masked: LiveSourceConfig & { password?: string } = { ...raw };
  if (masked.password) masked.password = SECRET_SENTINEL;
  if (masked.headers) masked.headers = maskHeaders(masked.headers);
  if (masked.channels) masked.channels = maskChannels(masked.channels, Boolean(options.maskUrls));
  return masked;
}

/**
 * Merges a partial admin PATCH config onto the stored live source config so
 * fields not exposed in the form (`relay`, `relayHeight`, `headers`, `channels`,
 * `referer`, `group`) and existing Xtream passwords/header secrets are never
 * wiped on edit.
 */
export function mergeLiveSourceConfig(
  existing: LiveSourceConfig,
  incoming: LiveSourceConfig | undefined,
): LiveSourceConfig {
  if (!incoming) return existing;
  const existingFull = existing as LiveSourceConfig & { password?: string };
  const incomingFull = incoming as LiveSourceConfig & { password?: string };

  const merged: LiveSourceConfig & { password?: string } = { ...existingFull };
  for (const [key, value] of Object.entries(incomingFull)) {
    if (value === undefined) continue;
    (merged as Record<string, unknown>)[key] = value;
  }

  // Explicit empty groupFilter clears the filter; omitted preserves existing.
  if ("groupFilter" in incomingFull && (!incomingFull.groupFilter || !incomingFull.groupFilter.trim())) {
    delete merged.groupFilter;
  }

  // Omitted, blank, or sentinel password preserves the stored password.
  if (!incomingFull.password || incomingFull.password === SECRET_SENTINEL) {
    if (existingFull.password) merged.password = existingFull.password;
    else delete merged.password;
  }

  // Restore any masked sensitive headers sent back as "__SET__".
  if (incomingFull.headers) {
    merged.headers = restoreHeaders(incomingFull.headers, existingFull.headers);
  }

  if (incomingFull.channels && existingFull.channels) {
    merged.channels = incomingFull.channels.map((channel, index) => {
      if (!channel.headers) return channel;
      const prev = existingFull.channels?.find((item) => item.url === channel.url) ?? existingFull.channels?.[index];
      return { ...channel, headers: restoreHeaders(channel.headers, prev?.headers) };
    });
  }

  return merged;
}

export function maskLiveSourceForResponse(source: LiveSource, open: boolean): LiveSource {
  return {
    ...source,
    url: open ? maskUrlToken(source.url) : source.url,
    config: maskLiveSourceConfig(source.config, { maskUrls: open }),
  };
}

export function maskAddonForResponse<T extends { url: string; name: string }>(addon: T, open: boolean): T {
  if (!open) return addon;
  const maskedUrl = maskUrlToken(addon.url);
  return {
    ...addon,
    url: maskedUrl,
    name: addon.name === addon.url ? maskedUrl : addon.name,
  };
}

export function maskAddonDiagnosticForResponse(diag: AddonDiagnostic, open: boolean): AddonDiagnostic {
  if (!open) return diag;
  const maskedUrl = maskUrlToken(diag.url);
  return {
    ...diag,
    url: maskedUrl,
    name: diag.name === diag.url ? maskedUrl : diag.name,
    // configureUrl carries the personal manifest's path token; omit under open access.
    configureUrl: null,
    ...(diag.error ? { error: redactUrlsInText(diag.error) } : {}),
    ...(diag.serveError ? { serveError: redactUrlsInText(diag.serveError) } : {}),
  };
}
