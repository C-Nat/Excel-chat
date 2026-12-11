const cfg = window.CHATROOM_CONFIG;
const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
let me = localStorage.getItem('chatroom-name') || '';
let roomCode = new URLSearchParams(location.hash.slice(1)).get('code') || localStorage.getItem('chatroom-code') || '';
let room = 'Lobby';
let channel = null;
let selectedCell = 'C2';
let mergeEndCell = null;
let formatCache = {};
let undoStack = [];
let sortMode = null, authorFilter = '', dedupeMode = false, sheetProtected = false, zoomLevel = 13, lastMessages = [];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function renderEmptyGrid() {
  $('rows').innerHTML = Array.from({length: 34}, (_,k)=>`<tr><td class="rownum">${k+2}</td>${['A','B','C','D','E','F','G','H','I','J'].map(c=>`<td data-cell="${c}${k+2}"></td>`).join('')}</tr>`).join('');
}
renderEmptyGrid();

async function loadMessages() {
 if (room === 'Wordle') { renderWordle(); return; }
 $('composer').placeholder = 'Type a message…';
 try {
  let clearedBefore = localStorage.getItem(`cleared:${roomCode}:${room}:${me}`);
  const { data: clearRow } = await client.from('room_clears').select('cleared_before').eq('room_code', roomCode).eq('room', room).maybeSingle();
  if (clearRow?.cleared_before && (!clearedBefore || clearRow.cleared_before > clearedBefore)) clearedBefore = clearRow.cleared_before;
  let query = client.from('messages').select('*').eq('room_code', roomCode).eq('room', room);
  if (clearedBefore) query = query.gt('created_at', clearedBefore);
  let { data, error } = await query.order('created_at', { ascending: true }).limit(200);
  if (error) { $('status').textContent = 'Supabase error: ' + error.message; return; }
  lastMessages = data;
  if (authorFilter) data = data.filter(m => m.author.toLowerCase().includes(authorFilter));
  if (dedupeMode) { const seen = new Set(); data = data.filter(m => { const k = m.author + '|' + m.body; if (seen.has(k)) return false; seen.add(k); return true; }); }
  if (sortMode === 'asc') data = [...data].sort((a,b) => a.body.localeCompare(b.body));
  if (sortMode === 'desc') data = [...data].sort((a,b) => b.body.localeCompare(a.body));
  const ids = data.map(m => m.id);
  let counts = {}, mine = new Set();
  if (ids.length) {
    const { data: reacts } = await client.from('reactions').select('*').in('message_id', ids).eq('emoji', '👍');
    (reacts || []).forEach(r => { counts[r.message_id] = (counts[r.message_id] || 0) + 1; if (r.name === me) mine.add(r.message_id); });
  }
  $('rows').innerHTML = data.map((m, i) => `
    <tr><td class="rownum">${i + 2}</td><td data-cell="A${i+2}">${new Date(m.created_at).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</td>
    <td data-cell="B${i+2}"><b>${esc(m.author)}</b></td><td data-cell="C${i+2}" class="${m.kind === 'system' ? 'system' : ''}" style="${me && m.body.includes('@'+me) ? 'background:#fff2cc;font-weight:700' : ''}">${esc(m.body)}</td>
    <td data-cell="D${i+2}"><button class="reaction ${mine.has(m.id) ? 'mine' : ''}" data-id="${m.id}">👍 ${counts[m.id] || 0}</button></td><td data-cell="E${i+2}"><button class="replyBtn" data-author="${esc(m.author)}" data-body="${esc(m.body)}">↩ Reply</button> <span class="seen" data-seen="${m.id}"></span></td><td data-cell="F${i+2}"></td><td data-cell="G${i+2}"></td><td data-cell="H${i+2}"></td><td data-cell="I${i+2}"></td><td data-cell="J${i+2}"></td></tr>`).join('');
  $('stats').textContent = `Count: ${data.length} · Sum likes: ${Object.values(counts).reduce((a,b)=>a+b,0)}`;
  document.querySelectorAll('.reaction').forEach(btn => btn.onclick = async () => {
    const id = Number(btn.dataset.id);
    if (mine.has(id)) {
      await client.from('reactions').delete().eq('message_id', id).eq('name', me).eq('emoji', '👍');
    } else {
      await client.from('reactions').insert({ message_id: id, room_code: roomCode, name: me, emoji: '👍' });
    }
    loadMessages();
  });
  document.querySelectorAll('.replyBtn').forEach(btn => btn.onclick = () => {
    $('composer').value = `↩ @${btn.dataset.author}: “${btn.dataset.body.slice(0,60)}” — `;
    $('composer').focus();
  });
  markReadAndShowSeen(data);
  const emptyRows = Array.from({length: Math.max(0, 34-data.length)}, (_,k)=>`<tr><td class="rownum">${data.length+k+2}</td>${['A','B','C','D','E','F','G','H','I','J'].map(c=>`<td data-cell="${c}${data.length+k+2}"></td>`).join('')}</tr>`).join('');
  $('rows').insertAdjacentHTML('beforeend', emptyRows);
  await applyFormats(); document.querySelector('.sheetwrap').scrollTop = 0;
 } catch (err) { console.error(err); $('status').textContent = 'Load issue: ' + err.message; if (!$('rows').children.length) renderEmptyGrid(); }
}

