// Shared by the five workbenches. Plain scripts also work over file://.
function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const Study = (() => {
  const byId = id => document.getElementById(id);
  const ids = items => items.map(item => item.id);
  const validIds = (values, allowed) =>
    [...new Set(values)].filter(id => allowed.includes(id));

  function toggle(values, id) {
    const index = values.indexOf(id);
    if (index < 0) values.push(id);
    else values.splice(index, 1);
  }

  function expand(values, items, open) {
    const visible = new Set(ids(items));
    return open ? [...new Set([...values, ...visible])] : values.filter(id => !visible.has(id));
  }

  function draw(pool, count) {
    const items = pool.slice();
    const n = count === 'all' ? items.length : Math.min(count, items.length);
    // Partial Fisher-Yates: equal selection probability, no duplicate questions.
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(Math.random() * (items.length - i));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return ids(items.slice(0, n));
  }

  function generate(state, pool, emptyMessage) {
    const { count } = state.quizConfig;
    state.paperConfig = { ...state.quizConfig };
    state.quizIds = draw(pool, count);
    if (state.quizOpenAnswerIds) {
      state.quizOpenAnswerIds = state.quizShowAllAnswers ? state.quizIds.slice() : [];
    }
    state.quizStatusWarn = !pool.length || (count !== 'all' && count > pool.length);
    if (!pool.length) state.quizStatusMsg = emptyMessage;
    else if (count === 'all') state.quizStatusMsg = `已抽取符合条件的全部 ${pool.length} 道原题。`;
    else if (state.quizStatusWarn) state.quizStatusMsg = `仅有 ${pool.length} 道原题符合条件（少于请求的 ${count} 道），已全部抽取。`;
    else state.quizStatusMsg = `已从 ${pool.length} 道符合条件的原题中随机抽取 ${count} 道。`;
  }

  function toggleAnswers(state, id) {
    const questions = state.quizIds || state.quizQuestionIds;
    if (id == null) {
      state.quizOpenAnswerIds = state.quizShowAllAnswers ? [] : questions.slice();
    } else {
      toggle(state.quizOpenAnswerIds, id);
    }
    state.quizShowAllAnswers = questions.length > 0 &&
      questions.every(q => state.quizOpenAnswerIds.includes(q));
  }

  function quizSelect(key) {
    return byId('quiz-' + key) || (key === 'qtype' && byId('quiz-type'));
  }

  function configFrom(source, defaults) {
    const config = { ...defaults };
    for (const key of Object.keys(config)) {
      const value = source?.[key];
      if (typeof config[key] === 'boolean') {
        if (typeof value === 'boolean') config[key] = value;
      } else if ([...quizSelect(key).options].some(option => option.value === String(value))) {
        config[key] = key === 'count' && value !== 'all' ? Number(value) : String(value);
      }
    }
    return config;
  }

  function quizControls(config, read = false) {
    for (const [key, value] of Object.entries(config)) {
      if (typeof value === 'boolean') continue;
      const control = quizSelect(key);
      if (!read) control.value = String(value);
      else config[key] = key === 'count' && control.value !== 'all' ? Number(control.value) : control.value;
    }
  }

  // Only restore fields with a known schema. A pending form selection is not
  // the scope of an existing paper: retain the latter for printing and export.
  function store(key, state, schema) {
    const host = window.notebookAppApi;
    const fields = Object.keys(schema);
    const paper = 'quizIds' in state ? 'quizIds' : 'quizQuestionIds';
    const defaults = { ...state.quizConfig };
    let queue = Promise.resolve();

    async function load() {
      let saved;
      try { saved = await host?.getAppState?.(); } catch {}
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
        try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
      }
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = {};

      for (const field of fields) {
        const value = saved[field];
        const options = schema[field];
        if (Array.isArray(state[field])) {
          if (Array.isArray(value)) state[field] = validIds(value, options);
        } else if (options === String || options === Boolean) {
          if (typeof value === typeof state[field]) state[field] = value;
        } else if (options.includes(value)) state[field] = value;
      }
      state.quizConfig = configFrom(saved.quizConfig, defaults);
      state.paperConfig = configFrom(saved.paperConfig, state.quizConfig);
      const questions = state[paper];
      if (state.quizOpenAnswerIds) {
        const all = saved.quizShowAllAnswers === true;
        state.quizOpenAnswerIds = all ? questions.slice() :
          validIds(Array.isArray(saved.quizOpenAnswerIds) ? saved.quizOpenAnswerIds : [], questions);
        state.quizShowAllAnswers = questions.length > 0 && questions.length === state.quizOpenAnswerIds.length;
      }
      if (state.quizMasteredIds) state.quizMasteredIds = validIds(state.quizMasteredIds, questions);
      if (state.quizUserAnswers) {
        for (const id of questions) {
          const answer = saved.quizUserAnswers?.[id];
          if (typeof answer === 'string') state.quizUserAnswers[id] = answer;
        }
      }
    }

    function save() {
      const data = {};
      for (const field of [...fields, 'quizConfig', 'paperConfig', 'quizUserAnswers',
                           'quizOpenAnswerIds', 'quizShowAllAnswers']) {
        if (field in state) data[field] = state[field];
      }
      const snapshot = JSON.stringify(data);
      try { localStorage.setItem(key, snapshot); } catch { /* restricted storage */ }
      if (host?.setAppState) {
        // Keep immutable snapshots ordered even if the host completes writes asynchronously.
        queue = queue.then(() => host.setAppState(JSON.parse(snapshot))).catch(() => {});
      }
      return queue;
    }
    return { load, save };
  }

  async function download(content, filename, status = () => {}) {
    try {
      if (window.notebookAppApi?.triggerFileDownload) {
        await window.notebookAppApi.triggerFileDownload({ content, filename, encoding: 'UTF-8', contentType: 'text/plain' });
        status(`已触发文件下载：${filename}`);
        return;
      }
    } catch { /* Try the browser instead. */ }
    try {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
      link.download = filename;
      document.body.append(link);
      try { link.click(); }
      finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
      status(`已触发文件下载：${filename}`);
    } catch { status('当前浏览环境限制文件下载，可使用打印保存。'); }
  }

  function ready() {
    try { Promise.resolve(window.notebookAppApi?.notifyAppReady?.()).catch(() => {}); } catch {}
  }

  function scrollTo(id) {
    byId(id)?.scrollIntoView({ behavior: 'instant', block: 'start' });
  }

  // Buttons carry their own labels. Moving a cached card does not throw away
  // formulas, SVGs, text selections or the keyboard focus on a clicked control.
  const lists = new WeakMap();
  function cards(container, items, build, { open, quotes, marked, highlight, numbering, variant = '' }) {
    let list = lists.get(container);
    if (!list || list.variant !== variant) {
      list = { cache: new Map(), variant };
      lists.set(container, list);
      container.replaceChildren();
    }

    // Only one DOM node per source ID per list. Remove filtered-out nodes
    // before reordering so surviving cards are normally left in place.
    const shown = new Set(ids(items));
    for (const node of [...container.children]) {
      if (!shown.has(node.dataset.studyId)) node.remove();
    }
    let cursor = container.firstElementChild;
    items.forEach((item, index) => {
      const id = item.id;
      let row = list.cache.get(id);
      if (!row) {
        const template = document.createElement('template');
        template.innerHTML = build(item, index).trim();
        const node = template.content.firstElementChild;
        node.dataset.studyId = id;
        node.id ||= (numbering === 'quiz' ? 'quiz-' : 'card-') + id;
        const panels = node.querySelectorAll('.accordion-panel');
        const buttons = [...node.querySelectorAll('[data-closed]')];
        buttons.forEach((button, i) => {
          panels[i].id ||= node.id + '-panel-' + i;
          button.setAttribute('aria-controls', panels[i].id);
        });
        row = { node, buttons, panels, mark: node.querySelector('[data-done]'),
          number: numbering && node.querySelector('.tag--black') };
        list.cache.set(id, row);
      }
      const { node, panels, buttons, mark, number } = row;
      if (number && row.index !== index) {
        number.textContent = numbering === 'quiz' ? `第 ${index + 1} 题` : '#' + String(index + 1).padStart(2, '0');
        row.index = index;
      }
      if (mark && row.done !== marked.includes(id)) {
        row.done = marked.includes(id);
        const { done, todo } = mark.dataset;
        mark.setAttribute('aria-pressed', row.done);
        mark.classList.toggle(mark.dataset.active || 'is-done', row.done);
        (mark.firstElementChild || mark).textContent = row.done ? done : todo;
        if (numbering !== 'quiz') node.classList.toggle('is-mastered', row.done);
        if (item.code && numbering !== 'quiz') mark.setAttribute('aria-label', `标记 ${item.code} 为${row.done ? '待复习' : '已掌握'}`);
      }
      if (row.highlight !== (highlight === id)) {
        row.highlight = highlight === id;
        node.classList.toggle('is-highlighted', row.highlight);
      }
      buttons.forEach((button, i) => {
        const expanded = (i ? quotes : open).includes(id);
        if (row[i] === expanded) return;
        row[i] = expanded;
        button.setAttribute('aria-expanded', expanded);
        (button.firstElementChild || button).textContent = expanded ? button.dataset.open : button.dataset.closed;
        if (button.children.length > 1) button.lastElementChild.textContent = expanded ? '▲' : '▼';
        panels[i].hidden = !expanded;
        panels[i].classList.toggle('is-open', expanded);
      });
      if (node !== cursor) container.insertBefore(node, cursor);
      cursor = node.nextElementSibling;
    });
  }

  return { ids, toggle, expand, draw, generate, toggleAnswers, quizControls, store, cards, download, ready, scrollTo };
})();


