import type { Metadata } from 'next'
import { siteConfig } from '@/config/site'
import { AuthScreen } from '@/features/auth/auth-screen'
import { SharePanel } from '@/features/share/share-panel'

export const metadata: Metadata = {
  title: `分享题库 · ${siteConfig.title}`,
  description: `分享${siteConfig.title}给身边的同学。`,
}

export default async function SharePage({
  searchParams,
}: {
  searchParams: Promise<{ copy?: string | string[] }>
}) {
  const params = await searchParams
  const copyParam = Array.isArray(params.copy) ? params.copy[0] : params.copy
  const autoCopy = copyParam === '1' || copyParam === 'true'

  return (
    <AuthScreen theme="system">
      <SharePanel autoCopy={autoCopy} />
    </AuthScreen>
  )
}
