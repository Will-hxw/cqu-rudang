import { siteConfig } from '@/config/site'

export const nicknameLimit = 48
export const messageLimit = 500
export const announcementTitleLimit = 80
export const announcementBodyLimit = 2000
export const chatPageSize = 40
export const authorNickname = siteConfig.authorName
const publicAuthorName = 'Claude'
export const publicAuthorNickname = `${publicAuthorName}（可@）`
export const publicAuthorMention = `@${publicAuthorName}`
export const publicHumanAuthorNickname = 'Xiaowei Hua（作者）'
export const publicHumanAuthorMention = `@${publicHumanAuthorNickname}`
export const allMembersMention = '@全体成员'
export const authorMention = `@${authorNickname}`
export const authorChatHash = siteConfig.hashes.authorChat
export const authorChatPath = siteConfig.api.authorChat
export const unreadDescriptionId = 'author-chat-unread-description'

export type ChatAuthor = {
  authorKey: string
  nickname: string
  nicknameRevision: string
  author?: boolean
}
export type ChatProfile = ChatAuthor & { avatar: number; avatarImageId?: string; avatarUrl?: string }
export type ChatMessage = ChatProfile & {
  id: string
  body: string
  sentAt: string
  mine: boolean
  clientId?: string
  aiReplyTo?: string
  image?: { src: string; thumbnail: string }
  mentionAll?: boolean
  mentionedMe?: boolean
}
export type ChatMentionNotice = {
  id: string
  isAll: boolean
  senderNickname: string
}
export type ChatAnnouncement = {
  id: string
  title: string
  body: string
  publishedByAi: boolean
  createdAt: string
  avatarUrl?: string
}
export type ChatPage = { messages: ChatMessage[]; hasMore: boolean }
export type ChatRoom = ChatPage & {
  profile: ChatProfile
  nicknameCursor: string
  authorAvatar?: string
  authorAvatarMime?: string
  unreadMentions?: ChatMentionNotice[]
  latestAnnouncement?: ChatAnnouncement | null
  announcementUnread?: boolean
  lastReadAnnouncementId?: string
}
export type ChatUpdates = ChatPage & {
  nicknames: ChatAuthor[]
  hasMoreNicknames: boolean
  latestAnnouncement?: ChatAnnouncement | null
}

export type AuthorChatPeer = ChatProfile & { email?: string }
export type AuthorChatRoom = ChatRoom & { conversationId: string; peer: AuthorChatPeer }
export type AuthorConversation = {
  id: string | null
  userId: string
  peer: AuthorChatPeer
  preview: string | null
  sentAt: string | null
  unread: boolean
  mine: boolean
}
export type AuthorInbox = { conversations: AuthorConversation[]; nextCursor: string | null }
