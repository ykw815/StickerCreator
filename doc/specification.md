Project Overview: Telegram Sticker Creator
=========================================

A 100% client-side Single Page Application (SPA) for creating and managing Telegram sticker packs (Static & Video). The app allows users to provide their own Telegram Bot Token to act as a personal "Sticker Creator" backend.

Core Constraints & Architecture
-------------------------------

*   **Environment:** Fully client-side (SPA).
    
*   **Stack:** Vite + React + Tailwind CSS + shadcn/ui + Lucide Icons.
    
*   **Storage:** localStorage for botToken, userId, and createdPacks.
    
*   **Media Processing:** ffmpeg.wasm for video/gif transcoding.
    
*   **Cross-Origin Headers (Critical):** The site must be served with:
    
    *   Cross-Origin-Embedder-Policy: require-corp
        
    *   Cross-Origin-Opener-Policy: same-origin
        

Application Structure (3 Tabs - shadcn/ui Tabs)
-----------------------------------------------

### Guard: Missing Credentials

If the user navigates to Tab 1 or Tab 2 without a Bot Token and User ID configured, show an inline error prompt directing them to Tab 3 to enter their credentials before proceeding.

### Tab 1: Create Sticker

**1\. Source Selection:**

*   File Upload (Input) or Screen Capture (getDisplayMedia).
    
*   Safety Limit: Auto-stop screen recording at **60 seconds**.
    

**2\. Editing UI:**

*   1:1 Aspect Ratio Crop Mask.
    
*   Trim Slider (video only): Max duration **3.0 seconds**. Static images show crop mask only — no trim slider.
    

**3\. Transcoding (FFmpeg.wasm):**

*   Static: Resize to 512x512 PNG.
    
*   Video: WebM (VP9), no audio, 30fps, 512x512.
    
*   Optimization: Target file size < 256 KB using -crf 32 -b:v 0. If output exceeds 256 KB, show an inline warning to the user (no automatic re-encode).
    
*   No loading progress indicator needed for now (fast local network assumed).
    

**4\. Review & Publishing:**

*   **Preview:** Show processed WebM/PNG before upload.
    
*   **Emoji:** Default 🌟. User can change it before publishing.
    
*   **Pack selection:** User chooses to add to an existing pack or create a new one.
    
    *   When adding to an existing pack, any pack is selectable; packs can mix static and video stickers. A full pack (120 stickers, including the hidden placeholder) shows an inline error.
        
*   **Action:** Call addStickerToSet (existing pack) or createNewStickerSet then addStickerToSet (new pack) via Telegram Bot API.
    
*   **On success:** Switch to Tab 2 (Pack Management) and open/highlight the pack the sticker was added to.
    

*   **Batch upload:** Dropping or choosing several files adds them all to one pack without cropping. Takes JPG/PNG/WebP images, and GIF/WebP/WebM animations of up to 3 seconds; anything else is skipped with a warning. Emoji can be set for all or per file; failed uploads can be retried.
    

### Tab 2: Pack Management

*   **Empty state:** Show a "No packs yet" message with a CTA to create a new pack.
    
*   **Dashboard:** List packs from localStorage. Packs can be reordered by drag and drop and the order is saved; new packs go on top.
    
*   **Import:** Manual entry for existing pack short-names.
    
*   **Create New Pack:** User provides both a display title and a short name (alphanumeric + underscores; final Telegram name will be [short_name]_by_[bot_username]).
    
*   **Editor:**
    
    *   Reorder stickers (Drag & Drop).
        
    *   Delete stickers (deleteStickerFromSet).
        
    *   Edit Pack Title (setStickerSetTitle).
        
    *   Edit sticker emoji per sticker.
        
    *   Select stickers and copy or move them to another pack.
        
    *   Offer to update the hidden placeholder when the pack does not have the current image.
        
    *   Show the sticker count against the pack limit.
        
    *   Warn when the pack contains unsupported TGS stickers; their tiles are left empty.
        

### Tab 3: Settings

*   **Configuration:** Input fields for Bot Token and Telegram User ID.
    
*   **Verification:** "Verify Bot" button calling getMe to display bot username.
    

Error Handling
--------------

*   Prefer inline messages for API errors (bad token, pack name taken, file too large, etc.).
    
*   Use a modal only when there is insufficient space to display inline or when the error blocks all further interaction.
    

Technical Implementation Details
---------------------------------

### FFmpeg Command Template (Video)
`ffmpeg -i input.mp4 -t 3 -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(512-iw)/2:(512-ih)/2" -c:v libvpx-vp9 -pix_fmt yuva420p -an -r 30 -crf 32 -b:v 0 output.webm`

### Telegram API Methods

*   createNewStickerSet: Name format \[name\]\_by\_\[bot\_username\]. Requires sticker_type: "regular" for all packs.
    
*   addStickerToSet: Use FormData with webm\_sticker (video) or png\_sticker (static).
    
*   deleteStickerFromSet / setStickerPositionInSet / setStickerSetTitle.
