/** Logout, deletion and a change of user clean the browser from the list in
 * storageKeys.ts, so the list has to be complete: this reads the sources and fails on a
 * write under a key that nobody classified. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { CACHE_OWNER_KEY, DEVICE_STORE_KEY, LEGACY_EMBEDDED_KEY, LEGACY_OWNER_KEY, LEGACY_PLAN_KEY, STORAGE_KEYS, kindOf, purgeStorage } from "./storageKeys";
import { discardLegacyPlan, hasUnownedLegacyPlan, legacyPlanStatus, missingLegacySessions, readLegacyPlans } from "./legacyPlan";
import type { TrainingSession } from "./types";

const SRC = fileURLToPath(new URL("../", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const parsed = new Map<string, ts.SourceFile>();
function parse(path: string): ts.SourceFile {
  let file = parsed.get(path);
  if (!file) parsed.set(path, (file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)));
  return file;
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

/** What a key expression can be: whole keys, or `head*` when only the start is fixed. */
function keysOf(expression: ts.Expression, path: string): string[] | null {
  if (ts.isStringLiteralLike(expression)) return [expression.text];
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)) return keysOf(expression.expression, path);
  if (ts.isTemplateExpression(expression)) {
    if (expression.head.text) return [`${expression.head.text}*`];
    return keysOf(expression.templateSpans[0].expression, path)?.map((key) => (key.endsWith("*") ? key : `${key}*`)) ?? null;
  }
  if (ts.isBinaryExpression(expression)) {
    if (expression.operatorToken.kind !== ts.SyntaxKind.PlusToken) return null;
    return keysOf(expression.left, path)?.map((key) => (key.endsWith("*") ? key : `${key}*`)) ?? null;
  }
  if (ts.isConditionalExpression(expression)) {
    const both = [keysOf(expression.whenTrue, path), keysOf(expression.whenFalse, path)];
    return both[0] && both[1] ? [...both[0], ...both[1]] : null;
  }
  return ts.isIdentifier(expression) ? constant(expression.text, path) : null;
}

/** A `const` of this file, or one imported from another file of the app. */
function constant(name: string, path: string): string[] | null {
  let found: string[] | null = null;
  walk(parse(path), (node) => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) found = keysOf(node.initializer, path);
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
      const imported = node.importClause.namedBindings.elements.find((element) => element.name.text === name);
      const from = node.moduleSpecifier.text;
      if (!imported || !(from.startsWith("@/") || from.startsWith("."))) return;
      const base = from.startsWith("@/") ? join(SRC, from.slice(2)) : resolve(dirname(path), from);
      const target = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
      if (target) found = constant((imported.propertyName ?? imported.name).text, target);
    }
  });
  return found;
}

function propertyOf(node: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  for (const property of node.properties) {
    if (ts.isPropertyAssignment(property) && property.name.getText() === name) return property.initializer;
    if (ts.isShorthandPropertyAssignment(property) && property.name.text === name) return property.name;
  }
  return null;
}

