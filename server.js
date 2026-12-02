// 도토리 숲 카트 - 방/카운트다운/순위를 관리하는 WebSocket 서버
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const PUB = path.join(__dirname, 'public'), PORT = process.env.PORT || 3000;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const SKINS = ['acorn', 'strawberry', 'teacup', 'mushroom', 'lemon', 'blueberry'], MAXP = 6;

const server = http.createServer((q, r) => {
  let u; try { u = decodeURIComponent(q.url.split('?')[0]); } catch { r.writeHead(400); return r.end(); }
  if (u === '/healthz') return r.end('ok');
  if (u === '/') u = '/index.html';
  const f = path.join(PUB, path.normalize(u));
  if (!f.startsWith(PUB)) { r.writeHead(403); return r.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { r.writeHead(404); return r.end('not found'); }
    r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(d);
  });
});

const rooms = new Map();
let nid = 1;
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
const bcast = (r, m, except) => r.players.forEach(p => p.ws !== except && send(p.ws, m));
const info = r => ({ t: 'room', code: r.code, host: r.host, phase: r.phase,
  players: r.players.map(p => ({ id: p.id, name: p.name, skin: p.skin })) });
const newCode = () => { let c; do { c = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random() * 24 | 0]).join(''); } while (rooms.has(c)); return c; };

function end(r) {
  if (r.phase !== 'race') return;
  r.phase = 'results'; clearTimeout(r.timer);
  const list = [...r.players]
    .sort((a, b) => a.fin && b.fin ? a.fin - b.fin : a.fin ? -1 : b.fin ? 1 : b.p - a.p)
    .map(p => ({ id: p.id, name: p.name, time: p.fin || null }));
  bcast(r, { t: 'results', list });
}

const wss = new WebSocketServer({ server, maxPayload: 2048 });
wss.on('connection', ws => {
  ws.alive = true; ws.on('pong', () => ws.alive = true);
  let room = null, me = null;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'create' || m.t === 'join') {
      if (room) return;
      const name = String(m.name || '').trim().slice(0, 10) || '이름없음';
      if (m.t === 'create') {
        room = { code: newCode(), players: [], host: 0, phase: 'lobby', startAt: 0, timer: null };
        rooms.set(room.code, room);
      } else {
        const r = rooms.get(String(m.room || '').toUpperCase());
        if (!r) return send(ws, { t: 'err', msg: '방을 찾을 수 없어요. 링크를 다시 확인해 주세요.' });
        if (r.phase !== 'lobby') return send(ws, { t: 'err', msg: '이미 경주가 시작된 방이에요.' });
        if (r.players.length >= MAXP) return send(ws, { t: 'err', msg: '방이 가득 찼어요 (최대 6명).' });
        room = r;
      }
      me = { id: nid++, ws, name, skin: SKINS.find(k => !room.players.some(p => p.skin === k)) || SKINS[0], p: 0, fin: 0 };
      room.players.push(me);
      if (m.t === 'create') room.host = me.id;
      send(ws, { t: 'hi', id: me.id }); bcast(room, info(room));
      return;
    }
    if (!room || !me) return;
    switch (m.t) {
      case 's':
        if (room.phase !== 'race') return;
        me.p = +m.p || 0;
        bcast(room, { t: 's', id: me.id, x: +m.x || 0, y: +m.y || 0, a: +m.a || 0, p: me.p, d: m.d | 0, b: m.b | 0 }, ws);
        break;
      case 'start': {
        if (room.host !== me.id || room.phase !== 'lobby') return;
        room.phase = 'race'; room.startAt = Date.now() + 4500;
        const slots = {};
        room.players.forEach((p, i) => { slots[p.id] = i; p.fin = 0; p.p = 0; });
        bcast(room, { t: 'start', in: 4500, slots });
        break;
      }
      case 'fin': {
        if (room.phase !== 'race' || me.fin) return;
        const time = Date.now() - room.startAt;
        if (time < 8000) return; // 말이 안 되는 기록 무시
        me.fin = time;
        const place = room.players.filter(p => p.fin).length;
        bcast(room, { t: 'fin', id: me.id, time, place });
        if (room.players.every(p => p.fin)) end(room);
        else if (place === 1) room.timer = setTimeout(() => end(room), 30000); // 1등 후 30초 뒤 마감
        break;
      }
      case 'reset':
        if (room.host !== me.id || room.phase !== 'results') return;
        room.phase = 'lobby'; bcast(room, info(room));
        break;
    }
  });
  ws.on('close', () => {
    if (!room || !me) return;
    room.players = room.players.filter(p => p !== me);
    if (!room.players.length) { clearTimeout(room.timer); rooms.delete(room.code); return; }
    if (room.host === me.id) room.host = room.players[0].id;
    bcast(room, { t: 'left', id: me.id }); bcast(room, info(room));
    if (room.phase === 'race' && room.players.every(p => p.fin)) end(room);
  });
});
setInterval(() => wss.clients.forEach(w => { if (!w.alive) return w.terminate(); w.alive = false; w.ping(); }), 25000);
server.listen(PORT, () => console.log('🍄 도토리 숲 카트 서버: http://localhost:' + PORT));
