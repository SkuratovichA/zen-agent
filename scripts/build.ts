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

// Two bundles: the command, and the MCP server it starts for "zen-agent mcp", so an ordinary command does not parse the SDK.
const bundleNode = async (entry: string): Promise<string> => {
  const result = await build({
    ...common,
    entryPoints: [entry],
    format: "esm",
    platform: "node",
    target: "node22",
    define: { __MOD__: JSON.stringify(mod) },
  });
  return result.outputFiles[0]?.text ?? "";
};

mkdirSync("dist", { recursive: true });
writeFileSync("dist/zen-agent.js", `#!/usr/bin/env node\n${await bundleNode("src/main.ts")}`);
chmodSync("dist/zen-agent.js", 0o755);
writeFileSync("dist/zen-agent-mcp.js", await bundleNode("src/mcp-main.ts"));
console.log(`dist/zen-agent.js and dist/zen-agent-mcp.js, window script ${version}`);
