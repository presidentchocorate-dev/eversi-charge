import {
  addDoc,
  collection,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase.js";

// ===== ゲーム定数 =====
const N = 8;
const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;

const SKILL_BASE = 10;
const SKILL_STEP = 5;
const SKILL_MAX = 20;

const DIRS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

function other(p) { return p === BLACK ? WHITE : BLACK; }
function inBounds(r, c) { return r >= 0 && r < N && c >= 0 && c < N; }
function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
function formatPlayer(p) { return p === BLACK ? "黒" : "白"; }

// ===== board 変換（Firestoreはネスト配列不可）=====
function flattenBoard(board2d) {
  return board2d.flat(); // number[][] -> number[]
}
function unflattenBoard(board1d) {
  const b = [];
  for (let r = 0; r < N; r++) b.push(board1d.slice(r * N, r * N + N));
  return b; // number[] -> number[][]
}

function createInitialBoard2d() {
  const b = Array.from({ length: N }, () => Array(N).fill(EMPTY));
  b[3][3] = WHITE; b[3][4] = BLACK;
  b[4][3] = BLACK; b[4][4] = WHITE;
  return b;
}
function deepCopyBoard2d(board) { return board.map((row) => row.slice()); }

function getFlips(board2d, r, c, player) {
  if (!inBounds(r, c) || board2d[r][c] !== EMPTY) return [];
  const opp = other(player);
  const flips = [];
  for (const [dr, dc] of DIRS) {
    let rr = r + dr, cc = c + dc;
    const line = [];
    while (inBounds(rr, cc) && board2d[rr][cc] === opp) {
      line.push([rr, cc]);
      rr += dr; cc += dc;
    }
    if (line.length > 0 && inBounds(rr, cc) && board2d[rr][cc] === player) {
      flips.push(...line);
    }
  }
  return flips;
}

function getLegalMoves(board2d, player) {
  const moves = new Map();
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const flips = getFlips(board2d, r, c, player);
      if (flips.length > 0) moves.set(`${r},${c}`, flips);
    }
  }
  return moves;
}

function applyMove(board2d, r, c, player, flips) {
  const next = deepCopyBoard2d(board2d);
  next[r][c] = player;
  for (const [fr, fc] of flips) next[fr][fc] = player;
  return next;
}

function invertAll(board2d) {
  const next = deepCopyBoard2d(board2d);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (next[r][c] === BLACK) next[r][c] = WHITE;
      else if (next[r][c] === WHITE) next[r][c] = BLACK;
    }
  }
  return next;
}

function countStones(board2d) {
  let black = 0, white = 0, empty = 0;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (board2d[r][c] === BLACK) black++;
      else if (board2d[r][c] === WHITE) white++;
      else empty++;
    }
  }
  return { black, white, empty };
}

function decideWinner(board2d) {
  const { black, white, empty } = countStones(board2d);
  if (empty === 0) {
    if (black > white) return "black";
    if (white > black) return "white";
    return "draw";
  }
  const bm = getLegalMoves(board2d, BLACK).size;
  const wm = getLegalMoves(board2d, WHITE).size;
  if (bm === 0 && wm === 0) {
    if (black > white) return "black";
    if (white > black) return "white";
    return "draw";
  }
  return null;
}

function consumeSkillBanInGame(game) {
  const next = { ...game, skillBan: { ...game.skillBan } };
  if (next.turn === BLACK && next.skillBan.black) next.skillBan.black = false;
  if (next.turn === WHITE && next.skillBan.white) next.skillBan.white = false;
  return next;
}

function maybeAutoPassPure(game, nextTurn) {
  const board2d = unflattenBoard(game.board);

  const moves = getLegalMoves(board2d, nextTurn);
  if (moves.size > 0) return { game: { ...game, turn: nextTurn } };

  const otherTurn = other(nextTurn);
  const movesOther = getLegalMoves(board2d, otherTurn);
  if (movesOther.size > 0) {
    const g2 = { ...game, turn: nextTurn };
    const consumed = consumeSkillBanInGame(g2);
    return {
      game: { ...consumed, turn: otherTurn, message: `${formatPlayer(nextTurn)}は置ける場所がないのでパス` },
    };
  }
  return { game: { ...game, turn: nextTurn } };
}

export function initialGameState() {
  return {
    board: flattenBoard(createInitialBoard2d()), // ★ 1次元で保存
    turn: BLACK,
    energy: { black: 0, white: 0 },
    skillNeed: { black: SKILL_BASE, white: SKILL_BASE },
    skillBan: { black: false, white: false },
    winner: null,
    message: "",
  };
}

function reducePlace(game, r, c) {
  if (game.winner !== null) return { game, error: "finished" };
  let g = consumeSkillBanInGame(game);

  const board2d = unflattenBoard(g.board);

  const legal = getLegalMoves(board2d, g.turn);
  const flips = legal.get(`${r},${c}`);
  if (!flips) return { game: g, error: "illegal" };

  const nextBoard2d = applyMove(board2d, r, c, g.turn, flips);

  const flippedPlayer = other(g.turn);
  const nextEnergy = { ...g.energy };
  const cap = flippedPlayer === BLACK ? g.skillNeed.black : g.skillNeed.white;
  if (flippedPlayer === BLACK) nextEnergy.black = clamp(nextEnergy.black + flips.length, 0, cap);
  else nextEnergy.white = clamp(nextEnergy.white + flips.length, 0, cap);

  let nextGame = { ...g, board: flattenBoard(nextBoard2d), energy: nextEnergy, message: "" };

  const w = decideWinner(nextBoard2d);
  if (w) return { game: { ...nextGame, winner: w }, error: null };

  const { game: afterPass } = maybeAutoPassPure(nextGame, other(g.turn));
  return { game: afterPass, error: null };
}

