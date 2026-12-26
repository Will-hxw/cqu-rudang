import type { Option } from './api'

export type ValuableDistractor = {
  id: string
  text: string
  rationale: string
}

const bareNumberOrShort = /^(?:[一二三四五六七八九十百千万\d.]+[年月日天周岁次项条届名位个名额%％]?|[一二三四五六七八九十\d]+个月|[一二三四五六七八九十\d]+个工作日)$/u
const pairSwapOption = /[／/]/
const rejectFiller = /原文|原句|未在|未提|未列|未作|未把|未要求|未区|未被|没有|不在.*之列|不在.*内|不属于|与.*不符|与.*不同|不合|不符合|无关|无此|无.*要求|并非|不是|不选|排除|错误|不对|不能替|不能挪|不替换|低于|高于|短于|长于|少于|多于|超过|超期|只是|仅是|仅指|常见|一般要求|相关.*地名|也是.*地名|可用于|可以用于|能用于|可以作为|可以见到|有助于|广义|侧重|可作材料|另作说明|另有部署|另有明确|另有规定|另指定|另记|另一项|另一.*类别|另外的|该句|本句|这句话|本条|本款|该条|该段|该处|该次|同段|此处|题干|本题|题述|题注列明|全会条目|文件所指|条文所说|所问|所考|这里问|这里列|此句问|非本项|非决策|前一项正确|后一项正确|这一项正确|次序相反|位置相调|被颠倒|相调|相关内容|相关范围|特指|定位正确|指定讲话|直接指定|一个方面|其他表述|固定表述|完整规定|播发安排|组成部分|对称原则|可能属于|不列为|具体行业|具体制度|处分名称为|决议使用的是|属于规范性文件|承担相关领域|参与落实/u
const requirePositiveFact = /(?:对应|定位为|定位在|称为|被称为|界定为|列为|规定为|指定|适用于|用于|属于|负责|是指|是(?:19|20)\d\d年|提出|确立|标志|是.*的(?:主题|宗旨|基础|依托|核心|本质|前提|保障|基点|根本|终身课题|有效途径|战略方针|基本方针|重要方略|国家性质|基本经济制度|最高原则|必由之路|第一要务|最大危险|首要任务|中心任务|生命线|第一动力|第一生产力|第一资源|本质属性|本质要求|最基本民生|最后一道防线|安全网|总开关))/u
const leadingSourcePrefix = /^(?:(?:依|按|按照|依据|据)?(?:(?:20\d\d年)?(?:现行|正式)?(?:《[^》]{2,32}》|中央组织部|中办|党章|条例|细则|决定|公报|通知|报告|纲要|建议|说明|方案|决议|节目|准则|讲话)(?:总纲|题注|专栏[\d一二三四五六七八九十]+)?(?:第[一二三四五六七八九十百零\d]+(?:编|章|节|部分|条|款|项))*)?(?:第[一二三四五六七八九十百零\d]+(?:编|章|节|部分|条|款|项))+|(?:(?:20\d\d年)?(?:现行|正式)?(?:《[^》]{2,32}》|党章|条例|细则|决定|公报|通知|报告|纲要|建议|说明|方案|决议|节目|准则))(?:总纲|题注|第[一二三四五六七八九十百零\d]+(?:编|章|节|部分|条|款|项))?)(?:明确|指出|规定|记载|列举|提出|强调|写到|列出|要求|阐释|介绍|说明|定性|重申)?[，：:]/u
const danglingLead = /^(?:把|将|对|为|由|向|在|从|以|其|该|此|这|并|且|而|则|也|仍|还|均|都|的|和|与|及|或|但|却|就|才|须|应|可|能|不|无|未|非)/u

/**
 * Strips redundant bureaucratic source-citation lead-ins for display only,
 * keeping the sentence self-contained and leaving stored question content untouched.
 */
export function cleanExplanationText(raw: string | null | undefined): string {
  const text = (raw ?? '').trim()
  if (!text) return ''
  const match = text.match(leadingSourcePrefix)
  if (!match) return text
  const rest = text.slice(match[0].length).trim()
  if (rest.length < 10 || danglingLead.test(rest)) return text
  return rest
}

function distractorAnchor(text: string): string {
  const head = text.split(/[——\-—、，：:]/u)[0]?.trim() ?? text.trim()
  return head.replace(/^[“"《]+|[”"》]+$/gu, '')
}

function cleanDistractorRationale(raw: string, answerTexts: string[]): string {
  let text = cleanExplanationText(raw).replace(/^这里的/, '')
  const sentences = text.split(/(?<=[。；])/u).map((s) => s.trim()).filter(Boolean)
  if (sentences.length > 1) {
    const first = sentences[0]
    const rest = sentences.slice(1).join('')
    if (
      first.length >= 10
      && requirePositiveFact.test(first)
      && (answerTexts.some((answer) => rest.includes(answer)) || /第[一二三四五六七八九十百零\d]+条|随后|所列|这里/.test(rest))
    ) {
      text = first
    }
  }
  return text.replace(/[；;]+$/u, '。').trim()
}

/**
 * Picks only high-signal distractor notes that teach a distinct, memorable exam concept.
 * Boilerplate justifications ("not mentioned", "irrelevant", "wrong number") are omitted.
 */
export function pickValuableDistractors(
  options: readonly Option[] | undefined,
  answerIds: readonly string[] | undefined,
  explanation: string | null | undefined,
): ValuableDistractor[] {
  if (!options?.length || !answerIds?.length) return []
  const answerSet = new Set(answerIds)
  const mainText = (explanation ?? '').trim()
  const answerTexts = options
    .filter((option) => answerSet.has(option.id))
    .map((option) => option.text.trim())
    .filter((text) => text.length >= 2)

  const notes: ValuableDistractor[] = []
  for (const option of options) {
    if (answerSet.has(option.id)) continue
    const text = option.text.trim()
    const rawRationale = option.rationale?.trim() ?? ''
    if (!rawRationale || rawRationale.length < 10) continue
    if (pairSwapOption.test(text)) continue
    if (bareNumberOrShort.test(text) && !text.includes('自然日')) continue
    if (text.length >= 2 && mainText.includes(text)) continue
    if (rejectFiller.test(rawRationale)) continue
    const rationale = cleanDistractorRationale(rawRationale, answerTexts)
    if (rationale.length < 10 || !requirePositiveFact.test(rationale)) continue
    // If the rationale mentions a correct answer, keep it only when it genuinely explains this distractor itself
    // rather than merely restating the correct answer.
    if (answerTexts.some((answer) => rationale.includes(answer))) {
      const anchor = distractorAnchor(text)
      const firstClause = rationale.split(/[，。；]/)[0] ?? rationale
      if (anchor.length < 2 || !firstClause.includes(anchor)) continue
    }
    notes.push({ id: option.id, text, rationale })
  }
  if (notes.length <= 2) return notes
  // Keep 3 concise paired-concept items (e.g., 新发展理念对应表), otherwise cap to top 2 shortest/highest-signal.
  if (notes.every((item) => item.rationale.length <= 22)) return notes.slice(0, 3)
  return notes.sort((a, b) => a.rationale.length - b.rationale.length).slice(0, 2)
}
