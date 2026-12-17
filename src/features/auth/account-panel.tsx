'use client'

import { useRef, useState } from 'react'
import { CameraIcon } from '@/components/icons'
import { Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { AvatarCropDrawer, useAvatarUploader } from '@/features/chat/avatar-cropper'
import { Avatar } from '@/features/chat/chat-page'
import type { ChatProfile } from '@/features/chat/types'
import { SignOutButton } from './sign-out-button'

export function AccountPanel({ userId, email, name, initialProfile }: {
  userId: string
  email?: string
  name?: string
  initialProfile: ChatProfile | null
}) {
  const [profile, setProfile] = useState<ChatProfile | null>(initialProfile)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const avatarUpload = useAvatarUploader(userId, avatarInputRef, setProfile)
  const canEditAvatar = Boolean(profile && !profile.author)

  return (
    <section aria-labelledby="account-heading" className="w-full animate-view-enter">
      <h1 id="account-heading" className="font-serif m-0 mb-5 text-center text-page-title font-bold text-ink-primary tracking-tight">
        {messages.common.accountLabel}
      </h1>
      <div className="p-6 rounded-option bg-surface flex flex-col gap-5">
        {profile && (
          <div className="flex items-center gap-3.5 pb-4 border-b border-0 border-solid border-surface-hover">
            {canEditAvatar ? (
              <button
                type="button"
                aria-label={messages.chat.changeAvatarAria}
                disabled={avatarUpload.uploading || avatarUpload.resetting}
                onClick={avatarUpload.openPicker}
                className="tactile relative p-0 bg-transparent rounded-full shrink-0"
              >
                <Avatar profile={profile} size={56} />
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-cta text-cta-ink flex items-center justify-center shadow-nav-pill"
                >
                  <CameraIcon size={12} />
                </span>
              </button>
            ) : (
              <Avatar profile={profile} size={56} />
            )}

            <div className="min-w-0 flex-1 flex flex-col gap-1.5">
              <div className="text-xs font-medium text-ink-muted">{messages.account.profileHeading}</div>
              <strong className="text-sm font-semibold text-ink-primary truncate" title={profile.nickname}>
                {profile.nickname}
              </strong>
              {canEditAvatar ? (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Button
                    variant="surface"
                    size="xs"
                    className="bg-canvas"
                    disabled={avatarUpload.uploading || avatarUpload.resetting}
                    onClick={avatarUpload.openPicker}
                  >
                    <CameraIcon size={12} />
                    {messages.chat.changeAvatar}
                  </Button>
                  {profile.avatarImageId && (
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={avatarUpload.uploading || avatarUpload.resetting}
                      onClick={() => void avatarUpload.resetAvatar()}
                    >
                      {messages.chat.resetAvatar}
                    </Button>
                  )}
                </div>
              ) : (
                <span className="text-xs text-ink-muted">{messages.account.authorBadge}</span>
              )}
            </div>
          </div>
        )}

        {canEditAvatar && (
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(event) => void avatarUpload.onFileChange(event)}
          />
        )}

        {avatarUpload.error && !avatarUpload.source && (
          <p className="m-0 text-xs text-wrong-ink" role="alert">{avatarUpload.error}</p>
        )}

        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-ink-muted">{messages.account.signedInAs}</span>
          <strong className="text-base font-semibold text-ink-primary break-all">{email || name || messages.common.accountLabel}</strong>
        </div>

        <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
          <a href={siteConfig.routes.practice} className="btn-surface h-10 px-4 rounded-compact inline-flex items-center gap-1.5 text-meta font-medium no-underline">
            {messages.common.backToPractice}
          </a>
          <SignOutButton />
        </div>
      </div>

      <AvatarCropDrawer
        source={avatarUpload.source}
        uploading={avatarUpload.uploading}
        error={avatarUpload.error}
        onClose={avatarUpload.closeCropper}
        onRepick={avatarUpload.openPicker}
        onConfirm={(zoom, x, y) => void avatarUpload.confirmCrop(zoom, x, y)}
      />
    </section>
  )
}
