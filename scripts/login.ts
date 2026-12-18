import { BrowserManager } from "../src/browser.js";
import { config } from "../src/config.js";

const browser = new BrowserManager(config);
const result = await browser.login();
console.error(result.loggedIn ? "登录成功，登录状态已保存。" : "登录等待超时，请重新运行 npm run login。", result.url);
if (!config.keepOpen) await browser.close();
process.exit(result.loggedIn ? 0 : 1);
