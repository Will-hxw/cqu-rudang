'use client'

import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { CameraIcon, EditPencilIcon } from '@/components/icons'
import { Button, TextInput } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { AvatarCropDrawer, useAvatarUploader } from '@/features/chat/avatar-cropper'
import { Avatar } from '@/features/chat/chat-page'
import { sharedChatPath, updateSharedChatAvatar, updateSharedChatNickname } from '@/features/chat/shared-chat-cache'
import { nicknameLimit, type ChatProfile } from '@/features/chat/types'
import { chatError } from '@/features/chat/use-chat-room'
import { writeJson } from '@/features/study/api'
import { invalidateSharedLeaderboard } from '@/features/study/shared-leaderboard-cache'
import { SignOutButton } from './sign-out-button'

export function AccountPanel({ userId, email, name, initialProfile }: {
  userId: string
  email?: string
  name?: string
  initialProfile: ChatProfile | null
}) {
  const [profile, setProfile] = useState<ChatProfile | null>(initialProfile)
  const [editingName, setEditingName] = useState(false)
  const [nickname, setNickname] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [nameError, setNameError] = useState('')
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const nicknameInputRef = useRef<HTMLInputElement>(null)
  const nicknameTriggerRef = useRef<HTMLButtonElement>(null)

  const handleAvatarUpdated = useCallback((updated: ChatProfile) => {
    setProfile(updated)
    updateSharedChatAvatar(userId, updated)
  }, [userId])

  const avatarUpload = useAvatarUploader(userId, avatarInputRef, handleAvatarUpdated)
  const canEditProfile = Boolean(profile && !profile.author)
  const avatarBusy = avatarUpload.uploading || avatarUpload.resetting
  const busy = avatarBusy || savingName

  useEffect(() => {
    if (!editingName) return
    const input = nicknameInputRef.current
    if (!input) return
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
  }, [editingName])

  function closeNickname(restoreFocus = true) {
    setEditingName(false)
    setNameError('')
    if (restoreFocus) nicknameTriggerRef.current?.focus()
  }

  function toggleNicknameEditor() {
    if (!profile || busy) return
    if (editingName) {
      closeNickname(false)
      return
    }
    setNickname(profile.nickname)
    setNameError('')
    setEditingName(true)
  }

  async function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile || busy) return
    const trimmed = nickname.trim()
    if (!trimmed) return
    if (trimmed === profile.nickname) {
      closeNickname()
      return
    }
    setSavingName(true)
    setNameError('')
    try {
      const updated = await writeJson<{ profile: ChatProfile }>(sharedChatPath, userId, 'PUT', { nickname: trimmed })
      setProfile(updated.profile)
      updateSharedChatNickname(userId, updated.profile)
      invalidateSharedLeaderboard()
      closeNickname()
    } catch (error) {
      setNameError(chatError(error, messages.chat.saveNicknameError))
      requestAnimationFrame(() => nicknameInputRef.current?.focus())
    } finally {
      setSavingName(false)
    }
  }

  return (
    <section aria-labelledby="account-heading" className="w-full animate-view-enter">
      <h1 id="account-heading" className="font-serif m-0 mb-5 text-center text-page-title font-bold text-ink-primary tracking-tight">
        {messages.common.accountLabel}
      </h1>
      <div className="p-6 rounded-option bg-surface flex flex-col gap-5">
        {profile && (
          <div className="flex flex-col gap-3.5 pb-4 border-b border-0 border-solid border-surface-hover">
            <div className="flex items-center gap-3.5">
              {canEditProfile ? (
                <button
                  type="button"
                  aria-label={messages.chat.changeAvatarAria}
                  title={messages.chat.changeAvatar}
                  disabled={busy}
                  onClick={avatarUpload.openPicker}
                  className="tactile relative p-0 bg-transparent rounded-full shrink-0"
                >
                  <Avatar profile={profile} size={56} />
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-cta text-cta-ink ring-2 ring-surface flex items-center justify-center shadow-nav-pill"
                  >
                    <CameraIcon size={12} />
                  </span>
                </button>
              ) : (
                <Avatar profile={profile} size={56} />
              )}

              <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                <div className="text-xs font-medium text-ink-muted">{messages.account.profileHeading}</div>
                <strong className="text-base font-semibold text-ink-primary truncate" title={profile.nickname}>
                  {profile.nickname}
                </strong>
                {canEditProfile ? (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Button
                      ref={nicknameTriggerRef}
                      variant="surface"
                      size="xs"
                      className={editingName ? 'bg-surface-hover text-ink-primary' : 'bg-canvas'}
                      aria-expanded={editingName}
                      aria-controls="account-edit-name"
                      disabled={busy}
                      onClick={toggleNicknameEditor}
                    >
                      <EditPencilIcon size={12} />
                      {messages.account.changeNickname}
                    </Button>
                    {profile.avatarImageId && (
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={busy}
                        onClick={() => void avatarUpload.resetAvatar()}
                      >
                        {messages.account.resetAvatar}
                      </Button>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-ink-muted">{messages.account.authorBadge}</span>
                )}
              </div>
            </div>

            {canEditProfile && editingName && (
              <form
                id="account-edit-name"
                className="animate-popover-in origin-top flex flex-col gap-2.5 pt-1"
                onSubmit={saveNickname}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !savingName && !event.nativeEvent.isComposing) closeNickname()
                }}
              >
                <TextInput
                  ref={nicknameInputRef}
                  aria-label={messages.account.changeNickname}
                  placeholder={messages.account.nicknamePlaceholder}
                  className="h-10 px-3.5 rounded-compact bg-canvas focus:bg-canvas text-sm"
                  value={nickname}
                  onChange={(event) => {
                    setNickname(event.target.value)
                    if (nameError) setNameError('')
                  }}
                  maxLength={nicknameLimit}
                  readOnly={savingName}
                  required
                />
                {nameError && (
                  <p className="m-0 text-xs text-wrong-ink" role="alert">{nameError}</p>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-micro text-ink-muted tabular-nums">
                    {nickname.length >= nicknameLimit - 8 ? `${nickname.length}/${nicknameLimit}` : ''}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-8 px-3 rounded-micro"
                      disabled={savingName}
                      onClick={() => closeNickname()}
                    >
                      {messages.common.cancel}
                    </Button>
                    <Button
                      variant="cta"
                      size="xs"
                      type="submit"
                      className="h-8 px-3.5 rounded-micro"
                      disabled={savingName || !nickname.trim()}
                    >
                      {savingName ? messages.account.savingNickname : messages.common.save}
                    </Button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}

        {canEditProfile && (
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