async function heartbeat() {
  if (!me || !roomCode) return;
  await client.from('presence').upsert({ room_code: roomCode, room, name: me, last_seen: new Date().toISOString() },
    { onConflict: 'room_code,room,name' });
  const since = new Date(Date.now() - 20000).toISOString();
  const { data } = await client.from('presence').select('name').eq('room_code', roomCode).eq('room', room).gte('last_seen', since);
  const names=(data||[]).map(p=>p.name); const el=$('presenceText'); if(el) el.textContent = names.length ? `${names.length} online` : 'Online'; window.currentPresence = data || [];
}

function subscribe() {
  if (channel) client.removeChannel(channel);
  channel = client.channel('room-' + roomCode + '-' + room)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, loadMessages)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'presence' }, heartbeat)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, loadMessages)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cell_formats' }, applyFormats)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_clears' }, loadMessages)
    .subscribe();
}

async function join(manual = true) {
  me = $('nameInput').value.trim(); roomCode = $('codeInput').value.trim();
  if (!me || !roomCode) return;
  localStorage.setItem('chatroom-name', me); localStorage.setItem('chatroom-code', roomCode);
  history.replaceState(null, '', '#code=' + encodeURIComponent(roomCode));
  $('status').textContent = `Joined ${room} as ${me}`;
  if (manual) await client.from('messages').insert({ room_code: roomCode, room, author: 'System', body: `${me} joined the sheet`, kind: 'system' });
  subscribe(); await loadMessages(); await heartbeat();
}

async function send() {
  const body = $('composer').value.trim();
  if (room === 'Wordle') {
    const guess = body.toUpperCase();
    if (!/^[A-Z]{5}$/.test(guess)) { $('status').textContent = 'Wordle: type exactly 5 letters'; return; }
    wordleGuesses.push(guess); wordleCurrent = ''; $('composer').value = '';
    localStorage.setItem('wordle-guesses', JSON.stringify(wordleGuesses));
    renderWordle(); return;
  }
  if (!body) return;
  if (!me || !roomCode) { openJoin(); return; }
  if (await handleFormulaCommand(body)) { $('composer').value = ''; return; }
  $('composer').value = '';
  $('status').textContent = 'Sending…';
  const { data, error } = await client.from('messages')
    .insert({ room_code: roomCode, room, author: me, body, kind: 'message' })
    .select().single();
  if (error) {
    $('status').textContent = 'Send failed: ' + error.message;
    $('composer').value = body;
    return;
  }
  // If Clear View timestamp is ahead of this message, nudge local clear back so sender sees it.
  const key = `cleared:${roomCode}:${room}:${me}`;
  const localClear = localStorage.getItem(key);
  if (localClear && data?.created_at && localClear >= data.created_at) {
    localStorage.setItem(key, new Date(new Date(data.created_at).getTime() - 1000).toISOString());
  }
  $('status').textContent = 'Sent';
  await loadMessages();
}

