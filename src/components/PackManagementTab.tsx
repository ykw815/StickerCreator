import { useState, useEffect, useRef, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CredentialsGuard } from './CredentialsGuard'
import { getPacks, addPack, savePackOrder, removePack, updatePack, getBotToken, getUserId, getBotUsername, setBotUsername } from '@/lib/storage'
import {
  getMe, getStickerSet, deleteStickerFromSet, setStickerPositionInSet,
  setStickerSetTitle, setStickerEmojiList, getFileURL, MAX_STICKERS_PER_SET,
} from '@/lib/telegram'
import { createPackWithPlaceholder, getCurrentPlaceholder, isPlaceholderEmoji, PLACEHOLDER_URL, updatePlaceholder } from '@/lib/placeholder'
import { transferStickers } from '@/lib/packs'
import type { Pack, TelegramStickerSet, TelegramSticker } from '@/types'
import { titleToShortName, trimShortName } from '@/lib/utils'
import { ArrowLeft, Plus, Download, Loader2, AlertCircle, GripVertical, Trash2, Pencil, X, Check, PackageOpen, ExternalLink, Copy, FolderInput } from 'lucide-react'

interface Props {
  highlightPack: string | null
  onHighlightConsumed: () => void
  onGoToSettings: () => void
  onGoToCreate: () => void
}

/* ── Sticker thumbnail ── */
function StickerThumb({ sticker, token }: { sticker: TelegramSticker; token: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (sticker.is_animated) return
    let cancelled = false
    getFileURL(token, sticker.file_id).then(u => { if (!cancelled) setUrl(u) }).catch(() => {})
    return () => { cancelled = true }
  }, [token, sticker.file_id, sticker.is_animated])

  // TGS can't be rendered here: leave the tile empty (PackEditor shows a warning)
  if (sticker.is_animated) return null
  if (!url) return <div className="absolute inset-0 bg-muted animate-pulse" />
  if (sticker.is_video) {
    return <video src={url} className="absolute inset-0 w-full h-full object-contain" autoPlay muted loop playsInline />
  }
  return <img src={url} className="absolute inset-0 w-full h-full object-contain" alt={sticker.emoji ?? ''} />
}

