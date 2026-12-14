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

  function localPaperBg(d, w, h, cell = 32) {
    const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
    const bgR = new Uint8Array(cols * rows);
    const bgG = new Uint8Array(cols * rows);
    const bgB = new Uint8Array(cols * rows);
    const bgL = new Uint8Array(cols * rows);
    const step = cell >= 24 ? 3 : 2;
    for (let by = 0; by < rows; by++) {
      const yEnd = Math.min(h, (by + 1) * cell);
      for (let bx = 0; bx < cols; bx++) {
        const xEnd = Math.min(w, (bx + 1) * cell);
        const rs = [], gs = [], bs = [];
        for (let y = by * cell; y < yEnd; y += step) {
          for (let x = bx * cell; x < xEnd; x += step) {
            const j = (y * w + x) * 4;
            rs.push(d[j]); gs.push(d[j + 1]); bs.push(d[j + 2]);
          }
        }
        rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
        const idx = Math.floor(rs.length * 0.82);
        const ti = by * cols + bx;
        bgR[ti] = rs[idx] ?? 255;
        bgG[ti] = gs[idx] ?? 255;
        bgB[ti] = bs[idx] ?? 255;
        bgL[ti] = luma(bgR[ti], bgG[ti], bgB[ti]);
      }
    }
    const at = (x, y) => {
      const gx = clamp((x + 0.5) / cell - 0.5, 0, cols - 1);
      const gy = clamp((y + 0.5) / cell - 0.5, 0, rows - 1);
      const l = Math.floor(gx), t = Math.floor(gy);
      const r = Math.min(l + 1, cols - 1), b = Math.min(t + 1, rows - 1);
      const u = gx - l, v = gy - t;
      const i00 = t * cols + l, i10 = t * cols + r, i01 = b * cols + l, i11 = b * cols + r;
      const w00 = (1 - u) * (1 - v), w10 = u * (1 - v), w01 = (1 - u) * v, w11 = u * v;
      const rr = bgR[i00] * w00 + bgR[i10] * w10 + bgR[i01] * w01 + bgR[i11] * w11;
      const gg = bgG[i00] * w00 + bgG[i10] * w10 + bgG[i01] * w01 + bgG[i11] * w11;
      const bb = bgB[i00] * w00 + bgB[i10] * w10 + bgB[i01] * w01 + bgB[i11] * w11;
      return [rr, gg, bb, luma(rr, gg, bb)];
    };
    return { cell, cols, rows, bgR, bgG, bgB, bgL, at };
  }

  function detectOrientation(canvas) {
    const {w,h,d} = sample(canvas, 620), mask = new Uint8Array(w*h);
    // Symmetric ±3 local background check so horizontal and vertical axes are strictly invariant.
    for (let y=3;y<h-3;y++) for (let x=3;x<w-3;x++) {
      const i=y*w+x, j=i*4;
      const l=luma(d[j],d[j+1],d[j+2]);
      const k=(x+3+y*w)*4, m=((y+3)*w+x)*4;
      const n=(x-3+y*w)*4, o=((y-3)*w+x)*4;
      const local=Math.max(luma(d[k],d[k+1],d[k+2]),luma(d[m],d[m+1],d[m+2]),
        luma(d[n],d[n+1],d[n+2]),luma(d[o],d[o+1],d[o+2]));
      if (local>95 && l<195 && local-l>24 && Math.max(d[j],d[j+1],d[j+2])-Math.min(d[j],d[j+1],d[j+2])<70) mask[i]=1;
    }
    function support(values, span) {
      let best=0;
      for(const p of values) if(p<=span*.44) best=Math.max(best,
        values.filter(v=>Math.abs(p-v)<Math.max(4,span*.024)).length);
      return best;
    }
    function axis(vertical) {
      const ww = vertical ? h : w, hh = vertical ? w : h;
      const total = new Int32Array(hh);
      const left = new Int32Array(hh).fill(ww), right = new Int32Array(hh).fill(-1);
      const mid = Math.floor(ww / 2);
      const padH = Math.max(4, Math.floor(mid * .05));
      const hL0 = new Int32Array(hh).fill(mid), hR0 = new Int32Array(hh).fill(-1);
      const hL1 = new Int32Array(hh).fill(ww), hR1 = new Int32Array(hh).fill(mid - 1);
      const hP0 = new Int32Array(hh), hP1 = new Int32Array(hh);
      const scores=[];
      for(let k=1;k<=4;k++){
        const xs=Math.floor(ww*(.03+(k-1)*.235)), xe=Math.floor(ww*(.03+k*.235));
        const p=new Int32Array(hh);
        for(let y=Math.floor(hh*.05);y<hh*.95;y++) for(let x=xs;x<xe;x++) {
          if(!mask[vertical?x*w+w-1-y:y*w+x]) continue;
          p[y]++;total[y]++;
          if(x<left[y])left[y]=x;if(x>right[y])right[y]=x;
          if(x>=padH && x<mid-padH){ hP0[y]++; if(x<hL0[y])hL0[y]=x; if(x>hR0[y])hR0[y]=x; }
          else if(x>=mid+padH && x<ww-padH){ hP1[y]++; if(x<hL1[y])hL1[y]=x; if(x>hR1[y])hR1[y]=x; }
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
      const fullMargin = support(lines.map(a=>a.l), ww) - support(lines.map(a=>ww-1-a.r), ww);
      // Also measure per-column margins (relative to each column's own text bounds, immune to wide desk margins)
      // and cross-gutter top-vs-bottom header cue for two-column sideways photos.
      let halfCount = 0, halfMargin = 0;
      if (ww >= hh * 1.05) {
        const colProj = new Uint32Array(ww);
        for (let y = Math.floor(hh * .14); y < hh * .92; y++) {
          for (let x = Math.floor(ww * .04); x < ww * .96; x++) {
            if (mask[vertical ? x * w + w - 1 - y : y * w + x]) colProj[x]++;
          }
        }
        const low = Array.from(colProj, (v, x) => +(x > ww * .38 && x < ww * .62 && v < hh * .025));
        const cuts = bands(low, 0, 1).filter(b => b.end - b.start >= ww * .018);
        let splitX = mid;
        if (cuts.length) {
          cuts.sort((a, b) => b.end - b.start - (a.end - a.start));
          splitX = Math.round((cuts[0].start + cuts[0].end) / 2);
          // Check cross-gutter header rows in top 20% vs bottom 20% (titles sit at the top of upright papers).
          let topBridge = 0, botBridge = 0;
          const bL = Math.max(2, splitX - Math.round(ww * .04)), bR = Math.min(ww - 2, splitX + Math.round(ww * .04));
          for (let y = Math.floor(hh * .03); y < Math.floor(hh * .21); y++) {
            let hit = 0; for (let x = bL; x <= bR; x++) if (mask[vertical ? x * w + w - 1 - y : y * w + x]) hit++;
            if (hit >= 2) topBridge++;
          }
          for (let y = Math.floor(hh * .79); y < Math.floor(hh * .97); y++) {
            let hit = 0; for (let x = bL; x <= bR; x++) if (mask[vertical ? x * w + w - 1 - y : y * w + x]) hit++;
            if (hit >= 2) botBridge++;
          }
          if (topBridge >= 4 && topBridge >= botBridge * 1.75) halfMargin += 4;
          else if (botBridge >= 4 && botBridge >= topBridge * 1.75) halfMargin -= 4;
        }
        for (const [xa, xb] of [[0, splitX], [splitX, ww]]) {
          const span = xb - xa;
          const xStart = xa === 0 ? Math.floor(span * .05) : xa + 2;
          const xEnd = xb === ww ? ww - Math.floor(span * .05) : xb - 2;
          const hp = new Int32Array(hh);
          const hl = new Int32Array(hh).fill(xb), hr = new Int32Array(hh).fill(xa - 1);
          for (let y = Math.floor(hh * .16); y < hh * .95; y++) {
            for (let x = xStart; x < xEnd; x++) {
              if (!mask[vertical ? x * w + w - 1 - y : y * w + x]) continue;
              hp[y]++;
              if (x < hl[y]) hl[y] = x;
              if (x > hr[y]) hr[y] = x;
            }
          }
          const hlines = bands(hp, Math.max(2, span * .02), 1)
            .filter(b => b.end - b.start + 1 >= 3 && b.end - b.start + 1 < hh * .08)
            .map(b => {
              let l = xb, r = xa - 1;
              for (let y = b.start; y <= b.end; y++) { if (hl[y] < l) l = hl[y]; if (hr[y] > r) r = hr[y]; }
              return { l, r, w: r - l };
            }).filter(a => a.w > span * .18);
          halfCount += hlines.length;
          if (hlines.length >= 2) {
            const ls = hlines.map(a => a.l).sort((p, q) => p - q);
            const rs = hlines.map(a => a.r).sort((p, q) => p - q);
            const colL = ls[Math.floor(ls.length * .15)], colR = rs[Math.floor(rs.length * .85)];
            const colW = Math.max(20, colR - colL);
            const relL = hlines.map(a => Math.max(0, a.l - colL));
            const relR = hlines.map(a => Math.max(0, colR - a.r));
            halfMargin += support(relL, colW) - support(relR, colW);
            for (let i = 0; i < hlines.length; i++) {
              if (relL[i] <= colW * .25 && relR[i] >= colW * .35) halfMargin++;
              else if (relR[i] <= colW * .25 && relL[i] >= colW * .35) halfMargin--;
            }
          }
        }
      }
      const effectiveCount = Math.max(lines.length, halfCount);
      const effectiveMargin = lines.length >= halfCount ? fullMargin : halfMargin;
      return {
        score: scores.reduce((a,b)=>a+b,0)/Math.max(2,scores.length),
        count: lines.length,
        margin: fullMargin,
        effectiveCount,
        effectiveMargin
      };
    }
    const H=axis(false),V=axis(true);
    const sideways=(w>h*1.06 || h>w*1.26) && V.score>H.score*1.38 && V.score>.46 && V.effectiveCount>=(w>h?4:7);
    if(sideways && Math.abs(V.effectiveMargin)>=Math.max(2,Math.round(V.effectiveCount*.14))) {
      return {angle:V.effectiveMargin>0?270:90,confidence:.82,reason:'正文行方向与对齐边缘一致，转正后请核对',applied:true};
    }
    if(!sideways && H.score>V.score*1.7 && H.count>=5 && H.margin<=-Math.max(4,H.count*.55)) {
      return {angle:180,confidence:.76,reason:'判断文字可能倒置，根据印刷正文边缘转正，请核对',applied:true};
    }
    const uncertain=sideways || V.score>H.score*1.22;
    return {angle:0,confidence:uncertain?.35:(H.effectiveCount>=3?.73:.28),
      reason:uncertain?'似乎横拍但无法确认朝向，请手动旋转':(H.effectiveCount>=3?'保留原方向（横版试卷不强制竖排）':'正文线索不足，保留原方向'),applied:false};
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

  // Mutates the working copy only. Supports round brush erase, rectangle erase, and restore-from-original brush.
  function samplePaperColor(canvas, cx, cy, fallback = '#fff') {
    const { width: w, height: h } = canvas;
    const rad = Math.max(12, Math.min(36, Math.round(Math.min(w, h) * 0.06)));
    const x0 = clamp(Math.floor(cx - rad), 0, Math.max(0, w - 1));
    const y0 = clamp(Math.floor(cy - rad), 0, Math.max(0, h - 1));
    const x1 = clamp(Math.ceil(cx + rad), x0 + 1, w);
    const y1 = clamp(Math.ceil(cy + rad), y0 + 1, h);
    const data = canvas.getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const rs = [], gs = [], bs = [];
    for (let i = 0; i < data.length; i += 16) {
      rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
    }
    if (!rs.length) return fallback;
    rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
    const idx = Math.floor(rs.length * 0.84);
    const r = rs[idx], g = gs[idx], b = bs[idx];
    if (luma(r, g, b) >= 242) return '#fff';
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function erase(canvas, strokes, options = {}) {
    const ctx = canvas.getContext('2d');
    const original = options.original || null;
    const matchPaper = !!options.matchPaper;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const item of strokes) {
      const mode = item.mode || 'brush';
      if (mode === 'rect') {
        const r = item.rect;
        if (!r || !(r.w > 0 && r.h > 0)) continue;
        const fill = item.color || (matchPaper ? samplePaperColor(canvas, r.x + r.w / 2, r.y + r.h / 2) : '#fff');
        ctx.fillStyle = fill;
        ctx.fillRect(r.x, r.y, r.w, r.h);
        continue;
      }
      const { points = [], size = 24 } = item;
      if (!points.length || !(size > 0)) continue;
      if (mode === 'restore' && original) {
        let minX = canvas.width, minY = canvas.height, maxX = 0, maxY = 0;
        for (const p of points) {
          if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        }
        const pad = Math.ceil(size / 2) + 2;
        const bx = clamp(Math.floor(minX - pad), 0, canvas.width);
        const by = clamp(Math.floor(minY - pad), 0, canvas.height);
        const bw = clamp(Math.ceil(maxX + pad), 0, canvas.width) - bx;
        const bh = clamp(Math.ceil(maxY + pad), 0, canvas.height) - by;
        if (bw <= 0 || bh <= 0) continue;
        const tmp = document.createElement('canvas');
        tmp.width = bw; tmp.height = bh;
        const tctx = tmp.getContext('2d');
        tctx.lineCap = tctx.lineJoin = 'round';
        tctx.strokeStyle = tctx.fillStyle = '#000';
        tctx.lineWidth = size;
        tctx.beginPath();
        const start = points[0];
        if (points.length === 1) {
          tctx.arc(start.x - bx, start.y - by, size / 2, 0, 2 * Math.PI);
          tctx.fill();
        } else {
          tctx.moveTo(start.x - bx, start.y - by);
          for (const p of points) tctx.lineTo(p.x - bx, p.y - by);
          tctx.stroke();
        }
        tctx.globalCompositeOperation = 'source-in';
        tctx.drawImage(original, -bx, -by);
        ctx.drawImage(tmp, bx, by);
        tmp.width = tmp.height = 0;
        continue;
      }
      const start = points[0];
      const fill = item.color || (matchPaper ? samplePaperColor(canvas, start.x, start.y) : '#fff');
      ctx.strokeStyle = ctx.fillStyle = fill;
      ctx.lineWidth = size;
      ctx.beginPath();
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

  // Automatic local de-handwriting:
  // 1) Beer-Lambert local-background red/blue ink removal with anti-alias halo cleanup.
  // 2) Connected-component print-vs-handwriting separation (removes oversized strokes,
  //    handwritten working rows, and handwriting written above fill-in-the-blank underlines
  //    while preserving crisp printed text, underlines, and solid graphics).
  // 3) Optional paper background normalization & bleed-through suppression (whiten).
  function cleanMarks(source, {red=true,blue=true,pencil=false,whiten=false,strength=.6} = {}) {
    const out=crop(source,{x:0,y:0,w:source.width,h:source.height});
    if (!(red||blue||pencil||whiten)) return out;
    const {width:w,height:h}=out,ctx=out.getContext('2d');
    const image=ctx.getImageData(0,0,w,h), d=image.data;
    const s=clamp(Number(strength ?? .6),0,1);
    const bg=localPaperBg(d,w,h,28);

    // Precompute smooth local background per pixel.
    const bgR = new Uint8Array(w * h);
    const bgG = new Uint8Array(w * h);
    const bgB = new Uint8Array(w * h);
    const bgL = new Uint8Array(w * h);
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        const [rr, gg, bb, ll] = bg.at(x, y);
        bgR[i] = rr + 0.5; bgG[i] = gg + 0.5; bgB[i] = bb + 0.5; bgL[i] = ll + 0.5;
      }
    }

    // Pass 1: Red & blue ink removal with local background inpainting + halo cleanup.
    if (red || blue) {
      const colMask = new Uint8Array(w * h); // 1 = red, 2 = blue
      const pureThr = 34 - s * 16;
      const absThrRed = Math.max(7, 13 - s * 6);
      const absThrBlue = Math.max(8, 14 - s * 6);
      const ratioThr = 0.092 - s * 0.025;
      for (let i = 0, j = 0; i < w * h; i++, j += 4) {
        const r = d[j], g = d[j + 1], b = d[j + 2], l = luma(r, g, b);
        const dr = bgR[i] - r, dg = bgG[i] - g, db = bgB[i] - b;
        const drop = bgL[i] - l;
        if (red) {
          const redPure = Math.min(r - g, r - b);
          const redAbs = Math.min(dg, db) - dr;
          const maxAbs = Math.max(1, dg, db);
          if ((redPure > pureThr && r > 58) ||
              (drop > 12 && bgL[i] >= 90 && redAbs >= absThrRed && redAbs / maxAbs >= ratioThr && r - g >= 6 && r - b >= 5)) {
            colMask[i] = 1;
            continue;
          }
        }
        if (blue) {
          const bluePure = Math.min(b - r, b - g);
          const blueAbs = Math.min(dr, dg) - db;
          const maxAbs = Math.max(1, dr, dg);
          if ((bluePure > pureThr && b > 52) ||
              (drop > 12 && bgL[i] >= 90 && blueAbs >= absThrBlue && blueAbs / maxAbs >= ratioThr && b - r >= 6 && b - g >= 5)) {
            colMask[i] = 2;
          }
        }
      }
      // Dilate 2 iterations into anti-aliased colored fringe while sparing neutral crisp black print core.
      let frontier = new Uint8Array(colMask);
      for (let iter = 0; iter < 2; iter++) {
        const next = new Uint8Array(w * h);
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            if (colMask[i]) continue;
            const nb = frontier[i - 1] || frontier[i + 1] || frontier[i - w] || frontier[i + w];
            if (!nb) continue;
            const j = i * 4, r = d[j], g = d[j + 1], b = d[j + 2], l = luma(r, g, b);
            const dr = bgR[i] - r, dg = bgG[i] - g, db = bgB[i] - b, drop = bgL[i] - l;
            if (drop <= 7) continue;
            const neutralCore = drop > bgL[i] * 0.44 && Math.abs(dr - dg) <= 3 && Math.abs(dr - db) <= 3;
            if (neutralCore) continue;
            if ((nb === 1 && (r - g >= 3 || dg - dr >= 4)) || (nb === 2 && (b - r >= 3 || dr - db >= 4))) {
              colMask[i] = nb;
              next[i] = nb;
            }
          }
        }
        frontier = next;
      }
      for (let i = 0, j = 0; i < w * h; i++, j += 4) {
        if (!colMask[i]) continue;
        if (bgL[i] >= 245) {
          d[j] = d[j + 1] = d[j + 2] = 255;
        } else {
          d[j] = bgR[i]; d[j + 1] = bgG[i]; d[j + 2] = bgB[i];
        }
      }
    }

    // Pass 2: Smart pencil & dark handwriting removal while preserving printed stems, underlines & solid graphics.
    if (pencil && w >= 24 && h >= 16) {
      const gray = new Uint8Array(w * h);
      const fg = new Uint8Array(w * h);
      for (let i = 0, j = 0; i < w * h; i++, j += 4) {
        const l = luma(d[j], d[j + 1], d[j + 2]);
        gray[i] = l;
        const chroma = Math.max(d[j], d[j + 1], d[j + 2]) - Math.min(d[j], d[j + 1], d[j + 2]);
        if (bgL[i] >= 85 && chroma < 38 && (bgL[i] - l) > Math.max(20, bgL[i] * 0.135)) fg[i] = 1;
      }
      // 8-connected components
      const label = new Int32Array(w * h);
      const queue = new Int32Array(w * h);
      const ccs = [];
      let nextId = 0;
      for (let i = 0; i < w * h; i++) {
        if (!fg[i] || label[i]) continue;
        const id = ++nextId;
        let head = 0, tail = 1;
        queue[0] = i; label[i] = id;
        let x0 = w, x1 = -1, y0 = h, y1 = -1, maxDrop = 0, sumDrop = 0;
        while (head < tail) {
          const k = queue[head++], x = k % w, y = (k / w) | 0;
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
          const dp = bgL[k] - gray[k];
          if (dp > maxDrop) maxDrop = dp;
          sumDrop += dp;
          for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const nx = x + dx;
              if (nx < 0 || nx >= w) continue;
              const nk = ny * w + nx;
              if (fg[nk] && !label[nk]) { label[nk] = id; queue[tail++] = nk; }
            }
          }
        }
        const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
        ccs.push({
          id, x0, y0, x1, y1, w: cw, h: ch, area: tail,
          fill: tail / (cw * ch), maxDrop, avgDrop: sumDrop / tail,
          cx: (x0 + x1) / 2, cy: (y0 + y1) / 2
        });
      }

      // Detect crisp printed baselines via sliding cy-center peaks of strictly small crisp glyphs.
      // Immune to tall handwriting touching the printed line from above or below!
      const maxSmallH = Math.min(34, Math.max(24, Math.round(w * 0.032)));
      const smallCrisp = ccs.filter(c =>
        c.h >= 5 && c.h <= maxSmallH && c.w >= 2 && c.w <= maxSmallH * 1.45 &&
        c.maxDrop >= 40 && c.area >= 6 && !(c.fill >= 0.46 && Math.min(c.w, c.h) >= 12)
      );
      const cyScore = new Float32Array(h);
      const winR = 6;
      for (const c of smallCrisp) {
        const yFrom = Math.max(0, Math.round(c.cy) - winR);
        const yTo = Math.min(h - 1, Math.round(c.cy) + winR);
        const wt = c.h <= 28 ? 1 : 0.4;
        for (let y = yFrom; y <= yTo; y++) cyScore[y] += wt;
      }
      // Pick local maxima of cyScore (non-maximum suppression radius 18px)
      const peaks = [];
      for (let y = 3; y < h - 3; y++) {
        if (cyScore[y] < 2) continue;
        let isMax = true;
        for (let dy = -9; dy <= 9; dy++) {
          const ny = y + dy;
          if (ny >= 0 && ny < h && (cyScore[ny] > cyScore[y] || (cyScore[ny] === cyScore[y] && dy < 0))) {
            isMax = false; break;
          }
        }
        if (isMax) peaks.push({ y, score: cyScore[y] });
      }
      peaks.sort((a, b) => b.score - a.score);
      const chosenPeaks = [];
      for (const pk of peaks) {
        if (chosenPeaks.some(p => Math.abs(p.y - pk.y) < 18)) continue;
        chosenPeaks.push(pk);
      }
      chosenPeaks.sort((a, b) => a.y - b.y);

      const printRows = [];
      for (const pk of chosenPeaks) {
        const members = smallCrisp.filter(c => Math.abs(c.cy - pk.y) <= 8).sort((a, b) => a.x0 - b.x0);
        if (!members.length) continue;
        const hs = members.map(m => m.h).sort((a, b) => a - b);
        const p80H = hs[Math.min(hs.length - 1, Math.floor(hs.length * 0.82))];
        const y0 = Math.min(...members.map(m => m.y0));
        const y1 = Math.max(...members.map(m => m.y1));
        const x0 = members[0].x0;
        const x1 = Math.max(...members.map(m => m.x1));
        const avgMaxD = members.reduce((acc, m) => acc + m.maxDrop, 0) / members.length;
        if (avgMaxD >= 45) {
          printRows.push({ cy: pk.y, y0, y1, x0, x1, p80H, count: members.length, members });
        }
      }

      const densePrintRows = printRows.filter(r => r.count >= 5 && r.x1 - r.x0 >= Math.max(55, r.p80H * 2.5));
      const printHs = densePrintRows.flatMap(r => r.members.map(m => m.h)).sort((a, b) => a - b);
      const p82Glyph = printHs.length >= 6 ? printHs[Math.floor(printHs.length * 0.82)] : 0;
      const fallbackH = smallCrisp.length >= 4 ? [...smallCrisp].map(c => c.h).sort((a, b) => a - b)[Math.floor(smallCrisp.length * 0.82)] : 20;
      const Hp = clamp(Math.max(p82Glyph, fallbackH, 18), 16, 36);

      // Detect horizontal printed fill-in-the-blank underlines along printed rows.
      const underlines = [];
      const minUnderline = Math.max(42, Math.round(Hp * 2.1));
      const underlineGuard = new Uint8Array(w * h);
      for (const row of printRows) {
        const yFrom = clamp(Math.floor(row.cy + Math.max(2, Hp * 0.15)), 2, h - 3);
        const yTo = clamp(Math.ceil(row.cy + Math.max(12, Hp * 0.85)), 2, h - 3);
        const thinAt = new Uint8Array(w);
        const thinY = new Int16Array(w).fill(-1);
        for (let y = yFrom; y <= yTo; y++) {
          let runStart = -1;
          for (let x = 0; x <= w; x++) {
            const on = x < w && fg[y * w + x];
            if (on && runStart < 0) runStart = x;
            if (!on && runStart >= 0) {
              const len = x - runStart;
              if (len >= minUnderline) {
                let thinCount = 0;
                for (let rx = runStart; rx < x; rx += 2) {
                  let up = 0, dn = 0;
                  while (up < 8 && y - up - 1 >= 0 && fg[(y - up - 1) * w + rx]) up++;
                  while (dn < 8 && y + dn + 1 < h && fg[(y + dn + 1) * w + rx]) dn++;
                  if (up + dn + 1 <= 6) thinCount++;
                }
                if (thinCount >= (len / 2) * 0.52) {
                  for (let rx = runStart; rx < x; rx++) { thinAt[rx] = 1; thinY[rx] = y; }
                }
              }
              runStart = -1;
            }
          }
        }
        let ux0 = -1;
        for (let x = 0; x <= w; x++) {
          if (x < w && thinAt[x] && ux0 < 0) ux0 = x;
          if ((x === w || !thinAt[x]) && ux0 >= 0) {
            const ux1 = x - 1;
            if (ux1 - ux0 + 1 >= minUnderline) {
              const ys = [];
              for (let rx = ux0; rx <= ux1; rx++) if (thinY[rx] >= 0) ys.push(thinY[rx]);
              const yMid = median(ys);
              const u = { x0: ux0, x1: ux1, yTop: Math.max(0, yMid - 2), yBot: Math.min(h - 1, yMid + 2) };
              underlines.push(u);
              for (let uy = u.yTop; uy <= u.yBot; uy++) {
                for (let ux = u.x0; ux <= u.x1; ux++) underlineGuard[uy * w + ux] = 1;
              }
            }
            ux0 = -1;
          }
        }
      }

      // Classify components as printed vs handwriting.
      const sizeRatio = 1.72 - s * 0.28;
      const wideRatio = 2.65 - s * 0.42;
      const eraseCC = new Uint8Array(ccs.length + 1);
      const isBigHW = new Uint8Array(ccs.length + 1);
      const onUnderline = new Uint8Array(ccs.length + 1);
      const isSolid = new Uint8Array(ccs.length + 1);

      for (const c of ccs) {
        if (c.fill >= 0.46 && Math.min(c.w, c.h) >= 12) { isSolid[c.id] = 1; continue; }
        const thinRule = c.h <= Math.max(6, Hp * 0.28) && c.w > c.h * 4;
        if (thinRule) continue;
        // Handwriting sitting strictly OVER a fill-in-the-blank underline.
        const hitU = underlines.find(u => {
          const ov = Math.min(c.x1, u.x1 - 1) - Math.max(c.x0, u.x0 + 1);
          return ov >= Math.max(4, c.w * 0.70) &&
            c.y1 >= u.yTop - Math.round(Hp * 1.1) && c.y0 <= u.yBot + Math.round(Hp * 0.55);
        });
        if (hitU && (c.y0 < hitU.yTop - Math.round(Hp * 0.28))) {
          onUnderline[c.id] = 1;
          eraseCC[c.id] = 1;
          continue;
        }
        if (c.h > Hp * sizeRatio || (c.w > Hp * wideRatio && c.h > Hp * 0.78)) {
          isBigHW[c.id] = 1;
          eraseCC[c.id] = 1;
        }
      }

      // Sacred printed rows: peaks with >= 6 crisp small glyphs (not dominated by centered big handwriting),
      // PLUS aligned short continuation lines directly below a confirmed printed row (e.g. "的站法。", "____ 只。").
      const confirmedRows = [];
      for (const row of printRows) {
        const nonErased = row.members.filter(m => !eraseCC[m.id] && m.h <= Hp * 1.35);
        const bigCentered = ccs.filter(c => isBigHW[c.id] && Math.abs(c.cy - row.cy) <= Hp * 0.72);
        const pArea = nonErased.reduce((acc, m) => acc + m.area, 0);
        const bArea = bigCentered.reduce((acc, m) => acc + m.area, 0);
        const prevRow = confirmedRows[confirmedRows.length - 1];
        const isDensePrint = nonErased.length >= 6 && (row.x1 - row.x0) >= Math.max(65, Hp * 3.0) && pArea >= bArea * 1.45;
        const isShortPrint = !confirmedRows.length && nonErased.length >= 3 && (row.x1 - row.x0) >= Hp * 2.2 && bArea === 0;
        const leftMostX = nonErased.length ? nonErased[0].x0 : w;
        const isContinuation = prevRow && row.cy - prevRow.cy >= Hp * 1.0 && row.cy - prevRow.cy <= Hp * 2.4 &&
          nonErased.length >= 1 && leftMostX <= prevRow.x0 + Hp * 5.2 &&
          (leftMostX <= prevRow.x0 + Hp * 2.5 || underlines.some(u => Math.abs(u.yTop - row.cy) <= Hp && u.x0 <= prevRow.x0 + Hp * 2.5)) &&
          bArea <= pArea * 0.35;
        if (isDensePrint || isShortPrint || isContinuation) {
          let rx0 = nonErased[0].x0;
          let rx1 = Math.max(...nonErased.map(m => m.x1));
          // Cap rx1 before a separated right-side handwriting cluster on the same horizontal band.
          const rowBig = ccs.filter(c => isBigHW[c.id] && c.cy >= row.cy - Hp * 0.7 && c.cy <= row.cy + Hp * 1.1);
          if (rowBig.length) {
            const firstBigX = Math.min(...rowBig.map(b => b.x0));
            const leftCore = nonErased.filter(m => m.x1 <= firstBigX - Hp * 0.6);
            if (leftCore.length && firstBigX > rx0 + Hp * 1.2) {
              // Check if there's an actual whitespace gap before big handwriting (not inline overlap).
              const maxLeftX = Math.max(...leftCore.map(m => m.x1));
              if (firstBigX - maxLeftX >= Hp * 1.1) rx1 = maxLeftX;
            }
          }
          const py0 = Math.max(0, Math.round(row.cy - Hp * 0.78));
          const py1 = Math.min(h - 1, Math.round(row.cy + Hp * 0.78));
          confirmedRows.push({ ...row, x0: rx0, x1: rx1, py0, py1 });
        }
      }

      // Build pixel-level printBandGuard protecting sacred printed rows (excluding areas above underlines).
      const printBandGuard = new Uint8Array(w * h);
      for (const r of confirmedRows) {
        for (let y = r.py0; y <= r.py1; y++) {
          for (let x = Math.max(0, r.x0 - 4); x <= Math.min(w - 1, r.x1 + 4); x++) {
            printBandGuard[y * w + x] = 1;
          }
        }
      }
      for (const u of underlines) {
        const topClear = Math.max(0, u.yTop - Math.round(Hp * 2.0));
        for (let y = topClear; y < u.yTop; y++) {
          for (let x = u.x0 + 1; x <= u.x1 - 1; x++) printBandGuard[y * w + x] = 0;
        }
      }

      const inConfirmedRow = c => confirmedRows.some(r =>
        c.cy >= r.py0 - 2 && c.cy <= r.py1 + 2 && c.x1 >= r.x0 - Hp && c.x0 <= r.x1 + Hp
      );

      // Erase working-area handwriting ABOVE first printed row, BELOW last printed row, and in separated clusters!
      const bigList = ccs.filter(c => isBigHW[c.id]);
      if (bigList.length) {
        const firstPrintY = confirmedRows.length ? Math.min(...confirmedRows.map(r => r.py0)) : h;
        const lastPrintY = confirmedRows.length ? Math.max(...confirmedRows.map(r => r.py1)) : 0;
        const hasBigAbove = bigList.some(b => b.y0 < firstPrintY - 4);
        const hasBigBelow = bigList.some(b => b.y1 > lastPrintY + 4);
        const nearRadX = Math.round(Hp * (2.2 + s * 1.1));
        const nearRadY = Math.round(Hp * (1.7 + s * 0.8));
        for (let pass = 0; pass < 2; pass++) {
          const seeds = ccs.filter(c => eraseCC[c.id] && !onUnderline[c.id]);
          for (const c of ccs) {
            if (eraseCC[c.id] || isSolid[c.id]) continue;
            if (c.h <= Math.max(5, Hp * 0.25) && c.w > c.h * 4) continue;
            if (inConfirmedRow(c)) continue;
            if (confirmedRows.length && c.y0 > lastPrintY + 2 && hasBigBelow) {
              eraseCC[c.id] = 1;
              continue;
            }
            if (confirmedRows.length && c.y1 < firstPrintY - 2 && hasBigAbove) {
              eraseCC[c.id] = 1;
              continue;
            }
            const nearSeed = seeds.some(b =>
              c.x0 <= b.x1 + nearRadX && c.x1 >= b.x0 - nearRadX &&
              c.y0 <= b.y1 + nearRadY && c.y1 >= b.y0 - nearRadY
            );
            if (nearSeed) eraseCC[c.id] = 1;
          }
        }
      }

      // Also catch faint pale graphite strokes outside confirmed printed rows.
      const faintMax = Math.round(30 + s * 34);
      const faintAvg = Math.round(22 + s * 22);
      for (const c of ccs) {
        if (eraseCC[c.id] || isSolid[c.id] || inConfirmedRow(c)) continue;
        if (c.maxDrop <= faintMax && c.avgDrop <= faintAvg) eraseCC[c.id] = 1;
      }

      // Build final pixel erase mask, sparing underlineGuard and (for touching handwriting) printBandGuard!
      const erasePix = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) {
        const id = label[i];
        if (!id || !eraseCC[id] || underlineGuard[i]) continue;
        if (!onUnderline[id] && printBandGuard[i]) continue;
        erasePix[i] = 1;
      }
      // 1px anti-alias fringe cleanup around erased handwriting pixels
      const fringe = new Uint8Array(w * h);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (erasePix[i] || underlineGuard[i] || printBandGuard[i]) continue;
          if (erasePix[i - 1] || erasePix[i + 1] || erasePix[i - w] || erasePix[i + w]) {
            const dp = bgL[i] - gray[i];
            if (dp > 6 && dp < 58 && (!label[i] || eraseCC[label[i]])) fringe[i] = 1;
          }
        }
      }
      for (let i = 0, j = 0; i < w * h; i++, j += 4) {
        if (!erasePix[i] && !fringe[i]) continue;
        if (bgL[i] >= 245) {
          d[j] = d[j + 1] = d[j + 2] = 255;
        } else {
          d[j] = bgR[i]; d[j + 1] = bgG[i]; d[j + 2] = bgB[i];
        }
      }
    }

    // Pass 3: Optional paper normalization & reverse-side bleed-through suppression.
    if (whiten) {
      for (let i = 0, j = 0; i < w * h; i++, j += 4) {
        const r = d[j], g = d[j + 1], b = d[j + 2], l = luma(r, g, b);
        const bL = bgL[i];
        if (bL < 85) continue;
        const drop = bL - l;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const lowCut = Math.max(18, bL * 0.135);
        if (drop <= lowCut && chroma < 24) {
          d[j] = d[j + 1] = d[j + 2] = 255;
        } else if (chroma >= 24) {
          const gain = 255 / Math.max(120, bL);
          d[j] = clamp(Math.round(r * gain), 0, 255);
          d[j + 1] = clamp(Math.round(g * gain), 0, 255);
          d[j + 2] = clamp(Math.round(b * gain), 0, 255);
        } else {
          const highCut = Math.max(lowCut + 30, bL * 0.62);
          const t = clamp((drop - lowCut) / (highCut - lowCut), 0, 1);
          const v = Math.round(255 * (1 - Math.pow(t, 0.92)));
          d[j] = d[j + 1] = d[j + 2] = v;
        }
      }
    }

    ctx.putImageData(image,0,0);
    return out;
  }

  function redClusters(w,h,d,weak=false) {
    const mask=new Uint8Array(w*h), queue=new Uint32Array(w*h);
    const red=new Uint8Array(w*h);
    const bg=weak ? localPaperBg(d,w,h,28) : null;
    for(let y=0,i=0;y<h;y++) for(let x=0;x<w;x++,i++){
      const j=i*4, r=d[j],g=d[j+1],b=d[j+2];
      if(!weak) {
        if(r>78 && pigment(r,g,b)>40) red[i]=1;
      } else {
        const ti=Math.floor(y/bg.cell)*bg.cols+Math.floor(x/bg.cell);
        const bL=bg.bgL[ti];
        if(bL<90) continue;
        const dr=bg.bgR[ti]-r, dg=bg.bgG[ti]-g, db=bg.bgB[ti]-b;
        const redAbs=Math.min(dg,db)-dr;
        const drop=bL-luma(r,g,b);
        if((r>84 && r-g>1 && r-b>2) ||
            (drop>12 && redAbs>=4 && r-g>=3 && r-b>=3)) red[i]=1;
      }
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
          const ny=y+dy, nx=x+dx;
          if(ny<0||ny>=h||nx<0||nx>=w) continue;
          const n=ny*w+nx;
          if(mask[n]){mask[n]=0;queue[end++]=n;}
        }
      }
      const cw=x1-x0+1,ch=y1-y0+1, density=end/(cw*ch);
      if(y0<h*.15 || x0<w*.015 || x1>w*.985) continue;
      if(end<13 || Math.min(cw,ch)<8 || cw>w*.19 || ch>h*.13 || density>.77 || density<.035) continue;
      const hist = new Uint32Array(8), diagonals=[0,0];
      let center=0, sumX=0,sumY=0,sumXY=0,x2=0,y2=0;
      for(let k=0;k<end;k++){
        const xx=((queue[k]%w-x0)/Math.max(1,cw-1)-.5)*2;
        const yy=((Math.floor(queue[k]/w)-y0)/Math.max(1,ch-1)-.5)*2;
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
      const denom=Math.sqrt(Math.max(1e-6,(x2-sumX*sumX/end)*(y2-sumY*sumY/end)));
      const corr = (sumXY-sumX*sumY/end)/denom;
      if(large && cw/ch>=.58 && cw/ch<=1.8 && center/end>.055 && diagonalSupport>=end*.062 &&
          Math.min(...diagonals)>end*.19 && diagonals[0]+diagonals[1]>=end*.61){
        kind='cross';confidence=weak?.76:.87;reason='识别到疑似红叉（两条交叉笔画）';
      } else if(large && cw/ch>=.52 && cw/ch<=2.5 && center/end<.085 &&
          Array.from(hist).filter(v=>v>=end*.034).length>=7) {
        let neutral=0;
        for(let y=y0+Math.floor(ch/3);y<y0+Math.ceil(ch*2/3);y++)
          for(let x=x0+Math.floor(cw/3);x<x0+Math.ceil(cw*2/3);x++){
            const j=(y*w+x)*4;
            if(luma(d[j],d[j+1],d[j+2])<158&&Math.abs(d[j]-d[j+1])<14)neutral++;
          }
        if(x0>w*.15 && neutral<Math.max(3,cw*ch*.009))continue;
        kind='circle';confidence=weak?.56:.64;reason='识别到疑似红圈（可能是圈出错误步骤）';
      } else if(weak && ch>=8 && cw>=Math.max(13,w*.016) && cw<w*.06 &&
          ch<h*.068 && cw/ch>.85 && cw/ch<3.8 && corr>.90) {
        kind='slash';confidence=.54;reason='识别到疑似红笔斜杠（可能是划去错误答案）';
      } else continue; // Skip ticks and unreadable scores.
      out.push({x:x0,y:y0,w:cw,h:ch,kind,confidence,reason});
    }
    return out;
  }

  function splitColumn({w,h,d}) {
    // Detect a central gutter so candidate boxes stay inside their own column.
    const proj=new Uint32Array(w);
    const l=new Uint8Array(w*h);
    for(let i=0;i<l.length;i++)l[i]=luma(d[i*4],d[i*4+1],d[i*4+2]);
    for(let y=Math.max(3,Math.floor(h*.16));y<h*.94;y++)for(let x=Math.max(3,Math.floor(w*.04));x<w-Math.max(3,Math.floor(w*.04));x++){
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
    const weak=redClusters(w,h,d,true);
    const marks=strong.concat(weak.filter(a=>!strong.some(b=>Math.abs(a.x-b.x)<14&&Math.abs(a.y-b.y)<14)));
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
    const bg=localPaperBg(d,w,h,32);
    const values=new Uint8Array(w*h), mask=new Uint8Array(w*h), drops=new Uint8Array(w*h);
    for(let i=0,j=0;i<values.length;i++,j+=4)values[i]=luma(d[j],d[j+1],d[j+2]);
    for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
      const i=y*w+x,j=i*4,v=values[i],r=d[j],g=d[j+1],b=d[j+2];
      const ti=Math.floor(y/bg.cell)*bg.cols+Math.floor(x/bg.cell);
      const paper=bg.bgL[ti];
      if(paper<90) continue; // ignore dark desk margins outside the exam paper
      const dr=bg.bgR[ti]-r, dg=bg.bgG[ti]-g, db=bg.bgB[ti]-b;
      const redExcess=Math.min(dg,db)-dr;
      if(redExcess>=8 && r-g>=6) continue; // exclude red pen grading marks
      const dp=paper-v;
      if(v<198 && dp>Math.max(20,paper*.13) && Math.max(r,g,b)-Math.min(r,g,b)<47){
        mask[i]=1;
        drops[i]=clamp(dp,0,255);
      }
    }
    return {mask,drops};
  }

  function extractPrintCCs(mask, drops, w, h) {
    const seen=new Uint8Array(w*h), q=new Int32Array(w*h), ccs=[];
    for(let i=0;i<w*h;i++){
      if(!mask[i]||seen[i])continue;
      let head=0,tail=1;q[0]=i;seen[i]=1;
      let x0=w,x1=-1,y0=h,y1=-1,maxDrop=0;
      while(head<tail){
        const k=q[head++],x=k%w,y=(k/w)|0;
        if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
        if(drops[k]>maxDrop)maxDrop=drops[k];
        if(x>0&&mask[k-1]&&!seen[k-1]){seen[k-1]=1;q[tail++]=k-1;}
        if(x+1<w&&mask[k+1]&&!seen[k+1]){seen[k+1]=1;q[tail++]=k+1;}
        if(y>0&&mask[k-w]&&!seen[k-w]){seen[k-w]=1;q[tail++]=k-w;}
        if(y+1<h&&mask[k+w]&&!seen[k+w]){seen[k+w]=1;q[tail++]=k+w;}
      }
      const cw=x1-x0+1,ch=y1-y0+1;
      if(tail<3||cw>w*.45||ch>h*.45)continue;
      ccs.push({x0,y0,x1,y1,w:cw,h:ch,area:tail,fill:tail/(cw*ch),maxDrop,cy:(y0+y1)/2});
    }
    return ccs;
  }

  function laneRows(mask,w,h,a,b,yStart=2) {
    const width=b-a, gray=new Uint32Array(h), min=new Uint32Array(h).fill(b), max=new Int32Array(h).fill(-1);
    let ink=0;
    const margin=Math.max(2,Math.round(width*.018));
    for(let y=Math.max(2,yStart);y<h-2;y++){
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
    const sm=sample(canvas,920),{w,h}=sm,{mask,drops}=paperMask(sm);
    let gutter=requested==='one'?null:splitColumn(sm);
    if(requested==='two' && gutter==null)gutter=Math.floor(w/2);
    // On two-column exams, find full-page header rows that bridge across the center gutter near the top.
    let headerY=2;
    if(gutter!=null){
      const bandL=Math.max(2,gutter-Math.round(w*.045)), bandR=Math.min(w-2,gutter+Math.round(w*.045));
      const bridge=new Uint32Array(Math.floor(h*.20));
      for(let y=2;y<bridge.length;y++){
        for(let x=bandL;x<=bandR;x++) if(mask[y*w+x]) bridge[y]++;
      }
      const bGroups=bands(bridge,2,4).filter(b=>b.end-b.start>=2);
      if(bGroups.length){
        const lastH=bGroups[bGroups.length-1].end;
        headerY=Math.min(Math.floor(h*.195), lastH+Math.max(6,Math.round(h*.018)));
      }
    }
    let lanes;
    if(gutter!=null){
      lanes=[laneRows(mask,w,h,0,gutter,headerY),laneRows(mask,w,h,gutter,w,headerY)];
      const enough=lanes.every(lane=>lane.lines.filter(row=>row.x1-row.x0>(lane.b-lane.a)*.17).length>=2);
      if(requested!=='two' && !enough){
        gutter=null;
        headerY=2;
      }
    }
    if(gutter==null)lanes=[laneRows(mask,w,h,0,w,2)];
    const ccs=extractPrintCCs(mask,drops,w,h);
    const xTo = v=>clamp(Math.round(v*sm.sx),0,canvas.width);
    const yTo = v=>clamp(Math.round(v*sm.sy),0,canvas.height);
    return {lanes,mode:gutter==null?'one':'two',gutter:gutter==null?null:xTo(gutter),
      headerY,ccs,width:w,height:h,xTo,yTo,canvas};
  }

  // When handwriting fills the whitespace between questions, visualBlocks yields one tall merged block.
  // Split merged blocks along crisp left-margin printed question-start rows (preserving dense text blocks).
  function splitMergedBlock(block, lane, layout) {
    const { height: h, ccs } = layout, { a, b } = lane, width = b - a;
    const laneCCs = ccs.filter(c => c.x0 >= a + width * .04 && c.x1 <= b - width * .02 &&
      c.y0 >= block.start - 2 && c.y1 <= block.end + 2);
    if (laneCCs.length < 18) return [block];
    const maxPrintH = Math.min(24, Math.max(12, Math.round(h * 0.036)));
    const compact = laneCCs.filter(c => c.h >= 4 && c.h <= maxPrintH && c.w >= 1 && c.w <= c.h * 2.3 && c.maxDrop >= 34);
    if (compact.length < 16) return [block];
    const Hp = clamp(median(compact.map(c => c.h)), 5, 22);
    const blockH = block.end - block.start + 1;
    if (blockH < Math.max(h * 0.25, Hp * 11)) return [block];

    // Identify compact printed horizontal rows using print-sized CCs only (ignoring tall handwriting strokes).
    const rowW = new Uint32Array(h);
    for (const c of compact) {
      if (c.h > Hp * 1.6) continue;
      for (let y = c.y0; y <= c.y1; y++) rowW[y] += Math.min(c.w, Math.ceil(Hp * 1.4));
    }
    const pBands = bands(rowW, Math.max(8, Math.round(width * 0.02)), 2);
    const pRows = [];
    for (const pb of pBands) {
      if (pb.end < block.start || pb.start > block.end) continue;
      const members = compact.filter(c => c.h <= Hp * 1.6 && c.cy >= pb.start - 2 && c.cy <= pb.end + 2)
        .sort((p, q) => p.x0 - q.x0);
      if (members.length < 3) continue;
      const bandLarge = laneCCs.filter(c => c.h > Hp * 1.75 && c.fill < 0.45 && c.y1 >= pb.start && c.y0 <= pb.end);
      const printArea = members.reduce((s, m) => s + m.area, 0);
      const bigArea = bandLarge.reduce((s, m) => s + m.area, 0);
      if (bigArea > printArea * 1.6 && members.length < 10) continue;
      let leftIdx = 0;
      while (leftIdx + 1 < members.length && members[leftIdx + 1].x0 - members[leftIdx].x1 > Hp * 5) leftIdx++;
      const x0 = members[leftIdx].x0;
      const x1 = Math.max(...members.map(m => m.x1));
      const medH = median(members.map(m => m.h));
      const avgDrop = members.reduce((s, m) => s + m.maxDrop, 0) / members.length;
      if (x1 - x0 < Hp * 2.5 || avgDrop < 45) continue;
      pRows.push({ y0: pb.start, y1: Math.min(pb.end, pb.start + Math.ceil(Hp * 1.8)), rawEnd: pb.end, x0, x1, count: members.length, medH, avgDrop });
    }
    if (pRows.length < 2) return [block];

    // Find column left margin line M(y) = m0 + slope * y from the leftmost 45% of printed rows.
    const sortedByX = [...pRows].sort((p, q) => p.x0 - q.x0);
    const leftRef = sortedByX.slice(0, Math.max(2, Math.ceil(pRows.length * 0.45)));
    let m0 = median(leftRef.map(r => r.x0)), slope = 0;
    if (leftRef.length >= 3) {
      const byY = [...leftRef].sort((p, q) => p.y0 - q.y0);
      const topR = byY[0], botR = byY[byY.length - 1];
      if (botR.y0 - topR.y0 > h * 0.25) {
        const sEst = (botR.x0 - topR.x0) / (botR.y0 - topR.y0);
        if (Math.abs(sEst) <= 0.085) {
          slope = sEst;
          m0 = median(byY.map(r => r.x0 - slope * r.y0));
        }
      }
    }
    const marginAt = y => m0 + slope * y;
    const tol = Math.max(8, Hp * 1.15);

    // Select left-margin question-start anchors.
    const anchors = [];
    for (const r of pRows) {
      const dx = r.x0 - marginAt(r.y0);
      if (dx < -Hp * 2.5 || dx > tol) continue;
      if (r.y0 < h * 0.20 && r.x0 > a + width * 0.45) continue;
      if (!anchors.length && r.x1 - r.x0 < width * 0.22 && r.count <= 6 && r.y0 < h * 0.28) continue;
      const prev = anchors[anchors.length - 1];
      if (prev && r.y0 - prev.y0 < Math.max(Hp * 3.0, h * 0.055)) continue;
      anchors.push(r);
    }
    if (anchors.length < 2) return [block];

    const gaps = anchors.slice(1).map((a2, i) => a2.y0 - anchors[i].y1);
    if (median(gaps) < Hp * 2.5) return [block];

    const pad = Math.max(3, Math.round(Hp * 0.5));
    return anchors.map((anc, i) => {
      const next = anchors[i + 1];
      const start = Math.max(block.start, anc.y0 - pad);
      const end = next ? Math.max(anc.y1 + pad, next.y0 - pad - 2) : block.end;
      return { start, end, left: anc.x0, right: Math.max(anc.x1, block.right), baseline: anc.y0 };
    });
  }

  function visualBlocks(lane, layout) {
    const {height:h,xTo,yTo,ccs}=layout, {a,b,lines,ink}=lane, width=b-a;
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
      const g0CCs = ccs ? ccs.filter(c => c.x0 >= a && c.x1 <= b && c.y0 >= title.start - 2 && c.y1 <= title.end + 2) : [];
      const g0Left = g0CCs.length ? [...g0CCs].sort((p,q)=>p.x0-q.x0)[Math.floor(g0CCs.length*.15)].x0 : title.left;
      const rightMeta=layout.mode==='two' && a>0 && title.start<h*.22 && g0Left>a+width*.38;
      if((title.start<h*.145 && (centred||spanning)) || rightMeta)groups.shift();
    }
    // Split any giant handwriting-merged blocks into individual questions using print-row anchors.
    const refined = groups.flatMap(g => splitMergedBlock(g, lane, layout));
    // Re-attach leading pure-handwriting rows (e.g. working below previous question) to the previous block,
    // and absorb a trailing pure-handwriting block at the bottom of a column into the last question.
    if (refined.length > 1 && ccs?.length) {
      const laneSmall = ccs.filter(c => c.x0 >= a + width * .04 && c.x1 <= b - width * .02 && c.h >= 4 && c.h <= Math.max(15, size * 1.4));
      const HpLane = clamp(laneSmall.length >= 8 ? median(laneSmall.map(c => c.h)) : size, 5, 18);
      for (let idx = 1; idx < refined.length; idx++) {
        const cur = refined[idx], prev = refined[idx - 1];
        if (cur.end - cur.start < HpLane * 8) continue;
        // Find crisp printed line peaks inside cur using cy-center clustering (immune to adjacent handwriting)
        const curCCs = ccs.filter(c => c.x0 >= a + width * .04 && c.x1 <= b - width * .02 && c.y0 >= cur.start - 2 && c.y1 <= cur.end + 2);
        const curCompact = curCCs.filter(c => c.h >= 4 && c.h <= HpLane * 1.5 && c.w <= HpLane * 1.8 && c.maxDrop >= 40);
        const cyHist = new Uint16Array(h);
        for (const c of curCompact) {
          const yA = Math.max(cur.start, Math.round(c.cy) - 3), yB = Math.min(cur.end, Math.round(c.cy) + 3);
          for (let y = yA; y <= yB; y++) cyHist[y]++;
        }
        let firstPrintY = -1;
        for (let y = cur.start; y <= cur.end; y++) {
          if (cyHist[y] < 10) continue;
          const mem = curCompact.filter(c => Math.abs(c.cy - y) <= 4).sort((p, q) => p.x0 - q.x0);
          if (mem.length >= 10 && mem[0].x0 <= a + width * .25 && (mem[mem.length - 1].x1 - mem[0].x0) >= width * .35) {
            firstPrintY = Math.min(...mem.map(m => m.y0));
            break;
          }
        }
        if (firstPrintY > 0 && firstPrintY - cur.start >= HpLane * 3.5) {
          const splitY = Math.max(prev.end + 2, firstPrintY - Math.round(HpLane * 0.6));
          prev.end = splitY - 2;
          cur.start = splitY;
        }
      }
      // Check if trailing block at bottom of column is pure handwriting without a crisp left-margin print row
      const last = refined[refined.length - 1];
      const prev = refined[refined.length - 2];
      const lastCCs = ccs.filter(c => c.x0 >= a + width * .04 && c.x1 <= b - width * .02 &&
        c.y0 >= last.start - 2 && c.y1 <= last.end + 2);
      const smallLeft = lastCCs.filter(c => c.h >= 4 && c.h <= HpLane * 1.5 && c.x0 < a + width * .32 && c.maxDrop >= 40).length;
      const bigN = lastCCs.filter(c => c.h > HpLane * 1.75 && c.fill < 0.45).length;
      if (last.start > h * 0.80 && bigN >= 2 && smallLeft <= 2) {
        prev.end = last.end;
        refined.pop();
      }
    }
    if(refined.length>1){
      const last=refined[refined.length-1];
      if(last.start>h*.935&&last.right-last.left<width*.135 && (last.left+last.right)/2>a+width*.35 &&
          (last.left+last.right)/2<a+width*.65)refined.pop();
    }
    return refined.map((q,i)=>{
      const prev=refined[i-1],next=refined[i+1];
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
