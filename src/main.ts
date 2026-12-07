import { main } from "./cli.ts";

if (process.argv[2] === "mcp") {
  // Loaded only here, so an ordinary command does not read the MCP SDK.
  const { runMcp } = await import("./mcp.ts");
  process.exit(await runMcp());
}
process.exitCode = await main(process.argv.slice(2));
