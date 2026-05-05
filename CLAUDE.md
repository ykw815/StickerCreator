# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Task Tracking

All implementation tasks are tracked in `TASK.md` with checkboxes. Mark each task `[x]` as soon as it is completed — do not batch updates.

## Project

StickerStudio is a 100% client-side SPA for creating and managing Telegram sticker packs (static & animated). Users supply their own Telegram Bot Token; all processing happens in the browser.

**Stack:** Vite + React + Tailwind CSS + shadcn/ui + Lucide Icons + ffmpeg.wasm

## Commands

Once scaffolded, standard Vite commands apply:

```bash
npm run dev      # start dev server
npm run build    # production build
npm run preview  # preview production build
npm run lint     # ESLint
```

## Critical Infrastructure

ffmpeg.wasm requires SharedArrayBuffer, which requires these HTTP headers on every response:

```
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Opener-Policy: same-origin
```

In `vite.config.ts`, set these via `server.headers` for local dev. On the nginx deployment server these headers are configured at the server level.

## Architecture

The app is a 3-tab UI (shadcn/ui `Tabs`):

### Guard — Missing credentials
If Bot Token or User ID is not set, Tab 1 and Tab 2 show an inline error directing the user to Tab 3. Never silently fail.

### Tab 1 — Create Sticker
1. **Source selection:** file upload (`<input type="file">`) or screen capture (`getDisplayMedia`). Auto-stop screen recording at 60 s.
2. **Editing UI:** 1:1 crop mask overlay. Trim slider (capped at 3.0 s) shown for video only — static images get crop only.
3. **Transcoding via ffmpeg.wasm:**
   - Static → PNG, 512×512
   - Video → WebM (VP9), 512×512, 30 fps, no audio, target <256 KB using `-crf 32 -b:v 0`. If output exceeds 256 KB, show an inline warning — no automatic re-encode.
   - FFmpeg command: `ffmpeg -i input.mp4 -t 3 -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(512-iw)/2:(512-ih)/2" -c:v libvpx-vp9 -pix_fmt yuva420p -an -r 30 -crf 32 -b:v 0 output.webm`
   - No loading progress indicator needed initially.
4. **Review & publish:** preview the processed file. Emoji defaults to 🌟, user can change it. User picks an existing pack (filtered to matching type) or creates a new one. On success, switch to Tab 2 and highlight the updated pack.

### Tab 2 — Pack Management
- **Empty state:** "No packs yet" with a CTA to create a new pack.
- **Dashboard:** list packs from localStorage; each pack shows its type (Static / Video).
- **Import:** add existing packs by short-name.
- **Create new pack:** user sets display title, short name (alphanumeric + underscores), and type (Static / Video). Final Telegram name: `[short_name]_by_[bot_username]`. Available from this tab and from the Tab 1 publish flow (type auto-set to match current sticker).
- **Editor:** drag-and-drop reorder (`setStickerPositionInSet`), delete (`deleteStickerFromSet`), rename (`setStickerSetTitle`), edit emoji per sticker.

### Tab 3 — Settings
- Input fields for Bot Token and Telegram User ID, persisted to localStorage.
- "Verify Bot" button calls `getMe` and displays the bot username.

## Telegram API Notes

- Pack name format: `[name]_by_[bot_username]`
- Key methods: `createNewStickerSet`, `addStickerToSet`, `deleteStickerFromSet`, `setStickerPositionInSet`, `setStickerSetTitle`, `getMe`
- All calls use `https://api.telegram.org/bot<token>/<method>` with `FormData` for file uploads.

## Error Handling

Prefer inline messages for Telegram API errors (bad token, pack name taken, file too large, etc.). Use a modal only when there is no space for inline display or the error blocks all further interaction.

## Storage

localStorage keys: `botToken`, `userId`, `createdPacks` (JSON array of pack short-names).
