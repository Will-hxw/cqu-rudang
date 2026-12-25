import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { ActionLink } from "@/components/ui"
import { messages } from "@/config/messages"
import { siteConfig } from "@/config/site"
import { AccountPanel } from "@/features/auth/account-panel"
import { AccountScreen } from "@/features/auth/account-screen"
import { loadStudyUser } from "@/features/auth/study-access"
import { readUserChatProfile } from "@/server/chat"
import { initialStudyPreferences } from "@/server/study-bootstrap"

export const metadata: Metadata = { title: messages.common.accountTitle(siteConfig.title) }

export default async function AccountPage() {
  await connection()
  const auth = await loadStudyUser()
  if (!auth.available) {
    return (
      <main className="min-h-dvh bg-canvas flex items-center justify-center px-5">
        <div className="p-6 rounded-option bg-surface text-center max-w-sm w-full flex flex-col items-center gap-4" role="alert">
          <p className="m-0 text-sm text-ink-primary font-medium">{messages.shell.authUnavailable}</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <ActionLink variant="cta" size="sm" href={siteConfig.routes.account}>
              {messages.shell.refreshPage}
            </ActionLink>
            <ActionLink variant="surface" size="sm" className="bg-canvas" href={siteConfig.routes.login}>
              {messages.shell.goLogin}
            </ActionLink>
          </div>
        </div>
      </main>
    )
  }
  const user = auth.user
  if (!user) redirect(siteConfig.routes.login)
  const preferences = initialStudyPreferences(user.id)
  const initialProfile = await readUserChatProfile(user).catch(() => null)

  return <AccountScreen userId={user.id} preferences={preferences}>
    <AccountPanel userId={user.id} email={user.email} name={user.name} initialProfile={initialProfile} />
  </AccountScreen>
}
