import { useEffect, useMemo, useState } from "react";
import "./App.css";

import { onAuthStateChanged } from "firebase/auth";
import { auth } from "./firebase.js";

import { createRoom, joinRoom, subscribeRoom, placeTx, skillTx } from "./online/roomApi.js";

// ===== ゲーム定数（表示・合法手計算用）=====
const N = 8;
const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;

const DIRS = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

function other(p) {
  return p === BLACK ? WHITE : BLACK;
}
function inBounds(r, c) {
  return r >= 0 && r < N && c >= 0 && c < N;
}
function formatPlayer(p) {
  return p === BLACK ? "黒" : "白";
}

// Firestore保存形式: board は number[]（長さ64）
function unflattenBoard(board1d) {
  const b = [];
  for (let r = 0; r < N; r++) b.push(board1d.slice(r * N, r * N + N));
  return b;
}

// 合法手計算（表示用）
function getFlips(board2d, r, c, player) {
  if (!inBounds(r, c) || board2d[r][c] !== EMPTY) return [];
  const opp = other(player);
  const flips = [];

  for (const [dr, dc] of DIRS) {
    let rr = r + dr;
    let cc = c + dc;
    const line = [];

    while (inBounds(rr, cc) && board2d[rr][cc] === opp) {
      line.push([rr, cc]);
      rr += dr;
      cc += dc;
    }

    if (line.length > 0 && inBounds(rr, cc) && board2d[rr][cc] === player) {
      flips.push(...line);
    }
  }
  return flips;
}

function getLegalMoves(board2d, player) {
  const moves = new Map(); // key "r,c" -> flips[]
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const flips = getFlips(board2d, r, c, player);
      if (flips.length > 0) moves.set(`${r},${c}`, flips);
    }
  }
  return moves;
}

function countStones(board2d) {
  let black = 0,
    white = 0,
    empty = 0;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (board2d[r][c] === BLACK) black++;
      else if (board2d[r][c] === WHITE) white++;
      else empty++;
    }
  }
  return { black, white, empty };
}

