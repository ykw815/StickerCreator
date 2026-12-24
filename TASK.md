# TASK.md

Implementation progress for StickerStudio. Update checkboxes as each task is completed.

## Phase 1 — Project Scaffold
- [x] Init Vite + React + TypeScript project
- [x] Configure Tailwind CSS
- [x] Install & configure shadcn/ui (Tabs, Button, Input, Dialog components)
- [x] Install dependencies: `lucide-react`, `@ffmpeg/ffmpeg`, `@ffmpeg/util`
- [x] Configure `vite.config.ts` with COEP/COOP headers for dev server
- [x] Set up 3-tab shell layout (Create Sticker / Pack Management / Settings)

## Phase 2 — Storage & API Layer
- [x] localStorage service: `botToken`, `userId`, `createdPacks`
- [x] Telegram API client: `getMe`, `createNewStickerSet`, `addStickerToSet`, `deleteStickerFromSet`, `setStickerPositionInSet`, `setStickerSetTitle`
- [x] Credentials guard component (shown on Tab 1 & 2 when token/userId missing)

## Phase 3 — Settings Tab
- [x] Bot Token & User ID input fields with persistence
- [x] Verify Bot button → call `getMe` → display bot username inline

## Phase 4 — Create Sticker Tab: Input & Editing
- [x] File upload source (image & video)
- [x] Screen capture source (`getDisplayMedia`) with 60 s auto-stop
- [x] 1:1 crop mask overlay UI
- [x] Trim slider (video only, max 3.0 s)

## Phase 5 — Create Sticker Tab: Transcoding
- [x] ffmpeg.wasm initialisation
- [x] Static transcoding pipeline: crop → PNG 512×512
- [x] Video transcoding pipeline: crop + trim → WebM VP9 512×512 30fps no audio
- [x] Post-transcode 256 KB size check with inline warning

## Phase 6 — Create Sticker Tab: Publish Flow
- [x] Preview screen (show processed WebM/PNG)
- [x] Emoji input defaulting to 🌟
- [x] Pack selector: list existing packs filtered by sticker type
- [x] "Create new pack" inline form (title, short name, type auto-set)
- [x] Publish: `addStickerToSet` or `createNewStickerSet` + `addStickerToSet`
- [x] On success: switch to Pack Management tab and highlight the target pack

## Phase 7 — Pack Management Tab
- [x] Empty state with "Create new pack" CTA
- [x] Pack list dashboard with Static/Video type badge
- [x] Import pack by short-name
- [x] Create new pack form (title, short name, type selector)
- [x] Pack editor: sticker grid view
- [x] Pack editor: drag-and-drop reorder (`setStickerPositionInSet`)
- [x] Pack editor: delete sticker (`deleteStickerFromSet`)
- [x] Pack editor: rename pack title (`setStickerSetTitle`)
- [x] Pack editor: edit emoji per sticker

## Phase 8 — Polish
- [ ] Inline error messages for all Telegram API error cases
- [ ] Modal fallback for errors with no inline space
- [ ] Responsive layout check

## Phase 9 — Mixed-Format Packs (Bot API 7.2)
- [x] Allow adding static and video stickers to the same pack; drop `Pack.type`
- [x] Remove the type selector, type badges and `placeholder.webm`
- [x] Show sticker count and block publishing to a full pack (120 incl. placeholder)
- [x] Warn about unsupported TGS stickers in a pack; leave their tiles empty
- [x] Fix pack list order flipping on every save
- [x] Confirm adding a video to an existing static pack against the live API

## Phase 10 — Batch Upload and Copy / Move
- [x] Batch upload of JPG/PNG/WebP images to one pack, without cropping
- [x] Copy or move selected stickers to another pack
- [x] Wait and retry when Telegram rate-limits a request
- [x] Confirm one copy and one move against the live API

## Phase 11 — Placeholder Updates
- [x] Detect packs without the current placeholder image and offer to update it
- [x] Confirm one placeholder update against the live API

## Phase 12 — Pack Order
- [x] Drag to reorder packs in the list and save the order; new packs on top

## Phase 13 — Favicon
- [x] Add an SVG favicon

## Phase 14 — Animated WebP
- [x] Convert animated WebPs to video stickers instead of uploading the first frame
- [x] Skip animated WebPs in batch upload
- [x] Fix short GIFs sometimes converting to a single frame
- [x] Keep transparency in video stickers (replaces webm-muxer with Mediabunny)
- [x] Keep the clip's length and speed when the browser is slow during transcoding

## Phase 15 — Animations in Batch Upload
- [x] Accept GIF, animated WebP and WebM up to 3 s in batch upload, uncropped
- [x] Skip longer animations with a warning
- [ ] Confirm one batch with animations against the live API
