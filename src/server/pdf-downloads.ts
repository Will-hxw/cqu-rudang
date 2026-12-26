import 'server-only'
import { randomBytes } from 'node:crypto'
import { query } from './db'
import { HttpError } from './http'
import {
  buildPdfDownloadUrl,
  hasPdfEof,
  hasPdfMagic,
  PDF_CHUNK_MAX_BYTES,
  PDF_MAX_CHUNKS,
  PDF_TOKEN_PATTERN,
  PDF_TOTAL_MAX_BYTES,
  sanitizePdfFilename,
} from './pdf-range'

const PDF_TTL_MINUTES = 15
const MAX_ACTIVE_PER_USER = 8

export type PdfDownloadReadyResult = {
  token: string
  filename: string
  byteSize: number
  ready: true
  url: string
}

export type PdfDownloadChunkResult =
  | PdfDownloadReadyResult
  | { token: string; ready: false }

export type PdfDownloadMeta = {
  token: string
  filename: string
  byteSize: number
  chunkCount: number
}

export type PdfDownloadChunk = {
  byteOffset: number
  byteSize: number
  bytes: Uint8Array
}

async function pruneOldPdfDownloads(userId: string) {
  await query(
    `DELETE FROM pdf_downloads
     WHERE expires_at <= now()
        OR (NOT ready AND created_at < now() - interval '5 minutes')`,
  )
  await query(
    `DELETE FROM pdf_downloads
     WHERE user_id = $1
       AND token NOT IN (
         SELECT token FROM pdf_downloads
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2
       )`,
    [userId, MAX_ACTIVE_PER_USER - 1],
  )
}

export async function storeCompletePdfDownload(
  userId: string,
  rawFilename: unknown,
  bytes: Uint8Array,
): Promise<PdfDownloadReadyResult> {
  if (bytes.byteLength < 32 || bytes.byteLength > PDF_TOTAL_MAX_BYTES) {
    throw new HttpError(400, 'PDF 文件大小无效。')
  }
  if (!hasPdfMagic(bytes) || !hasPdfEof(bytes)) {
    throw new HttpError(400, 'PDF 文件格式无效。')
  }

  const chunkSize = 1_400_000
  const totalChunks = Math.ceil(bytes.byteLength / chunkSize)
  if (totalChunks === 1) {
    return createSinglePdfDownload(userId, rawFilename, bytes)
  }
  if (totalChunks > PDF_MAX_CHUNKS) {
    throw new HttpError(413, 'PDF 体积超出上限，请按专题筛选后再试。')
  }

  const filename = sanitizePdfFilename(rawFilename)
  const token = randomBytes(24).toString('base64url')

  await pruneOldPdfDownloads(userId)
  await query(
    `INSERT INTO pdf_downloads (token, user_id, filename, byte_size, chunk_count, ready, expires_at)
     VALUES ($1, $2, $3, $4, $5, false, now() + ($6 * interval '1 minute'))`,
    [token, userId, filename, bytes.byteLength, totalChunks, PDF_TTL_MINUTES],
  )

  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize
    const end = Math.min(bytes.byteLength, start + chunkSize)
    const slice = bytes.subarray(start, end)
    const base64 = Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength).toString('base64')
    await query(
      `INSERT INTO pdf_download_chunks (token, chunk_index, byte_offset, byte_size, data_base64)
       VALUES ($1, $2, $3, $4, $5)`,
      [token, i, start, slice.byteLength, base64],
    )
  }

  await query(
    `UPDATE pdf_downloads
     SET ready = true,
         expires_at = now() + ($2 * interval '1 minute')
     WHERE token = $1`,
    [token, PDF_TTL_MINUTES],
  )

  return {
    token,
    filename,
    byteSize: bytes.byteLength,
    ready: true,
    url: buildPdfDownloadUrl(token, filename),
  }
}

export async function createSinglePdfDownload(
  userId: string,
  rawFilename: unknown,
  bytes: Uint8Array,
): Promise<PdfDownloadReadyResult> {
  if (bytes.byteLength < 32 || bytes.byteLength > PDF_CHUNK_MAX_BYTES) {
    throw new HttpError(400, 'PDF 文件大小无效。')
  }
  if (!hasPdfMagic(bytes) || !hasPdfEof(bytes)) {
    throw new HttpError(400, 'PDF 文件格式无效。')
  }

  const filename = sanitizePdfFilename(rawFilename)
  const token = randomBytes(24).toString('base64url')
  const base64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')

  await pruneOldPdfDownloads(userId)
  await query(
    `INSERT INTO pdf_downloads (token, user_id, filename, byte_size, chunk_count, ready, expires_at)
     VALUES ($1, $2, $3, $4, 1, true, now() + ($5 * interval '1 minute'))`,
    [token, userId, filename, bytes.byteLength, PDF_TTL_MINUTES],
  )
  await query(
    `INSERT INTO pdf_download_chunks (token, chunk_index, byte_offset, byte_size, data_base64)
     VALUES ($1, 0, 0, $2, $3)`,
    [token, bytes.byteLength, base64],
  )

  return {
    token,
    filename,
    byteSize: bytes.byteLength,
    ready: true,
    url: buildPdfDownloadUrl(token, filename),
  }
}

