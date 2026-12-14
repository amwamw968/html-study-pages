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
  function show(next) {
    if (busy && next === view) return;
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
      if (!pages.length) $('source').value = next[0].name.replace(/\.[^.]+$/, '').slice(0,240);
      const first = pages.length;
      pages.push(...next);
      $('start').hidden = true;
      $('workspace').hidden = false;
      if (!draft) openPage(first);
      else pageButtons();
      return '已载入 ' + next.length + ' 页' + (draft ? '，当前选区保留' : '，请框选错题');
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
    $('rect').hidden = true;
    $('tip').hidden = false;
    for (const id of ['questionNumber','tags','text','answer']) $(id).value = '';
    setEraser(false);
  }
  function openPage(n) {
    clearDraft();
    index = n;
    const page = current(), src = page.canvas;
    $('paperImg').replaceChildren(src);
    pageButtons();
    page.regions ??= tools.suggestRegions(src);
    $('regions').replaceChildren(...page.regions.map((r, i) =>
      button('候选 ' + (i + 1), () => choose(r))));
    if (!page.regions.length) $('regions').textContent = '未发现明显红笔，请手动框选。';
    const full = {x:0, y:0, w:src.width, h:src.height};
    $('regions').append(button('选整页', () => choose(full)));
    rectFields(full);
  }
  function finish() {
    if (!confirm('结束本卷将清除未保存的选区和整卷预览，已入库的题目不受影响。继续吗？')) return;
    clearDraft();
    for (const {canvas} of pages) canvas.width = canvas.height = 0;
    pages = [];
    index = 0;
    for (const id of ['paperImg','pages','regions']) $(id).replaceChildren();
    $('start').hidden = false;
    $('workspace').hidden = true;
    $('source').value = '';
    window.scrollTo(0,0);
  }
  function rectFields(r) {
    for (const id of ['x','y','w','h']) $(id).value = r[id];
  }
  function mark(r) {
    $('rect').hidden = !r;
    if (!r) return;
    const {width, height} = current().canvas;
    Object.assign($('rect').style, {
      left: r.x / width * 100 + '%', top: r.y / height * 100 + '%',
      width: r.w / width * 100 + '%', height: r.h / height * 100 + '%'
    });
  }
  function choose(r) {
    if (r.w < 4 || r.h < 4 || r.x < 0 || r.y < 0 ||
        r.x + r.w > current().canvas.width || r.y + r.h > current().canvas.height ||
        ![r.x,r.y,r.w,r.h].every(Number.isInteger)) {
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
    startDraft(src, src, r);
    if (matchMedia('(max-width: 790px)').matches) $('editor').scrollIntoView();
  }
  function startDraft(original, base, rect) {
    draft = {original, base, initial:base, rect, strokes: [], working: null};
    dirty = false;
    $('draft').hidden = false;
    $('tip').hidden = true;
    $('red').checked = $('blue').checked = false;
    for (const id of ['red','blue','revert','erase','ocr']) $(id).disabled = !base;
    setEraser(false);
    paint();
  }
  function paint() {
    $('undo').disabled = !draft.strokes.length;
    if (!draft.base) return $('preview').replaceChildren();
    if (draft.working) draft.working.width = draft.working.height = 0;
    const clean = tools.cleanMarks(draft.base, {red:$('red').checked, blue:$('blue').checked});
    draft.working = tools.erase(clean, draft.strokes);
    $('preview').replaceChildren(draft.working);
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
    let pointer, canvas;
    const point = e => {
      const r = canvas.getBoundingClientRect();
      const coord = (value, size, max) => Math.max(0, Math.min(max, Math.round(value / size * max)));
      return {x:coord(e.clientX-r.left, r.width, canvas.width), y:coord(e.clientY-r.top, r.height, canvas.height)};
    };
    target.onpointerdown = e => {
      if (busy || pointer != null || !e.isPrimary || e.button !== 0) return;
      canvas = getCanvas();
      if (!canvas) return;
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
  drawOn('stage', () => current()?.canvas, p => { first = p; }, p => mark(range(p)),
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
  async function save() {
    if (!draft) return;
    const pageNumber = $('pageNumber').valueAsNumber;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 9999) throw Error('页码应为 1 至 9999 的整数。');
    const unchanged = !draft.strokes.length && !$('red').checked && !$('blue').checked;
    const original = edit?.row.original || edit?.row.image || (draft.original && await toBlob(draft.original));
    const record = {
      pageNumber, tags: $('tags').value.split(/[,，、\s]+/).filter(Boolean),
      original,
      image: unchanged ? (draft.base === draft.original ? original : edit.row.image) : await toBlob(draft.working)
    };
    for (const key of ['source','questionNumber','text','answer']) record[key] = $(key).value.trim();
    if (edit) record.id = edit.row.id;
    const saved = await db.save(record);
    rows = [saved, ...rows.filter(r => r.id !== saved.id)].sort((a,b) => b.createdAt-a.createdAt);
    counts();
    filterOptions();
    if (edit) {
      closeEdit();
      show('bank');
      return '已保存修改';
    }
    current().saved = (current().saved || 0) + 1;
    clearDraft();
    pageButtons();
    if (matchMedia('(max-width: 790px)').matches) $('finder').scrollIntoView();
    return '已存入错题库，可继续框选下一题';
  }
  function beginEdit(row) {
    if (draft && !confirm('编辑会替换当前未保存的选区，是否继续？')) return;
    run(async () => {
      const base = await decode(row.image);
      const original = row.original ? await decode(row.original) : base;
      edit = {row, source:$('source').value};
      clearDraft();
      show('intake');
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
  $('apply').onclick = () => choose(Object.fromEntries(['x','y','w','h'].map(id => [id,$(id).valueAsNumber])));
  $('editor').oninput = e => { if (draft && e.target.id !== 'brush') dirty = true; };
  $('red').onchange = $('blue').onchange = paint;
  $('erase').onclick = () => setEraser($('erase').getAttribute('aria-pressed') !== 'true');
  $('undo').onclick = () => { draft.strokes.pop(); paint(); };
  $('revert').onclick = () => {
    draft.base = draft.original;
    draft.strokes = [];
    dirty = true;
    $('red').checked = $('blue').checked = false;
    setEraser(false);
    paint();
  };
  $('ocr').onclick = () => {
    if ($('text').value && !confirm('用识别结果替换已有题目文字？')) return;
    run(async () => {
      const text = await tools.recognize(draft.working, progress);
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
