"""Full intake→preview→IndexedDB→print test, isolated synthetic pages only."""
import argparse, mimetypes, re
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('root',type=Path)
p.add_argument('--chrome',help="Optional Chromium executable")
p.add_argument('--photo',type=Path,required=True,help='Use only a synthetic worksheet image')
args=p.parse_args()
ROOT=args.root.resolve()
url='https://formula-synthetic.invalid/html-study-pages/'
def idle(page):
    page.wait_for_selector('main:not([inert])',state='attached')

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=args.chrome,args=['--no-sandbox'])
    for mode in ['normal','invalid','offline','mobile']:
        ctx=browser.new_context(locale='zh-CN',is_mobile=mode=='mobile',has_touch=mode=='mobile',
                viewport={'width':390,'height':844} if mode=='mobile' else {'width':1280,'height':900})
        reqs,blocked,errors=[],[],[]
        def intercept(route):
            request=route.request
            # Legacy course homepage typefaces are intentionally disabled in this test.
            if request.url.startswith('https://fonts.googleapis.com/css2?family=Inter:') and not request.post_data and request.method=='GET':
                return route.abort()
            if not request.url.startswith(url) or request.method!='GET' or request.post_data:
                blocked.append(request.url);return route.abort()
            name=unquote(urlsplit(request.url).path).removeprefix('/html-study-pages/') or 'index.html'
            src=(ROOT/name).resolve()
            if not src.is_relative_to(ROOT) or not src.is_file() or src.suffix not in {'.html','.css','.js'}:
                return route.abort()
            if name.startswith('vendor/katex-0.19.1/'):
                reqs.append(name)
                if mode=='offline':return route.abort()
            return route.fulfill(path=src,content_type=mimetypes.guess_type(src)[0])
        ctx.route('**/*',intercept)
        page=ctx.new_page()
        page.on('pageerror',lambda err:errors.append(str(err)))
        page.goto(url)
        page.locator('a[href="./mistakes.html"]').click()
        page.locator('#files').set_input_files(args.photo)
        page.wait_for_selector('#workspace:not([hidden])')
        idle(page)
        page.get_by_role('button',name='整页作为一题').click()
        assert page.locator('#draft').is_visible()
        prompt=r'算式：$\frac{1}{2}+x^2$'
        if mode=='invalid':prompt=r'算式：$\frac{1}{$'
        answer=r'参考：$$\sqrt{5}$$'
        page.locator('#text').fill(prompt)
        page.locator('#answer').fill(answer)
        assert not reqs
        page.click('#mathPreview')
        if mode!='offline':
            page.wait_for_selector('#mathSample .katex')
            assert page.locator('#mathSample .katex').count() == (1 if mode=='invalid' else 2)
        else:
            assert prompt in page.locator('#mathSample').inner_text()
        page.click('#save')
        idle(page)
        page.click('#toBank')
        page.locator('#cards input[type=checkbox]').first.check()
        page.click('#toExam')
        assert page.locator('#sheet .prompt img').count()==1
        page.locator('#useText').check()
        page.locator('#solutions').check()
        valid=mode in ['normal','mobile']
        if mode!='offline':page.wait_for_selector('#sheet .keys .katex-display')
        if valid:
            assert page.locator('#sheet .prompt .katex').count()==1
            assert page.locator('#sheet .prompt img').count()==0
        else:
            page.wait_for_selector('#sheet .prompt img')
        page.evaluate('window.print = () => { window.printCalled = true }')
        page.click('#print')
        page.wait_for_function('window.printCalled===true')
        idle(page)
        stats=page.evaluate('''async()=>{
            const [row]=await MistakeStore.list();
            return [row.text,row.answer,row.image.size>0,row.original.size>0];
        }''')
        assert stats==[prompt,answer,True,True],stats
        page.emulate_media(media='print')
        assert page.locator('#sheet').is_visible() and not page.locator('header').is_visible()
        pdf=page.pdf(prefer_css_page_size=True)
        assert pdf.startswith(b'%PDF')
        if mode!='offline':
            assert re.search(rb'/BaseFont\s*/\w+\+KaTeX_',pdf)
        else:
            assert b'/Subtype /Image' in pdf
        assert reqs and all(r.startswith('vendor/katex-0.19.1/') for r in reqs)
        assert not blocked and not errors,(blocked,errors)
        print(mode,'user entry → edit and preview → source and crop retained → A4 PDF',
              'has KaTeX' if mode!='offline' else 'has image fallback',flush=True)
        ctx.close()
    browser.close()
