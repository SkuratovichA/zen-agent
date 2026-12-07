import { main } from "./cli.ts";

if (process.argv[2] === "mcp") {
  // The server is the bundle beside this one; an ordinary command never loads it.
  await import(new URL("./zen-agent-mcp.js", import.meta.url).href);
} else {
  process.exitCode = await main(process.argv.slice(2));
}
