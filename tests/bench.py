"""Benchmark local static files only. See --help for options.

Requires Python 3.10+ and Playwright. Prepare a separate tools directory:
  python -m pip install playwright
  python -m playwright install chromium
  npm install --ignore-scripts --no-fund --no-audit katex@0.18.2 katex-old@npm:katex@0.16.11 lucide@1.43.0

From that directory:
  python /path/to/tests/bench.py /path/to/repo --out run.json
Compare the same script against separate old and new checkouts. For fallback mode
use --offline (npm modules then unnecessary). No real progress is read or written.
Chromium's navigation.loadEventEnd and synchronous DOM timings are local lab
measurements, not live-network, next-paint or INP metrics. High-resolution timers
use isolated test response headers. Both versions get identical response policies.
"""
import argparse, json, statistics, gzip
from pathlib import Path
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('repo',type=Path)
parser.add_argument('--chrome',type=Path,help='Optional Chromium executable (defaults to Playwright Chromium)')
parser.add_argument('--deps',type=Path,default=Path('node_modules'),help='Directory containing the listed npm packages')
parser.add_argument('--offline',action='store_true')
parser.add_argument('--pairs',type=int,default=10)
parser.add_argument('--loads',type=int,default=5)
parser.add_argument('--out',type=Path)
args = parser.parse_args()
if args.loads < 1 or args.pairs < 1:
    parser.error('--loads and --pairs must be positive')
if args.chrome and not args.chrome.is_file():
    parser.error('Missing Chromium executable: '+str(args.chrome))
root = args.repo.resolve()
deps = args.deps.resolve()
if not args.offline:
    for lib in ['katex/dist/katex.min.js','katex-old/dist/katex.min.js','lucide/dist/umd/lucide.min.js']:
        if not (deps/lib).is_file():
            parser.error(f'Missing {deps/lib}; check --deps or use --offline')
host = 'benchmark.invalid'
base = '/html-study-pages/'
files = sorted(f for f in root.glob('*.html') if f.name != 'mistakes.html')
assert files and files[0].name == 'index.html'
production = [p for p in root.iterdir() if p.is_file() and p.suffix in {'.js','.css','.html','.json'} and not p.name.startswith('package')]
def text_metrics(files):
    rows = []
    for f in files:
        b = f.read_bytes(); s=b.decode('utf8')
        rows.append((len(b),len(gzip.compress(b,compresslevel=9,mtime=0)),len(s.splitlines()),sum(1 for l in s.splitlines() if l.strip())))
    return dict(zip(('bytes','gzip9','lines','nonblank'),[sum(c) for c in zip(*rows)]))
def serve(route):
    url=urlsplit(route.request.url)
    path=unquote(url.path)
    if url.hostname==host and path.startswith(base):
        folder=root
        file=path[len(base):] or 'index.html'
    elif not args.offline and url.hostname in ('cdn.jsdelivr.net','unpkg.com') and '/dist/' in path:
        lib,file=path.split('/dist/',1)
        mod={'katex@0.16.11':'katex-old','katex@0.18.2':'katex','lucide@1.43.0':'lucide'}.get(lib.rsplit('/',1)[1])
        if not mod:
            return route.abort()
        folder=deps/mod/'dist'
    else:
        return route.abort()
    localfile=(folder/file).resolve()
    if not localfile.is_relative_to(folder) or not localfile.is_file():
        return route.fulfill(status=404,body='')
    return route.fulfill(path=localfile,headers={'Cross-Origin-Resource-Policy':'cross-origin','Access-Control-Allow-Origin':'*','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Cache-Control':'no-store'})

