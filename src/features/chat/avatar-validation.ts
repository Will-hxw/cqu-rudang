import { detectImageMagic } from '../study/image-magic.ts'

export const avatarMaxBytes = 64 * 1024
export const avatarOutputSize = 144

export type AvatarImageKind = {
  mime: 'image/webp' | 'image/jpeg' | 'image/png'
  ext: 'webp' | 'jpg' | 'png'
}

export function detectAvatarImageType(bytes: Uint8Array): AvatarImageKind | null {
  const detected = detectImageMagic(bytes)
  return detected && detected.ext !== 'gif' ? detected as AvatarImageKind : null
}
