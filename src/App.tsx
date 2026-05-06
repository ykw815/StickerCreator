import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CreateStickerTab } from '@/components/CreateStickerTab'
import { PackManagementTab } from '@/components/PackManagementTab'
import { SettingsTab } from '@/components/SettingsTab'
import { AboutTab } from '@/components/AboutTab'
import { Sticker, Package, Settings, Info } from 'lucide-react'

type Tab = 'create' | 'manage' | 'settings' | 'about'

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('create')
  const [highlightPack, setHighlightPack] = useState<string | null>(null)

  function handlePublishSuccess(packShortName: string) {
    setHighlightPack(packShortName)
    setActiveTab('manage')
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto w-full max-w-2xl px-4 py-6">
        <Tabs value={activeTab} onValueChange={v => setActiveTab(v as Tab)}>
          <TabsList className="grid w-full grid-cols-4 mb-6">
            <TabsTrigger value="create" className="flex items-center gap-1.5 text-xs sm:text-sm">
              <Sticker className="h-4 w-4" />
              <span>Create</span>
            </TabsTrigger>
            <TabsTrigger value="manage" className="flex items-center gap-1.5 text-xs sm:text-sm">
              <Package className="h-4 w-4" />
              <span>Packs</span>
            </TabsTrigger>
            <TabsTrigger value="settings" className="flex items-center gap-1.5 text-xs sm:text-sm">
              <Settings className="h-4 w-4" />
              <span>Settings</span>
            </TabsTrigger>
            <TabsTrigger value="about" className="flex items-center gap-1.5 text-xs sm:text-sm">
              <Info className="h-4 w-4" />
              <span>About</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="create">
            <CreateStickerTab
              onPublishSuccess={handlePublishSuccess}
              onGoToSettings={() => setActiveTab('settings')}
            />
          </TabsContent>

          <TabsContent value="manage">
            <PackManagementTab
              highlightPack={highlightPack}
              onHighlightConsumed={() => setHighlightPack(null)}
              onGoToSettings={() => setActiveTab('settings')}
              onGoToCreate={() => setActiveTab('create')}
            />
          </TabsContent>

          <TabsContent value="settings">
            <SettingsTab />
          </TabsContent>

          <TabsContent value="about">
            <AboutTab />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
