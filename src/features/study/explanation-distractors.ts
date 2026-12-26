import type { Option } from './api'

export type ValuableDistractor = {
  id: string
  text: string
  rationale: string
}

const bareNumberOrShort = /^(?:[一二三四五六七八九十百千万\d.]+[年月日天周岁次项条届名位个名额%％]?|[一二三四五六七八九十\d]+个月|[一二三四五六七八九十\d]+个工作日)$/u
const pairSwapOption = /[／/]/
const rejectFiller = /原文|原句|未在|未提|未列|未作|未把|未要求|未区|没有|不在.*之列|不属于|与.*不符|与.*不同|不合|不符合|无关|无此|无.*要求|并非|不是|不选|排除|错误|不对|不能替|不能挪|低于|高于|短于|长于|少于|多于|超过|超期|只是|仅是|仅指|常见|一般要求|相关.*地名|也是.*地名|可用于|可以用于|可以作为|可以见到|有助于|广义|侧重|可作材料|另作说明|另有部署|另有明确|另有规定|该句|本句|本条|本款|该条|此处|题干|本题|所问|所考|这里问|此句问|非本项|前一项正确|后一项正确|次序相反|相关内容|特指|定位正确|指定讲话|一个方面/u
const requirePositiveFact = /(?:对应|定位为|定位在|称为|被称为|界定为|列为|规定为|指定|适用于|用于|属于|负责|是指|是(?:19|20)\d\d年|提出|确立|标志|是.*的(?:主题|宗旨|基础|依托|核心|本质|前提|保障|基点|根本|终身课题|有效途径|战略方针|基本方针|重要方略|国家性质|基本经济制度|最高原则|必由之路|第一要务|最大危险|首要任务|中心任务|生命线|第一动力|第一生产力|第一资源|本质属性|本质要求|最基本民生|最后一道防线|安全网|总开关))/u
const positiveLeadClause = /(?:对应|定位为|称为|被称为|界定为|属于|负责|第[一二三四五六七八九十百零\d]+条|19\d\d年|20\d\d年)/u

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
    const rationale = option.rationale?.trim() ?? ''
    if (!rationale || rationale.length < 10) continue
    if (pairSwapOption.test(text)) continue
    if (bareNumberOrShort.test(text) && !text.includes('自然日')) continue
    if (text.length >= 2 && mainText.includes(text)) continue
    if (rejectFiller.test(rationale)) continue
    if (!requirePositiveFact.test(rationale)) continue
    const firstClause = rationale.split(/[，。；]/)[0] ?? rationale
    if (answerTexts.some((answer) => rationale.includes(answer)) && !positiveLeadClause.test(firstClause)) {
      continue
    }
    notes.push({ id: option.id, text, rationale })
  }
  return notes
}
