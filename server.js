// Шашки онлайн — WebSocket-сервер (кімнати, ходи, реванш)
const WebSocket = require('ws');
const { Game } = require('../engine.js');

const PORT = 8086;
const HOST = '127.0.0.1';
const wss = new WebSocket.Server({ port: PORT, host: HOST });
const rooms = new Map();
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const fs = require('fs');
const DB_FILE = __dirname + '/rooms.json';

function newCode() {
  let c;
  do { c = Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join(''); }
  while (rooms.has(c));
  return c;
}
function newToken() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
function send(ws, obj) { if (ws && ws.readyState === WebSocket.OPEN) { try { ws.send(JSON.stringify(obj)); } catch (e) {} } }
function other(c) { return c === 'w' ? 'b' : 'w'; }
function seatColor(room, ws) {
  if (room.w && room.w.ws === ws) return 'w';
  if (room.b && room.b.ws === ws) return 'b';
  return null;
}
function emptyRoom(r) { return !(r.w && r.w.ws) && !(r.b && r.b.ws); }

function saveRooms() {
  try {
    const data = [];
    for (const r of rooms.values()) {
      if (r.status && r.status.over) continue;
      data.push({
        code: r.code,
        moves: r.game.history.map(h => h.seq),
        history: r.history, lastMove: r.lastMove, status: r.status, drawOffer: r.drawOffer,
        wt: r.w ? r.w.token : null, bt: r.b ? r.b.token : null,
        createdAt: r.createdAt, updatedAt: r.updatedAt
      });
    }
    fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(data));
    fs.renameSync(DB_FILE + '.tmp', DB_FILE);
  } catch (e) { console.error('saveRooms', e.message); }
}
function loadRooms() {
  try {
    if (!fs.existsSync(DB_FILE)) return;
    const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    const now = Date.now();
    for (const d of data) {
      if (rooms.has(d.code)) continue;
      const g = new Game();
      let ok = true;
      for (const seq of (d.moves || [])) { if (!g.move(seq)) { ok = false; break; } }
      if (!ok) continue;
      rooms.set(d.code, {
        code: d.code, game: g,
        w: { ws: null, token: d.wt }, b: { ws: null, token: d.bt },
        status: d.status || null, lastMove: d.lastMove || null, history: d.history || [],
        drawOffer: d.drawOffer || null, createdAt: d.createdAt || now, updatedAt: d.updatedAt || now,
        cleanupAt: now + 10 * 60 * 1000
      });
    }
    console.log('restored rooms:', rooms.size);
  } catch (e) { console.error('loadRooms', e.message); }
}

function stateFor(room, color) {
  const opp = color === 'w' ? room.b : room.w;
  return {
    t: 'state', room: room.code,
    board: room.game.board, turn: room.game.turn, yourColor: color,
    legal: room.game.legalMoves().length,
    history: room.history, lastMove: room.lastMove,
    status: room.status || room.game.status(),
    opponentOnline: !!(opp && opp.ws),
    drawOffer: room.drawOffer || null,
    seats: { w: !!(room.w && room.w.ws), b: !!(room.b && room.b.ws) }
  };
}
function broadcast(room) {
  if (room.w && room.w.ws) send(room.w.ws, stateFor(room, 'w'));
  if (room.b && room.b.ws) send(room.b.ws, stateFor(room, 'b'));
}

