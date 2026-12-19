import { type DetectedImageKind, detectImageMagic } from './image-magic.ts'

export const feedbackRatings = ['夯', '顶级', '人上人', 'NPC', '拉完了'] as const
export const feedbackMaxLength = 1000
export const feedbackMaxImages = 3
export const feedbackMaxImageBytes = 3 * 1024 * 1024
export const feedbackMaxTotalImageBytes = 6 * 1024 * 1024
export const feedbackMaxFormBytes = 8 * 1024 * 1024
export const feedbackImageAccept = 'image/*'

export type FeedbackImageKind = DetectedImageKind

export function detectFeedbackImageType(bytes: Uint8Array): FeedbackImageKind | null {
  return detectImageMagic(bytes)
}
