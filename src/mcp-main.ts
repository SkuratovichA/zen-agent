import { runMcp } from "./mcp.ts";

// The entry of dist/zen-agent-mcp.js: the MCP server lives in its own bundle, so the command line does not parse the SDK.
process.exit(await runMcp());
