import { lastItem, withTimeoutSignal } from '../../browser-compat.ts'

export type Topic = { id: string; name: string; count: number }
export type QuestionType = 'single' | 'multiple'
export type Option = { id: string; text: string; rationale?: string }
export type Source = { title: string; url: string; location: string }
export type Explanation = { answerIds: string[]; explanation: string; options: Option[]; sources: Source[] }
export type QuestionState = {
  attempted: boolean
  attemptCount?: number
  correctCount?: number
  isFavorite: boolean
  isWrong: boolean
}
export type Question = {
  id: string
  type: QuestionType
  stem: string
  topicId: string
  contentRevision?: string
  options: Option[]
  answerIds?: string[]
  explanation?: string
  sources?: Source[]
} & Partial<QuestionState>
export type QuestionPage = { questions: Question[]; nextCursor: string | null; total?: number }
export type Status = 'done' | 'undone' | 'wrong' | 'favorite'
export type StudyStats = { attempted: number; wrong: number; favorites: number; preferences?: Record<string, unknown> }
export type Attempt = { eventId: string; questionId: string; optionIds: string[]; mode: 'practice'; contentRevision?: string }

const shardName = /^\/bank\/pages\/([0-9a-f]{64})\.json$/
const searchAssetName = /^\/bank\/search\/([0-9a-f]{64})\.json$/
const explanationPathPattern = /^\/api\/public\/questions\/([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})\/explanation$/i
const manifestUrl = '/bank/manifest.json'
const bankReleaseUrl = '/api/public/bank-release'
let needsPreviewCookie = false

function previewGate(response: Response) {
  return response.status === 401 && response.headers.get('content-type')?.includes('text/html')
}

async function fetchPublic(path: string, options: RequestInit) {
  if (!needsPreviewCookie) {
    const anonymous = await fetch(path, { ...options, credentials: 'omit' })
    if (!previewGate(anonymous)) return anonymous
  }

  // Makers preview access uses a browser cookie even on otherwise public routes.
  const authorized = await fetch(path, { ...options, credentials: 'same-origin', cache: 'no-store' })
  if (authorized.ok) needsPreviewCookie = true
  return authorized
}

export class StudyRequestError extends Error {
  readonly status: number

  constructor(status: number, message?: string) {
    super(message ?? (status === 401 || status === 403 ? '登录状态已变更，请重新登录。' : '请求失败，请重试。'))
    this.status = status
  }
}

export function questionUrl({ topic, type, q, cursor, offset, limit, practice, status, random, personal }: {
  topic?: string
  type?: QuestionType | ''
  q?: string
  cursor?: string | null
  offset?: number
  limit?: number
  practice?: boolean
  status?: Status | ''
  random?: boolean | string
  personal?: boolean
}) {
  const params = new URLSearchParams()
  if (topic) params.set('topic', topic)
  if (type) params.set('type', type)
  if (q) params.set('q', q)
  if (cursor) params.set('cursor', cursor)
  else if (offset !== undefined) params.set('offset', String(offset))
  if (limit) params.set('limit', String(limit))
  if (practice) params.set('mode', 'practice')
  if (random) params.set('random', typeof random === 'string' ? random : '1')
  if (status) params.set('status', status)
  return `/api/${personal || status ? 'me' : 'public'}/questions?${params}`
}

export async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isPublic = path.startsWith('/api/public/') || path === manifestUrl || shardName.test(path) || searchAssetName.test(path)
  const { signal, cleanup } = withTimeoutSignal(15_000, options.signal)
  const requestOptions: RequestInit = {
    cache: isPublic ? 'default' : 'no-store',
    ...options,
    signal,
  }
  try {
    const response = await (isPublic
      ? fetchPublic(path, requestOptions)
      : fetch(path, { ...requestOptions, credentials: 'same-origin' }))
    if (!response.ok) {
      if (previewGate(response)) {
        throw new StudyRequestError(response.status, '预览访问已过期，请从部署控制台重新打开预览。')
      }
      const body: unknown = await response.json().catch(() => null)
      const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : undefined
      throw new StudyRequestError(response.status, message)
    }
    if (response.status === 204) return undefined as T
    return await response.json() as Promise<T>
  } finally {
    cleanup()
  }
}

export function writeJson<T>(path: string, userId: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown, keepalive = false) {
  const headers: Record<string, string> = { 'X-Study-Account': userId }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return requestJson<T>(path, { method, headers, keepalive, body: body === undefined ? undefined : JSON.stringify(body) })
}