function openJoin() { $('nameInput').value = me; $('codeInput').value = roomCode; $('joinDialog').showModal(); }
$('joinBtn').onclick = openJoin;
$('confirmJoin').onclick = e => { e.preventDefault(); $('joinDialog').close(); join(); };
$('sendBtn').onclick = send;
$('composer').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
$('clearBtn').onclick = () => $('composer').value = '';
document.querySelectorAll('.sheettabs button[data-room]').forEach(btn => btn.onclick = async () => {
  document.querySelectorAll('.sheettabs button').forEach(b => b.classList.remove('active'));
  btn.classList.add('active'); room = btn.dataset.room;
  $('status').textContent = me ? `Joined ${room} as ${me}` : 'Not joined';
  if (me && roomCode) { subscribe(); await loadMessages(); await heartbeat(); }
});
setInterval(heartbeat, 8000);
if (me && roomCode) { $('nameInput').value = me; $('codeInput').value = roomCode; join(false); } else openJoin();

$('sumBtn').onclick = () => { $('composer').value = '=SUM(D2:D100)'; $('composer').focus(); };
$('sortBtn').onclick = loadMessages;

$('clearViewBtn').onclick = async () => {
  if (!me || !roomCode) { openJoin(); return; }
  if (!confirm(`Clear ${room} view for everyone? Messages stay saved in Supabase, but old rows will be hidden for the whole room.`)) return;
  const now = new Date().toISOString();
  localStorage.setItem(`cleared:${roomCode}:${room}:${me}`, now);
  const { error } = await client.from('room_clears').upsert(
    { room_code: roomCode, room, cleared_before: now, cleared_by: me },
    { onConflict: 'room_code,room' }
  );
  if (error) { $('status').textContent = 'Clear View failed: ' + error.message; return; }
  $('status').textContent = `${room} view cleared for everyone by ${me}`;
  loadMessages();
};

$('undoBtn').onclick = undoFormat;
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoFormat(); }
});


async function applyFormats() {
  if (!roomCode) return;
  const { data } = await client.from('cell_formats').select('*').eq('room_code', roomCode).eq('room', room);
  formatCache = {};
  (data || []).forEach(f => formatCache[f.cell_key] = f);
  document.querySelectorAll('td[data-cell]').forEach(td => {
    const f = formatCache[td.dataset.cell];
    td.removeAttribute('colspan'); td.style.display = '';
    td.style.background = f?.fill || '';
    td.style.color = f?.font_color || '';
    td.style.fontWeight = f?.bold ? '700' : '';
    td.style.fontStyle = f?.italic ? 'italic' : '';
    td.style.textDecoration = f?.underline ? 'underline' : '';
    td.style.textAlign = f?.colspan > 1 ? 'center' : '';
    if (f?.colspan > 1) {
      td.colSpan = f.colspan;
      let next = td.nextElementSibling;
      for (let i = 1; i < f.colspan && next; i++) { const hide = next; next = next.nextElementSibling; hide.style.display = 'none'; }
    }
  });
}
function applyOneFormat(cellKey, f) {
  const td = document.querySelector(`td[data-cell="${cellKey}"]`);
  if (!td) return;
  td.style.background = f?.fill || '';
  td.style.color = f?.font_color || '';
  td.style.fontWeight = f?.bold ? '700' : '';
  td.style.fontStyle = f?.italic ? 'italic' : '';
  td.style.textDecoration = f?.underline ? 'underline' : '';
}
async function saveFormat(patch, recordUndo = true) {
  if (sheetProtected) { $('status').textContent = 'Sheet is protected'; return; }
  if (!me || !roomCode || !selectedCell) { openJoin(); return; }
  const existing = formatCache[selectedCell] ? { ...formatCache[selectedCell] } : null;
  if (recordUndo) undoStack.push({ cell: selectedCell, previous: existing });
  const row = { room_code: roomCode, room, cell_key: selectedCell, fill: existing?.fill || null,
    font_color: existing?.font_color || null, bold: !!existing?.bold, italic: !!existing?.italic,
    underline: !!existing?.underline, colspan: existing?.colspan || 1, updated_by: me, ...patch };
  formatCache[selectedCell] = row;
  applyOneFormat(selectedCell, row);
  if (patch.colspan) await applyFormats();
  const { error } = await client.from('cell_formats').upsert(row, { onConflict: 'room_code,room,cell_key' });
  $('status').textContent = error ? 'Format failed: ' + error.message : `Formatted ${selectedCell}`;
}
async function undoFormat() {
  const last = undoStack.pop();
  if (!last) { $('status').textContent = 'Nothing to undo'; return; }
  selectedCell = last.cell; $('nameBox').value = selectedCell;
  if (!last.previous) {
    delete formatCache[selectedCell]; applyOneFormat(selectedCell, null);
    await client.from('cell_formats').delete().eq('room_code', roomCode).eq('room', room).eq('cell_key', selectedCell);
  } else {
    formatCache[selectedCell] = last.previous; applyOneFormat(selectedCell, last.previous);
    await client.from('cell_formats').upsert(last.previous, { onConflict: 'room_code,room,cell_key' });
  }
  await applyFormats();
  $('status').textContent = `Undid formatting on ${selectedCell}`;
}
document.querySelector('.sheetwrap').addEventListener('click', e => {
  const td = e.target.closest('td[data-cell]');
  if (!td) return;
  if (e.shiftKey) { mergeEndCell = td.dataset.cell; $('status').textContent = `Merge range ${selectedCell}:${mergeEndCell}`; return; }
  selectedCell = td.dataset.cell; mergeEndCell = null;
  document.querySelectorAll('td.cell-selected').forEach(x => x.classList.remove('cell-selected'));
  td.classList.add('cell-selected');
  $('nameBox').value = selectedCell;
  $('status').textContent = `Selected ${selectedCell}`;
});
$('fillColour').addEventListener('change', e => saveFormat({ fill: e.target.value }));
$('fontColour').addEventListener('change', e => saveFormat({ font_color: e.target.value }));
$('boldBtn').onclick = () => saveFormat({ bold: !(formatCache[selectedCell]?.bold) });
$('italicBtn').onclick = () => saveFormat({ italic: !(formatCache[selectedCell]?.italic) });
$('underlineBtn').onclick = () => saveFormat({ underline: !(formatCache[selectedCell]?.underline) });
$('mergeBtn').onclick = () => {
  const col = c => c.replace(/[0-9]/g, '').charCodeAt(0);
  const existing = formatCache[selectedCell]?.colspan || 1;
  let span = existing > 1 ? 1 : (mergeEndCell ? Math.max(1, Math.abs(col(mergeEndCell) - col(selectedCell)) + 1) : 2);
  saveFormat({ colspan: span });
};

