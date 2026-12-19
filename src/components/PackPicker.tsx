import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getBotUsername, getPacks } from '@/lib/storage'
import { titleToShortName, trimShortName } from '@/lib/utils'
import { AlertCircle } from 'lucide-react'

export type PackTarget = 'existing' | 'new'

interface Props {
  target: PackTarget
  onTargetChange: (t: PackTarget) => void
  selectedPack: string
  onSelectedPackChange: (shortName: string) => void
  newPackTitle: string
  onNewPackTitleChange: (title: string) => void
  disabled?: boolean
}

/** Choose an existing pack or name a new one. */
export function PackPicker({
  target, onTargetChange, selectedPack, onSelectedPackChange, newPackTitle, onNewPackTitleChange, disabled,
}: Props) {
  const existingPacks = getPacks()
  const botUsername = getBotUsername()
  const slug = newPackTitle.trim() ? titleToShortName(newPackTitle.trim()) : ''

  return (
    <div className="space-y-3">
      <Label>Add to pack</Label>
      <div className="flex gap-2">
        {existingPacks.length > 0 && (
          <Button
            variant={target === 'existing' ? 'default' : 'outline'}
            size="sm"
            disabled={disabled}
            onClick={() => onTargetChange('existing')}
          >Existing</Button>
        )}
        <Button
          variant={target === 'new' ? 'default' : 'outline'}
          size="sm"
          disabled={disabled}
          onClick={() => onTargetChange('new')}
        >New pack</Button>
      </div>

      {target === 'existing' && existingPacks.length > 0 && (
        <select
          aria-label="Pack"
          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
          value={selectedPack}
          disabled={disabled}
          onChange={e => onSelectedPackChange(e.target.value)}
        >
          {existingPacks.map(p => (
            <option key={p.shortName} value={p.shortName}>{p.title}</option>
          ))}
        </select>
      )}

      {target === 'new' && (
        <div className="space-y-2">
          <Input
            placeholder="Pack title"
            value={newPackTitle}
            disabled={disabled}
            onChange={e => onNewPackTitleChange(e.target.value)}
          />
          {newPackTitle.length > 64 && (
            <p className="flex items-center gap-1.5 text-xs text-amber-600">
              <AlertCircle className="h-3.5 w-3.5" />
              Title must be 64 characters or fewer.
            </p>
          )}
          {slug && (
            <p className="text-xs text-muted-foreground">
              Full name: <span className="font-mono">
                {botUsername ? `${trimShortName(slug, botUsername)}_by_${botUsername}` : `${slug}_by_…`}
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  )
}