read_state=r"""() => {
 const nav=performance.getEntriesByType('navigation')[0];
 return {dcl:nav.domContentLoadedEventEnd, load:nav.loadEventEnd,
   nodes:document.querySelectorAll('*').length, formulas:document.querySelectorAll('.katex').length,
   buttons:document.querySelectorAll('.accordion-trigger').length,
   isolated:crossOriginIsolated, version:window.katex?.version, heading:document.title.slice(0,10)};
}"""
# Each timespan starts at a rendered button, not at an internal app function.
# Separate event handling (sync) from forced layout (layout). The latter includes sync.
switch_test=r"""async pairs => {
 const pick=()=>document.querySelector('button.accordion-trigger');
 const trigger=pick(); if (!trigger) throw Error('No accordion trigger');
 const initial=trigger.getAttribute('aria-expanded');
 const samples=[];
 for (let i=0;i<2*(pairs+1);i++) {
   await new Promise(requestAnimationFrame);
   const btn=pick();
   const before=btn.getAttribute('aria-expanded');
   void document.body.offsetHeight;
   const t=performance.now();
   btn.click();
   const stop=performance.now();
   void document.body.offsetHeight;
   const afterLayout=performance.now();
   const next=pick();
   const after=next.getAttribute('aria-expanded');
   const panel=next.closest('article').querySelector('.accordion-panel');
   if (!['false','true'].includes(after) || before===after || (panel.offsetHeight>0)!==(after==='true') || !panel.textContent.trim()) throw Error('Failed to toggle panel '+JSON.stringify([before,after,panel.offsetHeight]));
   if(i>=2) samples.push({sync:stop-t,layout:afterLayout-t,opened:after==='true',oldReplaced:btn!==next});
 }
 if (initial!==pick().getAttribute('aria-expanded')) throw Error('State leak');
 return samples;
}"""
home_test=r"""async pairs => {
 const input=document.querySelector('input[type=search]');
 const samples=[];
 for(let i=0;i<(pairs+1)*2;i++) {
   await new Promise(requestAnimationFrame);
   input.value=i%2?'圆桌':'数';
   const event=new Event('input',{bubbles:true});
   void document.body.offsetHeight;
   const t=performance.now();
   input.dispatchEvent(event);
   const stop=performance.now();
   void document.body.offsetHeight;
   const afterLayout=performance.now();
   if(i>=2) samples.push({sync:stop-t,layout:afterLayout-t,query:input.value,results:document.querySelectorAll('.search-result-card').length});
 }
 return samples;
}"""
def stats(rows,key):
    arr=sorted(r[key] for r in rows)
    return [round(statistics.median(arr),4),round(arr[(95*len(arr)-1)//100],4)]
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=str(args.chrome.resolve()) if args.chrome else None,args=['--disable-gpu'])
    report={'browser':browser.version,'mode':'fallback' if args.offline else 'local assets, no google fonts','production':text_metrics(production),'pages':{},'statistics':'milliseconds [median,p95]'}
    print(report,flush=True)
    for f in files:
        errors=[]
        ctx=browser.new_context(viewport={'width':1280,'height':900},locale='zh-CN',service_workers='block')
        ctx.route('**/*',serve)
        page=ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror',lambda e:errors.append(str(e)[:240]))
        page.goto('https://'+host+base,wait_until='load')
        if f.name!='index.html':
            link=page.locator('a[href="./'+f.name+'"]').first
            sect=link.evaluate("a=>a.closest('[id^=view-]').id.slice(5)")
            page.locator('#tab-'+sect).click()
            link.click()
            page.wait_for_load_state('load')
            assert unquote(urlsplit(page.url).path).endswith(f.name)
        loads=[]
        for k in range(args.loads):
            if k: page.reload(wait_until='load')
            page.evaluate('() => document.fonts.ready.then(()=>new Promise(requestAnimationFrame))')
            loads.append(page.evaluate(read_state))
        if f.name!='index.html':
            if not args.offline: assert loads[-1]['version'] and loads[-1]['formulas']>0
            btn=page.locator('button.accordion-trigger').first
            for i in range(2):
                before=btn.get_attribute('aria-expanded')
                btn.click()
                assert btn.get_attribute('aria-expanded')!=before
            page.evaluate('() => document.fonts.ready')
        samples=page.evaluate(home_test if f.name=='index.html' else switch_test,args.pairs)
        stats_row=dict(dcl=stats(loads,'dcl'),load=stats(loads,'load'),nodes=loads[-1]['nodes'],formulas=loads[-1]['formulas'],buttons=loads[-1]['buttons'], sync=stats(samples,'sync'),layout=stats(samples,'layout'),errors=errors)
        if f.name=='index.html': stats_row['results']=sorted(set(s['results'] for s in samples))
        else: stats_row['replaced']=sum(s['oldReplaced'] for s in samples)
        print(f.name[:4],stats_row,flush=True)
        report['pages'][f.name]={'summary':stats_row,'loads':loads,'steps':samples}
        ctx.close()
    lessons=[row for name,row in report['pages'].items() if name!='index.html']
    steps=[step for row in lessons for step in row['steps']]
    loads=[load for row in lessons for load in row['loads']]
    report['lessons']={'clicks':len(steps),'sync':stats(steps,'sync'),'layout':stats(steps,'layout'),
                       'load':stats(loads,'load'),'buttonsReplaced':sum(s['oldReplaced'] for s in steps)}
    print('Lessons pooled:',report['lessons'],flush=True)
    browser.close()
    if args.out: args.out.write_text(json.dumps(report,ensure_ascii=False,indent=2))
    if any(row['summary']['errors'] for row in report['pages'].values()):
        raise SystemExit('Uncaught script errors: see per-page summaries')
