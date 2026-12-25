import assert from "node:assert/strict"
import { test } from "node:test"
import { generateKeyPair, SignJWT } from "jose"
import { isSignupFollowupRunner } from "../../src/features/auth/signup-followup-auth.ts"
import { signupFollowupMessageId, signupFollowupTemplate } from "../../src/features/auth/signup-followup-template.ts"

test("signup follow-up retains the approved notice, share module, and feedback prompt", () => {
  const message = signupFollowupTemplate("1176843521@qq.com", new Date("2026-11-25T17:00:00Z"))
  assert.match(message.subject, /欢迎把题库分享给同学/)
  assert.match(message.html, /cid:cqu-crest@cqu\.xiaoweihua\.cn/)
  assert.match(message.html, /<a href="https:\/\/cqu\.xiaoweihua\.cn\/cqu-share-qr\.png"[^>]*><img src="cid:cqu-share-qr@cqu\.xiaoweihua\.cn"/)
  assert.match(message.html, /长按保存/)
  assert.match(message.html, /href="https:\/\/cqu\.xiaoweihua\.cn\/share\?copy=1"[^>]*>分享 \/ 复制<\/a>/)
  assert.doesNotMatch(message.html, /mailto:\?subject=/)
  assert.doesNotMatch(message.html, /SHARE/)
  assert.doesNotMatch(message.html, /\?rating=/)
  assert.match(message.html, /2026&#8203;\.&#8203;11&#8203;\.&#8203;26/)
  assert.match(message.html, /color:#000000;text-decoration:none/)
  assert.match(message.html, /href="https:\/\/cqu\.xiaoweihua\.cn\/#feedback"[^>]*>意见反馈<\/a>告诉我们，你的体验是<strong[^>]*>「夯爆了」<\/strong>还是<strong[^>]*>「拉完了」<\/strong>/)
  assert.doesNotMatch(message.html, /已上线/)
  assert.doesNotMatch(message.text, /已上线/)
  assert.doesNotMatch(message.html, /练习站/)
  assert.match(message.html, /<tr>\n<td valign="bottom"[^>]*>联系邮箱 <a href="mailto:1176843521@qq\.com"[^>]*>1176843521@qq\.com<\/a><\/td>\n<td align="right" valign="bottom"[^>]*>Hua Xiaowei &mdash; ZJU<\/td>\n<\/tr>/)
  assert.match(message.text, /欢迎分享给身边的同学/)
  assert.match(message.text, /欢迎通过意见反馈告诉我们，你的体验是「夯爆了」还是「拉完了」/)
  assert.match(message.text, /申请补偿/)
  assert.match(message.text, /2026 年 11 月 26 日/)

  const dec24 = signupFollowupTemplate("1176843521@qq.com", new Date("2026-12-24T04:00:00Z"))
  assert.match(dec24.html, /2026&#8203;\.&#8203;12&#8203;\.&#8203;24/)
  assert.match(dec24.text, /2026 年 12 月 24 日/)

  const wave1Id = signupFollowupMessageId("user-123", 1)
  const wave2Id = signupFollowupMessageId("user-123", 2)
  assert.match(wave1Id, /^<signup-followup-[a-f0-9]{64}@cqu\.xiaoweihua\.cn>$/)
  assert.match(wave2Id, /^<signup-followup-w2-[a-f0-9]{64}@cqu\.xiaoweihua\.cn>$/)
  assert.notEqual(wave1Id, wave2Id)
})

test("signup scheduled endpoint accepts only its signed production workflow identity", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const resolveKey = async () => publicKey
  const audience = "https://cqu.xiaoweihua.cn/api/internal/signup-followup"
  const repository = "Will-hxw/cqu-rudang"
  const workflow = "/.github/workflows/signup-followup.yml@refs/heads/main"
  async function authorize(claims = {}, tokenAudience = audience, expiration = "4m") {
    const token = await new SignJWT({
      repository,
      repository_id: "1266193307",
      workflow_ref: repository + workflow,
      event_name: "schedule",
      ...claims,
    }).setProtectedHeader({ alg: "RS256" })
      .setIssuer("https://token.actions.githubusercontent.com")
      .setAudience(tokenAudience).setIssuedAt().setExpirationTime(expiration).sign(privateKey)
    return isSignupFollowupRunner("Bearer " + token, resolveKey)
  }
  assert.equal(await authorize(), true)
  assert.equal(await authorize({ event_name: "workflow_dispatch" }), true)
  assert.equal(await authorize({ event_name: "pull_request" }), false)
  assert.equal(await authorize({ repository_id: "123" }), false)
  const renamed = "Will-hxw/renamed-repository"
  assert.equal(await authorize({ repository: renamed, workflow_ref: renamed + workflow }), true)
  const transferred = "another-owner/cqu-rudang"
  assert.equal(await authorize({ repository: transferred, workflow_ref: transferred + workflow }), false)
  assert.equal(await authorize({ workflow_ref: renamed + workflow }), false)
  assert.equal(await authorize({ workflow_ref: repository + workflow.replace("/main", "/preview") }), false)
  assert.equal(await authorize({}, "https://another.example.test"), false)
  assert.equal(await authorize({}, audience, Math.floor(Date.now() / 1000) - 60), false)
  assert.equal(await isSignupFollowupRunner(null, resolveKey), false)
})
