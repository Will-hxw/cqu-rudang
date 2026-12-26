export const PDF_CHUNK_MAX_BYTES = 1_800_000
export const PDF_TOTAL_MAX_BYTES = 16_777_216
export const PDF_MAX_CHUNKS = 32
export const PDF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e] // %PDF-1.x
const PDF_EOF = [0x25, 0x25, 0x45, 0x4f, 0x46] // %%EOF

export function hasPdfMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC.length) return false
  for (let i = 0; i < PDF_MAGIC.length; i++) {
    if (bytes[i] !== PDF_MAGIC[i]) return false
  }
  return true
}

export function hasPdfEof(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_EOF.length) return false
  const start = Math.max(0, bytes.byteLength - 32)
  outer: for (let pos = bytes.byteLength - PDF_EOF.length; pos >= start; pos--) {
    for (let i = 0; i < PDF_EOF.length; i++) {
      if (bytes[pos + i] !== PDF_EOF[i]) continue outer
    }
    return true
  }
  return false
}

export function sanitizePdfFilename(raw: unknown): string {
  let decoded = ''
  if (typeof raw === 'string') {
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      decoded = raw
    }
  }
  const base = decoded
    .replace(/\.pdf$/i, '')
    .replace(/[^\u4e00-\u9fffA-Za-z0-9_-]+/g, '')
    .slice(0, 48)
  return `${base || '重庆大学入党积极分子背题讲义'}.pdf`
}

export function buildPdfDownloadUrl(token: string, filename: string): string {
  return `/api/public/pdf/${token}/${encodeURIComponent(filename)}`
}

export function buildPdfContentDisposition(disposition: 'attachment' | 'inline', filename: string): string {
  // Omit an English fallback `filename="..."` because Android DownloadManager / Quark's
  // classic URLUtil parser picks `filename=` over RFC 5987 `filename*=`. Without an ASCII
  // placeholder, RFC 5987 clients decode `filename*=` and legacy Android clients decode
  // the URL's final UTF-8 `.pdf` path segment — both yielding the exact Chinese filename.
  return `${disposition}; filename*=UTF-8''${encodeURIComponent(filename)}`
}

export type ByteRangeResult =
  | { kind: 'full' }
  | { kind: 'partial'; start: number; end: number }
  | { kind: 'unsatisfiable' }

/**
 * Parses a single RFC 9110 HTTP `Range: bytes=...` header.
 * - Multi-range or unrecognized units fall back to full 200 delivery.
 * - Out-of-bounds single byte ranges return `unsatisfiable` (HTTP 416).
 */
export function parseByteRange(header: string | null, totalBytes: number): ByteRangeResult {
  if (!header || totalBytes <= 0) return { kind: 'full' }
  const trimmed = header.trim()
  if (!/^bytes=/i.test(trimmed)) return { kind: 'full' }
  const spec = trimmed.slice(6).trim()
  if (!spec || spec.includes(',')) return { kind: 'full' }

  const match = /^(\d*)-(\d*)$/.exec(spec)
  if (!match) return { kind: 'full' }
  const [, rawStart, rawEnd] = match
  if (!rawStart && !rawEnd) return { kind: 'unsatisfiable' }

  if (!rawStart) {
    const suffixLength = Number(rawEnd)
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { kind: 'unsatisfiable' }
    const start = Math.max(0, totalBytes - suffixLength)
    return { kind: 'partial', start, end: totalBytes - 1 }
  }

  const start = Number(rawStart)
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalBytes) {
    return { kind: 'unsatisfiable' }
  }

  if (!rawEnd) {
    return { kind: 'partial', start, end: totalBytes - 1 }
  }

  const end = Number(rawEnd)
  if (!Number.isSafeInteger(end) || end < start) return { kind: 'unsatisfiable' }
  return { kind: 'partial', start, end: Math.min(end, totalBytes - 1) }
}
