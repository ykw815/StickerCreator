import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PackPicker, type PackTarget } from './PackPicker'
import { addPack, getPacks } from '@/lib/storage'
import { addStickerToSet, MAX_STICKERS_PER_SET } from '@/lib/telegram'
import { createPackWithPlaceholder, isPlaceholderEmoji, movePlaceholderToLast } from '@/lib/placeholder'
import { assertPackHasRoom, ensureBotUsername } from '@/lib/packs'
import { convertWholeImage } from '@/lib/transcode'
import { titleToShortName, trimShortName } from '@/lib/utils'
import type { Pack } from '@/types'
import { AlertCircle, ArrowLeft, Check, Loader2, Upload, X } from 'lucide-react'

interface Item {
  id: number
  file: File
  emoji: string
  status: 'waiting' | 'uploading' | 'done' | 'failed'
  error?: string
}

interface Props {
  files: File[]
  skippedCount: number
  token: string
  userId: string
  onBack: () => void
  onDone: (packShortName: string) => void
}

function ImagePreview({ file }: { file: File }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => { URL.revokeObjectURL(u) }
  }, [file])
  return url ? <img src={url} alt={file.name} className="absolute inset-0 h-full w-full object-contain" /> : null
}

export function BatchUpload({ files, skippedCount, token, userId, onBack, onDone }: Props) {
  const [items, setItems] = useState<Item[]>(() =>
    files.map((file, id) => ({ id, file, emoji: '🌟', status: 'waiting' })))
  const [sharedEmoji, setSharedEmoji] = useState('🌟')
  const [packTarget, setPackTarget] = useState<PackTarget>(() => getPacks().length > 0 ? 'existing' : 'new')
  const [selectedPack, setSelectedPack] = useState(() => getPacks()[0]?.shortName ?? '')
  const [newPackTitle, setNewPackTitle] = useState('')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')

  // Leaving the Create tab unmounts this; the upload finishes but must not pull the user to another tab
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const pending = items.filter(i => i.status !== 'done')
  const doneCount = items.length - pending.length
  const failedCount = items.filter(i => i.status === 'failed').length
  const started = uploading || doneCount > 0

  function patch(id: number, changes: Partial<Item>) {
    setItems(list => list.map(i => i.id === id ? { ...i, ...changes } : i))
  }

  function applySharedEmoji(value: string) {
    setSharedEmoji(value)
    setItems(list => list.map(i => i.status === 'done' ? i : { ...i, emoji: value }))
  }

  /** Returns the pack to upload to, creating it first if the user asked for a new one. */
  async function resolvePack(): Promise<Pack> {
    const uname = await ensureBotUsername(token)
    if (packTarget === 'existing') {
      const pack = getPacks().find(p => p.shortName === selectedPack)
      if (!pack) throw new Error('Pack not found')
      await assertPackHasRoom(token, `${pack.shortName}_by_${uname}`, pack.title, pending.length)
      return pack
    }
    const title = newPackTitle.trim()
    if (!title) throw new Error('Pack title is required')
    const usable = MAX_STICKERS_PER_SET - 1 // the placeholder takes one slot
    if (pending.length > usable) throw new Error(`A pack can hold ${usable} stickers. Remove ${pending.length - usable} first.`)
    const shortName = trimShortName(titleToShortName(title), uname)
    const { placeholderFileUniqueId, placeholderHash } = await createPackWithPlaceholder(token, userId, shortName, title)
    const pack: Pack = { shortName, title, placeholderFileUniqueId, placeholderHash }
    addPack(pack)
    // The pack now exists, so a retry must add to it rather than create it again
    setPackTarget('existing')
    setSelectedPack(shortName)
    return pack
  }

  async function handleUpload() {
    if (pending.some(i => !i.emoji.trim())) { setError('Every sticker needs an emoji.'); return }
    if (pending.some(i => isPlaceholderEmoji(i.emoji))) { setError('™️ is reserved — please choose another emoji.'); return }
    setError('')
    setUploading(true)
    let failed = 0
    try {
      const pack = await resolvePack()
      const fullName = `${pack.shortName}_by_${await ensureBotUsername(token)}`
      for (const item of pending) {
        patch(item.id, { status: 'uploading', error: undefined })
        try {
          const blob = await convertWholeImage(item.file)
          await addStickerToSet(token, userId, fullName, blob, item.emoji, 'static')
          patch(item.id, { status: 'done' })
        } catch (e) {
          failed++
          patch(item.id, { status: 'failed', error: e instanceof Error ? e.message : String(e) })
        }
      }
      if (pack.placeholderFileUniqueId && failed < pending.length) {
        await movePlaceholderToLast(token, fullName, pack.placeholderFileUniqueId)
      }
      if (failed === 0 && mounted.current) onDone(pack.shortName)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={onBack} disabled={uploading}>
          <ArrowLeft className="h-4 w-4 mr-1" />Back
        </Button>
        <span className="text-xs text-muted-foreground">{items.length} {items.length === 1 ? 'image' : 'images'}</span>
      </div>

      {skippedCount > 0 && (
        <p className="flex items-start gap-2 text-sm text-amber-600">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          {skippedCount} {skippedCount === 1 ? 'file was' : 'files were'} skipped. Batch upload only takes still JPG, PNG and WebP images; add animations and videos one at a time.
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="batch-emoji">Emoji for all</Label>
        <Input
          id="batch-emoji"
          value={sharedEmoji}
          onChange={e => applySharedEmoji(e.target.value)}
          className="w-20 text-center text-lg"
          maxLength={2}
          disabled={uploading}
        />
        <p className="text-xs text-muted-foreground">Or set one on each image below.</p>
      </div>

      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {items.map(item => (
          <div key={item.id} className="space-y-1">
            <div
              className={`relative aspect-square overflow-hidden rounded-lg border bg-muted ${item.status === 'failed' ? 'border-destructive' : ''}`}
            >
              <ImagePreview file={item.file} />
              {item.status === 'uploading' && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              )}
              {item.status === 'done' && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                  <Check className="h-6 w-6 text-green-500" aria-label="Uploaded" />
                </div>
              )}
              {!uploading && item.status !== 'done' && (
                <button
                  className="absolute right-1 top-1 rounded-full bg-background/80 p-1 hover:text-destructive"
                  onClick={() => setItems(list => list.filter(i => i.id !== item.id))}
                  aria-label={`Remove ${item.file.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <Input
              value={item.emoji}
              onChange={e => patch(item.id, { emoji: e.target.value })}
              className="h-8 text-center"
              maxLength={2}
              disabled={uploading || item.status === 'done'}
              aria-label={`Emoji for ${item.file.name}`}
            />
            {item.error && <p className="text-xs text-destructive break-words">{item.error}</p>}
          </div>
        ))}
      </div>

      <PackPicker
        target={packTarget}
        onTargetChange={setPackTarget}
        selectedPack={selectedPack}
        onSelectedPackChange={setSelectedPack}
        newPackTitle={newPackTitle}
        onNewPackTitleChange={setNewPackTitle}
        disabled={started}
      />

      {error && (
        <p className="flex items-center gap-2 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>
      )}
      {!uploading && failedCount > 0 && (
        <p className="text-sm text-muted-foreground">{doneCount} uploaded, {failedCount} failed.</p>
      )}

      {(uploading || pending.length > 0) && (
        <Button onClick={handleUpload} disabled={uploading} className="w-full">
          {uploading
            ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Uploading… {doneCount} / {items.length}</>
            : <><Upload className="mr-2 h-4 w-4" />{failedCount > 0 ? 'Retry' : 'Upload'} {pending.length} {pending.length === 1 ? 'sticker' : 'stickers'}</>
          }
        </Button>
      )}
      {uploading && (
        <p className="text-center text-xs text-muted-foreground">Stay on this tab to see the result.</p>
      )}
      {!uploading && doneCount > 0 && (
        <Button variant="outline" className="w-full" onClick={() => onDone(selectedPack)}>Open pack</Button>
      )}
    </div>
  )
}
