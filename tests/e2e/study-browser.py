import json
import math
import os
import re
from time import perf_counter
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright
from study_browser_ui import (
    check_auth_autofill, check_exam_history_header, check_exam_result_header, check_library_pages,
    check_study_footer, exam_jump, exam_sheet, expect_exam_marks, expect_exam_position,
    expect_stat, practice_settings, select_mode,
)
from chat_browser import check_author_chat, check_chat, check_feedback
from shell_browser import check_shell
from exam_conflict_browser import check_exam_conflict, check_exam_receipts
from practice_undone_browser import check_undone_practice


ORIGIN = os.environ['EQB_TEST_ORIGIN']
COOKIE_NAME = os.environ['EQB_TEST_COOKIE_NAME']
COOKIE_TOKEN = os.environ['EQB_TEST_COOKIE_TOKEN']
MULTIPLE_POSITION = os.environ['EQB_TEST_MULTIPLE_POSITION']
SITE_CREDIT = 'Hua Xiaowei — ZJU'
HOST = urlsplit(ORIGIN).hostname
assert HOST in ('127.0.0.1', 'localhost'), 'This browser fixture uses synthetic loopback accounts.'


def milliseconds(start):
    return (perf_counter() - start) * 1_000


def summarize(samples):
    samples = sorted(samples)
    return {key: round(samples[math.ceil(len(samples) * fraction) - 1], 2)
            for key, fraction in [('p50', .50), ('p75', .75), ('p95', .95)]} | {'n': len(samples)}


def mobile_context(browser):
    context = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True,
                                  has_touch=True, device_scale_factor=1, locale='zh-CN')
    context.add_cookies([{
        'name': COOKIE_NAME, 'value': COOKIE_TOKEN, 'domain': HOST, 'path': '/',
        'secure': True, 'httpOnly': True, 'sameSite': 'Strict',
    }])
    context.add_init_script('''
      window.fixtureVitals = { lcp: 0, cls: 0 };
      let windowStart = 0;
      let windowEnd = 0;
      let windowValue = 0;
      new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries()) {
          window.fixtureVitals.lcp = Math.max(window.fixtureVitals.lcp, entry.startTime);
        }
        if (window.fixtureVitals.lcp > 0) document.documentElement.dataset.fixtureLcp = 'ready';
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries()) {
          if (entry.hadRecentInput) continue;
          if (windowValue === 0 || entry.startTime - windowEnd >= 1000 || entry.startTime - windowStart >= 5000) {
            windowStart = entry.startTime;
            windowValue = 0;
          }
          windowValue += entry.value;
          windowEnd = entry.startTime;
          window.fixtureVitals.cls = Math.max(window.fixtureVitals.cls, windowValue);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    ''')
    return context


def section(page, route):
    page.get_by_role('navigation', name='学习导航').locator(f'a[href="{route}"]').click()
    expect(page).to_have_url(ORIGIN + route)


def check_slow_navigation(page):
    pending = []
    target = '/wrong'

    def pause(route):
        pending.append(route)

    page.goto(ORIGIN, wait_until='domcontentloaded')
    expect(page.get_by_role('article', name='练习题目').get_by_role('heading', level=1)).to_be_visible()
    tab = page.get_by_role('navigation', name='学习导航').locator(f'a[href="{target}"]')
    tab.tap()
    expect(page).to_have_url(ORIGIN + target)
    expect(tab).to_have_attribute('aria-current', 'page')

    page.get_by_role('link', name='打开意见反馈页面').click()
    expect(page.get_by_role('heading', name='意见反馈')).to_be_visible()
    feedback_section = page.locator('[aria-labelledby="feedback-title"]')
    assert feedback_section.evaluate('(el) => getComputedStyle(el).scrollbarWidth === "none" && el.offsetWidth === el.clientWidth'), 'Feedback scrollbar must be hidden.'
    page.get_by_role('link', name='← 返回练习').click()
    expect(page.get_by_role('heading', name='意见反馈')).to_have_count(0)

    page.get_by_role('link', name='打开友情赞助页面').click()
    expect(page.get_by_role('heading', name='友情赞助')).to_be_visible()
    qr = page.get_by_role('img', name='微信收款码')
    expect(qr).to_have_attribute('src', re.compile(r'^/ui-images/wechat\.[\da-f]{10}\.webp$'))
    expect(qr).to_have_js_property('complete', True)
    expect(qr).to_have_js_property('naturalWidth', 591)
    tab.tap()
    expect(page).to_have_url(ORIGIN + target)
    expect(page.get_by_role('heading', name='友情赞助')).to_have_count(0)

    pending.clear()
    account_pattern = '**/account?_rsc=*'
    page.route(account_pattern, pause)
    account = page.get_by_role('link', name='账号', exact=True)
    account.tap()
    expect(account.get_by_role('status')).to_have_text('正在切换页面')
    assert pending
    for route in pending:
        route.continue_()
    page.unroute(account_pattern, pause)
    expect(page.get_by_role('heading', name='账号')).to_be_visible()


def expect_field_error(page, name, error_id, text):
    field = page.locator(f'#auth-{name}')
    error = page.locator(f'#{error_id}')
    expect(error).to_have_text(text)
    expect(field).to_have_attribute('aria-invalid', 'true')
    assert error_id in field.get_attribute('aria-describedby').split()
    field_box, error_box = field.bounding_box(), error.bounding_box()
    assert field_box and error_box and error_box['y'] >= field_box['y'] + field_box['height']


