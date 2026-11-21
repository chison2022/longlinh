// Xếp đội bang chiến (local, no server): the data comes from data.js (window.XEP_DOI_DATA); the lineup is saved in this browser
// (localStorage, one key per war) and can be copied as text for Discord or saved / opened as a .json file.
// A slot key is "g-p-s" (Nhóm, PT, ô; all from 1). state.slots: key -> member id.
(function () {
  'use strict';
  const DATA = window.XEP_DOI_DATA;
  if (!DATA) {
    document.body.innerHTML = '<p style="padding:24px;font:16px system-ui">Không tìm thấy data.js. Đặt file data.js cạnh index.html rồi mở lại.</p>';
    return;
  }
  const { war, layout, classes, members } = DATA;
  const byId = new Map(members.map((m) => [m.id, m]));
  const STORE = `xep-doi:${war.id}`;
  const TOTAL = layout.groups * layout.parties * layout.size;
  const DRAG_PX = 6;

  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role' || k === 'type' || k === 'title' || k === 'alt' || k === 'src' || k === 'tabindex') n.setAttribute(k, v);
      else n[k] = v;
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const classOf = (m) => classes[m.cls] || { tag: '?', color: '#9a9a9a', icon: '' };

  // ---------- state ----------
  const state = { slots: {}, selected: null, filter: '', classFilter: null };
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (saved && saved.slots) state.slots = clean(saved.slots);
    } catch { /* a broken save: start empty */ }
  }
  // keeps only slots that exist and members that exist, each member once
  function clean(slots) {
    const out = {};
    const seen = new Set();
    for (const [k, id] of Object.entries(slots || {})) {
      const [g, p, s] = k.split('-').map(Number);
      if (!(g >= 1 && g <= layout.groups && p >= 1 && p <= layout.parties && s >= 1 && s <= layout.size)) continue;
      if (!byId.has(id) || seen.has(id)) continue;
      seen.add(id);
      out[k] = id;
    }
    return out;
  }
  let saveTimer = null;
  function save() {
    $('stat-save').textContent = 'Đang lưu…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORE, JSON.stringify({ war: war.id, slots: state.slots, at: new Date().toISOString() }));
        $('stat-save').textContent = 'Đã lưu trên máy';
      } catch {
        $('stat-save').textContent = 'Chưa lưu được';
      }
    }, 300);
  }
  const placedIds = () => new Set(Object.values(state.slots));
  const slotOf = (id) => Object.keys(state.slots).find((k) => state.slots[k] === id) || null;

  // move member `id` to `key` (null = back to the pool). An occupied slot swaps: its person goes where `id` came from (or to the pool).
  function place(id, key) {
    const from = slotOf(id);
    if (from === key) return;
    if (from) delete state.slots[from];
    if (key) {
      const other = state.slots[key];
      state.slots[key] = id;
      if (other && other !== id) {
        if (from) state.slots[from] = other;
      }
    }
    state.selected = null;
    save();
    render();
  }

  // ---------- render ----------
  function personChip(m, { inSlot = false } = {}) {
    const c = classOf(m);
    const meta = [m.cls || 'Chưa rõ phái', m.role, m.note].filter(Boolean).join(' · '); // note: e.g. "chưa có tên game"
    return el(
      'button',
      {
        class: `person${state.selected === m.id ? ' selected' : ''}`,
        type: 'button',
        style: `--c:${c.color}`,
        'data-id': m.id,
        'aria-pressed': state.selected === m.id ? 'true' : 'false',
        title: inSlot ? `${m.name} · kéo để đổi chỗ, chạm để chọn` : `${m.name} · kéo vào ô của PT`,
      },
      c.icon ? el('img', { src: c.icon, alt: '' }) : el('span', { class: 'tag' }, c.tag),
      el('span', { class: 'who' }, el('span', { class: 'name' }, m.name), el('span', { class: 'meta' }, meta))
    );
  }

  function render() {
    const placed = placedIds();
    // board
    const board = $('board');
    board.replaceChildren();
    for (let g = 1; g <= layout.groups; g++) {
      const parties = el('div', { class: 'parties' });
      let groupCount = 0;
      for (let p = 1; p <= layout.parties; p++) {
        const list = [];
        const slots = [];
        for (let s = 1; s <= layout.size; s++) {
          const key = `${g}-${p}-${s}`;
          const m = byId.get(state.slots[key]);
          if (m) list.push(m);
          const slot = el('div', { class: `slot${m ? ' filled' : ''}${!m && state.selected ? ' target' : ''}`, 'data-slot': key, role: m ? null : 'button', tabindex: !m && state.selected ? '0' : null, 'aria-label': m ? null : `Ô trống ${s} của PT ${p}, Nhóm ${g}` }, m ? personChip(m, { inSlot: true }) : state.selected ? 'Đặt vào đây' : '+');
          slots.push(slot);
        }
        groupCount += list.length;
        const missing = layout.needs.filter((cls) => list.length && !list.some((m) => m.cls === cls)).map((cls) => (classes[cls] ? classes[cls].tag : cls));
        parties.append(
          el(
            'div',
            { class: 'pt' },
            el('div', { class: 'pt-head' }, el('h3', {}, `PT ${p}`), el('span', { class: 'pt-count' }, `${list.length}/${layout.size}`)),
            slots,
            missing.length ? el('div', { class: 'pt-warn' }, `Thiếu ${missing.join(', ')}`) : null
          )
        );
      }
      const max = layout.parties * layout.size;
      board.append(
        el(
          'article',
          { class: 'group' },
          el('div', { class: 'group-head' }, el('h2', {}, `Nhóm ${g}`), el('div', { class: 'group-bar', 'aria-hidden': 'true' }, el('i', { style: `width:${(groupCount / max) * 100}%` })), el('span', { class: 'group-count num' }, `${groupCount}/${max}`)),
          parties
        )
      );
    }
    // pool
    const q = state.filter.trim().toLowerCase();
    const left = members.filter((m) => !placed.has(m.id));
    const shown = left.filter((m) => (!state.classFilter || m.cls === state.classFilter) && (!q || m.name.toLowerCase().includes(q)));
    const pool = $('pool');
    pool.replaceChildren(...(shown.length ? shown.map((m) => el('li', {}, personChip(m))) : [el('li', { class: 'pool-empty' }, left.length ? 'Không có ai khớp bộ lọc.' : 'Đã xếp hết mọi người.')]));
    $('pool-count').textContent = left.length;
    // chips (counts of the people still to place)
    const chips = $('chips');
    chips.replaceChildren(
      ...Object.entries(classes)
        .map(([name, c]) => [name, c, left.filter((m) => m.cls === name).length])
        .filter(([, , n]) => n > 0 || state.classFilter)
        .map(([name, c, n]) => el('button', { class: 'chip', type: 'button', style: `--c:${c.color}`, 'aria-pressed': state.classFilter === name ? 'true' : 'false', 'data-cls': name, title: `Chỉ hiện ${name}` }, el('img', { src: c.icon, alt: '' }), `${c.tag} ${n}`))
    );
    // header
    $('stat-placed').textContent = `${placed.size}/${TOTAL}`;
    $('stat-left').textContent = left.length;
  }

  // ---------- toast ----------
  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  // ---------- pointer: drag, or tap to select then tap a slot ----------
  let press = null; // { id, x, y, chip, ghost, over }
  document.addEventListener('pointerdown', (e) => {
    const chip = e.target.closest('.person');
    if (!chip || e.button > 0) return;
    press = { id: chip.dataset.id, x: e.clientX, y: e.clientY, chip, ghost: null, over: null };
  });
  document.addEventListener('pointermove', (e) => {
    if (!press) return;
    if (!press.ghost) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_PX) return;
      press.ghost = press.chip.cloneNode(true);
      press.ghost.classList.add('ghost');
      press.ghost.classList.remove('selected');
      document.body.append(press.ghost);
      press.chip.classList.add('dragging');
    }
    press.ghost.style.left = `${e.clientX - 100}px`;
    press.ghost.style.top = `${e.clientY - 22}px`;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const target = under && (under.closest('[data-slot]') || under.closest('[data-drop="pool"]'));
    if (press.over !== target) {
      if (press.over) press.over.classList.remove('over');
      press.over = target;
      if (target) target.classList.add('over');
    }
  });
  function endPress(e, cancelled) {
    if (!press) return;
    const p = press;
    press = null;
    if (p.over) p.over.classList.remove('over');
    if (p.ghost) {
      p.ghost.remove();
      p.chip.classList.remove('dragging');
      if (cancelled || !p.over) return;
      if (p.over.dataset.slot) place(p.id, p.over.dataset.slot);
      else place(p.id, null);
      return;
    }
    if (cancelled) return;
    // a tap on a placed person while someone else is selected: the selected one takes that place (a swap)
    const there = slotOf(p.id);
    if (state.selected && state.selected !== p.id && there) {
      place(state.selected, there);
      return;
    }
    // a tap: select / unselect (an empty slot tap is handled by click)
    state.selected = state.selected === p.id ? null : p.id;
    render();
    if (state.selected) toast('Chạm ô trống của PT để xếp, hoặc chạm người khác trong PT để đổi chỗ.');
  }
  document.addEventListener('pointerup', (e) => endPress(e, false));
  document.addEventListener('pointercancel', (e) => endPress(e, true));

  // a tap on a slot while someone is selected: place / swap
  document.addEventListener('click', (e) => {
    const slot = e.target.closest('[data-slot]');
    if (!slot || !state.selected) return;
    const inside = state.slots[slot.dataset.slot];
    if (inside === state.selected) return;
    if (inside && e.target.closest('.person')) {
      // tapping a placed person while another is selected: swap them
      place(state.selected, slot.dataset.slot);
      return;
    }
    if (!inside) place(state.selected, slot.dataset.slot);
  });
  // keyboard: Enter / Space on an empty target slot
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.selected) {
        state.selected = null;
        render();
      }
      closeMenu();
      return;
    }
    const slot = e.target.closest && e.target.closest('.slot.target');
    if (slot && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      place(state.selected, slot.dataset.slot);
    }
  });
  // the pool: a tap there while a placed person is selected sends them back
  $('pool').addEventListener('click', (e) => {
    if (state.selected && slotOf(state.selected) && !e.target.closest('.person')) place(state.selected, null);
  });

  // ---------- filters ----------
  $('search').addEventListener('input', (e) => {
    state.filter = e.target.value;
    render();
  });
  $('chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.classFilter = state.classFilter === chip.dataset.cls ? null : chip.dataset.cls;
    render();
  });

  // ---------- auto fill: every PT first gets one of each needed class, then the rest round robin ----------
  function autoFill() {
    const placed = placedIds();
    const left = members.filter((m) => !placed.has(m.id));
    const shuffle = (a) => {
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    shuffle(left);
    const parties = [];
    for (let g = 1; g <= layout.groups; g++) for (let p = 1; p <= layout.parties; p++) parties.push([g, p]);
    const free = (g, p) => {
      for (let s = 1; s <= layout.size; s++) if (!state.slots[`${g}-${p}-${s}`]) return `${g}-${p}-${s}`;
      return null;
    };
    const has = (g, p, cls) => Array.from({ length: layout.size }, (_, i) => byId.get(state.slots[`${g}-${p}-${i + 1}`])).some((m) => m && m.cls === cls);
    let n = 0;
    // only parties that will hold people: as many as the people need, filled in order
    const needed = Math.ceil((placed.size + left.length) / layout.size);
    const used = parties.slice(0, Math.max(needed, 1));
    for (const cls of layout.needs) {
      for (const [g, p] of used) {
        if (has(g, p, cls)) continue;
        const i = left.findIndex((m) => m.cls === cls);
        const key = free(g, p);
        if (i < 0 || !key) continue;
        state.slots[key] = left.splice(i, 1)[0].id;
        n++;
      }
    }
    let turn = 0;
    while (left.length) {
      let key = null;
      for (let tries = 0; tries < used.length && !key; tries++) {
        const [g, p] = used[turn++ % used.length];
        key = free(g, p);
      }
      if (!key) break;
      state.slots[key] = left.shift().id;
      n++;
    }
    state.selected = null;
    save();
    render();
    toast(n ? `Đã xếp tự động ${n} người. Kéo để chỉnh lại.` : 'Không còn ô trống hoặc người để xếp.');
  }

  // ---------- copy as text (Discord) ----------
  function lineupText() {
    const lines = [`**${war.title}**`];
    for (let g = 1; g <= layout.groups; g++) {
      const parts = [];
      for (let p = 1; p <= layout.parties; p++) {
        const names = [];
        for (let s = 1; s <= layout.size; s++) {
          const m = byId.get(state.slots[`${g}-${p}-${s}`]);
          if (m) names.push(`${m.name} (${classOf(m).tag})`);
        }
        if (names.length) parts.push(`PT ${p}: ${names.join(', ')}`);
      }
      if (parts.length) lines.push('', `__Nhóm ${g}__`, ...parts);
    }
    const left = members.filter((m) => !placedIds().has(m.id));
    if (left.length) lines.push('', `Chưa xếp (${left.length}): ${left.map((m) => m.name).join(', ')}`);
    return lines.join('\n');
  }
  async function copyText() {
    const text = lineupText();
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
    toast('Đã sao chép đội hình. Dán vào Discord là xong.');
  }

  // ---------- file save / open ----------
  function saveFile() {
    const blob = new Blob([JSON.stringify({ war: war.id, title: war.title, slots: state.slots, savedAt: new Date().toISOString() }, null, 1)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `doi-hinh-${war.id.slice(-6)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Đã tải file đội hình.');
  }
  $('file-open').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const got = JSON.parse(await file.text());
      if (got.war && got.war !== war.id) return toast('File này là đội hình của trận khác.');
      state.slots = clean(got.slots);
      save();
      render();
      toast('Đã mở file đội hình.');
    } catch {
      toast('Không đọc được file này.');
    }
  });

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
    if (act.dataset.act === 'fill') autoFill();
    else if (act.dataset.act === 'save') saveFile();
    else if (act.dataset.act === 'open') $('file-open').click();
    else if (act.dataset.act === 'clear') {
      if (!Object.keys(state.slots).length) return toast('Bảng đang trống.');
      if (!confirm('Xoá hết đội hình đang xếp?')) return;
      state.slots = {};
      state.selected = null;
      save();
      render();
      toast('Đã xoá hết. Xếp lại từ đầu.');
    }
  });
  $('btn-copy').addEventListener('click', copyText);

  // ---------- start ----------
  document.title = `Xếp đội · ${war.title}`;
  $('war-title').textContent = `Xếp đội · ${war.title}`;
  $('war-when').textContent = `${war.when} · ${members.length} người báo danh`;
  load();
  render();
})();
