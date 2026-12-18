# LittleBronze

LittleBronze 是一个单进程 QQ 官方 API 机器人。通过腾讯 `@tencent-connect/qqbot-nodejs` SDK 连接 WebSocket 网关。面向 1 GB 内存、3 GB 磁盘的 Linux VPS，运行时只需 Node.js 和出站网络。上下文和队列保存在内存里，重启后清空。

**第一次部署请看 [从注册 QQ 机器人到 Debian 上线](deploy/README.md)**。包含 QQ 群权限、AppID 和 AppSecret、安装、模型配置、验收、更新与回滚。已有机器人且熟悉 Linux 的用户可直接看 [Debian 安装步骤](deploy/README.md#install)。

## 本地测试与启动

使用 Node.js 22.13+，建议 Node.js 24。先在项目根目录安装锁定版本的依赖并运行模拟测试。

```sh
npm ci
npm test
```

测试使用 Node 内置测试框架，运行 SDK 的事件解析、被动回复和媒体上传逻辑，所有 HTTP 由本地模拟接管。测试会生成一次性占位凭据，跳过 WebSocket 登录。首次安装依赖需要访问 npm。

要接入真实机器人时，在 [QQ 开放平台](https://q.qq.com/) 创建或选择官方机器人，将显示名称设为 **LittleBronze**，配置内部体验号码、服务范围和群 @ 权限。程序只请求 `GROUP_AND_C2C`，只处理 `GROUP_AT_MESSAGE_CREATE` 和 `C2C_MESSAGE_CREATE`。群里的普通消息即使含有命令或手打的机器人名称也会被忽略。

1. 在 Linux 上运行 `cp .env.example .env` 和 `chmod 600 .env`。Windows PowerShell 可运行 `Copy-Item .env.example .env`。也可由进程管理器直接注入环境变量。
2. 填入 QQ 凭据。只验证基础命令时可留空两个模型密钥。使用自建服务时按[模型配置示例](deploy/README.md#models)填写地址、密钥和模型 ID。
3. 运行 `npm start`。看到 `LittleBronze 已连接 QQ` 后，在私聊发送 `/ping`，或在测试群用 QQ 的 @ 功能选中机器人再发 `/ping`。按 Ctrl+C 停止。

本地已有 `.env` 时，可在项目根目录执行 `node deploy/sync-env.js` 补齐缺失字段，再编辑新增的地址和模型。VPS 的 systemd 部署使用 `/etc/littlebronze.env`，详见[配置同步](deploy/README.md#models)。

`npm start` 会连接真实 QQ。配置模型密钥后，使用模型命令可能计费。应用仅从环境变量读取凭据，Node 会把根目录的 `.env` 加载到环境中，已有进程变量优先。`.env` 已被 Git 忽略，示例文件中的密钥栏应保持空白。

## 命令

每次启动首次连接 QQ 后，LittleBronze 通过腾讯 SDK 分别同步私聊和群聊的 [QQ 指令面板](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/menu-panel/)。在私聊输入 `/`，群聊先用 QQ 的 @ 功能选中机器人再输入 `/`。点选指令后，按需补充参数并发送。也可以直接发送 `/` 或 `/help` 获取文字列表。

程序只创建缺少的全局面板，更新备注为 `LittleBronze` 的全局面板。遇到其他全局面板时会跳过并记录日志。已有指定用户或指定群的面板由原配置管理。

| 命令 | 行为 |
| --- | --- |
| `/ping` | 回复 `Pong！LittleBronze 在线。` |
| `/help` | 查看可用命令 |
| `/openid` | 显示你在当前场景中的 OpenID。群里发送时全群可见 |
| `/deepseek <内容>` | 向 DeepSeek 提问。可附一张图片，只有图时默认请模型描述 |
| `/gptimage <提示词>` | 生成一张图。附图时按提示词编辑 |
| `/img2img <提示词>` | 必须附图或引用可读取的原图，可同时用 1–3 张参考图 |
| `/xdjx [文字]` | 用 DeepSeek 解释文字、图片或引用内容的笑点 |
| `/true [说法]` | 用 Tavily 联网搜索，再由 DeepSeek 根据摘要核查，附上检索来源 |
| `/search` | 附图或引用原图，查找匹配网页和相关图片 |
| `/synth` | 离线验证图片内嵌的 C2PA 来源凭证。证据不足时回复“无法判断” |
| `/mirror 左` | 把指定半边镜像到另一半，支持左右上下及 left、right、top、bottom |
| `/sticker <包名或链接>` | 下载 Telegram 贴纸包并发送 ZIP，保留 WebP、TGS、WebM 原格式 |
| `/write <题材>` | 写一篇新小说。发送 `/write 续写` 或引用最新一段并发 `/write <要求>` 继续 |
| `/export` | 导出自己在当前会话中最近一篇小说的 UTF-8 TXT 文件 |
| `/tasks` | 列出自己在当前会话中的排队和执行中任务 |
| `/cancel <ID>` | 使用回执或任务列表中的 ID 取消自己的任务 |

例如在群里发送 `@LittleBronze /deepseek 这张照片里的植物是什么？` 并附图，或在私聊发送 `/gptimage 雨夜的小巷，暖色灯光，水彩风格`。群聊使用实际的 QQ @ 提及。

**聊天上下文**按群 OpenID 和成员 OpenID 组合隔离，私聊使用独立的用户 OpenID。只保留成功回复的最近几轮文字，图片在历史中只留下已附图标记。追问需要看原图时请重新附图。聊天通过兼容 Chat Completions 的接口发送请求，图片通过 `image_url` 数据 URL 传入。

**图生图**可以随两张图发送 `/img2img 保留第一张的构图，使用第二张的配色`。也可引用一张图发送 `/img2img 把天空改成晚霞`。群里先 @ 机器人。当前消息的附件优先，引用只使用 QQ 随事件提供且索引匹配的原图。任一参考图无法读取时停止任务并提示重新附图。仅下载 [允许的 QQ 媒体域名](src/images.js) 上的 HTTPS 附件，拒绝重定向和任意文本链接。除图生图外，一次处理一张。

**GIF 输入**适用于 `/gptimage` 和 `/img2img`，支持与 JPEG、PNG、WebP 混合附图。GIF 只取第一帧，在本地转成 PNG 作为参考，返回一张静态图。转换前后分别检查参考图合计大小，首帧最多 800 万像素。`/mirror` 仍按帧处理动画。

**图片生成**使用兼容 OpenAI Images API 的接口。在图片基础地址后追加 `/images/generations`，有图时改用 `/images/edits`，以 multipart 上传原图。请求一张 JPEG，解码 `b64_json` 后直接通过 SDK 的 `sendImage` 上传并回复原消息。下载和回图全程使用内存，完成后释放引用，无临时图片文件或图床。

**取消和排队**采用全局先进先出队列，同一时间只执行一个生图任务。回执发送失败会跳过该任务。排队中的任务可直接移除，准备阶段可中止图片下载。请求发给上游后，取消会丢弃返回的图片，执行席位保留到请求结束或超时。**取消不保证停止生成或退费。** 已交给 QQ 发送的图片无法通过本命令撤回。超时后上游也可能继续处理。长时间排队可能遇到附件地址或 QQ 被动回复窗口过期。

## 环境变量与资源限制

| 变量 | 默认值 | 用途或范围 |
| --- | --- | --- |
| `QQBOT_APP_ID`、`QQBOT_APP_SECRET` | 必填 | QQ 官方机器人 AppID 和 AppSecret |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | 聊天和读图基础地址，可带 `/v1` 或其他路径前缀 |
| `DEEPSEEK_API_KEY` | 空 | 启用聊天和读图 |
| `DEEPSEEK_MODEL` | `deepseek-flash` | 读图需要模型支持图片输入 |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | 生图和编辑基础地址，包含服务所需的版本前缀 |
| `OPENAI_API_KEY` | 空 | 启用生图和编辑 |
| `OPENAI_IMAGE_MODEL` | `gpt-image-2.6-flare` | 填写图片服务提供的模型 ID 或别名 |
| `TAVILY_API_KEY` | 空 | `/true` 使用的检索服务，另需配置 DeepSeek |
| `GOOGLE_VISION_API_KEY` | 空 | `/search` 使用的 Cloud Vision Web Detection |
| `TELEGRAM_BOT_TOKEN` | 空 | `/sticker` 使用的 Telegram Bot API 凭据 |
| `IMAGE_QUEUE_LIMIT` | 4 | 0–20 个等待席位，另有 1 个执行席位 |
| `CONTEXT_ROUNDS` | 4 | 1–10 轮，每轮一问一答 |
| `MAX_IMAGE_MB` | 4 | 每次请求的参考图合计上限和单张输出上限，1–8 MiB |
| `DOWNLOAD_TIMEOUT_MS` | 15000 | 附件下载，1000–60000 毫秒 |
| `CHAT_TIMEOUT_MS` | 45000 | DeepSeek 请求，1000–120000 毫秒 |
| `IMAGE_TIMEOUT_MS` | 150000 | OpenAI 请求，1000–300000 毫秒 |

- 最多保留 128 份会话历史，按最近更新淘汰。聊天全局并发 2，同一会话同一用户同时只能问一次。参数最多 3000 个 UTF-16 代码单元，回复最多 1800 个 Unicode 码点。
- 小说按会话和用户保存，最多 32 份。续写使用题材和最近 6000 个 UTF-16 代码单元，正文达到 30000 后停止续写。新题材会替换旧稿，重启会清空草稿，请提前导出。群内导出的文件对群成员可见。
- 镜像、凭证检查、搜图和贴纸共用一个处理席位。镜像最多 120 帧、总计 800 万像素。贴纸包最多 120 张、ZIP 上限 8 MiB，下载时限 90 秒。
- `/synth` 通过 WebAssembly 在进程内验证嵌入式 C2PA 清单，采用[官方信任列表](https://github.com/c2pa-org/conformance-public/blob/main/trust-list/C2PA-TRUST-LIST.pem)的 2026-12-18 快照。只有签名受信且记录了生成式 AI 操作时才给出肯定结果。压缩、截图、转发可能导致原始凭证丢失。
- 最近 2048 条命令按消息 ID 和会话去重，重启后去重记录失效。模型请求失败后由用户决定是否重试。
- 附件和模型响应都校验声明长度并按流限制实际字节数。聊天响应上限 256 KiB，图片响应上限为图片的 Base64 长度加 64 KiB。
- QQ 文字、图片分别最多等待 30 秒、120 秒。SDK 的底层网络请求可能在等待结束后完成。
- 只向标准输出写固定事件或配置字段名，每分钟最多 30 条，每条正文最多 100 个字符。SDK 使用静默日志器。进程自身不创建日志文件。

## 验收范围

`npm test` 覆盖命令路由、非 @ 消息过滤、跨群和跨用户隔离、上下文截断、重复投递、读图请求、生成与编辑、SDK 回图、引用回退、队列容量、取消、超限、超时、错误脱敏和停机清理。

**需要 QQ 测试群和真实私聊验证的项目**

- 确认开放平台的权限、WebSocket 鉴权与重连，以及群 @ 事件和私聊事件实际提供的 OpenID、提及格式。
- 分别发送当前附件、引用带图消息和缺失原图的引用，核对 `message_type`、`ref_msg_idx`、`msg_elements`、媒体域名和下载授权。确认失败时提示重新附图。
- 实测群里先收到任务回执再收到原消息的图片回复，核对媒体权限、大小限制、审核、回复有效期和长队列场景。私聊也要单独确认。
- 由两名测试成员交叉查看和取消任务，确认只有任务所有者能操作。另需通过真实模型服务验证账号权限、模型可用性、读图与编辑质量。上述在线项目及 VPS 资源占用尚待实测。

- 检查 QQ 实际投递的多图顺序、GIF 动画播放、来源链接展示及 TXT、ZIP 文件发送权限。
