// Xếp đội bang chiến (local, no server): the data comes from data.js (window.XEP_DOI_DATA); the lineup is saved in this browser
// (localStorage, one key per war) and can be copied as text for Discord or saved / opened as a .json file.
// A slot key is "g-p-s" (Nhóm, PT, ô; all from 1). state.slots: key -> member id.
// Besides the places, the board keeps what the Activity board had: a task per person (default = the role they picked when they
// registered), a note per PT, lead positions (one person each) and a captain per PT, people added by hand and people taken off.
(function () {
  'use strict';
  const DATA = window.XEP_DOI_DATA;
  if (!DATA) {
    document.body.innerHTML = '<p style="padding:24px;font:16px system-ui">Không tìm thấy data.js. Đặt file data.js cạnh index.html rồi mở lại.</p>';
    return;
  }
  const { war, layout, classes } = DATA;
  const STORE = `xep-doi:${war.id}`;
  const TOTAL = layout.groups * layout.parties * layout.size;
  const DRAG_PX = 6;
  const NOTE_MAX = 80;
  const LABEL_MAX = 30;
  const MAX_CUSTOM = 10;

  // built-in tasks = the four roles a member can pick when registering (same keys as the bot)
  const BUILTIN_TASKS = [
    { key: 'def', label: 'Def', emoji: '🛡️', color: '#5b8def' },
    { key: 'cong', label: 'Công', emoji: '⚔️', color: '#ef5b5b' },
    { key: 'daytru', label: 'Đẩy trụ', emoji: '🗼', color: '#f0a53a' },
    { key: 'vattu', label: 'Vật tư', emoji: '📦', color: '#3fb97a' },
  ];
  // lead positions: one person each per war
  const BUILTIN_LEADS = [
    { key: 'tong', label: 'Lead tổng', emoji: '👑' },
    { key: 'mid', label: 'Lead mid', emoji: '⚔️' },
    { key: 'vattu', label: 'Lead vật tư', emoji: '📦' },
    { key: 'def', label: 'Lead def', emoji: '🛡️' },
    { key: 'daytru', label: 'Lead đẩy trụ', emoji: '🗼' },
  ];
  const CUSTOM_COLORS = ['#b36bf2', '#2dc4c4', '#e86bb0', '#a3b83f', '#7d8cff'];
  const hashColor = (key) => {
    let n = 0;
    for (const ch of String(key)) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
    return CUSTOM_COLORS[n % CUSTOM_COLORS.length];
  };

  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role' || k === 'type' || k === 'title' || k === 'alt' || k === 'src' || k === 'tabindex' || k === 'placeholder' || k === 'maxlength' || k === 'for' || k === 'id') n.setAttribute(k, v);
      else n[k] = v;
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const classOf = (m) => classes[m.cls] || { tag: (m.cls || '?').slice(0, 2).toUpperCase(), color: '#9a9a9a', icon: '' };
  const clip = (s, max) => String(s || '').replace(/@/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

  // ---------- state ----------
  const state = {
    slots: {},
    tasks: {}, // member id -> task key ('' = none); absent = their own wish
    notes: {}, // 'g-p' -> note
    names: {}, // 'g-p' -> the PT's name, e.g. "Đoàn Thủ"
    leads: {}, // lead key -> member id
    captains: [], // member ids (one per PT)
    extra: [], // people added by hand: { id, name, cls, manual: true }
    removed: [], // member ids taken off the list
    customTasks: [], // { key, label }
    customLeads: [], // { key, label }
    selected: null,
    filter: '',
    classFilter: null,
    sort: 'order',
  };
  const allTasks = () => [...BUILTIN_TASKS, ...state.customTasks.map((t) => ({ ...t, emoji: '', color: hashColor(t.key) }))];
  const allLeads = () => [...BUILTIN_LEADS, ...state.customLeads.map((l) => ({ ...l, emoji: '⭐' }))];
  const everyone = () => [...DATA.members, ...state.extra];
  const members = () => everyone().filter((m) => !state.removed.includes(m.id));
  const memberOf = (id) => everyone().find((m) => m.id === id) || null;

  const SAVED_KEYS = ['slots', 'tasks', 'notes', 'names', 'leads', 'captains', 'extra', 'removed', 'customTasks', 'customLeads'];
  const snapshot = () => Object.fromEntries(SAVED_KEYS.map((k) => [k, state[k]]));
  // takes a saved object (browser or .json file), keeping only what still makes sense for this war's data
  function restore(saved) {
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    const arr = (v) => (Array.isArray(v) ? v : []);
    state.customTasks = arr(saved.customTasks).filter((t) => t && t.key && t.label).slice(0, MAX_CUSTOM).map((t) => ({ key: String(t.key), label: clip(t.label, LABEL_MAX) }));
    state.customLeads = arr(saved.customLeads).filter((t) => t && t.key && t.label).slice(0, MAX_CUSTOM).map((t) => ({ key: String(t.key), label: clip(t.label, LABEL_MAX) }));
    state.extra = arr(saved.extra).filter((m) => m && m.id && m.name).map((m) => ({ id: String(m.id), name: clip(m.name, 40), cls: String(m.cls || ''), manual: true }));
    const known = new Set(everyone().map((m) => m.id));
    state.removed = arr(saved.removed).filter((id) => known.has(id));
    const live = new Set(members().map((m) => m.id));
    state.slots = cleanSlots(saved.slots, live);
    const taskKeys = new Set(['', ...allTasks().map((t) => t.key)]);
    state.tasks = Object.fromEntries(Object.entries(obj(saved.tasks)).filter(([id, k]) => known.has(id) && taskKeys.has(k)));
    state.notes = Object.fromEntries(Object.entries(obj(saved.notes)).map(([k, v]) => [k, clip(v, NOTE_MAX)]).filter(([k, v]) => /^\d+-\d+$/.test(k) && v));
    state.names = Object.fromEntries(Object.entries(obj(saved.names)).map(([k, v]) => [k, clip(v, LABEL_MAX)]).filter(([k, v]) => /^\d+-\d+$/.test(k) && v));
    const leadKeys = new Set(allLeads().map((l) => l.key));
    state.leads = Object.fromEntries(Object.entries(obj(saved.leads)).filter(([k, id]) => leadKeys.has(k) && live.has(id)));
    state.captains = arr(saved.captains).filter((id) => live.has(id));
  }
  // keeps only slots that exist and members that exist, each member once
  function cleanSlots(slots, live) {
    const out = {};
    const seen = new Set();
    for (const [k, id] of Object.entries(slots || {})) {
      const [g, p, s] = k.split('-').map(Number);
      if (!(g >= 1 && g <= layout.groups && p >= 1 && p <= layout.parties && s >= 1 && s <= layout.size)) continue;
      if (!live.has(id) || seen.has(id)) continue;
      seen.add(id);
      out[k] = id;
    }
    return out;
  }
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (saved) restore(saved);
      else if (DATA.preset) restore(DATA.preset); // a lineup prepared in the file itself (used until something is changed)
    } catch {
      if (DATA.preset) restore(DATA.preset); // a broken save: the prepared lineup, or empty
    }
  }
  let saveTimer = null;
  function save() {
    $('stat-save').textContent = 'Đang lưu…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORE, JSON.stringify({ war: war.id, ...snapshot(), at: new Date().toISOString() }));
        $('stat-save').textContent = 'Đã lưu trên máy';
      } catch {
        $('stat-save').textContent = 'Chưa lưu được';
      }
    }, 300);
  }
  const commit = () => {
    save();
    render();
  };
  const placedIds = () => new Set(Object.values(state.slots));
  const slotOf = (id) => Object.keys(state.slots).find((k) => state.slots[k] === id) || null;
  const ptOf = (id) => {
    const k = slotOf(id);
    return k ? k.split('-').slice(0, 2).join('-') : null;
  };

  // ---------- tasks, leads, Tuyến Khiên ----------
  const taskKeyOf = (m) => (Object.prototype.hasOwnProperty.call(state.tasks, m.id) ? state.tasks[m.id] : m.wish || '');
  const taskOf = (m) => allTasks().find((t) => t.key === taskKeyOf(m)) || null;
  const leadsOf = (id) => allLeads().filter((l) => state.leads[l.key] === id);
  const isCaptain = (id) => state.captains.includes(id) && Boolean(slotOf(id));
  const matesOf = (id) => {
    const group = (DATA.linkGroups || []).find((g) => g.includes(id));
    return group ? group.filter((x) => x !== id).map((x) => memberOf(x)).filter(Boolean) : [];
  };

  // move member `id` to `key` (null = back to the pool). An occupied slot swaps: its person goes where `id` came from (or to the pool).
  function place(id, key) {
    const from = slotOf(id);
    if (from === key) return;
    if (from) delete state.slots[from];
    if (key) {
      const other = state.slots[key];
      state.slots[key] = id;
      if (other && other !== id && from) state.slots[from] = other;
    }
    // a captain who changes PT stops being captain if the new PT already has one
    for (const c of [id]) if (state.captains.includes(c) && ptOf(c) && state.captains.some((x) => x !== c && ptOf(x) === ptOf(c))) state.captains = state.captains.filter((x) => x !== c);
    state.selected = null;
    commit();
  }

  // ---------- render ----------
  const pill = (t) => el('span', { class: 'pill', style: `--t:${t.color}`, title: `Nhiệm vụ: ${t.label}` }, t.label);
  function personChip(m, { inSlot = false } = {}) {
    const c = classOf(m);
    const t = taskOf(m);
    const mates = matesOf(m.id);
    const leads = leadsOf(m.id);
    const meta = inSlot
      ? [el('span', {}, m.cls || 'Chưa rõ phái'), t ? pill(t) : el('span', { class: 'pill none' }, 'Chưa giao')]
      : [[m.cls || 'Chưa rõ phái', m.role, m.note].filter(Boolean).join(' · ')];
    const tips = [m.name, m.cls, m.note, mates.length ? `🔗 Tuyến Khiên với: ${mates.map((x) => x.name).join(', ')}` : '', m.manual ? 'Thêm tay' : ''].filter(Boolean).join('\n');
    return el(
      'div',
      {
        class: `person${state.selected === m.id ? ' selected' : ''}`,
        role: 'button',
        tabindex: '0',
        style: `--c:${c.color}`,
        'data-id': m.id,
        'aria-pressed': state.selected === m.id ? 'true' : 'false',
        title: tips,
      },
      c.icon ? el('img', { src: c.icon, alt: '' }) : el('span', { class: 'tag' }, c.tag),
      el(
        'span',
        { class: 'who' },
        el(
          'span',
          { class: 'name' },
          el('span', { class: 'nm' }, m.name),
          mates.length ? el('span', { class: 'tk', 'aria-label': 'Tuyến Khiên' }, '🔗') : null,
          m.manual ? el('span', { class: 'manual' }, 'tay') : null,
          inSlot && isCaptain(m.id) ? el('span', { class: 'lead cap' }, '⭐ Đội trưởng') : null,
          inSlot ? leads.map((l) => el('span', { class: `lead${l.key === 'tong' ? ' top' : ''}` }, `${l.emoji} ${l.label}`)) : null
        ),
        el('span', { class: 'meta' }, meta)
      ),
      inSlot ? null : el('button', { class: 'x', type: 'button', title: 'Bỏ khỏi danh sách', 'aria-label': `Bỏ ${m.name} khỏi danh sách`, 'data-remove': m.id }, '✖')
    );
  }

  function render() {
    const list = members();
    const byId = new Map(list.map((m) => [m.id, m]));
    const placed = placedIds();
    // leads strip
    $('leads').replaceChildren(
      el('b', {}, 'Lead:'),
      ...allLeads().map((l) => {
        const m = byId.get(state.leads[l.key]);
        return el('span', { class: `lchip${m ? '' : ' miss'}` }, `${l.emoji} ${l.label}`, el('span', {}, m ? m.name : 'chưa có'));
      })
    );
    // board
    const board = $('board');
    board.replaceChildren();
    for (let g = 1; g <= layout.groups; g++) {
      const parties = el('div', { class: 'parties' });
      let groupCount = 0;
      for (let p = 1; p <= layout.parties; p++) {
        const ptKey = `${g}-${p}`;
        const inPt = [];
        const slots = [];
        for (let s = 1; s <= layout.size; s++) {
          const key = `${g}-${p}-${s}`;
          const m = byId.get(state.slots[key]);
          if (m) inPt.push(m);
          slots.push(el('div', { class: `slot${m ? ' filled' : ''}${!m && state.selected ? ' target' : ''}`, 'data-slot': key, role: m ? null : 'button', tabindex: !m && state.selected ? '0' : null, 'aria-label': m ? null : `Ô trống ${s} của PT ${p}, Nhóm ${g}` }, m ? personChip(m, { inSlot: true }) : state.selected ? 'Đặt vào đây' : '+'));
        }
        groupCount += inPt.length;
        const missing = layout.needs.filter((cls) => inPt.length && !inPt.some((m) => m.cls === cls)).map((cls) => (classes[cls] ? classes[cls].tag : cls));
        const note = state.notes[ptKey] || '';
        parties.append(
          el(
            'div',
            { class: 'pt' },
            el('div', { class: 'pt-head' }, el('button', { class: 'pt-name', type: 'button', 'data-name': ptKey, title: 'Đặt tên PT (vd: Đoàn Thủ)' }, el('h3', {}, `PT ${p}`, state.names[ptKey] ? el('span', {}, ` (${state.names[ptKey]})`) : null)), el('span', { class: 'pt-count' }, `${inPt.length}/${layout.size}`)),
            slots,
            el('button', { class: `note${note ? '' : ' empty'}`, type: 'button', 'data-note': ptKey, title: 'Ghi chú PT' }, '📝 ', note ? el('b', {}, note) : 'Thêm ghi chú PT'),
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
    const left = list.filter((m) => !placed.has(m.id));
    let shown = left.filter((m) => (!state.classFilter || m.cls === state.classFilter) && (!q || m.name.toLowerCase().includes(q)));
    if (state.sort === 'class') {
      const order = Object.keys(classes);
      shown = [...shown].sort((a, b) => order.indexOf(a.cls) - order.indexOf(b.cls));
    }
    $('pool').replaceChildren(...(shown.length ? shown.map((m) => el('li', {}, personChip(m))) : [el('li', { class: 'pool-empty' }, left.length ? 'Không có ai khớp bộ lọc.' : 'Đã xếp hết mọi người.')]));
    $('pool-count').textContent = left.length;
    $('chips').replaceChildren(
      ...Object.entries(classes)
        .map(([name, c]) => [name, c, left.filter((m) => m.cls === name).length])
        .filter(([, , n]) => n > 0 || state.classFilter)
        .map(([name, c, n]) => el('button', { class: 'chip', type: 'button', style: `--c:${c.color}`, 'aria-pressed': state.classFilter === name ? 'true' : 'false', 'data-cls': name, title: `Chỉ hiện ${name}` }, c.icon ? el('img', { src: c.icon, alt: '' }) : null, `${c.tag} ${n}`))
    );
    const removedBtn = $('btn-removed');
    removedBtn.hidden = !state.removed.length;
    removedBtn.textContent = `🗑 Đã bỏ (${state.removed.length})`;
    // header
    $('stat-placed').textContent = `${placed.size}/${TOTAL}`;
    $('stat-left').textContent = left.length;
    $('stat-task').textContent = list.filter((m) => placed.has(m.id) && !taskOf(m)).length;
  }

  // ---------- toast ----------
  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- dialogs ----------
  const dlg = $('dlg');
  const box = $('dlg-box');
  let dlgReturn = null;
  function openDialog(...content) {
    dlgReturn = document.activeElement;
    box.replaceChildren(...content.flat(3).filter((x) => x != null && x !== false));
    dlg.hidden = false;
    const first = box.querySelector('input, button.on, button');
    if (first) first.focus();
  }
  function closeDialog() {
    if (dlg.hidden) return;
    dlg.hidden = true;
    box.replaceChildren();
    if (dlgReturn && dlgReturn.isConnected) dlgReturn.focus();
  }
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) closeDialog();
  });
  const row = (...kids) => el('div', { class: 'srow' }, kids);
  const sbtn = (label, onclick, cls = '') => el('button', { class: `sbtn ${cls}`, type: 'button', onclick }, label);

  // tap on a placed person: task, lead, captain, remove, move
  function personMenu(id) {
    const m = memberOf(id);
    if (!m) return;
    const mates = matesOf(id);
    const current = taskKeyOf(m);
    const wish = BUILTIN_TASKS.find((t) => t.key === m.wish);
    const setTask = (key) => {
      if (key === (m.wish || '')) delete state.tasks[id];
      else state.tasks[id] = key;
      closeDialog();
      commit();
    };
    const setLead = (key) => {
      if (key === null) {
        for (const k of Object.keys(state.leads)) if (state.leads[k] === id) delete state.leads[k];
      } else if (state.leads[key] === id) delete state.leads[key];
      else state.leads[key] = id;
      closeDialog();
      commit();
    };
    const setCaptain = () => {
      const pt = ptOf(id);
      if (state.captains.includes(id)) state.captains = state.captains.filter((x) => x !== id);
      else state.captains = [...state.captains.filter((x) => ptOf(x) !== pt), id];
      closeDialog();
      commit();
    };
    openDialog(
      mates.length ? el('div', { class: 'tkline' }, `🔗 Tuyến Khiên với: ${mates.map((x) => x.name).join(', ')}`) : null,
      el('h3', {}, m.name),
      el('small', {}, [m.cls, m.note, wish ? `muốn: ${wish.label}` : '', m.manual ? 'thêm tay' : ''].filter(Boolean).join(' · ')),
      el('h4', {}, 'Nhiệm vụ'),
      el(
        'div',
        { class: 'tgrid' },
        allTasks().map((t) => el('button', { type: 'button', class: current === t.key ? 'on' : '', style: `--t:${t.color}`, onclick: () => setTask(t.key) }, el('i'), `${t.emoji ? `${t.emoji} ` : ''}${t.label}`)),
        el('button', { type: 'button', class: `none${current === '' ? ' on' : ''}`, onclick: () => setTask('') }, el('i'), 'Chưa giao')
      ),
      el('h4', {}, 'Chức lead (không bắt buộc)'),
      el(
        'div',
        { class: 'lgrid' },
        allLeads().map((l) => {
          const holder = memberOf(state.leads[l.key]);
          return el('button', { type: 'button', class: holder && holder.id === id ? 'on' : '', onclick: () => setLead(l.key) }, `${l.emoji} ${l.label}`, holder && holder.id !== id ? el('small', {}, ` · đang: ${holder.name}`) : null);
        }),
        el('button', { type: 'button', class: isCaptain(id) ? 'on' : '', onclick: setCaptain }, '⭐ Đội trưởng PT'),
        el('button', { type: 'button', onclick: () => setLead(null) }, 'Không giữ chức lead')
      ),
      row(
        sbtn('✖ Bỏ khỏi danh sách', () => askRemove(id), 'dg'),
        sbtn('↔ Chuyển chỗ', () => {
          closeDialog();
          state.selected = id;
          render();
          toast('Chạm ô trống để chuyển, hoặc chạm một người để đổi chỗ.');
        }),
        sbtn('Về Chưa xếp', () => {
          closeDialog();
          place(id, null);
        }),
        sbtn('Đóng', closeDialog)
      )
    );
  }

  function askRemove(id) {
    const m = memberOf(id);
    if (!m) return;
    openDialog(
      el('h3', {}, `Bỏ ${m.name} khỏi danh sách?`),
      el('small', {}, 'Người này rời khỏi PT và cột Chưa xếp. Khôi phục được ở 🗑 Đã bỏ.'),
      row(sbtn('Huỷ', closeDialog), sbtn('Bỏ khỏi danh sách', () => {
        const from = slotOf(id);
        if (from) delete state.slots[from];
        for (const k of Object.keys(state.leads)) if (state.leads[k] === id) delete state.leads[k];
        state.captains = state.captains.filter((x) => x !== id);
        if (m.manual) state.extra = state.extra.filter((x) => x.id !== id);
        else state.removed = [...state.removed, id];
        if (state.selected === id) state.selected = null;
        closeDialog();
        commit();
        toast(m.manual ? `Đã xoá ${m.name}.` : `Đã bỏ ${m.name}. Xem lại ở 🗑 Đã bỏ.`);
      }, 'pr'))
    );
  }

  function removedDialog() {
    if (!state.removed.length) return closeDialog();
    openDialog(
      el('h3', {}, `Đã bỏ (${state.removed.length})`),
      el('small', {}, 'Người bạn bỏ khỏi danh sách trận này. Khôi phục là về cột Chưa xếp.'),
      state.removed.map((id) => {
        const m = memberOf(id);
        return el('div', { class: 'trow', style: `--t:${classOf(m).color}` }, el('i'), `${m.name} · ${m.cls || 'Chưa rõ phái'}`, el('span', { class: 'k' }, sbtn('Khôi phục', () => {
          state.removed = state.removed.filter((x) => x !== id);
          commit();
          removedDialog();
        })));
      }),
      row(sbtn('Xong', closeDialog))
    );
  }

  function addDialog() {
    const name = el('input', { id: 'add-name', maxlength: '40', placeholder: 'Tên trong game' });
    const cls = el('select', { id: 'add-cls' }, Object.keys(classes).map((c) => el('option', { value: c }, c)));
    const err = el('p', { class: 'err' });
    const submit = () => {
      const n = clip(name.value, 40);
      if (!n) {
        err.textContent = 'Nhập tên.';
        return name.focus();
      }
      if (everyone().some((m) => m.name.toLowerCase() === n.toLowerCase() && !state.removed.includes(m.id))) {
        err.textContent = 'Đã có người tên này.';
        return name.focus();
      }
      state.extra = [...state.extra, { id: `tay-${Date.now().toString(36)}`, name: n, cls: cls.value, manual: true }];
      closeDialog();
      commit();
      toast(`Đã thêm ${n} vào cột Chưa xếp.`);
    };
    name.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
    openDialog(
      el('h3', {}, 'Thêm người'),
      el('small', {}, 'Người không bấm báo danh nhưng vẫn đi. Bot sẽ không có nút "Xem PT của tôi" cho họ.'),
      el('label', { class: 'field', for: 'add-name' }, 'Tên', name),
      el('label', { class: 'field', for: 'add-cls' }, 'Phái', cls),
      err,
      row(sbtn('Huỷ', closeDialog), sbtn('Thêm', submit, 'pr'))
    );
  }

  // the guild's own tasks and lead positions (the built-ins cannot be removed)
  function tasksDialog() {
    const err = el('p', { class: 'err' });
    const adder = (kind) => {
      const input = el('input', { maxlength: String(LABEL_MAX), placeholder: kind === 'task' ? 'vd: Cướp cờ' : 'vd: Lead cướp cờ' });
      const add = () => {
        const label = clip(input.value, LABEL_MAX);
        const list = kind === 'task' ? state.customTasks : state.customLeads;
        const all = kind === 'task' ? allTasks() : allLeads();
        if (!label) return input.focus();
        if (list.length >= MAX_CUSTOM) return (err.textContent = `Tối đa ${MAX_CUSTOM} mục tự thêm.`);
        if (all.some((t) => t.label.toLowerCase() === label.toLowerCase())) return (err.textContent = 'Đã có mục trùng tên.');
        const key = `rieng-${Date.now().toString(36)}`;
        if (kind === 'task') state.customTasks = [...state.customTasks, { key, label }];
        else state.customLeads = [...state.customLeads, { key, label }];
        commit();
        tasksDialog();
      };
      input.addEventListener('keydown', (e) => e.key === 'Enter' && add());
      return el('div', { class: 'addrow' }, input, sbtn('Thêm', add, 'pr'));
    };
    const drop = (kind, key) => {
      if (kind === 'task') {
        state.customTasks = state.customTasks.filter((t) => t.key !== key);
        for (const id of Object.keys(state.tasks)) if (state.tasks[id] === key) state.tasks[id] = '';
      } else {
        state.customLeads = state.customLeads.filter((t) => t.key !== key);
        delete state.leads[key];
      }
      commit();
      tasksDialog();
    };
    const inUse = (key) => Object.values(state.tasks).filter((k) => k === key).length;
    openDialog(
      el('h3', {}, 'Nhiệm vụ & chức lead'),
      el('small', {}, 'Nhiệm vụ có sẵn là 4 vai trò lúc báo danh. Mục tự thêm lưu trên máy này và trong file đội hình (.json).'),
      el('h4', {}, 'Nhiệm vụ'),
      allTasks().map((t) => el('div', { class: 'trow', style: `--t:${t.color}` }, el('i'), `${t.emoji ? `${t.emoji} ` : ''}${t.label}`, el('span', { class: 'k' }, BUILTIN_TASKS.includes(t) ? 'có sẵn' : [`${inUse(t.key)} người`, sbtn('Xoá', () => drop('task', t.key), 'dg')]))),
      adder('task'),
      el('h4', {}, 'Chức lead (mỗi chức 1 người)'),
      allLeads().map((l) => el('div', { class: 'trow' }, `${l.emoji} ${l.label}`, el('span', { class: 'k' }, BUILTIN_LEADS.includes(l) ? 'có sẵn' : sbtn('Xoá', () => drop('lead', l.key), 'dg')))),
      el('div', { class: 'trow' }, '⭐ Đội trưởng PT', el('span', { class: 'k' }, 'có sẵn · 1 người mỗi PT')),
      adder('lead'),
      err,
      row(sbtn('Xong', closeDialog))
    );
  }

  function noteDialog(ptKey) {
    const [g, p] = ptKey.split('-');
    const input = el('input', { id: 'note-input', maxlength: String(NOTE_MAX), placeholder: 'vd: giữ trụ giữa', value: state.notes[ptKey] || '' });
    const done = () => {
      const v = clip(input.value, NOTE_MAX);
      if (v) state.notes[ptKey] = v;
      else delete state.notes[ptKey];
      closeDialog();
      commit();
    };
    input.addEventListener('keydown', (e) => e.key === 'Enter' && done());
    openDialog(el('h3', {}, `Ghi chú Nhóm ${g} · PT ${p}`), el('small', {}, `Tối đa ${NOTE_MAX} ký tự. Để trống là xoá.`), el('label', { class: 'field', for: 'note-input' }, 'Ghi chú', input), row(sbtn('Huỷ', closeDialog), sbtn('Lưu', done, 'pr')));
  }

  function nameDialog(ptKey) {
    const [g, p] = ptKey.split('-');
    const input = el('input', { id: 'name-input', maxlength: String(LABEL_MAX), placeholder: 'vd: Đoàn Thủ', value: state.names[ptKey] || '' });
    const done = () => {
      const v = clip(input.value, LABEL_MAX);
      if (v) state.names[ptKey] = v;
      else delete state.names[ptKey];
      closeDialog();
      commit();
    };
    input.addEventListener('keydown', (e) => e.key === 'Enter' && done());
    openDialog(el('h3', {}, `Tên Nhóm ${g} · PT ${p}`), el('small', {}, 'Hiện cạnh "PT" trên bảng và khi sao chép đội hình. Để trống là bỏ tên.'), el('label', { class: 'field', for: 'name-input' }, 'Tên PT', input), row(sbtn('Huỷ', closeDialog), sbtn('Lưu', done, 'pr')));
  }

  // ---------- pointer: drag, or tap ----------
  let press = null; // { id, x, y, chip, ghost, over }
  document.addEventListener('pointerdown', (e) => {
    if (!dlg.hidden || e.target.closest('.x')) return;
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
  // a tap on a person: pool = select it (tap a slot next); placed = swap with the selected one, or open its menu
  function tapPerson(id) {
    const there = slotOf(id);
    if (state.selected && state.selected !== id && there) return place(state.selected, there);
    if (there && !state.selected) return personMenu(id);
    state.selected = state.selected === id ? null : id;
    render();
    if (state.selected) toast('Chạm ô trống của PT để xếp, hoặc chạm người trong PT để đổi chỗ.');
  }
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
    tapPerson(p.id);
  }
  document.addEventListener('pointerup', (e) => endPress(e, false));
  document.addEventListener('pointercancel', (e) => endPress(e, true));

  document.addEventListener('click', (e) => {
    if (!dlg.hidden) return;
    const x = e.target.closest('[data-remove]');
    if (x) return askRemove(x.dataset.remove);
    const note = e.target.closest('[data-note]');
    if (note) return noteDialog(note.dataset.note);
    const ptName = e.target.closest('[data-name]');
    if (ptName) return nameDialog(ptName.dataset.name);
    // a person is handled by the pointer (tap / drag) and the keyboard (keydown), never by its click: the click of a tap
    // may land after the board was redrawn, and must not count as a tap on whatever is under it now
    if (e.target.closest('.person')) return;
    const slot = e.target.closest('[data-slot]');
    if (slot && state.selected && !state.slots[slot.dataset.slot]) place(state.selected, slot.dataset.slot);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!dlg.hidden) return closeDialog();
      if (state.selected) {
        state.selected = null;
        render();
      }
      closeMenu();
      return;
    }
    const t = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && t.classList && t.classList.contains('person')) {
      e.preventDefault();
      tapPerson(t.dataset.id);
      return;
    }
    const slot = t.closest && t.closest('.slot.target');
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
  $('sort').addEventListener('change', (e) => {
    state.sort = e.target.value;
    render();
  });
  $('chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.classFilter = state.classFilter === chip.dataset.cls ? null : chip.dataset.cls;
    render();
  });
  $('btn-add').addEventListener('click', addDialog);
  $('btn-removed').addEventListener('click', removedDialog);

  // ---------- auto fill: every PT first gets one of each needed class, then the rest round robin ----------
  function autoFill() {
    const placed = placedIds();
    const left = members().filter((m) => !placed.has(m.id));
    for (let i = left.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [left[i], left[j]] = [left[j], left[i]];
    }
    const byId = new Map(members().map((m) => [m.id, m]));
    const parties = [];
    for (let g = 1; g <= layout.groups; g++) for (let p = 1; p <= layout.parties; p++) parties.push([g, p]);
    const free = (g, p) => {
      for (let s = 1; s <= layout.size; s++) if (!state.slots[`${g}-${p}-${s}`]) return `${g}-${p}-${s}`;
      return null;
    };
    const has = (g, p, cls) => Array.from({ length: layout.size }, (_, i) => byId.get(state.slots[`${g}-${p}-${i + 1}`])).some((m) => m && m.cls === cls);
    let n = 0;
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
    commit();
    toast(n ? `Đã xếp tự động ${n} người. Kéo để chỉnh lại.` : 'Không còn ô trống hoặc người để xếp.');
  }

  // ---------- copy as text (Discord) ----------
  function lineupText() {
    const byId = new Map(members().map((m) => [m.id, m]));
    const lines = [`**${war.title}**`];
    const leadLine = allLeads()
      .map((l) => [l, byId.get(state.leads[l.key])])
      .filter(([l, m]) => m || BUILTIN_LEADS.includes(l))
      .map(([l, m]) => `${l.emoji} ${l.label}: ${m ? m.name : 'chưa có'}`);
    if (leadLine.some((x) => !x.endsWith('chưa có'))) lines.push(leadLine.join(' · '));
    for (let g = 1; g <= layout.groups; g++) {
      const parts = [];
      for (let p = 1; p <= layout.parties; p++) {
        const names = [];
        let captain = null;
        for (let s = 1; s <= layout.size; s++) {
          const m = byId.get(state.slots[`${g}-${p}-${s}`]);
          if (!m) continue;
          if (isCaptain(m.id)) captain = m;
          const t = taskOf(m);
          names.push(`${m.name} (${[classOf(m).tag, t ? t.label : ''].filter(Boolean).join(' · ')})`);
        }
        if (!names.length) continue;
        const name = state.names[`${g}-${p}`];
        const head = [`**PT ${p}${name ? ` (${name})` : ''}**`, state.notes[`${g}-${p}`] ? `📝 ${state.notes[`${g}-${p}`]}` : '', captain ? `⭐ Đội trưởng: ${captain.name}` : ''].filter(Boolean).join(' · ');
        parts.push(head, names.join(', '));
      }
      if (parts.length) lines.push('', `__Nhóm ${g}__`, ...parts);
    }
    const left = members().filter((m) => !placedIds().has(m.id));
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
    const blob = new Blob([JSON.stringify({ war: war.id, title: war.title, version: 2, ...snapshot(), savedAt: new Date().toISOString() }, null, 1)], { type: 'application/json' });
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
      restore(got);
      commit();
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
    else if (act.dataset.act === 'tasks') tasksDialog();
    else if (act.dataset.act === 'save') saveFile();
    else if (act.dataset.act === 'open') $('file-open').click();
    else if (act.dataset.act === 'clear') {
      if (!Object.keys(state.slots).length) return toast('Bảng đang trống.');
      openDialog(
        el('h3', {}, 'Xoá hết đội hình đang xếp?'),
        el('small', {}, 'Mọi người về cột Chưa xếp. Nhiệm vụ, ghi chú và chức lead cũng xoá.'),
        row(sbtn('Huỷ', closeDialog), sbtn('Xoá hết', () => {
          state.slots = {};
          state.notes = {};
          state.leads = {};
          state.captains = [];
          state.tasks = {};
          state.selected = null;
          closeDialog();
          commit();
          toast('Đã xoá hết. Xếp lại từ đầu.');
        }, 'pr'))
      );
    }
  });
  $('btn-copy').addEventListener('click', copyText);

  // ---------- start ----------
  document.title = [`Xếp đội · ${war.title}`, DATA.guildName].filter(Boolean).join(' · ');
  $('war-title').textContent = [`Xếp đội · ${war.title}`, DATA.guildName].filter(Boolean).join(' · ');
  $('war-when').textContent = `${war.when} · ${DATA.members.length} người báo danh`;
  load();
  render();
})();
