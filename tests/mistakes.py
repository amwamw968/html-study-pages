"""Synthetic, isolated end-to-end tests. See README for optional local engine fixtures."""
import argparse
import base64
import json
from pathlib import Path
from playwright.sync_api import sync_playwright
from regression import BASE, serve

PHOTO = """() => {
  const c = document.createElement('canvas');
  c.width = 800; c.height = 940;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'white'; ctx.fillRect(0,0,800,940);
  ctx.fillStyle = 'black'; ctx.font = 'bold 44px Arial';
  ctx.fillText('HELLO TEST 1234', 40, 185);
  ctx.fillText('SECOND 456', 40, 485);
  ctx.fillRect(350, 350, 100, 100);
  ctx.fillStyle = 'red'; ctx.fillRect(626, 158, 46, 20);
  ctx.fillStyle = 'blue'; ctx.fillRect(676, 158, 46, 20);
  return c.toDataURL().split(',')[1];
}"""


def idle(p):
    p.wait_for_selector('main:not([inert])', state='attached')


def enter(p):
    p.goto(BASE)
    p.locator('a[href="./mistakes.html"]').click()
    idle(p)
    assert p.url == BASE + 'mistakes.html'


def attach(p, selector, files):
    with p.expect_file_chooser() as event:
        p.locator(selector).click()
    event.value.set_files(files)
    idle(p)


def drag(p, selector, start, end):
    e = p.locator(selector)
    e.scroll_into_view_if_needed()
    r = e.bounding_box()
    def move(point):
        p.mouse.move(r['x']+r['width']*point[0], r['y']+r['height']*point[1])
    move(start)
    p.mouse.down()
    move(end)
    p.mouse.up()


def pixel(p, x, y):
    return p.locator('#preview canvas').evaluate(
        '(c, xy) => Array.from(c.getContext("2d").getImageData(...xy,1,1).data.slice(0,3))', [x,y])


