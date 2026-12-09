/** Minimal JSON transport over fetch. Every non-2xx becomes a thrown ApiError so query/mutation
 * libraries see real failures; nothing is retried here (mutations must never be replayed blindly). */
import { ApiError, routeStepUp, type RouteStepUp } from "./errors";

export type RequestOptions = {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** A file sent as it is (an upload), with the type the sender gives it. Not combined with `body`. */
  raw?: { data: Blob; contentType: string };
  /** "blob": the answer is a file (a bank file, an uploaded bill), returned as it came with its type. Errors are still JSON. */
  responseType?: "json" | "blob";
  /** Required by the cell on grant creation and mandate reservations. */
  idempotencyKey?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

export type Transport = {
  request<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, opts?: RequestOptions): Promise<T>;
};

export type TransportConfig = {
  /** "/api/bff" for token-bearing calls, "" for same-origin browser flows. */
  baseUrl: string;
  /** CSRF token for state-changing calls through the BFF. May wait for the session to load: a write sent before the token is known would be refused. */
  csrf?: () => string | undefined | Promise<string | undefined>;
  fetchImpl?: typeof fetch;
  /** Called once when the cell's central step-up guard refuses a request and names the change to prove. Resolves the proof to send with the same
   * request, or undefined to give up (the original refusal is then thrown). Never called for any other refusal. */
  onRouteStepUp?: (need: RouteStepUp) => Promise<string | undefined>;
};

export function newCorrelationId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Encodes one path segment while keeping the cell's `{id}:action` syntax readable. */
export function seg(value: string): string {
  return encodeURIComponent(value).replace(/%3A/gi, ":");
}

export function createTransport(config: TransportConfig): Transport {
  const doFetch = config.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  return {
    async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      const url = `${config.baseUrl}${path}${qs.size ? `?${qs.toString()}` : ""}`;
      const accept = opts.responseType === "blob" ? "*/*" : "application/json";
      const headers: Record<string, string> = { accept, "x-correlation-id": newCorrelationId(), ...opts.headers };
      if (opts.raw) headers["content-type"] = opts.raw.contentType;
      else if (opts.body !== undefined) headers["content-type"] = "application/json";
      if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
      if (method !== "GET") {
        const csrf = await config.csrf?.();
        if (csrf) headers["x-zid-csrf"] = csrf;
      }
      const body = opts.raw ? opts.raw.data : opts.body === undefined ? undefined : JSON.stringify(opts.body);
      const send = (extra?: Record<string, string>) =>
        doFetch(url, {
          method,
          headers: extra ? { ...headers, ...extra } : headers,
          body, // the same bytes on a retry: the proof is bound to a digest of them
          credentials: "same-origin",
          cache: "no-store",
          signal: opts.signal,
        });
      let res = await send();
      if (!res.ok) {
        const refusal = await ApiError.from(res);
        const need = headers["x-step-up-proof"] === undefined ? routeStepUp(refusal) : null;
        const proof = need && config.onRouteStepUp ? await config.onRouteStepUp(need) : undefined;
        if (!proof) throw refusal;
        res = await send({ "x-step-up-proof": proof }); // one retry, with the proof made for exactly this request
      }
      if (!res.ok) throw await ApiError.from(res);
      if (res.status === 204) return undefined as T;
      if (opts.responseType === "blob") return (await res.blob()) as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    },
  };
}
