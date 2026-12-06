// Builds dist/mod.js, the script zen-agent runs inside the Zen window.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const bundle = async (version: string): Promise<string> => {
  const result = await build({
    entryPoints: ["src/mod/main.ts"],
    bundle: true,
    format: "iife",
    target: "firefox140",
    legalComments: "none",
    logLevel: "warning",
    write: false,
    define: { __VERSION__: JSON.stringify(version) },
  });
  return result.outputFiles[0]?.text ?? "";
};

// The version is a hash of the script itself, so a changed build replaces the one a running window holds.
const version = createHash("sha256").update(await bundle("")).digest("hex").slice(0, 12);
mkdirSync("dist", { recursive: true });
writeFileSync("dist/mod.js", await bundle(version));
console.log(`dist/mod.js ${version}`);
