# LittleBronze 部署指南

适用环境为 Debian 13、systemd、x86_64 或 ARM64，部署一个 Node.js 进程。先用 QQ 凭据跑通私聊和群聊，再按需启用付费模型。公开 GitHub 仓库只影响源码访问，QQ 里谁能使用机器人由开放平台和群权限控制。

[注册和权限](#qq) · [安装](#install) · [启动](#start) · [模型配置](#models) · [验收](#verify) · [排错](#trouble) · [更新与回滚](#update)

<a id="qq"></a>
## 1. 注册 QQ 机器人

1. 在电脑浏览器打开 [QQ 开放平台](https://q.qq.com/)，使用手机 QQ 扫码注册或登录，确认绑定管理员账号。也可用邮箱注册，按提示激活邮箱并绑定管理员 QQ。界面可对照 [腾讯官方图文指南](https://bot.q.qq.com/wiki/)。
2. 按平台提示完成主体认证。个人自用可走个人入口，按要求填写管理员和实名资料。未认证时，创建者只能添加自己是群主或管理员的群。个人认证暂不支持面向所有人公开使用。企业面向公众提供服务时，按控制台的资质、服务范围和隐私协议要求办理。
3. 进入机器人管理端，点击 **创建机器人**。选择默认头像或上传头像，昵称填 `LittleBronze`，简介可写「支持问答、图片理解和图片生成的 QQ 助手」。创建后遇到 AI 服务选择，点 **稍后连接**，由本项目调用模型。
4. 点开刚创建的机器人，进入 **开发基础设置**，找到 **AppID（机器人 ID）** 和 **AppSecret（机器人密钥）**。生成或查看密钥时按提示验证身份，立即存入密码管理器。页面可能只显示一次，若重置，需要同步更新 VPS 配置并重启服务。SDK 用这两项自动获取与续期访问令牌。参考 [腾讯 SDK 准备工作](https://github.com/tencent-connect/qqbot-nodejs/blob/main/USAGE.md)。
5. 在 **事件订阅与回调地址** 选择 **WebSocket** 并保存。若显示事件选择项，启用单聊消息和群 @ 机器人消息。SDK 请求 `GROUP_AND_C2C`，程序接受 `C2C_MESSAGE_CREATE` 和 `GROUP_AT_MESSAGE_CREATE`。连接由 VPS 发起，回调 URL、域名、入站 Web 端口均可省略。
6. **服务器 IP 白名单** 可按需设置。留空时允许任意来源 IP。若已启用，加入 VPS 访问 QQ 接口时的公网出口 IPv4，NAT 机器请向服务商核实出口 IP。逐个填写 IPv4 地址，平台不接受 CIDR 网段。

### 设置私聊和测试群

1. 在 **开发基础设置 → 内部体验号码** 添加自己及参与测试的 QQ 号。在手机 QQ 消息列表打开机器人会话，也可通过管理页的二维码或分享入口进入。
2. 在 **服务范围管理** 按页面提示填写隐私协议和联系邮箱，先将使用范围限制到自己和测试群。只给可信成员开通测试。所有能发命令的用户都可以消耗已启用的模型额度，任务隔离只限制查看和取消。
3. 在手机 QQ 打开机器人资料卡，使用添加到群聊的入口，选中测试群并确认。也可由群主在群聊的机器人管理入口添加。若找不到群，先确认创建者的群身份和该机器人的服务范围。
4. 请群主在手机 QQ 的 **群成员列表 → LittleBronze → 可获取群聊消息范围** 选择 **仅获取 @ 机器人消息**。保持群主动消息关闭即可。群管理权限和全部消息权限均可省略。
5. 需要向更多人开放时，在管理端按主体权限扩大服务范围，并向用户说明数据用途。聊天服务会收到问题、最近几轮文字和本次图片，图片服务会收到提示词及参考图。模型回复会回到原会话，群内可见。

<a id="install"></a>
## 2. 在 Debian 13 安装

下面的命令使用 root，在 VPS 的 SSH 终端执行。普通用户可先用 `sudo -i`。确认 PID 1 为 `systemd`，架构为 `x86_64` 或 `aarch64`。

```bash
ps -p 1 -o comm=
uname -m
df -h /opt
free -h
```

服务器需要能解析域名、访问 GitHub、Node.js 官网、npm、腾讯接口与媒体服务，并允许出站 HTTPS 和 WSS。启用模型后还需能访问配置的 API 服务。小内存机器可先观察 `free -h` 的 `available` 和服务内存，安装脚本不会修改 Swap。

```bash
apt-get update
apt-get install -y --no-install-recommends git curl ca-certificates xz-utils util-linux nano
git clone --depth 1 https://github.com/wdsjxj8451/LittleBronze.git /root/LittleBronze-src
cd /root/LittleBronze-src
bash deploy/install.sh
```

每步成功后再继续。仓库可匿名克隆。若只想检查系统能否下载运行时并通过模拟测试，可从项目根目录运行 `bash deploy/install.sh --check`，检查模式在临时目录运行，结束后清理。

[安装脚本](install.sh) 下载并校验固定版本的 [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt)，用自带的 npm 按锁文件安装依赖，测试通过后写入以下位置。运行时由 [systemd 服务](littlebronze.service) 使用临时非特权用户启动。

| 路径 | 用途 |
| --- | --- |
| `/root/LittleBronze-src` | Git 源码目录，用于更新 |
| `/opt/littlebronze` | 实际运行目录，含独立 Node.js、源码及依赖 |
| `/etc/littlebronze.env` | 密钥和运行参数，首次创建权限为 600 |
| `/etc/systemd/system/littlebronze.service` | 开机自启与异常重启配置 |

如果之前用过独立安装包且已有 `/opt/littlebronze`，先检查 `systemctl status littlebronze`。已有服务可直接进入配置步骤，更新代码请看文末。独立安装包与仓库安装共用服务名和配置文件。

<a id="start"></a>
## 3. 只配置 QQ，先验证基础命令

```bash
nano /etc/littlebronze.env
```

在原有字段的等号右侧填入对应值。首次只填前两项，模型密钥先留空。以下展示字段名和建议的小内存起步参数，其他字段沿用模板。每行一项，配置文件中避免重复字段。

```dotenv
QQBOT_APP_ID=
QQBOT_APP_SECRET=
DEEPSEEK_API_KEY=
OPENAI_API_KEY=
IMAGE_QUEUE_LIMIT=3
CONTEXT_ROUNDS=3
MAX_IMAGE_MB=4
```

按 Ctrl+O、回车保存，再按 Ctrl+X 退出。密钥只保存在 VPS 配置文件中，由 systemd 注入进程环境。提交到 Git 的 `.env.example` 保持凭据栏为空。启动前停掉其他使用同一 AppID 的本地或远程实例。

```bash
chmod 600 /etc/littlebronze.env
systemctl enable --now littlebronze
systemctl status littlebronze --no-pager
journalctl -u littlebronze -n 30 --no-pager
```

确认日志出现 `LittleBronze 已连接 QQ`。在 QQ 私聊发送 `/ping`，应收到 `Pong！LittleBronze 在线。`。在测试群用 QQ 的 @ 功能选中机器人，后面输入空格和 `/ping`。再单独发一次普通 `/ping`，此时应保持安静。此后可以关闭 SSH 窗口。

### 检查 QQ 指令面板

启动后会自动向 QQ 同步私聊和群聊的 16 条指令。查看结果可执行 `journalctl -u littlebronze -n 50 --no-pager | grep 指令面板`。两种场景分别显示「已创建」「已更新」或「已就绪」后，在手机 QQ 重新打开会话，私聊输入 `/`，群里先 @ 机器人再输入 `/`。点击指令填入输入框，补充参数后发送。

若日志提示已有其他全局面板，程序会保留该面板。若出现「同步失败」，记录对应场景和数字错误码，参考腾讯的[面板查询](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_panels.get.html)和[面板创建](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_panels.post.html)文档排查。手动发送 `/help` 或 `/` 仍可查看文字指令。

<a id="models"></a>
## 4. 按需配置模型

**systemd 读取 `/etc/littlebronze.env`**。执行 `nano /etc/littlebronze.env` 编辑。若之前已升级到支持自建地址的版本，但配置文件还缺少两个地址，可单独同步字段。

```bash
cd /root/LittleBronze-src
git pull --ff-only
bash deploy/install.sh --sync-env
nano /etc/littlebronze.env
```

同步只在文件末尾补充模板中缺少的字段。原有密钥、地址、空值和模型名称都会保留。请将新增的官方地址改成自己的服务地址，核对旧的 `OPENAI_IMAGE_MODEL`，然后重启。若运行的程序尚未支持自建地址，请先按[更新步骤](#update)更新程序。

下面以同一台 VPS 上监听 3000 端口的自建服务为例，两个地址可分别修改。填入服务签发的密钥，服务共用密钥时两处都填。模型 ID 按服务实际提供的名称填写。

```dotenv
DEEPSEEK_BASE_URL=http://127.0.0.1:3000/v1
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-flash

OPENAI_BASE_URL=http://127.0.0.1:3000/v1
OPENAI_API_KEY=
OPENAI_IMAGE_MODEL=gpt-image-2.6-flare
```

基础地址要包含服务需要的版本前缀，例如 `https://api.example.com/proxy/v1`。程序会去掉末尾斜杠，自动追加下表中的路径。跨主机建议使用 HTTPS。密钥通过 `Authorization: Bearer` 发送，留空密钥会关闭对应功能。请求失败时只报告错误，禁止跟随重定向。

| 功能 | 自动追加的路径 | 自建服务需要支持 |
| --- | --- | --- |
| 聊天、读图 | `/chat/completions` | Chat Completions，读图使用 `image_url` 数据 URL，返回 `choices[0].message.content` |
| 生图 | `/images/generations` | JSON 请求，返回 `data[0].b64_json` |
| 参考图编辑 | `/images/edits` | multipart 单图字段 `image`，多图重复 `image[]` 字段，返回 `data[0].b64_json` |

`/img2img` 和附图的 `/gptimage` 共用图片服务和单并发队列。若你的服务只支持单图，先附一张小图测试。每次最多 3 张参考图，总大小默认 4 MiB。

### 三项可选服务

执行 `bash deploy/install.sh --update` 后，`/etc/littlebronze.env` 会自动补齐以下字段。在 `nano /etc/littlebronze.env` 中填写需要的服务凭据，留空只会关闭对应功能。

| 字段 | 配置方式 | 发送给服务的数据 |
| --- | --- | --- |
| `TAVILY_API_KEY` | 在 [Tavily](https://app.tavily.com/) 创建密钥，另需配置聊天模型 | `/true` 提交核查搜索词，图片先由聊天模型提取说法。最多返回 3 个来源 |
| `GOOGLE_VISION_API_KEY` | 在 [Google Cloud](https://console.cloud.google.com/) 启用 Cloud Vision API 并创建密钥 | `/search` 把原图发给 Web Detection 查找匹配页面 |
| `TELEGRAM_BOT_TOKEN` | 通过 [BotFather](https://t.me/BotFather) 创建 Telegram 机器人并保存令牌 | `/sticker https://t.me/addstickers/包名` 提交包名并下载原始文件 |

`/xdjx` 和 `/write` 使用已有的 DeepSeek 配置。`/mirror`、`/synth` 和 `/export` 在本机处理。文件发送和搜索链接展示还需 QQ 侧允许。

**留空或省略基础地址会使用对应官方服务**。聊天默认地址为 `https://api.deepseek.com`，图片默认地址为 `https://api.openai.com/v1`。直连时分别使用 [DeepSeek 密钥](https://platform.deepseek.com/api_keys) 和 [OpenAI 密钥](https://platform.openai.com/api-keys)。保存后重启服务。

```bash
systemctl restart littlebronze
journalctl -u littlebronze -n 30 --no-pager
```

<a id="verify"></a>
## 5. 在线验收

先在小范围测试。模型命令会产生实际 API 请求，可能计费。

| 测试 | 预期 |
| --- | --- |
| 私聊 `/help`、`/openid` | 列出命令和自己当前场景的 OpenID |
| 群内 @ 后发 `/deepseek 请记住代号是青铜`，再 @ 追问 | 同一用户在同一群能延续上下文，换群或换用户后没有这段历史 |
| 在同一条消息中附图并发 `/deepseek 图中有什么` | 收到图片描述 |
| `/gptimage 青铜色小台灯，白色背景` | 先收到任务 ID，之后在原群或私聊收到一张图 |
| 附一张小图并发 `/gptimage 把背景改为浅蓝色` | 编辑参考图并通过 QQ 原生图片消息回传 |
| 附两张图并发 `/img2img 用第二张的画风重绘第一张` | 回执显示 2 张参考图，返回一张合成图 |
| 附 GIF 并发 `/gptimage 把背景换成雪山` | 取首帧转成 PNG 作为参考，返回静态图 |
| 附 GIF 并发 `/mirror top` | 每帧上半部分镜像至下半部分 |
| 先 `/write 一只猫的旅行`，再 `/write 续写`、`/export` | 收到两段正文和一份包含两段内容的 TXT |
| 引用先前图片并发编辑命令 | 能安全取得原图时编辑，否则提示重新附图 |
| 两位用户分别发 `/tasks`，尝试取消对方的 ID | 只列出当前会话自己的任务，越权取消失败 |
| `/cancel` 加空格和自己的任务 ID | 排队时移除，已提交时提示取消不保证停止生成或退费 |

在 QQ 测试群确认引用字段、媒体权限、实际回图、审核和被动回复时限。长时间排队可能导致附件或回复窗口过期。重启将清空内存中的上下文和任务，已提交的上游请求仍可能计费。

<a id="trouble"></a>
## 6. 运维和排错

```bash
systemctl is-enabled littlebronze
systemctl is-active littlebronze
systemctl show littlebronze -p MemoryCurrent -p MemoryPeak -p NRestarts
journalctl -u littlebronze -n 50 --no-pager
journalctl -u littlebronze -f
```

最后一条会持续显示日志，按 Ctrl+C 退出查看。临时停止用 `systemctl stop littlebronze`，恢复用 `systemctl start littlebronze`，停止并取消开机自启用 `systemctl disable --now littlebronze`。

| 现象 | 检查顺序 |
| --- | --- |
| 安装脚本下载失败 | 检查时间、DNS、出站 HTTPS 和磁盘余量。校验失败时重新下载并核对 Node.js 官方校验文件 |
| 启动后一直没有连接成功日志 | 核对 AppID、AppSecret 是否配套，密钥是否重置，连接方式是否为 WebSocket，出口 IPv4 是否在已启用的白名单内 |
| 私聊正常，群里无回复 | 检查服务范围、机器人是否已入群、群主的 @ 权限，并通过 QQ 实际选中机器人 |
| 文字能回复但图片失败 | 先试当前消息附一张 4 MiB 以内的 JPEG 或 PNG，检查模型权限、余额、腾讯媒体权限与回复时限 |
| 模型超时或队列已满 | 查看 `/tasks` 和内存用量，先确认上游结果再决定是否重试 |
| 启动次数达到上限 | 修正配置后依次执行 `systemctl reset-failed littlebronze` 和 `systemctl restart littlebronze` |

<a id="update"></a>
## 7. 更新与回滚

等任务结束后更新。先进入最初克隆的 Git 目录，检查变更再运行更新脚本。

```bash
cd /root/LittleBronze-src
git pull --ff-only
git log -1 --oneline
bash deploy/install.sh --update
systemctl status littlebronze --no-pager
journalctl -u littlebronze -n 30 --no-pager
```

更新脚本先准备依赖并完成测试，自动向 `/etc/littlebronze.env` 补齐缺失字段，再停止服务、备份旧目录、换入新版并启动。若服务文件内容有差异，先比较 `diff -u /etc/systemd/system/littlebronze.service deploy/littlebronze.service`，核对配置后手动合并并执行 `systemctl daemon-reload`。每次更新会在 `/opt` 留下一份旧版，请按磁盘余量管理备份。

若新版本无法连接，先检查日志。需要回滚时，用更新脚本实际输出的备份路径替换下面的示例。确认目录存在且包含 `node` 和 `src/index.js` 后再切换。

```bash
backup=/opt/littlebronze.backup-YYYYMMDDhhmmss
if [ -x "$backup/node" ] && [ -f "$backup/src/index.js" ]; then
    systemctl stop littlebronze &&
    mv -T /opt/littlebronze "/opt/littlebronze.failed-$(date +%s)" &&
    mv -T "$backup" /opt/littlebronze &&
    systemctl start littlebronze
fi
```

完成后再用私聊和群 @ 各验证一次 `/ping`。更多命令参数见 [项目 README](../README.md)。
