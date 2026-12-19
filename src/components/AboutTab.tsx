export function AboutTab() {
  return (
    <div className="space-y-6 max-w-sm">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Sticker Creator</h1>
        <p className="mt-1 text-sm text-muted-foreground">by YKW-Welkin (2026)</p>
      </div>

      <p className="text-sm text-muted-foreground leading-relaxed">
        A browser-based tool for creating and managing Telegram sticker packs.
        Supports static PNG stickers and animated WebM video stickers, mixed freely in the same pack.
        Crop, trim, and transcode media entirely in your browser — no files are
        uploaded to any server outside of Telegram.
      </p>

      <div className="space-y-1.5 text-sm">
        <p className="font-medium">How it works</p>
        <ul className="list-disc list-inside space-y-1 text-muted-foreground">
          <li>Bring your own Telegram bot token via @BotFather</li>
          <li>Upload an image or record your screen to create a sticker</li>
          <li>Drop several images at once to add them all to a pack</li>
          <li>Publish directly to a new or existing sticker pack</li>
          <li>Manage packs — reorder, rename, delete, or copy and move stickers between packs</li>
        </ul>
      </div>

      <p className="text-xs text-muted-foreground">
        Your bot token and user ID are stored locally in your browser and never leave your device.
      </p>
    </div>
  )
}
