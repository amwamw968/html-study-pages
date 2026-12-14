// 错题本：同一浏览器、同一来源的 IndexedDB。照片不经网络，备份须自行保管。
(() => {
  'use strict';

  const FORMAT = 'html-study-pages.mistakes';
  const TABLE = 'questions';
  const MiB = 1024 * 1024;
  const MAX_FILE = 64 * MiB;
  const MAX_ROWS = 2000;
  const MAX_IMAGE = 12 * MiB;
  const TOO_LARGE = '单份备份最多 2000 道题、64 MiB，请分批导出。';
  const INVALID_IMAGE = '题图损坏或格式不支持，请使用 JPEG、PNG 或 WebP。';

  function check(ok, message) {
    if (!ok) throw new Error(message);
  }

  function dbError(error) {
    if (error?.name === 'QuotaExceededError') {
      return new Error('浏览器存储空间不足，本次修改未保存。请先备份，再释放空间。');
    }
    return new Error('无法访问本地错题库，请检查浏览器的站点存储权限、可用空间和隐私模式。');
  }

  function open() {
    return new Promise((resolve, reject) => {
      let request, blocked = false;
      try {
        request = window.indexedDB.open(FORMAT, 1);
      } catch (error) {
        reject(dbError(error));
        return;
      }
      request.onblocked = () => {
        blocked = true;
        reject(new Error('本地错题库被其他页面占用，请关闭其他错题本页面后重试。'));
      };
      request.onupgradeneeded = () => {
        if (blocked) request.transaction.abort();
        else request.result.createObjectStore(TABLE, { keyPath: 'id' });
      };
      request.onerror = () => reject(dbError(request.error));
      request.onsuccess = () => {
        if (blocked) request.result.close();
        else resolve(request.result);
      };
    });
  }

  // 在同一事务内读取后写入，避免多标签页重复导入；仅在提交成功后向界面返回结果。
  async function run(mode, operation) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        let tx, result;
        try {
          tx = db.transaction(TABLE, mode);
          tx.oncomplete = () => resolve(result);
          tx.onabort = () => reject(dbError(tx.error));
          operation(tx.objectStore(TABLE), (request, next) => {
            request.onsuccess = () => {
              try {
                result = next(request.result);
              } catch (error) {
                tx.abort();
                reject(error instanceof DOMException ? dbError(error) : error);
              }
            };
          });
        } catch (error) {
          if (tx) tx.abort();
          reject(dbError(error));
        }
      });
    } finally {
      db.close();
    }
  }

  function validId(id) {
    check(typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id), '错题编号缺失或无效。');
    return id;
  }

  function newId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  }

  function field(value = '', max, label) {
    check(typeof value === 'string' && value.length <= max, label + '格式有误或超过 ' + max + ' 个字符。');
    return value;
  }

  function timestamp(value) {
    const time = typeof value === 'string' ? Date.parse(value) : value;
    check(Number.isSafeInteger(time) && time >= 0 && time <= 8640000000000000, '错题日期无效。');
    return time;
  }

  // 仅保留白名单字段；兼容早期字符串标签、数字题号和缺少可选字段的记录。
  function normalize(row) {
    const id = validId(row?.id);
    const text = field(row.text, 20000, '题干');
    const image = row.image ?? null;
    const original = row.original ?? null;
    check(text.trim() || image, '请填写题干或添加题图。');
    const page = row.pageNumber ?? 1;
    const pageNumber = typeof page === 'string' && /^\d+$/.test(page) ? Number(page) : page;
    check(Number.isInteger(pageNumber) && pageNumber >= 1 && pageNumber <= 9999, '页码应为 1 至 9999 的整数。');
    const number = Number.isSafeInteger(row.questionNumber) ? String(row.questionNumber) : row.questionNumber;
    const tags = typeof row.tags === 'string' ? field(row.tags, 2080, '标签').split(/[,，、\s]+/) : (row.tags ?? []);
    check(Array.isArray(tags) && tags.length <= 32, '每题最多 32 个标签。');
    const createdAt = timestamp(row.createdAt ?? Date.now());
    return {
      id, text, image, original, pageNumber, createdAt,
      updatedAt: timestamp(row.updatedAt ?? createdAt),
      questionNumber: field(number, 64, '题号'),
      answer: field(row.answer, 20000, '答案'),
      source: field(row.source, 240, '来源'),
      tags: [...new Set(tags.map(tag => field(tag, 64, '标签').trim()).filter(Boolean))]
    };
  }

  // MIME 类型来自文件/备份，不能直接信任；同时检查文件头和浏览器能否解码。
  async function validateImage(blob) {
    if (blob == null) return;
    check(blob instanceof Blob && blob.size > 0, INVALID_IMAGE);
    check(blob.size <= MAX_IMAGE, '单张题图不能超过 12 MiB，请缩小图片后重试。');
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const bytes = String.fromCharCode(...header);
    check((blob.type === 'image/jpeg' && bytes.startsWith('\xff\xd8\xff')) ||
      (blob.type === 'image/png' && bytes.startsWith('\x89PNG\r\n\x1a\n')) ||
      (blob.type === 'image/webp' && bytes.startsWith('RIFF') && bytes.slice(8) === 'WEBP'), INVALID_IMAGE);
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      // 先读取尺寸，再要求浏览器完整解码，以免小文件解压成过大的位图。
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error(INVALID_IMAGE));
        image.src = url;
      });
      check(image.naturalWidth * image.naturalHeight <= 24000000, '题图不能超过 2400 万像素。');
      await image.decode().catch(() => { throw new Error(INVALID_IMAGE); });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function list() {
    return run('readonly', (store, read) => read(store.getAll(), rows =>
      rows.map(normalize).sort((a, b) => b.createdAt - a.createdAt)));
  }

  async function save(record) {
    check(record && typeof record === 'object' && !Array.isArray(record), '错题格式有误。');
    record = { ...record };
    if (Array.isArray(record.tags)) record.tags = record.tags.slice();
    const id = validId(record.id ?? newId());
    await validateImage(record.image);
    await validateImage(record.original);
    return run('readwrite', (store, read) => read(store.get(id), previous => {
      const now = Date.now();
      const row = normalize({ ...previous, ...record, id,
        createdAt: previous?.createdAt ?? record.createdAt ?? now, updatedAt: now });
      store.put(row);
      return row;
    }));
  }

  async function remove(id) {
    validId(id);
    return run('readwrite', (store, read) => read(store.count(id), count => {
      if (count) store.delete(id);
      return count > 0;
    }));
  }

  function encode(blob) {
    if (blob == null) return null;
    check(blob instanceof Blob && blob.size > 0 && blob.size <= MAX_IMAGE, INVALID_IMAGE);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('读取本地题图失败，未生成备份。'));
      reader.readAsDataURL(blob);
    });
  }

  async function decode(value) {
    if (value == null) return null;
    check(typeof value === 'string' && value.length <= 4 * MAX_IMAGE / 3 + 32, INVALID_IMAGE);
    const prefix = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(value);
    check(prefix, INVALID_IMAGE);
    let bytes;
    try {
      const binary = atob(value.slice(prefix[0].length));
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    } catch {
      throw new Error(INVALID_IMAGE);
    }
    const blob = new Blob([bytes], { type: prefix[1] });
    await validateImage(blob);
    return blob;
  }

  async function exportBackup(records) {
    const rows = records === undefined ? await list() : records;
    check(Array.isArray(rows) && rows.length <= MAX_ROWS, TOO_LARGE);
    // 分条序列化，避免把整份相册转换为一条巨大字符串。
    const parts = ['{"format":"' + FORMAT + '","version":1,"records":['];
    let size = parts[0].length + 2;
    for (const record of rows) {
      const row = normalize(record);
      row.image = await encode(row.image);
      row.original = await encode(row.original);
      const part = new Blob([(parts.length > 1 ? ',' : '') + JSON.stringify(row)]);
      size += part.size;
      check(size <= MAX_FILE, TOO_LARGE);
      parts.push(part);
    }
    return new Blob([...parts, ']}'], { type: 'application/json' });
  }

  async function importBackup(file) {
    check(file instanceof Blob && file.size > 0, '请选择非空的错题备份文件。');
    check(file.size <= MAX_FILE, TOO_LARGE);
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      throw new Error('无法读取备份，请选择完整的错题 JSON 文件。');
    }
    check(backup?.format === FORMAT && backup.version === 1 && Array.isArray(backup.records),
      '不是有效的错题备份，或备份版本不支持。');
    const rows = backup.records;
    check(rows.length <= MAX_ROWS, TOO_LARGE);
    // 先逐张还原并校验全部数据，避免解码等待期间事务已自动关闭。
    for (let i = 0; i < rows.length; i++) {
      try {
        const row = normalize(rows[i]);
        row.image = await decode(row.image);
        row.original = await decode(row.original);
        rows[i] = row;
      } catch (error) {
        throw new Error('备份第 ' + (i + 1) + ' 条：' + error.message);
      }
    }
    return run('readwrite', (store, read) => read(store.getAllKeys(), keys => {
      const seen = new Set(keys);
      let added = 0;
      for (const row of rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        store.add(row);
        added++;
      }
      return { added, skipped: rows.length - added, total: rows.length };
    }));
  }

  window.MistakeStore = Object.freeze({ list, save, remove, exportBackup, importBackup });
})();
