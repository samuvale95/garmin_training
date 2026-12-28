import { getAccessToken } from "./auth";
import { ApiError, isDeletedAccount } from "./apiFailure";
export { ApiError } from "./apiFailure";
import { isPlanLimitsConfirmation } from "./errorText";
import { trackApi } from "./tracker";
import type { ApiErrorBody, QuotaErrorBody } from "./types";

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000";

/** Absolute URL for an API path. The base may carry a path (the test instance serves the
 * API under `https://host:10000/api/`), so the leading slash of `path` must not reset it
 * the way `new URL("/x", base)` would. */
export function apiEndpoint(path: string): URL {
  const base = API_BASE_URL.endsWith("/") ? API_BASE_URL : `${API_BASE_URL}/`;
  return new URL(path.replace(/^\/+/, ""), base);
}

/** Every route on the backend now requires a signed-in caller (see `api/app.py`'s
 * auth-gated routers) -- this is the one place that attaches the header, so no call
 * site can forget it. `null` (signed out) still sends the request rather than short-
 * circuiting: the backend's 401 is the single source of truth for "not authenticated,"
 * so the UI's redirect-to-login logic only has to react to `ApiError` with
 * `category === "auth_failed"`, not duplicate a client-side check here too. */
async function authHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** The AI allowance is spent (HTTP 429 `{code: "quota_finita"}` from the two AI-guarded
 * endpoints: `POST /plan/session-variant` and `POST /plan/drafts/{id}/generate`). Still an
 * `ApiError` (category `rate_limited`, readable `message`), so existing error handling keeps
 * working; screens that want the quota screen check `isQuotaError` first. */
export class QuotaError extends ApiError {
  declare readonly code: "quota_finita";
  kind: QuotaErrorBody["kind"];
  resetsAt: string;

  constructor(status: number, body: QuotaErrorBody) {
    super(status, body);
    this.name = "QuotaError";
    this.kind = body.kind;
    this.resetsAt = body.resets_at;
  }
}

export function isQuotaError(error: unknown): error is QuotaError {
  return error instanceof QuotaError;
}

function isQuotaBody(body: unknown): body is QuotaErrorBody {
  return typeof body === "object" && body !== null && (body as { code?: unknown }).code === "quota_finita";
}

/** Longest we'll wait on the backend before giving up.
 *
 * Every endpoint here fans out to Garmin or Strava, and a hung upstream call used to
 * hang the query forever -- there was no timeout and no abort, so a screen could wait
 * indefinitely with nothing to show. */
const REQUEST_TIMEOUT_MS = 25_000;

/** Combines the caller's abort signal (TanStack Query passes one per query, aborted when
 * the query is cancelled or its component unmounts) with the timeout above.
 *
 * Combined by hand rather than with `AbortSignal.any`, which needs Safari 17.4+ -- this
 * runs as an installed iOS PWA, where the browser is whatever the phone is on. Likewise
 * `AbortSignal.timeout` is only used when present: losing the timeout on an old browser
 * is a degradation, but a `TypeError` would fail every single request.
 */
function requestSignal(signal?: AbortSignal, timeoutMs: number = REQUEST_TIMEOUT_MS): AbortSignal | undefined {
  const timeout =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  if (!signal) return timeout;
  if (!timeout) return signal;

  const controller = new AbortController();
  for (const source of [signal, timeout]) {
    if (source.aborted) {
      controller.abort(source.reason);
      break;
    }
    source.addEventListener("abort", () => controller.abort(source.reason), { once: true });
  }
  return controller.signal;
}

/** `fetch` that tells the interaction log about failures and slow answers. A network
 * error or timeout has no response, so it is recorded here with status 0. */
const requestAuth = new WeakMap<Response, string>();
const deletedAccountListeners = new Set<() => void>();

export function onDeletedAccount(listener: () => void): () => void {
  deletedAccountListeners.add(listener);
  return () => { deletedAccountListeners.delete(listener); };
}

