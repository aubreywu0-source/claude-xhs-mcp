import path from "node:path";
import type { Locator, Page } from "playwright";
import type { AppConfig } from "./config.js";
import { BrowserManager } from "./browser.js";
import { UserFacingError } from "./errors.js";
import { assertAllowedMediaPath } from "./safety.js";
import type { NoteDetail, NoteSummary } from "./types.js";

type UnknownRecord = Record<string, any>;

function unwrap<T>(value: T | { value?: T; _value?: T } | undefined): T | undefined {
  if (value && typeof value === "object") {
    const wrapped = value as { value?: T; _value?: T };
    return wrapped.value ?? wrapped._value ?? (value as T);
  }
  return value as T | undefined;
}

function textValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function imageUrl(image: UnknownRecord | undefined): string {
  const list = image?.infoList ?? [];
  return textValue(list?.[0]?.url ?? image?.urlDefault ?? image?.urlPre ?? image?.url);
}

function attributeSelectorValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function mapFeed(feed: UnknownRecord, baseUrl: string): NoteSummary {
  const card = feed.noteCard ?? feed.note_card ?? feed;
  const id = textValue(feed.id ?? card.noteId ?? card.note_id);
  const xsecToken = textValue(feed.xsecToken ?? feed.xsec_token ?? card.xsecToken);
  const user = card.user ?? card.author ?? {};
  const interact = card.interactInfo ?? card.interact_info ?? {};
  const images = (card.imageList ?? card.image_list ?? []).map((item: UnknownRecord) => imageUrl(item)).filter(Boolean);
  const params = xsecToken ? `?xsec_token=${encodeURIComponent(xsecToken)}&xsec_source=pc_search` : "";
  return {
    id,
    xsecToken,
    title: textValue(card.displayTitle ?? card.title),
    content: textValue(card.desc ?? card.content),
    author: textValue(user.nickname ?? user.nickName ?? user.name),
    authorId: textValue(user.userId ?? user.user_id ?? user.id),
    likes: textValue(interact.likedCount ?? interact.liked_count),
    comments: textValue(interact.commentCount ?? interact.comment_count),
    collects: textValue(interact.collectedCount ?? interact.collected_count),
    cover: imageUrl(card.cover),
    images,
    type: textValue(card.type ?? feed.modelType),
    url: id ? `${baseUrl}/explore/${id}${params}` : "",
  };
}

async function initialState(page: Page): Promise<UnknownRecord> {
  return page.evaluate(() => {
    const state = (window as any).__INITIAL_STATE__;
    if (!state) return {};
    return JSON.parse(JSON.stringify(state));
  });
}

async function firstVisible(locators: Locator[]): Promise<Locator | undefined> {
  for (const locator of locators) {
    if (await locator.first().isVisible({ timeout: 1_500 }).catch(() => false)) return locator.first();
  }
  return undefined;
}

export class XhsClient {
  constructor(
    private readonly browser: BrowserManager,
    private readonly appConfig: AppConfig,
  ) {}

  noteUrl(noteId: string, xsecToken?: string): string {
    const query = xsecToken
      ? `?xsec_token=${encodeURIComponent(xsecToken)}&xsec_source=pc_search`
      : "";
    return `${this.appConfig.baseUrl}/explore/${encodeURIComponent(noteId)}${query}`;
  }

  async listFeeds(limit: number): Promise<NoteSummary[]> {
    await this.browser.requireLogin();
    const page = await this.browser.navigate(`${this.appConfig.baseUrl}/explore`);
    const state = await initialState(page);
    const feeds = unwrap<UnknownRecord[]>(state.homeFeed?.feeds) ?? unwrap<UnknownRecord[]>(state.feed?.feeds) ?? [];
    return feeds.slice(0, limit).map((feed) => mapFeed(feed, this.appConfig.baseUrl));
  }

  async search(keyword: string, limit: number): Promise<NoteSummary[]> {
    await this.browser.requireLogin();
    const url = `${this.appConfig.baseUrl}/search_result?keyword=${encodeURIComponent(keyword)}&source=web_search_result_notes`;
    const page = await this.browser.navigate(url);

    let state = await initialState(page);
    let feeds = unwrap<UnknownRecord[]>(state.search?.feeds) ?? [];

    for (let i = 0; feeds.length < limit && i < 4; i += 1) {
      await page.mouse.wheel(0, 1_200);
      await page.waitForTimeout(1_000);
      state = await initialState(page);
      feeds = unwrap<UnknownRecord[]>(state.search?.feeds) ?? feeds;
    }

    if (feeds.length > 0) {
      return feeds.slice(0, limit).map((feed) => mapFeed(feed, this.appConfig.baseUrl));
    }

    return page.locator('section.note-item, [class*="note-item"]').evaluateAll((nodes, max) => {
      return nodes.slice(0, max as number).map((node) => {
        const link = node.querySelector('a[href*="/explore/"]') as HTMLAnchorElement | null;
        const href = link?.href ?? "";
        const match = href.match(/\/explore\/([^?]+)/);
        const image = node.querySelector("img") as HTMLImageElement | null;
        return {
          id: match?.[1] ?? "",
          xsecToken: new URL(href || location.href).searchParams.get("xsec_token") ?? "",
          title: (node.querySelector(".title")?.textContent ?? "").trim(),
          content: "",
          author: (node.querySelector(".author, [class*=author]")?.textContent ?? "").trim(),
          authorId: "",
          likes: (node.querySelector(".count, [class*=count]")?.textContent ?? "").trim(),
          comments: "",
          collects: "",
          cover: image?.src ?? "",
          images: [],
          type: "",
          url: href,
        };
      });
    }, limit);
  }