export async function storePdfDownloadChunk({
  userId,
  token: existingToken,
  rawFilename,
  index,
  totalChunks,
  bytes,
}: {
  userId: string
  token: string | null
  rawFilename: unknown
  index: number
  totalChunks: number
  bytes: Uint8Array
}): Promise<PdfDownloadChunkResult> {
  if (!Number.isSafeInteger(totalChunks) || totalChunks < 1 || totalChunks > PDF_MAX_CHUNKS) {
    throw new HttpError(400, 'PDF 分片总数无效。')
  }
  if (!Number.isSafeInteger(index) || index < 0 || index >= totalChunks) {
    throw new HttpError(400, 'PDF 分片序号无效。')
  }
  if (bytes.byteLength < 1 || bytes.byteLength > PDF_CHUNK_MAX_BYTES) {
    throw new HttpError(400, 'PDF 分片大小无效。')
  }

  if (totalChunks === 1 && index === 0) {
    return createSinglePdfDownload(userId, rawFilename, bytes)
  }

  const base64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')

  if (index === 0) {
    if (!hasPdfMagic(bytes)) throw new HttpError(400, 'PDF 文件格式无效。')
    const filename = sanitizePdfFilename(rawFilename)
    const token = randomBytes(24).toString('base64url')

    await pruneOldPdfDownloads(userId)
    await query(
      `INSERT INTO pdf_downloads (token, user_id, filename, byte_size, chunk_count, ready, expires_at)
       VALUES ($1, $2, $3, $4, $5, false, now() + ($6 * interval '1 minute'))`,
      [token, userId, filename, bytes.byteLength, totalChunks, PDF_TTL_MINUTES],
    )
    await query(
      `INSERT INTO pdf_download_chunks (token, chunk_index, byte_offset, byte_size, data_base64)
       VALUES ($1, 0, 0, $2, $3)`,
      [token, bytes.byteLength, base64],
    )
    return { token, ready: false }
  }

  if (!existingToken || !PDF_TOKEN_PATTERN.test(existingToken)) {
    throw new HttpError(400, 'PDF 下载令牌无效。')
  }

  const [doc] = await query<{
    user_id: string
    filename: string
    chunk_count: number
    ready: boolean
  }>(
    `SELECT user_id, filename, chunk_count, ready
     FROM pdf_downloads
     WHERE token = $1 AND expires_at > now()`,
    [existingToken],
  )
  if (!doc || doc.user_id !== userId || doc.ready || doc.chunk_count !== totalChunks) {
    throw new HttpError(400, 'PDF 上传会话已失效，请重试。')
  }

  const [progress] = await query<{ stored_count: number; next_offset: number }>(
    `SELECT count(*)::int AS stored_count, COALESCE(sum(byte_size), 0)::int AS next_offset
     FROM pdf_download_chunks
     WHERE token = $1`,
    [existingToken],
  )
  if (!progress || progress.stored_count !== index) {
    throw new HttpError(409, 'PDF 分片顺序不匹配，请重试。')
  }

  const nextTotal = progress.next_offset + bytes.byteLength
  if (nextTotal > PDF_TOTAL_MAX_BYTES) {
    throw new HttpError(413, 'PDF 体积超出上限，建议在电脑端打开网站直接下载。')
  }

  const isLast = index === totalChunks - 1
  if (isLast && !hasPdfEof(bytes)) {
    throw new HttpError(400, 'PDF 文件不完整，请重试。')
  }

  await query(
    `INSERT INTO pdf_download_chunks (token, chunk_index, byte_offset, byte_size, data_base64)
     VALUES ($1, $2, $3, $4, $5)`,
    [existingToken, index, progress.next_offset, bytes.byteLength, base64],
  )
  await query(
    `UPDATE pdf_downloads
     SET byte_size = $2,
         ready = $3,
         expires_at = now() + ($4 * interval '1 minute')
     WHERE token = $1`,
    [existingToken, nextTotal, isLast, PDF_TTL_MINUTES],
  )

  if (isLast) {
    return {
      token: existingToken,
      filename: doc.filename,
      byteSize: nextTotal,
      ready: true,
      url: buildPdfDownloadUrl(existingToken, doc.filename),
    }
  }
  return { token: existingToken, ready: false }
}

export async function getPdfDownloadMeta(token: string): Promise<PdfDownloadMeta | null> {
  if (!PDF_TOKEN_PATTERN.test(token)) return null
  const [row] = await query<{
    token: string
    filename: string
    byte_size: number
    chunk_count: number
  }>(
    `SELECT token, filename, byte_size, chunk_count
     FROM pdf_downloads
     WHERE token = $1 AND ready = true AND expires_at > now()`,
    [token],
  )
  if (!row) return null
  return {
    token: row.token,
    filename: row.filename,
    byteSize: row.byte_size,
    chunkCount: row.chunk_count,
  }
}

export async function getPdfDownloadChunk(token: string, chunkIndex: number): Promise<PdfDownloadChunk | null> {
  const [row] = await query<{
    byte_offset: number
    byte_size: number
    data_base64: string
  }>(
    `SELECT byte_offset, byte_size, data_base64
     FROM pdf_download_chunks
     WHERE token = $1 AND chunk_index = $2`,
    [token, chunkIndex],
  )
  if (!row) return null
  const decoded = Buffer.from(row.data_base64, 'base64')
  return {
    byteOffset: row.byte_offset,
    byteSize: row.byte_size,
    bytes: new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength),
  }
}

export async function getPdfDownloadChunkIndexesForRange(
  token: string,
  start: number,
  end: number,
): Promise<number[]> {
  const rows = await query<{ chunk_index: number }>(
    `SELECT chunk_index
     FROM pdf_download_chunks
     WHERE token = $1
       AND byte_offset <= $3
       AND (byte_offset + byte_size) > $2
     ORDER BY chunk_index ASC`,
    [token, start, end],
  )
  return rows.map((row) => row.chunk_index)
}
