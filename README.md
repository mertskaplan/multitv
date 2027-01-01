<div align="center">

<img src="https://multitv.mertskaplan.com/plugins/brand/public/share.png" width="640" alt="Multi TV">

[![License](https://img.shields.io/github/license/mertskaplan/multitv)](https://github.com/mertskaplan/multitv/blob/main/LICENSE) [![Release](https://img.shields.io/github/v/release/mertskaplan/multitv)](https://github.com/mertskaplan/multitv/releases) [![Last commit](https://img.shields.io/github/last-commit/mertskaplan/multitv)](https://github.com/mertskaplan/multitv/commits/main) [![Website](https://img.shields.io/website?url=https%3A%2F%2Fmultitv.mertskaplan.com)](https://multitv.mertskaplan.com) [![Docker image size](https://img.shields.io/docker/image-size/mertskaplan/multitv/latest)](https://hub.docker.com/r/mertskaplan/multitv) [![Docker pulls](https://img.shields.io/docker/pulls/mertskaplan/multitv)](https://hub.docker.com/r/mertskaplan/multitv)

</div>

# Multi TV - Watch many live channels on one screen

[Türkçe](https://github.com/mertskaplan/multitv/blob/main/README.tr.md)

Multi TV plays up to 25 live streams, from m3u8 addresses and YouTube, side by side in the browser. You host it yourself: one small Node.js server, no account, no database.

**Live:** [multitv.mertskaplan.com](https://multitv.mertskaplan.com)

> **Version 3 is a complete rewrite.** The earlier PHP application is no longer developed; it remains available as [release v2.0](https://github.com/mertskaplan/multitv/releases/tag/v2.0) and in the [`2.x` branch](https://github.com/mertskaplan/multitv/tree/2.x).

## 📺 Screenshots

<div align="center">
<img src="https://multitv.mertskaplan.com/plugins/brand/public/screenshot-wide.png" width="75%" alt="A wall of ten channels on a wide screen"> <img src="https://multitv.mertskaplan.com/plugins/brand/public/screenshot-narrow.png" width="21%" alt="The same wall on a phone">
</div>

*Taken from the live site, whose channels and remote control button come from its own plugins. The logos belong to their owners.*

## ✨ Features

- **Two kinds of streams, one set of controls:** m3u8 and YouTube look and work the same.
- **Sound with one click:** a click turns on a channel's sound and mutes the others, two clicks make it full screen. Settings let several channels have sound at once and give each channel a volume of its own.
- **Your layout:** 1 to 25 channels, with several layouts for most counts; drag channels to swap them.
- **Playback options:** picture quality, speed and YouTube captions for each channel, if the stream allows it.
- **Alternative addresses:** if a stream does not open, the next one is tried.
- **Saved walls:** keep them on your device and share them with a link.
- **16 interface languages,** including right-to-left ones. Channels are chosen by broadcast language and group, apart from the interface language.
- **Plugins:** add channel lists, pages and functions without changing the application.

The application comes without channels; see [Channels](#-channels).

## 🐋 Run with Docker

To try it on your own computer:

```sh
docker run -d --name multitv -p 127.0.0.1:3000:3000 -e BASE_URL=http://localhost:3000 mertskaplan/multitv
```

Open <http://localhost:3000> and add your streams in the settings.

### Docker Compose

For a permanent installation, create a folder with an empty `plugins` folder and a channel list in it:

```sh
mkdir -p multitv/plugins && cd multitv
curl -LO https://raw.githubusercontent.com/mertskaplan/multitv/main/channels.json
```

Both must exist before the first start; otherwise Docker creates them as folders that belong to root. The user with the id 1000 must be able to write to `plugins/`. Save this beside them as `compose.yaml` and set `BASE_URL`:

```yaml
services:
  multitv:
    image: mertskaplan/multitv:latest
    init: true
    restart: unless-stopped
    environment:
      BASE_URL: https://multitv.example.com
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - ./plugins:/app/plugins
      - ./channels.json:/app/channels.json:ro
```

```sh
docker compose up -d                              # start
docker compose pull && docker compose up -d       # update
```

The application listens on `127.0.0.1:3000`. Put a reverse proxy with HTTPS in front of it.

### Tags

| Tag | Content |
|---|---|
| `latest` | The newest version |
| `3`, `3.0` | The newest version within 3 or 3.0 |
| `3.0.1` | Exactly this version |

The images are built for `linux/amd64` and `linux/arm64`.

### Settings

Set these under `environment`.

| Setting | Meaning |
|---|---|
| `BASE_URL` | Public address of the site, without a path. Required. |
| `DEFAULT_LANG` | Language for visitors whose browser language is not supported. Default: `en` |
| `NOINDEX` | `true` keeps the whole site out of search engines: every page says `noindex`. |
| `SOURCE_URL` | Address of the source code you run. Empty: the link at the bottom of the settings goes to the original project. |
| `ADMIN_PASSWORD_HASH` | Opens the administration pages of plugins (`/api/plugins/<id>/admin`). `docker run --rm -it mertskaplan/multitv node server/admin.ts` asks for a password and prints the line. |
| `PORT` | Port the application listens on, inside the container. Default: `3000`. In the `.env` file of the source code it is the port on your machine. |

If you change the code and let others use it, the license requires you to offer them your source code: set `SOURCE_URL` to your repository.

Pages of a language without any channel are kept out of search engines. Of the pages for a number of channels, only those for 4, 6, 9 and 16 are open to them.

## 🛠 Run from source

You need Docker.

```sh
git clone https://github.com/mertskaplan/multitv.git && cd multitv
cp .env.example .env    # then set BASE_URL in .env
docker compose up -d --build
```

## 📡 Channels

The application comes without channels: [channels.json](https://github.com/mertskaplan/multitv/blob/main/channels.json) is an empty list for every language. Fill it in, add your own streams in the settings, or install a plugin that provides a channel list. While such a plugin is installed, `channels.json` is not used.

[channels.example.json](https://github.com/mertskaplan/multitv/blob/main/channels.example.json) shows the form with four made-up channels per language; copy what you need. Each channel has:

| Field | Meaning |
|---|---|
| `id` | Letters, digits, `.`, `_` and `-`, the first one a letter, digit or `_`. It names one channel in all languages: put a channel in several lists with the same `id` and `src`, and never give an `id` to two channels. Saved and shared walls refer to it; if you change it, put the old one in `formerIds`. |
| `formerIds` | Optional: ids the channel had before. Saved and shared walls that use them still find it. |
| `name` | The name shown. |
| `names` | Optional: other names by interface language, such as `{ "en": "Al Jazeera" }`. |
| `src` | Addresses, tried in this order: m3u8 first, then YouTube (`youtube:VIDEO_ID` or a YouTube link). Add alternatives for when one does not open. |
| `youtubeFirst` | Optional: `true` tries the YouTube addresses before the m3u8 ones. |
| `logo` | Optional: address of an image. |
| `group` | Optional filter group: `news`, `sports`, `music`, `kids`, `entertainment`, `documentary`, `religious`. |

Changes show up on the next page view; mistakes are written to the log. A language with channels is opened to search engines.

## 🧩 Plugins

Every folder in `plugins/` that contains a `plugin.json` is a plugin. New, updated and removed plugins are noticed within 5 seconds of the next visit; no restart is needed. One exception: after changing a file that the plugin's server file *imports*, restart the server.

**Data.** A plugin keeps everything it writes in its own `data/` folder (`dataDir`). To update a plugin, copy the new files over the old ones; do not delete the folder first, as its data would go with it. A plugin must never be handed out with a `data/` folder: whatever it brings for the first start belongs elsewhere. The user with the id 1000 must be able to write to `plugins/`. Back up the `data/` folders.

**Plugins run with the full rights of the server. Install only plugins you trust.**

```json
{
  "id": "my-plugin", "name": "My plugin", "version": "1.0.0", "requires": "3.0",
  "description": "…", "author": "…",
  "server": "server.ts", "client": "client.ts", "sw": "sw.ts", "head": "head.html"
}
```

The first four fields are required. A faulty plugin is skipped and the reason is written to the log. Browsers can read only the `client` file and the files in the plugin's `public/` folder, at `/plugins/<id>/…`.

**`server`** exports a function. It gets a context (`id`, `config`, `dataDir`, `file`, `log`, `pages`, `channels`, `texts`, `pickLang`, `shared`, `admins`; see [server/plugins.ts](https://github.com/mertskaplan/multitv/blob/main/server/plugins.ts)) and returns an object with any of these:

| Function | Purpose |
|---|---|
| `channels(lang)` | Channels of a language; return the same array until something changes, and then a new one: `[{ "id": "news", "name": "News", "logo": "/plugins/…", "group": "news", "src": ["https://…/live.m3u8", "youtube:VIDEO_ID"] }]`. The `id` is one channel in all languages (see the table above). Saved walls refer to it, so never change it. `logo`, `group`, `youtubeFirst` and `names` (the name by interface language) are optional; the groups are in [shared/sources.ts](https://github.com/mertskaplan/multitv/blob/main/shared/sources.ts). |
| `request(req, res, url)` | Sees every request first. Return `true` if you answered it. |
| `api(req, res, path)` | Answers `/api/plugins/<id>/…`. |
| `head({ lang, count })` | HTML for the `<head>` of a page of the wall. |
| `schema({ lang, count })` | Fields for the application's structured data (schema.org/WebApplication), e.g. `{ screenshot: ["https://…"] }`. |
| `robots()` | Lines for `/robots.txt`. It closes `/api/`; a plugin with pictures there opens them: `Allow: /api/plugins/<id>/…`. |
| `pages()` | Pages of the plugin that search engines may index: `[{ path, text }]`. The same with `NOINDEX`. |
| `wall(path)` | The wall at an address nothing else answers, e.g. `/en/olympics`: `{ lang, title, description, preset }`. It opens like a shared preset. List it in `pages()` too. |
| `admin` | An administration page at `/api/plugins/<id>/admin`: `{ title, path, client, css, badge(), views, actions }`. With `path` (e.g. `/notes`) the page opens at that address instead. The application asks for the password and calls nothing before that. `client` and `css` are files in `public/`; the script's default export draws the page and imports its tools (requests, sorting, a channel picker) from `/web/admin.ts`. |
| `close()` | Called when the plugin is removed, and before a new version of it starts. Stop timers and write what is left here. |

**`client`** exports a function that gets the application: `run(command)`, `state()`, `subscribe(listener)`, `resolve(entry)`, `lang()`, `toast(text, action)`, `addSection({ tab, title, render })` (`tab` is `layout`, `channels`, `presets` or `general`, which is the default; without a `title`, its buttons join the row at the end of the tab), `addPresetAction({ icon, label, run })` (a button beside each saved preset), `addLink({ label, href, render })` (with `render(el)` the page opens inside the settings), `addTool({ icon, label, run })`, `report(name, data)` and `onReport(listener)` (tell and hear what happens on the page, e.g. to count it), `addOwnNote(note)` (a sentence below the form for own streams) and more; see `PluginApi` in [web/app.ts](https://github.com/mertskaplan/multitv/blob/main/web/app.ts). The commands are in [shared/commands.ts](https://github.com/mertskaplan/multitv/blob/main/shared/commands.ts). It may import files of the application by address, e.g. `/web/dom.ts`. Dialogs, buttons and form controls follow [DESIGN.md](https://github.com/mertskaplan/multitv/blob/main/DESIGN.md). `icon` is the name of an application icon or the plugin's own `{ d: '…' }` (the path of a 24×24 SVG line drawing).

A plugin brings its own texts (every language) and icons; the application keeps nothing for a particular plugin.

**`sw`** files of all plugins are joined into `/sw.js`; the plugin registers it itself. **`head`** is added to the `<head>` of every page.

## 💻 Development

Node.js runs the TypeScript files directly; there is no build step. Use Docker, as some Linux distributions ship Node.js without TypeScript support: `docker compose up -d --build` runs your changes. See [CONTRIBUTING.md](https://github.com/mertskaplan/multitv/blob/main/CONTRIBUTING.md) before you send one.

### Adding a language

1. Copy `web/i18n/en.json` to `web/i18n/{code}.json` (two-letter code) and translate the values. Keep every key and the `{placeholders}`; `dir` is `ltr` or `rtl`.
2. Add a flag as `web/img/flags/{code}.svg`.
3. Add the code to `channels.json` with an empty list, and to `channels.example.json` with four made-up channels.
4. Add the code to the list in `.env.example`, and correct the number of languages in both README files.

## 📄 License

[AGPL-3.0](https://github.com/mertskaplan/multitv/blob/main/LICENSE), with an [exception for plugins](https://github.com/mertskaplan/multitv/blob/main/PLUGIN-EXCEPTION.md): plugins may have any license. The name "Multi TV" and its logo are not covered by the license. [hls.js](https://github.com/video-dev/hls.js) is licensed under Apache-2.0, most of the flags [under MIT](https://github.com/mertskaplan/multitv/blob/main/web/img/flags/LICENSE).

Built by [Mert S. Kaplan](https://mertskaplan.com).

## ☕ Support

Free software has running costs. You can help to keep projects like Multi TV free of advertising and open to everyone through [Kreosus](https://kreosus.com/mertskaplan).
