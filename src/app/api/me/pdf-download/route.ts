import { requireStudyAccount } from '@/features/auth/server'
import { HttpError, readMultipartFormData, route, sameOrigin } from '@/server/http'

const MAX_FORM_BYTES = 5_600_000
const MAX_PDF_BYTES = 4_500_000
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34] // %PDF-1.4

function hasPdfMagic(bytes: Uint8Array) {
  if (bytes.byteLength < PDF_MAGIC.length) return false
  for (let i = 0; i < PDF_MAGIC.length; i++) {
    if (bytes[i] !== PDF_MAGIC[i]) return false
  }
  return true
}

function sanitizePdfFilename(raw: unknown): string {
  const base = typeof raw === 'string'
    ? raw.replace(/\.pdf$/i, '').replace(/[^\u4e00-\u9fffA-Za-z0-9_-]+/g, '').slice(0, 64)
    : ''
  return `${base || '重庆大学入党积极分子背题讲义'}.pdf`
}

export const POST = route(async (request: Request) => {
  sameOrigin(request)
  await requireStudyAccount(request, false)

  const form = await readMultipartFormData(request, MAX_FORM_BYTES, 'PDF 文件过大，请按专题筛选后导出。')
  const fileField = form.get('pdf')
  const base64Field = form.get('pdfBase64')

  let bytes: Uint8Array | null = null
  if (fileField instanceof Blob && fileField.size > 0) {
    bytes = new Uint8Array(await fileField.arrayBuffer())
  } else if (typeof base64Field === 'string' && base64Field.length > 0) {
    try {
      bytes = new Uint8Array(Buffer.from(base64Field, 'base64'))
    } catch {
      throw new HttpError(400, 'PDF 数据无效。')
    }
  }

  if (!bytes || bytes.byteLength < 32 || bytes.byteLength > MAX_PDF_BYTES || !hasPdfMagic(bytes)) {
    throw new HttpError(400, 'PDF 文件格式无效或超出单次下载大小限制。')
  }

  const filename = sanitizePdfFilename(form.get('filename'))
  const rawDisposition = form.get('disposition')
  const disposition = rawDisposition === 'inline' ? 'inline' : 'attachment'

  const responseBuffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(responseBuffer).set(bytes)

  return new Response(responseBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="cqu-study-handout.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
})
