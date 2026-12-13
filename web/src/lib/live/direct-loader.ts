/**
 * hls.js fragment loader that fetches a live segment straight from the CDN when
 * the playlist offers a direct address (`d=` on the proxied URL), and falls
 * back to the proxy if that fails. A host that failed once is not tried again
 * for the rest of the page, so a CDN that does need the proxy costs one retry.
 */

interface LoaderCallbacks {
  onSuccess: (...args: unknown[]) => void;
  onError: (...args: unknown[]) => void;
  onTimeout: (...args: unknown[]) => void;
  onAbort?: (...args: unknown[]) => void;
  onProgress?: (...args: unknown[]) => void;
}

interface LoaderLike {
  load(context: { url: string }, config: unknown, callbacks: LoaderCallbacks): void;
  abort(): void;
  destroy(): void;
}

type LoaderClass = new (config: unknown) => LoaderLike;

const failedHosts = new Set<string>();

/** The direct address carried by a proxied segment URL, if any. */
export function directAddress(url: string, base = "http://localhost"): string | null {
  try {
    const direct = new URL(url, base).searchParams.get("d");
    if (!direct || !direct.startsWith("https://")) return null;
    return failedHosts.has(new URL(direct).host) ? null : direct;
  } catch {
    return null;
  }
}

export function markDirectFailed(direct: string): void {
  try {
    failedHosts.add(new URL(direct).host);
  } catch {
    // ignore malformed addresses
  }
}

export function directFirstLoader(Base: LoaderClass): LoaderClass {
  return class DirectFirstLoader implements LoaderLike {
    private readonly hlsConfig: unknown;
    private current: LoaderLike;

    constructor(config: unknown) {
      this.hlsConfig = config;
      this.current = new Base(config);
    }

    load(context: { url: string }, config: unknown, callbacks: LoaderCallbacks): void {
      const base = typeof location === "undefined" ? "http://localhost" : location.href;
      const direct = directAddress(context.url, base);
      if (!direct) {
        this.current.load(context, config, callbacks);
        return;
      }
      const proxied = context.url;
      const fallback = () => {
        markDirectFailed(direct);
        this.current.destroy();
        this.current = new Base(this.hlsConfig);
        context.url = proxied;
        this.current.load(context, config, callbacks);
      };
      context.url = direct;
      this.current.load(context, config, { ...callbacks, onError: fallback, onTimeout: fallback });
    }

    abort(): void {
      this.current.abort();
    }

    destroy(): void {
      this.current.destroy();
    }

    // hls.js reads these from the active loader.
    get stats(): unknown {
      return (this.current as unknown as { stats?: unknown }).stats;
    }

    get context(): unknown {
      return (this.current as unknown as { context?: unknown }).context;
    }
  };
}