  async getNote(noteId: string, xsecToken?: string): Promise<NoteDetail> {
    await this.browser.requireLogin();
    const page = await this.browser.navigate(this.noteUrl(noteId, xsecToken));
    const state = await initialState(page);
    const detailMap = unwrap<UnknownRecord>(state.note?.noteDetailMap) ?? {};
    const detail = detailMap[noteId]?.note ?? detailMap[noteId] ?? unwrap<UnknownRecord>(state.note?.firstNote) ?? {};
    const summary = mapFeed({ id: noteId, xsecToken, noteCard: detail }, this.appConfig.baseUrl);
    const interact = detail.interactInfo ?? detail.interact_info ?? {};
    const comments = unwrap<unknown[]>(state.note?.commentData?.comments) ?? detail.comments ?? [];
    const result: NoteDetail = {
      ...summary,
      title: summary.title || textValue(detail.title),
      content: summary.content || textValue(detail.desc),
      tags: (detail.tagList ?? []).map((tag: UnknownRecord) => textValue(tag.name)).filter(Boolean),
      liked: Boolean(interact.liked),
      collected: Boolean(interact.collected),
      commentList: Array.isArray(comments) ? comments : [],
    };
    if (Object.keys(detail).length === 0) {
      result.rawHint = "页面未返回结构化详情，可能需要重新登录或刷新 xsec_token。";
    }
    return result;
  }

  async getUser(userId: string, xsecToken?: string): Promise<unknown> {
    await this.browser.requireLogin();
    const token = xsecToken ? `?xsec_token=${encodeURIComponent(xsecToken)}` : "";
    const page = await this.browser.navigate(`${this.appConfig.baseUrl}/user/profile/${encodeURIComponent(userId)}${token}`);
    const state = await initialState(page);
    return {
      user: unwrap(state.user?.userPageData) ?? unwrap(state.user?.userInfo) ?? {},
      notes: unwrap(state.user?.notes) ?? [],
    };
  }

  async like(noteId: string, xsecToken: string | undefined, desired: boolean): Promise<unknown> {
    const page = await this.browser.navigate(this.noteUrl(noteId, xsecToken));
    const detail = await this.getNote(noteId, xsecToken);
    if (detail.liked === desired) return { changed: false, liked: desired, reason: "already_in_target_state" };

    const button = await firstVisible([
      page.locator(".like-wrapper"),
      page.locator('[class*="like"] button'),
      page.getByRole("button", { name: /点赞|Like/i }),
    ]);
    if (!button) throw new UserFacingError("找不到点赞按钮；小红书页面结构可能已更新。浏览器已保留现场供检查。");
    await button.click();
    await page.waitForTimeout(1_000);
    return { changed: true, liked: desired, noteId };
  }

  async favorite(noteId: string, xsecToken: string | undefined, desired: boolean): Promise<unknown> {
    const page = await this.browser.navigate(this.noteUrl(noteId, xsecToken));
    const detail = await this.getNote(noteId, xsecToken);
    if (detail.collected === desired) return { changed: false, collected: desired, reason: "already_in_target_state" };

    const button = await firstVisible([
      page.locator(".collect-wrapper"),
      page.locator('[class*="collect"] button'),
      page.getByRole("button", { name: /收藏|Collect|Favorite/i }),
    ]);
    if (!button) throw new UserFacingError("找不到收藏按钮；小红书页面结构可能已更新。浏览器已保留现场供检查。");
    await button.click();
    await page.waitForTimeout(1_000);
    return { changed: true, collected: desired, noteId };
  }

  async comment(noteId: string, xsecToken: string | undefined, content: string): Promise<unknown> {
    const page = await this.browser.navigate(this.noteUrl(noteId, xsecToken));
    const editor = await firstVisible([
      page.locator("div.input-box div.content-edit").first(),
      page.locator('[contenteditable="true"]').last(),
      page.getByPlaceholder(/说点什么|评论/i),
    ]);
    if (!editor) throw new UserFacingError("找不到评论输入框；请确认账号已登录且笔记允许评论。");
    await editor.click();
    await editor.fill(content).catch(async () => {
      await page.keyboard.type(content);
    });
    const submit = await firstVisible([
      page.getByRole("button", { name: /发送|发布|评论/i }),
      page.locator("button.submit, .submit-button"),
    ]);
    if (!submit) throw new UserFacingError("评论已填入，但找不到发送按钮。为避免误操作，未继续执行。");
    await submit.click();
    await page.waitForTimeout(1_500);
    return { posted: true, noteId, content };
  }

