"""Offline browser regression tests; requires Python 3.10+ and Playwright."""
import argparse
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://study.test/html-study-pages/'
COUNTS = {'冠': 37, '幂': 16, '横': 29, '运': 16, '进': 44}


def serve(route):
    # Only serve the published files. No CDN, signed-in session or network.
    url = route.request.url
    if not url.startswith(BASE):
        return route.abort()
    path = unquote(urlsplit(url).path).removeprefix('/html-study-pages/')
    target = (ROOT / (path or 'index.html')).resolve()
    if target.parent != ROOT or target.suffix not in {'.js', '.css', '.html'}:
        return route.abort()
    return route.fulfill(path=target)


def search(page):
    page.goto(BASE)
    links = []
    for kind, total in [('knowledge', 45), ('problem', 145)]:
        page.locator('#kind-' + kind).click()
        while page.locator('#search-more').is_visible():
            page.locator('#search-more').click()
        results = page.locator('.search-result-card a')
        assert results.count() == total
        links += results.evaluate_all('nodes => nodes.map(a => a.href)')
    assert len(set(links)) == 190
    page.locator('#kind-all').click()
    field = page.locator('#global-search-input')
    field.fill('平方和 奇数')
    assert page.locator('.search-result-card').count()
    field.fill('数 数')
    assert page.locator('mark mark').count() == 0
    field.fill('<不匹配> [*]')
    assert page.locator('.search-empty').is_visible()
    page.locator('#btn-clear-search').click()
    assert page.locator('#view-home').is_visible()
    return links


def lesson(page, file):
    key = file[0]
    cards = page.locator('.problem-card, .entry-card')
    assert cards.count() == COUNTS[key], file
    button = page.locator('.accordion-trigger').first
    panel = page.locator('#' + button.get_attribute('aria-controls'))
    before = panel.is_visible()
    button.press('Enter')
    assert panel.is_visible() != before and button.evaluate('b => b === document.activeElement')
    search_box = page.locator('input[type=search]')
    search_box.fill('no matching entry 999')
    assert not cards.count()
    search_box.fill('')
    assert cards.count() == COUNTS[key] and panel.is_visible() != before
    marker = page.locator('.check-item input' if key == '幂' else '.problem-card .mastery-btn').first
    marker.click()
    page.reload()
    assert marker.is_checked() if key == '幂' else marker.get_attribute('aria-pressed') == 'true'

    page.locator('#quiz-count').select_option('all')
    page.locator('[onclick="generateQuiz()"]').click()
    if key == '冠':
        slider = page.locator('#lab-mountain-n')
        slider.press('ArrowRight')
        page.keyboard.press('ArrowRight')
        assert slider.input_value() == '7'
        answer = page.locator('#quiz-ans-s1_task1')
        for value, expected in [('9,00', 'wrong'), ('９００', 'correct'), ('900.0', 'correct')]:
            answer.fill(value)
            assert page.locator('#feedback-s1_task1 .' + expected).is_visible()
        page.reload()
        assert answer.input_value() == '900.0'
    elif key == '进':
        page.locator('#quiz-show-answers').check()
        assert page.locator('#quiz-output .answer-callout').first.is_visible()
    else:
        page.locator('[onclick="toggleAllQuizAnswers()"]').click()
        page.locator('[onclick^="toggleSingleQuizAnswer"]').first.click()
        answers = page.locator('.quiz-question .accordion-panel')
        assert not answers.first.is_visible() and answers.nth(1).is_visible()
        meta = page.locator('#quiz-paper-meta').inner_text()
        page.locator('#sec-quiz select').first.select_option(index=1)
        page.reload()
        assert not answers.first.is_visible() and answers.nth(1).is_visible()
        assert page.locator('#quiz-paper-meta').inner_text() == meta
    with page.expect_download() as export:
        page.locator('#sec-quiz [onclick^=export]').click()
    assert export.value.path().read_text(encoding='utf8').strip()
    page.emulate_media(media='print')
    assert page.locator('#sec-quiz').is_visible() and not cards.first.is_visible()
    page.emulate_media(media='screen')


def check_links(page, links):
    for url in links:
        page.goto(url)
        valid = page.evaluate("""() => {
            const params = new URLSearchParams(location.search);
            const id = params.get('item'), tab = params.get('tab');
            if (id) {
                const card = document.getElementById('card-' + id) || document.getElementById('quiz-' + id);
                return !!card?.querySelector('.accordion-panel')?.offsetHeight;
            }
            if (tab) {
                const active = document.querySelector('[role=tab][aria-selected=true]');
                return active?.getAttribute('onclick').includes("'" + tab + "'");
            }
            return location.hash === '#sec-missing8' && !!document.querySelector(location.hash)?.offsetHeight;
        }""")
        assert valid, unquote(url)


def run(browser, all_links):
    errors = []
    ctx = browser.new_context(locale='zh-CN', reduced_motion='reduce', viewport={'width': 390, 'height': 844})
    ctx.route('**/*', serve)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    links = search(page)
    for file in sorted(ROOT.glob('*.html')):
        if file.stem in {'index', 'mistakes'}:
            continue
        tab = 'gaosi' if file.name[0] in '冠运' else 'xes'
        page.locator('#tab-' + tab).click()
        page.locator(f'a[href="./{file.name}"]').first.click()
        lesson(page, file.name)
        page.locator('a[href="./index.html"]').first.click()
        print('OK', file.name, flush=True)
    page.goto(BASE + next(ROOT.glob('运*.html')).name)
    page.evaluate("""() => localStorage.setItem('sports_perm_comb_v2', JSON.stringify({
        masteredIds: ['p027-signal', 'p027-signal', 'missing'], quizIds: ['missing'],
        quizConfig: { count: -5, category: 'invalid' }, activeTab: 'missing'
    }))""")
    page.reload()
    assert page.locator('.problem-card.is-mastered').count() == 1
    assert page.locator('.quiz-question').count() == 5
    if all_links:
        check_links(page, links)
        print('OK: 190 direct links')
    assert not errors, errors
    ctx.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--chrome', help='Optional Chromium executable')
    parser.add_argument('--all-links', action='store_true', help='Open all 190 links as well')
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome)
        run(browser, args.all_links)
        browser.close()
