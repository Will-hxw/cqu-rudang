import 'server-only'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { cache } from 'react'
import { siteConfig } from '@/config/site'
import { practiceBankPageSize, questionUrl, type QuestionPage, type Topic, validManifest, validPage } from '@/features/study/api'
import { practiceUndonePreference } from '@/features/study/practice-undone'
import { bankRelease } from './content'
import { readStudyPreferences, studyStats } from './learning'

export type PracticeBootstrap = { topics: Topic[]; page?: { path: string; data: QuestionPage } }

const bankRoot = join(process.cwd(), 'public', 'bank')
const shardPattern = /^\/bank\/pages\/([a-f0-9]{64})\.json$/
const pageSize = practiceBankPageSize

type Manifest = NonNullable<ReturnType<typeof parseValidManifest>>
let cachedManifest: { signature: string; value: Manifest } | null = null
const verifiedShardCache = new Map<string, QuestionPage>()
const maxVerifiedShards = 64

function parseValidManifest(value: unknown) {
  return validManifest(value) ? value : null
}

export function initialServerTimestampMs(): number {
  return Date.now()
}

export const initialStudyStats = cache((userId: string) => studyStats(userId).catch(() => null))
export const initialStudyPreferences = cache((userId: string) => readStudyPreferences(userId).catch(() => null))
export const initialStudyPreferencesFromStats = cache((userId: string) =>
  initialStudyStats(userId).then((stats) => (stats ? (stats.preferences ?? {}) : initialStudyPreferences(userId))),
)

async function releaseManifest(): Promise<Manifest | null> {
  const manifestPath = join(bankRoot, 'manifest.json')
  try {
    const info = await stat(manifestPath)
    const signature = `${info.mtimeMs}:${info.size}`
    if (cachedManifest?.signature === signature) return cachedManifest.value
    const value: unknown = JSON.parse(await readFile(manifestPath, 'utf8'))
    const parsed = parseValidManifest(value)
    if (!parsed) return null
    cachedManifest = { signature, value: parsed }
    return parsed
  } catch {
    return null
  }
}

async function readVerifiedShard(digest: string, expectedCount: number, group: string, lastPage: boolean): Promise<QuestionPage | null> {
  const cacheKey = `${digest}:${group}:${expectedCount}:${lastPage ? 1 : 0}`
  const hit = verifiedShardCache.get(cacheKey)
  if (hit) {
    verifiedShardCache.delete(cacheKey)
    verifiedShardCache.set(cacheKey, hit)
    return hit
  }
  const bytes = await readFile(join(bankRoot, 'pages', `${digest}.json`))
  if (createHash('sha256').update(bytes).digest('hex') !== digest) return null
  const data: unknown = JSON.parse(bytes.toString('utf8'))
  if (!validPage(data, expectedCount, group, lastPage)) return null
  verifiedShardCache.set(cacheKey, data)
  if (verifiedShardCache.size > maxVerifiedShards) {
    const oldest = verifiedShardCache.keys().next().value
    if (oldest) verifiedShardCache.delete(oldest)
  }
  return data
}

export const initialStudyTopics = cache(async (): Promise<{ topics: Topic[] } | null> => {
  const [manifest, active] = await Promise.all([releaseManifest(), bankRelease().catch(() => null)])
  if (!manifest || active?.release !== manifest.release) return null
  return { topics: manifest.topics }
})

export async function initialPracticeBank(userId: string): Promise<PracticeBootstrap | null> {
  const [manifest, preferences, active] = await Promise.all([
    releaseManifest(), initialStudyPreferencesFromStats(userId), bankRelease().catch(() => null),
  ])
  if (!manifest || active?.release !== manifest.release) return null
  const topics = manifest.topics
  if (!preferences) return { topics }
  const practice = preferences.practice as { mode?: string; topic?: string } | undefined
  // Mirror the client: unknown or retired modes (e.g. the former sequential mode) open topic practice.
  const mode = siteConfig.practiceModes.find(({ id }) => id === practice?.mode)?.id ?? 'topic'
  if (preferences[practiceUndonePreference] === true || mode !== 'topic') return { topics }

  const selected = topics.find(({ id }) => id === practice?.topic) ?? topics.find(({ count }) => count > 0) ?? topics[0]
  const topic = selected?.id
  if (!topic) return { topics }
  const group = topic
  const bank = manifest.groups[group]
  if (!bank?.total) return { topics }
  const saved = preferences[`practice-position:topic:${topic}`]
  const index = typeof saved === 'number' && Number.isSafeInteger(saved) && saved >= 0 && saved < bank.total ? saved : 0
  const pageIndex = Math.floor(index / pageSize)
  const offset = pageIndex * pageSize
  const digest = shardPattern.exec(bank.pages[pageIndex])?.[1]
  if (!digest) return { topics }

  try {
    const data = await readVerifiedShard(digest, Math.min(pageSize, bank.total - offset), group, pageIndex === bank.pages.length - 1)
    if (data) {
      return { topics, page: { path: questionUrl({ topic, offset, limit: pageSize, practice: true }), data: { ...data, total: bank.total } } }
    }
  } catch { /* The client can load the question batch from the CDN or the public API. */ }
  return { topics }
}
