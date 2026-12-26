import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { readMultipartFormData } from '../../src/server/http.ts'
import { practiceMailHtml } from '../../src/features/auth/otp-template.ts'
import { chatAiKnowledgeBase } from '../../src/server/chat-ai-knowledge.ts'
import { detectAvatarImageType } from '../../src/features/chat/avatar-validation.ts'
import { detectFeedbackImageType } from '../../src/features/study/feedback.ts'

test('readMultipartFormData enforces byte limits on streamed requests without trusting Content-Length', async () => {
  const boundary = '----eqbtest'
  const bigChunk = 'x'.repeat(2048)
  const payload = `--${boundary}\r\nContent-Disposition: form-data; name="field"\r\n\r\n${bigChunk}\r\n--${boundary}--\r\n`
  const encoded = new TextEncoder().encode(payload)
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoded.slice(0, 500))
      controller.enqueue(encoded.slice(500))
      controller.close()
    },
  })
  const oversized = new Request('https://example.invalid/upload', {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': '10' },
    body: stream,
    duplex: 'half',
  })
  await assert.rejects(
    readMultipartFormData(oversized, 1024, 'too large'),
    (error) => error && error.status === 413 && error.message === 'too large',
  )

  const form = new FormData()
  form.append('note', 'ok')
  const valid = new Request('https://example.invalid/upload', { method: 'POST', body: form })
  const parsed = await readMultipartFormData(valid, 4096, 'too large')
  assert.equal(parsed.get('note'), 'ok')
})

test('practiceMailHtml escapes HTML characters in the email title', () => {
  const html = practiceMailHtml('标题 <script>&"', '<p>正文</p>', '页脚')
  assert.match(html, /<title>标题 &lt;script&gt;&amp;&quot;<\/title>/)
  assert.doesNotMatch(html, /<script>/)
})

test('shared image magic detection enforces distinct avatar and feedback formats', () => {
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  assert.equal(detectAvatarImageType(gif), null)
  assert.deepEqual(detectFeedbackImageType(gif), { mime: 'image/gif', ext: 'gif' })
})

test('chat AI knowledge base question counts stay synchronized with content/questions.json', async () => {
  const questions = JSON.parse(await readFile(new URL('../../content/questions.json', import.meta.url), 'utf8'))
  const ready = questions.filter((item) => item.state === 'ready')
  const single = ready.filter((item) => item.type === 'single').length
  const multiple = ready.filter((item) => item.type === 'multiple').length
  assert.match(chatAiKnowledgeBase, new RegExp(`共 ${ready.length.toLocaleString('en-US')} 道题`))
  assert.match(chatAiKnowledgeBase, new RegExp(`单选题 ${single} 道、多选题 ${multiple} 道`))
})

test('author feedback inbox uses timeless product copy without transient rollout remarks', async () => {
  const source = await readFile(new URL('../../src/features/study/feedback-page.tsx', import.meta.url), 'utf8')
  assert.match(source, /暂无收到的站内反馈/)
  assert.doesNotMatch(source, /本版本上线后|提交即入库|不依赖邮箱送达/)
})
