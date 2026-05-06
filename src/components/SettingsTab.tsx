import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getBotToken, setBotToken, getUserId, setUserId, getBotUsername, setBotUsername } from '@/lib/storage'
import { getMe, createNewStickerSet } from '@/lib/telegram'
import { CheckCircle, AlertCircle, Loader2 } from 'lucide-react'

export function SettingsTab() {
  const [token, setToken] = useState(getBotToken)
  const [userId, setUserIdState] = useState(getUserId)
  const [verifyState, setVerifyState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle')
  const [verifyMsg, setVerifyMsg] = useState('')
  const [notFoundBot, setNotFoundBot] = useState('')

  function handleTokenChange(v: string) {
    setToken(v)
    setBotToken(v)
    setVerifyState('idle')
    setNotFoundBot('')
  }

  function handleUserIdChange(v: string) {
    setUserIdState(v)
    setUserId(v)
  }

  async function handleVerify() {
    if (!token || !userId) return
    setVerifyState('loading')
    try {
      const me = await getMe(token)
      const username = me.username ?? me.first_name
      setBotUsername(username)

      // Probe user_id: Telegram validates user_id before the sticker file,
      // so an invalid/unstarted user returns "user not found" while a valid
      // user gets a file-format error — no pack is created in either case.
      const probe = new Blob([new Uint8Array(1)], { type: 'image/png' })
      try {
        await createNewStickerSet(token, userId, `v${Date.now()}_by_${username}`, 'test', probe, '⭐', 'static')
      } catch (e) {
        const msg = e instanceof Error ? e.message : ''
        if (msg.includes('user not found')) {
          setNotFoundBot(username)
          setVerifyMsg(userId)
          setVerifyState('error')
          return
        }
        // Any other error (bad file, name conflict, etc.) means user_id is recognised — continue
      }

      setNotFoundBot('')
      setVerifyMsg(`@${username}`)
      setVerifyState('ok')
    } catch (e) {
      setVerifyMsg(e instanceof Error ? e.message : 'Verification failed')
      setVerifyState('error')
    }
  }

  const savedUsername = getBotUsername()

  return (
    <div className="space-y-6 max-w-sm">
      <div className="space-y-2">
        <Label htmlFor="bot-token">Bot Token</Label>
        <Input
          id="bot-token"
          type="password"
          placeholder="123456:ABC-DEF..."
          value={token}
          onChange={e => handleTokenChange(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Create a bot and get the token from{' '}
          <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">@BotFather</a>.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="user-id">Telegram User ID <span className="text-destructive">*</span></Label>
        <Input
          id="user-id"
          placeholder="123456789"
          value={userId}
          onChange={e => handleUserIdChange(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Find your numeric ID by messaging{' '}
          <a href="https://t.me/userinfobot" target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">@userinfobot</a>.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={handleVerify} disabled={!token || !userId || verifyState === 'loading'} variant="outline">
          {verifyState === 'loading' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Verify and Save
        </Button>

        {verifyState === 'ok' && (
          <span className="flex items-center gap-1.5 text-sm text-green-600">
            <CheckCircle className="h-4 w-4" />
            {verifyMsg}
          </span>
        )}
        {verifyState === 'error' && (
          <span className="flex items-center gap-1.5 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {notFoundBot ? (
              <span>
                Bot <a href={`https://t.me/${notFoundBot}`} target="_blank" rel="noopener noreferrer" className="underline">@{notFoundBot}</a> is valid, but User ID &ldquo;{verifyMsg}&rdquo; was not found.
                {' '}Send <a href={`https://t.me/${notFoundBot}`} target="_blank" rel="noopener noreferrer" className="underline">/start to @{notFoundBot}</a> once, or check your User ID.
              </span>
            ) : verifyMsg}
          </span>
        )}
        {verifyState === 'idle' && savedUsername && (
          <span className="text-sm text-muted-foreground">Last verified: @{savedUsername}</span>
        )}
      </div>
    </div>
  )
}
