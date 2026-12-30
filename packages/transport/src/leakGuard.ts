import { type LeakEvent } from './types';

export interface LeakGuardOptions {
  routedHosts: string[];
  failClosed?: boolean;
  onLeak?: (event: LeakEvent) => void;
}

export interface LeakGuardHandle {
  isInstalled: boolean;
  isFailClosed: boolean;
  routedHosts: string[];
  uninstall: () => void;
}

let activeUninstall: (() => void) | null = null;

function extractHostname(urlLike: string): string | null {
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'https://localhost';
    return new URL(urlLike, base).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Browser runtime LeakGuard following Nym's official browser-routing guide.
 * Wraps `window.fetch` and `XMLHttpRequest.prototype.open` so any accidental
 * direct clearnet call to a routed BNB RPC host is intercepted and hard-blocked
 * (in addition to browser-level Content-Security-Policy connect-src enforcement).
 */
export function installLeakGuard(options: LeakGuardOptions): LeakGuardHandle {
  const routedSet = new Set(options.routedHosts.map((h) => h.toLowerCase()));
  const failClosed = options.failClosed ?? true;

  if (typeof window === 'undefined') {
    return {
      isInstalled: false,
      isFailClosed: failClosed,
      routedHosts: [...routedSet],
      uninstall: () => {},
    };
  }

  // Clean up previous guard if hot-reloading
  if (activeUninstall) {
    activeUninstall();
    activeUninstall = null;
  }

  const nativeFetch = window.fetch.bind(window);
  const nativeXhrOpen = XMLHttpRequest.prototype.open;

  const emitLeak = (source: 'fetch' | 'xhr', targetUrl: string) => {
    const reason = failClosed
      ? `KrestGuard LeakGuard (FAIL-CLOSED): Blocked direct clearnet ${source.toUpperCase()} request to routed host ${targetUrl}`
      : `KrestGuard LeakGuard (DETECT): Observed direct clearnet ${source.toUpperCase()} request to ${targetUrl}`;
    const evt: LeakEvent = {
      id: `leak-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      source,
      targetUrl,
      blocked: failClosed,
      reason,
    };
    options.onLeak?.(evt);
    if (failClosed) {
      throw new Error(reason);
    }
  };

  window.fetch = function krestguardFetch(input: RequestInfo | URL, init?: RequestInit) {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const host = extractHostname(urlStr);
    if (host && routedSet.has(host)) {
      emitLeak('fetch', urlStr);
    }
    return nativeFetch(input, init);
  };

  XMLHttpRequest.prototype.open = function krestguardXhrOpen(
    method: string,
    url: string | URL,
    asyncFlag?: boolean,
    username?: string | null,
    password?: string | null,
  ) {
    const urlStr = typeof url === 'string' ? url : url.toString();
    const host = extractHostname(urlStr);
    if (host && routedSet.has(host)) {
      emitLeak('xhr', urlStr);
    }
    return nativeXhrOpen.call(
      this,
      method,
      urlStr,
      asyncFlag ?? true,
      username ?? null,
      password ?? null,
    );
  };

  const uninstall = () => {
    window.fetch = nativeFetch;
    XMLHttpRequest.prototype.open = nativeXhrOpen;
  };
  activeUninstall = uninstall;

  return {
    isInstalled: true,
    isFailClosed: failClosed,
    routedHosts: [...routedSet],
    uninstall,
  };
}
