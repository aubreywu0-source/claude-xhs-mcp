import fs from "node:fs/promises";
import path from "node:path";
import { UserFacingError } from "./errors.js";

export class OperationGate {
  private readonly lastRun = new Map<string, number>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly writeIntervalMs: number,
    private readonly publishIntervalMs: number,
  ) {}

  requireConfirmation(confirm: boolean, summary: string): void {
    if (!confirm) {
      throw new UserFacingError(
        `写操作尚未执行。请确认后使用 confirm=true 再调用。待执行：${summary}`,
      );
    }
  }

  async runExclusive<T>(kind: "write" | "publish", action: () => Promise<T>): Promise<T> {
    const previous = this.chain;
    let release!: () => void;
    this.chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;

    try {
      const interval = kind === "publish" ? this.publishIntervalMs : this.writeIntervalMs;
      const elapsed = Date.now() - (this.lastRun.get(kind) ?? 0);
      if (elapsed < interval) {
        await new Promise((resolve) => setTimeout(resolve, interval - elapsed));
      }
      const result = await action();
      this.lastRun.set(kind, Date.now());
      return result;
    } finally {
      release();
    }
  }
}

export async function assertAllowedMediaPath(input: string, mediaDir: string): Promise<string> {
  const root = path.resolve(mediaDir);
  const candidate = path.resolve(input);
  const relative = path.relative(root, candidate);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new UserFacingError(`媒体文件必须位于允许目录：${root}`);
  }

  const stat = await fs.stat(candidate).catch(() => null);
  if (!stat?.isFile()) {
    throw new UserFacingError(`媒体文件不存在：${candidate}`);
  }
  return candidate;
}

export class IdempotencyStore {
  private loaded = false;
  private values: Record<string, unknown> = {};

  constructor(private readonly filePath: string) {}

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      this.values = JSON.parse(await fs.readFile(this.filePath, "utf8")) as Record<string, unknown>;
    } catch {
      this.values = {};
    }
  }

  async get(key: string | undefined): Promise<unknown | undefined> {
    if (!key) return undefined;
    await this.load();
    return this.values[key];
  }

  async set(key: string | undefined, value: unknown): Promise<void> {
    if (!key) return;
    await this.load();
    this.values[key] = value;
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(this.values, null, 2), "utf8");
  }
}
