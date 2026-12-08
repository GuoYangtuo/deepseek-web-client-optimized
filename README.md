# chat-demo

English | [简体中文](README.zh-CN.md)

A static chat demo powered by the DeepSeek API. No application backend is required: the browser connects directly to the configured API service.

You can [try the app online](https://deepseek-ai.github.io/chat-demo/) or download the archive from [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases), extract it, and double-click `index.html` to use it locally without installation or a build. Enter your API key in Settings before your first chat.

An optional backend lives in [`server/`](server/README.md): sign in and switch to online mode to store each account's data on the server. Without it, the app stays fully static and offline.

## Getting started

Install Node.js 22.12+ and pnpm, then run:

```sh
git clone https://github.com/deepseek-ai/chat-demo.git
cd chat-demo
pnpm install
pnpm dev
```

Open http://localhost:8090.

To build the static site:

```sh
pnpm build
```

The output is written to `dist/`. Deploy it to a static web server or open `dist/index.html` directly. Opening the file directly requires browser support for storage on `file://` pages and an API service that permits their cross-origin requests.

## Features

- Multiple conversations with automatic titles, renaming, and deletion; edit prompts, regenerate replies, and switch between message branches.
- Chat history folders with nesting, drag to reorder or nest, renaming, and deletion. The default folder shows only the most recently changed chats and can be expanded; the folder tree, order, and expanded state are persisted and included in history import/export.
- Search chat history by keyword across titles and message contents (Ctrl/⌘+K by default, configurable in Settings), and open a matching chat directly from the results.
- Streaming replies, deep thinking, smart search, link reading, and source citations; stop generation or continue eligible replies.
- Upload, paste, or drag and drop attachments; use voice input and read replies aloud. Voice input toggles with Alt/⌥+M by default (configurable in Settings), and a live audio spectrum appears in the first row of the input area while recording on mobile.
- Markdown, syntax highlighting, KaTeX math, and Mermaid diagrams.
- Simplified Chinese and English, light and dark themes, mobile layouts, location settings, and chat history import and export.
- Offline and online modes: IndexedDB by default; after signing in to the backend, data is stored on the server while a local cache keeps history readable when the server is unreachable.

## Data and storage

Your API key and settings are stored in the browser's localStorage. Conversations and original attachments are stored in IndexedDB. Local data is isolated by browser profile and site origin. Sending messages, uploading attachments, and using speech features sends the relevant content to the configured API service.

History import and export in Settings use ZIP archives and apply to one data source in the "Data storage" list. After confirmation and successful validation, importing replaces all conversations, folders, and attachments of that data source. Exports include conversations, the folder tree (with order and expanded state), and locally available original images, but exclude API keys, settings, and original non-image attachments. See the [history import/export documentation (Chinese)](src/services/chat/history/README.md) for the archive format and preservation details.

Settings → Data lists the local cache and the accounts you added under "Data storage". Click an item to switch the current data source; the icon buttons on each row export, import, and clear that item. Clearing deletes all conversations, original attachments, and unsent drafts of that data source after confirmation, stops ongoing replies, and returns to a new chat. Your API key and settings are preserved; files already uploaded to the API service are not deleted. Drafts in the input box are saved per data source on this device, so they survive reloads and switching data sources. Drafts in the input box are saved per data source on this device, so they survive reloads and switching data sources.

## Online mode

In Settings → Data, click "Add account" in the data source list, fill in the backend URL, and sign in or sign up to switch to online mode:

- Every write (conversations, folders, original attachments) is sent to the backend and only then reflected in the local cache. Failed writes show the banner at the top and can be retried.
- Reads prefer the backend and fall back to the local cache when it cannot be reached, so history stays readable offline.
- Accounts stay in the "Data storage" list; click "Local cache" to go back to local data. The two data sources never overwrite each other.
- The three dots at the end of an account row offer "Sign out" (removes the account from the list, server data is kept) and "Delete account" (also deletes the account and all its server data, after confirmation).
- Registering a new account automatically uploads any local offline data to that account.
- History import is supported in online mode and replaces all conversations, folders, and attachments stored on the server for that account. Export still works.

The backend lives in [`server/`](server/README.md) and uses only Node.js built-in modules (Node.js 22.13+ required):

```sh
cd server
npm start
```

It listens on `http://localhost:8787` by default and also serves `dist/` when it exists. Chat and attachment parsing still call the DeepSeek API directly from the browser with the user's own API key; the backend only stores accounts and data.

## Development

| Command       | Description                  |
| ------------- | ---------------------------- |
| `pnpm dev`    | Start the development server |
| `pnpm build`  | Build into `dist/`           |
| `pnpm type`   | Run TypeScript type checks   |
| `pnpm lint`   | Lint with oxlint             |
| `pnpm format` | Format with oxfmt            |

[rspack.config.ts](rspack.config.ts) uses `https://api.deepseek.com` by default. Use `createConfig({ apiOrigin, devServer })` to customize the API origin and development server proxy.

Chat uses `deepseek-flash` by default through Anthropic-compatible Messages / Files APIs. Speech features use ASR / TTS endpoints. Requests include extensions for search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

```text
src/
  app/                 Application layout, themes, and global styles
  components/          Chat, settings, Markdown, and other UI components
  i18n/                English and Chinese translations
  services/
    api/               API requests, SSE, and protocol types
    chat/              Conversations, message branches, storage, and history import/export
    markdown/          Markdown parsing, syntax highlighting, and diagrams
    online/            Online mode: account, backend API, and local cache
    speech/            Audio recording and read-aloud playback
  utils/               Shared utilities
server/                Online mode backend (Node.js, no third-party dependencies)
```

## License

[MIT](LICENSE). The build copies the license to `dist/LICENSE`; include it when distributing the app. Third-party dependencies are subject to their own licenses.
