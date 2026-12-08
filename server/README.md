# server

`chat-demo` 在线模式的后端：用户名/密码注册登录，多用户隔离地保存会话、文件夹与附件原件。

零运行时依赖，只使用 Node.js 内置模块（`node:http`、`node:sqlite`、`node:crypto`）。需要 **Node.js 22.13+**。

## 运行

```sh
cd server
npm start          # 或 npm run dev（文件变化后自动重启）
```

默认监听 `http://0.0.0.0:8787`，数据保存在 `server/data/`：

- `data/chat.db`：用户、登录令牌、会话 JSON、文件夹、附件元数据（SQLite）
- `data/files/<userId>/<fileId>`：附件原件
- `data/imports/<importId>/`：历史导入的临时暂存，提交或取消后清理

环境变量：

| 变量             | 默认值     | 说明                                                     |
| ---------------- | ---------- | -------------------------------------------------------- |
| `HOST`           | `0.0.0.0`  | 监听地址                                                 |
| `PORT`           | `8787`     | 端口                                                     |
| `DATA_DIR`       | `./data`   | SQLite 与附件的存放目录                                  |
| `PUBLIC_DIR`     | `../dist`  | 可选静态站点目录；存在时直接托管前端，否则只提供 API     |
| `TOKEN_TTL_DAYS` | `30`       | 登录令牌有效期（天）                                     |
| `CORS_ORIGIN`    | `*`        | 允许的跨域来源，逗号分隔；`*` 表示不限制，否则只回填列出的来源 |
| `MAX_JSON_MB`    | `32`       | 单个 JSON 请求体上限                                     |
| `MAX_FILE_MB`    | `64`       | 单个附件上限（与前端上传上限一致）                       |

> 聊天与附件解析仍然由浏览器携带用户自己的 API Key 直连 DeepSeek API；本服务只负责账号与数据存储。

## 接口

所有接口以 `/api` 开头。除注册、登录、健康检查外都需要 `Authorization: Bearer <token>`。

| 方法    | 路径                    | 说明                                 |
| ------- | ----------------------- | ------------------------------------ |
| `GET`   | `/api/health`           | 健康检查                             |
| `POST`  | `/api/auth/register`    | `{username, password}` → `{token, user}` |
| `POST`  | `/api/auth/login`       | `{username, password}` → `{token, user}` |
| `POST`  | `/api/auth/logout`      | 注销当前令牌                         |
| `GET`   | `/api/auth/me`          | 当前账号                             |
| `DELETE`| `/api/auth/account`     | 注销账号并删除该账号的全部数据       |
| `GET`   | `/api/sessions`         | 会话列表（仅元数据）                 |
| `GET`   | `/api/sessions/:id`     | 完整会话                             |
| `PUT`   | `/api/sessions/:id`     | 保存完整会话（整条覆盖）             |
| `PATCH` | `/api/sessions/:id`     | `{title?, folderId?}`                |
| `DELETE`| `/api/sessions/:id`     | 删除会话                             |
| `POST`  | `/api/sessions/move`    | `{ids, folderId}` 批量移动           |
| `GET`   | `/api/folders`          | 文件夹树                             |
| `PUT`   | `/api/folders`          | `{folders}` 批量新建/更新            |
| `DELETE`| `/api/folders/:id`      | 删除文件夹（默认文件夹不可删）       |
| `GET`   | `/api/files/:id`        | 下载附件原件                         |
| `PUT`   | `/api/files/:id`        | 上传附件原件（请求体为二进制）       |
| `DELETE`| `/api/files/:id`        | 删除附件原件                         |
| `GET`   | `/api/search?q=`        | 在标题与消息中搜索                   |
| `DELETE`| `/api/history`          | 清空当前账号的全部会话、文件夹与附件 |
| `POST`  | `/api/imports`          | 开始一次导入，返回 `importId`        |
| `PUT`   | `/api/imports/:id/sessions` | 追加导入的会话批次               |
| `PUT`   | `/api/imports/:id/folders` | 写入导入的文件夹树                |
| `PUT`   | `/api/imports/:id/session-folders` | 回填会话的文件夹归属      |
| `PUT`   | `/api/imports/:id/file-types` | 回填附件 MIME                    |
| `PUT`   | `/api/imports/:id/files/:fileId` | 上传导入附件原件              |
| `POST`  | `/api/imports/:id/commit` | 提交导入，整体替换账号数据         |
| `DELETE`| `/api/imports/:id`      | 取消导入并清理暂存                   |

错误响应统一为 `{ "error": { "code": "…", "message": "…" } }`。用户名不区分大小写，长度为 3-32 位字母、数字或 `_ . -`；密码至少 8 位。

## 与前端配合

1. `chat-demo` 构建后默认输出到上级目录的 `dist/`，本服务存在该目录时会直接托管，浏览器打开 `http://localhost:8787` 即可。
2. 也可以单独部署静态站点（或本地 `dist/index.html`），在应用「设置 → 数据管理」的账号列表里点击「添加账号」，填写本服务地址，登录或注册后切换到在线模式。
3. 在线模式中断网时，前端读取本机缓存的历史对话；所有写入操作仍然会请求本服务并重试。
4. 在线模式支持导入历史对话：客户端解析并校验 ZIP 后，把会话与附件分批写入 `/api/imports` 暂存，最后提交时整体替换该账号的数据；注册新账号时，本机离线数据会自动以同样方式上传初始化。导出会将服务器上的会话与附件下载后打包。
5. 前端与后端不同源时依赖 `CORS_ORIGIN`（默认 `*`）。如果前端通过 HTTPS 访问，浏览器会拦截到 HTTP 后端的请求，需要给后端配置 HTTPS 或反向代理。

## 安全说明

- 密码使用 scrypt 加盐哈希；登录令牌在数据库中只保存 SHA-256 摘要，数据库泄露也无法直接拿来登录。
- 登录与注册按 IP 限流（10 分钟 20 次），用户名不存在时同样执行一次密码校验，避免通过响应时间探测账号。
- 用户上传的附件以 `Content-Security-Policy: sandbox` 与 `X-Content-Type-Options: nosniff` 返回，SVG/HTML 即使被直接打开也不会执行脚本。
- 生产部署建议把 `CORS_ORIGIN` 写成明确来源列表（例如 `https://your-site.example`），不要使用 `*`。