export default function App() {
  // auth
  const [uid, setUid] = useState(null);

  // room
  const [roomIdInput, setRoomIdInput] = useState("");
  const [roomId, setRoomId] = useState("");
  const [room, setRoom] = useState(null);

  // auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setUid(user?.uid ?? null);
    });
    return () => unsub();
  }, []);

  // subscribe room
  useEffect(() => {
    if (!roomId) return;
    const unsub = subscribeRoom(roomId, (data) => setRoom(data));
    return () => unsub?.();
  }, [roomId]);

  const myColor = useMemo(() => {
    if (!uid || !room?.players) return null;
    if (room.players.hostUid === uid) return BLACK;
    if (room.players.guestUid === uid) return WHITE;
    return null;
  }, [uid, room]);

  const game = room?.game ?? null;

  // 1D -> 2D for UI
  const board2d = useMemo(() => {
    if (!game?.board) return null;
    return unflattenBoard(game.board);
  }, [game]);

  const counts = useMemo(() => (board2d ? countStones(board2d) : { black: 0, white: 0, empty: 64 }), [board2d]);

  const legalMoves = useMemo(() => {
    if (!board2d || !game) return new Map();
    return getLegalMoves(board2d, game.turn);
  }, [board2d, game]);

  const myNeed = useMemo(() => {
    if (!game) return 0;
    return game.turn === BLACK ? game.skillNeed.black : game.skillNeed.white;
  }, [game]);

  const myEnergy = useMemo(() => {
    if (!game) return 0;
    return game.turn === BLACK ? game.energy.black : game.energy.white;
  }, [game]);

  const myBanned = useMemo(() => {
    if (!game) return false;
    return game.turn === BLACK ? game.skillBan.black : game.skillBan.white;
  }, [game]);

  const canUseSkill = useMemo(() => {
    if (!game) return false;
    if (game.winner !== null) return false;
    if (myColor == null) return false;
    if (game.turn !== myColor) return false;
    if (myBanned) return false;
    return myEnergy >= myNeed;
  }, [game, myColor, myBanned, myEnergy, myNeed]);

  const accent = game?.turn === BLACK ? "#7dd3fc" : "#fda4af";

  const statusText = useMemo(() => {
    if (!game) return "ルームに参加してください";
    if (game.winner === "black") return "黒の勝ち！";
    if (game.winner === "white") return "白の勝ち！";
    if (game.winner === "draw") return "引き分け！";
    return `手番：${formatPlayer(game.turn)}`;
  }, [game]);

  const skillDisabledReason = useMemo(() => {
    if (!game) return "—";
    if (game.winner !== null) return "対局終了";
    if (myColor == null) return "観戦中（プレイヤーではありません）";
    if (game.turn !== myColor) return "相手の手番";
    if (myBanned) return "相手が直前に必殺を使ったため、この手番は必殺不可";
    if (myEnergy < myNeed) return `Energy不足（必要: ${myNeed}）`;
    return "";
  }, [game, myColor, myBanned, myEnergy, myNeed]);

  async function onCreateRoom() {
    try {
      if (!uid) {
        alert("ログイン待ちです（Anonymous認証がまだ完了していません）");
        return;
      }
      const id = await createRoom(uid);
      setRoomId(id);
      setRoomIdInput(id);
    } catch (e) {
      console.error("createRoom failed:", e);
      alert(`createRoom failed: ${e?.message ?? e}`);
    }
  }

  async function onJoinRoom() {
    try {
      if (!uid) {
        alert("ログイン待ちです（Anonymous認証がまだ完了していません）");
        return;
      }
      const id = roomIdInput.trim();
      if (!id) return;

      await joinRoom(id, uid);
      setRoomId(id);
    } catch (e) {
      console.error("joinRoom failed:", e);
      alert(`joinRoom failed: ${e?.message ?? e}`);
    }
  }

  async function onPlace(r, c) {
    try {
      if (!uid || !roomId || !game || !board2d) return;
      if (myColor == null) return;
      if (game.turn !== myColor) return;

      const legal = game.winner === null && legalMoves.has(`${r},${c}`);
      if (!legal) return;

      await placeTx(roomId, uid, r, c);
    } catch (e) {
      console.error("placeTx failed:", e);
      alert(`placeTx failed: ${e?.message ?? e}`);
    }
  }

  async function onSkill() {
    try {
      if (!uid || !roomId || !game) return;
      if (!canUseSkill) return;
      await skillTx(roomId, uid);
    } catch (e) {
      console.error("skillTx failed:", e);
      alert(`skillTx failed: ${e?.message ?? e}`);
    }
  }

  return (
    <div className="page" style={{ "--accent": accent }}>
      <div className="wrap">
        <header className="header">
          <div className="brand">
            <div className="titleRow">
              <div className="title">リバーシ・チャージ（オンライン）</div>
              <span className="pill turn">{game?.winner ? "結果" : game ? `${formatPlayer(game.turn)}のターン` : "—"}</span>
            </div>
            <div className="sub">
              {game ? (
                <>
                  必殺コスト：黒 {game.skillNeed.black} / 白 {game.skillNeed.white}（使うたび +5、最大20）
                  {(game.skillBan.black || game.skillBan.white) && " / 直後ターン必殺禁止あり"}
                </>
              ) : (
                "ルーム作成 or 参加"
              )}
            </div>
          </div>

          <div style={{ fontSize: 12, opacity: 0.85 }}>
            uid: {uid ? <code style={{ padding: "2px 6px", borderRadius: 8, background: "rgba(255,255,255,.10)" }}>{uid.slice(0, 8)}…</code> : "—"}
          </div>
        </header>

        <section className="settings">
          <div className="settingsGrid">
            <div className="setting" style={{ gridColumn: "1 / -1" }}>
              <div className="label">オンライン ルーム</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button className="btn" onClick={onCreateRoom}>
                  ルーム作成（ホスト=黒）
                </button>

                <input
                  value={roomIdInput}
                  onChange={(e) => setRoomIdInput(e.target.value)}
                  placeholder="roomId を貼って参加"
                  style={{
                    flex: "1 1 240px",
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(255,255,255,.18)",
                    background: "rgba(0,0,0,.25)",
                    color: "white",
                  }}
                />

                <button className="btn" onClick={onJoinRoom}>
                  参加（ゲスト=白）
                </button>

                <div style={{ opacity: 0.9, fontSize: 12 }}>
                  {roomId ? (
                    <>
                      <span>接続中 room: </span>
                      <code style={{ padding: "2px 6px", borderRadius: 8, background: "rgba(255,255,255,.10)" }}>
                        {roomId}
                      </code>
                      {myColor && (
                        <span style={{ marginLeft: 8 }}>
                          あなた：{myColor === BLACK ? "黒(ホスト)" : "白(ゲスト)"}
                        </span>
                      )}
                      {myColor == null && <span style={{ marginLeft: 8 }}>観戦</span>}
                    </>
                  ) : (
                    "未接続"
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="hud">
          <div className="scoreGrid">
            <div className="card">
              <div className="scoreLabel">
                <span className="miniStone black" /> 黒
                {game?.skillBan.black && <span className="miniPill">ロック中</span>}
              </div>
              <div className="scoreValue">{counts.black}</div>
              <div className="energyRow">
                <div className="energyText">Energy</div>
                <div className="energyBar">
                  <div
                    className="energyFill"
                    style={{ width: `${game ? (game.energy.black / game.skillNeed.black) * 100 : 0}%` }}
                  />
                </div>
                <div className="energyNum">{game ? `${game.energy.black}/${game.skillNeed.black}` : "—"}</div>
              </div>
            </div>

            <div className="card">
              <div className="scoreLabel">
                <span className="miniStone white" /> 白
                {game?.skillBan.white && <span className="miniPill">ロック中</span>}
              </div>
              <div className="scoreValue">{counts.white}</div>
              <div className="energyRow">
                <div className="energyText">Energy</div>
                <div className="energyBar">
                  <div
                    className="energyFill"
                    style={{ width: `${game ? (game.energy.white / game.skillNeed.white) * 100 : 0}%` }}
                  />
                </div>
                <div className="energyNum">{game ? `${game.energy.white}/${game.skillNeed.white}` : "—"}</div>
              </div>
            </div>
          </div>

          <div className="skillBar">
            <button
              onClick={onSkill}
              disabled={!canUseSkill}
              className={`btn skill wide ${canUseSkill ? "active" : "disabled"}`}
              title={skillDisabledReason || "必殺を発動"}
            >
              ⚡ 必殺：全反転（必要 Energy {myNeed}）
            </button>
          </div>

          <div className="card state">
            <div className="stateTitle">状態</div>
            <div className="status">{statusText}</div>
            <div className="small">{game?.message || " "}</div>
            <div className="tip">
              置けるマスは <span className="dotLegend" /> で表示
            </div>
          </div>
        </section>

        <section className="boardWrap">
          <div className="board">
            {(board2d ?? Array.from({ length: N }, () => Array(N).fill(EMPTY))).map((row, r) =>
              row.map((cell, c) => {
                const legal = !!game && game.winner === null && legalMoves.has(`${r},${c}`);
                const canClick = legal && myColor != null && game.turn === myColor;

                return (
                  <button
                    key={`${r}-${c}`}
                    onClick={canClick ? () => onPlace(r, c) : undefined}
                    disabled={!canClick}
                    className={`cell ${legal ? "legal" : ""}`}
                    title={!legal ? "" : canClick ? "ここに置けます" : "あなたの手番ではありません"}
                  >
                    {cell !== EMPTY ? (
                      <span className={`stone ${cell === BLACK ? "black" : "white"}`} />
                    ) : (
                      legal && <span className="dot" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </section>

        <footer className="footer">
          <div className="note">{game ? "ルームIDを共有して2人で対戦できます。" : "まずはルーム作成/参加してください。"}</div>
        </footer>
      </div>
    </div>
  );
}