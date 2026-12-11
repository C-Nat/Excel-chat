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
    <tr><td class="rownum">${i + 2}</td><td>${new Date(m.created_at).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</td>
    <td><b>${esc(m.author)}</b></td><td class="${m.kind === 'system' ? 'system' : 'selected'}">${esc(m.body)}</td>
    <td><button class="reaction ${mine.has(m.id) ? 'mine' : ''}" data-id="${m.id}">👍 ${counts[m.id] || 0}</button></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`).join('');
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
  const emptyRows = Array.from({length: Math.max(0, 34-data.length)}, (_,k)=>`<tr><td class="rownum">${data.length+k+2}</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`).join('');
  $('rows').insertAdjacentHTML('beforeend', emptyRows);
  document.querySelector('.sheetwrap').scrollTop = 0;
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

$('clearChatBtn').onclick = async () => {
  if (!me || !roomCode) { openJoin(); return; }
  if (!confirm(`Clear all messages in ${room}? This cannot be undone.`)) return;
  const { error } = await client.from('messages').delete().eq('room_code', roomCode).eq('room', room);
  if (error) { $('status').textContent = 'Clear failed: ' + error.message; return; }
  $('status').textContent = `${room} cleared by ${me}`;
  loadMessages();
};

$('clearViewBtn').onclick = () => {
  if (!me || !roomCode) { openJoin(); return; }
  localStorage.setItem(`cleared:${roomCode}:${room}:${me}`, new Date().toISOString());
  $('status').textContent = `${room} view cleared for ${me} only`;
  loadMessages();
};