const publicPages = new Map<string, { value: unknown; expiresAt: number }>()
const publicRequests = new Map<string, Promise<unknown>>()
export const libraryPageSize = 20
const sha256 = /^[0-9a-f]{64}$/
export const topicIdPattern = /^[a-z0-9][a-z0-9-]{0,49}$/
const cursorPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
export const practiceBankPageSize = 15
const pageSize = practiceBankPageSize
type Group = { total: number; pages: string[] }
type BankManifest = { release: string; topics: Topic[]; pageSize: 15; groups: Record<string, Group>; catalog?: string }
type BankRead =
  | { kind: 'topics' }
  | { kind: 'practice'; group: string; offset: number; cursor?: string }
  | { kind: 'library'; group: string; offset: number; limit: number }
  | { kind: 'search'; topic: string | null; type: QuestionType | null; q: string | null; offset: number; limit: number }
  | { kind: 'explanation'; id: string }
type IndexedQuestion = { question: Question; searchText: string }

const knownCursors = new Map<string, number>()
const shardCache = new Map<string, QuestionPage>()
const shardRequests = new Map<string, Promise<QuestionPage>>()
const bankExplanations = new Map<string, { revision: string; explanation: Explanation }>()
let catalogCache: { release: string; items: IndexedQuestion[] } | null = null
let catalogRequest: Promise<IndexedQuestion[] | null> | null = null
let manifest: BankManifest | null = null
let manifestExpires = 0
let manifestAvailable = false
let manifestRequest: Promise<BankManifest | null> | null = null
let watchOnline = false
let cacheEpoch = 0
export const bankReleaseEvent = 'study-bank-release'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function validManifest(value: unknown): value is BankManifest {
  if (!isRecord(value) || typeof value.release !== 'string' || !sha256.test(value.release)
    || value.pageSize !== pageSize || !Array.isArray(value.topics) || !isRecord(value.groups)) return false
  if (value.catalog !== undefined && (typeof value.catalog !== 'string' || !searchAssetName.test(value.catalog))) return false
  const ids = new Set<string>()
  for (const topic of value.topics) {
    if (!isRecord(topic) || typeof topic.id !== 'string' || !topicIdPattern.test(topic.id) || ids.has(topic.id)
      || typeof topic.name !== 'string' || !topic.name.trim() || typeof topic.count !== 'number'
      || !Number.isSafeInteger(topic.count) || topic.count < 0) return false
    ids.add(topic.id)
  }

  function validGroup(group: unknown, total: number) {
    return isRecord(group) && group.total === total && Array.isArray(group.pages)
      && group.pages.length === Math.ceil(total / pageSize)
      && group.pages.every((path) => typeof path === 'string' && shardName.test(path))
  }

  const total = value.topics.reduce((sum, topic) => sum + topic.count, 0)
  return validGroup(value.groups._all, total) && value.topics.every((topic) => validGroup((value.groups as Record<string, unknown>)[topic.id], topic.count))
}

function resetPublicPages() {
  cacheEpoch += 1
  publicPages.clear()
  publicRequests.clear()
  knownCursors.clear()
  shardCache.clear()
  shardRequests.clear()
  bankExplanations.clear()
  catalogCache = null
  catalogRequest = null
}

function rememberExplanations(questions: readonly Question[]) {
  for (const item of questions) {
    if (item.contentRevision && item.answerIds?.length && item.explanation) {
      bankExplanations.set(item.id, {
        revision: item.contentRevision,
        explanation: { answerIds: item.answerIds, explanation: item.explanation, options: item.options, sources: item.sources ?? [] },
      })
    }
  }
}

function stripLibraryQuestion(question: Question): Question {
  return {
    id: question.id,
    type: question.type,
    stem: question.stem,
    topicId: question.topicId,
    ...(question.contentRevision ? { contentRevision: question.contentRevision } : {}),
    ...(question.answerIds ? { answerIds: question.answerIds } : {}),
    options: question.options.map(({ id, text }) => ({ id, text })),
  }
}

