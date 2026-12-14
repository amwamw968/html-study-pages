"""Independent Chromium tests. Playwright fulfills every request in memory; no network or real question data."""
import argparse, re
from pathlib import Path

from playwright.sync_api import sync_playwright

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--root',type=Path,default=Path(__file__).resolve().parents[1])
p.add_argument('--chrome',help="Optional Chromium executable")
args=p.parse_args()
version='0.19.1'
host='https://formula-synthetic.invalid'
sub='/html-study-pages/'
vendor=f'vendor/katex-{version}/'
choices=['math.js',vendor+'katex.min.js',vendor+'katex.min.css']
assets={name:(args.root/name).read_bytes() for name in choices}
root_html='''<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8">
<script src="math.js" defer></script>
<style>
#output { white-space:pre-wrap; color: black; line-height:1.55; }
@media print { @page { size: A4; margin: 14mm; } }
</style></head>
<body><main><h1>Printable synthetic worksheet</h1><div id="output"></div></main></body></html>'''
allowed_types=['text/javascript; charset=utf-8','text/javascript; charset=utf-8','text/css; charset=utf-8']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=args.chrome,args=['--no-sandbox'])
    def setup(mode=None,mobile=False):
        ctx=browser.new_context(locale='zh-CN',is_mobile=mobile,has_touch=mobile,
              viewport={'width':390,'height':844} if mobile else {'width':1280,'height':900})
        requests,unexpected,errors=[],[],[]
        def intercept(route):
            r=route.request
            path=r.url.removeprefix(host+sub)
            if r.url==host+sub:
                return route.fulfill(content_type='text/html; charset=utf-8',body=root_html)
            if path not in choices or r.method!='GET' or r.post_data is not None:
                unexpected.append(r.url)
                return route.abort()
            requests.append(path)
            if mode=='offline' and path.startswith(vendor):
                return route.abort()
            body=assets[path]
            if mode=='corrupt' and path==vendor+'katex.min.js':
                body += b'\n// rejected by SRI'
            return route.fulfill(body=body,content_type=allowed_types[choices.index(path)])
        ctx.route('**/*',intercept)
        page=ctx.new_page()
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.goto(host+sub)
        return ctx,page,requests,unexpected,errors

    normal=r"""async () => {
      const m=window.MistakeMath, t=document.querySelector('#output');
      let n=0;
      const ok=(b,msg)=>{if(!b) throw Error(msg);n++};
      const q=s=>t.querySelectorAll(s);
      const src=String.raw;
      const bare='小明 12 元 <img> 未闭合 $1+2';
      ok(!m.hasMath(bare),'plain text incorrectly detected as math');
      ok(m.hasMath(src'普通 $a_b+x^2$'),'inline math missed');
      ok(m.hasMath('$$\n1+2\n$$'),'multiline display math missed');
      ok(!m.hasMath('$  $'),'blank math parsed');
      const currency='金额 \\$12 与 \\$18；未闭合 $2';
      ok(!m.hasMath(currency),'escaped currency parsed');
      ok(!m.hasMath('$a\n+b$'),'inline paragraphs treated as display formula');
      let stats=m.render(t,bare);
      ok(t.textContent===bare && !q('img').length && stats.rendered===0,'raw lookalike markup created a DOM element');
      stats=m.render(t,src'$x^2$');
      ok(stats.unavailable===1 && t.textContent==='$x^2$','render should not start or require engine');
      const [a,b]=await Promise.all([m.load(),m.load()]);
      ok(a===true && b===true,'same-origin engine incomplete');
      ok(document.querySelectorAll('script[integrity]').length===1 && document.querySelectorAll('link[integrity]').length===1,'no SRI or duplicate loads');
      const mixed='题干 $x^2+1$\n继续计算：\n' + src'$$\frac{2}{3}+\sqrt{5}+\text{厘米}$$';
      stats=m.render(t,mixed);
      ok(stats.rendered===2 && stats.invalid===0,'valid formulas not rendered');
      ok(q('.katex-display').length===1 && q('math').length===2,'display or accessible MathML missing');
      ok(t.textContent.includes('继续计算') && t.textContent.includes('厘米'),'Chinese text lost');
      await document.fonts.ready;
      ok(document.fonts.check('20px KaTeX_Main'),'font not loaded from CSS data URL');
      for(const payload of [
        src'$\includegraphics{https://outside.invalid/a.png}$',
        src'$\href{https://outside.invalid}{link}$',
        src'$\htmlId{unexpected-id}{x}$',
        src'$\url{https://outside.invalid}$',
      ]) {
        stats=m.render(t,payload);
        ok(stats.invalid===1 && t.textContent===payload && !q('a,img,[id]').length,'untrusted command produced side effects');
      }
      const invalid=src'$\frac{1}{$ and $x^2$';
      stats=m.render(t,invalid);
      ok(stats.invalid===1 && stats.rendered===1 && q('.formula-raw').length===1,'one invalid term blocked a valid adjacent formula');
      const oversized='$'+'1'.repeat(1201)+'$';
      stats=m.render(t,oversized);
      ok(stats.invalid===1 && t.textContent===oversized,'oversize cap failed');
      stats=m.render(t,'$x$ '.repeat(38));
      ok(stats.invalid>0 && stats.rendered===32 && t.textContent.endsWith('$x$ '.repeat(6)),'formula count cap lost tail data');
      const endless=src'$\def\always{\always}\always$';
      stats=m.render(t,endless);
      ok(stats.invalid===1 && t.textContent===endless,'macro expansion did not fall back');
      stats=m.render(t,src'$\gdef\vf{y}\vf$ $\vf$');
      ok(stats.rendered===1 && stats.invalid===1,'one formula changed the other formula macros');
      stats=m.render(t,mixed);
      ok(stats.rendered===2,'final print fixture not composed');
      return n;
    }"""
    # JS tagged templates represented above without literal backticks in the shell transfer.
    normal=re.sub(r"src'([^']*)'",lambda m:'src'+chr(96)+m[1]+chr(96),normal)
    for mobile in [False,True]:
        ctx,page,requests,blocked,errors=setup(mobile=mobile)
        assert requests==['math.js']
        count=page.evaluate(normal)
        assert sorted(requests)==sorted(choices),(requests,choices)
        assert not blocked and not errors,(blocked,errors)
        if not mobile:
            page.emulate_media(media='print')
            assert page.locator('.katex-display').count()==1
            data=page.pdf(prefer_css_page_size=True)
            assert data.startswith(b'%PDF') and len(data)>10000
            assert re.search(rb'/BaseFont\s*/\w+\+KaTeX_',data), 'print did not embed KaTeX font'
            print('A4 PDF contains embedded KaTeX font:',len(data),'bytes')
        ctx.close()
        print('mobile' if mobile else 'desktop',count,'checks passed; exactly two local engine GETs.')

    for mode in ['offline','corrupt']:
        ctx,page,requests,blocked,errors=setup(mode=mode)
        assert page.evaluate(r"""async()=>{
            const m=MistakeMath,t=document.querySelector('#output');
            const ok=await m.load();
            return ok===false && m.render(t,'$2^2$').unavailable===1 && t.textContent==='$2^2$';
        }""")
        assert not blocked and not errors,(blocked,errors)
        print(mode,'literal and image-fallback indicator verified.')
        ctx.close()
    browser.close()