function reduceSkill(game) {
  if (game.winner !== null) return { game, error: "finished" };
  let g = consumeSkillBanInGame(game);

  const myNeed = g.turn === BLACK ? g.skillNeed.black : g.skillNeed.white;
  const myEnergy = g.turn === BLACK ? g.energy.black : g.energy.white;
  const myBanned = g.turn === BLACK ? g.skillBan.black : g.skillBan.white;
  if (myBanned) return { game: g, error: "banned" };
  if (myEnergy < myNeed) return { game: g, error: "noEnergy" };

  const board2d = unflattenBoard(g.board);
  const nextBoard2d = invertAll(board2d);

  const nextEnergy = { ...g.energy };
  if (g.turn === BLACK) nextEnergy.black = 0;
  else nextEnergy.white = 0;

  const nextNeed = { ...g.skillNeed };
  if (g.turn === BLACK) nextNeed.black = Math.min(SKILL_MAX, nextNeed.black + SKILL_STEP);
  else nextNeed.white = Math.min(SKILL_MAX, nextNeed.white + SKILL_STEP);

  const nextBan = { ...g.skillBan };
  const opp = other(g.turn);
  if (opp === BLACK) nextBan.black = true;
  else nextBan.white = true;

  let nextGame = {
    ...g,
    board: flattenBoard(nextBoard2d),
    energy: nextEnergy,
    skillNeed: nextNeed,
    skillBan: nextBan,
  };

  const w = decideWinner(nextBoard2d);
  if (w) {
    return {
      game: { ...nextGame, winner: w, message: `${formatPlayer(g.turn)}が必殺「全反転」を発動！` },
      error: null,
    };
  }

  const myMovesAfter = getLegalMoves(nextBoard2d, g.turn).size;
  if (myMovesAfter === 0) {
    const msg = `${formatPlayer(g.turn)}が必殺「全反転」→ 置けないので相手ターンへ`;
    const { game: afterPass } = maybeAutoPassPure({ ...nextGame, message: msg }, other(g.turn));
    return { game: afterPass, error: null };
  }

  return {
    game: { ...nextGame, message: `${formatPlayer(g.turn)}が必殺「全反転」を発動！（このターンに続けて置けます）` },
    error: null,
  };
}

// ===== room API =====

export async function createRoom(hostUid) {
  const docRef = await addDoc(collection(db, "rooms"), {
    status: "waiting",
    players: { hostUid, guestUid: null },
    game: initialGameState(),
    version: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return docRef.id;
}

export async function joinRoom(roomId, guestUid) {
  const ref = doc(db, "rooms", roomId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("room_not_found");
    const room = snap.data();

    if (room.status !== "waiting") {
      if (room.players?.guestUid !== guestUid) throw new Error("room_not_waiting");
      return;
    }
    if (room.players?.guestUid && room.players.guestUid !== guestUid) throw new Error("room_full");

    tx.update(ref, {
      status: "playing",
      "players.guestUid": guestUid,
      updatedAt: serverTimestamp(),
      version: (room.version ?? 0) + 1,
    });
  });
}

export function subscribeRoom(roomId, onUpdate) {
  const ref = doc(db, "rooms", roomId);
  return onSnapshot(ref, (snap) => {
    if (!snap.exists()) return;
    onUpdate({ id: snap.id, ...snap.data() });
  });
}

function getMyColor(room, uid) {
  const hostUid = room.players?.hostUid;
  const guestUid = room.players?.guestUid;
  if (uid === hostUid) return BLACK; // host=黒固定
  if (uid === guestUid) return WHITE; // guest=白固定
  return null;
}

export async function placeTx(roomId, uid, r, c) {
  const ref = doc(db, "rooms", roomId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("room_not_found");
    const room = snap.data();

    if (room.status !== "playing") throw new Error("not_playing");

    const me = getMyColor(room, uid);
    if (!me) throw new Error("not_a_player");

    const game = room.game;
    if (!game) throw new Error("bad_state");

    if (game.turn !== me) throw new Error("not_your_turn");

    const { game: nextGame, error } = reducePlace(game, r, c);
    if (error) throw new Error(error);

    tx.update(ref, {
      game: nextGame,
      updatedAt: serverTimestamp(),
      version: (room.version ?? 0) + 1,
      lastAction: { type: "place", by: me, r, c, at: serverTimestamp() },
    });
  });
}

export async function skillTx(roomId, uid) {
  const ref = doc(db, "rooms", roomId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("room_not_found");
    const room = snap.data();

    if (room.status !== "playing") throw new Error("not_playing");

    const me = getMyColor(room, uid);
    if (!me) throw new Error("not_a_player");

    const game = room.game;
    if (!game) throw new Error("bad_state");

    if (game.turn !== me) throw new Error("not_your_turn");

    const { game: nextGame, error } = reduceSkill(game);
    if (error) throw new Error(error);

    tx.update(ref, {
      game: nextGame,
      updatedAt: serverTimestamp(),
      version: (room.version ?? 0) + 1,
      lastAction: { type: "skill", by: me, at: serverTimestamp() },
    });
  });
}

export async function fetchRoom(roomId) {
  const ref = doc(db, "rooms", roomId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}