def check_auth_fields(page):
    page.goto(ORIGIN + '/questions')
    expect(page).to_have_url(ORIGIN + '/login?next=%2Fquestions')
    page.locator('#auth-email').fill('alice@example.test')
    password = page.locator('#auth-password')
    password.fill('incorrect-fixture-password')
    page.get_by_role('button', name='显示密码').click()
    expect(password).to_have_attribute('type', 'text')
    page.get_by_role('button', name='隐藏密码').click()
    expect(password).to_have_attribute('type', 'password')
    page.get_by_role('button', name='继续', exact=True).click()
    expect_field_error(page, 'password', 'auth-password-error', '密码错误，请重试。')

    page.get_by_role('button', name='注册', exact=True).click()
    expect(page.get_by_text(SITE_CREDIT, exact=True)).to_be_visible()
    page.locator('#auth-password').fill('local-fixture-only')
    register = page.get_by_role('button', name='注册并验证邮箱')
    register.click()
    expect_field_error(page, 'email', 'auth-email-error', '该邮箱已注册，请登录。')
    page.locator('#auth-email').fill('browser-signup@example.test')
    expect(page.locator('#auth-email-error')).to_have_count(0)
    register.click()

    code = page.locator('#auth-code')
    expect(code).to_be_visible()
    code.fill('123456')
    page.reload(wait_until='domcontentloaded')
    expect(page.get_by_role('heading', name='验证邮箱')).to_be_visible()
    expect(page.get_by_text('browser-signup@example.test', exact=True)).to_be_visible()
    expect(code).to_have_value('')
    code.fill('123456')
    page.get_by_role('button', name='验证邮箱', exact=True).click()
    expect_field_error(page, 'code', 'auth-code-error', '验证码错误，请重试。')
    expect(page.get_by_text(SITE_CREDIT, exact=True)).to_be_visible()
    page.get_by_role('button', name='重新发送验证码', exact=True).click()
    expect(page.get_by_role('button', name=re.compile(r'^\d+ 秒后可重发$'))).to_be_disabled()
    expect(page.locator('[data-auth-otp]').get_by_role('status')).to_have_count(0)
    code.fill('732518')
    page.get_by_role('button', name='验证邮箱', exact=True).click()
    expect(page).to_have_url(ORIGIN + '/questions')
    expect(page.locator('main article').first).to_be_visible()

    page.get_by_role('link', name='账号', exact=True).click()
    page.get_by_role('button', name='退出登录', exact=True).click()
    expect(page).to_have_url(ORIGIN + '/login')
    page.goto(ORIGIN + '/questions')
    expect(page).to_have_url(ORIGIN + '/login?next=%2Fquestions')
    page.get_by_role('button', name='忘记密码', exact=True).click()
    page.locator('#auth-email').fill('browser-signup@example.test')
    page.get_by_role('button', name='发送重置验证码', exact=True).click()
    expect(page.get_by_role('heading', name='重置密码')).to_be_visible()
    page.locator('#auth-code').fill('628154')
    page.locator('#auth-password').fill('changed-fixture-only')
    page.reload(wait_until='domcontentloaded')
    expect(page.get_by_role('heading', name='重置密码')).to_be_visible()
    expect(page.get_by_text('browser-signup@example.test', exact=True)).to_be_visible()
    expect(page.locator('#auth-code')).to_have_value('')
    expect(page.locator('#auth-password')).to_have_value('')
    expect(page.get_by_role('button', name=re.compile('秒后可重发'))).to_be_disabled()
    expect(page.get_by_text(SITE_CREDIT, exact=True)).to_be_visible()
    page.locator('#auth-code').fill('628154')
    page.locator('#auth-password').fill('changed-fixture-only')
    page.get_by_role('button', name='保存新密码', exact=True).click()
    expect(page.get_by_role('status').filter(has_text='密码已更新')).to_be_visible()

    page.locator('#auth-password').fill('local-fixture-only')
    page.get_by_role('button', name='继续', exact=True).click()
    expect_field_error(page, 'password', 'auth-password-error', '密码错误，请重试。')
    page.locator('#auth-password').fill('changed-fixture-only')
    page.get_by_role('button', name='继续', exact=True).click()
    expect(page).to_have_url(ORIGIN + '/questions')
    expect(page.locator('main article').first).to_be_visible()
    assert page.evaluate("sessionStorage.getItem('cqu-auth-flow')") is None


def check_favorite_tail(browser):
    context = browser.new_context(service_workers='block')
    context.add_cookies([{'name': COOKIE_NAME, 'value': 'conflict', 'domain': HOST, 'path': '/', 'secure': True}])
    headers = {'Cookie': f'{COOKIE_NAME}=conflict', 'Origin': ORIGIN, 'X-Study-Account': 'e2e-conflict'}
    page = context.new_page()
    try:
        page.goto(ORIGIN)
        items = page.request.get(ORIGIN + '/api/public/questions?offset=0&limit=16').json()['questions']
        mode = page.get_by_role('group', name='练习模式').get_by_role('button', name='收藏', exact=True)
        card = page.get_by_role('article', name='练习题目')
        stem = card.get_by_role('heading', level=1)
        unstar = card.get_by_role('button', name='取消收藏')
        for count in (2, 16):
            for question in items[:count]:
                write = page.request.put(ORIGIN + '/api/me/favorites/' + question['id'], headers=headers, data={'favorite': True})
                assert write.ok
            page.reload()
            mode.click()
            expect(page.get_by_text(f'收藏模式 共 {count} 题')).to_be_visible()
            for question in items[:count - 1]:
                expect(stem).to_have_text(question['stem'])
                card.get_by_role('button', name='下一题', exact=True).click()
            expect(stem).to_have_text(items[count - 1]['stem'])
            unstar.click()
            expect(stem).to_have_text(items[count - 2]['stem'])
            expect(page.get_by_text(f'收藏模式 共 {count - 1} 题')).to_be_visible()
            expect(page.get_by_text('暂无收藏题目')).to_have_count(0)
            if count == 2:
                unstar.click()
                expect(page.get_by_text('暂无收藏题目')).to_be_visible()
                expect(page.get_by_role('button', name='回到第一题')).to_have_count(0)
    finally:
        context.close()


