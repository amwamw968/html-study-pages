/* One static page. Raw papers live in memory only; the database contains confirmed crops. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const db = window.MistakeStore;
  const tools = window.MistakeImage;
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
  const distinct = entry => !entry.saved;
  const stronger = entry => !entry.saved && entry.confidence >= .6;
  const selected = () => pages.flatMap((page, n) => page.regions.filter(r => r.checked && !r.saved)
    .map(region => ({page, n, region})));
  const overlap = (a, b) => Math.max(0, Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)) *
    Math.max(0, Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const nearlySame = (a, b) => {
    const both = overlap(a, b);
    return both / (a.w*a.h + b.w*b.h - both) >= .82;
  };
  const sourceName = name => name.replace(/\.[^.]+$/, '').slice(0,240);
  let sourceDefault = '';
  function scan(page) {
    page.gutter = tools.findGutter?.(page.canvas) || null;
    const regions = tools.suggestRegions(page.canvas);
    page.regions = regions.slice(0,24).map(region => ({
      ...region, saved: (page.savedAreas || []).some(saved => nearlySame(saved,region))
    }));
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
    if (view === 'exam') compose();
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
      return '已分析 ' + next.length + ' 页，找到 ' + found + ' 处候选，请核对';
    });
  }
  function pageButtons() {
    $('pages').replaceChildren(...pages.map((p, n) => {
      const b = button('第 ' + (n + 1) + ' 页' + (p.saved ? ' · ' + p.saved + ' 题' : ''), () => {
        if (n !== index && discardOK()) openPage(n);
      });
      b.setAttribute('aria-pressed', n === index);
      b.title = p.name;
      return b;
    }));
  }
  function clearDraft() {
    if (draft) {
      for (const canvas of new Set([draft.working, draft.base, draft.original, draft.initial])) {
        if (canvas) canvas.width = canvas.height = 0;
      }
    }
    draft = null;
    dirty = false;
    $('draft').hidden = true;
    $('preview').replaceChildren();
    mark(null);
    $('tip').hidden = false;
    for (const id of ['questionNumber','tags','text','answer']) $(id).value = '';
    setEraser(false);
  }
  function openPage(n) {
    clearDraft();
    index = n;
    const page = current(), src = page.canvas;
    renderPaper(page);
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
    const full = {x:0, y:0, w:src.width, h:src.height};
    $('regions').replaceChildren(button('选整页', () => choose(full)));
    if (!page.regions.length) $('regions').prepend('未找到可核对候选，请手动框选。 ');
    rectFields(full);
    renderRegions();
    const first = page.regions.find(distinct);
    if (first) choose(first, false);
  }
  function updateBatch() {
    const n = selected().length;
    $('batchAdd').disabled = !n;
    $('selectPage').disabled = !current()?.regions.some(stronger);
    $('candidates').hidden = !current()?.regions.length && !n;
    $('batchSummary').textContent = '共勾选 ' + n + ' 题（含其他页）。较弱候选须逐题勾选，核对后再确认入库。';
  }
  function thumbnail(page, region) {
    const before = tools.crop(page.canvas, region);
    const after = tools.cleanMarks(before, autoClean);
    const c = element('canvas');
    const scale = Math.min(1, 240 / Math.max(after.width,after.height));
    c.width = Math.max(1,Math.round(after.width * scale));
    c.height = Math.max(1,Math.round(after.height * scale));
    c.getContext('2d').drawImage(after,0,0,c.width,c.height);
    release(before);
    release(after);
    return c;
  }
  function renderRegions() {
    const page = current();
    const cards = page.regions.map((region, i) => {
      const box = element('div', null, 'region-card');
      const details = button('候选 ' + (i+1), () => choose(region));
      details.dataset.region = i;
      const check = element('input');
      check.type = 'checkbox';
      check.disabled = region.saved;
      check.checked = !!region.checked && !region.saved;
      check.onchange = () => { region.checked = check.checked; updateBatch(); };
      const label = element('label');
      label.append(check, region.saved ? ' 已入库' : ' 确认为错题');
      const strength = Number.isFinite(region.confidence) ? ' · 匹配强度 ' +
        Math.round(Math.min(1,Math.max(0,region.confidence))*100) + '/100' : '';
      box.append(details, thumbnail(page,region),
        element('p', (region.reason || '检测到彩色批改') + strength), label);
      return box;
    });
    for (const c of $('regionList').querySelectorAll('canvas')) release(c);
    $('regionList').replaceChildren(...cards);
    updateBatch();
  }
  function rotate(angle) {
    const page = current();
    if (!page || !discardOK()) return;
    if (page.regions.some(r => r.checked && !r.saved) &&
        !confirm('旋转后会重新找题，并重置本页勾选，继续吗？')) return;
    run(async () => {
      const from = page.canvas;
      page.canvas = tools.rotate(from, angle);
      const clockwise = ((angle % 360) + 360) % 360;
      page.savedAreas = (page.savedAreas || []).map(r => clockwise === 90 ?
        {x:from.height-r.y-r.h, y:r.x, w:r.h, h:r.w} : clockwise === 270 ?
        {x:r.y, y:from.width-r.x-r.w, w:r.h, h:r.w} :
        {x:from.width-r.x-r.w,y:from.height-r.y-r.h,w:r.w,h:r.h});
      if (from !== page.canvas) release(from);
      page.manualAngle = ((page.manualAngle ?? page.orientation?.angle ?? 0) + angle + 360) % 360;
      delete page.manualGutter;
      delete page.stack;
      scan(page);
      openPage(index);
      return '已调整方向并重新找题';
    });
  }
  function finish() {
    if (!confirm('结束本卷将清除未保存的选区和整卷预览，已入库的题目不受影响。继续吗？')) return;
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
      panel.append(canvas,mask);
      holder.append(panel);
      parts.push({canvas, mask, x, w, owned:stack});
    }
    mark(draft?.rect);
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
  function adjust() {
    const r = Object.fromEntries(['x','y','w','h'].map(id => [id,$(id).valueAsNumber]));
    const candidate = current().regions.find(region => draft?.rect === region && !region.saved);
    if (!candidate || !validRect(r)) return choose(r);
    if (!discardOK()) return;
    clearDraft();
    Object.assign(candidate, r);
    renderRegions();
    choose(candidate);
  }
  function choose(r, reveal = true) {
    if (!validRect(r)) {
      mark(draft?.rect);
      return warn('请在原图内框选题目，宽高至少 4 像素。');
    }
    if (!discardOK()) return mark(draft?.rect);
    clearDraft();
    rectFields(r);
    mark(r);
    notify('');
    $('pageNumber').value = index + 1;
    const src = tools.crop(current().canvas, r);
    startDraft(src, src, r, true);
    if (reveal && matchMedia('(max-width: 790px)').matches) $('editor').scrollIntoView();
  }
  function startDraft(original, base, rect, automatic = false) {
    draft = {original, base, initial:base, rect, strokes: [], working: null};
    dirty = false;
    $('draft').hidden = false;
    $('tip').hidden = true;
    for (const id of Object.keys(autoClean)) $(id).checked = automatic;
    for (const id of ['red','blue','pencil','revert','compare','erase','ocr','ocrMode']) $(id).disabled = !base;
    setEraser(false);
    paint();
  }
  function paint() {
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
      start(point(e));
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
  let first, stroke;
  const range = p => ({x: Math.min(first.x,p.x), y: Math.min(first.y,p.y),
    w: Math.abs(first.x-p.x), h: Math.abs(first.y-p.y)});
  drawOn('stage', e => parts.find(part => part.canvas === e.target), p => { first = p; }, p => mark(range(p)),
    p => choose(range(p)), () => mark(draft?.rect));
  const addInk = point => {
    stroke.points.push(point);
    tools.erase(draft.working, [{size:stroke.size, points:stroke.points.slice(-2)}]);
  };
  drawOn('preview', () => $('preview').classList.contains('erasing') && draft?.working, p => {
    stroke = {points:[], size: +$('brush').value * draft.working.width / draft.working.getBoundingClientRect().width};
    addInk(p);
  }, addInk, p => {
    addInk(p);
    draft.strokes.push(stroke);
    dirty = true;
    $('undo').disabled = false;
  }, paint);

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
  function markSaved(page, rect) {
    (page.savedAreas ??= []).push(rect);
    page.saved = (page.saved || 0) + 1;
    for (const region of page.regions) {
      if (nearlySame(region,rect)) { region.saved = true; region.checked = false; }
    }
  }
  function updateBank() {
    counts();
    filterOptions();
  }
  async function save() {
    if (!draft) return;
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
    const queue = selected(), source = $('source').value.trim();
    // Active edits should not be lost or silently replaced by automatic output.
    const focused = queue.find(({page,region}) => page === current() && draft?.rect === region);
    if (focused) { queue.splice(queue.indexOf(focused),1); queue.unshift(focused); }
    let saved = 0;
    try {
      for (const {page,n,region} of queue) {
        if (region.saved) continue;
        progress('正在存入第 ' + (saved+1) + ' 道错题…');
        if (region === focused?.region) {
          await saveDraft();
          clearDraft();
        } else {
          const original = tools.crop(page.canvas,region);
          let clean;
          try {
            clean = tools.cleanMarks(original,autoClean);
            addRow(await db.save({
              source: source && source !== sourceDefault ? source : sourceName(page.name),
              pageNumber: n+1, original: await toBlob(original), image: await toBlob(clean)
            }));
          } finally { release(original); release(clean); }
        }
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
    if (draft && !confirm('编辑会替换当前未保存的选区，是否继续？')) return;
    run(async () => {
      const base = await decode(row.image);
      const original = row.original ? await decode(row.original) : base;
      edit = {row, source:$('source').value};
      clearDraft();
      show('intake', true);
      $('start').hidden = $('finder').hidden = $('addPages').hidden = true;
      $('workspace').hidden = $('cancelEdit').hidden = false;
      $('editTitle').textContent = '编辑错题';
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
      if (($('useText').checked && row.text.trim()) || !row.image) prompt.textContent = row.text;
      else prompt.append(picture(row.image, '第 ' + (i+1) + ' 题'));
      const order = element('div', null, 'line');
      for (const [name, delta] of [['↑',-1],['↓',1],['移出',0]]) {
        const b = button(name, () => move(i, delta));
        b.setAttribute('aria-label', (delta === 0 ? '移出' : delta < 0 ? '上移' : '下移') + '第 ' + (i+1) + ' 题');
        b.disabled = i+delta < 0 || i+delta >= records.length;
        order.append(b);
      }
      question.append(element('strong', (i+1)+'.'), prompt, order);
      sheet.append(question);
      if ($('solutions').checked) keys.append(element('div', (i+1) + '. ' + (row.answer.trim() || '未填写')));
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
    const images = [...$('sheet').querySelectorAll('img')];
    try { await Promise.all(images.map(img => img.decode())); }
    catch { throw Error('有题图加载失败，请返回题库核对后再打印。'); }
    await document.fonts.ready;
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
  $('editor').oninput = e => { if (draft && !['brush','ocrMode'].includes(e.target.id)) dirty = true; };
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
    const active = current().regions.filter(stronger);
    const check = !active.every(r => r.checked);
    active.forEach(r => { r.checked = check; });
    renderRegions();
  };
  $('batchAdd').onclick = () => run(saveChecked);
  $('compare').onclick = () => setCompare($('compare').getAttribute('aria-pressed') !== 'true');
  $('erase').onclick = () => {
    const on = $('erase').getAttribute('aria-pressed') !== 'true';
    if (on) setCompare(false);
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
  $('ocr').onclick = () => {
    if ($('text').value && !confirm('用识别结果替换已有题目文字？')) return;
    run(async () => {
      const text = await tools.recognize(draft.working, progress, {mode:$('ocrMode').value});
      if (!text.trim()) throw Error('未识别出文字，请手动录入或直接保留题图。');
      if (text.length > 20000) throw Error('识别文字过长，请缩小选区后重试。');
      $('text').value = text;
      dirty = true;
      return '已识别，请逐字核对，特别是数学公式';
    });
  };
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
  for (const id of ['space','solutions','useText']) $(id).onchange = compose;
  $('shuffle').onclick = shuffle;
  $('print').onclick = () => run(printSheet);
  window.addEventListener('beforeunload', event => {
    if (dirty || busy || (pages.length && !edit && !!draft)) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  phoneEntry();
  run(refresh);
})();