loadRooms();

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  send(ws, { t: 'hello' });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (e) { return; }
    const t = msg.t;

    if (t === 'create') {
      const code = newCode(), token = newToken();
      const room = {
        code, game: new Game(),
        w: { ws, token }, b: { ws: null, token: null },
        status: null, lastMove: null, history: [], drawOffer: null,
        createdAt: Date.now(), updatedAt: Date.now()
      };
      rooms.set(code, room);
      ws._room = code; ws._seat = 'w';
      saveRooms();
      send(ws, { t: 'room', room: code, color: 'w', token });
      send(ws, stateFor(room, 'w'));
      return;
    }

    if (t === 'join' || t === 'resume') {
      const code = String(msg.room || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) { send(ws, { t: 'error', code: 'no_room', message: 'Кімнату не знайдено' }); return; }
      let seat = null;
      if (t === 'resume' && msg.token) {
        if (room.w && room.w.token === msg.token) seat = 'w';
        else if (room.b && room.b.token === msg.token) seat = 'b';
      }
      if (!seat) {
        if (!room.b || (!room.b.ws && !room.b.token)) seat = 'b';
        else if (!room.w || (!room.w.ws && !room.w.token)) seat = 'w';
      }
      if (!seat) { send(ws, { t: 'error', code: 'full', message: 'Кімната вже заповнена' }); return; }
      if (room[seat].ws && room[seat].ws !== ws) {
        try { room[seat].ws.close(4001, 'replaced'); } catch (e) {}
      }
      if (!room[seat].token) room[seat].token = newToken();
      room[seat].ws = ws;
      ws._room = code; ws._seat = seat;
      saveRooms();
      send(ws, { t: 'room', room: code, color: seat, token: room[seat].token });
      broadcast(room);
      if (room.drawOffer && room.drawOffer !== seat) send(ws, { t: 'drawOffer', from: room.drawOffer });
      return;
    }

    const room = ws._room ? rooms.get(ws._room) : null;
    if (!room) { send(ws, { t: 'error', code: 'not_in_room', message: 'Немає кімнати' }); return; }
    const seat = seatColor(room, ws);
    if (!seat) { send(ws, { t: 'error', code: 'not_player', message: 'Ви не в цій кімнаті' }); return; }
    const over = !!(room.status && room.status.over);

    if (t === 'move') {
      if (over) { send(ws, { t: 'error', code: 'over', message: 'Гра вже закінчена' }); return; }
      if (room.game.turn !== seat) { send(ws, { t: 'error', code: 'not_your_turn', message: 'Зараз не ваш хід' }); return; }
      if (!Array.isArray(msg.seq)) { send(ws, { t: 'error', code: 'bad', message: 'Поганий хід' }); return; }
      const rec = room.game.move(msg.seq.map(Number));
      if (!rec) { send(ws, { t: 'error', code: 'illegal', message: 'Недозволений хід' }); return; }
      room.lastMove = { from: rec.from, to: rec.to, seq: rec.seq, caps: rec.caps, notation: rec.notation };
      room.history.push(rec.notation);
      room.updatedAt = Date.now();
      room.drawOffer = null;
      const s = room.game.status();
      room.status = s.over ? s : null;
      saveRooms();
      broadcast(room);
      return;
    }

    if (t === 'resign') {
      if (over) return;
      room.status = { over: true, reason: 'resign', winner: other(seat) };
      saveRooms(); broadcast(room); return;
    }
    if (t === 'draw') {
      if (over) return;
      room.drawOffer = seat;
      const opp = other(seat) === 'w' ? room.w : room.b;
      if (opp && opp.ws) send(opp.ws, { t: 'drawOffer', from: seat });
      else send(ws, { t: 'error', code: 'no_opp', message: 'Суперник не в мережі' });
      return;
    }
    if (t === 'drawYes') {
      if (over || !room.drawOffer || room.drawOffer === seat) return;
      room.drawOffer = null;
      room.status = { over: true, reason: 'agreement', winner: null };
      saveRooms(); broadcast(room); return;
    }
    if (t === 'drawNo') { room.drawOffer = null; broadcast(room); return; }
    if (t === 'rematch') {
      if (!over) return;
      const oldW = room.w, oldB = room.b;
      room.w = { ws: oldB.ws, token: oldB.token };
      room.b = { ws: oldW.ws, token: oldW.token };
      if (room.w.ws) room.w.ws._seat = 'w';
      if (room.b.ws) room.b.ws._seat = 'b';
      room.game = new Game();
      room.status = null; room.lastMove = null; room.history = []; room.drawOffer = null;
      room.updatedAt = Date.now();
      saveRooms(); broadcast(room); return;
    }
    if (t === 'ping') { send(ws, { t: 'pong' }); return; }
  });

  ws.on('close', () => {
    const code = ws._room; if (!code) return;
    const room = rooms.get(code); if (!room) return;
    if (room.w && room.w.ws === ws) room.w.ws = null;
    else if (room.b && room.b.ws === ws) room.b.ws = null;
    if (emptyRoom(room)) room.cleanupAt = Date.now() + 5 * 60 * 1000;
    else broadcast(room);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (emptyRoom(room)) {
      const since = room.cleanupAt || room.updatedAt || now;
      if (now - since > 15 * 60 * 1000) { rooms.delete(code); saveRooms(); }
    }
  }
}, 60 * 1000);

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) { try { ws.terminate(); } catch (e) {} return; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) {}
  });
}, 30 * 1000);

wss.on('listening', () => console.log('checkers ws listening on ' + HOST + ':' + PORT));