def run(browser):
    no_script = browser.new_context(java_script_enabled=False)
    try:
        locked = no_script.new_page()
        locked.goto(ORIGIN + '/login', wait_until='domcontentloaded')
        expect(locked.locator('form')).to_have_attribute('method', 'post')
        locked.locator('#auth-email').fill('browser@example.test')
        locked.locator('#auth-password').fill('local-fixture-only')
        expect(locked.get_by_role('button', name='继续')).to_be_disabled()
        locked.locator('#auth-password').press('Enter')
        expect(locked).to_have_url(ORIGIN + '/login')
    finally:
        no_script.close()

    for width in (390, 1440):
        context = browser.new_context(viewport={"width": width, "height": 900}, locale="zh-CN")
        page = context.new_page()
        page.goto(ORIGIN + "/login", wait_until="networkidle")
        assert page.get_by_role("heading", level=1).count() == 1
        assert page.get_by_role("heading", level=2).count() == 0
        assert page.get_by_text("登录", exact=True).count() == 0
        expect(page.get_by_text("第一次使用？", exact=True)).to_be_visible()
        credit = page.get_by_text(SITE_CREDIT, exact=True)
        expect(credit).to_be_visible()
        assert credit.locator('xpath=ancestor-or-self::*[@lang="en"]').count()
        wordmark = page.get_by_role("img", name="重庆大学")
        expect(wordmark).to_have_js_property("naturalWidth", 600)
        expect(page.locator('link[rel="icon"]')).to_have_attribute('href', '/cqu-crest.png')
        wordmark_box = wordmark.bounding_box()
        assert wordmark_box and abs(wordmark_box["x"] + wordmark_box["width"]/2 - width/2) <= 2
        expect(page.get_by_role("heading", level=1)).to_have_text("入党积极分子练习")
        primary = page.get_by_role("button", name="继续", exact=True).bounding_box()
        forgot = page.get_by_role("button", name="忘记密码").bounding_box()
        register = page.get_by_role("button", name="注册", exact=True).bounding_box()
        assert primary and forgot and register
        assert forgot["y"] > primary["y"] + primary["height"]
        assert abs(forgot["x"] - primary["x"]) <= 2
        assert abs(register["x"] + register["width"] - primary["x"] - primary["width"]) <= 2
        assert forgot["y"] == register["y"]
        for control in (page.locator('#auth-email'), page.locator('#auth-password'), page.get_by_role('button', name='继续')):
            assert control.bounding_box()['height'] >= 44
        for link in (page.get_by_role('button', name='忘记密码'), page.get_by_role('button', name='注册', exact=True)):
            expect(link).to_have_css('text-decoration-line', 'underline')
        page.keyboard.press('Tab')
        expect(page.locator('#auth-email')).to_be_focused()
        if width == 390:
            check_auth_fields(page)
        else:
            check_auth_autofill(page)
        context.close()

    first_answerable = []
    largest = []
    layout_shifts = []
    for _ in range(6):
        context = mobile_context(browser)
        page = context.new_page()
        start = perf_counter()
        page.goto(ORIGIN, wait_until='domcontentloaded')
        expect(page.get_by_role('group', name='选择答案').get_by_role('button').first).to_be_enabled()
        expect(page.get_by_role('article', name='练习题目').get_by_role('heading', level=1)).to_contain_text('分层练习样例')
        expect(page.get_by_role('link', name='重庆大学入党积极分子练习').locator('img')).to_have_js_property('naturalWidth', 160)
        expect(page.get_by_role('link', name='重庆大学入党积极分子练习').locator('img')).to_be_visible()
        expect(page.get_by_role('contentinfo').get_by_text(SITE_CREDIT, exact=True)).to_be_visible()
        title_box, header_box = page.get_by_role('link', name='重庆大学入党积极分子练习').bounding_box(), page.locator('#site-header').bounding_box()
        assert title_box and header_box
        assert header_box['x'] <= title_box['x'] < title_box['x'] + title_box['width'] <= header_box['x'] + header_box['width']
        first_answerable.append(milliseconds(start))
        expect(page.locator('html')).to_have_attribute('data-fixture-lcp', 'ready')
        page.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        vitals = page.evaluate('window.fixtureVitals')
        largest.append(vitals['lcp'])
        layout_shifts.append(vitals['cls'])
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        context.close()

    slow_context = mobile_context(browser)
    check_slow_navigation(slow_context.new_page())
    slow_context.close()

    context = mobile_context(browser)
    page = context.new_page()
    page.on('dialog', lambda dialog: dialog.accept())
    state_reads, favorite_writes = [], []

    def track_practice_request(request):
        url = urlsplit(request.url)
        if url.path == '/api/me/question-state':
            state_reads.append(parse_qs(url.query)['ids'][0].split(','))
        elif url.path.startswith('/api/me/favorites/') and request.method == 'PUT':
            favorite_writes.append(request)

    state_pattern = '**/api/me/question-state?*'
    page.on('request', track_practice_request)
    page.route(state_pattern, lambda route: route.abort(), times=1)
    with page.expect_response(lambda reply: reply.url.endswith('/api/public/questions?limit=20')) as warm_library:
        page.goto(ORIGIN, wait_until='domcontentloaded')
    assert warm_library.value.ok, 'The desktop and touch navigation should warm the first public library page.'
    stem = page.get_by_role('article', name='练习题目').get_by_role('heading', level=1)
    expect(stem).to_be_visible()
    drawer = practice_settings(page)
    topic_mode = drawer.get_by_role('button', name='专题', exact=True)
    random_mode = drawer.get_by_role('button', name='随机', exact=True)
    expect(topic_mode).to_have_attribute('aria-pressed', 'true')
    expect(random_mode).to_have_attribute('aria-pressed', 'false')
    assert topic_mode.evaluate('(e) => getComputedStyle(e).backgroundColor') != random_mode.evaluate('(e) => getComputedStyle(e).backgroundColor')
    drawer.get_by_role('button', name='完成').click()
    favorite_button = page.get_by_role('article', name='练习题目').get_by_role('button', name='收藏本题', exact=True)
    expect(favorite_button).to_be_enabled()
    expect(favorite_button).to_have_attribute('aria-pressed', 'false')
    active_batch = state_reads[0]
    assert len(active_batch) == 15

    def from_active_batch(response):
        url = urlsplit(response.url)
        return url.path == '/api/me/question-state' and parse_qs(url.query)['ids'][0].split(',') == active_batch

    held_write = []
    favorite_pattern = '**/api/me/favorites/*'
    page.route(favorite_pattern, lambda route: held_write.append(route), times=1)
    favorite_button.tap()
    remove_favorite = page.get_by_role('article', name='练习题目').get_by_role('button', name='取消收藏', exact=True)
    expect(remove_favorite).to_have_attribute('aria-pressed', 'true')
    expect(remove_favorite).to_have_attribute('aria-busy', 'true')
    assert held_write and len(favorite_writes) == 1, 'The label must change before the first save responds.'
    assert all(len(ids) != 1 for ids in state_reads), 'Adding a displayed unstarred question must not await a preliminary read.'
    remove_favorite.tap()
    expect(favorite_button).to_have_attribute('aria-pressed', 'false')
    expect(favorite_button).to_have_attribute('aria-busy', 'true')
    assert len(favorite_writes) == 1, 'A second click must not send a concurrent write for the same question.'
    with page.expect_response(from_active_batch):
        held_write[0].continue_()
    expect(favorite_button).not_to_have_attribute('aria-busy', 'true')
    assert [request.post_data_json['favorite'] for request in favorite_writes] == [True, False]

    held_failure = []
    page.route(favorite_pattern, lambda route: held_failure.append(route), times=1)
    favorite_button.tap()
    expect(remove_favorite).to_have_attribute('aria-pressed', 'true')
    assert held_failure
    held_failure[0].fulfill(status=503, json={'error': '收藏未保存，请重试。'})
    expect(favorite_button).to_have_attribute('aria-pressed', 'false')
    expect(page.get_by_role('alert').filter(has_text='收藏未保存')).to_be_visible()
    expect(favorite_button).not_to_have_attribute('aria-busy', 'true')
    state_reads_before_switching = len(state_reads)
    switch_latency = []
    for _ in range(8):
        previous = stem.inner_text()
        start = perf_counter()
        page.get_by_role('button', name='下一题', exact=True).click()
        expect(stem).not_to_have_text(previous)
        switch_latency.append(milliseconds(start))
        expect(favorite_button).to_have_attribute('aria-pressed', 'false')
    reads_during_switch = state_reads[state_reads_before_switching:]
    assert all(len(ids) > 1 for ids in reads_during_switch)
    assert reads_during_switch.count(active_batch) <= 1, 'Only the background refresh may reread the current batch.'

    practice_stem = stem.inner_text()
    correct = int(practice_stem.rsplit(' ', 1)[1]) % 4
    option = page.get_by_role('group', name='选择答案').get_by_role('button')
    expect_stat(page, 0)
    context.set_offline(True)
    favorite_button.click()
    expect(page.get_by_text('离线时无法更新收藏，请联网后重试。')).to_be_visible()
    assert len(favorite_writes) == 3
    explanation = page.get_by_role('button', name='展开解析')
    expect(page.get_by_role('article', name='练习题目').get_by_role('button', name='展开解析')).to_have_count(0)
    expect(page.get_by_text('总解析测试', exact=False)).to_have_count(0)
    expect(page.get_by_text('正确答案', exact=True)).to_have_count(0)
    expect(page.get_by_text('✕ 回答错误', exact=True)).to_have_count(0)
    expect(page.get_by_text('本地已保存，待同步', exact=True)).not_to_be_visible()
    option.nth((correct + 1) % 4).click()
    expect(page.get_by_text('本地已保存，待同步', exact=True)).to_be_visible()
    expect(page.get_by_text('✕ 回答错误', exact=True)).to_have_text('✕ 回答错误')
    expect(option.nth(correct)).to_contain_text('漏选')
    expect(page.get_by_role('button', name='确认提交', exact=True)).not_to_be_visible()
    expect(page.get_by_text('总解析测试', exact=False)).to_contain_text('总解析测试')
    collapse = page.get_by_role('button', name='收起解析')
    background = collapse.evaluate('(element) => getComputedStyle(element).backgroundColor')
    collapse.tap()
    expect(explanation).to_have_css('background-color', background)
    explanation.tap()
    expect(page.get_by_text('总解析测试', exact=False)).to_contain_text('总解析测试')
    page.get_by_role('button', name='下一题', exact=True).click()
    expect(stem).not_to_have_text(practice_stem)
    expect(page.get_by_text('总解析测试', exact=False)).to_have_count(0)
    expect(page.get_by_text('✕ 回答错误', exact=True)).to_have_count(0)
    page.get_by_role('button', name='上一题', exact=True).click()
    expect(stem).to_have_text(practice_stem)
    expect(page.get_by_text('✕ 回答错误', exact=True)).to_have_text('✕ 回答错误')
    page.get_by_role('button', name='展开解析').click()
    expect(page.get_by_text('总解析测试', exact=False)).to_contain_text('总解析测试')

    pending_refresh = []

    def pause_stats(route):
        pending_refresh.append(route)

    page.route('**/api/me/stats', pause_stats)
    start = perf_counter()
    with page.expect_response(lambda reply: reply.url.endswith('/api/attempts/batch') and reply.request.method == 'POST') as sync_reply:
        context.set_offline(False)
    response = sync_reply.value
    assert response.ok, f'Attempt after reconnect returned {response.status}: {response.text()}'
    assert len(response.request.post_data_json['events']) == 1
    expect(page.get_by_text('云端已同步', exact=True)).to_be_visible(timeout=12_000)
    attempt_sync = milliseconds(start)
    expect_stat(page, 0)
    assert pending_refresh, 'The test must check the previous stats during background refresh.'
    for route in pending_refresh:
        route.continue_()
    page.unroute('**/api/me/stats', pause_stats)
    expect_stat(page, 1)

    section(page, '/questions')
    expect(page.get_by_role('searchbox', name='搜索题目')).to_be_visible()
    section(page, '/')
    expect(stem).to_have_text(practice_stem)
    expect(page.get_by_role('article', name='练习题目').get_by_text('已答', exact=True)).to_be_visible()

    drawer = practice_settings(page)
    positions = {name: drawer.get_by_role('button', name=name, exact=True).bounding_box() for name in ('专题','专题随机','随机','错题','收藏')}
    for label in ('专题随机','随机','错题','收藏','专题'):
        mode = drawer.get_by_role('button', name=label, exact=True)
        mode.click()
        expect(mode).to_have_attribute('aria-pressed', 'true')
        assert abs(mode.bounding_box()['x'] - positions[label]['x']) <= 1
    expect(drawer.get_by_role('button', name='顺序', exact=True)).to_have_count(0)
    drawer.get_by_role('button', name='完成').click()
    expect(stem).to_have_text(practice_stem)
    t14 = page.request.get(ORIGIN + '/api/public/questions?topic=t14&mode=practice&limit=50').json()['questions']
    multiple_position = next(index for index, item in enumerate(t14) if item['stem'] == '分层练习样例 50') + 1
    drawer = practice_settings(page)
    drawer.get_by_role('button', name=re.compile('^党的二十届四中全会精神')).tap()
    expect(page.get_by_role('button', name='打开练习设置与导航')).to_contain_text('党的二十届四中全会精神')
    page.get_by_role('button', name='答题卡', exact=True).click()
    page.get_by_role('spinbutton', name='跳转题号').fill(str(multiple_position))
    page.get_by_role('button', name='跳转', exact=True).click()
    expect(stem).to_have_text('分层练习样例 50')
    expect(page.get_by_role('article', name='练习题目').get_by_text('多选题', exact=True)).to_have_text('多选题')
    option.nth(0).tap()
    expect(page.get_by_text('✕ 回答错误', exact=True)).to_have_count(0)
    expect(page.get_by_text('总解析测试', exact=False)).to_have_count(0)
    page.get_by_role('button', name='确认提交', exact=True).tap()
    expect(page.get_by_text('✕ 回答错误', exact=True)).to_have_text('✕ 回答错误')
    expect(page.get_by_text('总解析测试', exact=False)).to_contain_text('总解析测试')

    def preference_write(response):
        return response.url.endswith('/api/me/preferences') and response.request.method == 'PUT' and response.ok

    select_mode(page, '专题随机')
    expect(page.get_by_role('button', name='打开练习设置与导航')).to_contain_text('党的二十届四中全会精神')
    expect(stem).to_have_text(re.compile(r'^分层练习样例 \d+$'))
    t14_stems = {item['stem'] for item in t14}
    for _ in range(3):
        assert stem.inner_text() in t14_stems, '专题随机 must stay inside the selected topic.'
        before = stem.inner_text()
        page.get_by_role('button', name='下一题', exact=True).click()
        expect(stem).not_to_have_text(before)
    select_mode(page, '专题')
    expect(stem).to_have_text('分层练习样例 50')

    if page.locator('html').get_attribute('data-theme') != 'dark':
        with page.expect_response(lambda response: preference_write(response) and response.request.post_data_json.get('theme') == 'dark'):
            page.get_by_role('button', name='切换明暗主题').tap()

    section(page, '/questions')
    check_library_pages(page)
    search = page.get_by_role('searchbox', name='搜索题目')
    expect(search).to_be_visible()
    search_start = perf_counter()
    # The cache-invalidation test withdraws a random t01 item. Use a t14 fixture here.
    search_stem = '分层练习样例 48'
    search.fill(search_stem)
    expect(page.locator('main article')).to_have_count(1)
    expect(page.locator('main article > p').first).to_have_text(search_stem)
    browser_search = milliseconds(search_start)
    search.fill('选项文本 2')
    page.get_by_role('button', name='全部', exact=True).filter(has=page.locator('svg')).tap()
    page.get_by_role('button', name='党的二十届四中全会精神', exact=True).tap()
    page.get_by_role('group', name='按题型筛选').get_by_role('button', name='单选', exact=True).tap()
    with page.expect_response(lambda response: preference_write(response) and
                              response.request.post_data_json.get('library:all', {}).get('status') == 'undone'):
        page.get_by_role('group', name='按作答状态筛选').get_by_role('button', name='未做', exact=True).tap()
    expect(page.get_by_text(re.compile(r'\d+ 道符合条件的题目'))).to_be_visible()

    device = mobile_context(browser)
    elsewhere = device.new_page()
    elsewhere.goto(ORIGIN + '/questions')
    expect(elsewhere.locator('html')).to_have_attribute('data-theme', 'dark')
    expect(elsewhere.get_by_role('searchbox', name='搜索题目')).to_have_value('选项文本 2')
    expect(elsewhere.get_by_role('button', name='党的二十届四中全会精神', exact=True)).to_have_text('党的二十届四中全会精神')
    expect(elsewhere.get_by_role('group', name='按题型筛选').get_by_role('button', name='单选', exact=True)).to_have_attribute('aria-pressed', 'true')
    expect(elsewhere.get_by_role('group', name='按作答状态筛选').get_by_role('button', name='未做', exact=True)).to_have_attribute('aria-pressed', 'true')
    expect(elsewhere.get_by_role('button', name=re.compile('^每页题量'))).to_have_text('30 题')
    section(elsewhere, '/')
    drawer = practice_settings(elsewhere)
    expect(drawer.get_by_role('button', name='专题', exact=True)).to_have_attribute('aria-pressed', 'true')
    drawer.get_by_role('button', name='完成').click()
    expect(elsewhere.get_by_role('article', name='练习题目').get_by_role('heading', level=1)).to_have_text('分层练习样例 50')
    select_mode(elsewhere, '专题')
    expect(elsewhere.get_by_role('button', name='打开练习设置与导航')).to_contain_text('党的二十届四中全会精神')
    device.close()

    section(page, '/exam')
    count = page.get_by_role('spinbutton', name='题数')
    expect(count).to_have_value('50')
    start_exam = page.get_by_role('button', name='开始考试')
    count.fill('101')
    expect(start_exam).to_be_disabled()
    count.fill('8')
    expect(start_exam).to_be_enabled()
    start = perf_counter()
    start_exam.click()
    expect(exam_sheet(page).get_by_role('button')).to_have_count(8)
    page.get_by_role('dialog').get_by_role('button', name='关闭').click()
    browser_exam_start = milliseconds(start)
    wrong_exam_stem = page.get_by_role('article', name='当前考题').get_by_role('heading', level=1).inner_text()
    wrong_option = (int(wrong_exam_stem.rsplit(' ', 1)[1]) + 1) % 4
    first_is_multiple = page.get_by_role('article', name='当前考题').get_by_text('多选题', exact=True).count() > 0
    page.get_by_role('group', name='选择答案').get_by_role('button').nth(wrong_option).click()
    if first_is_multiple:
        page.get_by_role('button', name='下一题', exact=True).tap()
    expect_exam_position(page, 2)
    mark = page.get_by_role('button', name='标记', exact=True)
    marked = page.get_by_role('button', name='已标记', exact=True)
    expect(mark).to_have_attribute('aria-pressed','false')
    mark.tap()
    expect(marked).to_have_attribute('aria-pressed','true')
    page.get_by_role('button', name='切换明暗主题').tap()
    expect(page.locator('html')).to_have_attribute('data-theme','light')
    expect(marked).to_be_visible()
    page.get_by_role('button', name='切换明暗主题').tap()
    expect(page.locator('html')).to_have_attribute('data-theme','dark')
    expect(marked).to_have_attribute('aria-pressed','true')
    next_item = page.get_by_role('button', name='下一题', exact=True)
    next_item.evaluate('(e) => Promise.allSettled(e.getAnimations().map(a => a.finished))')
    next_color = next_item.evaluate('(e) => getComputedStyle(e).backgroundColor')
    was_primary = next_item.evaluate("(e) => e.classList.contains('btn-cta')")
    next_item.tap()
    if next_item.evaluate("(e) => e.classList.contains('btn-cta')") == was_primary:
        expect(next_item).to_have_css('background-color', next_color)
    expect(next_item).to_be_enabled()
    expect(page.get_by_text('草稿已云端同步')).to_be_visible()
    page.reload(wait_until='domcontentloaded')
    expect_exam_position(page, 3)
    expect_exam_marks(page, ['2'])

    test_headers = {'Cookie': f'{COOKIE_NAME}={COOKIE_TOKEN}', 'Origin': ORIGIN, 'X-Study-Account': 'e2e-browser'}
    sessions = page.request.get(ORIGIN + '/api/exams', headers=test_headers).json()['exams']
    draft_id = next(entry['id'] for entry in sessions if entry['status'] == 'draft')
    draft_url = ORIGIN + '/api/exams/' + draft_id
    cloud = page.request.get(draft_url, headers=test_headers).json()['exam']
    assert page.request.put(draft_url, headers=test_headers, data={
        **{field: cloud[field] for field in ('revision', 'marked', 'answers')}, 'position': 3,
    }).ok
    draft_cache_key = f'cqu-study-draft:e2e-browser:{draft_id}'
    page.route(draft_url, lambda route: route.fulfill(status=503, json={'error': '试卷暂时无法读取，请重试。'}), times=1)
    with page.expect_response(lambda response: response.url == draft_url and response.request.method == 'GET') as failed_refresh:
        mark.tap()
    assert failed_refresh.value.status == 503
    expect(page.get_by_text('草稿同步失败')).to_be_visible()
    assert page.evaluate('(key) => localStorage.getItem(key)', draft_cache_key)
    page.get_by_role('button', name='重试同步', exact=True).tap()
    expect_exam_position(page, 4)
    expect_exam_marks(page, ['2','3'])
    expect(page.get_by_text('草稿已云端同步')).to_be_visible()
    assert page.evaluate('(key) => localStorage.getItem(key)', draft_cache_key) is None

    submit = page.get_by_role('button', name='交卷', exact=True)
    dialog = page.get_by_role('dialog', name='确认交卷')
    accept_submit = dialog.get_by_role('button', name='确认交卷', exact=True)
    nav = page.get_by_role('link', name='刷题', exact=True)
    nav.scroll_into_view_if_needed()
    nav_box = nav.bounding_box()
    assert nav_box
    submit.click()
    expect(dialog.get_by_text('还有 7 道题未作答。', exact=False)).to_be_visible()
    dialog.get_by_role('button', name='继续答题').click()
    expect(dialog).to_be_hidden()
    expect_exam_position(page, 4)

    submit_url = draft_url + '/submit'
    page.route(submit_url, lambda route: route.fulfill(status=503, json={'error': '验收时模拟交卷失败'}), times=1)
    submit.click()
    accept_submit.click()
    expect(dialog.get_by_role('alert')).to_have_text('交卷失败，请检查网络后重试。')
    expect(page).to_have_url(ORIGIN + '/exam')

    pending = []
    page.route(submit_url, lambda route: pending.append(route), times=1)
    start = perf_counter()
    with page.expect_request(submit_url):
        accept_submit.click()
    expect(dialog.get_by_role('button', name='交卷中…')).to_be_disabled()
    page.keyboard.press('Escape')
    expect(dialog).to_be_visible()
    page.mouse.click(nav_box['x'] + nav_box['width'] / 2, nav_box['y'] + nav_box['height'] / 2)
    expect(page).to_have_url(ORIGIN + '/exam')
    expect(dialog).to_be_visible()
    assert len(pending) == 1
    pending[0].continue_()
    expect(page.locator('main article')).to_have_count(8)
    expect(dialog).to_be_hidden()
    expect(page).to_have_url(ORIGIN + '/exam')
    browser_exam_submit = milliseconds(start)
    expect(page.get_by_text('/ 8', exact=True)).to_have_text('/ 8')
    expect(page.get_by_label('考试得分')).to_have_text('0')
    original = page.locator('main article > p:first-of-type').all_inner_texts()
    expect(page.locator('main article').nth(1).get_by_text('未作答', exact=False)).to_be_visible()
    expect(page.get_by_role('button', name='原卷重考', exact=True).last).to_be_enabled()

    def wrong_row(text):
        return page.locator('main article').filter(has=page.get_by_text(text, exact=True))

    answered_stems = {practice_stem, '分层练习样例 50', wrong_exam_stem}
    kept_stem = next(s for s in (practice_stem, '分层练习样例 50') if s != wrong_exam_stem)
    section(page, '/wrong')
    for text in original:
        if text in answered_stems:
            expect(wrong_row(text)).to_have_count(1)
            expect(wrong_row(text).get_by_text('正确', exact=False)).to_be_visible()
        else:
            expect(wrong_row(text)).to_have_count(0)
    wrong_row(wrong_exam_stem).get_by_role('button', name='移出错题集').click()
    expect(wrong_row(wrong_exam_stem)).to_have_count(0)
    page.reload(wait_until='domcontentloaded')
    expect(wrong_row(kept_stem)).to_have_count(1)
    expect(wrong_row(wrong_exam_stem)).to_have_count(0)

    section(page, '/exam')
    with page.expect_response(lambda response: response.url == draft_url + '/replay' and
                              response.request.method == 'POST') as replay_from_result:
        check_exam_result_header(page).tap()
    assert replay_from_result.value.ok
    first_replay = replay_from_result.value.json()['exam']
    replay_order = [item['stem'] for item in first_replay['items']]
    assert sorted(replay_order) == sorted(original) and replay_order != original
    expect(exam_sheet(page).get_by_role('button')).to_have_count(8)
    page.get_by_role('dialog').get_by_role('button', name='关闭').click()
    expect_exam_position(page, 1)
    expect_exam_marks(page, [])
    for index, text in enumerate(replay_order, start=1):
        exam_jump(page, index)
        expect(page.get_by_role('article', name='当前考题').get_by_role('heading', level=1)).to_have_text(text)
    if page.get_by_role('article', name='当前考题').get_by_text('多选题', exact=True).count():
        expect(next_item).to_be_disabled()
    else:
        expect(page.get_by_role('button', name='交卷查看结果')).to_be_enabled()
    expect(page.get_by_text('草稿已云端同步')).to_be_visible()
    page.reload(wait_until='domcontentloaded')
    expect_exam_position(page, 8)
    expect(page.get_by_role('article', name='当前考题').get_by_role('heading', level=1)).to_have_text(replay_order[-1])
    exam_jump(page, replay_order.index(wrong_exam_stem) + 1)
    page.get_by_role('group', name='选择答案').get_by_role('button').nth(wrong_option).click()
    page.get_by_role('button', name='交卷', exact=True).click()
    accept_submit.click()
    expect(page.locator('main article')).to_have_count(8)
    expect(page.locator('main article > p:first-of-type')).to_have_text(replay_order)
    section(page, '/wrong')
    expect(wrong_row(wrong_exam_stem)).to_have_count(1)
    for text in original:
        expect(wrong_row(text)).to_have_count(1 if text in answered_stems else 0)
    section(page, '/exam')
    page.get_by_role('button', name=re.compile('返回$')).first.click()
    page.get_by_role('button', name='历史记录').click()
    check_exam_history_header(page)
    expect(page.get_by_role('region', name='考试历史').get_by_text(re.compile(r'^\d+\s*/\s*8 分$'))).to_have_text([re.compile(r'^\d+\s*/\s*8 分$'), re.compile(r'^\d+\s*/\s*8 分$')])
    page.get_by_role('region', name='考试历史').get_by_role('button', name=re.compile(r'8 分$')).first.click()
    expect(page.locator('main article > p:first-of-type')).to_have_text(replay_order)
    page.get_by_role('button', name='← 返回', exact=True).first.click()
    check_exam_history_header(page)
    page.get_by_role('region', name='考试历史').get_by_role('button', name=re.compile(r'8 分$')).first.click()
    expect(page.locator('main article > p:first-of-type')).to_have_text(replay_order)
    replay_url = ORIGIN + '/api/exams/' + first_replay['id'] + '/replay'
    with page.expect_response(lambda response: response.url == replay_url and
                              response.request.method == 'POST') as replay_from_history:
        check_exam_result_header(page).tap()
    assert replay_from_history.value.ok
    replayed = replay_from_history.value.json()['exam']
    history_replay_order = [item['stem'] for item in replayed['items']]
    assert sorted(history_replay_order) == sorted(original) and history_replay_order != replay_order
    assert replayed['id'] != first_replay['id']
    assert replayed['answers'] == {} and replayed['marked'] == [] and replayed['position'] == 0
    expect_exam_position(page, 1)
    page.get_by_role('button', name='交卷', exact=True).click()
    accept_submit.click()
    expect(page.locator('main article')).to_have_count(8)
    with page.expect_response(lambda response: preference_write(response) and
                              response.request.post_data_json.get('exam', {}).get('screen') == 'entrance'):
        page.get_by_role('button', name='← 返回', exact=True).first.click()

    section(page, '/')
    expect(stem).to_be_visible()
    check_feedback(page, ORIGIN, check_study_footer)
    page.get_by_role('link', name='打开友情赞助页面').click()
    expect(page.get_by_role('heading', name='友情赞助')).to_be_visible()
    section(page, '/')
    expect(stem).to_be_visible()
    expect(page.get_by_role('heading', name='友情赞助')).to_have_count(0)
    section(page, '/wrong')
    expect(page.get_by_text(re.compile(r'^共 \d+ 道错题$'))).to_be_visible()
    section(page, '/favorites')
    expect(page.get_by_text(re.compile(r'^共 \d+ 道收藏$'))).to_be_visible()
    page.get_by_role('link', name='账号', exact=True).click()
    expect(page).to_have_url(ORIGIN + '/account')
    expect(page.get_by_role('heading', name='账号')).to_be_visible()
    page.get_by_role('link', name=re.compile('返回练习$')).click()
    expect(page).to_have_url(ORIGIN + '/')
    expect(page.get_by_role('link', name='刷题', exact=True)).to_have_attribute('aria-current', 'page')
    expect(stem).to_be_visible()
    cookies = context.cookies()
    context.close()

    desktop = browser.new_context(viewport={'width': 1280, 'height': 720})
    desktop.add_cookies(cookies)
    page = desktop.new_page()
    page.goto(ORIGIN + '/exam')
    expect(page.get_by_role('heading', name='模拟考试')).to_be_visible()
    check_study_footer(page)
    brand = page.get_by_role('link', name='重庆大学入党积极分子练习')
    expect(brand).to_be_visible()
    expect(brand.locator('img')).to_have_js_property('naturalWidth',160)
    nav = page.get_by_role('navigation', name='学习导航')
    before = nav.bounding_box()
    section(page, '/questions')
    expect(page.locator('main article').first).to_be_visible()
    assert page.evaluate('document.documentElement.scrollHeight > innerHeight')
    page.evaluate('window.scrollTo(0, 0)')
    after = nav.bounding_box()
    assert before and after
    route_shift = max(abs(before[axis] - after[axis]) for axis in ('x', 'y'))
    assert route_shift <= 1, f'Navigation shifted {route_shift:.2f} px across short and tall pages'
    section(page, '/exam')
    page.get_by_role('button', name='历史记录').click()
    check_exam_history_header(page)
    page.get_by_role('region', name='考试历史').get_by_role('button', name=re.compile(r'8 分$')).first.click()
    replay = check_exam_result_header(page)
    base_color = replay.evaluate('(e)=>getComputedStyle(e).backgroundColor')
    replay.hover()
    expect(replay).to_be_enabled()
    assert replay.evaluate('(e)=>getComputedStyle(e).color') != base_color
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    desktop.close()

    return {
        'browser': browser.version,
        'viewportCssPx': '390x844',
        'firstAnswerableMs': summarize(first_answerable),
        'lcpObservedMs': summarize(largest),
        'clsObserved': summarize(layout_shifts),
        'clickToQuestionChangedMs': summarize(switch_latency),
        'offlineAttemptReconnectToSyncedMs': round(attempt_sync, 2),
        'searchInputToFilteredResultMs': round(browser_search, 2),
        'startTo8ExamItemsMs': round(browser_exam_start, 2),
        'submitTo8ResultItemsMs': round(browser_exam_submit, 2),
        'desktopNavShiftPx': round(route_shift, 2),
    }


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, ignore_default_args=['--hide-scrollbars'])
    try:
        check_chat(browser, mobile_context, ORIGIN, HOST, COOKIE_NAME)
        check_author_chat(browser, mobile_context, ORIGIN, HOST, COOKIE_NAME)
        check_undone_practice(browser, ORIGIN, HOST, COOKIE_NAME)
        check_favorite_tail(browser)
        check_exam_conflict(browser, ORIGIN, HOST, COOKIE_NAME)
        check_exam_receipts(browser, ORIGIN, HOST, COOKIE_NAME)
        print('CHAT_BROWSER_E2E two accounts, mobile and desktop, rename persistence, emoji and plain text')
        print('BROWSER_E2E ' + json.dumps(run(browser), ensure_ascii=False))
        check_shell(browser, ORIGIN, COOKIE_NAME)
    finally:
        browser.close()
