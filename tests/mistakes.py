"""Synthetic, isolated end-to-end tests. See README for optional local engine fixtures."""
import argparse
import base64
import json
from pathlib import Path
from playwright.sync_api import sync_playwright
from regression import BASE, ROOT, serve

PHOTO = """() => {
  const c = document.createElement('canvas');
  c.width = 800; c.height = 940;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'white'; ctx.fillRect(0,0,800,940);
  ctx.fillStyle = 'black'; ctx.font = 'bold 44px Arial';
  ctx.fillText('HELLO TEST 1234', 40, 185);
  ctx.fillText('SECOND 456', 40, 485);
  ctx.fillRect(350, 350, 100, 100);
  ctx.strokeStyle = 'red'; ctx.lineWidth = 6; ctx.beginPath();
  ctx.moveTo(622,147); ctx.lineTo(658,183); ctx.moveTo(658,147); ctx.lineTo(622,183); ctx.stroke();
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
        if req.url.startswith(BASE + 'vendor/katex-0.19.1/'):
            f = req.url.removeprefix(BASE)
            if f in {'vendor/katex-0.19.1/katex.min.css','vendor/katex-0.19.1/katex.min.js'}:
                return route.fulfill(path=ROOT / f)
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
    p.locator('#regionList button[data-region]').first.click()
    snap(p, 'desk')
    assert p.locator('#preview canvas').is_visible()
    top = int(p.locator('#y').input_value())
    left = int(p.locator('#x').input_value())
    assert pixel(p, 640-left, 165-top) == [255,255,255]  # cleaned automatically
    p.locator('#compare').click()
    assert pixel(p, 640-left, 165-top) == [255,0,0] and p.locator('#compareTip').is_visible()
    p.locator('#compare').click()
    assert pixel(p, 640-left, 165-top) == [255,255,255]
    p.locator('#revert').click()
    assert pixel(p, 640-left, 165-top) == [255,0,0]
    p.locator('#red').check()
    assert pixel(p,640-left,165-top) == [255]*3 and pixel(p,690-left,165-top) == [0,0,255]
    p.locator('#blue').check()
    assert pixel(p,690-left,165-top) == [255]*3
    assert not external
    if args.engines:
        p.locator('#text').fill('原有已核对题干')
        p.locator('#ocr').click()
        idle(p)
        assert '1234' in p.locator('#ocrCandidate').input_value(), p.locator('#status').text_content()
        assert p.locator('#text').input_value() == '原有已核对题干'
        p.locator('#ocrDiscard').click()
        assert p.locator('#ocrReview').is_hidden() and p.locator('#text').input_value() == '原有已核对题干'
        p.locator('#text').fill('')
        p.locator('#ocr').click()
        idle(p)
        p.locator('#ocrAccept').click()
        assert '1234' in p.locator('#text').input_value() and p.locator('#ocrReview').is_hidden()
        print('OK: OCR is a separate draft before explicit acceptance', flush=True)
    p.locator('#ocrBox').click()
    full_size=p.locator('#preview canvas').evaluate('c=>[c.width,c.height]')
    drag(p,'#preview canvas',(.1,.12),(.8,.4))
    assert p.locator('#preview .ocr-outline').is_visible()
    assert p.locator('#preview canvas').evaluate('c=>[c.width,c.height]') == full_size
    p.locator('#ocrReset').click()
    assert p.locator('#preview .ocr-outline').count() == 0
    p.locator('#text').fill('Alpha <img src=x onerror=alert(1)>')
    p.locator('#answer').fill('KEY ONE')
    p.locator('#questionNumber').fill('7')
    p.locator('#tags').fill('分数，计算')
    p.locator('#source').fill('A 卷')
    p.locator('#save').click()
    idle(p)
    assert p.locator('#total').text_content() == '1', p.locator('#status').text_content()
    p.locator('#pages button').nth(1).click()
    p.locator('#addBox').click()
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
    assert pixel(p,640-left,165-top)[0] > 210 and pixel(p,640-left,165-top)[1] < 35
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
    cleaned = p.locator('.question img').nth(1).evaluate('''async (img, [left, top]) => {
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        ctx.drawImage(img,0,0);
        return Array.from(ctx.getImageData(640-left,165-top,1,1).data.slice(0,3));
    }''', [left,top])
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
    m.locator('#addBox').tap()
    canvas = m.locator('#paperImg canvas')
    canvas.scroll_into_view_if_needed()
    r = canvas.bounding_box()
    count = m.locator('.region-card').count()
    session = m.context.new_cdp_session(m)
    def touch(kind, fx, fy):
        points = [{'x':r['x']+fx*r['width'],'y':r['y']+fy*r['height']}] if kind != 'touchEnd' else []
        session.send('Input.dispatchTouchEvent', {'type':kind,'touchPoints':points})
    touch('touchStart', .07, .23)
    touch('touchMove', .86, .4)
    touch('touchEnd', 0, 0)
    assert m.locator('.region-card').count() == count + 1
    # CDP starts a real touch drag; click tests the same delete control
    # after the synthetic gesture (some Chromium builds suppress its trailing tap).
    m.locator('#deleteBox').click()
    assert m.locator('.region-card').count() == count, errors
    m.locator('#regionList button[data-region]').first.tap()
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
        p.locator('#regions button').first.click()  # unmarked synthetic PDF
        p.locator('#save').click()
        idle(p)
        assert p.locator('#total').text_content() == '3'
        assert len(external) == 7 and all(method == 'GET' and not ref for method, _, ref in external), external
        print('OK: 2-page PDF and OCR via local engine fixtures (GET only)', flush=True)
    # Candidate review: a two-column landscape is read vertically without
    # rotating text, and a distinct paper turned sideways can be corrected.
    q = page()
    enter(q)
    two_cols = q.evaluate("""() => {
        const c = document.createElement('canvas');
        c.width=1500; c.height=900;
        const ctx=c.getContext('2d');
        ctx.fillStyle='white'; ctx.fillRect(0,0,c.width,c.height);
        ctx.font='25px sans-serif';
        for (const x of [45,805]) {
          ctx.fillStyle='#111';
          for (let y=130;y<760;y+=93) ctx.fillText('Problem 2: Find the height or the area of the figure.',x,y);
        }
        return c.toDataURL().split(',')[1];
    }""")
    sample = {'name':'two-cols.png','mimeType':'image/png','buffer':base64.b64decode(two_cols)}
    attach(q, '#upload', [sample, sample])
    assert q.locator('#paperImg canvas').count() == 2
    assert q.locator('#regionList .region-card').count() >= 6
    assert q.locator('#total').text_content() == '0'
    assert q.locator('#batchAdd').is_disabled()
    q.locator('#stackWidth').click()
    assert q.locator('#paperImg canvas').count() == 1
    assert q.locator('#paperImg canvas').evaluate('c => [c.width,c.height]') == [1500,900]
    q.locator('#stackWidth').click()
    assert q.locator('#paperImg canvas').count() == 2
    q.locator('#stackWidth').click()  # view original as one canvas while exercising frame drag
    initial = q.locator('.region-card').count()
    q.locator('#addBox').click()
    drag(q,'#paperImg canvas',(.12,.43),(.44,.56))
    assert q.locator('.region-card').count() == initial + 1
    q.locator('#deleteBox').click()
    q.wait_for_function('n => document.querySelectorAll(".region-card").length === n',arg=initial)
    q.locator('#regionList button[data-region]').first.click()
    before = int(q.locator('#y').input_value())
    before_h = int(q.locator('#h').input_value())
    frame = q.locator('.paper-frame.selected')
    frame.scroll_into_view_if_needed()
    r = frame.bounding_box()
    q.mouse.move(r['x']+r['width']/2,r['y']+r['height']/2)
    q.mouse.down()
    q.mouse.move(r['x']+r['width']/2,r['y']+r['height']/2+18,steps=3)
    q.mouse.up()
    assert int(q.locator('#y').input_value()) > before
    handle = q.locator('.paper-frame.selected [data-handle=se]')
    handle.scroll_into_view_if_needed()
    r = handle.bounding_box()
    q.mouse.move(r['x']+r['width']/2,r['y']+r['height']/2)
    q.mouse.down()
    q.mouse.move(r['x']+r['width']/2,r['y']+r['height']/2+12,steps=3)
    q.mouse.up()
    assert int(q.locator('#h').input_value()) > before_h
    q.locator('#text').fill(r'第一题 $\frac{2}{3}$')
    q.locator('#answer').fill(r'$$x^2 + 1$$')
    q.locator('#mathPreview').click()
    q.wait_for_selector('#mathSample .katex')
    q.locator('#regionList select').first.select_option('wrong')
    q.locator('#regionList select').nth(2).select_option('correct')
    assert q.locator('#regionList input').nth(2).is_disabled()
    q.locator('#regionList input').first.check()
    q.locator('#pages button').nth(1).click()
    q.locator('#regionList select').nth(1).select_option('wrong')
    q.locator('#regionList input').nth(1).check()
    q.locator('#text').fill('Unrelated draft, which must not be discarded by a batch save.')
    q.locator('#batchAdd').click()
    idle(q)
    assert q.locator('#total').text_content() == '2'
    assert q.locator('#draft').is_visible() and 'Unrelated draft' in q.locator('#text').input_value()
    assert q.locator('#regionList input').nth(1).is_disabled()
    q.locator('#rotateRight').click()
    idle(q)
    assert q.locator('#paperImg canvas').evaluate('c => [c.width,c.height]') == [900,1500]
    q.locator('#resetOrientation').click()
    idle(q)
    assert q.locator('#paperImg canvas').count() == 2
    assert q.locator('#regionList input').nth(1).is_disabled()
    assert q.locator('#total').text_content() == '2'
    snap(q, 'v3-double-column')
    q.locator('#finish').click()
    q.locator('#toBank').click()
    assert q.locator('.card').count() == 2
    q.locator('#all').click()
    q.locator('#toExam').click()
    q.locator('#useText').check()
    q.locator('#solutions').check()
    assert q.locator('#sheet .katex').count() == 2
    q.emulate_media(media='print')
    assert q.pdf(prefer_css_page_size=True).startswith(b'%PDF')
    q.emulate_media(media='screen')
    q.locator('#toIn').click()
    sideways = q.evaluate("""() => {
        const c = document.createElement('canvas');
        c.width=900; c.height=1250;
        const ctx=c.getContext('2d');
        ctx.fillStyle='white'; ctx.fillRect(0,0,c.width,c.height);
        const lines = ['Please finish problem A before tomorrow morning.',
          '5. Calculate the area of the hatched rectangle below.',
          'Use the short tables to solve each comparison.',
          'Look at each group and find its missing number.',
          'How many circles can be arranged on one sheet?',
          'Show the order you would use to find the answer.',
          'Multiply the number by four and divide it by one half.'];
        ctx.fillStyle='#111'; ctx.font='27px sans-serif';
        lines.forEach((line,i)=>ctx.fillText(line,80,178+i*96));
        const wide=document.createElement('canvas');
        wide.width=1250;wide.height=900;
        const out=wide.getContext('2d');
        out.translate(wide.width,0);out.rotate(Math.PI/2);out.drawImage(c,0,0);
        return wide.toDataURL().split(',')[1];
    }""")
    attach(q, '#upload', {'name':'sideways.png','mimeType':'image/png','buffer':base64.b64decode(sideways)})
    assert '已自动转正' in q.locator('#orientation').text_content(), q.locator('#orientation').text_content()
    assert q.locator('#paperImg canvas').evaluate('c => [c.width,c.height]') == [900,1250]
    print('OK: portrait preview of a landscape two-column sheet, sideways auto-correction, manual undo, batch review with no red ink, persisted edits and printed formulas', flush=True)
    assert not errors, errors
    q.context.close()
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
