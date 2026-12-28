/** Coming back after the session ended: only to a page of this app, with the form as it was. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loginHref, safeInternalPath } from "./navigation";
import { mergeForm } from "./storedForm";

test("`from` accepts only paths of this app", () => {
  for (const path of ["/week", "/session/abc?from=%2Ftoday", "/week/programs/drafts/1/modifica?goalId=2", "/profile/zone#passo"]) {
    assert.equal(safeInternalPath(path), path);
  }
  for (const path of [null, "", "/", "/login", "/login?from=/x", "week", "//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "/.//evil.example", "/a/..//evil.example", "/\tevil", "/%2e/../login"]) {
    assert.equal(safeInternalPath(path), null, String(path));
  }
  assert.equal(loginHref("/week?x=1"), "/login?from=%2Fweek%3Fx%3D1");
  assert.equal(loginHref("/"), "/login");
});

test("a form keeps what was typed and follows the server elsewhere", () => {
  const base = { name: "A", goal: "g1", days: [0, 1] };
  const typed = { name: "Mio", goal: "g1", days: [0, 1] };
  assert.deepEqual(mergeForm(base, typed, { name: "B", goal: "g2", days: [2] }), { name: "Mio", goal: "g2", days: [2] });
  assert.equal(mergeForm("x", "x", "y"), "y");
  assert.equal(mergeForm("x", "typed", "y"), "typed");
  assert.deepEqual(mergeForm(["1"], ["2"], ["3"]), ["2"]);
});