/** Every place that writes a key: `.setItem`, a persisted zustand store, the query persister. */
function writes(path: string): { where: string; keys: string[] | null }[] {
  const out: { where: string; keys: string[] | null }[] = [];
  const file = parse(path);
  walk(file, (node) => {
    if (!ts.isCallExpression(node)) return;
    const where = `${relative(SRC, path)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const add = (key: ts.Expression | null | undefined) => out.push({ where, keys: key ? keysOf(key, path) : null });
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "setItem") {
      // The query persister hands its own key through: checked where the key is chosen.
      const passThrough = path.endsWith("app/providers.tsx") && node.arguments[0]?.getText() === "key";
      if (!passThrough) add(node.arguments[0]);
    } else if (ts.isIdentifier(callee) && callee.text === "createSyncStoragePersister") {
      add(ts.isObjectLiteralExpression(node.arguments[0]) ? propertyOf(node.arguments[0], "key") : null);
    } else if (ts.isIdentifier(callee) && callee.text === "persist" && node.arguments.length === 2 && ts.isObjectLiteralExpression(node.arguments[1])) {
      add(propertyOf(node.arguments[1], "name"));
    }
  });
  return out;
}

function classified(key: string): boolean {
  if (!key.endsWith("*")) return kindOf(key) !== null;
  return STORAGE_KEYS.some((entry) => entry.prefix && key.slice(0, -1).startsWith(entry.key));
}

const files = sources(SRC).filter((path) => !path.endsWith("lib/storageKeys.ts"));

test("every key written in the browser is classified", () => {
  const all = files.flatMap(writes);
  assert.ok(all.length > 25, `only ${all.length} writes found: the scan is broken`);
  const unreadable = all.filter((write) => !write.keys).map((write) => write.where);
  assert.deepEqual(unreadable, [], "keys the test cannot read: write them as constants");
  const unknown = all.flatMap((write) => write.keys!.filter((key) => !classified(key)).map((key) => `${write.where} ${key}`));
  assert.deepEqual(unknown, [], "add these to STORAGE_KEYS");
});

test("no other kind of browser storage appears unnoticed", () => {
  const found = files.filter((path) => /document\.cookie|indexedDB|\bcaches\.|(local|session)Storage\[/.test(readFileSync(path, "utf8")));
  assert.deepEqual(found.map((path) => relative(SRC, path)), []);
});

function fakeStorage(entries: Record<string, string>): Storage {
  const map = new Map(Object.entries(entries));
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  };
}

const dump = (storage: Storage) => Array.from({ length: storage.length }, (_, i) => storage.key(i)!).sort();

const FILLED = () => ({
  ...Object.fromEntries(STORAGE_KEYS.filter((entry) => entry.kind !== "legacy").map((entry) => [entry.prefix ? `${entry.key}x` : entry.key, "v"])),
  [DEVICE_STORE_KEY]: JSON.stringify({ state: { prefs: { menoMovimento: true, avvisami: true }, manualWeight: { weightKg: 70 } }, version: 0 }),
  "passo-nobody-classified": "v",
  "someone-else": "v",
});

test("leaving keeps the device's choices and nothing of the account", () => {
  const storage = fakeStorage(FILLED());
  purgeStorage(storage, { keepAuth: false });
  assert.deepEqual(dump(storage), [DEVICE_STORE_KEY, "passo-theme", "passo-tracking", "passo_pwa_dismissed", "passo-chart-intro", "someone-else"].sort());
  assert.deepEqual(JSON.parse(storage.getItem(DEVICE_STORE_KEY)!), { state: { prefs: { menoMovimento: true } }, version: 0 });
});

test("another account taking the device keeps only its own sign-in besides", () => {
  const storage = fakeStorage(FILLED());
  purgeStorage(storage, { keepAuth: true });
  assert.deepEqual(dump(storage), [DEVICE_STORE_KEY, "passo-theme", "passo-tracking", "passo_pwa_dismissed", "passo-chart-intro", "passo_dev_test_user", "passo_dev_token", "sb-x", "someone-else"].sort());
});

const session: TrainingSession = { title: "Lungo", date: "2026-12-28", sport: "running", steps: [] };

test("logout and repeated account changes preserve both old formats under the original owner", () => {
  const standalone = JSON.stringify({ sessions: [session] });
  const embedded = { sessions: [{ ...session, title: "Bici" }] };
  const storage = fakeStorage({
    [CACHE_OWNER_KEY]: "first",
    [LEGACY_PLAN_KEY]: standalone,
    [DEVICE_STORE_KEY]: JSON.stringify({ state: { plan: embedded } }),
  });
  purgeStorage(storage, { keepAuth: true });
  storage.setItem(CACHE_OWNER_KEY, "second");
  purgeStorage(storage, { keepAuth: false });
  assert.equal(storage.getItem(LEGACY_PLAN_KEY), standalone);
  assert.deepEqual(JSON.parse(storage.getItem(LEGACY_EMBEDDED_KEY)!), embedded);
  assert.equal(storage.getItem(LEGACY_OWNER_KEY), "first");
  assert.equal(legacyPlanStatus(storage, "second"), "hidden");
  assert.equal(hasUnownedLegacyPlan(storage), false);
  assert.deepEqual(readLegacyPlans(storage, "second"), []);
  assert.deepEqual(readLegacyPlans(storage, "first").map((plan) => plan.sessions?.[0].title), ["Lungo", "Bici"]);
  discardLegacyPlan(storage);
  purgeStorage(storage, { keepAuth: false });
  assert.equal(legacyPlanStatus(storage, "first"), "none");
});

test("a copy without an owner marker stays hidden after a new account claims the device", () => {
  const storage = fakeStorage({ [LEGACY_PLAN_KEY]: JSON.stringify({ sessions: [session] }) });
  purgeStorage(storage, { keepAuth: true });
  storage.setItem(CACHE_OWNER_KEY, "new");
  purgeStorage(storage, { keepAuth: true });
  assert.deepEqual(readLegacyPlans(storage, "new"), []);
  assert.equal(legacyPlanStatus(storage, "new"), "hidden");
  assert.equal(hasUnownedLegacyPlan(storage), true);
});

test("a nonempty database can still miss a session or a duplicate slot", () => {
  const other = { ...session, date: "2026-12-29" };
  const serverCopy = { ...session, id: "server-id", plan_id: "paused", description: null };
  assert.deepEqual(missingLegacySessions([session, other, session], [serverCopy]), [other, session]);
  assert.deepEqual(missingLegacySessions([session], [serverCopy]), []);
});