async function timedFetch(input: URL, init: RequestInit): Promise<Response> {
  const startedAt = performance.now();
  try {
    const response = await fetch(input, init);
    const authorization = new Headers(init.headers).get("Authorization");
    if (authorization) requestAuth.set(response, authorization);
    const confirmation = response.status === 422 && init.method === "POST" && input.pathname.endsWith("/plan/sessions")
      && isPlanLimitsConfirmation(response.status, (await response.clone().json().catch(() => null))?.message);
    if (!confirmation) trackApi(response.url || input.toString(), response.status, startedAt);
    return response;
  } catch (error) {
    trackApi(input.toString(), 0, startedAt);
    throw readableNetworkError(error);
  }
}

/** Screens show `error.message` as it is: a request with no answer must not say «Failed
 * to fetch». Same error types as `fetch`, so `isTransientError` still recognises them. */
function readableNetworkError(error: unknown): unknown {
  if (error instanceof TypeError) return new TypeError("Non riesco a raggiungere Passo. Controlla la connessione e riprova.", { cause: error });
  if (error instanceof DOMException && error.name === "TimeoutError") return new DOMException("Passo non ha risposto in tempo. Riprova.", "TimeoutError");
  return error;
}

async function handle<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    if (response.status === 429 && isQuotaBody(payload)) throw new QuotaError(response.status, payload);
    const body: ApiErrorBody = typeof payload?.message === "string"
      ? payload
      : { category: "server_error", message: response.statusText, details: [] };
    const error = new ApiError(response.status, body);
    if (isDeletedAccount(error) && typeof window !== "undefined") {
      const authorization = requestAuth.get(response);
      const token = await getAccessToken();
      if (token && authorization === `Bearer ${token}`) {
        deletedAccountListeners.forEach((listener) => listener());
      }
    }
    throw error;
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export async function apiGet<T>(
  path: string,
  params?: Record<string, string | undefined>,
  signal?: AbortSignal
): Promise<T> {
  const url = apiEndpoint(path);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
  }
  if (BATCHING && !UNBATCHED.has(path)) return batchedGet<T>(url, signal);
  const response = await timedFetch(url, { cache: "no-store", signal: requestSignal(signal), headers: await authHeaders() });
  return handle<T>(response);
}

// ---- read batching ---------------------------------------------------------------------
//
// Reads started within the same few milliseconds (a screen mounting a dozen queries) go
// out as one `POST /batch`; the server answers each as an NDJSON line as soon as it is
// ready, so a slow one holds up only itself. Anything the batch could not answer --
// network error, older server without /batch, a line that never came -- falls back to
// its own plain request, so batching can only remove round trips, never lose a read.

const BATCHING = typeof window !== "undefined";
/** Reads that must travel alone: `/strava/authorize` issues a one-time `state` bound to
 * the caller, which the server does not hand out inside `/batch`. */
const UNBATCHED = new Set(["/strava/authorize"]);
const BATCH_WINDOW_MS = 8;
const BATCH_MAX = 40;

interface PendingGet {
  url: URL;
  signal?: AbortSignal;
  resolve: (response: Response) => void;
  reject: (error: unknown) => void;
}

let queue: PendingGet[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function batchedGet<T>(url: URL, signal?: AbortSignal): Promise<T> {
  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    queue.push({ url, signal, resolve, reject });
    if (queue.length >= BATCH_MAX) flush();
    else if (!flushTimer) flushTimer = setTimeout(flush, BATCH_WINDOW_MS);
  }).then((response) => handle<T>(response));
}

async function single(item: PendingGet): Promise<void> {
  try {
    item.resolve(await timedFetch(item.url, { cache: "no-store", signal: requestSignal(item.signal), headers: await authHeaders() }));
  } catch (error) {
    item.reject(error);
  }
}

function flush(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  const items = queue.filter((item) => !item.signal?.aborted);
  for (const item of queue) if (item.signal?.aborted) item.reject(item.signal.reason);
  queue = [];
  if (items.length === 0) return;
  if (items.length === 1) {
    void single(items[0]);
    return;
  }
  void sendBatch(items);
}

