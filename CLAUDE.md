# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Maintenance rule:** Whenever behaviour, logic, or architecture changes, update this file before closing the session.

## Task Tracking

All implementation tasks are tracked in `TASK.md` with checkboxes. Mark each task `[x]` as soon as it is completed — do not batch updates.

## Project

**Sticker Creator** is a 100% client-side SPA for creating and managing Telegram sticker packs (static & animated). Users supply their own Telegram Bot Token; all processing happens in the browser.

**Stack:** Vite + React + Tailwind CSS v4 + shadcn/ui (base-nova style, @base-ui/react primitives) + Lucide Icons + Mediabunny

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

Tailwind v4 is configured via `postcss.config.js` using `@tailwindcss/postcss` (not the Vite plugin). Theme tokens are mapped in `src/index.css` via `@theme inline { --color-* }`. Do **not** add a `tailwind.config.js`.

**Favicon:** `public/favicon.svg` is hand-written (peeling sticker with a smiley) and linked from `index.html`. Edit the SVG directly; there is no generator script. Keep it legible at 16 px.

## Architecture

The app is a 4-tab UI (shadcn/ui `Tabs`): Create · Packs · Settings · About. Max width `max-w-2xl`.

### Guard — Missing credentials
If Bot Token or User ID is not set, Tab 1 and Tab 2 show an inline error directing the user to Tab 3 (Settings). Never silently fail.

### Tab 1 — Create Sticker
1. **Source selection:** file upload (`<input type="file">`), screen capture (`getDisplayMedia`), drag-and-drop, or Ctrl+V paste. Auto-stop screen recording at 60 s. Screen Capture button is disabled on mobile (button shows "Desktop browsers only" when `getDisplayMedia` is unavailable).
   - **Firefox only:** recordings pass through `makeRecordingSeekable()` (`src/lib/webmCues.ts`), which inserts a Cues index. Firefox's `MediaRecorder` omits it, and without it Firefox often jumps to the end and fires `ended` when seeking past the last keyframe. Other browsers get the blob untouched.
