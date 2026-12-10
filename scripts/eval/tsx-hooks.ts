// Module hooks that let a Node script import the app's React components:
// `@/` resolves to src/, extensionless imports find their .ts/.tsx file,
// .tsx compiles with the project's own TypeScript, and CSS imports are empty.
// Registered by run-visuals-eval.ts for its server-side render check.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const SRC = new URL("../../src/", import.meta.url);
const EXTENSIONS = [".ts", ".tsx", "/index.ts", "/index.tsx"];

interface ResolveContext {
  parentURL?: string;
}
type NextResolve = (specifier: string, context: ResolveContext) => Promise<{ url: string }>;
type NextLoad = (url: string, context: object) => Promise<{ format: string; source: string | Uint8Array }>;

function withExtension(url: URL): string | null {
  const path = fileURLToPath(url);
  if (/\.[cm]?[jt]sx?$|\.json$|\.css$/.test(path) && existsSync(path)) return url.href;
  for (const ext of EXTENSIONS) {
    if (existsSync(path + ext)) return pathToFileURL(path + ext).href;
  }
  return null;
}

export async function resolve(specifier: string, context: ResolveContext, next: NextResolve) {
  if (specifier.startsWith("@/")) {
    const found = withExtension(new URL(specifier.slice(2), SRC));
    if (found) return { url: found, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const found = withExtension(new URL(specifier, context.parentURL));
    if (found) return { url: found, shortCircuit: true };
  }
  return next(specifier, context);
}

export async function load(url: string, context: object, next: NextLoad) {
  if (url.endsWith(".css")) return { format: "module", source: "export default {};", shortCircuit: true };
  if (url.endsWith(".tsx")) {
    const path = fileURLToPath(url);
    const output = ts.transpileModule(readFileSync(path, "utf8"), {
      fileName: path,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { format: "module", source: output.outputText, shortCircuit: true };
  }
  return next(url, context);
}
