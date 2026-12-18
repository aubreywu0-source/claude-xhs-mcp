#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { BrowserManager } from "./browser.js";
import { config } from "./config.js";
import { createServer } from "./tools.js";
import { XhsClient } from "./xhs.js";

const browser = new BrowserManager(config);
const client = new XhsClient(browser, config);

void serveStdio(() => createServer(client, browser, config));
console.error("claude-xhs-mcp is running on stdio");

const shutdown = async () => {
  if (!config.keepOpen) await browser.close();
  process.exit(0);
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
