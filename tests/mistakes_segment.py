"""V3 browser tests, entirely synthetic. No network; CDN URLs intercepted."""
import argparse, base64, io
from pathlib import Path
from playwright.sync_api import sync_playwright

HERE=Path(__file__).resolve().parent
BASE=HERE if (HERE/'image.js').is_file() else HERE.parent
p=argparse.ArgumentParser()
p.add_argument('--image',type=Path,default=BASE/'image.js')
p.add_argument('--engines',type=Path,default=Path('engines'))
p.add_argument('--chrome',help='Optional custom Chromium executable')
p.add_argument('--offline-only',action='store_true')
p.add_argument('--fixtures',type=Path,help='Optional synthetic v2 fixture directory')
args=p.parse_args()
fixtures=args.fixtures
build=r"""({columns=1,marks=false,same=false,dense=false,blank=false})=>{
 const c=document.createElement('canvas'); c.width=columns===2?1480:840;c.height=990;
 const ctx=c.getContext('2d');ctx.fillStyle='#fcfbf5';ctx.fillRect(0,0,c.width,c.height);
 if(blank)return c;
 ctx.fillStyle='#171717';ctx.font='bold 38px "Noto Sans CJK SC"';
 ctx.textAlign='center';ctx.fillText('小学数学综合练习',c.width*.5,62);ctx.textAlign='left';
 ctx.font='27px "Noto Sans CJK SC"';
 for(let k=0;k<columns;k++){
  const x=60+k*755;
  for(let i=0;i<3;i++){
   const q=same?i+1:k*3+i+1, y=185+i*(dense?76:231);
   ctx.fillStyle='#171717';ctx.fillText(q+'．一条彩带长二十四厘米，剪去八厘米。',x,y);
   ctx.fillText('请问还剩多少厘米？答：_________',x+23,y+37);
   if(marks&&q===2&&k===0){ctx.strokeStyle='#e22629';ctx.lineWidth=5;
    ctx.beginPath();ctx.moveTo(x-32,y-25);ctx.lineTo(x-8,y+2);ctx.moveTo(x-8,y-25);ctx.lineTo(x-32,y+2);ctx.stroke();
   }else if(marks&&q===3&&k===0){ctx.strokeStyle='#e22629';ctx.lineWidth=5;
    ctx.beginPath();ctx.moveTo(x-33,y-8);ctx.lineTo(x-23,y+3);ctx.lineTo(x-7,y-29);ctx.stroke();
   }
  }
 }
 return c;
}"""