2. **GIF and animated WebP handling:** both (detected by `isAnimatedImage()`, which reads the WebP header's animation flag) are converted to WebM (VP9, 25 fps, 8 Mbps) immediately on upload via `convertAnimationToVideo()` using `ImageDecoder` + `VideoEncoder`. A "Converting animation…" spinner is shown during conversion. The result is stored as the source blob and treated identically to any other video from that point on — no special-casing downstream. Transparency is kept.
3. **Editing UI:** crop mask overlay (draggable, resizable via corner handles). Arrow keys nudge the crop box 1 px; Shift+Arrow nudges 10 px. Video trim shown below the crop area as a filmstrip timeline: 10 frames extracted via sequential `video.currentTime` seeks on load; a thin-bordered box (capped at 3 s) is dragged to move the selection window; two number inputs below for precise Start and Length entry; Speed input (0.1×–10×) adjusts playback rate and caps the selectable length. `video/*` files go through the video pipeline; everything else is static.
4. **Transcoding** (`src/lib/transcode.ts`): fully client-side, no CDN WASM.
   - Static → PNG via Canvas `drawImage` + `toBlob`. Max size 512 KB.
   - Video → WebM VP9 via **WebCodecs `VideoEncoder`** (Chrome 94+ / Edge 94+) + **Mediabunny** (`createWebmEncoder()`). Chrome's VP9 CBR encoder ignores bitrate for complex content; the real size lever is frame count. Retries up to 10 times stepping fps down by 2 each attempt (30 → 12) and bitrate by 25%. Output is always 512 px on the longest side (Telegram rejects video stickers below 512 px). If all 10 attempts exceed 256 KB, the last result is returned and an amber warning is shown — the user can go back and shorten/crop tighter. UI shows attempt counter from attempt 2. Max size 256 KB. Frames are captured during playback and numbered by `video.currentTime`, so a slow browser drops frames but keeps the clip's length and speed. Transparency: browsers can't encode VP9 alpha directly, so Mediabunny (`alpha: 'keep'`) writes it as a second VP9 stream. That costs bytes, so it is only used when the source has transparency (pixel scan for GIF/WebP, `VideoFrame.format` for videos).
5. **Settings are preserved across Back:** crop area, trim start/duration, and speed are stored in `CreateStickerTab` state and passed back to `CropEditor` as `initialCrop` / `initialTrim` props when the user navigates back from the review step.
6. **Review & publish:** preview processed file, emoji (default 🌟, editable; `™️` is reserved and blocked). User picks any existing pack (packs can mix static and video stickers) or creates a new one. Before adding to an existing pack, its sticker count is checked and an inline "pack is full" error is shown at the limit. On success, switches to Tab 2 and opens the pack detail directly.

**Batch upload** (`BatchUpload.tsx`): dropping or choosing 2+ files opens a grid instead of the crop editor. No cropping or trimming.
- `sortBatchFiles()` (`src/lib/batch.ts`) accepts still JPG/PNG/WebP, plus GIF, animated WebP and WebM up to 3 s (10 ms tolerance for rounding). Longer animations and other files (including MP4) are skipped, with a separate warning for each.
- `convertWholeAnimation()` keeps the whole clip. It decodes frames with Mediabunny instead of capturing playback like `transcodeVideo()`, because `requestAnimationFrame` stops in a background tab and would freeze the clip. Same fps/bitrate retries; over 256 KB after the last one, the item fails.
- `convertWholeImage()` outputs PNG, falling back to WebP when the PNG exceeds 512 KB.
- One emoji for all, with per-file overrides. Free slots are checked before starting.
- Uploads run one at a time. Failed items stay in the grid for Retry; a new pack is saved as soon as it is created, so a retry adds to it. The placeholder is moved last once per run.
- `PackPicker.tsx` (existing / new pack) is shared with the single-sticker review step.

**New-pack publish flow:**
1. `createPackWithPlaceholder()` — creates the Telegram set with the placeholder sticker, returns `placeholderFileUniqueId`
2. `addStickerToSet()` — adds the real sticker
3. `movePlaceholderToLast()` — keeps the placeholder at the last position
4. `addPack()` — saves to localStorage with `placeholderFileUniqueId`

### Tab 2 — Pack Management
- **List view:** packs in the user's own order; new and imported packs go on top. The grip handle reorders by pointer drag (mouse and touch) or arrow keys, saved via `savePackOrder()`. The pack pickers use the same order. Empty state has a CTA to create a pack.
- **Import:** restores a pack lost from localStorage. Only works for packs created by the current bot+user. Shows explanatory text.
- **Create new pack:** calls `createPackWithPlaceholder()` immediately — the pack exists in Telegram from creation.
- **Pack detail:** compact sticker grid (4–5 cols, `aspect-square` cards, image fills card, emoji overlaid bottom-right). Title row has pencil (rename), external-link (open in Telegram), and red trash (remove from list, with inline confirm). "Drag to reorder" hint shown when >1 sticker. Empty pack shows a CTA linking to the Create tab. Delete and grip icons are always visible on touch devices (`@media(hover:none)`). Touch drag-and-drop reorder uses a non-passive `touchmove` listener + `elementFromPoint` to detect target card. A count (e.g. "37 / 119 stickers") is shown top-right.
- **Copy / move to another pack:** "Select" turns on select mode (tiles toggle; drag, delete and emoji editing are off). `transferStickers()` in `src/lib/packs.ts` adds stickers by `file_id`, with no download. A move deletes originals only after re-reading the target set and confirming separate copies (count grew, different `file_unique_id`), because `deleteStickerFromSet` takes only a file_id. Only the one emoji Telegram returns is carried over.
- **TGS stickers** are not supported and can't be selected. If a pack contains any, the detail view shows an amber warning and their tiles are left empty.

### Tab 3 — Settings
- Input fields for Bot Token (required) and Telegram User ID (required), persisted to localStorage.
- "Verify and Save" button: calls `getMe`, then probes user_id by attempting to create a dummy pack with a 1-byte blob — Telegram validates user_id before the file, so "user not found" means the user hasn't sent `/start` to the bot. No pack is actually created.
- Changing the token clears the stored `botUsername`.

### Tab 4 — About
- App name, short description, how-it-works bullets, privacy note, and author credit.

## Placeholder Sticker

Telegram does not allow creating an empty sticker set. Every new pack is initialised with a hidden placeholder sticker.

- **Emoji:** `™️` (U+2122 + VS-16) — rare enough to serve as a sentinel. `isPlaceholderEmoji()` strips VS-16 before comparing to handle Telegram dropping it. This emoji is blocked in the Create and Pack editor emoji inputs.
- **Assets:** `public/placeholder.png`, used for every new pack. Packs made by older versions may have a video placeholder; it is handled the same way.
- **Helper:** `src/lib/placeholder.ts` → `createPackWithPlaceholder()` creates the set and returns `placeholderFileUniqueId`. `movePlaceholderToLast()` repositions it after each sticker add.
- **Storage:** `Pack.placeholderFileUniqueId` and `Pack.placeholderHash` are persisted in localStorage. If the stored id is no longer in the set, the pack editor finds the placeholder by emoji and stores the new id.
- **Outdated check:** Telegram files can't be read by the browser (no CORS), so images are not compared. `placeholderHash` records a fingerprint of the `placeholder.png` the pack was given; the pack editor compares it with the shipped file. On a mismatch it shows both images and an "Update placeholder" button (`replaceStickerInSet`, keeps position). With no hash (older or imported packs) it also offers "They match", which just records the current hash.
- **Pack editor:** filtered from the visible sticker grid. `placeholderAtStart` flag handles legacy packs where placeholder was at position 0.
- **Import detection:** `set.stickers.find(s => isPlaceholderEmoji(s.emoji))` — scans all positions since `movePlaceholderToLast` places it last.

## Telegram API Notes

- Pack name format: `[name]_by_[bot_username]`
- `sticker_type: "regular"` for all packs. Format is per sticker (`InputSticker.format`), so one pack can mix static and video; there is no pack-level type (Bot API 7.2 removed `StickerSet.is_video` / `is_animated`).
- Max 120 stickers per regular set (`MAX_STICKERS_PER_SET` in `src/lib/telegram.ts`). The hidden placeholder uses one slot, so 119 are usable.
- `emoji_list: [emoji]` — pass a single emoji string as a one-element array. Do **not** spread multi-char strings; emojis with variation selectors (e.g. `™️`) are 2 code units and would split incorrectly.
- Video stickers must have longest side ≥ 512 px — Telegram rejects smaller videos.
- Key methods: `createNewStickerSet`, `addStickerToSet`, `deleteStickerFromSet`, `replaceStickerInSet`, `setStickerPositionInSet`, `setStickerSetTitle`, `setStickerEmojiList`, `getMe`, `getFile`
- All calls use `https://api.telegram.org/bot<token>/<method>` with `FormData`. `InputSticker` objects are JSON-encoded strings referencing attached files via `attach://field_name`.
- `call()` in `telegram.ts` waits and retries on rate limits (`retry_after` up to 60 s, 5 attempts).
- `InputSticker.sticker` also accepts the `file_id` of a sticker already on Telegram.
- Sticker thumbnails: use direct `<img src>` / `<video src>` — never `fetch()`, which enforces CORS (Telegram file endpoint has no CORS headers).

## Storage

localStorage keys: `botToken`, `userId`, `botUsername`, `createdPacks` (JSON array of `Pack` objects with `shortName`, `title`, `placeholderFileUniqueId?`, `placeholderHash?`). Entries saved by older versions may carry an unused `type` field.

`getPacks()` returns packs in display order (top first). Storage holds the reverse, so `addPack()` appends and the new pack shows on top; mutations in `storage.ts` must go through `readPacks()`, not `getPacks()`, or the order flips on each save.

## Error Handling

Prefer inline messages for Telegram API errors (bad token, pack name taken, file too large, etc.). Use a modal only when there is no space for inline display or the error blocks all further interaction.