const swatches = ['#fff2cc','#f8cbad','#c6efce','#ddebf7','#e4dfec','#f2f2f2','#217346','#c00000','#262626', null];
function showPalette(kind, anchor) {
  const pal = $('palette');
  pal.innerHTML = `<div style="font-weight:700;margin-bottom:8px">${kind === 'fill' ? 'Fill colour' : 'Font colour'}</div>` +
    swatches.map(c => c
      ? `<button data-colour="${c}" title="${c}" style="width:28px;height:28px;margin:2px;border:1px solid #bbb;background:${c};cursor:pointer"></button>`
      : `<button data-colour="" style="height:28px;margin:2px;border:1px solid #bbb;background:#fff;cursor:pointer">No fill</button>`).join('') +
    `<div style="margin-top:8px"><button id="customColour" style="cursor:pointer">Custom colour…</button></div>`;
  const r = anchor.getBoundingClientRect();
  pal.style.left = r.left + 'px'; pal.style.top = (r.bottom + 4) + 'px'; pal.hidden = false;
  pal.querySelectorAll('[data-colour]').forEach(btn => btn.onclick = () => {
    pal.hidden = true;
    saveFormat(kind === 'fill' ? { fill: btn.dataset.colour || null } : { font_color: btn.dataset.colour || null });
  });
  $('customColour').onclick = () => { pal.hidden = true; $(kind === 'fill' ? 'fillColour' : 'fontColour').click(); };
}
$('fillColourBtn').onclick = e => showPalette('fill', e.currentTarget);
$('fontColourBtn').onclick = e => showPalette('font', e.currentTarget);
document.addEventListener('click', e => {
  if (!$('palette').hidden && !e.target.closest('#palette') && !e.target.closest('#fillColourBtn,#fontColourBtn')) $('palette').hidden = true;
});

