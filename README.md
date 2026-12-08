# DeepSeek Web Client (Optimized)

English | [简体中文](README.zh-CN.md)

An optimized, self-hostable version of DeepSeek's open-source [chat-demo](https://github.com/deepseek-ai/chat-demo), tuned for topic-driven discussions and research. It keeps the original static, browser-only experience and adds an optional multi-user backend with online mode, switchable data sources, folder-aware history import/export, persisted drafts, and a configurable model.

- **Live site**: <https://guoyangtuo.github.io/deepseek-web-client-optimized/> (built and deployed from `main` by [GitHub Actions](.github/workflows/pages.yml))
- **Backend (optional)**: [`server/`](server/README.md) — without it the app is still a pure static site
- **Upstream**: [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) (MIT). This repository is a modified derivative and is not affiliated with DeepSeek.

## What this version adds

- **Online mode with accounts**: username/password sign-up and sign-in against the bundled backend; every account's data is isolated.
  - All writes (conversations, folders, original attachments) are sent to the backend and only then reflected in the local cache; failed writes show a banner at the top and can be retried.
  - Reads prefer the backend and fall back to the local cache when it is unreachable, so history stays readable offline.
  - An expired token (HTTP 401) removes that account from this browser and switches back to the local cache.
- **Data source list**: Settings → Data manages "Local cache" plus every signed-in account in one list. Click an item to switch; the icon buttons on each row export, import, and clear that data source.
- **Account management**: the three dots at the end of an account row offer "Sign out" (remove it from this browser, server data kept) and "Delete account" (delete the account and all its server data after confirmation).
- **Registration migration and online import**: registering a new account automatically uploads any local offline data to it; history import is also supported in online mode and replaces the whole account's data.
- **Persisted drafts**: the input box draft (text + original attachments) is stored per data source in the browser's IndexedDB and survives reloads and data source switches.
- **Configurable model**: choose DeepSeek Flash (default) or DeepSeek V4 Pro in Settings; new chats, regenerated and edited answers use the selected model, while "Continue" keeps the model recorded on the original reply.
- **Interface details**: theme cards stay on one row on narrow screens, menus render above dialogs, the input has bottom spacing, the new-chat input is vertically centered, and the browser tab title follows the current conversation title.

## Features

- Multiple conversations with automatic titles, renaming, and deletion; edit prompts, regenerate replies, and switch between message branches.
- Chat history folders with nesting, drag to reorder or nest, renaming, and deletion. The default folder shows only the most recently changed chats and can be expanded; the folder tree, order, and expanded state are persisted and included in history import/export.
- Search chat history by keyword across titles and message contents (Ctrl/⌘+K by default, configurable in Settings), and open a matching chat directly from the results.
- Streaming replies, deep thinking, smart search, link reading, and source citations; stop generation or continue eligible replies.
- Upload, paste, or drag and drop attachments; use voice input and read replies aloud. Voice input toggles with Alt/⌥+M by default (configurable in Settings), and a live audio spectrum appears in the first row of the input area while recording on mobile.
- Markdown, syntax highlighting, KaTeX math, and Mermaid diagrams.
- Simplified Chinese and English, light and dark themes, mobile layouts, location settings, and chat history import and export.
- Offline and online modes, described below.
- The browser tab shows the conversation title when the current chat has one, and the project name otherwise.

## Getting started

### Frontend

Requires Node.js 22.12+ and pnpm:

```sh
git clone https://github.com/GuoYangtuo/deepseek-web-client-optimized.git
cd deepseek-web-client-optimized
pnpm install
pnpm dev
```

Open <http://localhost:8090>. Enter your API key in Settings before your first chat; it is stored in this browser only and is sent to the DeepSeek API directly.

To build the static site:

```sh
pnpm build
```

The output goes to `dist/`. Deploy it to any static host, or open `dist/index.html` directly — that requires browser support for IndexedDB/localStorage on `file://` pages and an API service that allows their cross-origin requests.

### Backend (online mode)

Requires Node.js 22.13+; no third-party dependencies:

```sh
cd server
npm start
```

It listens on `http://0.0.0.0:8787` by default and serves `dist/` when it exists, so <http://localhost:8787> works after a build. See [`server/README.md`](server/README.md) for the data directory layout, the full environment variable list (`DATA_DIR`, `PUBLIC_DIR`, `TOKEN_TTL_DAYS`, `CORS_ORIGIN`, `MAX_JSON_MB`, `MAX_FILE_MB`) and the HTTP API.

In the app, open Settings → Data, click "Add account" in the data source list, enter the backend URL, and sign in or sign up to switch to online mode.

### Android (Capacitor)

