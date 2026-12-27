/**
 * 2026-12-27 群聊定时 AI 广播与信件公告定义（纯常量，供迁移一致性校验与单元测试复用）。
 * 约束：
 * - 两条定时消息均 @全体成员（mentionAll = true）；
 * - 群聊与作者私信单条上限均为 500 字符；
 * - 适度使用 **关键词** 加粗（仅聚焦：推荐分享、友情赞助、速通 80 分计划、历年卷子真题、速通不挂科、速通拿高分；「学解」与「划重点、题型与原卷」不额外加粗）；
 * - 提及赞助时必须明确说明全部用于后续同学使用过程中的服务器运维费用；
 * - 仅 15:00 消息与 15:00 群公告带落款「2023 级计算机学院 Hua Xiaowei」及「微信：15730810078」。
 */

export type ScheduledBroadcastSpec = {
  readonly key: string
  readonly scheduledAtIso: string
  readonly expiresAtIso: string
  readonly mentionAll: boolean
  readonly body: string
  readonly announcementTitle: string | null
  readonly announcementBody: string | null
}

export const scheduledNoonCheckinBroadcast: ScheduledBroadcastSpec = {
  key: '2026-12-27-noon-checkin',
  scheduledAtIso: '2026-12-27T12:00:00+08:00',
  expiresAtIso: '2026-12-28T23:59:59+08:00',
  mentionAll: true,
  body: [
    '@全体成员 午安啊各位同学 ✨ 记得好好吃顿午饭，稍微歇口气，才更有状态哦～',
    '本小姐顺嘴跟大家唠一句，如果本站帮到了你，欢迎顺手**推荐分享**给身边的同学 💛',
    '如果愿意支持本网站，欢迎点进「**友情赞助**」投喂一点小能量——每一分赞助都将全部用于后续同学使用过程中的服务器运维费用 🌿',
    '我就在群里守着大家，祝午后状态拉满，稳稳拿下！🎀🐾✨',
  ].join('\n\n'),
  announcementTitle: null,
  announcementBody: null,
}

export const scheduledPostExamLetterBroadcast: ScheduledBroadcastSpec = {
  key: '2026-12-27-post-exam-letter',
  scheduledAtIso: '2026-12-27T15:00:00+08:00',
  expiresAtIso: '2026-12-28T23:59:59+08:00',
  mentionAll: true,
  body: [
    '@全体成员 致各位同学 ✉️',
    '第 54 期结业考试结束了，衷心祝愿每一位同学顺利通过！🎉',
    '如果本站帮到了你，欢迎**推荐分享**给身边更多同学；也诚挚感谢大家的**友情赞助**，每一分赞助都将全部用于后续同学使用过程中的服务器运维费用 💛',
    '本网站有计划启动「**速通 80 分计划**」🚀——针对 CQU 核心公共课与专业课，聚焦那些难找**历年卷子真题**的课程，我们会通过同学互援、考后回忆及多途径汇集划重点、题型与原卷；为避免侵权，也计划向「学解」购买授权。本计划致力于用 AI native for Learning，帮助所有过去像我一样、烦恼于期末考试的同学，**速通不挂科**，**速通拿高分**，期待大家多多支持 ✨',
    '愿诸事顺遂，常来相见 🌿',
    '2023 级计算机学院 Hua Xiaowei\n微信：15730810078',
  ].join('\n\n'),
  announcementTitle: '致第 54 期同学的一封信 · 速通 80 分计划',
  announcementBody: [
    '致各位同学 ✉️',
    '第 54 期结业考试结束了，衷心祝愿每一位同学顺利通过！🎉',
    '如果本站帮到了你，欢迎**推荐分享**给身边更多同学；也诚挚感谢大家的**友情赞助**，每一分赞助都将全部用于后续同学使用过程中的服务器运维费用 💛',
    [
      '本网站有计划启动「**速通 80 分计划**」🚀：',
      '- 针对 CQU 核心公共课与专业课，聚焦那些难找**历年卷子真题**的课程',
      '- 通过同学互援、考后回忆及多途径汇集划重点、题型与原卷；为避免侵权，也计划向「学解」购买授权',
      '- 本计划致力于用 AI native for Learning，帮助所有过去像我一样、烦恼于期末考试的同学，**速通不挂科**，**速通拿高分**，期待大家多多支持 ✨',
    ].join('\n'),
    '愿诸事顺遂，常来相见 🌿',
    '2023 级计算机学院 Hua Xiaowei\n微信：15730810078',
  ].join('\n\n'),
}

export const scheduledChatBroadcastSeeds: readonly ScheduledBroadcastSpec[] = [
  scheduledNoonCheckinBroadcast,
  scheduledPostExamLetterBroadcast,
]
