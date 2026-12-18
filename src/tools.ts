import path from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { BrowserManager } from "./browser.js";
import type { AppConfig } from "./config.js";
import { errorMessage } from "./errors.js";
import { IdempotencyStore, OperationGate } from "./safety.js";
import type { XhsClient } from "./xhs.js";

const ok = (value: unknown) => {
  const structuredContent =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : Array.isArray(value)
        ? { items: value }
        : { value };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    structuredContent,
  };
};

const fail = (error: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: errorMessage(error) }],
});

const writeAnnotations = {
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
} as const;

export function createServer(
  client: XhsClient,
  browser: BrowserManager,
  appConfig: AppConfig,
): McpServer {
  const server = new McpServer({ name: "claude-xhs-mcp", version: "0.1.0" });
  const gate = new OperationGate(appConfig.writeIntervalMs, appConfig.publishIntervalMs);
  const idempotency = new IdempotencyStore(path.join(appConfig.dataDir, "idempotency.json"));

  const register = (
    name: string,
    description: string,
    schema: z.ZodType,
    annotations: Record<string, boolean>,
    handler: (args: any) => Promise<unknown>,
  ) => {
    server.registerTool(name, { description, inputSchema: schema, annotations }, async (args) => {
      try {
        return ok(await handler(args));
      } catch (error) {
        console.error(`[${name}] ${errorMessage(error)}`);
        return fail(error);
      }
    });
  };

  register("xhs_login", "打开可见浏览器，由用户扫码登录 Claude 的专用小红书账号。", z.object({}),
    { readOnlyHint: false, destructiveHint: false, openWorldHint: true }, async () => browser.login());

  register("xhs_login_status", "检查专用小红书账号当前是否已登录。", z.object({}),
    { readOnlyHint: true, openWorldHint: true }, async () => ({ loggedIn: await browser.isLoggedIn() }));

  register("xhs_list_feeds", "读取首页推荐笔记。", z.object({ limit: z.number().int().min(1).max(50).default(20) }),
    { readOnlyHint: true, openWorldHint: true }, async ({ limit }) => client.listFeeds(limit));

  register("xhs_search_notes", "按关键词搜索小红书笔记，返回 note_id 与 xsec_token。", z.object({
    keyword: z.string().min(1).max(100),
    limit: z.number().int().min(1).max(50).default(20),
  }), { readOnlyHint: true, openWorldHint: true }, async ({ keyword, limit }) => client.search(keyword, limit));

  register("xhs_get_note", "获取笔记正文、作者、图片、互动状态和首屏评论。", z.object({
    note_id: z.string().min(1),
    xsec_token: z.string().optional(),
  }), { readOnlyHint: true, openWorldHint: true }, async ({ note_id, xsec_token }) => client.getNote(note_id, xsec_token));

  register("xhs_get_user", "获取用户资料及公开笔记。", z.object({
    user_id: z.string().min(1),
    xsec_token: z.string().optional(),
  }), { readOnlyHint: true, openWorldHint: true }, async ({ user_id, xsec_token }) => client.getUser(user_id, xsec_token));

  register("xhs_like_note", "点赞或取消点赞一篇笔记。必须明确 confirm=true。", z.object({
    note_id: z.string().min(1),
    xsec_token: z.string().optional(),
    liked: z.boolean().default(true),
    confirm: z.boolean().default(false),
  }), writeAnnotations, async ({ note_id, xsec_token, liked, confirm }) => {
    gate.requireConfirmation(confirm, `${liked ? "点赞" : "取消点赞"}笔记 ${note_id}`);
    return gate.runExclusive("write", () => client.like(note_id, xsec_token, liked));
  });

  register("xhs_favorite_note", "收藏或取消收藏一篇笔记。必须明确 confirm=true。", z.object({
    note_id: z.string().min(1),
    xsec_token: z.string().optional(),
    collected: z.boolean().default(true),
    confirm: z.boolean().default(false),
  }), writeAnnotations, async ({ note_id, xsec_token, collected, confirm }) => {
    gate.requireConfirmation(confirm, `${collected ? "收藏" : "取消收藏"}笔记 ${note_id}`);
    return gate.runExclusive("write", () => client.favorite(note_id, xsec_token, collected));
  });

  register("xhs_post_comment", "在笔记下发表评论。必须明确 confirm=true。", z.object({
    note_id: z.string().min(1),
    xsec_token: z.string().optional(),
    content: z.string().min(1).max(500),
    confirm: z.boolean().default(false),
    idempotency_key: z.string().min(8).max(100).optional(),
  }), writeAnnotations, async ({ note_id, xsec_token, content, confirm, idempotency_key }) => {
    gate.requireConfirmation(confirm, `在笔记 ${note_id} 发表评论：“${content.slice(0, 60)}”`);
    const previous = await idempotency.get(idempotency_key);
    if (previous) return { reused: true, result: previous };
    const result = await gate.runExclusive("write", () => client.comment(note_id, xsec_token, content));
    await idempotency.set(idempotency_key, result);
    return result;
  });

  register("xhs_reply_comment", "回复笔记中的指定评论；该功能依赖评论已加载到页面。必须明确 confirm=true。", z.object({
    note_id: z.string().min(1),
    xsec_token: z.string().optional(),
    comment_id: z.string().min(1),
    content: z.string().min(1).max(500),
    confirm: z.boolean().default(false),
    idempotency_key: z.string().min(8).max(100).optional(),
  }), writeAnnotations, async ({ note_id, xsec_token, comment_id, content, confirm, idempotency_key }) => {
    gate.requireConfirmation(confirm, `回复评论 ${comment_id}：“${content.slice(0, 60)}”`);
    const previous = await idempotency.get(idempotency_key);
    if (previous) return { reused: true, result: previous };
    const result = await gate.runExclusive("write", () => client.reply(note_id, xsec_token, comment_id, content));
    await idempotency.set(idempotency_key, result);
    return result;
  });

  register("xhs_publish_images", `发布图文笔记。图片必须位于 ${appConfig.mediaDir}。必须明确 confirm=true。`, z.object({
    title: z.string().min(1).max(20),
    content: z.string().min(1).max(1000),
    image_paths: z.array(z.string().min(1)).min(1).max(18),
    confirm: z.boolean().default(false),
    idempotency_key: z.string().min(8).max(100).optional(),
  }), writeAnnotations, async ({ title, content, image_paths, confirm, idempotency_key }) => {
    gate.requireConfirmation(confirm, `发布图文《${title}》，共 ${image_paths.length} 张图片`);
    const previous = await idempotency.get(idempotency_key);
    if (previous) return { reused: true, result: previous };
    const result = await gate.runExclusive("publish", () => client.publishImages(title, content, image_paths));
    await idempotency.set(idempotency_key, result);
    return result;
  });

  register("xhs_publish_video", `发布视频笔记。视频必须位于 ${appConfig.mediaDir}。必须明确 confirm=true。`, z.object({
    title: z.string().min(1).max(20),
    content: z.string().min(1).max(1000),
    video_path: z.string().min(1),
    confirm: z.boolean().default(false),
    idempotency_key: z.string().min(8).max(100).optional(),
  }), writeAnnotations, async ({ title, content, video_path, confirm, idempotency_key }) => {
    gate.requireConfirmation(confirm, `发布视频《${title}》`);
    const previous = await idempotency.get(idempotency_key);
    if (previous) return { reused: true, result: previous };
    const result = await gate.runExclusive("publish", () => client.publishVideo(title, content, video_path));
    await idempotency.set(idempotency_key, result);
    return result;
  });

  return server;
}
