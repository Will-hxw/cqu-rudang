import { isSiteAuthor, requireStudyAccount } from '@/features/auth/server'
import {
  createAiAnnouncement,
  deleteChatAnnouncement,
  listChatAnnouncements,
  markAnnouncementRead,
  postAiPublicBroadcast,
} from '@/server/chat'
import { polishAnnouncementWithAi } from '@/server/chat-ai'
import { HttpError, parseBody, route } from '@/server/http'

export const GET = route(async (request: Request) => {
  const user = await requireStudyAccount(request)
  return listChatAnnouncements(user.id)
})

export const PUT = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  const body = await parseBody(request, 1024)
  return markAnnouncementRead(user.id, body.through)
})

export const POST = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  if (!isSiteAuthor(user)) throw new HttpError(403, '仅站长可触发 AI 发布群公告。')
  const body = await parseBody(request, 8192)
  const rawTitle = typeof body.title === 'string' ? body.title.trim() : ''
  const rawBody = typeof body.body === 'string' ? body.body.trim() : ''
  const useAi = body.useAi === true
  const notifyAll = body.notifyAll === true

  let finalTitle = rawTitle
  let finalBody = rawBody
  if (useAi) {
    if (!rawBody) throw new HttpError(400, '请先填写公告要点。')
    const polished = await polishAnnouncementWithAi(rawTitle, rawBody)
    finalTitle = polished.title
    finalBody = polished.body
  }

  const announcement = await createAiAnnouncement(finalTitle, finalBody)
  let broadcastMessage = null
  if (notifyAll) {
    const notice = typeof body.notifyText === 'string' && body.notifyText.trim()
      ? body.notifyText.trim()
      : `群公告已更新：「${announcement.title}」，点击左上角「公告」查看完整内容～`
    broadcastMessage = await postAiPublicBroadcast(notice, true)
  }
  return { announcement, broadcastMessage }
})

export const DELETE = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  if (!isSiteAuthor(user)) throw new HttpError(403, '仅站长可删除群公告。')
  const id = new URL(request.url).searchParams.get('id')
  return deleteChatAnnouncement(id)
})