function bankSelection(path: string): BankRead | null {
  if (path === '/api/public/topics') return { kind: 'topics' }
  const explanationMatch = explanationPathPattern.exec(path)
  if (explanationMatch) return { kind: 'explanation', id: explanationMatch[1].toLowerCase() }
  if (!path.startsWith('/api/public/questions?')) return null
  const params = new URLSearchParams(path.split('?')[1])
  if ([...params.keys()].some((key) => params.getAll(key).length !== 1)) return null
  if (params.has('mode')) {
    const allowedKeys = new Set(['topic', 'offset', 'cursor', 'limit', 'mode'])
    if ([...params.keys()].some((key) => !allowedKeys.has(key))
      || params.get('mode') !== 'practice' || params.get('limit') !== String(pageSize)) return null
    const group = params.get('topic') ?? '_all'
    const cursor = params.get('cursor') ?? undefined
    const offsetText = params.get('offset') ?? '0'
    const offset = Number(offsetText)
    if ((group !== '_all' && !topicIdPattern.test(group)) || (cursor && (!cursorPattern.test(cursor) || params.has('offset')))
      || !/^\d+$/.test(offsetText) || !Number.isSafeInteger(offset) || offset % pageSize !== 0) return null
    return { kind: 'practice', group, offset, cursor }
  }
  const libraryKeys = new Set(['topic', 'type', 'q', 'offset', 'limit'])
  if ([...params.keys()].some((key) => !libraryKeys.has(key))) return null
  const topic = params.get('topic')
  const type = params.get('type')
  const rawQuery = params.get('q')
  const q = rawQuery?.normalize('NFKC').toLowerCase().trim() || null
  const offsetText = params.get('offset') ?? '0'
  const limitText = params.get('limit') ?? String(pageSize)
  const offset = Number(offsetText)
  const limit = Number(limitText)
  if ((topic !== null && !topicIdPattern.test(topic))
    || (type !== null && type !== 'single' && type !== 'multiple')
    || (q !== null && q.length > 100)
    || !/^\d+$/.test(offsetText) || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000
    || !/^\d+$/.test(limitText) || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) return null
  if (!type && !q) return { kind: 'library', group: topic ?? '_all', offset, limit }
  return { kind: 'search', topic, type: type as QuestionType | null, q, offset, limit }
}

function refreshManifest(): Promise<BankManifest | null> {
  if (manifestRequest) return manifestRequest
  const { signal, cleanup } = withTimeoutSignal(6000)
  const options: RequestInit = {
    cache: 'no-cache', redirect: 'error', signal,
  }
  manifestRequest = Promise.all([
    requestJson<unknown>(manifestUrl, options),
    requestJson<unknown>(bankReleaseUrl, options),
  ]).then(([response, active]) => {
    if (!validManifest(response)) throw new Error('Invalid bank manifest')
    if (!isRecord(active) || active.release !== response.release) {
      const hadManifest = manifestAvailable
      manifest = null
      manifestAvailable = false
      manifestExpires = Date.now() + 5_000
      if (hadManifest) {
        resetPublicPages()
        window.dispatchEvent(new Event(bankReleaseEvent))
      }
      return null
    }
    const changed = Boolean(manifest && manifest.release !== response.release)
    manifest = response
    manifestAvailable = true
    manifestExpires = Date.now() + 300_000
    if (changed) {
      resetPublicPages()
      window.dispatchEvent(new Event(bankReleaseEvent))
    }
    return response
  }).catch(() => {
    if (!manifestAvailable) manifestExpires = Date.now() + 5_000
    else manifestExpires = Date.now() + 30_000
    return manifestAvailable ? manifest : null
  }).finally(() => {
    cleanup()
    manifestRequest = null
  })
  return manifestRequest
}

async function getManifest(): Promise<BankManifest | null> {
  if (!navigator.onLine) return manifest
  if (Date.now() < manifestExpires) return manifestAvailable ? manifest : null
  if (manifest && manifestAvailable) {
    // Stale-while-revalidate: keep navigation instantaneous while validating releases in the background.
    void refreshManifest()
    return manifest
  }
  return refreshManifest()
}

function validBankQuestion(question: unknown, group: string): question is Question {
  return isRecord(question) && typeof question.id === 'string' && cursorPattern.test(question.id)
    && typeof question.stem === 'string' && (question.type === 'single' || question.type === 'multiple')
    && typeof question.topicId === 'string' && topicIdPattern.test(question.topicId) && (group === '_all' || question.topicId === group)
    && typeof question.contentRevision === 'string' && sha256.test(question.contentRevision)
    && typeof question.explanation === 'string' && Array.isArray(question.options) && question.options.length >= 2
    && Array.isArray(question.answerIds) && Array.isArray(question.sources)
}

