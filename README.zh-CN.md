# DeepSeek 网页客户端（优化版）

[English](README.md) | 简体中文

基于 DeepSeek 官方开源项目 [chat-demo](https://github.com/deepseek-ai/chat-demo) 优化的自部署网页客户端，专为话题讨论与研究场景打造：保留原本纯静态、浏览器直连的离线用法，并加入可选的带后端的在线模式、可切换的数据源、文件夹与历史导入导出、草稿持久化和可配置模型。

- **在线站点**：<https://guoyangtuo.github.io/deepseek-web-client-optimized/>（`main` 推送后由 [GitHub Actions](.github/workflows/pages.yml) 自动构建部署）
- **后端（可选）**：[`server/`](server/README.md)，不部署时仍是纯静态站点
- **上游项目**：[deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT）。本仓库是在其基础上修改的衍生版本，与 DeepSeek 官方无隶属关系。

## 相对官方 chat-demo 的改动

- **带账号的在线模式**：使用随仓库提供的后端做用户名 / 密码注册登录，多用户数据互相隔离。
  - 所有写入（会话、文件夹、附件原件）都先请求后端，成功后才更新本机缓存；写入失败会在顶部提示并可重试。
  - 读取优先请求后端，连不上时回退到本机缓存，断网仍可查看历史对话。
  - 令牌失效（HTTP 401）时自动移除该账号并切回本地缓存。
- **数据源列表**：设置 → 数据管理里用同一个列表管理「本地缓存」和所有已登录账号，点击切换；每项右侧的图标按钮对该数据源执行导出、导入、清空。
- **账号管理**：账号行末尾的三个点支持「退出登录」（只从本机移除，服务器数据保留）与「注销账号」（确认后删除该账号及其服务器上的全部数据）。
- **注册迁移与在线导入**：注册新账号时自动把本机离线数据上传到该账号；在线模式也支持导入历史，导入会整体覆盖该账号的数据。
- **草稿持久化**：输入框草稿（文字 + 附件原件）按数据源保存在浏览器 IndexedDB，刷新页面或切换数据源后仍可继续编辑。
- **可配置模型**：设置里可在 DeepSeek Flash（默认）与 DeepSeek V4 Pro 之间切换；新对话、重新生成与编辑提问使用所选模型，「继续生成」沿用原回答记录的模型。
- **界面细节**：窄屏下主题卡片保持一行、菜单浮层高于弹窗、输入框底部留白、新对话输入框垂直居中、浏览器标签标题跟随当前对话标题。

## 功能

- 多会话、自动标题、重命名与删除；编辑提问、重新生成和切换消息分支。
- 对话历史文件夹：支持嵌套、拖动调整顺序与层级、重命名与删除。默认文件夹只显示最近变化的对话，其余可展开；文件夹树、顺序和展开状态随历史一起保存和导入导出。
- 支持按关键词搜索历史对话（标题与消息内容，默认快捷键 Ctrl/⌘+K，可在设置中修改），搜索结果可直接打开对应对话。
- 流式回答、深度思考、智能搜索、链接阅读与来源引用；支持停止和符合条件的继续生成。
- 附件上传、粘贴与拖拽，语音输入和回复朗读。语音输入默认用 Alt/⌥+M 开始或结束（可在设置中修改），移动端录音时输入框首行显示实时频谱。
- Markdown、代码高亮、KaTeX 公式和 Mermaid 图表。
- 简体中文与英文、浅色与深色主题、移动端布局、位置设置、历史导入导出。
- 离线与在线两种模式，详见下文。
- 浏览器标签标题：当前对话有标题时显示对话标题，否则显示项目名。

## 运行

### 前端

需要 Node.js 22.12+ 与 pnpm：

```sh
git clone https://github.com/GuoYangtuo/deepseek-web-client-optimized.git
cd deepseek-web-client-optimized
pnpm install
pnpm dev
```

打开 <http://localhost:8090>。首次使用需在设置里填写 API Key，它只保存在本机浏览器，并由浏览器直接发送给 DeepSeek API。

生成静态产物：

```sh
pnpm build
```

产物位于 `dist/`，可部署到任意静态服务器，也可直接打开 `dist/index.html`（需要浏览器允许 `file://` 页面使用 IndexedDB / localStorage，且 API 服务允许其跨域请求）。

### 后端（在线模式）

需要 Node.js 22.13+，零第三方依赖：

```sh
cd server
npm start
```

默认监听 `http://0.0.0.0:8787`，存在 `../dist` 时会直接托管前端，构建后打开 <http://localhost:8787> 即可使用。数据目录结构、完整环境变量（`DATA_DIR`、`PUBLIC_DIR`、`TOKEN_TTL_DAYS`、`CORS_ORIGIN`、`MAX_JSON_MB`、`MAX_FILE_MB`）与 HTTP 接口见 [`server/README.md`](server/README.md)。

在应用里打开「设置 → 数据管理」，在数据源列表点击「添加账号」，填写后端地址后登录或注册即可切换到在线模式。

### Android（Capacitor）

Android 工程由 [Capacitor](https://capacitorjs.com/) 生成，位于 `android/`，加载 `dist/` 里的前端产物。

需要 JDK 21 与 Android SDK（platform 37、build-tools 36），并通过 `ANDROID_HOME` 或 `android/local.properties` 指定 SDK 路径。

| 命令 | 用途 |
| --- | --- |
| `pnpm android:sync` | 构建前端并同步到 Android 工程 |
| `pnpm android:apk` | 构建调试 APK，产物在 `android/app/build/outputs/apk/debug/app-debug.apk` |
| `pnpm android:open` | 用 Android Studio 打开 `android/` |

安装到已连接的设备：`adb install -r android/app/build/outputs/apk/debug/app-debug.apk`。

应用 ID、应用名、允许明文 HTTP 与安全区处理都在 [`capacitor.config.ts`](capacitor.config.ts) 里，修改后执行 `pnpm android:sync`。Android 返回键会先关闭菜单、弹窗、搜索与侧边抽屉，没有浮层时把应用退到后台；状态栏与手势条图标颜色跟随应用主题。

在手机上使用在线模式时，请填写后端在局域网里的地址（例如 `http://192.168.1.10:8787`），`localhost` 指向手机自身。

## 数据与存储

| 数据 | 本地缓存（默认） | 在线账号 |
| --- | --- | --- |
| 历史对话、文件夹结构 | 浏览器 IndexedDB | 后端 SQLite（`data/chat.db`） |
| 对话附件原件 | 浏览器 IndexedDB | 后端 `data/files/<userId>/` |
| 输入框草稿（文字 + 附件原件） | 浏览器 IndexedDB，按数据源区分 | 同上，只存本机，不上传 |
| API Key 与界面设置 | localStorage | 同上，只存本机 |

- 本地数据按浏览器用户配置和站点源（origin）隔离；清除浏览器数据会丢失本地缓存与草稿。
- API Key 只在浏览器使用。聊天与附件解析由浏览器直连 DeepSeek API；后端只保存账号与数据，不接触 API Key。
- 后端密码使用 scrypt 加盐哈希，登录令牌随机生成、默认 30 天过期。注销账号会不可恢复地删除该账号的服务器数据。

### 导入、导出与清空

- 这些操作作用于「数据存储位置」列表中的某一项。
- 导入 ZIP（与 DeepSeek 导出的历史文件格式兼容）会先校验文件，再整体替换该数据源的全部对话、文件夹与附件。在线模式下客户端会把会话与附件分批上传到后端暂存，最后一次性提交。
- 导出包含对话、文件夹树（含顺序与展开状态）和本地可用的图片原件；不包含 API Key、设置与非图片附件原件。
- 清空会在确认后删除该数据源的对话、附件原件与未发送草稿，停止正在生成的回复并回到新对话。
- 归档格式与保留范围见[历史导入导出说明](src/services/chat/history/README.md)。

### 草稿

草稿按数据源分别保存在浏览器 IndexedDB：文字与附件元信息在 `drafts`，附件原件在 `draftFiles`（每个原件只写一次）。刷新页面、切换数据源后再切回都能继续编辑；发送消息、删除会话、清空或替换该数据源的历史、注销账号时会清理对应草稿。

## 设置

- **通用**：主题、界面语言、模型、快捷键、朗读音色、位置。
- **数据管理**：API Key、数据源列表（本地缓存与账号）、添加账号，以及每行的导出 / 导入 / 清空。

## 开发

| 命令          | 用途                |
| ------------- | ------------------- |
| `pnpm dev`    | 启动开发服务器      |
| `pnpm build`  | 构建到 `dist/`      |
| `pnpm type`   | TypeScript 类型检查 |
| `pnpm lint`   | oxlint 检查         |
| `pnpm format` | oxfmt 格式化        |

```text
src/
  app/                 应用布局、主题、标签标题与全局样式
  components/          聊天、设置、Markdown 等界面组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、消息分支、存储适配、草稿与历史导入导出
    markdown/          Markdown 解析、代码高亮与图表
    online/            在线模式：账号、后端接口、本地缓存、导入与迁移
    speech/            录音与朗读
  utils/               通用工具
android/               Capacitor 生成的 Android 工程
server/                在线模式后端（Node.js，无第三方依赖）
```

[`rspack.config.ts`](rspack.config.ts) 默认连接 `https://api.deepseek.com`；`createConfig({ apiOrigin, devServer })` 可自定义 API 地址与开发服务器代理。

聊天通过 Anthropic 兼容的 Messages / Files API 调用模型，默认 `deepseek-flash`（可在设置中切换），所选模型会记录在每条回答上。语音使用 ASR / TTS 接口。请求使用搜索、链接阅读、标题与 `latest_reminder` 等扩展，接入服务需支持相应能力；附件实际支持的格式以服务端校验为准。

## 已知限制

- 前端通过 HTTPS 访问时（例如 GitHub Pages），后端也必须能通过 HTTPS 访问，浏览器会拦截到 `http://` 的混合内容请求。请用反向代理（Caddy、Nginx 等）终止 TLS，Node 进程只监听本机或内网。
- 后端不内置 TLS、速率限制与找回密码，适合个人或小团队自部署；公网部署请放在反向代理与访问控制之后，并定期备份 `DATA_DIR`。
- 导出的归档只包含图片原件，其他附件原件仅保留文件名与元信息。
- 消息附件仍由浏览器直连 DeepSeek Files API 上传，受其配额与格式校验限制。

## 许可证与致谢

[MIT](LICENSE)，版权声明归 DeepSeek 所有。本仓库是在 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) 基础上修改的衍生作品，与 DeepSeek 官方无隶属关系。构建会把许可证复制到 `dist/LICENSE`，分发时请一并保留；第三方依赖遵循各自的许可证。