/* ── Pack editor ── */
function PackEditor({ pack, token, userId, onBack, onPackDeleted, onGoToCreate }: {
  pack: Pack
  token: string
  userId: string
  onBack: () => void
  onPackDeleted: (shortName: string) => void
  onGoToCreate: () => void
}) {
  const [stickerSet, setStickerSet] = useState<TelegramStickerSet | null>(null)
  const [stickers, setStickers] = useState<TelegramSticker[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(pack.title)
  const [editingEmoji, setEditingEmoji] = useState<string | null>(null) // file_unique_id
  const [emojiDraft, setEmojiDraft] = useState('')
  const [actionError, setActionError] = useState('')
  const dragUid = useRef<string | null>(null)
  const dragPreviewRef = useRef<TelegramSticker[] | null>(null)
  const [dragPreview, setDragPreview] = useState<TelegramSticker[] | null>(null)
  const [busyFileId, setBusyFileId] = useState<string | null>(null)
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false)
  const gridRef = useRef<HTMLDivElement>(null)

  const [placeholderId, setPlaceholderId] = useState(pack.placeholderFileUniqueId)
  const [placeholderHash, setPlaceholderHash] = useState(pack.placeholderHash)
  const [currentHash, setCurrentHash] = useState<string | null>(null)
  const [updatingPlaceholder, setUpdatingPlaceholder] = useState(false)

  // If this fails the check is skipped; the pack stays fully usable
  useEffect(() => {
    let cancelled = false
    getCurrentPlaceholder().then(p => { if (!cancelled) setCurrentHash(p.hash) }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  // Select mode: copy or move stickers to another pack
  const [otherPacks] = useState(() => getPacks().filter(p => p.shortName !== pack.shortName))
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<string[]>([]) // file_unique_ids
  const [targetPack, setTargetPack] = useState(otherPacks[0]?.shortName ?? '')
  const [transfer, setTransfer] = useState<{ move: boolean; done: number; total: number } | null>(null)
  const [transferResult, setTransferResult] = useState<{ summary: string; notes: string[] } | null>(null)
  const handleDragEnterRef = useRef<(toIndex: number) => void>(() => {})

  // Placeholder is hidden from UI; its Telegram position may be 0 (legacy) or last (new behaviour)
  const placeholder = placeholderId ? stickers.find(s => s.file_unique_id === placeholderId) : undefined
  const placeholderOutdated = Boolean(placeholder && currentHash && placeholderHash !== currentHash)
  const visibleStickers = stickers.filter(s => s !== placeholder)
  const hasUnsupported = visibleStickers.some(s => s.is_animated)
  // The placeholder, when present, takes one of the pack's slots
  const capacity = MAX_STICKERS_PER_SET - (stickers.length - visibleStickers.length)
  const placeholderAtStart = Boolean(placeholder && stickers[0] === placeholder)
  const placeholderOffset = placeholderAtStart ? 1 : 0

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      let uname = getBotUsername()
      if (!uname) {
        const me = await getMe(token)
        uname = me.username ?? me.first_name
        setBotUsername(uname)
      }
      const name = `${pack.shortName}_by_${uname}`
      const set = await getStickerSet(token, name)
      // The stored id goes stale if the placeholder was replaced elsewhere; fall back to its reserved emoji
      if (!set.stickers.some(s => s.file_unique_id === pack.placeholderFileUniqueId)) {
        const found = set.stickers.find(s => isPlaceholderEmoji(s.emoji))
        if (found) {
          updatePack(pack.shortName, { placeholderFileUniqueId: found.file_unique_id, placeholderHash: undefined })
          setPlaceholderId(found.file_unique_id)
          setPlaceholderHash(undefined)
        }
      }
      setStickerSet(set)
      setStickers(set.stickers)
      setTitleDraft(set.title)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to load pack'
      setError(msg.includes('STICKERSET_INVALID')
        ? 'Pack not found on Telegram — it may have been deleted.'
        : msg
      )
    } finally {
      setLoading(false)
    }
  }, [token, pack.shortName, pack.placeholderFileUniqueId])

  useEffect(() => { void load() }, [load])

  const fullName = (() => {
    const uname = getBotUsername()
    return uname ? `${pack.shortName}_by_${uname}` : pack.shortName
  })()

  async function handleRenameTitle() {
    if (!titleDraft.trim() || titleDraft === stickerSet?.title) { setEditingTitle(false); return }
    setActionError('')
    try {
      await setStickerSetTitle(token, fullName, titleDraft.trim())
      updatePack(pack.shortName, { title: titleDraft.trim() })
      setStickerSet(s => s ? { ...s, title: titleDraft.trim() } : s)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to rename')
    }
    setEditingTitle(false)
  }

  async function handleDeleteSticker(fileId: string) {
    setActionError('')
    setBusyFileId(fileId)
    try {
      await deleteStickerFromSet(token, fileId)
      setStickers(s => s.filter(x => x.file_id !== fileId))
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to delete')
    } finally {
      setBusyFileId(null)
    }
  }

  async function handleEmojiSave(fileId: string) {
    if (!emojiDraft) return
    if (isPlaceholderEmoji(emojiDraft)) { setActionError('That emoji is reserved — please choose another.'); return }
    setActionError('')
    setBusyFileId(fileId)
    try {
      await setStickerEmojiList(token, fileId, [emojiDraft])
      setStickers(s => s.map(x => x.file_id === fileId ? { ...x, emoji: emojiDraft } : x))
      setEditingEmoji(null)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to update emoji')
    } finally {
      setBusyFileId(null)
    }
  }

  function handleDragStart(uid: string) {
    dragUid.current = uid
    const initial = [...visibleStickers]
    dragPreviewRef.current = initial
    setDragPreview(initial)
  }

  function handleDragEnter(toIndex: number) {
    const uid = dragUid.current
    if (!uid) return
    const prev = dragPreviewRef.current ?? visibleStickers
    const fromIndex = prev.findIndex(s => s.file_unique_id === uid)
    if (fromIndex === -1 || fromIndex === toIndex) return
    const next = [...prev]
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved!)
    dragPreviewRef.current = next
    setDragPreview(next)
  }

  async function handleDragEnd() {
    const preview = dragPreviewRef.current
    const uid = dragUid.current
    dragUid.current = null
    dragPreviewRef.current = null
    setDragPreview(null)

    if (!preview || !uid) return
    const toIndex = preview.findIndex(s => s.file_unique_id === uid)
    const fromIndex = visibleStickers.findIndex(s => s.file_unique_id === uid)
    if (toIndex === -1 || fromIndex === toIndex) return

    const moved = preview[toIndex]!
    const newStickers = placeholder
      ? (placeholderAtStart ? [placeholder, ...preview] : [...preview, placeholder])
      : preview
    setStickers(newStickers)
    setActionError('')
    setBusyFileId(moved.file_id)
    try {
      await setStickerPositionInSet(token, moved.file_id, toIndex + placeholderOffset)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to reorder')
      setStickers(stickers)
    } finally {
      setBusyFileId(null)
    }
  }

  // Keep ref current so the non-passive touchmove listener can call it without stale closure
  handleDragEnterRef.current = handleDragEnter

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    function onTouchMove(e: TouchEvent) {
      if (!dragUid.current) return
      e.preventDefault()
      const touch = e.changedTouches[0]
      if (!touch) return
      const el = document.elementFromPoint(touch.clientX, touch.clientY)
      const card = el?.closest('[data-drag-uid]') as HTMLElement | null
      if (!card) return
      const cardUid = card.dataset.dragUid
      if (!cardUid) return
      const preview = dragPreviewRef.current
      if (!preview) return
      const idx = preview.findIndex(s => s.file_unique_id === cardUid)
      if (idx !== -1) handleDragEnterRef.current(idx)
    }
    grid.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => grid.removeEventListener('touchmove', onTouchMove)
  }, [])

  async function handleUpdatePlaceholder() {
    if (!placeholder) return
    setActionError('')
    setUpdatingPlaceholder(true)
    try {
      const { set, ...stored } = await updatePlaceholder(token, userId, fullName, placeholder.file_id)
      updatePack(pack.shortName, stored)
      setPlaceholderId(stored.placeholderFileUniqueId)
      setPlaceholderHash(stored.placeholderHash)
      setStickers(set.stickers)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to update the placeholder')
    } finally {
      setUpdatingPlaceholder(false)
    }
  }

  function handlePlaceholderMatches() {
    if (!currentHash) return
    updatePack(pack.shortName, { placeholderHash: currentHash })
    setPlaceholderHash(currentHash)
  }

  function stopSelecting() {
    setSelecting(false)
    setSelected([])
  }

  async function handleTransfer(move: boolean) {
    const target = otherPacks.find(p => p.shortName === targetPack)
    const chosen = visibleStickers.filter(s => selected.includes(s.file_unique_id))
    if (!target || chosen.length === 0) return
    setActionError('')
    setTransferResult(null)
    setTransfer({ move, done: 0, total: chosen.length })
    try {
      const { copied, removed, notes } = await transferStickers({
        token, userId, target, stickers: chosen, move,
        onProgress: done => setTransfer({ move, done, total: chosen.length }),
      })
      setStickers(list => list.filter(s => !removed.includes(s.file_id)))
      const moved = move && removed.length > 0
      const count = moved ? removed.length : copied.length
      setTransferResult({
        summary: `${moved ? 'Moved' : 'Copied'} ${count} ${count === 1 ? 'sticker' : 'stickers'} to "${target.title}".`,
        notes,
      })
      stopSelecting()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Transfer failed')
    } finally {
      setTransfer(null)
    }
  }

  function handleRemovePack() {
    removePack(pack.shortName)
    onPackDeleted(pack.shortName)
  }

  if (loading) return (
    <div className="flex flex-col items-center gap-3 py-10">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
      <p className="text-sm text-muted-foreground">Loading pack…</p>
    </div>
  )

  if (error) return (
    <div className="space-y-3">
      <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="h-4 w-4 mr-1" />Back</Button>
      <p className="flex items-center gap-2 text-sm text-destructive"><AlertCircle className="h-4 w-4" />{error}</p>
      <Button variant="outline" size="sm" onClick={handleRemovePack}>Remove from list</Button>
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={onBack} disabled={transfer !== null}><ArrowLeft className="h-4 w-4 mr-1" />Back</Button>
        <span className={`text-xs ${visibleStickers.length >= capacity ? 'text-amber-600' : 'text-muted-foreground'}`}>
          {visibleStickers.length} / {capacity} stickers{visibleStickers.length >= capacity && ' (full)'}
        </span>
      </div>

      {/* Title row */}
      <div className="flex items-center gap-1">
        {editingTitle ? (
          <>
            <Input value={titleDraft} onChange={e => setTitleDraft(e.target.value)} className="h-8 text-base font-semibold" />
            <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={handleRenameTitle}><Check className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={() => { setEditingTitle(false); setTitleDraft(stickerSet?.title ?? pack.title) }}><X className="h-4 w-4" /></Button>
          </>
        ) : (
          <>
            <h2 className="text-base font-semibold flex-1 min-w-0 truncate">{stickerSet?.title ?? pack.title}</h2>
            <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" onClick={() => setEditingTitle(true)}><Pencil className="h-3.5 w-3.5" /></Button>
            <a href={`https://t.me/addstickers/${fullName}`} target="_blank" rel="noopener noreferrer">
              <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title="Add to Telegram"><ExternalLink className="h-3.5 w-3.5" /></Button>
            </a>
            <Button
              size="icon" variant="ghost"
              className="h-7 w-7 shrink-0 text-destructive hover:text-destructive hover:bg-destructive/10"
              title="Remove from list"
              onClick={() => setShowRemoveConfirm(v => !v)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
      </div>

      {/* Remove-from-list confirm */}
      {showRemoveConfirm && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 space-y-2">
          <p className="text-sm text-muted-foreground">
            This only removes the pack from this list — it stays in Telegram and can be re-imported anytime.
          </p>
          <div className="flex gap-2">
            <Button variant="destructive" size="sm" onClick={handleRemovePack}>Remove from list</Button>
            <Button variant="outline" size="sm" onClick={() => setShowRemoveConfirm(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {actionError && (
        <p className="flex items-center gap-2 text-sm text-destructive"><AlertCircle className="h-4 w-4" />{actionError}</p>
      )}

      {hasUnsupported && (
        <p className="flex items-start gap-2 text-sm text-amber-600">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          This pack contains animated (TGS) stickers, which this app doesn't support. They appear as empty tiles here but still work in Telegram.
        </p>
      )}

      {transferResult && (
        <div className="space-y-1 rounded-lg border p-3 text-sm" role="status">
          <p className="flex items-center gap-2"><Check className="h-4 w-4 shrink-0 text-green-500" />{transferResult.summary}</p>
          {transferResult.notes.map(n => <p key={n} className="text-amber-600">{n}</p>)}
        </div>
      )}

      {/* Placeholder check */}
      {placeholderOutdated && placeholder && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
          {[
            { label: 'In this pack', image: <StickerThumb sticker={placeholder} token={token} /> },
            { label: 'Current', image: <img src={PLACEHOLDER_URL} alt="" className="absolute inset-0 h-full w-full object-contain" /> },
          ].map(({ label, image }) => (
            <div key={label} className="space-y-1 text-center">
              <div className="relative h-20 w-20 overflow-hidden rounded-md bg-muted">{image}</div>
              <p className="text-xs text-muted-foreground">{label}</p>
            </div>
          ))}
          <div className="min-w-48 flex-1 space-y-2">
            <p className="text-sm">
              {placeholderHash
                ? 'This pack uses an older placeholder image.'
                : 'This pack may use an older placeholder image. Compare the two to check.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={handleUpdatePlaceholder} disabled={updatingPlaceholder || transfer !== null}>
                {updatingPlaceholder && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Update placeholder
              </Button>
              {!placeholderHash && (
                <Button size="sm" variant="outline" onClick={handlePlaceholderMatches} disabled={updatingPlaceholder}>They match</Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Copy / move to another pack */}
      {selecting && (
        <div className="space-y-3 rounded-lg border p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">{selected.length} selected</p>
            <div className="flex gap-1">
              <Button
                size="sm" variant="ghost" disabled={transfer !== null}
                onClick={() => setSelected(visibleStickers.filter(s => !s.is_animated).map(s => s.file_unique_id))}
              >Select all</Button>
              <Button size="sm" variant="ghost" disabled={transfer !== null} onClick={stopSelecting}>Cancel</Button>
            </div>
          </div>
          {otherPacks.length === 0 ? (
            <p className="text-sm text-muted-foreground">There is no other pack in your list. Create or import one first.</p>
          ) : (
            <>
              <select
                aria-label="Target pack"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={targetPack}
                disabled={transfer !== null}
                onChange={e => setTargetPack(e.target.value)}
              >
                {otherPacks.map(p => <option key={p.shortName} value={p.shortName}>{p.title}</option>)}
              </select>
              <div className="flex items-center gap-2">
                <Button size="sm" disabled={selected.length === 0 || transfer !== null} onClick={() => handleTransfer(false)}>
                  <Copy className="mr-1 h-4 w-4" />Copy
                </Button>
                <Button size="sm" variant="outline" disabled={selected.length === 0 || transfer !== null} onClick={() => handleTransfer(true)}>
                  <FolderInput className="mr-1 h-4 w-4" />Move
                </Button>
                {transfer && (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {transfer.move ? 'Moving' : 'Copying'}… {transfer.done} / {transfer.total}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Sticker grid */}
      {visibleStickers.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border-2 border-dashed py-10 text-center">
          <p className="font-medium">No stickers yet</p>
          <p className="text-sm text-muted-foreground">Create a sticker and add it to this pack.</p>
          <Button size="sm" onClick={onGoToCreate}><Plus className="mr-2 h-4 w-4" />Create Sticker</Button>
        </div>
      ) : (
        <div className="space-y-2">
          {!selecting && (
            <div className="flex items-center justify-between">
              <Button size="sm" variant="outline" onClick={() => { setSelecting(true); setEditingEmoji(null); setTransferResult(null) }}>
                Select
              </Button>
              {visibleStickers.length > 1 && <p className="text-xs text-muted-foreground">Drag to reorder</p>}
            </div>
          )}
          <div ref={gridRef} className="grid grid-cols-4 gap-1.5 sm:grid-cols-5">
            {(dragPreview ?? visibleStickers).map((s, i) => (
              <div
                key={s.file_unique_id}
                data-drag-uid={s.file_unique_id}
                draggable={!selecting}
                onDragStart={() => handleDragStart(s.file_unique_id)}
                onDragEnter={() => handleDragEnter(i)}
                onDragEnd={handleDragEnd}
                onDragOver={e => e.preventDefault()}
                onTouchStart={e => {
                  if (selecting || (e.target as HTMLElement).closest('button, input')) return
                  handleDragStart(s.file_unique_id)
                }}
                onTouchEnd={() => { if (dragUid.current) void handleDragEnd() }}
                className={`relative group aspect-square rounded-lg border overflow-hidden bg-muted hover:border-primary transition-colors ${selecting ? '' : 'cursor-grab active:cursor-grabbing touch-none'}`}
              >
                <StickerThumb sticker={s} token={token} />

                {selecting ? (
                  // Covers the card, so the whole tile toggles and drag/delete/emoji are out of reach
                  <button
                    className={`absolute inset-0 rounded-lg disabled:cursor-not-allowed ${selected.includes(s.file_unique_id) ? 'ring-2 ring-inset ring-primary bg-primary/15' : ''}`}
                    disabled={s.is_animated || transfer !== null}
                    aria-pressed={selected.includes(s.file_unique_id)}
                    aria-label={`Select sticker ${s.emoji ?? ''}`}
                    onClick={() => setSelected(ids => ids.includes(s.file_unique_id)
                      ? ids.filter(id => id !== s.file_unique_id)
                      : [...ids, s.file_unique_id])}
                  >
                    {selected.includes(s.file_unique_id) && (
                      <Check className="absolute left-1 top-1 h-4 w-4 rounded-full bg-primary p-0.5 text-primary-foreground" />
                    )}
                  </button>
                ) : (<>
                {/* Grip — top-left on hover, always on touch */}
                <GripVertical className="absolute top-1 left-1 h-3.5 w-3.5 text-white drop-shadow opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100" />

                {/* Delete — top-right on hover, always on touch */}
                {busyFileId === s.file_id ? (
                  <Loader2 className="absolute top-1 right-1 h-3.5 w-3.5 animate-spin text-white drop-shadow" />
                ) : (
                  <button
                    className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 text-destructive drop-shadow"
                    onClick={() => handleDeleteSticker(s.file_id)}
                    title="Delete sticker"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}

                {/* Emoji — bottom-right, always visible */}
                {editingEmoji === s.file_unique_id ? (
                  <div className="absolute bottom-1 right-1 flex items-center gap-0.5">
                    <Input
                      value={emojiDraft}
                      onChange={e => setEmojiDraft(e.target.value)}
                      className="h-6 w-10 text-center text-xs px-1"
                      maxLength={2}
                      autoFocus
                    />
                    <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0 bg-background/80" onClick={() => handleEmojiSave(s.file_id)}>
                      <Check className="h-3 w-3" />
                    </Button>
                  </div>
                ) : (
                  <button
                    className="absolute bottom-1 right-0.5 text-base leading-none drop-shadow hover:scale-110 transition-transform"
                    title="Edit emoji"
                    onClick={() => { setEditingEmoji(s.file_unique_id); setEmojiDraft(s.emoji ?? '🌟') }}
                  >
                    {s.emoji ?? '🌟'}
                  </button>
                )}
                </>)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/* ── Create pack form ── */
function CreatePackForm({ onCreated, onCancel, token, userId }: {
  onCreated: (pack: Pack) => void
  onCancel: () => void
  token: string
  userId: string
}) {
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const botUsername = getBotUsername()

  const slug = title.trim() ? titleToShortName(title.trim()) : ''
  const trimmedSlug = slug && botUsername ? trimShortName(slug, botUsername) : slug

  async function handleSubmit() {
    if (!title.trim()) { setError('Title is required'); return }
    setError('')
    setLoading(true)
    try {
      let uname = botUsername
      if (!uname) {
        const me = await getMe(token)
        uname = me.username ?? me.first_name
        setBotUsername(uname)
      }
      const shortName = trimShortName(titleToShortName(title.trim()), uname)
      const { placeholderFileUniqueId, placeholderHash } = await createPackWithPlaceholder(token, userId, shortName, title.trim())
      const pack: Pack = { shortName, title: title.trim(), placeholderFileUniqueId, placeholderHash }
      addPack(pack)
      onCreated(pack)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create pack')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <h3 className="font-medium">New Pack</h3>
      <div className="space-y-1.5">
        <Label>Title</Label>
        <Input placeholder="My Sticker Pack" value={title} onChange={e => setTitle(e.target.value)} />
        {title.length > 64 && (
          <p className="flex items-center gap-1.5 text-xs text-amber-600">
            <AlertCircle className="h-3.5 w-3.5" />
            Title must be 64 characters or fewer.
          </p>
        )}
        {trimmedSlug && (
          <p className="text-xs text-muted-foreground">
            Full name: <span className="font-mono">{trimmedSlug}_by_{botUsername ?? '…'}</span>
          </p>
        )}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button onClick={handleSubmit} disabled={loading}>
          {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create
        </Button>
        <Button variant="outline" onClick={onCancel} disabled={loading}>Cancel</Button>
      </div>
    </div>
  )
}

/* ── Import pack form ── */
function ImportPackForm({ onImported, onCancel, token }: { onImported: (pack: Pack) => void; onCancel: () => void; token: string }) {
  const [shortName, setShortName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleImport() {
    if (!shortName.trim()) return
    setLoading(true)
    setError('')
    try {
      let uname = getBotUsername()
      if (!uname) {
        const me = await getMe(token)
        uname = me.username ?? me.first_name
        setBotUsername(uname)
      }
      const fullName = shortName.includes('_by_') ? shortName : `${shortName}_by_${uname}`
      const set = await getStickerSet(token, fullName)
      const bare = fullName.replace(`_by_${uname}`, '')
      const placeholderSticker = set.stickers.find(s => isPlaceholderEmoji(s.emoji))
      const placeholderFileUniqueId = placeholderSticker?.file_unique_id
      const pack: Pack = { shortName: bare, title: set.title, placeholderFileUniqueId }
      addPack(pack)
      onImported(pack)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <h3 className="font-medium">Import Existing Pack</h3>
      <p className="text-xs text-muted-foreground">
        Use this to restore a pack after accidentally removing it from the list or after a browser data reset.
        Only packs created by your current bot and user can be imported.
      </p>
      <Input placeholder="pack_short_name" value={shortName} onChange={e => setShortName(e.target.value)} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button onClick={handleImport} disabled={loading}>
          {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Import
        </Button>
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

/* ── Main component ── */
export function PackManagementTab({ highlightPack, onHighlightConsumed, onGoToSettings, onGoToCreate }: Props) {
  const token = getBotToken()
  const userId = getUserId()
  const hasCredentials = Boolean(token && userId)

  const [packs, setPacks] = useState<Pack[]>(getPacks)
  const [selectedPack, setSelectedPack] = useState<Pack | null>(null)
  const [draggingPack, setDraggingPack] = useState<string | null>(null)
  const packListRef = useRef<HTMLDivElement>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const botUsername = getBotUsername()

  // Open pack detail directly after publish
  useEffect(() => {
    if (!highlightPack) return
    const pack = packs.find(p => p.shortName === highlightPack)
    if (pack) setSelectedPack(pack)
    onHighlightConsumed()
  }, [highlightPack, onHighlightConsumed, packs])

  if (!hasCredentials) return <CredentialsGuard onGoToSettings={onGoToSettings} />

  if (selectedPack) {
    return (
      <PackEditor
        pack={selectedPack}
        token={token}
        userId={userId}
        onBack={() => { refreshPacks(); setSelectedPack(null) }}
        onGoToCreate={onGoToCreate}
        onPackDeleted={shortName => {
          setPacks(p => p.filter(x => x.shortName !== shortName))
          setSelectedPack(null)
        }}
      />
    )
  }

  function refreshPacks() { setPacks(getPacks()) }

  function movePack(list: Pack[], shortName: string, toIndex: number): Pack[] {
    const moved = list.find(p => p.shortName === shortName)
    if (!moved) return list
    const next = list.filter(p => p !== moved)
    next.splice(toIndex, 0, moved)
    return next
  }

  // Listens on window because React moves the dragged row in the DOM, which would drop pointer capture
  function handlePackDragStart(e: React.PointerEvent, shortName: string) {
    if (e.button !== 0 || !e.isPrimary) return
    const pointerId = e.pointerId
    const original = packs
    let order = packs
    setDraggingPack(shortName)

    function onMove(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return
      const list = packListRef.current
      if (!list) return
      if (ev.clientY < 48) window.scrollBy(0, -12)
      else if (ev.clientY > window.innerHeight - 48) window.scrollBy(0, 12)
      // Rows are compared by height only, so drifting sideways does not interrupt the drag
      const toIndex = Array.from(list.children).findIndex(row => {
        const r = row.getBoundingClientRect()
        return ev.clientY >= r.top && ev.clientY <= r.bottom
      })
      if (toIndex === -1 || order[toIndex]?.shortName === shortName) return
      order = movePack(order, shortName, toIndex)
      setPacks(order)
    }
    function finish(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      setDraggingPack(null)
      if (ev.type === 'pointercancel') { setPacks(original); return }
      if (order !== original) savePackOrder(order.map(p => p.shortName))
      // Releasing over the row also fires a click, which would open the pack
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault() }
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, true))
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  function handlePackKeyDown(e: React.KeyboardEvent, shortName: string) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const toIndex = packs.findIndex(p => p.shortName === shortName) + (e.key === 'ArrowUp' ? -1 : 1)
    if (toIndex < 0 || toIndex >= packs.length) return
    const handle = e.currentTarget as HTMLElement
    const next = movePack(packs, shortName, toIndex)
    setPacks(next)
    savePackOrder(next.map(p => p.shortName))
    requestAnimationFrame(() => handle.focus()) // moving the row in the DOM can drop focus
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => { setShowCreate(true); setShowImport(false) }}>
          <Plus className="h-4 w-4 mr-1" />New Pack
        </Button>
        <Button size="sm" variant="outline" onClick={() => { setShowImport(true); setShowCreate(false) }}>
          <Download className="h-4 w-4 mr-1" />Import
        </Button>
      </div>

      {showCreate && (
        <CreatePackForm
          token={token}
          userId={userId}
          onCreated={() => { refreshPacks(); setShowCreate(false) }}
          onCancel={() => setShowCreate(false)}
        />
      )}
      {showImport && (
        <ImportPackForm
          token={token}
          onImported={pack => { refreshPacks(); setShowImport(false); setSelectedPack(pack) }}
          onCancel={() => setShowImport(false)}
        />
      )}

      {/* Pack list or empty state */}
      {packs.length === 0 && !showCreate && !showImport ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border-2 border-dashed py-14 text-center">
          <PackageOpen className="h-10 w-10 text-muted-foreground" />
          <div>
            <p className="font-medium">No packs yet</p>
            <p className="text-sm text-muted-foreground">Create a new pack or import an existing one.</p>
          </div>
          <Button onClick={() => setShowCreate(true)}><Plus className="mr-2 h-4 w-4" />Create Pack</Button>
        </div>
      ) : (
        <div ref={packListRef} className="grid gap-2">
          {packs.map(pack => (
            <div
              key={pack.shortName}
              id={`pack-${pack.shortName}`}
              className={`flex items-center justify-between rounded-lg border p-3 cursor-pointer hover:border-primary hover:bg-accent transition-colors ${draggingPack === pack.shortName ? 'border-primary bg-accent' : ''}`}
              onClick={() => setSelectedPack(pack)}
            >
              <div className="flex items-center gap-3">
                {packs.length > 1 && (
                  <button
                    className="-my-2 -ml-2 touch-none select-none p-2 text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing"
                    title="Drag to reorder"
                    aria-label={`Reorder ${pack.title}. Use the up and down arrow keys.`}
                    onPointerDown={e => handlePackDragStart(e, pack.shortName)}
                    onKeyDown={e => handlePackKeyDown(e, pack.shortName)}
                    onClick={e => e.stopPropagation()}
                  >
                    <GripVertical className="h-4 w-4" />
                  </button>
                )}
                <div>
                  <p className="font-medium text-sm">{pack.title}</p>
                  <p className="text-xs text-muted-foreground">{pack.shortName}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {botUsername && (
                  <a
                    href={`https://t.me/addstickers/${pack.shortName}_by_${botUsername}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={e => e.stopPropagation()}
                    title="Add to Telegram"
                  >
                    <ExternalLink className="h-4 w-4 text-muted-foreground hover:text-foreground transition-colors" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