// A text/HTML fallback for the notation used by these lessons, not a full TeX parser.
function mathFallbackHtml(tex) {
  const symbols = {
    Rightarrow: '⇒', implies: '⇒', iff: '⇔', leftrightarrow: '↔', rightarrow: '→', to: '→',
    triangle: '△', square: '□', circ: '○', nmid: '∤', mid: '∣', sim: '~', min: 'min', max: 'max',
    times: '×', div: '÷', cdot: '·', checkmark: '✓', le: '≤', ge: '≥', ne: '≠', in: '∈',
    dots: '…', ldots: '…', cdots: '⋯', qquad: '  ', quad: ' '
  };
  let s = escapeHtml(tex)
    .replace(/\\text\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:left|right)\s*([()[\]|])/g, '$1')
    .replace(/\\([a-zA-Z]+)/g, (full, key) => symbols[key] || full)
    .replace(/\\[;,|]/g, ' ')
    .replace(/\\\{/g, '&#123;').replace(/\\\}/g, '&#125;')
    .replace(/\\xrightarrow\{([^{}]+)\}/g, ' —($1)→ ')
    .replace(/([AC])_\{([^{}]+)\}\^\{([^{}]+)\}/g, '<span class="comb-sym">$1<span class="comb-indices"><span>$3</span><span>$2</span></span></span>')
    .replace(/([AC])_(\d+|n)\^(\d+|m)/g, '<span class="comb-sym">$1<span class="comb-indices"><span>$3</span><span>$2</span></span></span>');
  for (let pass = 0; pass < 4 && s.includes('{'); pass++) {
    s = s.replace(/\\underbrace\{([^{}]*)\}_\{([^{}]*)\}/g, '$1（$2）')
      .replace(/\\overline\{([^{}]+)\}/g, '<span class="math-overline">$1</span>')
      .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '<span class="math-frac"><span class="math-frac-num">$1</span><span class="math-frac-den">$2</span></span>')
      .replace(/\\boxed\{([^{}]+)\}/g, '<span class="math-boxed">$1</span>')
      .replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>').replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>');
  }
  s = s.replace(/_([0-9a-zA-Z])/g, '<sub>$1</sub>').replace(/\^([0-9a-zA-Z])/g, '<sup>$1</sup>')
    .replace(/\\\\/g, '<br>').replace(/[{}]/g, '');
  return `<span class="math-fallback">${s}</span>`;
}

function renderMath(tex, displayMode) {
  if (!tex) return '';
  if (window.katex?.renderToString) {
    try {
      return window.katex.renderToString(tex, { displayMode: Boolean(displayMode), throwOnError: false, strict: false });
    } catch { /* still usable without the CDN */ }
  }
  return mathFallbackHtml(tex);
}
