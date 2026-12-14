/* One static page. Raw papers live in memory only; the database contains confirmed crops. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const db = window.MistakeStore;
  const tools = window.MistakeImage;
  const math = window.MistakeMath;
  const element = (name, text, cls) => {
    const node = document.createElement(name);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const button = (title, action, cls) => {
    const b = element('button', title, cls);
    b.onclick = action;
    return b;
  };
  let timer, busy = false;
  function notify(message, duration = 4000, error = false) {
    clearTimeout(timer);
    $('status').hidden = !message;
    $('status').classList.toggle('error', error);
    $('status').textContent = message;
    if (duration) timer = setTimeout(() => { $('status').hidden = true; }, duration);
  }
  const progress = text => notify(text, 0);
  const warn = message => notify(message, 6600, true);
  async function run(work) {
    if (busy) return;
    busy = true;
    const targets = document.querySelectorAll('main,header');
    targets.forEach(node => { node.inert = true; });
    progress('处理中…');
    try {
      const message = await work();
      notify(message);
    } catch (error) {
      warn(error.message || '无法完成操作，请重试。');
    } finally {
      targets.forEach(node => { node.inert = false; });
      busy = false;
    }
  }

  // Encode the deployed path (including the project directory), not search/hash or file data.
  function phoneEntry() {
    const url = new URL(location.href);
    if (url.searchParams.has('capture')) {
      $('qrBox').hidden = true;
      $('camera').classList.add('primary');
      $('camera').textContent = '拍摄第 1 页';
      $('upload').classList.remove('primary');
      $('upload').textContent = '相册或文件';
      $('camera').parentElement.prepend($('camera'));
      return;
    }
    if (!/^https?:$/.test(url.protocol) || ['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
      $('qrBox').hidden = true;
      return;
    }
    url.search = '?capture=1';
    url.hash = url.username = url.password = '';
    $('phoneLink').href = url.href;
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(url.href);
      qr.make();
      const n = qr.getModuleCount(), scale = 6;
      const canvas = $('qr');
      canvas.width = canvas.height = (n + 8) * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#111';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + 4) * scale, (r + 4) * scale, scale, scale);
      }
    } catch {
      $('qr').hidden = true;
      $('qrBox').querySelector('h2').textContent = '复制链接到手机';
    }
  }

  let rows = [], selection = [], removed = null, view = 'intake';
  let pages = [], index = 0, edit = null, draft = null, dirty = false;
  let urls = [];
  const current = () => pages[index];
  const autoClean = Object.freeze({red:true, blue:true, pencil:true});
  const cleanup = () => Object.fromEntries(Object.keys(autoClean).map(id => [id, $(id).checked]));
  const release = canvas => { if (canvas) canvas.width = canvas.height = 0; };
  const isUnread = r => !r.saved;
  const ready = r => !r.saved && r.verdict === 'wrong';
  const selected = () => pages.flatMap((page, n) => page.regions.filter(r => r.checked && ready(r))
    .map(region => ({page, n, region})));
  const geom = ({x,y,w,h}) => ({x,y,w,h});
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  const sourceName = name => name.replace(/\.[^.]+$/, '').slice(0,240);
  const labelOf = (page,r) => r.edits?.fields.questionNumber || r.number || String(page.regions.indexOf(r)+1);
  let sourceDefault = '';
  function installRegions(page, result) {
    const added = (result?.questions ?? []).slice(0,64);
    const kept = page.regions?.filter(r => r.saved) || [];
    function duplicates(a,b) {
      const both = Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)) *
        Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
      return both / (a.w*a.h + b.w*b.h - both) >= .82;
    }
    page.regions = [...kept, ...added.filter(r =>
      !kept.some(k => duplicates(k,r))).map(r => ({...r, verdict:'pending'}))];
    page.note = result?.warnings?.join(' ') || '';
  }
  function scan(page, mode = 'auto') {
    page.gutter = tools.findGutter?.(page.canvas) || null;
    const result = tools.suggestQuestionRegions(page.canvas, {mode});
    if (result.mode === 'two' && result.gutter) page.gutter = result.gutter;
    installRegions(page,result);
  }
  function beginSegment(refine = false) {
    const page = current();
    if (!page || busy) return;
    if ((dirty || page.regions.some(r => !r.saved && (r.edits || r.source === 'manual' || r.verdict !== 'pending'))) &&
        !confirm('重新分题将替换本页未入库的题框及其编辑，继续吗？')) return;
    run(async () => {
      const mode = $('segmentMode').value;
      const result = refine ? await tools.segmentPaper(page.canvas, progress, {mode}) : null;
      if (refine && !result?.questions?.some(q => q.source === 'ocr') && page.regions.length) {
        page.note = result?.warnings?.join(' ') || '没有读到可靠题号，现有题框与修改不变。';
        updateSegmentStatus();
        return '没有读到可用题号，已保留当前题框与编辑';
      }
      clearDraft();
      page.active = null;
      if (refine) {
        if (result.mode === 'two' && result.gutter) page.gutter = result.gutter;
        installRegions(page,result);
      } else scan(page,mode);
      openPage(index);
      return page.regions.length ? '已更新题框，请逐题核对边界。' : '未能分题，可以手动画框。';
    });
  }
  function picture(blob, alt) {
    const img = element('img');
    img.alt = alt;
    img.src = URL.createObjectURL(blob);
    urls.push(img.src);
    return img;
  }
  function freeImages() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
  }
  function counts() {
    $('total').textContent = rows.length;
    $('count').textContent = selection.length;
    $('none').disabled = $('exportSome').disabled = !selection.length;
    $('export').disabled = !rows.length;
  }
  async function refresh() {
    rows = await db.list();
    const ids = new Set(rows.map(r => r.id));
    selection = selection.filter(id => ids.has(id));
    counts();
    filterOptions();
    if (view === 'bank') cards();
  }
  function show(next, internal = false) {
    if (busy && !internal) return;
    if (!busy) notify('');
    if (edit && next !== 'intake') {
      if (!discardOK()) return;
      closeEdit();
    }
    freeImages();
    $('cards').replaceChildren();
    $('sheet').replaceChildren();
    view = next;
    for (const id of ['intake','bank','exam']) $(id).hidden = view !== id;
    for (const b of document.querySelectorAll('nav button')) {
      if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    if (view === 'bank') cards();
    if (view === 'exam') showSheet();
    window.scrollTo(0, 0);
  }

  function discardOK() {
    return !dirty || confirm('当前题的修改尚未保存，要放弃这些修改吗？');
  }
  function load(files) {
    if (busy || !files.length) return;
    if (pages.length >= 16) return warn('已达 16 页上限，结束本卷后可继续。');
    run(async () => {
      const next = await tools.loadFiles(files, progress, { maxPages: 16 - pages.length });
      if (!pages.length) $('source').value = sourceDefault = sourceName(next[0].name);
      for (let i = 0; i < next.length; i++) {
        progress('正在寻找疑似错题：' + (i+1) + ' / ' + next.length + ' 页');
        await new Promise(resolve => setTimeout(resolve, 0));
        release(next[i].originalCanvas); // quarter turns can be reversed without retaining a second full-size raster
        delete next[i].originalCanvas;
        scan(next[i]);
      }
      const first = pages.length;
      pages.push(...next);
      $('start').hidden = true;
      $('workspace').hidden = false;
      if (!draft) openPage(first);
      else { pageButtons(); updateBatch(); }
      const found = next.reduce((sum, page) => sum + page.regions.length, 0);
      return '已处理 ' + next.length + ' 页，分出 ' + found + ' 个题框（尚未判为错题）';
    });
  }
  function pageButtons() {
    $('pages').replaceChildren(...pages.map((p, n) => {
      const b = button('第 ' + (n + 1) + ' 页' + (p.saved ? ' · ' + p.saved + ' 题' : ''), () => {
        if (n !== index) { persistDraft(); openPage(n); }
      });
      b.setAttribute('aria-pressed', n === index);
      b.title = p.name;
      return b;
    }));
  }
  function clearDraft() {
    if (draft) for (const c of new Set([draft.working,draft.base,draft.original,draft.initial])) release(c);
    draft = null;
    dirty = false;
    $('draft').hidden = true;
    $('preview').replaceChildren();
    setOCRSelect(false);
    $('ocrReset').hidden = true;
    clearOCRReview();
    $('mathSample').replaceChildren();
    $('mathSample').hidden = true;
    $('mathPreview').setAttribute('aria-expanded','false');
    mark(null);
    $('tip').hidden = false;
    for (const id of ['questionNumber','tags','text','answer']) $(id).value = '';
    setEraser(false);
  }
  function fields() {
    const data = Object.fromEntries(['source','questionNumber','tags','text','answer'].map(id => [id,$(id).value.trim()]));
    data.pageNumber = $('pageNumber').valueAsNumber;
    return data;
  }
  function persistDraft() {
    if (dirty && draft?.rect && !draft.rect.saved) {
      draft.rect.edits = {fields:fields(), colors:cleanup(), strokes:draft.strokes};
      dirty = false;
    }
  }
  function openPage(n) {
    clearDraft();
    index = n;
    const page = current(), src = page.canvas;
    setAdd(false);
    pageButtons();
    if (!$('source').value || $('source').value === sourceDefault) {
      $('source').value = sourceDefault = sourceName(page.name);
    }
    const turn = page.manualAngle ?? page.orientation?.angle ?? 0;
    $('resetOrientation').hidden = !turn;
    $('orientation').textContent = (page.manualAngle != null ? '已手动调整方向。' :
      page.orientation?.applied ? '已自动转正（' + turn + '°），请核对。' :
        (page.orientation?.reason || '保留原方向，必要时手动旋转。')) +
      (page.gutter ? ' 双栏可由左到右竖排查看。' : '');
    updateSegmentStatus();
    const full = {x:0,y:0,w:src.width,h:src.height};
    $('regions').replaceChildren(button('整页作为一题', () => addRegion(full)));
    if (!page.regions.length) $('regions').prepend('未能确定题目边界，请画框。 ');
    rectFields(full);
    renderPaper(page);
    renderRegions();
    const first = page.regions.includes(page.active) && !page.active.saved ? page.active : page.regions.find(isUnread);
    if (first) choose(first,false);
  }
  function updateSegmentStatus() {
    const page = current();
    $('segmentStatus').textContent = page.regions.length + ' 个题框。' + (page.note ? ' ' + page.note : '');
  }
  function updateBatch() {
    const n = selected().length;
    $('batchAdd').disabled = !n;
    $('selectPage').disabled = !current()?.regions.some(ready);
    $('reviewJump').disabled = !current()?.regions.length && !n;
    $('candidates').hidden = !current()?.regions.length && !n;
    $('batchSummary').textContent = '已勾选 ' + n + ' 道错题（含其他页）。待确认和非错题不会入库。';
  }
  function thumbnail(page, region) {
    const c = element('canvas');
    const scale = Math.min(1, 240 / Math.max(region.w,region.h));
    c.width = Math.max(1,Math.round(region.w * scale));
    c.height = Math.max(1,Math.round(region.h * scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(page.canvas,region.x,region.y,region.w,region.h,0,0,c.width,c.height);
    const result = tools.cleanMarks(c, region.edits?.colors || autoClean);
    if (region.edits?.strokes.length) tools.erase(result, region.edits.strokes.map(s => ({
      size:s.size * scale, points:s.points.map(p=>({x:p.x*scale,y:p.y*scale}))
    })));
    release(c);
    return result;
  }
  function setVerdict(region, value) {
    if (!region || region.saved) return;
    region.verdict = value;
    if (value !== 'wrong') region.checked = false;
    if (draft?.rect === region) $('verdict').value = value;
    refreshReview();
  }
  function refreshReview() {
    for (const card of $('regionList').children) {
      const r = current().regions[+card.dataset.box];
      if (!r) continue;
      const [verdict,check] = [card.querySelector('select'),card.querySelector('input')];
      verdict.value = r.verdict;
      check.disabled = !ready(r);
      check.checked = !!r.checked && ready(r);
      card.dataset.status = r.saved ? 'saved' : r.verdict;
      card.dataset.active = draft?.rect === r;
    }
    $('deleteBox').disabled = $('editJump').disabled = !draft?.rect || !!draft.rect.saved;
    $('save').disabled = draft?.rect?.verdict === 'correct';
    updateBatch();
    renderFrames();
  }
  function renderRegions() {
    const page = current();
    const cards = page.regions.map((region, i) => {
      const box = element('div', null, 'region-card');
      box.dataset.box = i;
      const details = button('第 ' + labelOf(page,region) + ' 题框', () => choose(region));
      details.dataset.region = i;
      details.disabled = !!region.saved;
      const check = element('input'), verdict = element('select');
      check.type = 'checkbox';
      check.onchange = () => { region.checked = check.checked && ready(region); updateBatch(); };
      const label = element('label'), kind = element('label','人工判定');
      verdict.append(new Option('待确认','pending'),new Option('错题','wrong'),new Option('非错题','correct'));
      verdict.disabled = !!region.saved;
      verdict.onchange = () => setVerdict(region,verdict.value);
      kind.append(verdict);
      label.append(check, region.saved ? ' 已入库' : ' 加入批量');
      const evidence = region.marks?.map(m => m.reason || m.kind).filter(Boolean).join('；');
      const note = region.source === 'manual' ? '手动框选' :
        region.source === 'ocr' ? '按题号分题，仍请核对' : '按版面分题，仍请核对';
      box.append(details, thumbnail(page,region), element('p', note),
        element('p', evidence ? '批改线索：' + evidence : '未发现明确批改线索'), kind, label);
      return box;
    });
    for (const c of $('regionList').querySelectorAll('canvas')) release(c);
    $('regionList').replaceChildren(...cards);
    updateSegmentStatus();
    refreshReview();
  }
  function rotatePoint(x,y,w,h,angle) {
    return angle === 90 ? {x:h-y,y:x} : angle === 270 ? {x:y,y:w-x} : {x:w-x,y:h-y};
  }
  function rotate(angle) {
    const page = current();
    if (!page || busy) return;
    persistDraft();
    run(async () => {
      const from = page.canvas;
      page.canvas = tools.rotate(from,angle);
      const turn = ((angle % 360) + 360) % 360;
      for (const r of page.regions) {
        const corners = [rotatePoint(r.x,r.y,from.width,from.height,turn),
          rotatePoint(r.x+r.w,r.y+r.h,from.width,from.height,turn)];
        if (r.edits) for (const stroke of r.edits.strokes) {
          stroke.points = stroke.points.map(p => rotatePoint(p.x,p.y,r.w,r.h,turn));
        }
        Object.assign(r,{x:Math.min(corners[0].x,corners[1].x),y:Math.min(corners[0].y,corners[1].y),
          w:Math.abs(corners[0].x-corners[1].x),h:Math.abs(corners[0].y-corners[1].y)});
      }
      if (from !== page.canvas) release(from);
      page.manualAngle = ((page.manualAngle ?? page.orientation?.angle ?? 0) + angle + 360) % 360;
      delete page.manualGutter;
      delete page.stack;
      page.gutter = tools.findGutter?.(page.canvas) || null;
      openPage(index);
      return '已调整方向，现有题框和判断保留';
    });
  }
  function finish() {
    if (!confirm('结束本卷会清除未保存的题框和整卷预览，已入库的题目不受影响。继续吗？')) return;
    clearDraft();
    for (const page of pages) { release(page.canvas); release(page.originalCanvas); }
    pages = [];
    index = 0;
    parts.forEach(p => { if (p.owned) release(p.canvas); });
    parts = [];
    for (const id of ['paperImg','pages','regions','regionList']) $(id).replaceChildren();
    $('start').hidden = false;
    $('workspace').hidden = true;
    $('source').value = sourceDefault = '';
    window.scrollTo(0,0);
  }
  function rectFields(r) {
    for (const id of ['x','y','w','h']) $(id).value = r[id];
  }
  let parts = [];
  function renderPaper(page) {
    for (const part of parts) if (part.owned) release(part.canvas);
    const holder = $('paperImg'), src = page.canvas;
    holder.replaceChildren();
    parts = [];
    const landscape = src.width > src.height * 1.13;
    const stack = landscape && (page.stack ?? !!page.gutter);
    $('stackWidth').hidden = !landscape;
    $('stackWidth').textContent = stack ? '并排看原卷' : '竖排看左右栏';
    $('dividerLabel').hidden = !stack;
    $('divider').value = page.manualGutter ?? (page.gutter ? Math.round(page.gutter * 100 / src.width) : 50);
    const split = page.manualGutter ? Math.round(src.width * page.manualGutter / 100) :
      page.gutter ?? Math.round(src.width / 2);
    const boundaries = stack ? [0,split,src.width] : [0,src.width];
    for (let i = 1; i < boundaries.length; ++i) {
      const x = boundaries[i-1], w = boundaries[i] - x;
      const canvas = stack ? tools.crop(src,{x,y:0,w,h:src.height}) : src;
      const panel = element('div',null,'paper-panel'), mask = element('div',null,'rect');
      mask.hidden = true;
      if (stack) holder.append(element('strong', i === 1 ? '左栏' : '右栏', 'paper-title'));
      const frames=element('div',null,'frames');
      panel.append(canvas,frames,mask);
      holder.append(panel);
      parts.push({canvas, mask, frames, panel, x, w, owned:stack});
    }
    renderFrames();
  }
  function mark(r) {
    for (const {mask,x,w,canvas} of parts) {
      const left = r && Math.max(x,r.x), right = r && Math.min(x+w,r.x+r.w);
      mask.hidden = !r || !(right > left);
      if (mask.hidden) continue;
      Object.assign(mask.style, {
        left: (left-x) / w * 100 + '%', width: (right-left) / w * 100 + '%',
        top: r.y / canvas.height * 100 + '%', height: r.h / canvas.height * 100 + '%'
      });
    }
  }
  function validRect(r) {
    return [r.x,r.y,r.w,r.h].every(Number.isInteger) && r.w >= 4 && r.h >= 4 && r.x >= 0 && r.y >= 0 &&
      r.x+r.w <= current().canvas.width && r.y+r.h <= current().canvas.height;
  }
  function renderFrames() {
    const page = current();
    if (!page) return;
    for (const part of parts) {
      const frames = page.regions.flatMap((r,i) => {
        const left = Math.max(part.x,r.x), right = Math.min(part.x+part.w,r.x+r.w);
        if (left >= right) return [];
        const active = draft?.rect === r;
        const frame = element('div',null,'paper-frame' + (active ? ' selected' : ''));
        frame.dataset.box=i;
        frame.dataset.status=r.saved ? 'saved' : r.verdict;
        Object.assign(frame.style,{left:(left-part.x)/part.w*100+'%', width:(right-left)/part.w*100+'%',
          top:r.y/part.canvas.height*100+'%', height:r.h/part.canvas.height*100+'%'});
        frame.append(element('i',labelOf(page,r)));
        if (active && !r.saved) for (const handle of ['nw','ne','sw','se']) {
          if ((handle.endsWith('w') && left !== r.x) || (handle.endsWith('e') && right !== r.x+r.w)) continue;
          const target=element('span');
          target.dataset.handle=handle; frame.append(target);
        }
        return [frame];
      });
      part.frames.replaceChildren(...frames);
    }
  }
  function setAdd(on) {
    $('addBox').setAttribute('aria-pressed', on);
    $('addBox').textContent = on ? '取消新增题框' : '＋ 新增题框';
    $('stage').classList.toggle('adding',on);
  }
  function adjust() {
    const r = Object.fromEntries(['x','y','w','h'].map(id => [id,$(id).valueAsNumber]));
    if (draft?.rect && !draft.rect.saved) changeRegion(draft.rect,r);
    else addRegion(r);
  }
  function addRegion(r) {
    if (!validRect(r)) return warn('请在试卷内拖出可用的题框。');
    if (current().regions.length >= 80) return warn('本页最多保留 80 个题框，请先删除不需要的框。');
    const box = {...r, number:'', source:'manual', verdict:'pending', marks:[]};
    current().regions.push(box);
    setAdd(false);
    choose(box,false);
    renderRegions();
  }
  function changeRegion(existing,r) {
    if (!validRect(r)) { mark(null); return warn('请在试卷内调整，题框宽高至少 4 像素。'); }
    persistDraft();
    if (existing.edits) {
      for (const stroke of existing.edits.strokes) for (const p of stroke.points) {
        p.x += existing.x-r.x;
        p.y += existing.y-r.y;
      }
    }
    Object.assign(existing,r);
    choose(existing,false);
    renderRegions();
  }
  function dropRegion() {
    const r = draft?.rect;
    if (!r || r.saved || ((dirty || r.edits || r.verdict !== 'pending') &&
        !confirm('删除当前题框及未入库的编辑？'))) return;
    const page = current();
    page.regions = page.regions.filter(b => b !== r);
    page.active = null;
    clearDraft();
    renderRegions();
    const next = page.regions.find(isUnread);
    if (next) choose(next,false);
  }
  function choose(r, reveal = true) {
    if (!validRect(r) || r.saved) return;
    persistDraft();
    clearDraft();
    const page = current();
    page.active = r;
    rectFields(r);
    notify('');
    $('pageNumber').value = index + 1;
    $('questionNumber').value = r.number || '';
    $('verdictLabel').hidden = false;
    $('verdict').value = r.verdict;
    const src = tools.crop(page.canvas,r);
    startDraft(src,src,r,true);
    if (r.edits) {
      const f = r.edits.fields;
      for (const id in f) if (id !== 'source' || f[id]) $(id).value = f[id];
      for (const id in r.edits.colors) $(id).checked = r.edits.colors[id];
      draft.strokes = r.edits.strokes;
      paint();
    }
    refreshReview();
    if (reveal && matchMedia('(max-width: 790px)').matches) $('editor').scrollIntoView();
  }
  function startDraft(original, base, rect, automatic = false) {
    draft = {original, base, initial:base, rect, strokes: [], working: null};
    dirty = false;
    $('draft').hidden = false;
    $('save').disabled = rect?.verdict === 'correct';
    $('tip').hidden = true;
    for (const id of Object.keys(autoClean)) $(id).checked = automatic;
    for (const id of ['red','blue','pencil','revert','compare','erase','ocr','ocrMode','ocrBox']) $(id).disabled = !base;
    setEraser(false);
    paint();
  }
  function paint() {
    clearOCRReview();
    $('undo').disabled = !draft.strokes.length;
    if (!draft.base) return $('preview').replaceChildren();
    if (draft.working) draft.working.width = draft.working.height = 0;
    const clean = tools.cleanMarks(draft.base, cleanup());
    draft.working = tools.erase(clean, draft.strokes);
    setCompare(false);
  }
  function setCompare(on) {
    const canvas = on ? draft.original : draft.working;
    if (on) setEraser(false);
    $('preview').replaceChildren(canvas);
    $('compare').textContent = on ? '返回清理结果' : '对照原图';
    $('compare').setAttribute('aria-pressed',on);
    $('compareTip').hidden = !on;
    drawOCRBox(draft.ocrRect);
  }
  function clearOCRReview() {
    $('ocrReview').hidden = true;
    $('ocrCandidate').value = '';
    $('ocrReviewNote').textContent = '';
  }
  function setOCRSelect(on) {
    if (on) setEraser(false);
    $('preview').classList.toggle('ocr-selecting',on);
    $('ocrBox').setAttribute('aria-pressed',on);
    $('ocrBoxTip').hidden = !on;
  }
  function drawOCRBox(rect) {
    const preview=$('preview'), canvas=preview.querySelector('canvas');
    preview.querySelector('.ocr-outline')?.remove();
    if (!canvas||!rect) return;
    const box=element('div',null,'ocr-outline');
    box.setAttribute('aria-hidden','true');
    Object.assign(box.style,{ left:100*rect.x/canvas.width+'%', top:100*rect.y/canvas.height+'%',
      width:100*rect.w/canvas.width+'%', height:100*rect.h/canvas.height+'%' });
    preview.append(box);
  }
  function setEraser(on) {
    $('preview').classList.toggle('erasing', on);
    $('erase').setAttribute('aria-pressed', on);
    $('erase').textContent = on ? '结束擦除' : '手动擦除';
  }

  // Use a single captured pointer. Coordinates are derived from the rendered size,
  // not screen pixels: the same gesture works on a scaled photo and on a phone.
  function drawOn(id, getCanvas, start, move, end, cancel) {
    const target = $(id);
    let pointer, canvas, offset;
    const point = e => {
      const r = canvas.getBoundingClientRect();
      const coord = (value, size, max) => Math.max(0, Math.min(max, Math.round(value / size * max)));
      return {x:offset + coord(e.clientX-r.left, r.width, canvas.width), y:coord(e.clientY-r.top, r.height, canvas.height)};
    };
    target.onpointerdown = e => {
      if (busy || pointer != null || !e.isPrimary || e.button !== 0) return;
      const part = getCanvas(e);
      if (!part) return;
      canvas = part.canvas ?? part;
      offset = part.x ?? 0;
      pointer = e.pointerId;
      target.setPointerCapture(pointer);
      start(point(e),e);
    };
    target.onpointermove = e => { if (pointer === e.pointerId) move(point(e)); };
    target.onpointerup = e => {
      if (pointer !== e.pointerId) return;
      pointer = null;
      end(point(e));
    };
    target.onpointercancel = target.onlostpointercapture = e => {
      if (pointer !== e.pointerId) return;
      pointer = null;
      cancel();
    };
  }
  let first, stroke, gesture;
  const range = p => ({x:Math.min(first.x,p.x), y:Math.min(first.y,p.y),
    w:Math.abs(first.x-p.x), h:Math.abs(first.y-p.y)});
  function dragRect(p) {
    if (!gesture.box) return range(p);
    const r = gesture.rect, deltaX=p.x-first.x, deltaY=p.y-first.y;
    const {width,height} = current().canvas;
    const h = gesture.handle;
    if (!h) return {...r,x:clamp(r.x+deltaX,0,width-r.w),y:clamp(r.y+deltaY,0,height-r.h)};
    const left=h.endsWith('w') ? clamp(r.x+deltaX,0,r.x+r.w-4) : r.x;
    const right=h.endsWith('e') ? clamp(r.x+r.w+deltaX,r.x+4,width) : r.x+r.w;
    const top=h.startsWith('n') ? clamp(r.y+deltaY,0,r.y+r.h-4) : r.y;
    const bottom=h.startsWith('s') ? clamp(r.y+r.h+deltaY,r.y+4,height) : r.y+r.h;
    return {x:left,y:top,w:right-left,h:bottom-top};
  }
  drawOn('stage', e => {
    const frame=e.target.closest('.paper-frame');
    if (!frame && e.pointerType === 'touch' && !$('stage').classList.contains('adding')) return null;
    return parts.find(part => part.panel.contains(e.target));
  }, (p,e) => {
    first = p;
    const frame=e.target.closest('.paper-frame');
    const box=frame && !$('stage').classList.contains('adding') ? current().regions[+frame.dataset.box] : null;
    gesture={box,rect:box && geom(box),handle:e.target.dataset.handle};
  }, p => mark(dragRect(p)), p => {
    mark(null);
    const r = dragRect(p);
    if (gesture.box) {
      if (Math.abs(first.x-p.x)<3 && Math.abs(first.y-p.y)<3) choose(gesture.box,false);
      else changeRegion(gesture.box,r);
    } else if (r.w>=4 && r.h>=4) addRegion(r);
  }, () => mark(null));
  const addInk = point => {
    stroke.points.push(point);
    tools.erase(draft.working, [{size:stroke.size, points:stroke.points.slice(-2)}]);
  };
  let ocrStart;
  const ocrRange = p => ({x:Math.min(ocrStart.x,p.x),y:Math.min(ocrStart.y,p.y),
    w:Math.abs(ocrStart.x-p.x),h:Math.abs(ocrStart.y-p.y)});
  drawOn('preview', () => $('preview').classList.contains('ocr-selecting') ?
    $('preview').querySelector('canvas') : $('preview').classList.contains('erasing') && draft?.working, p => {
    if ($('preview').classList.contains('ocr-selecting')) { ocrStart = p; return; }
    clearOCRReview();
    stroke = {points:[], size: +$('brush').value * draft.working.width / draft.working.getBoundingClientRect().width};
    addInk(p);
  }, p => ocrStart ? drawOCRBox(ocrRange(p)) : addInk(p), p => {
    if (ocrStart) {
      const rect=ocrRange(p);
      ocrStart=null;
      if (rect.w>=8 && rect.h>=8) {
        draft.ocrRect=rect;
        $('ocrReset').hidden=false;
        clearOCRReview();
        setOCRSelect(false);
      }
      drawOCRBox(draft.ocrRect);
      return;
    }
    addInk(p);
    draft.strokes.push(stroke);
    dirty = true;
    $('undo').disabled = false;
  }, () => {
    if (ocrStart) { ocrStart=null; drawOCRBox(draft?.ocrRect); }
    else if(draft) paint();
  });

  const toBlob = canvas => new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('题图生成失败，请缩小选区。')), 'image/jpeg', .95);
  });
  async function decode(blob) {
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = element('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
  async function saveDraft() {
    if (!draft) return;
    const pageNumber = $('pageNumber').valueAsNumber;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 9999) throw Error('页码应为 1 至 9999 的整数。');
    const unchanged = !draft.strokes.length && !Object.values(cleanup()).some(Boolean);
    const original = edit?.row.original || edit?.row.image || (draft.original && await toBlob(draft.original));
    const record = {
      pageNumber, tags: $('tags').value.split(/[,，、\s]+/).filter(Boolean),
      original,
      image: unchanged ? (draft.base === draft.original ? original : edit.row.image) : await toBlob(draft.working)
    };
    for (const key of ['source','questionNumber','text','answer']) record[key] = $(key).value.trim();
    if (edit) record.id = edit.row.id;
    addRow(await db.save(record));
  }
  function addRow(saved) {
    rows = [saved, ...rows.filter(r => r.id !== saved.id)].sort((a,b) => b.createdAt-a.createdAt);
  }
  function markSaved(page, region) {
    region.saved = true;
    region.verdict = 'wrong';
    region.checked = false;
    delete region.edits;
    page.saved = (page.saved || 0) + 1;
  }
  function updateBank() {
    counts();
    filterOptions();
  }
  async function save() {
    if (!draft) return;
    if (draft.rect?.verdict === 'correct') throw Error('这题标为非错题。若要入库，请先修改判定。');
    await saveDraft();
    updateBank();
    if (edit) {
      closeEdit();
      show('bank', true);
      return '已保存修改';
    }
    markSaved(current(),draft.rect);
    clearDraft();
    renderRegions();
    pageButtons();
    if (matchMedia('(max-width: 790px)').matches) $('finder').scrollIntoView();
    return '已存入错题库，可继续框选下一题';
  }
  async function saveChecked() {
    persistDraft();
    const queue = selected(), source = $('source').value.trim();
    let saved = 0;
    try {
      for (const {page,n,region} of queue) {
        if (!ready(region)) continue;
        progress('正在存入第 ' + (saved+1) + ' 道错题…');
        const original = tools.crop(page.canvas,region), annotations = region.edits;
        let clean;
        try {
          clean = tools.cleanMarks(original,annotations?.colors || autoClean);
          if (annotations) tools.erase(clean,annotations.strokes);
          const f = annotations?.fields || {};
          addRow(await db.save({
            source: f.source || (source && source !== sourceDefault ? source : sourceName(page.name)),
            questionNumber: f.questionNumber ?? region.number ?? '',
            pageNumber: f.pageNumber ?? n+1,
            tags: (f.tags || '').split(/[,，、\s]+/).filter(Boolean),
            text: f.text ?? '', answer: f.answer ?? '',
            original: await toBlob(original), image: await toBlob(clean)
          }));
        } finally { release(original); release(clean); }
        if (draft?.rect === region) clearDraft();
        markSaved(page,region);
        saved++;
      }
      return '已入库 ' + saved + ' 道错题';
    } catch (error) {
      throw Error((saved ? '已入库 ' + saved + ' 道，其余仍可重试。' : '') + error.message);
    } finally {
      updateBank();
      pageButtons();
      renderRegions();
    }
  }
  function beginEdit(row) {
    persistDraft();
    run(async () => {
      const base = await decode(row.image);
      const original = row.original ? await decode(row.original) : base;
      edit = {row, source:$('source').value};
      clearDraft();
      show('intake', true);
      $('start').hidden = $('finder').hidden = $('addPages').hidden = true;
      $('workspace').hidden = $('cancelEdit').hidden = false;
      $('editTitle').textContent = '编辑错题';
      $('verdictLabel').hidden = true;
      $('save').textContent = '保存修改';
      for (const key of ['source','pageNumber','questionNumber','text','answer']) $(key).value = row[key];
      $('tags').value = row.tags.join('，');
      startDraft(original, base);
    });
  }
  function closeEdit() {
    clearDraft();
    $('source').value = edit.source;
    edit = null;
    $('finder').hidden = $('addPages').hidden = false;
    $('workspace').hidden = !pages.length;
    $('start').hidden = pages.length > 0;
    $('cancelEdit').hidden = true;
    $('editTitle').textContent = '清理与核对';
    $('verdictLabel').hidden = false;
    $('save').textContent = '确认错题并入库';
  }

  // The filtered result and the order of selected questions are independent.
  function filterOptions() {
    function update(id, title, values) {
      const select = $(id), previous = select.value;
      const items = [...new Set(values.filter(Boolean))].sort((a,b) => a.localeCompare(b,'zh'));
      select.replaceChildren(new Option(title, ''), ...items.map(v => new Option(v,v)));
      if (items.includes(previous)) select.value = previous;
    }
    update('origin', '所有试卷', rows.map(r => r.source));
    update('tag', '所有标签', rows.flatMap(r => r.tags));
  }
  function localDate(millis) {
    const t = new Date(millis), pad = n => String(n).padStart(2, '0');
    return [t.getFullYear(), pad(t.getMonth()+1), pad(t.getDate())].join('-');
  }
  function filtered() {
    const [query, origin, tag, from, until] = ['search','origin','tag','from','until'].map(id => $(id).value);
    return rows.filter(r => {
      const date = localDate(r.createdAt);
      return (!origin || r.source === origin) && (!tag || r.tags.includes(tag)) &&
        (!from || date >= from) && (!until || date <= until) &&
        [r.text, r.source, r.questionNumber, ...r.tags].join(' ').toLowerCase().includes(query.trim().toLowerCase());
    });
  }
  function deleteRow(row) {
    if (!confirm('从错题库删除这一题？')) return;
    run(async () => {
      if (!await db.remove(row.id)) return refresh();
      removed = {row, pos:selection.indexOf(row.id)};
      $('removed').hidden = false;
      await refresh();
      return '已删除，可在题库上方撤销';
    });
  }
  async function recover() {
    if (!removed) return;
    await db.save(removed.row);
    if (removed.pos >= 0) selection.splice(removed.pos, 0, removed.row.id);
    removed = null;
    $('removed').hidden = true;
    await refresh();
    return '已恢复';
  }
  function card(row) {
    const art = element('article', null, 'card box');
    const top = element('div', null, 'line spread');
    const check = element('input'), label = element('label');
    check.type = 'checkbox';
    check.checked = selection.includes(row.id);
    check.onchange = () => {
      if (check.checked) selection.push(row.id);
      else selection = selection.filter(id => id !== row.id);
      counts();
    };
    label.append(check, ' 加入组卷');
    top.append(label, element('p',localDate(row.createdAt)));
    const name = [row.source || '未命名试卷', '第 ' + row.pageNumber + ' 页', row.questionNumber].filter(Boolean).join(' · ');
    art.append(top, element('h3', name));
    if (row.image) {
      const img = picture(row.image, '错题图：' + name);
      img.loading = 'lazy';
      img.onclick = () => beginEdit(row);
      art.append(img);
    }
    if (row.text) art.append(element('p',row.text));
    if (row.tags.length) art.append(element('p','#' + row.tags.join('  #')));
    const actions = element('div', null, 'line');
    actions.append(button('查看 / 编辑', () => beginEdit(row)), button('删除', () => deleteRow(row), 'delete'));
    art.append(actions);
    return art;
  }
  let shown = 0;
  function cards(more = false) {
    const result = filtered();
    if (!more) {
      shown = 0;
      freeImages();
      $('cards').replaceChildren();
    }
    $('found').textContent = '找到 ' + result.length + ' 题';
    $('all').disabled = !result.length;
    if (!rows.length) $('cards').append(button('还没有错题，去录入 →', () => show('intake')));
    else if (!result.length) $('cards').append(element('p',
      $('until').value && $('from').value > $('until').value ? '截止日期不能早于开始日期。' : '没有匹配的题目，试试重置筛选。'));
    const batch = result.slice(shown, shown+24);
    $('cards').append(...batch.map(card));
    shown += batch.length;
    $('more').hidden = shown >= result.length;
  }
  async function backup(part) {
    const blob = await db.exportBackup(part ? picked() : undefined);
    const a = element('a');
    a.download = '错题备份-' + localDate(Date.now()) + '.json';
    a.href = URL.createObjectURL(blob);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return '已生成备份，请妥善保存下载文件';
  }
  async function restore(file) {
    const result = await db.importBackup(file);
    await refresh();
    return '导入 ' + result.added + ' 题，跳过 ' + result.skipped + ' 题';
  }
  function picked() {
    const lookup = new Map(rows.map(r => [r.id, r]));
    return selection.map(id => lookup.get(id)).filter(Boolean);
  }
  function move(n, delta) {
    const [id] = selection.splice(n,1);
    if (delta) selection.splice(n + delta, 0, id);
    counts();
    compose();
  }
  function mathText(node,text) {
    if (math) return math.render(node,text);
    node.textContent = text;
    return {};
  }
  function paperNeedsMath() {
    return !!math && picked().some(row =>
      (($('useText').checked || !row.image) && math.hasMath(row.text)) ||
      ($('solutions').checked && math.hasMath(row.answer)));
  }
  let paperRevision = 0;
  async function showSheet() {
    const revision = ++paperRevision;
    compose();
    if (paperNeedsMath() && await math.load() && view === 'exam' && revision === paperRevision) compose();
  }
  function updateMathPreview() {
    if ($('mathSample').hidden) return;
    const areas = ['text','answer'].map(id => {
      const block = element('div'); mathText(block,$(id).value || '未填写'); return block;
    });
    $('mathSample').replaceChildren(element('strong','题干'),areas[0],element('strong','答案'),areas[1]);
  }
  function compose() {
    freeImages();
    const sheet = $('sheet'), records = picked();
    sheet.replaceChildren();
    $('print').disabled = !records.length;
    $('shuffle').disabled = records.length < 2;
    if (!records.length) {
      sheet.append(element('p', '还没有选题。请到错题库勾选要练习的题目。'));
      return;
    }
    sheet.style.setProperty('--space', $('space').value + 'mm');
    sheet.append(element('h2', $('examTitle').value.trim() || '数学错题重练'),
      element('div', '姓名：____________　日期：____________　共 ' + records.length + ' 题', 'identity'));
    const keys = element('section', null, 'keys');
    keys.append(element('h3','参考答案'));
    records.forEach((row, i) => {
      const question = element('article', null, 'question');
      const prompt = element('div', null, 'prompt');
      const useText = ($('useText').checked && row.text.trim()) || !row.image;
      const state = useText ? mathText(prompt,row.text) : {};
      if (row.image && (!useText || state.invalid > 0 || state.unavailable > 0)) {
        prompt.replaceChildren(picture(row.image, '第 ' + (i+1) + ' 题'));
      }
      const order = element('div', null, 'line');
      for (const [name, delta] of [['↑',-1],['↓',1],['移出',0]]) {
        const b = button(name, () => move(i, delta));
        b.setAttribute('aria-label', (delta === 0 ? '移出' : delta < 0 ? '上移' : '下移') + '第 ' + (i+1) + ' 题');
        b.disabled = i+delta < 0 || i+delta >= records.length;
        order.append(b);
      }
      question.append(element('strong', (i+1)+'.'), prompt, order);
      sheet.append(question);
      if ($('solutions').checked) {
        const answer = element('div');
        mathText(answer,(i+1) + '. ' + (row.answer.trim() || '未填写'));
        keys.append(answer);
      }
    });
    if ($('solutions').checked) sheet.append(keys);
  }
  function shuffle() {
    for (let i = selection.length-1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i+1));
      [selection[i],selection[j]] = [selection[j],selection[i]];
    }
    compose();
  }
  async function printSheet() {
    if (paperNeedsMath()) { await math.load(); compose(); }
    const images = [...$('sheet').querySelectorAll('img')];
    try { await Promise.all(images.map(img => img.decode())); }
    catch { throw Error('有题图加载失败，请返回题库核对后再打印。'); }
    await document.fonts?.ready;
    window.print();
  }
  for (const b of document.querySelectorAll('[data-pick]')) b.onclick = () => $(b.dataset.pick).click();
  for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => show(b.dataset.view);
  for (const id of ['files','photo','restore']) $(id).onchange = e => {
    const files = Array.from(e.target.files);
    e.target.value = '';
    if (!files.length) return;
    if (id === 'restore') run(() => restore(files[0]));
    else load(files);
  };
  for (const type of ['dragover','drop']) document.addEventListener(type, e => {
    if (e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  $('drop').ondragover = e => {
    e.preventDefault();
    $('drop').classList.add('dragging');
  };
  $('drop').ondragleave = () => $('drop').classList.remove('dragging');
  $('drop').ondrop = e => {
    e.preventDefault();
    $('drop').classList.remove('dragging');
    load(e.dataTransfer.files);
  };
  $('finish').onclick = finish;
  $('apply').onclick = adjust;
  $('segment').onclick = () => beginSegment();
  $('refine').onclick = () => beginSegment(true);
  $('addBox').onclick = () => setAdd($('addBox').getAttribute('aria-pressed') !== 'true');
  $('deleteBox').onclick = dropRegion;
  $('editJump').onclick = () => $('editor').scrollIntoView();
  $('reviewJump').onclick = () => $('candidates').scrollIntoView();
  $('verdict').onchange = () => setVerdict(draft?.rect,$('verdict').value);
  $('editor').oninput = e => {
    if (draft && !['brush','ocrMode','verdict','ocrCandidate'].includes(e.target.id)) dirty = true;
    if (['text','answer'].includes(e.target.id)) updateMathPreview();
  };
  $('mathPreview').onclick = async () => {
    $('mathSample').hidden = !$('mathSample').hidden;
    $('mathPreview').setAttribute('aria-expanded',!$('mathSample').hidden);
    if ($('mathSample').hidden) return;
    updateMathPreview();
    if (math && ['text','answer'].some(id => math.hasMath($(id).value))) {
      await math.load();
      updateMathPreview();
    }
  };
  $('red').onchange = $('blue').onchange = $('pencil').onchange = paint;
  $('rotateLeft').onclick = () => rotate(-90);
  $('rotateRight').onclick = () => rotate(90);
  $('resetOrientation').onclick = () => rotate(-(current().manualAngle ?? current().orientation?.angle ?? 0));
  $('stackWidth').onclick = () => {
    current().stack = !(current().stack ?? !!current().gutter);
    renderPaper(current());
  };
  $('divider').onchange = () => {
    current().manualGutter = $('divider').valueAsNumber;
    renderPaper(current());
  };
  $('selectPage').onclick = () => {
    const active = current().regions.filter(ready);
    const check = !active.every(r => r.checked);
    active.forEach(r => { r.checked = check; });
    renderRegions();
  };
  $('batchAdd').onclick = () => run(saveChecked);
  $('compare').onclick = () => setCompare($('compare').getAttribute('aria-pressed') !== 'true');
  $('erase').onclick = () => {
    const on = $('erase').getAttribute('aria-pressed') !== 'true';
    if (on) { setOCRSelect(false); setCompare(false); }
    setEraser(on);
  };
  $('undo').onclick = () => { draft.strokes.pop(); paint(); };
  $('revert').onclick = () => {
    draft.base = draft.original;
    draft.strokes = [];
    dirty = true;
    for (const id of Object.keys(autoClean)) $(id).checked = false;
    setEraser(false);
    paint();
  };
  $('ocrBox').onclick = () => {
    if (!draft?.working) return;
    setOCRSelect($('ocrBox').getAttribute('aria-pressed')!=='true');
    if ($('ocrBox').getAttribute('aria-pressed')==='true') $('preview').scrollIntoView({block:'nearest'});
  };
  $('ocrReset').onclick = () => {
    if (!draft) return;
    delete draft.ocrRect;
    $('ocrReset').hidden=true;
    setOCRSelect(false);
    drawOCRBox(null);
    clearOCRReview();
  };
  $('ocrDiscard').onclick = clearOCRReview;
  $('ocrAccept').onclick = () => {
    const value=$('ocrCandidate').value.trim();
    if (!draft || !value) return;
    const target=$('text');
    if ($('ocrReview').dataset.mode==='math' && target.value.trim()) {
      const start=target.selectionStart,end=target.selectionEnd;
      const text=end>start ? target.value.slice(0,start)+value+target.value.slice(end) : target.value.trimEnd()+'\n'+value;
      if (text.length>20000) return warn('题目文字超过长度限制，请缩小识别范围。');
      target.value=text;
    } else {
      if (target.value && !confirm('用核对过的草稿替换现有题目文字？')) return;
      target.value=value;
    }
    dirty=true;
    clearOCRReview();
    updateMathPreview();
    notify('已填入题目文字，请检查并保存。');
  };
  $('ocr').onclick = () => run(async () => {
    const mode=$('ocrMode').value;
    if (!draft?.working) return;
    if (mode==='math' && !draft.ocrRect && draft.working.width < draft.working.height*4) {
      setOCRSelect(true);
      $('preview').scrollIntoView({block:'nearest'});
      return '请先在题图上框选一行算式，再点识别。';
    }
    const crop=draft.ocrRect && tools.crop(draft.working,draft.ocrRect);
    try {
      const {text,confidence}=await tools.recognize(crop||draft.working,progress,{mode,detail:true});
      if (!text.trim()) throw Error('未识别出文字，请缩小识别范围或保留题图。');
      if (text.length>20000) throw Error('识别文字过长，请缩小范围后重试。');
      $('ocrCandidate').value=text;
      $('ocrReview').dataset.mode=mode;
      $('ocrReviewNote').textContent=(confidence!=null&&confidence<74 ? '本次识别不确定。':'') +
        (mode==='math'?'请对照原图检查数字、加号、省略号和等号；采用时替换选中的文字，未选择则附在现有题干末尾。':'请对照题图校对；不确定可丢弃草稿，仍保留原有题干。');
      $('ocrReview').hidden=false;
      return '识别结果已作为草稿，题库文字没有更改。';
    } finally { if(crop) release(crop); }
  });
  $('save').onclick = () => run(save);
  $('cancelEdit').onclick = () => show('bank');
  $('clear').onclick = () => {
    for (const id of ['search','origin','tag','from','until']) $(id).value = '';
    cards();
  };
  $('filters').oninput = () => cards();
  $('more').onclick = () => cards(true);
  $('all').onclick = () => { selection = [...new Set(selection.concat(filtered().map(r => r.id)))]; counts(); cards(); };
  $('none').onclick = () => { selection = []; counts(); cards(); };
  $('recover').onclick = () => run(recover);
  $('export').onclick = () => run(() => backup(false));
  $('exportSome').onclick = () => run(() => backup(true));
  $('examTitle').oninput = () => {
    const title = $('sheet').querySelector('h2');
    if (title) title.textContent = $('examTitle').value.trim() || '数学错题重练';
  };
  for (const id of ['space','solutions','useText']) $(id).onchange = showSheet;
  $('shuffle').onclick = shuffle;
  $('print').onclick = () => run(printSheet);
  window.addEventListener('beforeunload', event => {
    if (dirty || busy || pages.some(p => p.regions.some(r => !r.saved))) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  phoneEntry();
  run(refresh);
})();
