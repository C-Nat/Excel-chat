const cfg = window.CHATROOM_CONFIG;
const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
let me = localStorage.getItem('chatroom-name') || '';
let roomCode = new URLSearchParams(location.hash.slice(1)).get('code') || localStorage.getItem('chatroom-code') || '';
let room = 'Lobby';
let channel = null;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function loadMessages() {
  const { data, error } = await client.from('messages').select('*')
    .eq('room_code', roomCode).eq('room', room).order('created_at', { ascending: true }).limit(200);
  if (error) { $('status').textContent = 'Supabase error: ' + error.message; return; }
  $('rows').innerHTML = data.map((m, i) => `
    <tr><td>${i + 2}</td><td>${new Date(m.created_at).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</td>
    <td><b>${esc(m.author)}</b></td><td class="${m.kind === 'system' ? 'system' : 'selected'}">${esc(m.body)}</td>
    <td><button class="reaction" data-id="${m.id}">👍 ${m.likes || 0}</button></td><td></td><td></td><td></td></tr>`).join('');
  $('stats').textContent = `Count: ${data.length} · Sum likes: ${data.reduce((a,m)=>a+(m.likes||0),0)}`;
  document.querySelectorAll('.reaction').forEach(btn => btn.onclick = async () => {
    const row = data.find(x => String(x.id) === btn.dataset.id);
    await client.from('messages').update({ likes: (row.likes || 0) + 1 }).eq('id', row.id);
  });
  const emptyRows = Array.from({length: Math.max(0, 34-data.length)}, (_,k)=>`<tr><td class="rownum">${data.length+k+2}</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`).join(''); $('rows').insertAdjacentHTML('beforeend', emptyRows); document.querySelector('.sheetwrap').scrollTop = 0;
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
