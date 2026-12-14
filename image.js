/* Local-only paper tools. All rectangles and pen sizes are in canvas pixels.
   No file names, image bytes, extracted text or URLs from papers are sent out. */
(() => {
  'use strict';

  const noop = () => {};
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const maxFile = 30 * 1024 * 1024;

  function surface(w, h) {
    if (!(w > 0 && h > 0 && Number.isFinite(w * h))) throw Error('页面尺寸无效。');
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w);
    canvas.height = Math.ceil(h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('浏览器内存不足，请分批导入。');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function crop(source, { x, y, w, h }) {
    const l = Math.max(0, Math.floor(x)), t = Math.max(0, Math.floor(y));
    const r = Math.min(source.width, Math.ceil(x + w));
    const b = Math.min(source.height, Math.ceil(y + h));
    if (!(w > 0 && h > 0 && r > l && b > t)) throw Error('请在页面内框选题目。');
    const out = surface(r - l, b - t);
    out.getContext('2d').drawImage(source, -l, -t);
    return out;
  }

  function rotate(source, angle) {
    angle = ((angle % 360) + 360) % 360;
    const transposed = angle === 90 || angle === 270;
    const out = surface(transposed ? source.height : source.width, transposed ? source.width : source.height);
    const ctx = out.getContext('2d');
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(angle * Math.PI / 180);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    return out;
  }

  const luma = (r,g,b) => (77*r + 150*g + 29*b) >> 8;
  function sample(source, side = 760) {
    const s = Math.min(1, side / Math.max(source.width, source.height));
    const img = surface(source.width * s, source.height * s);
    img.getContext('2d').drawImage(source, 0, 0, img.width, img.height);
    const {width:w, height:h} = img;
    const d = img.getContext('2d').getImageData(0,0,w,h).data;
    img.width = img.height = 0;
    return {w,h,d,sx:source.width/w,sy:source.height/h};
  }

  function bands(rows, floor, gap = 1) {
    const groups = [];
    rows.forEach((v,i) => {
      if (v <= floor) return;
      const last = groups[groups.length - 1];
      if (last && i-last.end <= gap + 1) last.end = i;
      else groups.push({start:i,end:i});
    });
    return groups;
  }

  function detectOrientation(canvas) {
    const {w,h,d} = sample(canvas, 620), mask = new Uint8Array(w*h);
    for (let y=1;y<h-1;y++) for (let x=1;x<w-1;x++) {
      const i=y*w+x, j=i*4;
      const l=luma(d[j],d[j+1],d[j+2]);
      const k=(Math.min(w-1,x+3)+y*w)*4, m=((y+1)*w+x)*4;
      const n=(Math.max(0,x-3)+y*w)*4, o=((y-1)*w+x)*4;
      const local=Math.max(luma(d[k],d[k+1],d[k+2]),luma(d[m],d[m+1],d[m+2]),
        luma(d[n],d[n+1],d[n+2]),luma(d[o],d[o+1],d[o+2]));
      if (l<195 && local-l>24 && Math.max(d[j],d[j+1],d[j+2])-Math.min(d[j],d[j+1],d[j+2])<70) mask[i]=1;
    }
    function axis(vertical) {
      const ww = vertical ? h : w, hh = vertical ? w : h;
      const total = new Int32Array(hh);
      const left = new Int32Array(hh).fill(ww), right = new Int32Array(hh).fill(-1);
      const scores=[];
      for(let k=1;k<=4;k++){
        const xs=Math.floor(ww*(.03+(k-1)*.235)), xe=Math.floor(ww*(.03+k*.235));
        const p=new Int32Array(hh);
        for(let y=Math.floor(hh*.05);y<hh*.95;y++) for(let x=xs;x<xe;x++) {
          if(!mask[vertical?x*w+w-1-y:y*w+x]) continue;
          p[y]++;total[y]++;
          if(x<left[y])left[y]=x;if(x>right[y])right[y]=x;
        }
        const sum=p.reduce((a,b)=>a+b,0);
        if(sum<150)continue;
        // Text rows show repeated ink/gap contrast in independent strips.
        let diff=0;const step=Math.max(3,Math.round(hh*.011));
        for(let j=step;j<hh-step;j++) diff+=Math.abs(p[j-step]-p[j+step]);
        const group=bands(p,Math.max(1,sum/hh*.55),1)
          .filter(b=>b.end-b.start+1>=2 && b.end-b.start+1<hh*.12).length;
        if(group>=3) scores.push(diff/sum*Math.min(1,group/6));
      }
      const lines=bands(total,Math.max(3,ww*.016),1).filter(b=>b.end-b.start+1>=3 && b.end-b.start+1<hh*.075)
        .map(b=>{
          let l=ww,r=-1;
          for(let y=b.start;y<=b.end;y++){l=Math.min(l,left[y]);r=Math.max(r,right[y]);}
          return {l,r};
        }).filter(a=>a.r-a.l>ww*.21);
      // Left-aligned printed rows tend to begin at the same margin and end ragged.
      function support(values) {
        let best=0;
        for(const p of values) if(p<=ww*.28) best=Math.max(best,
          values.filter(v=>Math.abs(p-v)<Math.max(4,ww*.02)).length);
        return best;
      }
      return {score:scores.reduce((a,b)=>a+b,0)/Math.max(2,scores.length), count:lines.length,
        margin:support(lines.map(a=>a.l))-support(lines.map(a=>ww-1-a.r))};
    }
    const H=axis(false),V=axis(true);
    const sideways=(w>h*1.06 || h>w*1.26) && V.score>H.score*1.48 && V.score>.50 && V.count>=(w>h?4:8);
    if(sideways && Math.abs(V.margin)>=Math.max(2,V.count*.24)) {
      return {angle:V.margin>0?270:90,confidence:.8,reason:'正文行方向与对齐边缘一致，转正后请核对',applied:true};
    }
    if(!sideways && H.score>V.score*1.7 && H.count>=5 && H.margin<=-Math.max(4,H.count*.55)) {
      return {angle:180,confidence:.76,reason:'判断文字可能倒置，根据印刷正文边缘转正，请核对',applied:true};
    }
    const uncertain=sideways || V.score>H.score*1.22;
    return {angle:0,confidence:uncertain?.35:(H.count>=3?.73:.28),
      reason:uncertain?'似乎横拍但无法确认朝向，请手动旋转':(H.count>=3?'保留原方向（横版试卷不强制竖排）':'正文线索不足，保留原方向'),applied:false};
  }

  function preparePage(canvas, name, pageNumber, orient) {
    const orientation = orient ? detectOrientation(canvas) : {angle:0,confidence:0,applied:false,reason:'保留导入方向'};
    return orientation.applied
      ? {canvas:rotate(canvas,orientation.angle),originalCanvas:canvas,name,pageNumber,orientation}
      : {canvas,name,pageNumber,orientation};
  }

  // Each page uses at most 2.25 MP; keep the original file and canvas untouched.
  function scaleFor(w, h, side) {
    return Math.min(side / Math.max(w, h), Math.sqrt(2250000 / (w * h)));
  }

  async function photo(file, side) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      try { await img.decode(); }
      catch { throw Error('此照片无法解码，请转为 JPG 或 PNG 后重试。'); }
      const w = img.naturalWidth, h = img.naturalHeight;
      const scale = Math.min(1, scaleFor(w, h, side));
      const out = surface(w * scale, h * scale);
      const ctx = out.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, out.width, out.height);
      return out;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function loadFiles(files, onProgress = noop, options = {}) {
    const pages = [];
    const inputs = Array.from(files);
    const side = clamp(options.maxSide || 2048, 256, 2048);
    const limit = clamp(options.maxPages ?? 16, 0, 16);
    function checkCount(n) {
      if (pages.length + n > limit) throw Error('本次最多导入 ' + limit + ' 页，请分批操作。');
    }
    checkCount(inputs.length);
    for (const file of inputs) {
      if (!file.size || file.size > maxFile) throw Error('请选择非空文件，单个文件不超过 30 MB。');
      const name = file.name || '照片';
      const isPDF = file.type === 'application/pdf' || /\.pdf$/i.test(name);
      const isPhoto = /^image\/(jpeg|pjpeg|png|webp|avif|bmp|gif|heic|heif)$/i.test(file.type) ||
        (!file.type && /\.(jpe?g|png|webp|avif|bmp|gif|heic|heif)$/i.test(name));
      if (!isPDF && !isPhoto) throw Error('请选择照片或 PDF 试卷。');
      checkCount(1);
      onProgress(isPDF ? '正在准备 PDF 阅读器…' : '正在读取第 ' + (pages.length + 1) + ' 页…');
      if (isPDF) {
        await readPDF(file, side, checkCount, onProgress, (canvas, pageNumber) => {
          pages.push(preparePage(canvas, name, pageNumber, options.autoRotate !== false));
        });
      } else {
        pages.push(preparePage(await photo(file, side), name, 1, options.autoRotate !== false));
      }
    }
    return pages;
  }

  // Mutates the working copy only. Single taps paint dots, drags paint round strokes.
  function erase(canvas, strokes) {
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle = '#fff';
    for (const { points, size = 24 } of strokes) {
      if (!points.length || !(size > 0)) continue;
      ctx.lineWidth = size;
      ctx.beginPath();
      const start = points[0];
      if (points.length === 1) {
        ctx.arc(start.x, start.y, size / 2, 0, 2 * Math.PI);
        ctx.fill();
      } else {
        ctx.moveTo(start.x, start.y);
        for (const p of points) ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    }
    ctx.restore();
    return canvas;
  }

  function pigment(r,g,b,blue=false) {
    return blue ? Math.min(b-r,b-g) : Math.min(r-g,r-b);
  }

  // Preserve dark text. For graphite, remove only pale neutral ink in sparse
  // areas not next to groups of dark strokes (a crude print-preservation rule).
  function cleanMarks(source, {red=true,blue=true,pencil=false,strength=.5} = {}) {
    const out=crop(source,{x:0,y:0,w:source.width,h:source.height});
    if (!(red||blue||pencil)) return out;
    const {width:w,height:h}=out,ctx=out.getContext('2d');
    const image=ctx.getImageData(0,0,w,h), d=image.data;
    const s=clamp(Number(strength)||0,0,1);
    const block=Math.max(10,Math.round(w*.023)), cols=Math.ceil(w/block);
    const dark=pencil?new Uint16Array(cols*Math.ceil(h/block)):null;
    const gray=pencil?new Uint8Array(w*h):null;
    const tones=[];
    for(let y=6;y<h;y+=27)for(let x=6;x<w;x+=27){
      const k=(y*w+x)*4;
      tones.push(luma(d[k],d[k+1],d[k+2]));
    }
    tones.sort((a,b)=>a-b);
    const paper=tones[Math.floor(tones.length*.78)]??255;
    const dimPaper=paper<208 && s>.35;
    const neighbors=[[-1,0],[1,0],[0,-1],[0,1]];
    if(dark) for(let y=0;y<h;y++) for(let x=0;x<w;x++){
      const j=(y*w+x)*4, r=d[j],g=d[j+1],b=d[j+2];
      gray[y*w+x]=luma(r,g,b);
      if(Math.max(r,g,b)<119 && Math.max(r,g,b)-Math.min(r,g,b)<28)
        dark[Math.floor(y/block)*cols+Math.floor(x/block)]++;
    }
    for(let y=0,j=0;y<h;y++) for(let x=0;x<w;x++,j+=4) {
      const r=d[j],g=d[j+1],b=d[j+2], l=luma(r,g,b);
      const upper=Math.max(r,g,b);
      const color=Math.max(red && r>72?pigment(r,g,b):0,blue && b>65?pigment(r,g,b,true):0);
      if(color>(dimPaper ? 18-s*21 : 40-s*24) && upper>l+(dimPaper?2:7)) {
        // Restore ink-on-paper brightness rather than painting rectangular patches.
        const factor=clamp((color-22+s*10)/34,.42,1);
        let replacement=Math.min(255,upper+(color*factor));
        if(dimPaper) replacement=Math.max(upper,paper);
        else if (replacement>=234 || color>62) replacement=255;
        d[j]=d[j+1]=d[j+2]=Math.round(replacement);
      } else if(dark && l>=Math.round(170-s*68) && l<228 && upper-Math.min(r,g,b)<24) {
        const bx=Math.floor(x/block),by=Math.floor(y/block);
        let nearby=0;
        for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++){
          if(bx+ox>=0&&bx+ox<cols)nearby+=dark[(by+oy)*cols+bx+ox]||0;
        }
        if(nearby>Math.max(2,block*block*(.025+s*.025))) continue;
        // Require local paper contrast: leave even scan shadows alone.
        const dx=Math.max(2,Math.round(block*.27));
        let background=l,n=0;
        for(const [ux,uy] of neighbors){
          const ox=ux*dx,oy=uy*dx;
          if(x+ox<0||x+ox>=w||y+oy<0||y+oy>=h)continue;
          const g0=gray[(y+oy)*w+x+ox];
          if(g0>l+13){background=Math.max(background,g0);n++;}
        }
        if(n>=2) d[j]=d[j+1]=d[j+2]=background;
      }
    }
    ctx.putImageData(image,0,0);
    return out;
  }

  function redClusters(w,h,d,weak=false) {
    const mask=new Uint8Array(w*h), queue=new Uint32Array(w*h);
    const red=new Uint8Array(w*h);
    for(let i=0;i<mask.length;i++){
      const j=i*4, r=d[j],g=d[j+1],b=d[j+2];
      if(r>84 && (weak ? r-g>1 && r-b>2 : pigment(r,g,b)>42)) red[i]=1;
    }
    // One-pixel bridge covers thin breaks from compression/downsampling.
    for(let y=1;y<h-1;y++) for(let x=1;x<w-1;x++) {
      const i=y*w+x;
      mask[i]=red[i]||((red[i-1]&&red[i+1])||(red[i-w]&&red[i+w])?1:0);
    }
    const out=[];
    for(let i=0;i<mask.length;i++){
      if(!mask[i]) continue;
      let head=0,end=1;queue[0]=i;mask[i]=0;
      let x0=w,x1=-1,y0=h,y1=-1;
      while(head<end){
        const k=queue[head++],x=k%w,y=Math.floor(k/w);
        x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
        for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
          const n=k+dy*w+dx;
          if(mask[n]){mask[n]=0;queue[end++]=n;}
        }
      }
      const cw=x1-x0+1,ch=y1-y0+1, density=end/(cw*ch);
      if(y0<h*.11 || x0<w*.007 || x1>w*.993) continue;
      if(end<13 || Math.min(cw,ch)<8 || cw>w*.19 || ch>h*.13 || density>.77 || density<.035) continue;
      const hist = new Uint32Array(8), diagonals=[0,0];
      let center=0, sumX=0,sumY=0,sumXY=0,x2=0,y2=0;
      for(let k=0;k<end;k++){
        const xx=((queue[k]%w-x0)/(cw-1)-.5)*2;
        const yy=((Math.floor(queue[k]/w)-y0)/(ch-1)-.5)*2;
        sumX+=xx;sumY+=yy;sumXY+=xx*yy;x2+=xx*xx;y2+=yy*yy;
        if(Math.abs(xx)<.33&&Math.abs(yy)<.33)center++;
        const theta = Math.floor(((Math.atan2(yy,xx)+Math.PI)/(2*Math.PI)*8+.5))%8;
        if(Math.hypot(xx,yy)>.37)hist[theta]++;
        if (Math.abs(xx)>.22 && Math.abs(yy)>.22) {
          if (Math.abs(xx-yy)<.39) diagonals[0]++;
          if (Math.abs(xx+yy)<.39) diagonals[1]++;
        }
      }
      let kind,confidence,reason;
      const diagonalSupport=Math.min(hist[1],hist[3],hist[5],hist[7]);
      const large = Math.min(cw,ch)>=Math.max(8,Math.min(w,h)*.023);
      const corr = (sumXY-sumX*sumY/end)/Math.sqrt((x2-sumX*sumX/end)*(y2-sumY*sumY/end));
      if(!weak && large && cw/ch>=.58 && cw/ch<=1.8 && center/end>.055 && diagonalSupport>=end*.062 &&
          Math.min(...diagonals)>end*.19 && diagonals[0]+diagonals[1]>=end*.61){
        kind='cross';confidence=.87;reason='识别到疑似红叉（两条交叉笔画）';
      } else if(!weak && large && cw/ch>=.55 && cw/ch<=2.5 && center/end<.065 &&
          Array.from(hist).filter(v=>v>=end*.036).length>=7) {
        let neutral=0;
        for(let y=y0+Math.floor(ch/3);y<y0+Math.ceil(ch*2/3);y++)
          for(let x=x0+Math.floor(cw/3);x<x0+Math.ceil(cw*2/3);x++){
            const j=(y*w+x)*4;
            if(luma(d[j],d[j+1],d[j+2])<158&&Math.abs(d[j]-d[j+1])<14)neutral++;
          }
        if(x0>w*.15 && neutral<Math.max(3,cw*ch*.009))continue;
        kind='circle';confidence=.61;reason='识别到疑似红圈（也可能是标注或印刷图示）';
      } else if(weak && ch>=8 && cw>=Math.max(13,w*.017) && cw<w*.056 &&
          ch<h*.065 && cw/ch>.91 && cw/ch<3.8 && corr>.92) {
        kind='slash';confidence=.49;reason='识别到疑似浅红斜线，可能是划去答案，也可能只是批注';
      } else continue; // Skip ticks and unreadable scores. A slash is low evidence.
      out.push({x:x0,y:y0,w:cw,h:ch,kind,confidence,reason});
    }
    return out;
  }

  function splitColumn({w,h,d}) {
    // Detect a central gutter so candidate boxes stay inside their own column.
    const proj=new Uint32Array(w);
    const l=new Uint8Array(w*h);
    for(let i=0;i<l.length;i++)l[i]=luma(d[i*4],d[i*4+1],d[i*4+2]);
    for(let y=Math.max(3,Math.floor(h*.12));y<h*.94;y++)for(let x=3;x<w-3;x++){
      const i=y*w+x;
      if(Math.max(l[i-3],l[i+3],l[i-w*2],l[i+w*2])-l[i]>17)proj[x]++;
    }
    let gutter=null;
    const left=proj.subarray(Math.round(w*.10),Math.round(w*.39)).reduce((a,b)=>a+b,0);
    const right=proj.subarray(Math.round(w*.61),Math.round(w*.90)).reduce((a,b)=>a+b,0);
    if(Math.min(left,right)>h*2){
      const low=proj.map((v,x)=>+(x>w*.38&&x<w*.61&&v<h*.015));
      const cuts=bands(low,0,0).filter(b=>b.end-b.start>=w*.022);
      if(cuts.length){
        cuts.sort((a,b)=>b.end-b.start-(a.end-a.start));
        gutter=Math.round((cuts[0].start+cuts[0].end)/2);
      }
    }
    return gutter;
  }

  function findGutter(canvas) {
    if(canvas.width<canvas.height*1.12) return null;
    const sm=sample(canvas), x=splitColumn(sm);
    return x==null ? null : Math.round(x*sm.sx);
  }

  function suggestRegions(source) {
    const sm=sample(source),{w,h,d,sx,sy}=sm;
    const strong=redClusters(w,h,d);
    const weak=source.width>source.height*1.12 ? redClusters(w,h,d,true) : [];
    const marks=strong.concat(weak.filter(a=>!strong.some(b=>Math.abs(a.x-b.x)<12&&Math.abs(a.y-b.y)<12)));
    if(!marks.length) return [];
    const gutter=source.width>source.height*1.12?splitColumn(sm):null;
    const gray = new Uint8Array(w*h);
    for(let i=0;i<gray.length;i++)gray[i]=luma(d[i*4],d[i*4+1],d[i*4+2]);
    const text=(x,y)=>{
      const i=y*w+x,j=i*4;
      return gray[i]<192 &&
        (gray[i]<135||Math.max(gray[i-3]||0,gray[i+3]||0,gray[i-2*w]||0,gray[i+2*w]||0)-gray[i]>22) &&
        Math.max(d[j],d[j+1],d[j+2])-Math.min(d[j],d[j+1],d[j+2])<48;
    };
    const intervals=gutter==null?[[0,w]]:[[0,gutter],[gutter,w]], regions=[];
    for(const [a,b] of intervals) {
      const rows=new Uint32Array(h);
      for(let y=0;y<h;y++)for(let x=a;x<b;x++)if(text(x,y))rows[y]++;
      const lines=bands(rows,Math.max(2,(b-a)*.013),2).filter(n=>n.end-n.start<.07*h);
      const lane=marks.filter(m=>m.x+m.w/2>=a&&m.x+m.w/2<b).sort((p,q)=>p.y-q.y);
      const gaps=lines.slice(1).map((l,i)=>l.start-lines[i].end-1).sort((p,q)=>p-q);
      const gapMin=Math.max(7,h*.014,(gaps[Math.floor(gaps.length*.45)]??3)*1.45);
      const gapEdges=[];
      for(let i=1;i<lines.length;i++) if(lines[i].start-lines[i-1].end>gapMin)
        gapEdges.push(Math.round((lines[i].start+lines[i-1].end)/2));
      lane.forEach((m)=>{
        const y=m.y+m.h/2;
        const anchor=lines.reduce((best,row)=>
          Math.abs((row.start+row.end)/2-y)<Math.abs((best.start+best.end)/2-y)?row:best,
          {start:-h,end:-h});
        const distance=Math.min(Math.abs(anchor.start-y),Math.abs(anchor.end-y));
        const associated=distance<Math.max(h*.06,m.h);
        const lo=Math.min(m.y,associated?anchor.start:m.y),hi=Math.max(m.y+m.h,associated?anchor.end:m.y+m.h);
        // Faint slashes are kept as review hints, not diagnoses. Some photos
        // have bleed-through that prevents locating a dependable baseline.
        const topGap=gapEdges.filter(e=>e<lo&&e>lo-h*.15).pop();
        const botGap=gapEdges.find(e=>e>hi&&e<hi+h*.10);
        const top=Math.max(0,topGap??Math.round(lo-h*.066));
        const bottom=Math.min(h,botGap??Math.round(hi+h*.048));
        regions.push({x:Math.round(a*sx),y:Math.floor(top*sy),w:Math.round(b*sx)-Math.round(a*sx),
          h:Math.ceil(bottom*sy)-Math.floor(top*sy),kind:m.kind,
          confidence:Math.max(.3,m.confidence-(associated?0:.19)),
          reason:m.reason+(associated?'，已定位附近印刷正文，仍需核对':'，附近题干不明确，请调整范围'),
          mark:{x:Math.round(m.x*sx),y:Math.round(m.y*sy),w:Math.round(m.w*sx),h:Math.round(m.h*sy)}});
      });
    }
    return regions.sort((a,b)=>a.x-b.x||a.y-b.y).filter((region,i,all)=>{
      return !all.slice(0,i).some(r=>r.x===region.x &&
        Math.min(r.y+r.h,region.y+region.h)-Math.max(r.y,region.y)>.83*Math.min(r.h,region.h));
    }).slice(0,32);
  }

  // Position-based paper segmentation. Coordinates are on the oriented original
  // canvas. Printed question blocks and coloured marking hints are independent.
  const median = xs => xs.length ? [...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)] : 0;
  const MAX_QUESTIONS = 64;

  function paperMask({w,h,d}) {
    const cell=34, cols=Math.ceil(w/cell), rows=Math.ceil(h/cell);
    const bg=new Uint8Array(cols*rows), values=new Uint8Array(w*h), mask=new Uint8Array(w*h);
    for(let i=0,j=0;i<values.length;i++,j+=4)values[i]=luma(d[j],d[j+1],d[j+2]);
    for(let a=0;a<rows;a++)for(let b=0;b<cols;b++){
      const chunk=[];
      for(let y=a*cell;y<Math.min(h,(a+1)*cell);y+=4)
        for(let x=b*cell;x<Math.min(w,(b+1)*cell);x+=4)chunk.push(values[y*w+x]);
      chunk.sort((p,q)=>p-q);
      bg[a*cols+b]=chunk[Math.floor(chunk.length*.82)];
    }
    for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
      const i=y*w+x,j=i*4,v=values[i],r=d[j],g=d[j+1],b=d[j+2];
      const paper=bg[Math.floor(y/cell)*cols+Math.floor(x/cell)];
      if(v<198 && paper-v>Math.max(20,paper*.126) &&
          Math.max(r,g,b)-Math.min(r,g,b)<47)mask[i]=1;
    }
    return mask;
  }

  function laneRows(mask,w,h,a,b) {
    const width=b-a, gray=new Uint32Array(h), min=new Uint32Array(h).fill(b), max=new Int32Array(h).fill(-1);
    let ink=0;
    const margin=Math.max(2,Math.round(width*.018));
    for(let y=2;y<h-2;y++){
      for(let x=a+margin;x<b-margin;x++){
        if(!mask[y*w+x])continue;
        gray[y]++; min[y]=Math.min(min[y],x);max[y]=x;
      }
      if(gray[y]>.61*width)gray[y]=0; // horizontal borders are not printed lines
      ink+=gray[y];
    }
    const lines=bands(gray,Math.max(2,width*.009),2).map(({start,end})=>{
      let x0=b,x1=-1,amount=0;
      for(let y=start;y<=end;y++){x0=Math.min(x0,min[y]);x1=Math.max(x1,max[y]);amount+=gray[y];}
      return {start,end,x0,x1,amount};
    }).filter(row=>row.amount>width*.025 && row.x1-row.x0>=Math.max(5,width*.027) && row.end-row.start>=2);
    return {a,b,lines,ink};
  }

  function paperLayout(canvas, requested) {
    const sm=sample(canvas,920),{w,h}=sm,mask=paperMask(sm);
    let gutter=requested==='one'?null:splitColumn(sm);
    if(requested==='two' && gutter==null)gutter=Math.floor(w/2);
    let lanes;
    if(gutter!=null){
      lanes=[laneRows(mask,w,h,0,gutter),laneRows(mask,w,h,gutter,w)];
      const enough=lanes.every(lane=>lane.lines.filter(row=>row.x1-row.x0>(lane.b-lane.a)*.17).length>=2);
      if(requested!=='two' && !enough)gutter=null;
    }
    if(gutter==null)lanes=[laneRows(mask,w,h,0,w)];
    const xTo = v=>clamp(Math.round(v*sm.sx),0,canvas.width);
    const yTo = v=>clamp(Math.round(v*sm.sy),0,canvas.height);
    return {lanes,mode:gutter==null?'one':'two',gutter:gutter==null?null:xTo(gutter),width:w,height:h,xTo,yTo,canvas};
  }

  function visualBlocks(lane, layout) {
    const {height:h,xTo,yTo}=layout, {a,b,lines,ink}=lane, width=b-a;
    if(ink<Math.max(32,h*width*.00023) || !lines.length)return [];
    const size=median(lines.filter(l=>l.end-l.start<h*.055).map(l=>l.end-l.start+1))||7;
    const gaps=lines.slice(1).map((next,i)=>next.start-lines[i].end-1).filter(n=>n>=2);
    const steady=median(gaps.filter(n=>n<=Math.min(size*2.55,h*.046)))||size*.56;
    const gapLimit=Math.max(size*.57,steady*1.8,h*.011);
    const steps=lines.slice(1).map((n,i)=>n.start-lines[i].start)
      .filter(n=>n>size*1.15&&n<size*2.65);
    const leading=steps.length>=2?median(steps):0;
    const groups=[];
    for(const line of lines){
      const last=groups[groups.length-1];
      // A short line can fall below the ink threshold. Do not split a prompt
      // at exactly one missing baseline when other rows establish the spacing.
      const missingLine=last&&leading>0&&Math.abs(line.start-last.baseline-leading*2)<Math.max(2.5,leading*.115)&&
        Math.abs(line.x0-last.left)<width*.055;
      if(last&&(line.start-last.end<=gapLimit+1||missingLine)){
        last.end=line.end;last.baseline=line.start;last.right=Math.max(last.right,line.x1);last.left=Math.min(last.left,line.x0);
        continue;
      }
      groups.push({start:line.start,end:line.end,left:line.x0,right:line.x1,baseline:line.start});
    }
    if(groups.length>=2) {
      const title=groups[0], next=groups[1];
      const centred=title.left>a+width*.16 && title.right<b-width*.10 &&
        (title.end-title.start>size*1.2 || next.left<title.left-width*.19);
      const spanning=layout.mode==='two' && next.start-title.end>size*1.28 &&
        (a===0 ? title.left>a+width*.53 && title.right>b-width*.08
               : title.left<a+width*.08 && title.right<b-width*.46);
      if(title.start<h*.145 && (centred||spanning))groups.shift();
    }
    if(groups.length>1){
      const last=groups[groups.length-1];
      if(last.start>h*.935&&last.right-last.left<width*.135 && (last.left+last.right)/2>a+width*.35 &&
          (last.left+last.right)/2<a+width*.65)groups.pop();
    }
    return groups.map((q,i)=>{
      const prev=groups[i-1],next=groups[i+1];
      const padding=Math.max(4,Math.round(size*.42));
      const top=Math.max(0,q.start-padding,prev?Math.floor((prev.end+q.start)/2):0);
      const bottom=Math.min(h,q.end+Math.max(padding,size*.72),next?Math.ceil((next.start+q.end)/2):h);
      return {x:xTo(a), y:yTo(top), w:xTo(b)-xTo(a), h:yTo(bottom)-yTo(top),
        number:'',source:'layout',confidence:.43,reason:'根据正文和留白分块，可能含多个小题或漏掉随题图形',marks:[]};
    }).filter(q=>q.h>2 && q.w>2);
  }

  function markingHints(canvas, items) {
    for (const {kind,confidence,reason,mark} of suggestRegions(canvas)) {
      if(!mark)continue;
      const x=mark.x+mark.w/2,y=mark.y+mark.h/2;
      let best=null, distance=Infinity;
      for(const q of items){
        if(x<q.x || x>=q.x+q.w)continue;
        const dy=Math.max(q.y-y,y-q.y-q.h,0);
        if(dy<=Math.min(mark.h*.64,canvas.height*.018)&&dy<distance){best=q;distance=dy;}
      }
      if(best)best.marks.push({kind,confidence,reason,mark});
    }
  }

  function finishPaper(paper, questions, warnings=[]) {
    if(questions.length>MAX_QUESTIONS){
      questions=questions.slice(0,MAX_QUESTIONS);
      warnings.push('此页候选过多，仅显示前 64 个；请切换栏数或手动补框。');
    }
    if(!questions.length)warnings.push('未找到足够清楚的印刷题块。若不是空白页，请用精分或手动框选。');
    markingHints(paper.canvas,questions);
    return {questions,warnings,mode:paper.mode,gutter:paper.gutter};
  }

  function suggestQuestionRegions(canvas,{mode='auto'}={}) {
    const paper=paperLayout(canvas,mode);
    const result=paper.lanes.flatMap(lane=>visualBlocks(lane,paper));
    const warnings=result.length?['按版面分题，不识别题号。请核对相邻题目、图表与空白作答区。']:[];
    return finishPaper(paper,result,warnings);
  }

  // Optional engines are loaded on demand. Digests pin all code and models;
  // blob URLs keep workers same-origin. The browser can reuse its HTTP cache.
  const npm = 'https://cdn.jsdelivr.net/npm/';
  const pdfBase = npm + 'pdfjs-dist@4.10.38/legacy/build/';
  const ocrBase = npm + 'tesseract.js@6.0.1/dist/';
  const dataBase = 'https://cdn.jsdelivr.net/gh/tesseract-ocr/tessdata_best@4.1.0';

  async function resource(url, digest) {
    const signal = new AbortController();
    const timer = setTimeout(() => signal.abort(), 45000);
    try {
      const response = await fetch(url, {
        credentials: 'omit', referrerPolicy: 'no-referrer', integrity: 'sha256-' + digest,
        signal: signal.signal
      });
      if (!response.ok) throw Error();
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      throw Error('引擎下载或校验失败。请检查网络后重试，或直接导入照片并手动框选。');
    } finally { clearTimeout(timer); }
  }

  const scriptURL = data => URL.createObjectURL(new Blob([data], {type: 'text/javascript'}));
  let pdfEngine;
  async function loadPDFEngine() {
    const [main, worker] = await Promise.all([
      resource(pdfBase + 'pdf.min.mjs', 'ROxvARAn7nd5E4a2bBSHal/CniC/BDPAfGcm//chK3I='),
      resource(pdfBase + 'pdf.worker.min.mjs', 'vYiAUXiibHKduMAQeltjDLkA7AcPTYx1KaPkVTCv1B0=')
    ]);
    const url = scriptURL(main);
    try {
      const pdf = await import(url);
      pdf.GlobalWorkerOptions.workerSrc = scriptURL(worker);
      return pdf;
    } finally { URL.revokeObjectURL(url); }
  }

  async function readPDF(file, side, checkCount, onProgress, addPage) {
    pdfEngine ||= loadPDFEngine().catch(error => { pdfEngine = null; throw error; });
    const pdf = await pdfEngine;
    const task = pdf.getDocument({
      data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false,
      useWorkerFetch: false, enableXfa: false, useSystemFonts: true
    });
    try {
      const doc = await task.promise;
      checkCount(doc.numPages);
      for (let n = 1; n <= doc.numPages; n++) {
        onProgress('正在读取 PDF：' + n + ' / ' + doc.numPages);
        const page = await doc.getPage(n);
        const base = page.getViewport({scale: 1});
        const viewport = page.getViewport({scale: scaleFor(base.width, base.height, side)});
        const canvas = surface(viewport.width, viewport.height);
        await page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
        page.cleanup();
        addPage(canvas, n);
      }
    } catch (error) {
      if (error.name === 'PasswordException') throw Error('PDF 已加密，请先解除密码。');
      if (error.message?.startsWith('本次最多')) throw error;
      throw Error('PDF 无法读取，请检查文件或改用照片。');
    } finally { await task.destroy(); }
  }


  // Tesseract 6 requests each language by file name, even when offline.
  // Only this dedicated worker gets the two preverified local resources.
  function ocrWorkerURL(worker, zh, en) {
    const models = { 'chi_sim.traineddata': zh, 'eng.traineddata': en };
    return scriptURL(`
      const models = new Map(Object.entries(${JSON.stringify(models)}));
      const localFetch = self.fetch.bind(self);
      self.fetch = url => {
        const model = models.get(String(url).split('/').pop());
        return model ? localFetch(model) : Promise.reject(Error('Unknown OCR resource'));
      };
      importScripts(${JSON.stringify(worker)});
    `);
  }

  function prepareOCR(canvas, mode) {
    const {w,h,d}=sample(canvas,520), points=[];
    for(let y=8;y<h-8;y+=2)for(let x=6;x<w-6;x+=2){
      const j=(y*w+x)*4,k=j+16;
      if(luma(d[j],d[j+1],d[j+2])+23<luma(d[k],d[k+1],d[k+2]))points.push([x-w/2,y]);
    }
    let angle=0, score=0, original=0;
    if(points.length>=45) for(let a=-7; a<=7; a+=.5){
      const counts=new Uint16Array(h+100), sl=Math.tan(a*Math.PI/180);
      for(const [x,y] of points)counts[Math.round(y+x*sl)+50]++;
      const value=counts.reduce((acc,v)=>acc+v*v,0);
      if(a===0) original=value;
      if(value>score){angle=a;score=value;}
    }
    if(score<original*1.065 || mode==='math')angle=0;
    const up=Math.min(mode==='math' ? 4 : 1.65,2000/Math.max(canvas.width,canvas.height),Math.sqrt(2450000/(canvas.width*canvas.height)));
    const a=angle*Math.PI/180, sin=Math.abs(Math.sin(a)),cos=Math.abs(Math.cos(a));
    const pad=14, nw=Math.ceil(up*(canvas.width*cos+canvas.height*sin))+pad*2;
    const nh=Math.ceil(up*(canvas.height*cos+canvas.width*sin))+pad*2;
    const out=surface(nw,nh), ctx=out.getContext('2d');
    ctx.translate(nw/2,nh/2);ctx.rotate(a);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(canvas,-canvas.width*up/2,-canvas.height*up/2,canvas.width*up,canvas.height*up);
    ctx.setTransform(1,0,0,1,0,0);
    const image=ctx.getImageData(0,0,nw,nh), data=image.data;
    const gray=new Uint8Array(nw*nh);
    const block=48, cols=Math.ceil(nw/block), rows=Math.ceil(nh/block);
    const grid=new Uint8Array(cols*rows);
    for(let i=0;i<gray.length;i++){const j=i*4;gray[i]=luma(data[j],data[j+1],data[j+2]);}
    for(let by=0;by<rows;by++) for(let bx=0;bx<cols;bx++){
      const vals=[];
      for(let y=by*block;y<Math.min(nh,(by+1)*block);y+=4)
        for(let x=bx*block;x<Math.min(nw,(bx+1)*block);x+=4)vals.push(gray[y*nw+x]);
      vals.sort((p,q)=>p-q);
      grid[by*cols+bx]=vals[Math.floor(vals.length*.72)];
    }
    const projection=new Uint32Array(nh);
    for(let y=0,i=0;y<nh;y++)for(let x=0;x<nw;x++,i++) {
      const gx=clamp((x+.5)/block-.5,0,cols-1),gy=clamp((y+.5)/block-.5,0,rows-1);
      const l=Math.floor(gx),t=Math.floor(gy),r=Math.min(l+1,cols-1),b=Math.min(t+1,rows-1),u=gx-l,v=gy-t;
      const bg=(grid[t*cols+l]*(1-u)+grid[t*cols+r]*u)*(1-v)+(grid[b*cols+l]*(1-u)+grid[b*cols+r]*u)*v;
      const drop=bg-gray[i];
      // For a tightly cropped arithmetic line, prefer dark printed strokes to
      // faint writing and paper bleed. Never apply this to the saved image.
      const z=mode==='math' ? (gray[i]<clamp(bg*.47,70,124)?0:255) : 255-clamp((drop-5)*3.8,0,255);
      data[i*4]=data[i*4+1]=data[i*4+2]=z;
      if(z<168)projection[y]++;
    }
    ctx.putImageData(image,0,0);
    const lines=bands(projection,Math.max(3,nw*.008),3).filter(g=>g.end-g.start>=3);
    const psm=mode==='line'||mode==='math' ? '7' : mode==='question' ? '6' :
      lines.length===1 && nw>nh*1.5 ? '7' : mode==='auto' && (nh>nw*1.1 || findGutter(canvas)) ? '3' : '6';
    const toOriginal=(x,y)=>{
      const dx=(x-nw/2)/up,dy=(y-nh/2)/up;
      return {x:canvas.width/2+dx*Math.cos(a)+dy*Math.sin(a),y:canvas.height/2-dx*Math.sin(a)+dy*Math.cos(a)};
    };
    return {canvas:out,psm,angle,toOriginal};
  }

  const normalizeOCR = text => text
    .replace(/([\p{Script=Han}，。！？：、；]) +(?=[\p{Script=Han}，。！？：、；])/gu,'$1')
    .trim();

  let modelAssets;
  function getOCRAssets() {
    modelAssets ||= Promise.all([
      resource(ocrBase + 'tesseract.min.js', 'EP/3hIQGd1nEMCigKnLXbQuQ6xcwK7I7WKnsVBC8kos='),
      resource(ocrBase + 'worker.min.js', 'OGRVmQQyOcDrbbCKZQSpLc3CkiAFNfPpM5zXfERDuEI='),
      resource(npm + 'tesseract.js-core@6.0.0/tesseract-core-lstm.wasm.js', 'd1o1328q4QDgJglEPmvVyvzQeYPdYXVFTKSkMqdzBoc='),
      resource(dataBase + '/chi_sim.traineddata', 'T+8tEwbI6HYW1NPkxsZ/r11EvjNCKQz48vD246p+c1s='),
      resource(dataBase + '/eng.traineddata', 'goCu0Hgv4nJXpo6hD+fvMkyg+Nhb0v0UXRwrVgvLZro=')
    ]).catch(error=>{modelAssets=null;throw error;});
    return modelAssets;
  }

  function questionAnchor(text, loose=false) {
    const line = String(text ?? '').normalize('NFKC').replace(/^[\s·•●]+/u,'').trim();
    let m = /^(?:第\s*(\d{1,3}|[一二三四五六七八九十百]{1,5})\s*题|(?:[Qq]\s*)?(\d{1,3})\s*(?:[、:)]|\.(?!\d)))/u.exec(line);
    if(m)return {number:m[1]||m[2],form:'main'};
    m = /^\(\s*(\d{1,3})\s*\)/u.exec(line);
    if(m)return {number:m[1],form:'sub'};
    if(loose) {
      m=/^(\d{1,3})\s+\p{Script=Han}/u.exec(line);
      if(m)return {number:m[1],form:'loose'};
    }
    return null;
  }

  function ocrLines(data,toOriginal,offsetX,canvas) {
    const all=(data.blocks||[]).flatMap(block=>(block.paragraphs||[]).flatMap(para=>para.lines||[]));
    return all.flatMap(line=>{
      if(!line.bbox||!String(line.text||'').trim())return [];
      const {x0,y0,x1,y1}=line.bbox;
      if(![x0,y0,x1,y1].every(Number.isFinite)||x1<=x0||y1<=y0)return [];
      const points=[toOriginal(x0,y0),toOriginal(x1,y0),toOriginal(x0,y1),toOriginal(x1,y1)];
      return [{x0:Math.floor(Math.min(...points.map(p=>p.x)))+offsetX,
        x1:Math.ceil(Math.max(...points.map(p=>p.x)))+offsetX,
        y0:clamp(Math.floor(Math.min(...points.map(p=>p.y))),0,canvas.height-1),
        y1:clamp(Math.ceil(Math.max(...points.map(p=>p.y))),1,canvas.height),
        text:line.text,confidence:Number(line.confidence)||0}];
    }).sort((a,b)=>a.y0-b.y0||a.x0-b.x0);
  }

  function preciseBlocks(lines,visual,lane,paper) {
    const a=paper.xTo(lane.a),b=paper.xTo(lane.b),width=b-a,h=paper.canvas.height;
    const readingHeight=median(lines.map(l=>l.y1-l.y0).filter(h=>h>=4))||10;
    const starts=lines.filter(l=>l.x1-l.x0>width*.075).map(l=>l.x0).sort((p,q)=>p-q);
    const margin=starts[Math.floor(starts.length*.18)]??a;
    const detected=lines.flatMap((l,i)=>{
      if(l.x0>Math.min(a+width*.34,margin+width*.13) || l.y1-l.y0<3 || l.confidence<30)return [];
      const mark=questionAnchor(l.text,true);
      return mark?[{...l,...mark,i}]:[];
    });
    const main=detected.filter(v=>v.form==='main'), sub=detected.filter(v=>v.form==='sub');
    const loose=detected.filter(v=>v.form==='loose');
    const anchors=main.length ? main : sub.length>=2 ? sub : loose.length>=2 ? loose : [];
    if (main.length>=2) {
      for(const hint of loose){
        const neighbours=main.filter(v=>Math.abs(v.x0-hint.x0)<width*.065);
        if(hint.confidence>=66 && neighbours.some(v=>Math.abs(+v.number-(+hint.number))===1))
          anchors.push(hint);
      }
    }
    anchors.sort((p,q)=>p.y0-q.y0||p.x0-q.x0);
    const unique=anchors.filter((l,i)=>i===0||l.y0-anchors[i-1].y0>=Math.max(3,readingHeight*.38));
    const assigned=new Set();
    const scored=unique.map((anchor,index)=>{
      const next=unique[index+1], prev=unique[index-1];
      const near=visual.findIndex(v=>anchor.y0+readingHeight*.45>=v.y-3 && anchor.y0<v.y+v.h+4);
      const own=visual[near], padding=Math.max(3,Math.round(readingHeight*.27));
      if(own)assigned.add(near);
      let top=anchor.y0-padding;
      if(own&&anchor.y0-own.y<readingHeight*.86)top=Math.min(own.y,top);
      if(prev)top=Math.max(top,Math.round((prev.y1+anchor.y0)/2));
      let bottom=Math.max(anchor.y1+padding, own?own.y+own.h:anchor.y1+readingHeight*1.8);
      // Expand to include text on spatially close lines, but leave separate
      // unnumbered groups available as their own (lower confidence) candidates.
      for(let k=anchor.i+1;k<lines.length;k++){
        const line=lines[k];
        if(next&&line.y0>=next.y0-2)break;
        if(line.y0>bottom+readingHeight*.72 || line.y0-anchor.y0>h*.38)break;
        if(/^\s*[一二三四五六七八九十]+\s*[、.．]\s*(?:填空|计算|判断|解答|选择|应用|操作|看图|口算|附加)/u.test(line.text))break;
        bottom=Math.max(bottom,line.y1+padding);
      }
      if(next){
        const before=lines.slice(anchor.i+1,next.i).filter(l=>l.y1<=next.y0).pop();
        bottom=Math.min(bottom,Math.max(anchor.y1,Math.round(((before||anchor).y1+next.y0)/2)));
      }
      top=clamp(top,0,h-2);bottom=clamp(Math.round(bottom),top+2,h);
      return {x:a,y:top,w:width,h:bottom-top,number:anchor.number,source:'ocr',marks:[],
        confidence:anchor.form==='main'?(anchor.confidence>=70?.85:.70):.59,
        reason:anchor.form==='main'?'识别到题首编号，结合正文位置分题':'按重复出现的编号格式定位；请核对是否为小题'};
    });
    visual.forEach((current,i)=>{
      if(assigned.has(i))return;
      const first=unique[0];
      const headerish=lines.filter(l=>l.y0>=current.y-3&&l.y1<=current.y+current.h+4);
      if(first && current.y+current.h<first.y0 && current.y<h*.18&&headerish.length &&
          headerish.every(l=>l.x0>a+width*.13||/^(?:小学|数学|练习|[一二三四五六七八九十]+\s*[.．、]|班级|姓名|命题)/u.test(l.text.trim())))return;
      const covered=scored.some(q=>Math.min(q.y+q.h,current.y+current.h)-Math.max(q.y,current.y)>Math.min(current.h,q.h)*.56);
      if(!covered)scored.push(current);
    });
    return scored.sort((p,q)=>p.y-q.y);
  }

  async function segmentPaper(canvas,onProgress=noop,{mode='auto'}={}) {
    const paper=paperLayout(canvas,mode);
    const visual=paper.lanes.map(lane=>visualBlocks(lane,paper));
    if(!visual.some(xs=>xs.length))return finishPaper(paper,[]);
    let precise;
    try {
      precise=await withOCR(onProgress, async (engine,run)=>{
        const out=[];
        for(let i=0;i<paper.lanes.length;i++){
          const lane=paper.lanes[i],x=paper.xTo(lane.a),w=paper.xTo(lane.b)-x;
          if(!visual[i].length)continue;
          onProgress(paper.lanes.length>1?'本地识别第 '+(i+1)+' 栏的题号和位置…':'本地识别题号和位置…');
          const src=crop(canvas,{x,y:0,w,h:canvas.height});
          let pre;
          try {
            pre=prepareOCR(src,'question');
            await run(engine.setParameters({tessedit_pageseg_mode:'6',user_defined_dpi:'300'}));
            const result=await run(engine.recognize(pre.canvas, {}, {blocks:true,text:true}));
            const lines=ocrLines(result.data,pre.toOriginal,x,canvas);
            out.push(...preciseBlocks(lines,visual[i],lane,paper));
          } finally {
            src.width=src.height=0;
            if(pre)pre.canvas.width=pre.canvas.height=0;
          }
        }
        return out;
      });
    } catch {
      return finishPaper(paper,visual.flat(),['本地文字识别未完成，已保留按版面生成的题块。可重试精分或手动核对。']);
    }
    const numbered=precise.filter(q=>q.source==='ocr');
    const warnings=[];
    if(!numbered.length)warnings.push('未识别到可靠题号，已保留版面题块。可手动标注题号。');
    if(numbered.length>0 && numbered.length<precise.length)warnings.push('部分题目未读到题号，已保留为版面题块。');
    if(new Set(numbered.map(q=>q.number)).size<numbered.length)warnings.push('本页有重复识别题号，已保留各自位置，请核对。');
    return finishPaper(paper,precise,warnings);
  }

  async function withOCR(onProgress, task, language='chi_sim+eng') {
    onProgress('正在准备高精度中英文识别（首次约 33 MB，本机处理）…');
    const [main, worker, core, zh, en] = await getOCRAssets();
    const mainURL = scriptURL(main), workerURL = scriptURL(worker), coreURL = scriptURL(core);
    const zhURL = URL.createObjectURL(new Blob([zh])), enURL = URL.createObjectURL(new Blob([en]));
    const bootstrap = ocrWorkerURL(workerURL, zhURL, enURL);
    let engine, timer;
    try {
      await import(mainURL);
      onProgress('正在初始化本地识别…');
      // Worker initialization can hang if the browser blocks WASM or workers.
      const ready = window.Tesseract.createWorker(language, 1, {
        workerPath: bootstrap, workerBlobURL: false,
        langPath: dataBase, gzip: false,
        // Tesseract treats paths without a .js suffix as directories.
        corePath: coreURL + '#core.js', cacheMethod: 'none',
        logger: ({status, progress}) => {
          if (status === 'recognizing text') onProgress('本地识别 ' + Math.round(progress * 100) + '%');
        },
        errorHandler: noop
      });
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('timeout')), 90000);
      });
      try { engine = await Promise.race([ready, timeout]); }
      catch (error) {
        ready.then(late => late.terminate(), noop);
        throw error;
      }
      return await Promise.race([task(engine,promise=>Promise.race([promise,timeout])),timeout]);
    } catch {
      throw Error('本地文字识别失败，请缩小选区或手动录入。');
    } finally {
      clearTimeout(timer);
      if (engine) await engine.terminate();
      [mainURL, workerURL, coreURL, zhURL, enURL, bootstrap].forEach(url => URL.revokeObjectURL(url));
    }
  }

  async function recognize(canvas, onProgress = noop, {mode='auto',detail=false}={}) {
    return withOCR(onProgress, async (engine,run)=>{
      onProgress('正在校正倾斜、增强印刷文字对比…');
      const prepared=prepareOCR(canvas,mode);
      try {
        const parameters={tessedit_pageseg_mode:prepared.psm,user_defined_dpi:'300'};
        if(mode==='math')Object.assign(parameters,{
          tessedit_char_whitelist:'0123456789+−-×÷=<>≤≥.·…⋯*/^()[]{}:%',
          load_system_dawg:'0',load_freq_dawg:'0'
        });
        await run(engine.setParameters(parameters));
        const result = data => {
          const text=normalizeOCR(data.text??'');
          return detail ? {text,confidence:Number.isFinite(data.confidence) ? data.confidence : null} : text;
        };
        if (mode==='math') {
          const separated = await readDottedFormula(prepared.canvas,engine,run);
          if (separated) return result(separated);
        }
        const main=await run(engine.recognize(prepared.canvas));
        if(main.data.confidence>=74 && main.data.text.trim())return result(main.data);
        onProgress('正在用原图复核低置信度内容…');
        const alternate=await run(engine.recognize(canvas));
        const value=alternate.data.confidence>main.data.confidence+3 || !main.data.text.trim() ? alternate : main;
        return result(value.data);
      } finally { prepared.canvas.width=prepared.canvas.height=0; }
    }, mode==='math'?'eng':undefined);
  }

  // A printed ellipsis is a short run of three similarly-sized dots on one
  // baseline with no large glyph between them. Keep a literal dot group rather
  // than asking a language model to guess symbols from neighboring numbers.
  async function readDottedFormula(canvas,engine,run) {
    const {width:w,height:h}=canvas;
    if(w<h*4 || w*h>1100000) return null;
    const pixels=canvas.getContext('2d').getImageData(0,0,w,h).data;
    const seen=new Uint8Array(w*h), queue=new Int32Array(w*h), pieces=[];
    for(let n=0;n<seen.length;n++){
      if(seen[n]||pixels[n*4]>80)continue;
      let start=0,end=1,l=w,r=-1,t=h,b=-1;
      queue[0]=n;seen[n]=1;
      while(start<end){
        const i=queue[start++], x=i%w,y=Math.floor(i/w);
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
        for(const j of [x?i-1:-1,x+1<w?i+1:-1,y?i-w:-1,y+1<h?i+w:-1]){
          if(j>=0&&!seen[j]&&pixels[j*4]<=80){seen[j]=1;queue[end++]=j;}
        }
      }
      if(end>=6)pieces.push({l,r,t,b,w:r-l+1,h:b-t+1,x:(l+r)/2,y:(t+b)/2});
    }
    const dots=pieces.filter(p=>p.w>=2&&p.h>=2&&p.w<=h*.16&&p.h<=h*.16&&p.w<=p.h*2&&p.h<=p.w*2).sort((a,b)=>a.x-b.x);
    const cuts=[];
    for(let i=0;i+2<dots.length;i++){
      const [a,b,c]=dots.slice(i,i+3), dx=b.x-a.x, next=c.x-b.x, size=Math.max(a.w,b.w,c.w,a.h,b.h,c.h);
      if(dx<size*1.45||next<size*1.45||dx>size*5||next>size*5||Math.abs(dx-next)>Math.min(dx,next)*.25)continue;
      if(Math.max(a.y,b.y,c.y)-Math.min(a.y,b.y,c.y)>size*.47||Math.min(a.w,b.w,c.w)<size*.38)continue;
      if(pieces.some(p=>p.l<c.r&&p.r>a.l&&p.t<a.b+size&&p.b>a.t-size&&(p.h>size*1.6||p.w>size*1.6)))continue;
      cuts.push({from:Math.max(0,a.l-2),to:Math.min(w,c.r+3)});
      i+=2;
    }
    if(!cuts.length||cuts.length>5)return null;
    let x=0, text='', confidence=0;
    for(const cut of [...cuts,{from:w,to:w}]){
      if(cut.from-x<h*.35)return null;
      const part=surface(cut.from-x+26,h), ctx=part.getContext('2d');
      ctx.drawImage(canvas,x,0,cut.from-x,h,13,0,cut.from-x,h);
      try {
        const {data}=await run(engine.recognize(part));
        const value=normalizeOCR(data.text??'').replace(/\s/g,'');
        if(!/[0-9]/.test(value))return null;
        confidence+=Number(data.confidence)||0;
        text+=value+(cut.to<w?'…':'');
      } finally { part.width=part.height=0; }
      x=cut.to;
    }
    return {text,confidence:confidence/(cuts.length+1)};
  }

  window.MistakeImage = Object.freeze({loadFiles, crop, cleanMarks, erase, suggestRegions, recognize, rotate, detectOrientation, findGutter, suggestQuestionRegions, segmentPaper});
})();
