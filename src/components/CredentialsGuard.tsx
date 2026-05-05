import { AlertCircle } from 'lucide-react'

interface Props {
  onGoToSettings: () => void
}

export function CredentialsGuard({ onGoToSettings }: Props) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        Bot Token and User ID are required.{' '}
        <button
          className="underline underline-offset-2 hover:no-underline"
          onClick={onGoToSettings}
        >
          Go to Settings
        </button>{' '}
        to configure them.
      </span>
    </div>
  )
}