The Android project is generated by [Capacitor](https://capacitorjs.com/) into `android/` and loads the web build from `dist/`.

Requirements: JDK 21 and the Android SDK (platform 37 and build-tools 36), with the SDK path provided through `ANDROID_HOME` or `android/local.properties`.

| Command | Purpose |
| --- | --- |
| `pnpm android:sync` | Build the frontend and copy it into the Android project |
| `pnpm android:apk` | Build a debug APK at `android/app/build/outputs/apk/debug/app-debug.apk` |
| `pnpm android:open` | Open `android/` in Android Studio |

Install it on a connected device with `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`.

App ID, app name, cleartext HTTP and the safe-area handling live in [`capacitor.config.ts`](capacitor.config.ts); run `pnpm android:sync` after changing them. The Android back button closes menus, dialogs, search and the sidebar drawer first, and only sends the app to the background when nothing is open. Status and navigation bar icons follow the app theme.

When using online mode from the phone, enter the backend's LAN address (for example `http://192.168.1.10:8787`) instead of `localhost`, which points to the phone itself.

## Data and storage

| Data | Local cache (default) | Online account |
| --- | --- | --- |
| Conversations, folder structure | Browser IndexedDB | Backend SQLite (`data/chat.db`) |
| Original chat attachments | Browser IndexedDB | Backend `data/files/<userId>/` |
| Input drafts (text + original attachments) | Browser IndexedDB, per data source | Same — local only, never uploaded |
| API key and UI settings | localStorage | Same — local only |

- Local data is isolated by browser profile and site origin. Clearing browser data removes the local cache and drafts.
- The API key is only used by the browser. Chat requests and attachment parsing go straight from the browser to the DeepSeek API; the backend only stores accounts and data and never sees the API key.
- Backend passwords are salted and hashed with scrypt; login tokens are random and expire after 30 days by default. Deleting an account removes all of its server data irreversibly.

### Import, export, and clearing

- These actions apply to one item of the "Data storage" list.
- Importing a ZIP (compatible with DeepSeek's exported history) validates the file first and then replaces **all** conversations, folders, and attachments of that data source. In online mode the client uploads sessions and attachments in batches to a server-side staging area and commits them in one transaction.
- Exports contain conversations, the folder tree (with order and expanded state), and locally available original images; they exclude API keys, settings, and original non-image attachments.
- Clearing deletes the data source's conversations, original attachments, and unsent drafts after confirmation, stops ongoing replies, and returns to a new chat.
- Archive format and preservation details: [history import/export documentation (Chinese)](src/services/chat/history/README.md).

### Drafts

Drafts are stored per data source in the browser's IndexedDB: text and attachment metadata in `drafts`, attachment originals in `draftFiles` (written once). They survive reloads and data source switches, and are cleared when the message is sent, the session is deleted, the history of that data source is replaced or cleared, or the owning account is deleted.

## Settings

- **General**: theme, interface language, model, keyboard shortcuts, read-aloud voice, location.
- **Data**: API key, the data source list (local cache and accounts), "Add account", and the per-row export/import/clear actions.

## Development

| Command       | Description                  |
| ------------- | ---------------------------- |
| `pnpm dev`    | Start the development server |
| `pnpm build`  | Build into `dist/`           |
| `pnpm type`   | Run TypeScript type checks   |
| `pnpm lint`   | Lint with oxlint             |
| `pnpm format` | Format with oxfmt            |

```text
src/
  app/                 Application layout, themes, tab title, and global styles
  components/          Chat, settings, Markdown, and other UI components
  i18n/                English and Chinese translations
  services/
    api/               API requests, SSE, and protocol types
    chat/              Conversations, message branches, storage adapter, drafts, history import/export
    markdown/          Markdown parsing, syntax highlighting, and diagrams
    online/            Online mode: accounts, backend API, local cache, import and migration
    speech/            Audio recording and read-aloud playback
  utils/               Shared utilities
android/               Android project generated by Capacitor
server/                Online mode backend (Node.js, no third-party dependencies)
```

[rspack.config.ts](rspack.config.ts) uses `https://api.deepseek.com` by default. Use `createConfig({ apiOrigin, devServer })` to customize the API origin and development server proxy.

Chat uses the Anthropic-compatible Messages / Files APIs with `deepseek-flash` by default (selectable in Settings) and the selected model is recorded per reply. Speech features use ASR / TTS endpoints. Requests include extensions for search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

## Known limitations

- When the frontend is served over HTTPS (for example GitHub Pages), the backend must also be reachable over HTTPS; browsers block mixed-content requests to `http://`. Terminate TLS in a reverse proxy (Caddy, Nginx, …) and keep the Node process on localhost or a private network.
- The backend ships no TLS, rate limiting, or password recovery and is meant for personal/small-team deployments. Put it behind a reverse proxy and access control, and back up `DATA_DIR` regularly.
- Exported archives only include original images; other attachment originals are represented by name and metadata only.
- Message attachments are uploaded by the browser directly to the DeepSeek Files API and are subject to its quotas and format validation.

## License and attribution

[MIT](LICENSE); the copyright notice belongs to DeepSeek. This repository is a derivative work based on [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) and is not affiliated with DeepSeek. The build copies the license to `dist/LICENSE`; include it when distributing the app. Third-party dependencies are subject to their own licenses.