// Ribbon tabs
document.querySelectorAll('.tabsbar span[data-tab]').forEach(tab => tab.onclick = () => {
  document.querySelectorAll('.tabsbar span').forEach(x => x.classList.remove('active'));
  tab.classList.add('active');
  const name = tab.dataset.tab;
  document.querySelectorAll('.ribbon').forEach(panel => {
    if (panel.classList.contains('ribbon-panel')) panel.hidden = panel.dataset.panel !== name;
    else panel.hidden = name !== 'Home';
  });
  $('status').textContent = name + ' tab';
});
const setZoom = d => { zoomLevel = Math.min(20, Math.max(10, zoomLevel + d)); document.querySelector('table').style.fontSize = zoomLevel + 'px'; $('status').textContent = 'Zoom ' + Math.round(zoomLevel/13*100) + '%'; };
const toggleGrid = () => document.querySelector('.sheetwrap').classList.toggle('no-gridlines');
$('exportBtn').onclick = () => {
  const csv = 'Time,Who,Message\n' + lastMessages.map(m => [m.created_at, m.author, '"' + m.body.replaceAll('"','""') + '"'].join(',')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], {type:'text/csv'})); a.download = room + '.csv'; a.click();
};
$('shareBtn').onclick = async () => { await navigator.clipboard.writeText(location.href); $('status').textContent = 'Room link copied'; };
$('printBtn').onclick = () => window.print();
document.querySelectorAll('.insert-emoji').forEach(b => b.onclick = () => { $('composer').value += b.dataset.e; $('composer').focus(); });
$('insertLinkBtn').onclick = () => { const u = prompt('Paste link'); if (u) $('composer').value += ' ' + u; $('composer').focus(); };
$('insertChartBtn').onclick = () => { $('composer').value = '📊 Likes chart: ' + $('stats').textContent; $('composer').focus(); };
document.querySelectorAll('.draw-tool').forEach(b => b.onclick = () => saveFormat({ fill: b.dataset.c }));
$('eraserBtn').onclick = () => saveFormat({ fill: null, font_color: null, bold: false, italic: false, underline: false });
$('gridlinesBtn').onclick = toggleGrid; $('viewGridBtn').onclick = toggleGrid;
$('freezeBtn').onclick = () => $('status').textContent = 'Top rows frozen';
$('viewFreezeBtn').onclick = () => $('status').textContent = 'Top row frozen';
$('zoomInBtn').onclick = () => setZoom(1); $('viewZoomInBtn').onclick = () => setZoom(1);
$('zoomOutBtn').onclick = () => setZoom(-1); $('viewZoomOutBtn').onclick = () => setZoom(-1);
document.querySelectorAll('.formula-btn').forEach(b => b.onclick = () => { $('composer').value = b.dataset.f; $('composer').focus(); });
$('calcBtn').onclick = () => { $('status').textContent = $('stats').textContent; alert($('stats').textContent); };
$('sortAscBtn').onclick = () => { sortMode = 'asc'; loadMessages(); };
$('sortDescBtn').onclick = () => { sortMode = 'desc'; loadMessages(); };
$('filterBtn').onclick = () => { authorFilter = (prompt('Filter by author name') || '').toLowerCase(); loadMessages(); };
$('clearFilterBtn').onclick = () => { authorFilter = ''; sortMode = null; dedupeMode = false; loadMessages(); };
$('dedupeBtn').onclick = () => { dedupeMode = !dedupeMode; $('status').textContent = dedupeMode ? 'Duplicates hidden' : 'Duplicates shown'; loadMessages(); };
$('spellBtn').onclick = () => { const on = $('composer').spellcheck = !$('composer').spellcheck; $('status').textContent = 'Spelling ' + (on ? 'on' : 'off'); };
$('protectBtn').onclick = () => { sheetProtected = !sheetProtected; $('status').textContent = sheetProtected ? 'Sheet protected' : 'Sheet unprotected'; };
$('commentBtn').onclick = () => { $('composer').value = '💬 Comment on ' + selectedCell + ': '; $('composer').focus(); };
$('helpBtn').onclick = () => alert('GitHub Pages = front end. Supabase = database + realtime. Sheet tabs = rooms. Formula bar = message box.');
$('shortcutsBtn').onclick = () => alert('Enter = send\nCtrl/Cmd+Z = undo formatting\nShift+click = select merge range\nClick cell = select');