def run(browser, args):
    errors, external = [], []
    def intercept(route):
        req = route.request
        if req.url.startswith('https://cdn.jsdelivr.net/') and args.engines:
            name = req.url.split('/')[-1]
            external.append((req.method, name, req.headers.get('referer')))
            fixture = args.engines / name
            if fixture.is_file():
                return route.fulfill(path=fixture, headers={'Access-Control-Allow-Origin': '*'},
                    content_type='application/octet-stream' if name.endswith('traineddata') else 'text/javascript')
        return serve(route)

    def page(mobile=False):
        ctx = browser.new_context(locale='zh-CN', is_mobile=mobile, has_touch=mobile,
            viewport=({'width':390,'height':844} if mobile else {'width':1280,'height':960}))
        ctx.route('**/*', intercept)
        p = ctx.new_page()
        p.set_default_timeout(15000)
        p.on('pageerror', lambda error: errors.append(str(error)))
        p.on('dialog', lambda dialog: dialog.accept())
        return p

    def snap(p, name):
        assert p.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), name
        if args.out:
            p.screenshot(path=args.out/(name+'.png'),full_page=True)

    p = page()
    enter(p)
    snap(p, 'start')
    destination = p.locator('#phoneLink').get_attribute('href')
    assert destination == BASE + 'mistakes.html?capture=1'
    if args.jsqr:
        p.add_script_tag(path=str(args.jsqr))
        decoded = p.locator('#qr').evaluate("""c =>
            jsQR(c.getContext('2d').getImageData(0,0,c.width,c.height).data, c.width, c.height).data""")
        assert decoded == destination
        print('OK: decoded QR URL', decoded, flush=True)
    data = base64.b64decode(p.evaluate(PHOTO))
    photo = {'name':'mock.png','mimeType':'image/png','buffer':data}
    attach(p, '#upload', [photo] * 17)
    assert p.locator('#start').is_visible() and '16' in p.locator('#status').text_content()
    attach(p, '#upload', [photo, photo])
    assert p.locator('#pages button').count() == 2
    p.locator('#regions button').first.click()
    snap(p, 'desk')
    assert p.locator('#preview canvas').is_visible()
    top = int(p.locator('#y').input_value())
    assert pixel(p, 640, 165-top) == [255,0,0]
    p.locator('#red').check()
    assert pixel(p,640,165-top) == [255]*3 and pixel(p,690,165-top) == [0,0,255]
    p.locator('#blue').check()
    assert pixel(p,690,165-top) == [255]*3
    assert not external
    if args.engines:
        p.locator('#ocr').click()
        idle(p)
        assert '1234' in p.locator('#text').input_value(), p.locator('#status').text_content()
        print('OK: recognized synthetic text', p.locator('#text').input_value()[:80], flush=True)
    p.locator('#text').fill('Alpha <img src=x onerror=alert(1)>')
    p.locator('#answer').fill('KEY ONE')
    p.locator('#questionNumber').fill('7')
    p.locator('#tags').fill('分数，计算')
    p.locator('#source').fill('A 卷')
    p.locator('#save').click()
    idle(p)
    assert p.locator('#total').text_content() == '1', p.locator('#status').text_content()
    p.locator('#pages button').nth(1).click()
    drag(p, '#stage', (.1,.29), (.9,.57))
    snap(p, 'box')
    before = pixel(p,320,128)
    assert before == [0,0,0]
    p.locator('#erase').click()
    drag(p, '#preview', (.45,.49), (.55,.49))
    assert pixel(p,320,128) == [255]*3
    p.locator('#undo').click()
    assert pixel(p,320,128) == before
    drag(p, '#preview', (.45,.49), (.55,.49))
    p.locator('#text').fill('Beta')
    p.locator('#tags').fill('代数')
    p.locator('#source').fill('B 卷')
    p.locator('#save').click()
    idle(p)
    p.locator('#finish').click()
    p.reload()
    idle(p)
    p.locator('#toBank').click()
    assert p.locator('.card').count() == 2
    assert p.locator('.card img').count() == 2
    assert '第 2 页' in p.locator('.card h3').first.text_content()
    snap(p, 'bank')
    p.locator('#origin').select_option('A 卷')
    assert p.locator('.card').count() == 1
    p.locator('#tag').select_option('代数')
    assert p.locator('.card').count() == 0
    p.locator('#clear').click()
    p.locator('#from').fill('2099-01-01')
    assert p.locator('.card').count() == 0
    p.locator('#clear').click()
    p.locator('#search').fill('Alpha')
    p.locator('.card button').first.click()
    idle(p)
    p.locator('#revert').click()
    assert pixel(p,640,165-top)[0] > 210 and pixel(p,640,165-top)[1] < 35
    p.locator('#red').check()
    p.locator('#save').click()
    idle(p)
    p.locator('.card .delete').click()
    idle(p)
    assert p.locator('#total').text_content() == '1'
    p.locator('#recover').click()
    idle(p)
    p.locator('#clear').click()
    assert p.locator('#total').text_content() == '2'
    with p.expect_download() as event:
        p.locator('#export').click()
    backup = event.value.path().read_bytes()
    assert len(json.loads(backup)['records']) == 2
    idle(p)
    p.locator('#all').click()
    p.locator('#toExam').click()
    assert p.locator('.question img').count() == 2
    assert not p.locator('.keys').count()
    snap(p, 'exam')
    # The rendered print source must be the cleaned crop, not its archived original.
    cleaned = p.locator('.question img').nth(1).evaluate('''async (img, top) => {
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        ctx.drawImage(img,0,0);
        return Array.from(ctx.getImageData(640,165-top,1,1).data.slice(0,3));
    }''', top)
    assert min(cleaned) > 225, cleaned
    graphic_pdf = p.pdf(prefer_css_page_size=True)
    assert graphic_pdf.startswith(b'%PDF')
    if args.out:
        (args.out/'pictures.pdf').write_bytes(graphic_pdf)
    p.locator('#useText').check()
    assert p.locator('.prompt').first.text_content() == 'Beta'
    p.get_by_role('button', name='下移第 1 题').click()
    assert p.locator('.prompt').first.text_content().startswith('Alpha <img')
    assert not p.locator('#sheet img').count()
    p.locator('#solutions').check()
    assert 'KEY ONE' in p.locator('.keys').inner_text()
    p.evaluate('window.print = () => {window.didPrint = true}')
    p.locator('#print').click()
    idle(p)
    assert p.evaluate('window.didPrint')
    p.emulate_media(media='print')
    assert p.locator('#sheet').is_visible() and not p.locator('header').is_visible()
    assert not p.locator('.question button').first.is_visible()
    pdf = p.pdf(prefer_css_page_size=True)
    assert pdf.startswith(b'%PDF')
    if args.out:
        (args.out/'paper.pdf').write_bytes(pdf)
    p.emulate_media(media='screen')
    print('OK: capture, cleanup, save, reload, filters, edit, undo delete, export, order, print', flush=True)

    m = page(True)
    m.goto(destination)
    idle(m)
    snap(m, 'mobile')
    assert m.locator('#photo').get_attribute('capture') == 'environment'
    attach(m, '#camera', photo)
    m.locator('#regions button').first.tap()
    snap(m, 'mobile-edit')
    m.locator('#red').tap()
    m.locator('#save').tap()
    idle(m)
    m.locator('#toBank').tap()
    assert m.locator('.card').count() == 1
    file = {'name':'backup.json','mimeType':'application/json','buffer':backup}
    for expected in ['导入 2 题','跳过 2 题']:
        attach(m, '[data-pick=restore]', file)
        assert expected in m.locator('#status').text_content()
        assert m.locator('.card').count() == 3
    snap(m, 'mobile-bank')
    m.locator('#all').tap()
    m.locator('#toExam').tap()
    snap(m, 'mobile-exam')
    print('OK: phone capture chooser, isolated stores, transfer via backup, duplicate handling', flush=True)
    if args.engines:
        p.locator('#toIn').click()
        doc = browser.new_page()
        doc.set_content('<style>p {break-before:page;font:36px sans-serif}</style>'
                        '<p>Question 1</p><p>Question 2</p>')
        payload = {'name':'test.pdf', 'mimeType':'application/pdf', 'buffer':doc.pdf()}
        doc.close()
        attach(p, '#upload', payload)
        assert p.locator('#pages button').count() == 2, p.locator('#status').text_content()
        p.locator('#pages button').nth(1).click()
        p.locator('#regions button').first.click()
        p.locator('#save').click()
        idle(p)
        assert p.locator('#total').text_content() == '3'
        assert len(external) == 7 and all(method == 'GET' and not ref for method, _, ref in external), external
        print('OK: 2-page PDF and OCR via local engine fixtures (GET only)', flush=True)
    assert not errors, errors
    p.context.close()
    m.context.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--chrome')
    parser.add_argument('--engines', type=Path, help='Optional offline PDF/OCR fixtures directory')
    parser.add_argument('--jsqr', type=Path, help='Optional path to jsQR.js for a real decode check')
    parser.add_argument('--out', type=Path, help='Optional directory for local review screenshots')
    opts = parser.parse_args()
    if opts.out:
        opts.out.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=opts.chrome)
        run(browser, opts)
        browser.close()
