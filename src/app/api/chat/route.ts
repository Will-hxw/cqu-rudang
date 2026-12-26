import { isSiteAuthor, requireStudyAccount } from '@/features/auth/server'
import { chatMessages, chatPollUpdates, chatRoom, postChatMessage, saveChatNickname } from '@/server/chat'
import { scheduleChatReply } from '@/server/chat-ai'
import { HttpError, parseBody, route } from '@/server/http'
import { updateLeaderboardCachedIdentity } from '@/server/leaderboard'
import { triggerDueScheduledBroadcastsSafely } from '@/server/scheduled-chat'

export const GET = route(async (request: Request) => {
  const user = await requireStudyAccount(request)
  await triggerDueScheduledBroadcastsSafely()
  const params = new URL(request.url).searchParams
  if (params.has('nicknamesAfter')) return chatPollUpdates(user.id, params)
  if (params.has('before') || params.has('after') || params.has('around')) return chatMessages(user.id, params)
  return chatRoom(user)
})

export const POST = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  const sent = await postChatMessage(user, await parseBody(request, 4096))
  scheduleChatReply(user, sent.message)
  return sent
})

export const PUT = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  if (isSiteAuthor(user)) throw new HttpError(403, '作者昵称由站点统一设置。')
  const body = await parseBody(request, 1024)
  const profile = await saveChatNickname(user.id, body.nickname)
  updateLeaderboardCachedIdentity(user.id, { nickname: profile.nickname, nicknameRevision: profile.nicknameRevision })
  return { profile }
})
