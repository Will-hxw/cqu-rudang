import assert from "node:assert/strict"
import { test } from "node:test"
import { generateKeyPair, SignJWT } from "jose"
import { isSignupFollowupRunner } from "../../src/features/auth/signup-followup-auth.ts"
import { signupFollowupMessageId, signupFollowupTemplate } from "../../src/features/auth/signup-followup-template.ts"
import { signupFollowupRetryMinutes, smtpFailure } from "../../src/features/auth/smtp-retry.ts"
import {
  readTencentSesConfig,
  signTencentCloudTc3Request,
  TencentSesError,
  tencentSesFailure,
} from "../../src/features/auth/tencent-ses.ts"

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

  const messageId = signupFollowupMessageId("user-123")
  assert.match(messageId, /^<signup-followup-[a-f0-9]{64}@cqu\.xiaoweihua\.cn>$/)
  assert.equal(signupFollowupMessageId("user-123"), messageId)
  assert.notEqual(signupFollowupMessageId("user-456"), messageId)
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

test("QQ SMTP 5xx rejections are retryable with graduated backoff", () => {
  assert.deepEqual(smtpFailure({ responseCode: 550, response: "550 Connection frequency limited" }), {
    state: "retryable",
    reason: "smtp_rejection",
  })
  assert.deepEqual(
    smtpFailure({ responseCode: 550, response: "550 The recipient may contain a non-existent account, please check the recipient address." }),
    { state: "failed", reason: "smtp_rejection" },
  )
  assert.deepEqual(smtpFailure({ responseCode: 451 }), { state: "retryable", reason: "smtp_temporary_rejection" })
  assert.deepEqual(smtpFailure({ code: "EAUTH", responseCode: 535 }), { state: "failed", reason: "smtp_auth" })
  assert.deepEqual(smtpFailure({ code: "EDNS" }), { state: "retryable", reason: "smtp_connection" })
  assert.deepEqual(smtpFailure(new Error("socket closed")), { state: "uncertain", reason: "smtp_unconfirmed" })

  assert.equal(signupFollowupRetryMinutes("smtp_rejection", 1), 20)
  assert.equal(signupFollowupRetryMinutes("smtp_rejection", 2), 40)
  assert.equal(signupFollowupRetryMinutes("smtp_rejection", 3), 60)
  assert.equal(signupFollowupRetryMinutes("smtp_rejection", 4), 120)
  assert.equal(signupFollowupRetryMinutes("smtp_rejection", 5), 240)
  assert.equal(signupFollowupRetryMinutes("smtp_rejection", 6), 360)
  assert.equal(signupFollowupRetryMinutes("smtp_rejection", 12), 360)
  assert.equal(signupFollowupRetryMinutes("smtp_auth", 1), 60)
})

test("Tencent SES config parsing, TC3 signing, and fallback classification", () => {
  assert.equal(readTencentSesConfig({}), null)
  const cfg = readTencentSesConfig({
    TENCENT_SES_SECRET_ID: "AKID_TEST",
    TENCENT_SES_SECRET_KEY: "SECRET_TEST",
    TENCENT_SES_VERIFY_TEMPLATE_ID: "246890",
    TENCENT_SES_RESET_TEMPLATE_ID: "246891",
    TENCENT_SES_FOLLOWUP_TEMPLATE_ID: "246892",
  })
  assert.deepEqual(cfg, {
    secretId: "AKID_TEST",
    secretKey: "SECRET_TEST",
    region: "ap-hongkong",
    fromEmail: "zju@mail.xiaoweihua.cn",
    replyTo: "1176843521@qq.com",
    verifyTemplateId: 246890,
    resetTemplateId: 246891,
    followupTemplateId: 246892,
  })

  const header = signTencentCloudTc3Request({
    secretId: "AKID_TEST",
    secretKey: "SECRET_TEST",
    host: "ses.tencentcloudapi.com",
    service: "ses",
    action: "SendEmail",
    body: '{"test":1}',
    timestamp: 1700000000,
  })
  assert.match(header, /^TC3-HMAC-SHA256 Credential=AKID_TEST\/2023-11-14\/ses\/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=[0-9a-f]{64}$/)

  const pendingErr = new TencentSesError("FailedOperation.InvalidTemplateID", "template pending", 200)
  assert.equal(pendingErr.fallbackToSmtp, true)
  assert.deepEqual(tencentSesFailure(pendingErr), { state: "retryable", reason: "smtp_rejection" })

  const authErr = new TencentSesError("AuthFailure.SecretIdNotFound", "bad secret", 200)
  assert.equal(authErr.fallbackToSmtp, true)
  assert.deepEqual(tencentSesFailure(authErr), { state: "failed", reason: "smtp_auth" })

  const badEmailErr = new TencentSesError("FailedOperation.InvalidEmail", "bad email", 200)
  assert.equal(badEmailErr.fallbackToSmtp, false)
  assert.deepEqual(tencentSesFailure(badEmailErr), { state: "failed", reason: "smtp_rejection" })
})