export function validPage(value: unknown, expectedCount: number, group: string, lastPage: boolean): value is QuestionPage {
  if (!isRecord(value) || !Array.isArray(value.questions) || value.questions.length !== expectedCount) return false
  const questions = value.questions as unknown[]
  const last = lastItem(questions) as Record<string, unknown> | undefined
  return value.nextCursor === (lastPage ? null : last?.id)
    && questions.every((question) => validBankQuestion(question, group))
}

async function fetchVerifiedAsset(asset: string, digest: string, timeoutMs: number): Promise<unknown> {
  if (!globalThis.crypto?.subtle) throw new Error('SubtleCrypto unavailable')
  const { signal, cleanup } = withTimeoutSignal(timeoutMs)
  try {
    const response = await fetchPublic(asset, { cache: 'force-cache', redirect: 'error', signal })
    if (!response.ok) throw new Error('Bank asset unavailable')
    const bytes = await response.arrayBuffer()
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    const checked = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    if (checked !== digest) throw new Error('Bank asset digest mismatch')
    return JSON.parse(new TextDecoder().decode(bytes))
  } finally {
    cleanup()
  }
}

async function loadBankShard(index: BankManifest, groupName: string, position: number): Promise<QuestionPage> {
  const group = index.groups[groupName]
  const asset = group?.pages[position]
  if (!group || !asset) throw new Error('Bank shard missing')
  const cached = shardCache.get(asset)
  if (cached) return cached
  const existing = shardRequests.get(asset)
  if (existing) return existing
  const epoch = cacheEpoch
  const digest = shardName.exec(asset)?.[1]
  if (!digest) throw new Error('Invalid bank page path')
  const request = fetchVerifiedAsset(asset, digest, 8000).then((page) => {
    if (manifest?.release !== index.release
      || !validPage(page, Math.min(pageSize, group.total - position * pageSize), groupName, position === group.pages.length - 1)) {
      throw new Error('Invalid bank page')
    }
    if (epoch === cacheEpoch) {
      shardCache.set(asset, page)
      if (shardCache.size > 48) {
        const oldest = shardCache.keys().next().value
        if (oldest) shardCache.delete(oldest)
      }
      rememberExplanations(page.questions)
    }
    if (page.nextCursor) knownCursors.set(`${groupName}:${page.nextCursor}`, position + 1)
    return page
  }).finally(() => {
    if (shardRequests.get(asset) === request) shardRequests.delete(asset)
  })
  shardRequests.set(asset, request)
  return request
}

async function loadBankCatalog(index: BankManifest): Promise<IndexedQuestion[] | null> {
  if (!index.catalog) return null
  if (catalogCache?.release === index.release) return catalogCache.items
  if (catalogRequest) return catalogRequest
  const digest = searchAssetName.exec(index.catalog)?.[1]
  if (!digest) return null
  const epoch = cacheEpoch
  catalogRequest = fetchVerifiedAsset(index.catalog, digest, 12_000).then((payload) => {
    if (manifest?.release !== index.release || !isRecord(payload) || !Array.isArray(payload.questions)
      || payload.questions.length !== index.groups._all.total
      || !payload.questions.every((item) => validBankQuestion(item, '_all'))) {
      throw new Error('Invalid bank search catalog')
    }
    const questions = payload.questions as Question[]
    const items = questions.map((question) => ({
      question,
      searchText: [question.stem, ...question.options.map((option) => option.text)].join('\n').normalize('NFKC').toLowerCase(),
    }))
    if (epoch === cacheEpoch) {
      catalogCache = { release: index.release, items }
      rememberExplanations(questions)
    }
    return items
  }).catch(() => null).finally(() => { catalogRequest = null })
  return catalogRequest
}

