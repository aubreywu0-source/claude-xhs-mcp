import fs from "node:fs/promises";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import type { AppConfig } from "./config.js";
import { UserFacingError } from "./errors.js";

export class BrowserManager {
  private context: BrowserContext | undefined;
  private page: Page | undefined;

  constructor(private readonly appConfig: AppConfig) {}

  async getPage(options: { headed?: boolean } = {}): Promise<Page> {
    const needsHeaded = options.headed === true;
    if (this.context && needsHeaded && this.appConfig.headless) {
      await this.close();
    }

    if (!this.context) {
      const userDataDir = path.join(this.appConfig.dataDir, "browser-profile");
      await fs.mkdir(userDataDir, { recursive: true });
      this.context = await chromium.launchPersistentContext(userDataDir, {
        headless: needsHeaded ? false : this.appConfig.headless,
        locale: "zh-CN",
        viewport: { width: 1440, height: 960 },
        args: ["--disable-blink-features=AutomationControlled"],
      });
      this.context.setDefaultTimeout(this.appConfig.pageTimeoutMs);
      this.context.setDefaultNavigationTimeout(this.appConfig.pageTimeoutMs);
      this.context.on("close", () => {
        this.context = undefined;
        this.page = undefined;
      });
    }

    if (!this.page || this.page.isClosed()) {
      this.page = this.context.pages()[0] ?? (await this.context.newPage());
    }
    return this.page;
  }

  async navigate(url: string, options: { headed?: boolean } = {}): Promise<Page> {
    const page = await this.getPage(options);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(1_500);
    return page;
  }

  async isLoggedIn(): Promise<boolean> {
    const page = await this.navigate(`${this.appConfig.baseUrl}/explore`);
    return this.loggedInOnPage(page);
  }

  private async loggedInOnPage(page: Page): Promise<boolean> {
    const current = page.url();
    if (/login|passport/i.test(current)) return false;

    const loginButton = page.getByText(/登录|Log in/i).first();
    const hasLoginButton = await loginButton.isVisible({ timeout: 2_000 }).catch(() => false);
    if (hasLoginButton) return false;

    const cookies = await this.context?.cookies(this.appConfig.baseUrl);
    return Boolean(cookies?.some((cookie) => /web_session|a1|webId/i.test(cookie.name)));
  }

  async login(): Promise<{ loggedIn: boolean; url: string }> {
    const page = await this.navigate(`${this.appConfig.baseUrl}/explore`, { headed: true });
    if (await this.loggedInOnPage(page)) return { loggedIn: true, url: page.url() };

    await page.getByText(/登录|Log in/i).first().click().catch(() => undefined);
    const deadline = Date.now() + this.appConfig.loginTimeoutMs;
    while (Date.now() < deadline) {
      await page.waitForTimeout(1_500);
      if (await this.loggedInOnPage(page).catch(() => false)) {
        return { loggedIn: true, url: page.url() };
      }
    }
    return { loggedIn: false, url: page.url() };
  }

  async requireLogin(): Promise<void> {
    if (!(await this.isLoggedIn())) {
      throw new UserFacingError("小红书账号未登录。请先调用 xhs_login 并在浏览器中完成扫码登录。");
    }
  }

  async close(): Promise<void> {
    await this.context?.close().catch(() => undefined);
    this.context = undefined;
    this.page = undefined;
  }
}
