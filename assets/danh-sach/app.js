// Danh sách thành viên trong game (local, no server): the data comes from data.js (window.DANH_SACH_DATA).
// The five in-game columns can be edited, rows added or taken off; everything is kept in this browser (localStorage, one key
// per import) and written back out as the .json the bot's "📤 Cập nhật danh sách" reads.
// The grey columns (Vào bang từ, Online lần cuối, Discord, ID game) are worked out by the bot and are never exported.
(function () {
  'use strict';
  const DATA = window.DANH_SACH_DATA;
  if (!DATA) {
    document.body.innerHTML = '<p style="padding:24px;font:16px system-ui">Không tìm thấy data.js. Đặt file data.js cạnh index.html rồi mở lại.</p>';
    return;
  }
  const guild = DATA.guild || {};
  const classes = DATA.classes || {};
  const FIELDS = ['name', 'rank', 'className', 'daysInGuild', 'status'];
  const NAME_MAX = 64;
  const TEXT_MAX = 60;
  const DAYS_MAX = 99999;
  const STORE = `danh-sach:${guild.id || 'x'}:${DATA.takenAt || '0'}`;

  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const fold = (s) =>
    String(s == null ? '' : s)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .trim();
  const clip = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
  const classOf = (name) => classes[name] || { tag: (name || '?').slice(0, 2).toUpperCase(), color: '#9a9a9a', icon: '' };
  // "2026-11-18" -> "18/11/2026", "2026-11-18T12:52" -> "18/11/2026 12:52" (the bot writes Vietnam time already)
  const dateText = (iso) => {
    const parts = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?$/.exec(String(iso || ''));
    return parts ? `${parts[3]}/${parts[2]}/${parts[1]}${parts[4] ? ` ${parts[4]}` : ''}` : '';
  };

  // ---------- state ----------
  // base rows come from the import (key "b<i>"); rows added by hand get "n<i>". state.edits: key -> { field: value }.
  const base = (DATA.members || []).map((m, i) => ({
    key: `b${i}`,
    name: String(m.name == null ? '' : m.name),
    rank: String(m.rank == null ? '' : m.rank),
    className: String(m.className == null ? '' : m.className),
    daysInGuild: Number(m.daysInGuild) || 0,
    status: String(m.status == null ? '' : m.status),
    since: m.since || '',
    seen: m.seen || '',
    discord: m.discord || '',
    inDiscord: !!m.inDiscord,
    uid: m.uid || '',
  }));
  const baseByKey = new Map(base.map((r) => [r.key, r]));
  const state = { edits: {}, removed: {}, added: [], nextNew: 1 };
  const view = { q: '', cls: '', sort: 'order', noDiscord: false, editedOnly: false };

  function load() {
    try {
      const got = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (got && typeof got === 'object') restore(got);
    } catch { /* a corrupt or blocked store: start from the import */ }
  }
  function restore(got) {
    state.edits = got.edits && typeof got.edits === 'object' ? got.edits : {};
    state.removed = got.removed && typeof got.removed === 'object' ? got.removed : {};
    state.added = Array.isArray(got.added) ? got.added.map((r, i) => ({ ...blank(`n${i + 1}`), ...r, key: `n${i + 1}` })) : [];
    state.nextNew = state.added.length + 1;
    // an edit kept for a row that is no longer in the import (a newer file was opened) is dropped
    for (const k of Object.keys(state.edits)) if (k.startsWith('b') && !baseByKey.has(k)) delete state.edits[k];
  }
  let timer = null;
  let saving = false; // while true the "Lưu" box says so, and stats() leaves it alone
  const savedText = () => (editCount() ? 'Đã lưu trên máy' : 'Chưa sửa gì');
  function save() {
    saving = true;
    $('stat-save').textContent = 'Đang lưu…';
    clearTimeout(timer);
    timer = setTimeout(() => {
      saving = false;
      try {
        localStorage.setItem(STORE, JSON.stringify({ edits: state.edits, removed: state.removed, added: state.added }));
        $('stat-save').textContent = savedText();
      } catch {
        $('stat-save').textContent = 'Không lưu được'; // a browser with storage off: the file still exports
      }
    }, 300);
  }
  const blank = (key) => ({ key, name: '', rank: '', className: '', daysInGuild: 0, status: '', since: '', seen: '', discord: '', inDiscord: false, uid: '' });

  const editsOf = (key) => state.edits[key] || null;
  const changed = (key, field) => {
    const e = editsOf(key);
    return !!e && Object.prototype.hasOwnProperty.call(e, field);
  };
  function valueOf(row, field) {
    const e = editsOf(row.key);
    return e && Object.prototype.hasOwnProperty.call(e, field) ? e[field] : row[field];
  }
  function setValue(row, field, value) {
    const orig = baseByKey.has(row.key) ? baseByKey.get(row.key)[field] : null;
    const same = baseByKey.has(row.key) && String(orig) === String(value);
    if (row.key.startsWith('n')) {
      const r = state.added.find((x) => x.key === row.key);
      if (r) r[field] = value;
    } else if (same) {
      const e = state.edits[row.key];
      if (e) {
        delete e[field];
        if (!Object.keys(e).length) delete state.edits[row.key];
      }
    } else {
      state.edits[row.key] = { ...(state.edits[row.key] || {}), [field]: value };
    }
    save();
  }
  // rows in export order: the import's order, rows taken off dropped, rows added by hand at the end
  function allRows() {
    const out = [];
    for (const r of base) {
      if (state.removed[r.key]) continue;
      const e = editsOf(r.key);
      out.push(e ? { ...r, ...e } : r);
    }
    for (const r of state.added) out.push(r);
    return out;
  }
  const editCount = () => Object.keys(state.edits).length + Object.keys(state.removed).length + state.added.length;

  // ---------- filter + sort ----------
  function shownRows() {
    const q = fold(view.q);
    let rows = allRows();
    if (q) rows = rows.filter((r) => fold(r.name).includes(q) || fold(r.rank).includes(q) || fold(r.discord).includes(q) || fold(r.className).includes(q));
    if (view.cls) rows = rows.filter((r) => r.className === view.cls);
    if (view.noDiscord) rows = rows.filter((r) => !r.inDiscord);
    if (view.editedOnly) rows = rows.filter((r) => editsOf(r.key) || r.key.startsWith('n'));
    const by = {
      name: (a, b) => fold(a.name).localeCompare(fold(b.name), 'vi'),
      rank: (a, b) => fold(a.rank).localeCompare(fold(b.rank), 'vi') || fold(a.name).localeCompare(fold(b.name), 'vi'),
      class: (a, b) => fold(a.className).localeCompare(fold(b.className), 'vi') || fold(a.name).localeCompare(fold(b.name), 'vi'),
      'days-desc': (a, b) => (Number(b.daysInGuild) || 0) - (Number(a.daysInGuild) || 0),
      'days-asc': (a, b) => (Number(a.daysInGuild) || 0) - (Number(b.daysInGuild) || 0),
      'off-desc': (a, b) => offRank(b) - offRank(a),
    }[view.sort];
    return by ? rows.slice().sort(by) : rows;
  }
  // "3 ngày trước" -> 3, "2 tuần trước" -> 14, Online -> 0, anything we do not know -> -1 (sorted last)
  function offRank(row) {
    const t = fold(row.status).replace(/\s+/g, ' ');
    if (!t) return -1;
    if (t === 'online' || t === 'dang online' || t === 'truc tuyen' || /^trong \d+ (gio|phut)$/.test(t)) return 0;
    const ago = /^(\d+) (giay|phut|gio|ngay|tuan|thang|nam) truoc$/.exec(t);
    if (!ago) return -1;
    const n = Number(ago[1]);
    return { giay: 0, phut: 0, gio: 0, ngay: n, tuan: 7 * n, thang: 30 * n, nam: 365 * n }[ago[2]];
  }

  // ---------- render ----------
  function cell(row, field, cls, extra = {}) {
    const input = el('input', {
      class: `cell ${cls}${changed(row.key, field) ? ' changed' : ''}`,
      value: String(valueOf(row, field)),
      'aria-label': extra['aria-label'] || cls,
      ...extra,
    });
    input.addEventListener('input', () => {
      const raw = field === 'daysInGuild' ? input.value : clip(input.value, field === 'name' ? NAME_MAX : TEXT_MAX);
      if (field === 'daysInGuild') {
        const n = Number(String(raw).replace(/[\s.,]/g, ''));
        const ok = raw === '' || (Number.isFinite(n) && n >= 0 && n <= DAYS_MAX);
        input.classList.toggle('bad', !ok);
        setValue(row, field, raw === '' ? 0 : ok ? Math.round(n) : raw);
      } else {
        if (input.value !== raw) input.value = raw;
        input.classList.toggle('bad', field === 'name' && raw === '');
        setValue(row, field, raw);
      }
      input.classList.toggle('changed', changed(row.key, field));
      if (field === 'className') {
        input.parentElement.style.setProperty('--c', classOf(raw).color);
        chips();
      }
      stats();
    });
    return input;
  }

  function render() {
    const rows = shownRows();
    const body = $('rows');
    body.textContent = '';
    rows.forEach((row, i) => {
      const c = classOf(valueOf(row, 'className'));
      const tr = el('tr');
      tr.append(el('td', { class: 'c-no' }, String(i + 1)));
      tr.append(el('td', { class: 'c-name' }, cell(row, 'name', 'name', { 'aria-label': 'Tên nhân vật', maxlength: String(NAME_MAX) }), row.key.startsWith('n') ? el('span', { class: 'new-badge' }, 'mới') : null));
      tr.append(el('td', {}, cell(row, 'rank', 'rank', { 'aria-label': 'Chức vụ', list: 'rank-list', maxlength: String(TEXT_MAX) })));
      tr.append(el('td', { class: 'cls-cell', style: `--c:${c.color}` }, cell(row, 'className', 'cls', { 'aria-label': 'Phái', list: 'class-list', maxlength: String(TEXT_MAX) })));
      tr.append(el('td', { class: 'c-num' }, cell(row, 'daysInGuild', 'days', { 'aria-label': 'Số ngày trong bang', inputmode: 'numeric' })));
      tr.append(el('td', {}, cell(row, 'status', 'status', { 'aria-label': 'Trạng thái trong game', list: 'status-list', maxlength: String(TEXT_MAX) })));
      tr.append(el('td', { class: `c-dim${row.since ? '' : ' unknown'}` }, dateText(row.since) || '—'));
      tr.append(el('td', { class: `c-dim${row.seen ? '' : ' unknown'}` }, row.seen ? dateText(row.seen) : row.status ? 'Không rõ' : '—'));
      tr.append(el('td', { class: 'c-dim' }, row.inDiscord ? el('span', { class: 'yes' }, '✔ ') : el('span', { class: 'no' }, '✘ '), row.inDiscord ? row.discord || 'Có' : 'Chưa'));
      tr.append(el('td', { class: 'c-dim' }, row.uid || '—'));
      const x = el('button', { class: 'x', type: 'button', title: `Bỏ ${row.name || 'dòng này'} khỏi danh sách`, 'aria-label': `Bỏ ${row.name || 'dòng này'} khỏi danh sách` }, '✕');
      x.addEventListener('click', () => removeRow(row));
      tr.append(el('td', { class: 'c-act' }, x));
      body.append(tr);
    });
    $('empty').hidden = rows.length > 0;
    stats();
    chips();
  }

  function stats() {
    const rows = allRows();
    $('stat-total').textContent = String(rows.length);
    $('stat-shown').textContent = String(shownRows().length);
    $('stat-edited').textContent = String(editCount());
    $('btn-export').textContent = `📤 Xuất danh sách (${rows.length} người)`;
    if (!saving) $('stat-save').textContent = savedText();
  }

  function chips() {
    const box = $('chips');
    box.textContent = '';
    const count = new Map();
    for (const r of allRows()) count.set(r.className, (count.get(r.className) || 0) + 1);
    const names = [...Object.keys(classes), ...[...count.keys()].filter((n) => n && !classes[n])];
    if (view.cls && !names.includes(view.cls)) names.push(view.cls);
    for (const name of names) {
      if (!count.get(name) && view.cls !== name) continue; // the chosen filter stays, so it can be switched off
      const c = classOf(name);
      const b = el('button', { class: 'chip', type: 'button', style: `--c:${c.color}`, 'aria-pressed': String(view.cls === name) }, c.icon ? el('img', { src: c.icon, alt: '' }) : null, name, el('span', { class: 'n' }, String(count.get(name) || 0)));
      b.addEventListener('click', () => {
        view.cls = view.cls === name ? '' : name;
        render();
      });
      box.append(b);
    }
  }

  function removeRow(row) {
    if (row.key.startsWith('n')) state.added = state.added.filter((r) => r.key !== row.key);
    else state.removed[row.key] = 1;
    save();
    render();
    toast(`Đã bỏ ${row.name || 'dòng trống'} khỏi danh sách. Người này sẽ bị tính là đã rời bang.`);
  }

  function addRow() {
    const key = `n${state.nextNew++}`;
    state.added.push(blank(key));
    view.q = '';
    $('search').value = '';
    view.cls = '';
    view.editedOnly = false;
    $('only-edited').checked = false;
    save();
    render();
    const inputs = $('rows').querySelectorAll('tr:last-child input.name');
    if (inputs.length) inputs[0].focus();
    toast('Đã thêm một dòng trống ở cuối bảng. Nhập tên nhân vật.');
  }

  // ---------- export ----------
  // Always every row, whatever is being filtered: the bot marks anyone missing from the file as having left the guild.
  function exportFile() {
    const rows = allRows();
    const bad = [];
    const members = rows.map((r, i) => {
      const name = clip(r.name, NAME_MAX);
      const days = Number(String(r.daysInGuild).replace(/[\s.,]/g, ''));
      if (!name) bad.push(`dòng ${i + 1}: thiếu tên`);
      else if (!Number.isFinite(days) || days < 0) bad.push(`${name}: số ngày "${String(r.daysInGuild).slice(0, 20)}" không phải số`);
      return { name, rank: clip(r.rank, TEXT_MAX), className: clip(r.className, TEXT_MAX), daysInGuild: Number.isFinite(days) && days >= 0 ? Math.round(days) : 0, status: clip(r.status, TEXT_MAX) };
    });
    if (bad.length) return toast(`Chưa xuất được — ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? `; và ${bad.length - 3} chỗ nữa` : ''}.`);
    if (!members.length) return toast('Danh sách đang trống, không có gì để xuất.');
    const file = { type: 'longlinh-danh-sach', v: 1, takenAt: DATA.takenAt || new Date().toISOString(), members };
    if (guild.id) file.guildId = String(guild.id);
    download(`${(DATA.fileBase || 'thanh-vien-bang')}.json`, JSON.stringify(file, null, 1));
    toast(`Đã tải file ${members.length} người. Gửi file này lên bot bằng 📤 Cập nhật danh sách.`);
  }
  function download(name, text) {
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function copyText() {
    const rows = allRows();
    const text = rows.map((r, i) => `${i + 1}. ${r.name} · ${r.rank || '—'} · ${r.className || '—'} · ${r.daysInGuild} ngày · ${r.status || '—'}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = el('textarea', { style: 'position:fixed;opacity:0' });
      t.value = text;
      document.body.append(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    toast(`Đã sao chép ${rows.length} dòng.`);
  }

  // ---------- open a saved file ----------
  $('file-open').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const got = JSON.parse(await f.text());
      if (got.type !== 'longlinh-danh-sach') return toast('File này không phải danh sách thành viên.');
      if (!Array.isArray(got.members) || !got.members.length) return toast('File không có thành viên nào.');
      state.edits = {};
      state.removed = {};
      state.added = [];
      state.nextNew = 1;
      // the file is read as the whole list: every base row off, every member of the file added by hand
      for (const r of base) state.removed[r.key] = 1;
      for (const m of got.members) {
        const key = `n${state.nextNew++}`;
        state.added.push({ ...blank(key), name: clip(m.name, NAME_MAX), rank: clip(m.rank, TEXT_MAX), className: clip(m.className, TEXT_MAX), daysInGuild: Number(m.daysInGuild) || 0, status: clip(m.status, TEXT_MAX) });
      }
      save();
      render();
      toast(`Đã mở file: ${got.members.length} người. Cột Discord và ID game trống vì file không chứa chúng.`);
    } catch {
      toast('Không đọc được file này.');
    }
  });

  // ---------- dialog + toast ----------
  function openDialog(...kids) {
    const box = $('dlg-box');
    box.textContent = '';
    box.append(...kids.filter(Boolean));
    $('dlg').hidden = false;
    const first = box.querySelector('input, button');
    if (first) first.focus();
  }
  const closeDialog = () => {
    $('dlg').hidden = true;
  };
  $('dlg').addEventListener('click', (e) => {
    if (e.target === $('dlg')) closeDialog();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeDialog();
      closeMenu();
    }
  });
  const sbtn = (label, onClick, cls = '') => {
    const b = el('button', { class: `sbtn ${cls}`, type: 'button' }, label);
    b.addEventListener('click', onClick);
    return b;
  };
  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 4200);
  }

  // ---------- menu ----------
  const menu = $('menu');
  const more = $('btn-more');
  function closeMenu() {
    menu.hidden = true;
    more.setAttribute('aria-expanded', 'false');
  }
  more.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    more.setAttribute('aria-expanded', String(!menu.hidden));
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-wrap')) closeMenu();
  });
  menu.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    closeMenu();
    const what = act.getAttribute('data-act');
    if (what === 'add') addRow();
    else if (what === 'open') $('file-open').click();
    else if (what === 'copy') copyText();
    else if (what === 'reset') {
      if (!editCount()) return toast('Chưa sửa gì cả.');
      openDialog(
        el('h3', {}, 'Bỏ hết chỗ đã sửa?'),
        el('small', {}, `Bảng về đúng như lúc bot gửi file (${base.length} người). ${editCount()} chỗ đã sửa sẽ mất.`),
        el('div', { class: 'srow' }, sbtn('Giữ lại', closeDialog), sbtn('Bỏ hết', () => {
          state.edits = {};
          state.removed = {};
          state.added = [];
          state.nextNew = 1;
          save();
          closeDialog();
          render();
          toast('Đã về bản gốc.');
        }, 'pr')),
      );
    }
  });
  $('btn-export').addEventListener('click', exportFile);
  $('search').addEventListener('input', (e) => {
    view.q = e.target.value;
    render();
  });
  $('sort').addEventListener('change', (e) => {
    view.sort = e.target.value;
    render();
  });
  $('only-nodiscord').addEventListener('change', (e) => {
    view.noDiscord = e.target.checked;
    render();
  });
  $('only-edited').addEventListener('change', (e) => {
    view.editedOnly = e.target.checked;
    render();
  });

  // ---------- start ----------
  function suggestions() {
    const put = (id, values) => {
      const box = $(id);
      box.textContent = '';
      for (const v of [...new Set(values)].filter(Boolean).slice(0, 60)) box.append(el('option', { value: v }));
    };
    put('class-list', [...Object.keys(classes), ...base.map((r) => r.className)]);
    put('rank-list', base.map((r) => r.rank));
    put('status-list', ['Online', ...base.map((r) => r.status)]);
  }
  const title = `Danh sách thành viên · ${guild.name || 'bang'}`;
  document.title = title;
  $('page-title').textContent = title;
  $('page-when').textContent = DATA.when ? `Đọc trong game lúc ${DATA.when} · ${base.length} người` : `${base.length} người`;
  $('hint').textContent = 'Bấm ô ở năm cột đầu để sửa (tự lưu), cột xám sửa trong Discord. Xong bấm 📤 Xuất danh sách rồi gửi bằng 📤 Cập nhật danh sách (file gồm cả danh sách, kể cả khi đang lọc).';
  load();
  suggestions();
  render();
})();
