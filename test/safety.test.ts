import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assertAllowedMediaPath, OperationGate } from "../src/safety.js";

test("write operations require explicit confirmation", () => {
  const gate = new OperationGate(0, 0);
  assert.throws(() => gate.requireConfirmation(false, "test"), /confirm=true/);
  assert.doesNotThrow(() => gate.requireConfirmation(true, "test"));
});

test("media paths cannot escape configured directory", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "xhs-media-"));
  const inside = path.join(root, "inside.png");
  const outside = path.join(path.dirname(root), "outside.png");
  await fs.writeFile(inside, "ok");
  await fs.writeFile(outside, "no");
  assert.equal(await assertAllowedMediaPath(inside, root), inside);
  await assert.rejects(() => assertAllowedMediaPath(outside, root), /媒体文件必须位于允许目录/);
});
