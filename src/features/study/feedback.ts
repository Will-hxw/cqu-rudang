export const feedbackRatings = ['夯', '顶级', '人上人', 'NPC', '拉完了'] as const
export const feedbackMaxLength = 1000
export const feedbackMaxImages = 3
export const feedbackMaxImageBytes = 3 * 1024 * 1024
export const feedbackMaxTotalImageBytes = 6 * 1024 * 1024
export const feedbackMaxFormBytes = 8 * 1024 * 1024
export const feedbackImageAccept = 'image/*'

export type FeedbackImageKind = {
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'
  ext: 'jpg' | 'png' | 'webp' | 'gif'
}

export function detectFeedbackImageType(bytes: Uint8Array): FeedbackImageKind | null {
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' }
  }
  if (bytes.byteLength >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { mime: 'image/png', ext: 'png' }
  }
  if (bytes.byteLength >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return { mime: 'image/webp', ext: 'webp' }
  }
  if (bytes.byteLength >= 6
    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
    return { mime: 'image/gif', ext: 'gif' }
  }
  return null
}
