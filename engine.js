/* Шашки (русские): рушій правил (UMD: браузер + Node) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CheckersEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var FILES = 'abcdefgh';
  var DIRS = [[-1,-1],[-1,1],[1,-1],[1,1]];

  function playable(i) { var r = i >> 3, c = i & 7; return ((r + c) & 1) === 1; }
  function sqName(i) { return FILES[i & 7] + (8 - (i >> 3)); }
  function colorOf(p) { return p ? (p === 'w' || p === 'W' ? 'w' : 'b') : null; }
  function isKing(p) { return p === 'W' || p === 'B'; }

  function Game() { this.reset(); }

  Game.prototype.reset = function () {
    var b = new Array(64).fill(null), i, r, c;
    for (r = 0; r < 8; r++) for (c = 0; c < 8; c++) {
      i = r * 8 + c;
      if (!playable(i)) continue;
      if (r <= 2) b[i] = 'b';
      else if (r >= 5) b[i] = 'w';
    }
    this.board = b;
    this.turn = 'w';
    this.history = [];
    this.halfmove = 0; // плів без взяття
    this.posCounts = {};
    this._count();
    return this;
  };

  Game.prototype.clone = function () {
    var g = Object.create(Game.prototype);
    g.board = this.board.slice(); g.turn = this.turn; g.history = this.history.slice();
    g.halfmove = this.halfmove; g.posCounts = Object.assign({}, this.posCounts);
    return g;
  };

  Game.prototype.posKey = function () {
    return this.board.map(function (p) { return p || '.'; }).join('') + this.turn;
  };
  Game.prototype._count = function () {
    var k = this.posKey(); this.posCounts[k] = (this.posCounts[k] || 0) + 1;
  };

  /* ---------- генерація ходів ---------- */
  function collectJumps(b, piece, from, color, capSet) {
    var isK = isKing(piece);
    var r = from >> 3, c = from & 7, out = [], d, dr, dc, nr, nc, i, j, tr, tc;
    for (d = 0; d < 4; d++) {
      dr = DIRS[d][0]; dc = DIRS[d][1];
      if (!isK) {
        nr = r + dr; nc = c + dc;
        if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
        i = nr * 8 + nc;
        var p = b[i];
        if (!p || colorOf(p) === color || capSet.has(i)) continue;
        tr = r + 2 * dr; tc = c + 2 * dc;
        if (tr < 0 || tr > 7 || tc < 0 || tc > 7) continue;
        j = tr * 8 + tc;
        if (b[j]) continue;
        out.push({ over: i, to: j });
      } else {
        nr = r + dr; nc = c + dc; i = -1;
        while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          i = nr * 8 + nc;
          if (b[i]) break;
          nr += dr; nc += dc;
        }
        if (i < 0 || nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
        if (b[i] && colorOf(b[i]) !== color && !capSet.has(i)) {
          tr = nr + dr; tc = nc + dc;
          while (tr >= 0 && tr < 8 && tc >= 0 && tc < 8) {
            j = tr * 8 + tc;
            if (b[j]) break;
            out.push({ over: i, to: j });
            tr += dr; tc += dc;
          }
        }
      }
    }
    return out;
  }

  // усі максимальні (повні) ланцюги взяття з цієї клітинки
  function seqsFrom(b, piece, from, color, capSet, path, caps) {
    var isK = isKing(piece);
    var jm = collectJumps(b, piece, from, color, capSet);
    var out = [], k;
    for (k = 0; k < jm.length; k++) {
      var m = jm[k];
      if (capSet.has(m.over)) continue;
      var landRow = m.to >> 3;
      var newPiece = piece;
      if (!isK && ((color === 'w' && landRow === 0) || (color === 'b' && landRow === 7))) {
        newPiece = color === 'w' ? 'W' : 'B';
      }
      var ncap = new Set(capSet); ncap.add(m.over);
      var np = path.concat([m.to]); var ncs = caps.concat([m.over]);
      var cont = seqsFrom(b, newPiece, m.to, color, ncap, np, ncs);
      if (cont.length) out = out.concat(cont);
      else out.push({ seq: np, caps: ncs, isCapture: true });
    }
    return out;
  }

  Game.prototype.legalMoves = function () {
    var b = this.board, color = this.turn, caps = [], moves = [], i, p, jm, sq, k;
    for (i = 0; i < 64; i++) {
      p = b[i];
      if (!p || colorOf(p) !== color) continue;
      jm = collectJumps(b, p, i, color, new Set());
      if (!jm.length) continue;
      var ss = seqsFrom(b, p, i, color, new Set(), [i], []);
      for (k = 0; k < ss.length; k++) { ss[k].from = i; caps.push(ss[k]); }
    }
    if (caps.length) return caps;

    for (i = 0; i < 64; i++) {
      p = b[i]; if (!p || colorOf(p) !== color) continue;
      var r2 = i >> 3, c2 = i & 7;
      if (!isKing(p)) {
        var dr2 = color === 'w' ? -1 : 1;
        for (k = 0; k < 2; k++) {
          var dc2 = k === 0 ? -1 : 1;
          var nr2 = r2 + dr2, nc2 = c2 + dc2;
          if (nr2 < 0 || nr2 > 7 || nc2 < 0 || nc2 > 7) continue;
          var j2 = nr2 * 8 + nc2;
          if (b[j2]) continue;
          moves.push({ seq: [i, j2], from: i, caps: [], isCapture: false, promo: (color === 'w' && nr2 === 0) || (color === 'b' && nr2 === 7) });
        }
      } else {
        for (var d2 = 0; d2 < 4; d2++) {
          var rr = r2 + DIRS[d2][0], cc = c2 + DIRS[d2][1];
          while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
            var jj = rr * 8 + cc;
            if (b[jj]) break;
            moves.push({ seq: [i, jj], from: i, caps: [], isCapture: false, promo: false });
            rr += DIRS[d2][0]; cc += DIRS[d2][1];
          }
        }
      }
    }
    return moves;
  };

  Game.prototype.notation = function (m) {
    return m.seq.map(sqName).join(m.isCapture ? ':' : '-');
  };

  Game.prototype.move = function (seq) {
    // seq: масив індексів [from, ...to]; шукаємо серед легальних
    var ms = this.legalMoves(), m = null, i, j, ok;
    for (i = 0; i < ms.length; i++) {
      if (ms[i].seq.length !== seq.length) continue;
      ok = true;
      for (j = 0; j < seq.length; j++) if (ms[i].seq[j] !== seq[j]) { ok = false; break; }
      if (ok) { m = ms[i]; break; }
    }
    if (!m) return null;
    var color = this.turn;
    var piece = this.board[m.seq[0]];
    // знімаємо биті
    for (i = 0; i < m.caps.length; i++) this.board[m.caps[i]] = null;
    this.board[m.seq[0]] = null;
    var to = m.seq[m.seq.length - 1];
    var dest = piece;
    if (!isKing(piece)) {
      for (i = 1; i < m.seq.length; i++) {
        var row = m.seq[i] >> 3;
        if ((color === 'w' && row === 0) || (color === 'b' && row === 7)) { dest = color === 'w' ? 'W' : 'B'; break; }
      }
    }
    this.board[to] = dest;
    var rec = { seq: m.seq.slice(), caps: m.caps.slice(), isCapture: m.isCapture, notation: this.notation(m), from: m.seq[0], to: to };
    this.history.push(rec);
    if (m.isCapture) this.halfmove = 0; else this.halfmove++;
    this.turn = color === 'w' ? 'b' : 'w';
    this._count();
    return rec;
  };

  Game.prototype.status = function () {
    var ms = this.legalMoves();
    if (ms.length === 0) {
      return { over: true, reason: 'no_moves', winner: this.turn === 'w' ? 'b' : 'w' };
    }
    if (this.halfmove >= 60) return { over: true, reason: 'long', winner: null };
    if ((this.posCounts[this.posKey()] || 0) >= 3) return { over: true, reason: 'threefold', winner: null };
    return { over: false, reason: null, winner: null };
  };

  return { Game: Game, playable: playable, sqName: sqName, FILES: FILES };
});
