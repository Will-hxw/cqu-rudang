import { getPdfDownloadChunk, getPdfDownloadChunkIndexesForRange, getPdfDownloadMeta } from '@/server/pdf-downloads'
import { buildPdfContentDisposition, parseByteRange } from '@/server/pdf-range'

type RouteContext = { params: Promise<{ token: string; filename: string }> }

function basePdfHeaders(disposition: 'attachment' | 'inline', filename: string, contentLength: number): Record<string, string> {
  return {
    'Content-Type': 'application/pdf',
    'Content-Disposition': buildPdfContentDisposition(disposition, filename),
    'Content-Length': String(contentLength),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  }
}

function notFoundResponse() {
  return new Response('下载链接已过期，请返回页面重新点击「下载 PDF」。', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  })
}

async function handlePdfRequest(request: Request, context: RouteContext, headOnly: boolean): Promise<Response> {
  const { token } = await context.params
  const meta = await getPdfDownloadMeta(token)
  if (!meta) return notFoundResponse()

  const url = new URL(request.url)
  const disposition = url.searchParams.get('disposition') === 'inline' ? 'inline' : 'attachment'
  const range = parseByteRange(request.headers.get('range'), meta.byteSize)

  if (range.kind === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: {
        'Content-Range': `bytes */${meta.byteSize}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, no-store',
      },
    })
  }

  if (range.kind === 'partial') {
    const length = range.end - range.start + 1
    const headers = {
      ...basePdfHeaders(disposition, meta.filename, length),
      'Content-Range': `bytes ${range.start}-${range.end}/${meta.byteSize}`,
    }
    if (headOnly) return new Response(null, { status: 206, headers })

    const indexes = await getPdfDownloadChunkIndexesForRange(meta.token, range.start, range.end)
    if (indexes.length === 0) return notFoundResponse()

    if (indexes.length === 1) {
      const chunk = await getPdfDownloadChunk(meta.token, indexes[0])
      if (!chunk) return notFoundResponse()
      const sliceStart = Math.max(0, range.start - chunk.byteOffset)
      const sliceEnd = Math.min(chunk.byteSize, range.end - chunk.byteOffset + 1)
      const part = chunk.bytes.subarray(sliceStart, sliceEnd)
      const copy = new ArrayBuffer(part.byteLength)
      new Uint8Array(copy).set(part)
      return new Response(copy, { status: 206, headers })
    }

    let cursor = 0
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (cursor >= indexes.length) {
          controller.close()
          return
        }
        const chunkIndex = indexes[cursor++]
        const chunk = await getPdfDownloadChunk(meta.token, chunkIndex)
        if (!chunk) {
          controller.error(new Error('PDF chunk missing'))
          return
        }
        const sliceStart = Math.max(0, range.start - chunk.byteOffset)
        const sliceEnd = Math.min(chunk.byteSize, range.end - chunk.byteOffset + 1)
        if (sliceEnd > sliceStart) {
          controller.enqueue(chunk.bytes.subarray(sliceStart, sliceEnd))
        }
      },
    })
    return new Response(stream, { status: 206, headers })
  }

  const headers = basePdfHeaders(disposition, meta.filename, meta.byteSize)
  if (headOnly) return new Response(null, { status: 200, headers })

  if (meta.chunkCount === 1) {
    const chunk = await getPdfDownloadChunk(meta.token, 0)
    if (!chunk) return notFoundResponse()
    const copy = new ArrayBuffer(chunk.bytes.byteLength)
    new Uint8Array(copy).set(chunk.bytes)
    return new Response(copy, { status: 200, headers })
  }

  let nextChunk = 0
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (nextChunk >= meta.chunkCount) {
        controller.close()
        return
      }
      const chunk = await getPdfDownloadChunk(meta.token, nextChunk++)
      if (!chunk) {
        controller.error(new Error('PDF chunk missing'))
        return
      }
      controller.enqueue(chunk.bytes)
    },
  })
  return new Response(stream, { status: 200, headers })
}

export async function GET(request: Request, context: RouteContext) {
  try {
    return await handlePdfRequest(request, context, false)
  } catch {
    return new Response('服务暂时不可用，请稍后重试。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' },
    })
  }
}

export async function HEAD(request: Request, context: RouteContext) {
  try {
    return await handlePdfRequest(request, context, true)
  } catch {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
  }
}
