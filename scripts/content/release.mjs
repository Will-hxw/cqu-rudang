import { mkdir, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { duplicateCandidates, practiceApproved, questionRevision, readCatalog, sha256, validateCatalog } from './catalog.mjs'

export const PAGE_SIZE = 15

function distribution(items) {
  const byTypeAndOptions = {}
  for (const item of items) {
    const size = item.options.length
    const key = `${item.type}/${size}`
    const stats = byTypeAndOptions[key] ??= {
      count: 0, allSelected: 0, positions: Array(size).fill(0), unlockedPositions: Array(size).fill(0),
      answerSizes: {}, combinations: {},
    }
    stats.count++
    const positions = item.options.flatMap((option, index) => item.answerIds.includes(option.id) ? [index] : [])
    for (const index of positions) {
      stats.positions[index]++
      if (!item.orderLocked) stats.unlockedPositions[index]++
    }
    stats.allSelected += Number(size === positions.length)
    stats.answerSizes[positions.length] = (stats.answerSizes[positions.length] || 0) + 1
    const combination = positions.map(index => String.fromCharCode(65 + index)).join('')
    stats.combinations[combination] = (stats.combinations[combination] || 0) + 1
  }
  return {
    total: items.length,
    emotionOnly: items.filter(item => item.emotionOnly).length,
    multiple: items.filter(item => item.type === 'multiple').length,
    allSelected: items.filter(item => item.type === 'multiple' && item.answerIds.length === item.options.length).length,
    byTypeAndOptions,
  }
}

export function qualityReport(catalog, indexes) {
  const ready = catalog.questions.filter(item => item.state === 'ready')
  const byTopic = Object.fromEntries(catalog.topics.map(topic => [topic.id, ready.filter(item => item.topicId === topic.id)]))
  const stats = Object.fromEntries([['_all', ready], ...Object.entries(byTopic)].map(([key, data]) => [key, distribution(data)]))
  const covered = new Set(ready.flatMap(item => [item.knowledgePointId, ...item.relatedKnowledgePointIds]))
  const missingCore = catalog.points.filter(point => point.importance === 'core' && !covered.has(point.id))
  const missingGeneral = catalog.points.filter(point => point.importance === 'general' && !covered.has(point.id))
  const problems = []
  const practicePending = ready.filter(item => !practiceApproved(item, indexes.practiceIndex))
  const practiceReady = ready.length - practicePending.length

  if (practicePending.length) problems.push('有 ' + practicePending.length + ' 道事实双审题尚未通过考法复核。')
  for (const topic of catalog.topics) {
    if (topic.active && !catalog.points.some(point => point.topicId === topic.id && point.importance === 'core')) {
      problems.push(`${topic.id} 缺已确认的核心知识点清单。`)
    }
    if (topic.active && !byTopic[topic.id].length) problems.push(`${topic.id} 尚无可发布题目。`)
  }
  if (missingCore.length) problems.push(`有 ${missingCore.length} 个核心知识点尚未覆盖。`)
  if (new Set(ready.map(item => item.knowledgePointId)).size !== ready.length) {
    problems.push('多道发布题共用同一主知识点。')
  }
  for (const [group, value] of Object.entries(stats)) {
    if (value.emotionOnly) problems.push(`${group} 有仅靠情绪线索可作答的题。`)
    if (value.allSelected) problems.push(`${group} 有缺少干扰项的多选题。`)
    const fourSingle = value.byTypeAndOptions['single/4']
    if (fourSingle) {
      const counts = fourSingle.unlockedPositions
      const total = counts.reduce((sum, count) => sum + count, 0)
      if (counts.some(count => count < Math.floor(total / 4) - 1 || count > Math.ceil(total / 4) + 1)) {
        problems.push(`${group} 四选单选答案位置分布超出允许偏差。`)
      }
    }
    const fourMulti = value.byTypeAndOptions['multiple/4']
    if (fourMulti && (group === '_all' || fourMulti.count >= 20)) {
      const partial = fourMulti.count - fourMulti.allSelected
      const hits = fourMulti.positions.reduce((sum, count) => sum + count, 0)
      if (partial && [2, 3].some(size => (fourMulti.answerSizes[size] || 0) / partial < .30)) {
        problems.push(`${group} 四选多选的两项、三项正确题占比须分别达到 30%。`)
      }
      if (fourMulti.count >= 20 && fourMulti.positions.some(count => count / hits < .20 || count / hits > .30)) {
        problems.push(`${group} 四选多选正确位置份额超出 20%–30%。`)
      }
    }
  }
  const candidates = duplicateCandidates(ready)
  const unresolved = new Set()
  for (const candidate of candidates) {
    if (candidate.exact || indexes.duplicateIndex.get(candidate.pair)?.disposition !== 'distinct') unresolved.add(candidate.pair)
  }
  const readyIds = new Set(ready.map(item => item.id))
  for (const [pair, resolution] of indexes.duplicateIndex) {
    if (readyIds.has(resolution.a) && readyIds.has(resolution.b) && resolution.disposition !== 'distinct') unresolved.add(pair)
  }
  if (unresolved.size) problems.push(`有 ${unresolved.size} 个拟发布题对重复或尚未完成去重处置。`)
  return {
    stats,
    coverage: { total: catalog.points.length, covered: covered.size, missingCore, missingGeneral },
    review: { ready: ready.length, draft: catalog.questions.filter(item => item.state === 'draft').length,
      withdrawn: catalog.questions.filter(item => item.state === 'withdrawn').length, practiceReady },
    duplicateCandidates: candidates,
    unresolvedDuplicates: [...unresolved],
    problems,
  }
}

export function makeRelease(catalog, indexes) {
  const published = catalog.questions.filter(item => practiceApproved(item, indexes.practiceIndex))
    .sort((a, b) => indexes.orderIndex.get(a.id) - indexes.orderIndex.get(b.id))
  const questions = published.map(item => {
    const references = item.evidence.concat(item.options.flatMap(option => option.evidence))
    const sources = new Map()
    for (const reference of references) {
      const source = indexes.sourceIndex.get(reference.sourceId)
      sources.set(`${source.id}:${reference.location}`, { title: source.title, url: source.url, location: reference.location })
    }
    return {
      id: item.id, type: item.type, stem: item.stem, topicId: item.topicId,
      contentRevision: questionRevision(item),
      options: item.options.map(({ id, text, rationale }) => ({ id, text, rationale })),
      answerIds: item.answerIds, explanation: item.explanation, sources: [...sources.values()],
    }
  })
  const files = new Map()
  function split(items) {
    const pages = []
    for (let index = 0; index < items.length; index += PAGE_SIZE) {
      const questions = items.slice(index, index + PAGE_SIZE)
      const json = JSON.stringify({
        questions, total: items.length, nextCursor: index + PAGE_SIZE < items.length ? questions.at(-1).id : null,
      }) + '\n'
      const filename = sha256(json) + '.json'
      files.set(filename, json)
      pages.push(`/bank/pages/${filename}`)
    }
    return { total: items.length, pages }
  }
  const topics = catalog.topics.filter(topic => topic.active).map(topic => ({
    ...topic, count: questions.filter(item => item.topicId === topic.id).length,
  }))
  const groups = Object.fromEntries([['_all', split(questions)],
    ...topics.map(topic => [topic.id, split(questions.filter(item => item.topicId === topic.id))])])
  const release = sha256(JSON.stringify({ topics, groups }))
  const catalogJson = JSON.stringify({ questions }) + '\n'
  const catalogFile = sha256(catalogJson) + '.json'
  const searchFiles = new Map([[catalogFile, catalogJson]])
  return {
    manifest: { release, topics, pageSize: PAGE_SIZE, groups, catalog: `/bank/search/${catalogFile}` },
    files,
    searchFiles,
  }
}

export async function writeRelease(output, { manifest, files, searchFiles = new Map() }) {
  const directory = new URL('pages/', output)
  const searchDirectory = new URL('search/', output)
  await Promise.all([mkdir(directory, { recursive: true }), mkdir(searchDirectory, { recursive: true })])
  const [existing, existingSearch] = await Promise.all([readdir(directory), readdir(searchDirectory)])
  const existingSet = new Set(existing)
  const existingSearchSet = new Set(existingSearch)
  for (const [name, data] of files) {
    if (!existingSet.has(name)) await writeFile(new URL(name, directory), data, { flag: 'wx' })
  }
  for (const [name, data] of searchFiles) {
    if (!existingSearchSet.has(name)) await writeFile(new URL(name, searchDirectory), data, { flag: 'wx' })
  }
  const temporary = new URL('manifest.pending', output)
  await writeFile(temporary, JSON.stringify(manifest) + '\n')
  await rename(temporary, new URL('manifest.json', output))
  for (const name of existingSet) {
    if (/^[a-f0-9]{64}\.json$/.test(name) && !files.has(name)) await unlink(new URL(name, directory))
  }
  for (const name of existingSearchSet) {
    if (/^[a-f0-9]{64}\.json$/.test(name) && !searchFiles.has(name)) await unlink(new URL(name, searchDirectory))
  }
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/scripts/content/release.mjs')) {
  const command = process.argv[2]
  const catalog = await readCatalog()
  if (command === 'order') {
    const reviews = new Map(catalog.practiceReviews.map((review) => [review.questionId, review]))
    const known = new Set(catalog.questionOrder)
    for (const item of catalog.questions) {
      if (!known.has(item.id) && (item.state === 'withdrawn' || practiceApproved(item, reviews))) catalog.questionOrder.push(item.id)
    }
    validateCatalog(catalog)
    const orderFile = new URL('../../content/question-order.json', import.meta.url)
    const temporary = new URL(`../../content/question-order.json.${process.pid}.pending`, import.meta.url)
    await writeFile(temporary, JSON.stringify(catalog.questionOrder, null, 2) + '\n')
    await rename(temporary, orderFile)
  }
  const indexes = validateCatalog(catalog)
  const report = qualityReport(catalog, indexes)
  switch (command) {
    case 'order':
      console.log(`已登记 ${catalog.questionOrder.length} 个题目位置。`)
      break
    case 'check':
      console.log(JSON.stringify(report.review))
      break
    case 'report':
      console.log(JSON.stringify(report, null, 2))
      break
    case 'build':
      if (process.env.REQUIRE_COMPLETE_BANK === '1' && report.problems.length) {
        throw new Error(report.problems.join('\n'))
      }
      await writeRelease(new URL('../../public/bank/', import.meta.url), makeRelease(catalog, indexes))
      console.log(`CDN 题库已生成，共 ${report.review.practiceReady} 道通过事实与考法复审的题。`)
      break
    default:
      throw new Error('Use order, check, report or build.')
  }
}