def pdf_fixture():
    from reportlab.pdfgen.canvas import Canvas
    sink=io.BytesIO()
    c=Canvas(sink,pagesize=(640,900))
    for z in range(2):
        for i,y in enumerate((750,550,350)):
            c.setFont('Helvetica',20)
            c.drawString(50,y,str(i+1)+'. Add six and three to obtain the total.')
            c.drawString(62,y-31,'Show your work below this answer.')
        c.showPage()
    c.save()
    return base64.b64encode(sink.getvalue()).decode()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=args.chrome)
    page=browser.new_page()
    page.set_default_timeout(45000)
    network=[]
    no_fetch=False
    def route(r):
        req=r.request
        if req.url=='https://segment.test/':
            return r.fulfill(content_type='text/html',body='<title>Isolated synthetic segmentation</title>')
        name=req.url.rsplit('/',1)[-1]
        f=args.engines/name
        assert req.url.startswith('https://cdn.jsdelivr.net/'), req.url
        assert req.method=='GET' and not req.post_data and not req.headers.get('referer')
        network.append(name)
        if no_fetch or not f.exists():return r.abort()
        return r.fulfill(path=f,
            content_type='application/octet-stream' if name.endswith('traineddata') else 'text/javascript',
            headers={'Access-Control-Allow-Origin':'*'})
    page.route('**/*',route)
    page.goto('https://segment.test/')
    page.add_script_tag(path=str(args.image))
    page.add_script_tag(content='window.makeTestPaper='+build)
    page.add_script_tag(content=r"""window.loadB64 = async (encoded,mime='image/png') => {
        const file=new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],
          mime.includes('pdf')?'synthetic.pdf':'synthetic.png',{type:mime});
        return MistakeImage.loadFiles([file],undefined,{autoRotate:false});
    }""")
    results={}
    for name,data in {
        'single':{}, 'double':{'columns':2}, 'double-marked':{'columns':2,'marks':True},
        'repeat':{'columns':2,'same':True}, 'dense':{'dense':True},
        'blank':{'blank':True}
    }.items():
        res=page.evaluate("""data=>{
            const c=makeTestPaper(data), original=c.toDataURL();
            const r=MistakeImage.suggestQuestionRegions(c);
            if(original!==c.toDataURL())throw Error('canvas changed');
            return r;
        }""", data)
        dimensions=(1480 if data.get('columns')==2 else 840,990)
        assert all(0<=x['x']<x['x']+x['w']<=dimensions[0] and 0<=x['y']<x['y']+x['h']<=dimensions[1] for x in res['questions']), (name,res)
        results[name]=res
        print('layout',name,res['mode'],[(x['x'],x['y'],x['h'],len(x['marks'])) for x in res['questions']], flush=True)
    empty=page.evaluate('async()=>MistakeImage.segmentPaper(makeTestPaper({blank:true}))')
    assert not network and not empty['questions'] and empty['warnings']
    for name,r in results.items():
        want=0 if name=='blank' else 1 if name=='dense' else 6 if name in ('double','double-marked','repeat') else 3
        assert len(r['questions'])==want, (name,r)
    marked=results['double-marked']['questions']
    assert [len(q['marks']) for q in marked]==[0,1,0,0,0,0],marked
    assert all(q['number']=='' for q in marked)
    for name in (('clean.png','marked.png','landscape.png','blank.png') if fixtures else ()):
        data=base64.b64encode((fixtures/name).read_bytes()).decode()
        res=page.evaluate("""async data=>{
            const [p]=await loadB64(data);
            return MistakeImage.suggestQuestionRegions(p.canvas);
        }""",data)
        assert len(res['questions'])==(0 if name=='blank.png' else 6),(name,res)
        print('old fixture',name, res['mode'], [(q['x'],q['y'],q['h'],len(q['marks'])) for q in res['questions']], flush=True)
    if args.offline_only:
        browser.close()
        raise SystemExit
    for name, options, expect in [('single',{},['1','2','3']), ('double',{'columns':2},list('123456')),
            ('repeat',{'columns':2,'same':True},list('123123')), ('dense',{'dense':True},list('123'))]:
        res=page.evaluate("""async options=>MistakeImage.segmentPaper(makeTestPaper(options))""",options)
        found=[q['number'] for q in res['questions'] if q['source']=='ocr']
        print('ocr',name,res['mode'], [(q['source'],q['number'],q['x'],q['y'],q['h']) for q in res['questions']],res['warnings'],flush=True)
        assert found==expect,(name,found,expect,res)
    assert sorted(network)==sorted(['tesseract.min.js','worker.min.js','tesseract-core-lstm.wasm.js','chi_sim.traineddata','eng.traineddata'])
    pgs=page.evaluate("""async encoded=>(await loadB64(encoded,'application/pdf')).map(p=>{
      const r=MistakeImage.suggestQuestionRegions(p.canvas);
      return [p.pageNumber,r.questions.length];
    })""",pdf_fixture())
    assert pgs==[[1,3],[2,3]],pgs
    print('pdf',pgs,flush=True)
    no_fetch=True
    # Reopen to ensure dependencies cannot be reused from the in-memory cache.
    page.goto('https://segment.test/')
    page.add_script_tag(path=str(args.image))
    page.add_script_tag(content='window.makeTestPaper='+build)
    res=page.evaluate("""async()=>MistakeImage.segmentPaper(makeTestPaper({columns:2}))""")
    assert len(res['questions'])==6 and all(q['source']=='layout' for q in res['questions'])
    assert res['warnings'] and '文字识别未完成' in res['warnings'][0]
    print('ocr offline fallback',len(res['questions']),res['warnings'][0], flush=True)
    browser.close()