function moveSelection(dCol, dRow) {
  const match = selectedCell.match(/^([A-J])(\d+)$/);
  if (!match) return;
  const col = Math.min(9, Math.max(0, match[1].charCodeAt(0) - 65 + dCol));
  const row = Math.min(34, Math.max(1, Number(match[2]) + dRow));
  selectedCell = String.fromCharCode(65 + col) + row;
  document.querySelectorAll('td.cell-selected').forEach(x => x.classList.remove('cell-selected'));
  const td = document.querySelector(`td[data-cell="${selectedCell}"]`);
  if (td) { td.classList.add('cell-selected'); td.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  $('nameBox').value = selectedCell;
  $('status').textContent = `Selected ${selectedCell}`;
}
document.addEventListener('keydown', e => {
  const typing = ['INPUT','TEXTAREA'].includes(document.activeElement?.tagName);
  if (typing && e.key !== 'Escape') return;
  const moves = { ArrowDown:[0,1], ArrowUp:[0,-1], ArrowRight:[1,0], ArrowLeft:[-1,0], Enter:[0,1], Tab:[e.shiftKey?-1:1,0] };
  if (moves[e.key]) { e.preventDefault(); moveSelection(...moves[e.key]); }
  if (e.key === 'Escape') document.activeElement?.blur();
});

$('presenceBtn').onclick = async e => {
  const panel = $('presencePanel');
  if (!panel.hidden) { panel.hidden = true; return; }
  const since = new Date(Date.now() - 30000).toISOString();
  const { data } = await client.from('presence').select('name,room,last_seen')
    .eq('room_code', roomCode).gte('last_seen', since).order('room').order('name');
  const rows = (data || []).map(p => `<div style="display:flex;justify-content:space-between;gap:24px;padding:6px 0;border-bottom:1px solid #eee"><span>🟢 <b>${esc(p.name)}</b>${p.name === me ? ' (you)' : ''}</span><span style="color:#217346">${esc(p.room)}</span></div>`).join('');
  panel.innerHTML = `<div style="font-weight:700;margin-bottom:6px">Who's in the chat room</div>` +
    (rows || '<div style="color:#666">No one online right now</div>') +
    `<div style="color:#777;font-size:12px;margin-top:8px">Current sheet: ${esc(room)}</div>`;
  const r = e.currentTarget.getBoundingClientRect();
  panel.style.left = Math.max(8, r.right - 260) + 'px';
  panel.style.top = (r.bottom + 4) + 'px';
  panel.hidden = false;
};
document.addEventListener('click', e => {
  if (!$('presencePanel').hidden && !e.target.closest('#presencePanel') && !e.target.closest('#presenceBtn')) $('presencePanel').hidden = true;
});

async function postSystem(body, kind='message') {
  const { error } = await client.from('messages').insert({ room_code: roomCode, room, author: me, body, kind });
  if (error) $('status').textContent = 'Send failed: ' + error.message;
  await loadMessages();
}
async function handleFormulaCommand(raw) {
  const t = raw.trim();
  let m;
  if (m = t.match(/^=ROLL\((\d+)?\)$/i)) {
    const sides = Math.min(1000, Math.max(2, Number(m[1] || 6)));
    await postSystem(`🎲 =ROLL(${sides}) → ${1 + Math.floor(Math.random()*sides)}`);
    return true;
  }
  if (/^=MEME\(\)$/i.test(t)) {
    const memes = ['#REF! — my motivation','Circular reference: me avoiding work by organising work','VLOOKUP could never find my weekend','Merged cells: chaos, but make it pretty','PivotTable? More like pivot-my-life-around','Error 404: focus not found','SUM of all fears = Monday','Conditional formatting my mood: red'];
    await postSystem('😂 ' + memes[Math.floor(Math.random()*memes.length)]);
    return true;
  }
  if (m = t.match(/^=POLL\((.*)\)$/i)) {
    const parts = [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]);
    if (parts.length >= 3) {
      await postSystem(`📊 POLL: ${parts[0]} — vote by reacting: ` + parts.slice(1).map((o,i)=>`${['1️⃣','2️⃣','3️⃣','4️⃣'][i]} ${o}`).join(' · '), 'poll');
      $('status').textContent = 'Poll posted — friends vote with 👍 for now, options in message';
      return true;
    }
  }
  if (m = t.match(/^=REMIND\("([^"]+)"\s*,\s*"([^"]+)"\)$/i)) {
    await postSystem(`⏰ Reminder set by ${me}: “${m[1]}” at ${m[2]}`);
    return true;
  }
  if (/^=HELP\(\)$/i.test(t)) {
    $('status').textContent = 'Try =ROLL(20), =MEME(), =POLL("Lunch?","Sushi","Burger"), =REMIND("standup","15:00")';
    return true;
  }
  return false;
}
async function markReadAndShowSeen(data) {
  if (!data.length || !me) return;
  const last = data[data.length-1];
  await client.from('message_reads').upsert(
    { room_code: roomCode, room, name: me, last_read_id: last.id, read_at: new Date().toISOString() },
    { onConflict: 'room_code,room,name' });
  const { data: reads } = await client.from('message_reads').select('name,last_read_id').eq('room_code', roomCode).eq('room', room);
  document.querySelectorAll('[data-seen]').forEach(el => {
    const id = Number(el.dataset.seen);
    const seenBy = (reads||[]).filter(r => r.last_read_id >= id).map(r => r.name);
    el.textContent = seenBy.length ? `✓✓ ${seenBy.length}` : '';
    el.title = seenBy.length ? 'Seen by ' + seenBy.join(', ') : '';
  });
}
// Boss key: Esc twice toggles fake budget
let lastEsc = 0;
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const now = Date.now();
  if (now - lastEsc < 600) {
    const o = $('bossOverlay'); o.hidden = !o.hidden;
    $('status').textContent = o.hidden ? 'Back to chat' : 'Q4 Forecast';
  }
  lastEsc = now;
});
// Excel Wordle
const WORDLE_WORDS = ['PIVOT','CELLS','SHEET','CHART','MERGE','AUDIT','TOTAL','RANGE','INDEX','MATCH','ARRAY','VALUE','ERROR','MACRO','TABLE'];
let wordleAnswer = WORDLE_WORDS[new Date().getDate() % WORDLE_WORDS.length];
let wordleGuesses = JSON.parse(localStorage.getItem('wordle-guesses') || '[]');
let wordleCurrent = '';
function renderWordle() {
  const rows = [];
  for (let r = 0; r < 6; r++) {
    const guess = wordleGuesses[r] || (r === wordleGuesses.length ? wordleCurrent : '');
    let cells = `<td class="rownum">${r+2}</td><td data-cell="A${r+2}">${r===0?'Wordle':''}</td>`;
    for (let c = 0; c < 5; c++) {
      const ch = guess[c] || '';
      let bg = '';
      if (wordleGuesses[r]) {
        if (wordleAnswer[c] === ch) bg = '#548235';
        else if (wordleAnswer.includes(ch)) bg = '#bf8f00';
        else bg = '#595959';
      }
      cells += `<td data-cell="${'BCDEF'[c]}${r+2}" style="text-align:center;font-weight:800;font-size:18px;color:${bg?'#fff':'#262626'};background:${bg}">${ch}</td>`;
    }
    cells += `<td data-cell="G${r+2}">${r===0?'Type 5 letters + Enter':''}</td><td data-cell="H${r+2}"></td><td data-cell="I${r+2}"></td><td data-cell="J${r+2}"></td>`;
    rows.push(`<tr>${cells}</tr>`);
  }
  $('rows').innerHTML = rows.join('');
  const won = wordleGuesses.includes(wordleAnswer);
  $('status').textContent = won ? `🎉 Solved in ${wordleGuesses.length}! Answer: ${wordleAnswer}` :
    wordleGuesses.length >= 6 ? `Out of guesses — answer was ${wordleAnswer}` :
    `Excel Wordle: guess ${wordleGuesses.length+1}/6 — type letters, Enter to submit`;
  $('composer').placeholder = 'Wordle guess…';
}
document.addEventListener('keydown', e => {
  if (room !== 'Wordle') return;
  if (/^[a-zA-Z]$/.test(e.key) && wordleCurrent.length < 5 && document.activeElement !== $('composer')) {
    wordleCurrent += e.key.toUpperCase(); renderWordle();
  } else if (e.key === 'Backspace' && document.activeElement !== $('composer')) {
    wordleCurrent = wordleCurrent.slice(0,-1); renderWordle();
  } else if (e.key === 'Enter') {
    const guess = (document.activeElement === $('composer') ? $('composer').value.trim().toUpperCase() : wordleCurrent);
    if (/^[A-Z]{5}$/.test(guess)) {
      wordleGuesses.push(guess); wordleCurrent = ''; $('composer').value = '';
      localStorage.setItem('wordle-guesses', JSON.stringify(wordleGuesses));
      renderWordle();
    }
  }
});
