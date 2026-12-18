import os from "node:os";
import path from "node:path";

function envBoolean(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return /^(1|true|yes|on)$/i.test(raw);
}

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

const defaultDataDir = path.join(os.homedir(), ".claude-xhs-mcp");

export const config = {
  baseUrl: (process.env.XHS_BASE_URL ?? "https://www.xiaohongshu.com").replace(/\/$/, ""),
  creatorUrl: (process.env.XHS_CREATOR_URL ?? "https://creator.xiaohongshu.com").replace(/\/$/, ""),
  dataDir: path.resolve(process.env.XHS_DATA_DIR ?? defaultDataDir),
  mediaDir: path.resolve(process.env.XHS_MEDIA_DIR ?? path.join(process.cwd(), "media")),
  headless: envBoolean("XHS_HEADLESS", false),
  keepOpen: envBoolean("XHS_KEEP_OPEN", true),
  pageTimeoutMs: envNumber("XHS_PAGE_TIMEOUT_MS", 45_000),
  writeIntervalMs: envNumber("XHS_WRITE_INTERVAL_MS", 5_000),
  publishIntervalMs: envNumber("XHS_PUBLISH_INTERVAL_MS", 60_000),
  loginTimeoutMs: envNumber("XHS_LOGIN_TIMEOUT_MS", 180_000),
  maxSearchResults: Math.min(50, envNumber("XHS_MAX_SEARCH_RESULTS", 20)),
};

export type AppConfig = typeof config;
