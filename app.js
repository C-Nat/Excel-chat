const cfg = window.CHATROOM_CONFIG;
const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
let me = localStorage.getItem('chatroom-name') || '';
let roomCode = new URLSearchParams(location.hash.slice(1)).get('code') || localStorage.getItem('chatroom-code') || '';
let room = 'Lobby';
let channel = null;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function loadMessages() {
  const clearedBefore = localStorage.getItem(`cleared:${roomCode}:${room}:${me}`);
  let query = client.from('messages').select('*').eq('room_code', roomCode).eq('room', room);
  if (clearedBefore) query = query.gt('created_at', clearedBefore);
  const { data, error } = await query.order('created_at', { ascending: true }).limit(200);
  if (error) { $('status').textContent = 'Supabase error: ' + error.message; return; }
  const ids = data.map(m => m.id);
  let counts = {}, mine = new Set();
  if (ids.length) {
    const { data: reacts } = await client.from('reactions').select('*').in('message_id', ids).eq('emoji', '👍');
    (reacts || []).forEach(r => { counts[r.message_id] = (counts[r.message_id] || 0) + 1; if (r.name === me) mine.add(r.message_id); });
  }
  $('rows').innerHTML = data.map((m, i) => `
    <tr><td class="rownum">${i + 2}</td><td data-cell="A${i+2}">${new Date(m.created_at).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</td>
    <td data-cell="B${i+2}"><b>${esc(m.author)}</b></td><td data-cell="C${i+2}" class="${m.kind === 'system' ? 'system' : '' }">${esc(m.body)}</td>
    <td data-cell="D${i+2}"><button class="reaction ${mine.has(m.id) ? 'mine' : ''}" data-id="${m.id}">👍 ${counts[m.id] || 0}</button></td><td data-cell="E${i+2}"></td><td data-cell="F${i+2}"></td><td data-cell="G${i+2}"></td><td data-cell="H${i+2}"></td><td data-cell="I${i+2}"></td><td data-cell="J${i+2}"></td></tr>`).join('');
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
  const emptyRows = Array.from({length: Math.max(0, 34-data.length)}, (_,k)=>`<tr><td class="rownum">${data.length+k+2}</td>${['A','B','C','D','E','F','G','H','I','J'].map(c=>`<td data-cell="${c}${data.length+k+2}"></td>`).join('')}</tr>`).join('');
  $('rows').insertAdjacentHTML('beforeend', emptyRows);
  await applyFormats(); document.querySelector('.sheetwrap').scrollTop = 0;
}

async function heartbeat() {
  if (!me || !roomCode) return;
  await client.from('presence').upsert({ room_code: roomCode, room, name: me, last_seen: new Date().toISOString() },
    { onConflict: 'room_code,room,name' });
  const since = new Date(Date.now() - 20000).toISOString();
  const { data } = await client.from('presence').select('name').eq('room_code', roomCode).eq('room', room).gte('last_seen', since);
  const names=(data||[]).map(p=>p.name); const el=$('presenceText'); if(el) el.textContent = names.length ? names.join(', ') : 'Online';
}

function subscribe() {
  if (channel) client.removeChannel(channel);
  channel = client.channel('room-' + roomCode + '-' + room)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, loadMessages)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'presence' }, heartbeat)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, loadMessages)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cell_formats' }, applyFormats)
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
  if (!body) return;
  if (!me || !roomCode) { openJoin(); return; }
  $('composer').value = '';
  const { error } = await client.from('messages').insert({ room_code: roomCode, room, author: me, body, kind: 'message' });
  if (error) $('status').textContent = 'Send failed: ' + error.message;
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

$('clearViewBtn').onclick = () => {
  if (!me || !roomCode) { openJoin(); return; }
  localStorage.setItem(`cleared:${roomCode}:${room}:${me}`, new Date().toISOString());
  $('status').textContent = `${room} view cleared for ${me} only`;
  loadMessages();
};

let selectedCell = 'C2';
let mergeEndCell = null;
let formatCache = {};

async function applyFormats() {
  if (!roomCode) return;
  const { data } = await client.from('cell_formats').select('*').eq('room_code', roomCode).eq('room', room);
  formatCache = {};
  (data || []).forEach(f => formatCache[f.cell_key] = f);
  document.querySelectorAll('td[data-cell]').forEach(td => {
    const f = formatCache[td.dataset.cell];
    td.removeAttribute('colspan'); td.style.display = '';
    if (!f) return;
    if (f.fill) td.style.background = f.fill;
    if (f.font_color) td.style.color = f.font_color;
    td.style.fontWeight = f.bold ? '700' : '';
    td.style.fontStyle = f.italic ? 'italic' : '';
    td.style.textDecoration = f.underline ? 'underline' : '';
    td.style.textAlign = f.colspan > 1 ? 'center' : '';
    if (f.colspan > 1) {
      td.colSpan = f.colspan;
      let next = td.nextElementSibling;
      for (let i = 1; i < f.colspan && next; i++) { const hide = next; next = next.nextElementSibling; hide.style.display = 'none'; }
    }
  });
}

async function saveFormat(patch) {
  if (!me || !roomCode || !selectedCell) { openJoin(); return; }
  const existing = formatCache[selectedCell] || {};
  const row = { room_code: roomCode, room, cell_key: selectedCell, fill: existing.fill || null,
    font_color: existing.font_color || null, bold: !!existing.bold, italic: !!existing.italic,
    underline: !!existing.underline, colspan: existing.colspan || 1, updated_by: me, ...patch };
  const { error } = await client.from('cell_formats').upsert(row, { onConflict: 'room_code,room,cell_key' });
  if (error) $('status').textContent = 'Format failed: ' + error.message;
  await applyFormats();
}

document.querySelector('.sheetwrap').addEventListener('click', e => {
  const td = e.target.closest('td[data-cell]');
  if (!td) return;
  if (e.shiftKey) {
    mergeEndCell = td.dataset.cell;
    $('status').textContent = `Merge range ${selectedCell}:${mergeEndCell} — click Merge & Center`;
    return;
  }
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
  let span = 1;
  if (existing > 1) span = 1;
  else if (mergeEndCell) span = Math.max(1, Math.abs(col(mergeEndCell) - col(selectedCell)) + 1);
  else span = 2;
  saveFormat({ colspan: span });
};
