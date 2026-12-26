import { requireStudyAccount } from '@/features/auth/server'
import type { LibraryList } from '@/features/study/library-view'
import { questionExport, questionExportFilters, topics } from '@/server/content'
import { HttpError, parseBody, route } from '@/server/http'
import { storeCompletePdfDownload } from '@/server/pdf-downloads'
import { generateStudyHandoutVectorPdf } from '@/server/pdf-vector'

const VALID_LISTS = new Set<LibraryList>(['all', 'wrong', 'favorite'])

function asFilterString(value: unknown, maxLength: number): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new HttpError(400, '筛选参数无效。')
  const trimmed = value.trim()
  if (trimmed.length > maxLength) throw new HttpError(400, '筛选参数过长。')
  return trimmed
}

export const POST = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  const body = await parseBody(request, 4096)

  const rawList = typeof body.list === 'string' ? body.list : 'all'
  if (!VALID_LISTS.has(rawList as LibraryList)) {
    throw new HttpError(400, '题库列表类型无效。')
  }
  const list = rawList as LibraryList
  const topic = asFilterString(body.topic, 60)
  const type = asFilterString(body.type, 20)
  const rawStatus = asFilterString(body.status, 20)
  const q = asFilterString(body.q, 100)

  const effectiveStatus = list === 'wrong'
    ? 'wrong'
    : list === 'favorite'
      ? 'favorite'
      : rawStatus

  const syntheticUrl = new URL('https://export.local/api/me/questions-export')
  if (topic) syntheticUrl.searchParams.set('topic', topic)
  if (type) syntheticUrl.searchParams.set('type', type)
  if (q) syntheticUrl.searchParams.set('q', q)
  if (effectiveStatus) syntheticUrl.searchParams.set('status', effectiveStatus)

  const filters = questionExportFilters(syntheticUrl, Boolean(effectiveStatus))
  const [exported, allTopics] = await Promise.all([
    questionExport(filters, effectiveStatus ? user.id : null),
    topics(),
  ])

  if (exported.mode !== 'questions' || exported.questions.length === 0) {
    throw new HttpError(400, '当前筛选下没有可下载的题目。')
  }

  const pdf = await generateStudyHandoutVectorPdf(exported.questions, {
    list,
    topicId: filters.topic ?? '',
    type: (filters.type ?? '') as '' | 'single' | 'multiple',
    status: (filters.status ?? '') as '' | 'done' | 'undone' | 'wrong' | 'favorite',
    search: filters.q ?? '',
    topics: allTopics.topics,
    exportedAt: new Date(),
  })

  const saved = await storeCompletePdfDownload(user.id, pdf.filename, pdf.bytes)
  return {
    token: saved.token,
    filename: saved.filename,
    byteSize: saved.byteSize,
    questionCount: pdf.questionCount,
    pageCount: pdf.pageCount,
    url: saved.url,
  }
})
