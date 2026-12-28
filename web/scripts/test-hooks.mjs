// `npm test`: Node strips the types itself; this only teaches it the project's import
// paths (`@/…` and no extension). Components (.tsx) are not loaded by these tests.
import { existsSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = new URL("../src/", import.meta.url);
const isFile = (path) => existsSync(path) && statSync(path).isFile();

registerHooks({
  resolve(specifier, context, nextResolve) {
    const local = specifier.startsWith("@/") || ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith(SRC.href));
    if (local) {
      const base = fileURLToPath(specifier.startsWith("@/") ? new URL(specifier.slice(2), SRC) : new URL(specifier, context.parentURL));
      const found = [base, `${base}.ts`, `${base}/index.ts`].find(isFile);
      if (found) return nextResolve(pathToFileURL(found).href, context);
    }
    return nextResolve(specifier, context);
  },
  // The package has no "type": say that these are ES modules in TypeScript.
  load(url, context, nextLoad) {
    return nextLoad(url, url.startsWith(SRC.href) && url.endsWith(".ts") ? { ...context, format: "module-typescript" } : context);
  },
});