async function readBank(path: string, selection: BankRead) {
  const index = await getManifest()
  if (!index) return requestJson<unknown>(path)
  if (selection.kind === 'topics') return { topics: index.topics }
  if (selection.kind === 'explanation') {
    const cached = bankExplanations.get(selection.id)
    if (cached) return cached.explanation
    return requestJson<unknown>(path)
  }
  if (selection.kind === 'practice') {
    const group = index.groups[selection.group]
    const position = selection.cursor ? knownCursors.get(`${selection.group}:${selection.cursor}`) : selection.offset / pageSize
    if (!group || position === undefined) return requestJson<unknown>(path)
    if (!group.pages[position]) return { questions: [], nextCursor: null, total: group.total }
    try {
      const page = await loadBankShard(index, selection.group, position)
      return { ...page, total: group.total }
    } catch {
      return requestJson<unknown>(path)
    }
  }
  if (selection.kind === 'library') {
    const group = index.groups[selection.group]
    if (!group) return requestJson<unknown>(path)
    if (selection.offset >= group.total) return { questions: [], nextCursor: null, total: group.total }
    const startPage = Math.floor(selection.offset / pageSize)
    const endPage = Math.min(group.pages.length - 1, Math.floor((selection.offset + selection.limit - 1) / pageSize))
    try {
      const pages = await Promise.all(
        Array.from({ length: endPage - startPage + 1 }, (_, delta) => loadBankShard(index, selection.group, startPage + delta)),
      )
      const combined = pages.flatMap((page) => page.questions)
      const startOffset = selection.offset - startPage * pageSize
      const sliced = combined.slice(startOffset, startOffset + selection.limit).map(stripLibraryQuestion)
      const hasMore = selection.offset + sliced.length < group.total
      return { questions: sliced, nextCursor: hasMore ? lastItem(sliced)?.id ?? null : null, total: group.total }
    } catch {
      return requestJson<unknown>(path)
    }
  }
  const items = await loadBankCatalog(index)
  if (!items) return requestJson<unknown>(path)
  const matched: Question[] = []
  for (const { question, searchText } of items) {
    if (selection.topic && question.topicId !== selection.topic) continue
    if (selection.type && question.type !== selection.type) continue
    if (selection.q && !searchText.includes(selection.q)) continue
    matched.push(question)
  }
  const sliced = matched.slice(selection.offset, selection.offset + selection.limit).map(stripLibraryQuestion)
  const hasMore = selection.offset + sliced.length < matched.length
  return { questions: sliced, nextCursor: hasMore ? lastItem(sliced)?.id ?? null : null, total: matched.length }
}

function watchBankConnection() {
  if (watchOnline) return
  watchOnline = true
  window.addEventListener('online', () => {
    const previousRelease = manifest?.release
    manifestExpires = 0
    resetPublicPages()
    void refreshManifest().then((next) => {
      if (!next || next.release === previousRelease || !previousRelease) window.dispatchEvent(new Event(bankReleaseEvent))
    })
  })
}

export function cachedPublic<T>(path: string): T | undefined {
  const cached = publicPages.get(path)
  if (!cached || typeof window === 'undefined') return
  if (!navigator.onLine || (cached.expiresAt > Date.now() && (!bankSelection(path) || manifestAvailable || manifestExpires > Date.now()))) {
    return cached.value as T
  }
}

export function rememberPublicPage(path: string, value: unknown) {
  publicPages.delete(path)
  publicPages.set(path, { value, expiresAt: Date.now() + 300_000 })
  if (path.startsWith('/api/public/questions?') && new URLSearchParams(path.split('?')[1]).get('mode') === 'practice') {
    const page = value as QuestionPage
    if (Array.isArray(page?.questions)) rememberExplanations(page.questions)
  }
  if (publicPages.size > 64) {
    const first = publicPages.keys().next().value
    if (first) publicPages.delete(first)
  }
}

export function cachedQuestionExplanation(question: Pick<Question, 'id' | 'contentRevision'>): Explanation | undefined {
  if (!question.contentRevision) return
  const direct = bankExplanations.get(question.id)
  if (direct && direct.revision === question.contentRevision) return direct.explanation
  for (const [path, { value }] of publicPages) {
    if (!path.startsWith('/api/public/questions?') || new URLSearchParams(path.split('?')[1]).get('mode') !== 'practice') continue
    const page = value as QuestionPage
    if (!Array.isArray(page?.questions)) continue
    const cached = page.questions.find((item) => item.id === question.id && item.contentRevision === question.contentRevision)
    if (cached?.answerIds?.length && cached.explanation) {
      return { answerIds: cached.answerIds, explanation: cached.explanation, options: cached.options, sources: cached.sources ?? [] }
    }
  }
}

