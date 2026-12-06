// Builds dist/zen-agent.js: the command, with the script it runs inside the Zen window carried as text.
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const common = { bundle: true, legalComments: "none", logLevel: "warning", write: false } as const;

const bundleMod = async (version: string): Promise<string> => {
  const result = await build({
    ...common,
    entryPoints: ["src/mod/main.ts"],
    format: "iife",
    target: "firefox140",
    define: { __VERSION__: JSON.stringify(version) },
  });
  return result.outputFiles[0]?.text ?? "";
};

// The version is a hash of the script itself, so a changed build replaces the one a running window holds.
const version = createHash("sha256").update(await bundleMod("")).digest("hex").slice(0, 12);
const mod = await bundleMod(version);

const command = await build({
  ...common,
  entryPoints: ["src/main.ts"],
  format: "esm",
  platform: "node",
  target: "node22",
  banner: { js: "#!/usr/bin/env node" },
  define: { __MOD__: JSON.stringify(mod) },
});

mkdirSync("dist", { recursive: true });
writeFileSync("dist/zen-agent.js", command.outputFiles[0]?.text ?? "");
chmodSync("dist/zen-agent.js", 0o755);
console.log(`dist/zen-agent.js, window script ${version}`);