  async reply(noteId: string, xsecToken: string | undefined, commentId: string, content: string): Promise<unknown> {
    const page = await this.browser.navigate(this.noteUrl(noteId, xsecToken));
    const escaped = attributeSelectorValue(commentId);
    const target = page.locator(`[id="comment-${escaped}"], [data-comment-id="${escaped}"]`).first();
    if (!(await target.isVisible({ timeout: 3_000 }).catch(() => false))) {
      throw new UserFacingError("目标评论没有出现在页面 DOM 中。小红书会懒加载评论；请先使用普通评论，或在可见浏览器中手动展开目标评论后重试。");
    }
    await target.scrollIntoViewIfNeeded();
    const replyButton = target.getByText(/回复|Reply/i).first();
    await replyButton.click();
    const editor = await firstVisible([
      page.locator("div.input-box div.content-edit").first(),
      page.locator('[contenteditable="true"]').last(),
    ]);
    if (!editor) throw new UserFacingError("找不到回复输入框。");
    await editor.fill(content).catch(async () => page.keyboard.type(content));
    const submit = await firstVisible([page.getByRole("button", { name: /发送|发布|回复/i })]);
    if (!submit) throw new UserFacingError("回复已填入，但找不到发送按钮，未执行提交。");
    await submit.click();
    return { posted: true, noteId, commentId, content };
  }

  async publishImages(title: string, content: string, imagePaths: string[]): Promise<unknown> {
    const files = await Promise.all(imagePaths.map((item) => assertAllowedMediaPath(item, this.appConfig.mediaDir)));
    const page = await this.browser.navigate(`${this.appConfig.creatorUrl}/publish/publish`, { headed: !this.appConfig.headless });
    await this.ensureCreatorLoggedIn(page);
    await page.getByText(/上传图文|图文笔记/i).first().click().catch(() => undefined);
    const input = page.locator('input[type="file"]').first();
    await input.setInputFiles(files);
    await page.waitForTimeout(2_000);
    await this.fillPublishEditor(page, title, content);
    await this.clickPublish(page);
    return { published: true, kind: "images", title, files: files.map((file) => path.basename(file)), url: page.url() };
  }

  async publishVideo(title: string, content: string, videoPath: string): Promise<unknown> {
    const file = await assertAllowedMediaPath(videoPath, this.appConfig.mediaDir);
    const page = await this.browser.navigate(`${this.appConfig.creatorUrl}/publish/publish`, { headed: !this.appConfig.headless });
    await this.ensureCreatorLoggedIn(page);
    await page.getByText(/上传视频|视频笔记/i).first().click().catch(() => undefined);
    await page.locator('input[type="file"]').first().setInputFiles(file);
    await page.waitForTimeout(3_000);
    await this.fillPublishEditor(page, title, content);
    await this.clickPublish(page, 300_000);
    return { published: true, kind: "video", title, file: path.basename(file), url: page.url() };
  }

  private async ensureCreatorLoggedIn(page: Page): Promise<void> {
    if (/login|passport/i.test(page.url())) {
      throw new UserFacingError("创作中心尚未登录。请先调用 xhs_login，并在同一浏览器窗口中完成创作中心授权。");
    }
  }

  private async fillPublishEditor(page: Page, title: string, content: string): Promise<void> {
    const titleInput = await firstVisible([
      page.getByPlaceholder(/填写标题|标题/i),
      page.locator('input[placeholder*="标题"]'),
    ]);
    if (!titleInput) throw new UserFacingError("媒体已上传，但找不到标题输入框，未发布。");
    await titleInput.fill(title);

    const editor = await firstVisible([
      page.locator('[contenteditable="true"]').first(),
      page.locator("textarea").first(),
      page.getByPlaceholder(/正文|描述|分享/i),
    ]);
    if (!editor) throw new UserFacingError("媒体已上传，但找不到正文编辑器，未发布。");
    await editor.fill(content).catch(async () => {
      await editor.click();
      await page.keyboard.type(content);
    });
  }

  private async clickPublish(page: Page, timeout = 60_000): Promise<void> {
    const publish = await firstVisible([
      page.getByRole("button", { name: /^发布$/ }),
      page.locator("button.publishBtn, button[class*=publish]"),
    ]);
    if (!publish) throw new UserFacingError("内容已填写，但找不到发布按钮，因此未提交。");
    await publish.click();
    await Promise.race([
      page.waitForURL((url) => !url.pathname.endsWith("/publish/publish"), { timeout }),
      page.getByText(/发布成功|审核中/i).first().waitFor({ state: "visible", timeout }),
    ]).catch(() => {
      throw new UserFacingError("点击发布后未检测到成功状态。请查看保留的浏览器窗口确认是否出现验证或错误提示。");
    });
  }
}
