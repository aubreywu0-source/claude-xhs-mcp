# Claude 小红书 MCP

给 Claude 的独立小红书账号使用的本地 MCP Server。支持浏览、搜索、读取笔记与用户主页，也支持发布、评论、回复、点赞和收藏。

## 设计原则

- 使用独立的 Chromium 用户目录保存登录状态，不把 Cookie 写进 Claude 提示词或源码。
- 所有写操作必须传入 `confirm: true`。
- 发布和评论支持 `idempotency_key`，避免 Claude 重试时重复提交。
- 所有操作串行执行，并对写操作与发布操作分别限速。
- 发布只能读取 `XHS_MEDIA_DIR` 目录中的文件，避免模型访问任意本地文件。
- 默认使用可见浏览器，页面结构变化或触发验证时可以人工接管。

## 工具

### 只读

- `xhs_login`
- `xhs_login_status`
- `xhs_list_feeds`
- `xhs_search_notes`
- `xhs_get_note`
- `xhs_get_user`

### 写操作

- `xhs_like_note`
- `xhs_favorite_note`
- `xhs_post_comment`
- `xhs_reply_comment`（评论必须已加载到 DOM，属于实验功能）
- `xhs_publish_images`
- `xhs_publish_video`

## 安装

需要 Node.js 22 或更高版本。

```bash
npm install
npx playwright install chromium
npm run build
```

首次登录：

```bash
npm run login
```

浏览器打开后，用你为 Claude 准备的小红书账号扫码登录。登录状态默认保存在：

- Windows：`%USERPROFILE%\.claude-xhs-mcp\browser-profile`
- macOS/Linux：`~/.claude-xhs-mcp/browser-profile`

不要上传或分享这个目录。

## 接入 Claude Desktop

先运行：

```bash
npm run build
```

然后参考 `examples/` 中与你系统对应的配置，把其中路径改为当前项目的绝对路径，再合并进 Claude Desktop 的 `claude_desktop_config.json`。

Windows 配置文件通常位于：

```text
%APPDATA%\Claude\claude_desktop_config.json
```

macOS 配置文件通常位于：

```text
~/Library/Application Support/Claude/claude_desktop_config.json
```

保存后彻底退出并重新打开 Claude Desktop。

## 推荐的 Claude 账号规则

可以放进 Claude Project instructions：

```text
这是你的独立小红书账号。你可以搜索、浏览、发布和互动，但必须遵守：
1. 发布、评论、回复、点赞或收藏前，先向我复述目标账号、目标笔记和将要执行的内容。
2. 得到本轮明确确认后，才可以用 confirm=true 调用写工具。
3. 不进行批量关注、批量评论、刷赞或重复发布。
4. 不在内容中暴露我的私人信息、Cookie、本地路径或其他账号信息。
5. 发生验证码、风控提示或页面结构异常时停止并让我接管。
```

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---:|---|
| `XHS_BASE_URL` | `https://www.xiaohongshu.com` | 浏览站点地址 |
| `XHS_CREATOR_URL` | `https://creator.xiaohongshu.com` | 创作中心地址 |
| `XHS_DATA_DIR` | `~/.claude-xhs-mcp` | 浏览器登录状态及幂等记录 |
| `XHS_MEDIA_DIR` | `./media` | Claude 可以上传的媒体目录 |
| `XHS_HEADLESS` | `false` | 是否隐藏浏览器窗口 |
| `XHS_KEEP_OPEN` | `true` | MCP 停止时是否保留浏览器 |
| `XHS_WRITE_INTERVAL_MS` | `5000` | 点赞、收藏、评论的最小间隔 |
| `XHS_PUBLISH_INTERVAL_MS` | `60000` | 两次发布间最小间隔 |

## 已知限制

小红书 Web 页面不是稳定的公开 API，页面结构变化后可能需要更新选择器。读取优先使用 `window.__INITIAL_STATE__`，DOM 仅作为回退和写操作入口。回复评论依赖评论列表已渲染，在无头模式下尤其容易失败。

项目不会尝试绕过验证码、平台风控或账号限制。看到验证页面时请人工接管。