export async function readPublic<T>(path: string): Promise<T> {
  if (new URLSearchParams(path.split('?')[1]).get('random') === '1') return requestJson<T>(path, { cache: 'no-store' })
  const bank = bankSelection(path)
  if (bank) watchBankConnection()
  const cached = cachedPublic<T>(path)
  if (cached !== undefined) return cached
  const existing = publicRequests.get(path)
  if (existing) return existing as Promise<T>

  const epoch = cacheEpoch
  const request = (bank ? readBank(path, bank) : requestJson<T>(path)).then((value) => {
    if (epoch !== cacheEpoch) return value
    rememberPublicPage(path, value)
    return value
  }).finally(() => {
    if (publicRequests.get(path) === request) publicRequests.delete(path)
  })
  publicRequests.set(path, request)
  return request as Promise<T>
}

export function letter(index: number) {
  return String.fromCharCode(65 + index)
}

export function answerLetters(options: readonly Option[], ids: readonly string[]) {
  return options.flatMap((option, index) => ids.includes(option.id) ? [letter(index)] : []).join('、')
}

type QuestionExportResponse =
  | { mode: 'ids'; release: string | null; ids: string[]; total: number }
  | { mode: 'questions'; release: string | null; questions: Question[]; total: number }

function exportUrl({ topic, type, q, status, personal, idsOnly, release }: {
  topic?: string
  type?: QuestionType | ''
  q?: string
  status?: Status | ''
  personal?: boolean
  idsOnly?: boolean
  release?: string
}) {
  const params = new URLSearchParams()
  if (topic) params.set('topic', topic)
  if (type) params.set('type', type)
  if (q) params.set('q', q)
  if (status) params.set('status', status)
  if (idsOnly) params.set('idsOnly', '1')
  if (release) params.set('release', release)
  const queryText = params.toString()
  const base = `/api/${personal || status ? 'me' : 'public'}/questions-export`
  return queryText ? `${base}?${queryText}` : base
}

/**
 * Fetches ALL matching questions (with full answerIds, explanations & option rationales)
 * for PDF handout export. Avoids cold-downloading the 1.2MB full-bank catalog on mobile
 * when exporting smaller personal/filtered slices; uses warm RAM catalog when already loaded.
 */
export async function exportLibraryQuestions({
  topic,
  type,
  q,
  status,
  userId,
}: {
  topic?: string
  type?: QuestionType | ''
  q?: string
  status?: Status | ''
  userId: string
}): Promise<Question[]> {
  const normalizedQuery = q?.normalize('NFKC').toLowerCase().trim() || ''
  const warmIndex = manifestAvailable && manifest ? manifest : null
  const warmCatalog = warmIndex && catalogCache?.release === warmIndex.release ? catalogCache.items : null

  if (!status) {
    let catalog = warmCatalog
    // Only cold-download the entire CDN catalog when exporting the full unfiltered bank.
    if (!catalog && !topic && !type && !normalizedQuery) {
      const index = warmIndex ?? await getManifest().catch(() => null)
      catalog = index ? await loadBankCatalog(index) : null
    }
    if (catalog) {
      const matched: Question[] = []
      for (const { question, searchText } of catalog) {
        if (topic && question.topicId !== topic) continue
        if (type && question.type !== type) continue
        if (normalizedQuery && !searchText.includes(normalizedQuery)) continue
        matched.push(question)
      }
      return matched
    }
    const response = await requestJson<QuestionExportResponse>(
      exportUrl({ topic, type, q: normalizedQuery || undefined }),
      { cache: 'no-store' },
    )
    return response.mode === 'questions' ? response.questions : []
  }

  const headers = { 'X-Study-Account': userId }
  if (warmIndex && warmCatalog) {
    const idResponse = await requestJson<QuestionExportResponse>(
      exportUrl({ topic, type, q: normalizedQuery || undefined, status, personal: true, idsOnly: true, release: warmIndex.release }),
      { headers, cache: 'no-store' },
    )
    if (idResponse.mode === 'questions') return idResponse.questions
    const byId = new Map(warmCatalog.map(({ question }) => [question.id, question]))
    const resolved: Question[] = []
    let missing = false
    for (const id of idResponse.ids) {
      const hit = byId.get(id)
      if (!hit) {
        missing = true
        break
      }
      resolved.push(hit)
    }
    if (!missing) return resolved
  }

  const fullResponse = await requestJson<QuestionExportResponse>(
    exportUrl({ topic, type, q: normalizedQuery || undefined, status, personal: true }),
    { headers, cache: 'no-store' },
  )
  return fullResponse.mode === 'questions' ? fullResponse.questions : []
}
