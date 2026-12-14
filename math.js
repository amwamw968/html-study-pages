// User-checked LaTeX rendered locally. Invalid, oversized or offline input stays literal.
(() => {
  'use strict';
  const version = '0.19.1';
  const scriptSource = document.currentScript?.src || document.baseURI;
  const base = new URL('vendor/katex-' + version + '/', scriptSource);
  const MAX_INPUT = 20000;
  const MAX_TEX = 1200;
  const MAX_FORMULAS = 32;
  let engine, pending, retryAt = 0;

  // Match unescaped $…$ on one line, and $$…$$ across lines. Scan once;
  // unmatched delimiters, currency escapes, and all other text are preserved.
  function formulas(value, firstOnly = false) {
    const found = [];
    if (value.length > MAX_INPUT) return found;
    let open = -1, width = 0, slashCount = 0;
    for (let i = 0; i < value.length; i++) {
      const c = value[i];
      if (c === '\\') { slashCount++; continue; }
      if (width === 1 && (c === '\r' || c === '\n')) { open = -1; width = 0; }
      const escaped = slashCount % 2;
      slashCount = 0;
      if (c !== '$' || escaped) continue;
      let end = i + 1;
      while (value[end] === '$') end++;
      const length = end - i;
      const body = open < 0 ? '' : value.slice(open + width, i);
      if (length === width && body.trim()) {
        found.push({ start: open, end, body, displayMode: width === 2 });
        if (firstOnly || found.length > MAX_FORMULAS) return found;
        open = -1; width = 0;
      } else if (length <= 2) {
        open = i; width = length;
      } else {
        open = -1; width = 0;
      }
      i = end - 1;
    }
    return found;
  }

  const text = value => typeof value === 'string' ? value : '';
  const hasMath = value => !!formulas(text(value), true).length;

  function load() {
    if (engine) return Promise.resolve(true);
    if (pending) return pending;
    if (Date.now() < retryAt) return Promise.resolve(false);
    const js = document.createElement('script');
    const css = document.createElement('link');
    js.src = new URL('katex.min.js', base).href;
    css.rel = 'stylesheet';
    css.href = new URL('katex.min.css', base).href;
    for (const asset of [js, css]) {
      asset.crossOrigin = 'anonymous';
      asset.referrerPolicy = 'no-referrer';
    }
    css.integrity = 'sha256-gXdmk43XwE/6PrJ/l2kUfEJDFawfmrXiBVoaPEMG/TQ=';
    js.integrity = 'sha256-+hQEmLjPyDAsvl58sb28H5Urw4s/oljt4J5z7b+adLw=';
    pending = new Promise(resolve => {
      let loaded = 0, finished = false;
      const finish = ok => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (ok) engine = window.katex;
        else { js.remove(); css.remove(); retryAt = Date.now() + 2000; }
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 6000);
      const ready = () => {
        if (++loaded === 2) finish(window.katex?.version === version && typeof window.katex.render === 'function');
      };
      js.onload = css.onload = ready;
      js.onerror = css.onerror = () => finish(false);
      document.head.append(css, js);
    }).finally(() => { pending = null; });
    return pending;
  }

  function render(target, value) {
    const input = text(value);
    const spans = formulas(input);
    const stats = { formulaCount: Math.min(spans.length, MAX_FORMULAS), rendered: 0, invalid: 0, unavailable: 0 };
    if (spans.length === 0 || !engine) {
      target.textContent = input;
      stats.unavailable = stats.formulaCount;
      return stats;
    }
    const frag = document.createDocumentFragment();
    let from = 0;
    for (const { start, end, body, displayMode } of spans.slice(0, MAX_FORMULAS)) {
      frag.append(input.slice(from, start));
      const container = document.createElement('span');
      try {
        if (body.length > MAX_TEX) throw Error();
        let denied = false;
        // Never grant trust (including URLs/HTML attributes). Fresh macro scope per formula.
        engine.render(body, container, {
          displayMode, output: 'htmlAndMathml', throwOnError: true, macros: {},
          trust: () => { denied = true; return false; }, strict: 'ignore',
          maxExpand: 120, maxSize: 16
        });
        if (denied) throw Error();
        frag.append(container);
        stats.rendered++;
      } catch {
        container.className = 'formula-raw';
        container.textContent = input.slice(start, end);
        frag.append(container);
        stats.invalid++;
      }
      from = end;
    }
    if (spans.length > MAX_FORMULAS) stats.invalid++;
    frag.append(input.slice(from));
    target.replaceChildren(frag);
    return stats;
  }

  window.MistakeMath = Object.freeze({ load, hasMath, render });
})();
