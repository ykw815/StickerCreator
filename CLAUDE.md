# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Maintenance rule:** Whenever behaviour, logic, or architecture changes, update this file before closing the session.

## Task Tracking

All implementation tasks are tracked in `TASK.md` with checkboxes. Mark each task `[x]` as soon as it is completed — do not batch updates.

## Project

**Sticker Creator** is a 100% client-side SPA for creating and managing Telegram sticker packs (static & animated). Users supply their own Telegram Bot Token; all processing happens in the browser.

**Stack:** Vite + React + Tailwind CSS v4 + shadcn/ui (base-nova style, @base-ui/react primitives) + Lucide Icons + ffmpeg.wasm

## Commands

```bash
npm run dev      # start dev server
npm run build    # production build (tsc -b && vite build)
npm run preview  # preview production build
npm run lint     # ESLint
```

## Repository

Local git repo on `main` branch. Commit after each meaningful change. Git identity is set repo-locally (`fypcheung@gmail.com`).

## Critical Infrastructure

ffmpeg.wasm requires SharedArrayBuffer, which requires these HTTP headers on every response:

```
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Opener-Policy: same-origin
```

Set via `server.headers` in `vite.config.ts` for local dev. Nginx handles them in production.

Tailwind v4 is configured via `postcss.config.js` using `@tailwindcss/postcss` (not the Vite plugin). Theme tokens are mapped in `src/index.css` via `@theme inline { --color-* }`. Do **not** add a `tailwind.config.js`.

## Architecture

The app is a 3-tab UI (shadcn/ui `Tabs`):

### Guard — Missing credentials
If Bot Token or User ID is not set, Tab 1 and Tab 2 show an inline error directing the user to Tab 3. Never silently fail.

### Tab 1 — Create Sticker
1. **Source selection:** file upload (`<input type="file">`) or screen capture (`getDisplayMedia`). Auto-stop screen recording at 60 s.
2. **Editing UI:** 1:1 crop mask overlay (draggable). Trim slider (capped at 3.0 s) shown for video only — static images get crop only. `video/*` and `image/gif` go through the video pipeline; everything else is static.
3. **Transcoding via ffmpeg.wasm** (`src/lib/ffmpeg.ts`): loaded on demand from `@ffmpeg/core-mt` CDN.
   - Static → PNG 512×512
   - Video → WebM VP9 512×512 30fps no audio, target <256 KB (`-crf 32 -b:v 0`). If output exceeds 256 KB, show inline warning — no automatic re-encode.
4. **Review & publish:** preview processed file, emoji (default 🌟, editable). User picks an existing pack (filtered to matching type) or creates a new one. On success, switch to Tab 2 and highlight the updated pack.

**New-pack publish flow:**
1. `createPackWithPlaceholder()` — creates the Telegram set with the placeholder sticker, returns `placeholderFileUniqueId`
2. `addStickerToSet()` — adds the real sticker
3. `addPack()` — saves to localStorage with `placeholderFileUniqueId`

### Tab 2 — Pack Management
- **Empty state:** "No packs yet" with a CTA to create a new pack.
- **Dashboard:** list packs from localStorage; each pack shows its type (Static / Video).
- **Import:** add existing packs by short-name.
- **Create new pack:** calls `createPackWithPlaceholder()` immediately — the pack exists in Telegram from creation. User sets display title, short name (alphanumeric + underscores), and type. Final Telegram name: `[short_name]_by_[bot_username]`.
- **Editor:** drag-and-drop reorder (`setStickerPositionInSet`), delete (`deleteStickerFromSet`), rename (`setStickerSetTitle`), edit emoji per sticker.

### Tab 3 — Settings
- Input fields for Bot Token and Telegram User ID, persisted to localStorage.
- "Verify Bot" button calls `getMe` and displays the bot username (also saved to localStorage as `botUsername`).

## Placeholder Sticker

Telegram does not allow creating an empty sticker set. Every new pack is initialised with a hidden "Created by Sticker Creator" placeholder sticker.

- **Assets:** `public/placeholder.png` (static) and `public/placeholder.webm` (1-second VP9 video). Source PNG lives in `placeholder/placeholder.png`.
- **Helper:** `src/lib/placeholder.ts` → `createPackWithPlaceholder()` creates the Telegram set with the placeholder and returns the `placeholderFileUniqueId`.
- **Storage:** `Pack.placeholderFileUniqueId` is persisted in localStorage so the placeholder can be filtered out across sessions.
- **Pack editor:** the placeholder is filtered from the visible sticker grid and never shown to the user. Drag-drop positions are offset by +1 to account for it at Telegram position 0.

## Telegram API Notes

- Pack name format: `[name]_by_[bot_username]`
- `sticker_type: "regular"` for both static and video packs
- Key methods: `createNewStickerSet`, `addStickerToSet`, `deleteStickerFromSet`, `setStickerPositionInSet`, `setStickerSetTitle`, `setStickerEmojiList`, `getMe`, `getFile`
- All calls use `https://api.telegram.org/bot<token>/<method>` with `FormData`. `InputSticker` objects are JSON-encoded strings referencing attached files via `attach://field_name`.

## Storage

localStorage keys: `botToken`, `userId`, `botUsername`, `createdPacks` (JSON array of `Pack` objects with `shortName`, `title`, `type`, `placeholderFileUniqueId?`).

## Error Handling

Prefer inline messages for Telegram API errors (bad token, pack name taken, file too large, etc.). Use a modal only when there is no space for inline display or the error blocks all further interaction.
