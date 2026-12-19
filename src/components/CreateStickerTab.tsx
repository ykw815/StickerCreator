import { useRef, useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CredentialsGuard } from './CredentialsGuard'
import { CropEditor } from './CropEditor'
import { getBotToken, getUserId, getBotUsername, setBotUsername, getPacks, addPack } from '@/lib/storage'
import { transcodeStatic, transcodeVideo, convertGifToVideo, VIDEO_SIZE_LIMIT, STATIC_SIZE_LIMIT, TRANSCODE_TOTAL_ATTEMPTS } from '@/lib/transcode'
import { makeRecordingSeekable } from '@/lib/webmCues'
import { addStickerToSet, getMe, getStickerSet, MAX_STICKERS_PER_SET } from '@/lib/telegram'
import { createPackWithPlaceholder, movePlaceholderToLast, isPlaceholderEmoji } from '@/lib/placeholder'
import { titleToShortName, trimShortName } from '@/lib/utils'
import type { CropParams, StickerType } from '@/types'
import { Upload, Monitor, ArrowLeft, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react'

function isVideoMime(file: File | Blob) {
  return file.type.startsWith('video/')
}

type Step = 'source' | 'converting' | 'edit' | 'processing' | 'review' | 'publishing'

interface Props {
  onPublishSuccess: (packShortName: string) => void
  onGoToSettings: () => void
}

export function CreateStickerTab({ onPublishSuccess, onGoToSettings }: Props) {
  const token = getBotToken()
  const userId = getUserId()
  const hasCredentials = Boolean(token && userId)

  const supportsScreenCapture = typeof navigator.mediaDevices?.getDisplayMedia === 'function'

  const fileInputRef = useRef<HTMLInputElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])

  const [step, setStep] = useState<Step>('source')
  const [sourceFile, setSourceFile] = useState<File | Blob | null>(null)
  const [stickerType, setStickerType] = useState<StickerType>('static')
  const [cropParams, setCropParams] = useState<CropParams | null>(null)
  const [trimStart, setTrimStart] = useState(0)
  const [trimDuration, setTrimDuration] = useState(3)
  const [trimSpeed, setTrimSpeed] = useState(1)
  const [processedBlob, setProcessedBlob] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  useEffect(() => {
    if (!processedBlob) { setPreviewUrl(''); return }
    const url = URL.createObjectURL(processedBlob)
    setPreviewUrl(url)
    return () => { URL.revokeObjectURL(url) }
  }, [processedBlob])
  const [emoji, setEmoji] = useState('🌟')
  const [packTarget, setPackTarget] = useState<'existing' | 'new'>('existing')
  const [selectedPack, setSelectedPack] = useState('')
  const [newPackTitle, setNewPackTitle] = useState('')
  const [error, setError] = useState('')
  const [sizeWarning, setSizeWarning] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [isDragOver, setIsDragOver] = useState(false)
  const [transcodeAttempt, setTranscodeAttempt] = useState(0)

  const handleFile = useCallback(async (f: File | Blob) => {
    setCropParams(null)
    setError('')
    if (f.type === 'image/gif') {
      setStep('converting')
      try {
        const webm = await convertGifToVideo(f)
        setStickerType('video')
        setSourceFile(webm)
        setStep('edit')
      } catch (e) {
        setError(e instanceof Error ? e.message : 'GIF conversion failed')
        setStep('source')
      }
      return
    }
    setStickerType(isVideoMime(f) ? 'video' : 'static')
    setSourceFile(f)
    setStep('edit')
  }, [])

  useEffect(() => {
    if (step !== 'source') return
    function onPaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile()
          if (f) { handleFile(f); break }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [step, handleFile])

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (f) handleFile(f)
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setIsDragOver(false)
    const f = e.dataTransfer.files[0]
    if (f) handleFile(f)
  }

  async function handleScreenCapture() {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 } })
      chunksRef.current = []
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
      recorderRef.current = recorder
      recorder.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data) }
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop())
        if (recordTimerRef.current) clearInterval(recordTimerRef.current)
        const recording = await makeRecordingSeekable(new Blob(chunksRef.current, { type: 'video/webm' }))
        setRecording(false)
        setRecordingSeconds(0)
        handleFile(recording)
      }
      recorder.start()
      setRecording(true)
      setRecordingSeconds(0)
      let secs = 0
      recordTimerRef.current = setInterval(() => {
        secs++
        setRecordingSeconds(secs)
        if (secs >= 60) recorder.stop()
      }, 1000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Screen capture failed')
    }
  }

  function handleStopRecording() {
    recorderRef.current?.stop()
  }

  async function handleTranscode() {
    if (!sourceFile || !cropParams) return
    setError('')
    setSizeWarning(false)
    setTranscodeAttempt(0)
    setStep('processing')
    try {
      let blob: Blob
      if (stickerType === 'video') {
        blob = await transcodeVideo(sourceFile, cropParams, trimStart, trimDuration, trimSpeed, (n) => setTranscodeAttempt(n))
      } else {
        blob = await transcodeStatic(sourceFile as File, cropParams)
      }
      const limit = stickerType === 'video' ? VIDEO_SIZE_LIMIT : STATIC_SIZE_LIMIT
      if (blob.size > limit) setSizeWarning(true)
      setProcessedBlob(blob)

      const packs = getPacks()
      if (packs.length > 0) {
        setPackTarget('existing')
        setSelectedPack(packs[0]!.shortName)
      } else {
        setPackTarget('new')
        setSelectedPack('')
      }
      setStep('review')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStep('edit')
    }
  }

  async function handlePublish() {
    if (!processedBlob) return
    if (isPlaceholderEmoji(emoji)) { setError('That emoji is reserved — please choose another.'); return }
    setError('')
    setStep('publishing')
    try {
      if (packTarget === 'new') {
        if (!newPackTitle.trim()) {
          setError('Pack title is required')
          setStep('review')
          return
        }
        let uname = getBotUsername()
        if (!uname) {
          const me = await getMe(token)
          uname = me.username ?? me.first_name
          setBotUsername(uname)
        }
        const shortName = trimShortName(titleToShortName(newPackTitle.trim()), uname)
        const { fullName, placeholderFileUniqueId } = await createPackWithPlaceholder(
          token, userId, shortName, newPackTitle.trim(),
        )
        await addStickerToSet(token, userId, fullName, processedBlob, emoji, stickerType)
        await movePlaceholderToLast(token, fullName, placeholderFileUniqueId)
        addPack({ shortName, title: newPackTitle.trim(), placeholderFileUniqueId })
        onPublishSuccess(shortName)
      } else {
        let botUsername = getBotUsername()
        if (!botUsername) {
          const me = await getMe(token)
          botUsername = me.username ?? me.first_name
          setBotUsername(botUsername)
        }
        const pack = getPacks().find(p => p.shortName === selectedPack)
        if (!pack) { setError('Pack not found'); setStep('review'); return }
        const fullName = `${pack.shortName}_by_${botUsername}`
        const set = await getStickerSet(token, fullName)
        if (set.stickers.length >= MAX_STICKERS_PER_SET) {
          setError(`"${pack.title}" is full. Choose another pack, or delete a sticker from it first.`)
          setStep('review')
          return
        }
        await addStickerToSet(token, userId, fullName, processedBlob, emoji, stickerType)
        if (pack.placeholderFileUniqueId) {
          await movePlaceholderToLast(token, fullName, pack.placeholderFileUniqueId)
        }
        onPublishSuccess(pack.shortName)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Publish failed')
      setStep('review')
    }
  }

  function reset() {
    setStep('source')
    setSourceFile(null)
    setCropParams(null)
    setProcessedBlob(null)
    setEmoji('🌟')
    setError('')
    setSizeWarning(false)
    setNewPackTitle('')
    setTrimSpeed(1)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  if (!hasCredentials) return <CredentialsGuard onGoToSettings={onGoToSettings} />

  /* ── Source selection ── */
  if (step === 'source') {
    return (
      <div
        className={`space-y-4 rounded-lg transition-colors ${isDragOver ? 'ring-2 ring-primary ring-offset-2 bg-accent/40' : ''}`}
        onDragOver={e => { e.preventDefault(); setIsDragOver(true) }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragOver(false) }}
        onDrop={handleDrop}
      >
        {recording ? (
          <div className="flex flex-col items-center gap-4 rounded-lg border p-6 text-center">
            <div className="flex items-center gap-2 text-red-500 font-medium">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
              Recording ({60 - recordingSeconds}s remaining)
            </div>
            <Button variant="destructive" onClick={handleStopRecording}>Stop Recording</Button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <button
                className="flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-6 hover:border-primary hover:bg-accent transition-colors"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-8 w-8 text-muted-foreground" />
                <span className="text-sm font-medium">Upload File</span>
                <span className="text-xs text-muted-foreground">Image or video</span>
              </button>
              <button
                className={`flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-6 transition-colors ${supportsScreenCapture ? 'hover:border-primary hover:bg-accent' : 'opacity-50 cursor-not-allowed'}`}
                onClick={supportsScreenCapture ? handleScreenCapture : undefined}
                disabled={!supportsScreenCapture}
              >
                <Monitor className="h-8 w-8 text-muted-foreground" />
                <span className="text-sm font-medium">Screen Capture</span>
                <span className="text-xs text-muted-foreground">
                  {supportsScreenCapture ? 'Max 60 seconds' : 'Desktop browsers only'}
                </span>
              </button>
            </div>
            <p className="text-center text-xs text-muted-foreground">or drag & drop / paste (Ctrl+V) an image</p>
          </>
        )}
        <input ref={fileInputRef} type="file" accept="image/*,video/*" className="hidden" onChange={handleFileUpload} />
        {error && (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" /> {error}
          </p>
        )}
      </div>
    )
  }

  /* ── Edit ── */
  if (step === 'edit') {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={reset}><ArrowLeft className="h-4 w-4 mr-1" />Back</Button>
        </div>
        {sourceFile && (
          <CropEditor
            file={sourceFile}
            isVideo={stickerType === 'video'}
            initialCrop={cropParams ?? undefined}
            initialTrim={stickerType === 'video' ? { start: trimStart, duration: trimDuration, speed: trimSpeed } : undefined}
            onCropChange={setCropParams}
            onTrimChange={(s, d, spd) => { setTrimStart(s); setTrimDuration(d); setTrimSpeed(spd) }}
          />
        )}
        {error && <p className="flex items-center gap-2 text-sm text-destructive"><AlertCircle className="h-4 w-4" /> {error}</p>}
        <Button onClick={handleTranscode} disabled={!cropParams} className="w-full">
          Process and preview
        </Button>
      </div>
    )
  }

  /* ── Converting GIF ── */
  if (step === 'converting') {
    return (
      <div className="flex flex-col items-center gap-4 py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Converting GIF…</p>
      </div>
    )
  }

  /* ── Processing ── */
  if (step === 'processing') {
    return (
      <div className="flex flex-col items-center gap-4 py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Transcoding…</p>
        {transcodeAttempt > 1 && (
          <p className="text-xs text-muted-foreground">
            Attempt {transcodeAttempt} / {TRANSCODE_TOTAL_ATTEMPTS}
          </p>
        )}
      </div>
    )
  }

  /* ── Review & Publish ── */
  if (step === 'review' || step === 'publishing') {
    const existingPacks = getPacks()
    const botUsername = getBotUsername()

    return (
      <div className="space-y-5">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setStep('edit')} disabled={step === 'publishing'}>
            <ArrowLeft className="h-4 w-4 mr-1" />Back
          </Button>
        </div>

        {/* Preview */}
        <div className="flex justify-center">
          {stickerType === 'video' ? (
            <video src={previewUrl} className="h-40 w-40 rounded-lg object-contain bg-black" autoPlay muted loop playsInline />
          ) : (
            <img src={previewUrl} className="h-40 w-40 rounded-lg object-contain bg-muted" alt="preview" />
          )}
        </div>

        {sizeWarning && (
          <p className="flex items-center gap-2 text-sm text-amber-600">
            <AlertCircle className="h-4 w-4" />
            Output is larger than {stickerType === 'video' ? '256' : '512'} KB — Telegram may reject it.
          </p>
        )}

        {/* Emoji */}
        <div className="space-y-1.5">
          <Label>Emoji</Label>
          <Input value={emoji} onChange={e => setEmoji(e.target.value)} className="w-20 text-center text-lg" maxLength={2} />
        </div>

        {/* Pack selection */}
        <div className="space-y-3">
          <Label>Add to pack</Label>
          <div className="flex gap-2">
            {existingPacks.length > 0 && (
              <Button
                variant={packTarget === 'existing' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setPackTarget('existing')}
              >Existing</Button>
            )}
            <Button
              variant={packTarget === 'new' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setPackTarget('new')}
            >New pack</Button>
          </div>

          {packTarget === 'existing' && existingPacks.length > 0 && (
            <select
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={selectedPack}
              onChange={e => setSelectedPack(e.target.value)}
            >
              {existingPacks.map(p => (
                <option key={p.shortName} value={p.shortName}>{p.title}</option>
              ))}
            </select>
          )}

          {packTarget === 'new' && (
            <div className="space-y-2">
              <Input
                placeholder="Pack title"
                value={newPackTitle}
                onChange={e => setNewPackTitle(e.target.value)}
              />
              {newPackTitle.length > 64 && (
                <p className="flex items-center gap-1.5 text-xs text-amber-600">
                  <AlertCircle className="h-3.5 w-3.5" />
                  Title must be 64 characters or fewer.
                </p>
              )}
              {newPackTitle.trim() && (() => {
                const slug = titleToShortName(newPackTitle.trim())
                const trimmed = botUsername ? trimShortName(slug, botUsername) : slug
                const suffix = botUsername ? `_by_${botUsername}` : '_by_…'
                return (
                  <p className="text-xs text-muted-foreground">
                    Full name: <span className="font-mono">{trimmed}{suffix}</span>
                  </p>
                )
              })()}
            </div>
          )}
        </div>

        {error && <p className="flex items-center gap-2 text-sm text-destructive"><AlertCircle className="h-4 w-4" /> {error}</p>}

        <Button onClick={handlePublish} disabled={step === 'publishing'} className="w-full">
          {step === 'publishing'
            ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Publishing…</>
            : <><CheckCircle2 className="mr-2 h-4 w-4" />Publish to Telegram</>
          }
        </Button>
      </div>
    )
  }

  return null
}
