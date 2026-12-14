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
          pages.push({ canvas, name, pageNumber });
        });
      } else {
        pages.push({ canvas: await photo(file, side), name, pageNumber: 1 });
      }
    }
    return pages;
  }

  // Only saturated red or blue is removed. Neutral black handwriting needs the eraser.
  function cleanMarks(source, {red = true, blue = true} = {}) {
    const out = crop(source, { x: 0, y: 0, w: source.width, h: source.height });
    const ctx = out.getContext('2d');
    const pixels = ctx.getImageData(0, 0, out.width, out.height);
    const d = pixels.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if ((red && r > 70 && r - g > 26 && r - b > 18) ||
          (blue && b > 65 && b - r > 26 && b - g > 17)) {
        d[i] = d[i + 1] = d[i + 2] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return out;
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

  // Red marks can also be ticks or printed figures. Suggest bands only, never grade.
  function suggestRegions(source) {
    const scale = Math.min(1, 900 / Math.max(source.width, source.height));
    const img = surface(source.width * scale, source.height * scale);
    const { width: w, height: h } = img;
    const ctx = img.getContext('2d');
    ctx.drawImage(source, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const ink = new Uint16Array(h);
    const groups = [];
    let active;
    for (let y = 0, i = 0; y < h; y++) {
      let red = 0;
      for (let x = 0; x < w; x++, i += 4) {
        const r = d[i], g = d[i+1], b = d[i+2];
        if (r > 95 && r - g > 44 && r - b > 32) red++;
        if (r + g + b < 510) ink[y]++;
      }
      if (!red) continue;
      if (!active || y - active.end > Math.max(4, h * .024)) {
        active = {start: y, end: y, count: 0};
        groups.push(active);
      }
      active.end = y;
      active.count += red;
    }
    img.width = img.height = 0;
    const marks = groups.filter(g => g.count >= Math.max(5, w * .012) && g.end - g.start < h * .45);
    // Walk toward the nearest low-ink row to avoid splitting a printed text line.
    function edge(a, b) {
      const lo = clamp(Math.round(a), 0, h - 1), hi = clamp(Math.round(b), lo, h - 1);
      let best = Math.floor((lo + hi) / 2), score = Infinity;
      for (let y = lo; y <= hi; y++) {
        const cost = ink[y] + (ink[y-1] || 0) + (ink[y+1] || 0) + Math.abs(y - (lo + hi) / 2) * .1;
        if (cost < score) { score = cost; best = y; }
      }
      return best;
    }
    const sy = source.height / h;
    return marks.map(({start, end}, i) => {
      const prev = marks[i-1], next = marks[i+1];
      const above = prev ? (prev.end + start) / 2 : 0;
      const below = next ? (end + next.start) / 2 : h;
      const top = Math.floor(sy * Math.max(above, edge(start - .105 * h, start - .04 * h)));
      const bottom = Math.ceil(sy * Math.min(below, edge(end + .035 * h, end + .09 * h) + 1));
      return { x: 0, y: top, w: source.width, h: Math.min(source.height, bottom) - top };
    });
  }

  // Optional engines are loaded on demand. Digests pin all code and models;
  // blob URLs keep workers same-origin. The browser can reuse its HTTP cache.
  const npm = 'https://cdn.jsdelivr.net/npm/';
  const pdfBase = npm + 'pdfjs-dist@4.10.38/legacy/build/';
  const ocrBase = npm + 'tesseract.js@6.0.1/dist/';
  const dataBase = 'https://cdn.jsdelivr.net/gh/tesseract-ocr/tessdata_fast@4.1.0';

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

  async function recognize(canvas, onProgress = noop) {
    onProgress('正在准备中英文识别引擎，首次下载约 11 MB…');
    const [main, worker, core, zh, en] = await Promise.all([
      resource(ocrBase + 'tesseract.min.js', 'EP/3hIQGd1nEMCigKnLXbQuQ6xcwK7I7WKnsVBC8kos='),
      resource(ocrBase + 'worker.min.js', 'OGRVmQQyOcDrbbCKZQSpLc3CkiAFNfPpM5zXfERDuEI='),
      resource(npm + 'tesseract.js-core@6.0.0/tesseract-core-lstm.wasm.js', 'd1o1328q4QDgJglEPmvVyvzQeYPdYXVFTKSkMqdzBoc='),
      resource(dataBase + '/chi_sim.traineddata', 'pfy28NseHW2FIvOdtOhI8FmEZpFy5YTo12trMUHh9zA='),
      resource(dataBase + '/eng.traineddata', 'fUMivSp3SXJIeWg/w5EstULxmQbIO8waUhMlVkJxcLI=')
    ]);
    const mainURL = scriptURL(main), workerURL = scriptURL(worker), coreURL = scriptURL(core);
    const zhURL = URL.createObjectURL(new Blob([zh])), enURL = URL.createObjectURL(new Blob([en]));
    const bootstrap = ocrWorkerURL(workerURL, zhURL, enURL);
    let engine, timer;
    try {
      await import(mainURL);
      onProgress('正在初始化本地识别…');
      // Worker initialization can hang if the browser blocks WASM or workers.
      const ready = window.Tesseract.createWorker('chi_sim+eng', 1, {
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
        timer = setTimeout(() => reject(Error('timeout')), 60000);
      });
      try { engine = await Promise.race([ready, timeout]); }
      catch (error) {
        ready.then(late => late.terminate(), noop);
        throw error;
      }
      const result = await Promise.race([engine.recognize(canvas), timeout]);
      return result.data.text.trim();
    } catch {
      throw Error('本地文字识别失败，请缩小选区或手动录入。');
    } finally {
      clearTimeout(timer);
      if (engine) await engine.terminate();
      [mainURL, workerURL, coreURL, zhURL, enURL, bootstrap].forEach(url => URL.revokeObjectURL(url));
    }
  }

  window.MistakeImage = Object.freeze({loadFiles, crop, cleanMarks, erase, suggestRegions, recognize});
})();
