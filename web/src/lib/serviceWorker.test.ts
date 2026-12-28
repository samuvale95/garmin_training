import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");

/** Runs sw.js against an in-memory cache and a network that can be switched off. */
function worker() {
  const listeners: Record<string, (event: unknown) => void> = {};
  const stored = new Map<string, Map<string, string>>([["passo-pwa-v3", new Map([["/", "old home"]])]]);
  const network = { up: true };
  const pathOf = (request: string | { url: string }) => new URL(typeof request === "string" ? request : request.url, "https://passo.test").pathname;
  const cache = (name: string) => {
    if (!stored.has(name)) stored.set(name, new Map());
    const entries = stored.get(name)!;
    return {
      addAll: async (paths: string[]) => paths.forEach((path) => entries.set(path, `stored ${path}`)),
      put: async (request: { url: string }) => void entries.set(pathOf(request), "put"),
    };
  };
  runInNewContext(source, {
    URL,
    self: { addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener), skipWaiting() {}, clients: { claim() {} }, location: { origin: "https://passo.test" } },
    caches: {
      open: async (name: string) => cache(name),
      keys: async () => [...stored.keys()],
      delete: async (name: string) => stored.delete(name),
      match: async (request: string | { url: string }) => [...stored.values()].map((entries) => entries.get(pathOf(request))).find(Boolean),
    },
    fetch: async (request: { url: string }) => {
      if (!network.up) throw new TypeError("offline");
      return { status: 200, type: "basic", body: `network ${pathOf(request)}`, clone() { return this; } };
    },
  });
  async function lifecycle(type: "install" | "activate") {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]({ waitUntil: (promise: Promise<unknown>) => (done = promise) });
    await done;
  }
  async function get(path: string, mode = "navigate") {
    let answer: Promise<unknown> | null = null;
    listeners.fetch({ request: { method: "GET", mode, url: `https://passo.test${path}`, headers: { get: () => null } }, respondWith: (promise: Promise<unknown>) => (answer = promise) });
    const response = await (answer as Promise<{ body?: string } | string | undefined> | null);
    return response == null ? null : typeof response === "string" ? response : response.body;
  }
  return { network, stored, lifecycle, get };
}

test("no app page is ever stored or served from a cache; offline gets the offline page", async () => {
  const sw = worker();
  await sw.lifecycle("install");
  await sw.lifecycle("activate");
  assert.deepEqual([...sw.stored.keys()], ["passo-pwa-v4"]);
  assert.equal(await sw.get("/"), "network /");
  assert.equal(await sw.get("/today"), "network /today");
  // A plain fetch of the home page is not the worker's business either.
  assert.equal(await sw.get("/", "cors"), null);
  sw.network.up = false;
  for (const path of ["/", "/today", "/week/programs"]) assert.equal(await sw.get(path), "stored /offline.html");
  assert.ok(![...sw.stored.get("passo-pwa-v4")!.keys()].some((path) => path === "/" || path === "/today"));
});

test("the offline page needs nothing from the network", () => {
  const page = readFileSync(new URL("../../public/offline.html", import.meta.url), "utf8");
  assert.doesNotMatch(page, /<link\b|src=|url\(|https?:\/\//);
});