async function sendBatch(items: PendingGet[]): Promise<void> {
  const settled = new Set<number>();
  try {
    const response = await timedFetch(apiEndpoint("/batch"), {
      method: "POST",
      headers: { ...(await authHeaders()), "Content-Type": "application/json" },
      body: JSON.stringify({ paths: items.map((item) => item.url.pathname + item.url.search) }),
      cache: "no-store",
      signal: requestSignal(undefined),
    });
    if (!response.ok || !response.body) throw new Error(`batch ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!line.trim()) continue;
        const { i, status, body } = JSON.parse(line) as { i: number; status: number; body: unknown };
        const item = items[i];
        if (!item || settled.has(i)) continue;
        settled.add(i);
        if (item.signal?.aborted) item.reject(item.signal.reason);
        else {
          const answer = new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
          const authorization = requestAuth.get(response);
          if (authorization) requestAuth.set(answer, authorization);
          item.resolve(answer);
        }
      }
      if (done) break;
    }
  } catch {
    // Fall through: whatever was not answered is fetched on its own below.
  }
  items.forEach((item, i) => {
    if (!settled.has(i)) void single(item);
  });
}

export async function apiGetBlob(
  path: string,
  params?: Record<string, string | undefined>
): Promise<Blob> {
  const url = apiEndpoint(path);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
  }
  const response = await timedFetch(url, { cache: "no-store", headers: await authHeaders() });
  if (!response.ok) {
    return handle<Blob>(response);
  }
  return await response.blob();
}

/** `timeoutMs` for the few calls that are slow by design (plan generation waits on a
 * model); everything else keeps the default above. */
export async function apiPost<T>(path: string, body?: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<T> {
  const response = await timedFetch(apiEndpoint(path), {
    method: "POST",
    headers: { ...(await authHeaders()), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: requestSignal(signal, timeoutMs),
  });
  return handle<T>(response);
}

export async function apiPut<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await timedFetch(apiEndpoint(path), {
    method: "PUT",
    headers: { ...(await authHeaders()), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: requestSignal(signal),
  });
  return handle<T>(response);
}

export async function apiPostForm<T>(path: string, form: FormData): Promise<T> {
  const response = await timedFetch(apiEndpoint(path), {
    method: "POST",
    headers: await authHeaders(),
    body: form,
    cache: "no-store",
    signal: requestSignal(),
  });
  return handle<T>(response);
}

export async function apiPatch<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await timedFetch(apiEndpoint(path), {
    method: "PATCH",
    headers: { ...(await authHeaders()), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: requestSignal(signal),
  });
  return handle<T>(response);
}

/** `body` for the few deletes that need one (`DELETE /account` carries its confirmation). */
export async function apiDelete<T>(path: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  const response = await timedFetch(apiEndpoint(path), {
    method: "DELETE",
    headers: { ...(await authHeaders()), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: requestSignal(signal),
  });
  return handle<T>(response);
}

/** Absolute URL for a server-relative path (e.g. a `FoodEntry.image_url`), for use
 * directly in an `<img src>` -- the API base is the host, not the app's own origin.
 * If path is already a data: URI or an absolute URL, returns it as-is. */
export function apiUrl(path: string): string {
  if (path.startsWith("data:") || path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  return apiEndpoint(path).toString();
}

/** Whether a failed request is worth repeating by itself: the server was asleep or briefly
 * unreachable, not wrong. The free hosting tier sleeps after 15 idle minutes and takes
 * 30-60 s to wake, longer than one request's timeout, so the first screen after a pause
 * used to fail almost entirely with errors that a second attempt would not have had. */
export function isTransientError(error: unknown): boolean {
  if (error instanceof ApiError) return error.category !== "integration_unavailable" && [502, 503, 504].includes(error.status);
  if (error instanceof DOMException) return error.name === "TimeoutError";
  // fetch rejects with a TypeError when the connection itself fails.
  return error instanceof TypeError;
}

/** Starts waking the server the moment the app opens, before any screen asks for data,
 * and resolves when it answers. Long timeout on purpose: this is the one request that is
 * expected to wait out a cold start. */
export async function wakeServer(timeoutMs = 90_000): Promise<boolean> {
  try {
    const response = await fetch(apiEndpoint("/health"), {
      cache: "no-store",
      signal: requestSignal(undefined, timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}
