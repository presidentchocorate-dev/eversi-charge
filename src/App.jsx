import { useEffect, useMemo, useState } from "react";
import "./App.css";

const N = 8;
const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;

// 必殺コスト仕様：10 → 15 → 20（以降は20で固定）
const SKILL_BASE = 10;
const SKILL_STEP = 5;
const SKILL_MAX = 20;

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
function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}
function formatPlayer(p) {
  return p === BLACK ? "黒" : "白";
}

function createInitialBoard() {
  const b = Array.from({ length: N }, () => Array(N).fill(EMPTY));
  b[3][3] = WHITE;
  b[3][4] = BLACK;
  b[4][3] = BLACK;
  b[4][4] = WHITE;
  return b;
}
function deepCopyBoard(board) {
  return board.map((row) => row.slice());
}

function getFlips(board, r, c, player) {
  if (!inBounds(r, c) || board[r][c] !== EMPTY) return [];
  const opp = other(player);
  const flips = [];

  for (const [dr, dc] of DIRS) {
    let rr = r + dr;
    let cc = c + dc;
    const line = [];

    while (inBounds(rr, cc) && board[rr][cc] === opp) {
      line.push([rr, cc]);
      rr += dr;
      cc += dc;
    }

    if (line.length > 0 && inBounds(rr, cc) && board[rr][cc] === player) {
      flips.push(...line);
    }
  }
  return flips;
}

function getLegalMoves(board, player) {
  const moves = new Map(); // key "r,c" -> flips[]
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const flips = getFlips(board, r, c, player);
      if (flips.length > 0) moves.set(`${r},${c}`, flips);
    }
  }
  return moves;
}

function applyMove(board, r, c, player, flips) {
  const next = deepCopyBoard(board);
  next[r][c] = player;
  for (const [fr, fc] of flips) next[fr][fc] = player;
  return next;
}

function invertAll(board) {
  const next = deepCopyBoard(board);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (next[r][c] === BLACK) next[r][c] = WHITE;
      else if (next[r][c] === WHITE) next[r][c] = BLACK;
    }
  }
  return next;
}

function countStones(board) {
  let black = 0,
    white = 0,
    empty = 0;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (board[r][c] === BLACK) black++;
      else if (board[r][c] === WHITE) white++;
      else empty++;
    }
  }
  return { black, white, empty };
}

// ===== CPU（ふつう） =====
const CORNER_SET = new Set(["0,0", "0,7", "7,0", "7,7"]);
const X_SQUARE_SET = new Set(["1,1", "1,6", "6,1", "6,6"]);

function evaluateBoard(board, me) {
  const { black, white } = countStones(board);
  const diff = me === BLACK ? black - white : white - black;

  let corner = 0;
  for (const k of CORNER_SET) {
    const [r, c] = k.split(",").map(Number);
    if (board[r][c] === me) corner += 1;
    else if (board[r][c] === other(me)) corner -= 1;
  }

  const myMoves = getLegalMoves(board, me).size;
  const oppMoves = getLegalMoves(board, other(me)).size;
  const mobility = myMoves - oppMoves;

  return diff * 1.0 + corner * 6.0 + mobility * 0.6;
}

function pickCpuAction({ board, turn, energy, skillNeed, skillBan, difficulty }) {
  const moves = getLegalMoves(board, turn);
  if (moves.size === 0) return { type: "pass" };

  const { black, white, empty } = countStones(board);
  const myCount = turn === BLACK ? black : white;
  const oppCount = turn === BLACK ? white : black;
  const behind = myCount < oppCount;

  const myEnergy = turn === BLACK ? energy.black : energy.white;
  const myNeed = turn === BLACK ? skillNeed.black : skillNeed.white;
  const banned = turn === BLACK ? skillBan.black : skillBan.white;
  const canSkill = !banned && myEnergy >= myNeed;

  if (canSkill) {
    const endgame = empty <= 16;
    const veryBehind = oppCount - myCount >= 8;
    if (endgame && behind) return { type: "skill" };
    if (veryBehind) return { type: "skill" };
  }

  const entries = Array.from(moves.entries()).map(([key, flips]) => {
    const [r, c] = key.split(",").map(Number);
    return { r, c, flips, key };
  });

  if (difficulty === "easy") {
    const choice = entries[Math.floor(Math.random() * entries.length)];
    return { type: "move", r: choice.r, c: choice.c };
  }

  let best = null;
  for (const e of entries) {
    const nextBoard = applyMove(board, e.r, e.c, turn, e.flips);
    const oppEnergyGain = e.flips.length;

    let score = evaluateBoard(nextBoard, turn);
    if (CORNER_SET.has(e.key)) score += 4.0;
    if (X_SQUARE_SET.has(e.key)) score -= 3.0;

    const endgame = empty <= 18;
    score -= oppEnergyGain * (endgame ? 0.15 : 0.45);

    if (!best || score > best.score) best = { score, r: e.r, c: e.c };
  }

  return { type: "move", r: best.r, c: best.c };
}

export default function App() {
  // 対戦設定
  const [mode, setMode] = useState("cpu"); // "pvp" | "cpu"
  const [humanSide, setHumanSide] = useState(BLACK);
  const [difficulty, setDifficulty] = useState("normal"); // "easy" | "normal"

  const [board, setBoard] = useState(() => createInitialBoard());
  const [turn, setTurn] = useState(BLACK);

  // エネルギー（プレイヤーごと）
  const [energy, setEnergy] = useState({ black: 0, white: 0 });

  // 必殺に必要なエネルギー（10→15→20…）
  const [skillNeed, setSkillNeed] = useState({
    black: SKILL_BASE,
    white: SKILL_BASE,
  });

  // 相手が必殺を使った直後の手番は必殺禁止（その手番が終わったら解除）
  const [skillBan, setSkillBan] = useState({ black: false, white: false });

  const [winner, setWinner] = useState(null); // "black" | "white" | "draw" | null
  const [message, setMessage] = useState("");

  const counts = useMemo(() => countStones(board), [board]);
  const legalMoves = useMemo(() => getLegalMoves(board, turn), [board, turn]);

  const myNeed = turn === BLACK ? skillNeed.black : skillNeed.white;
  const myEnergy = turn === BLACK ? energy.black : energy.white;
  const myBanned = turn === BLACK ? skillBan.black : skillBan.white;

  const canUseSkill = winner === null && !myBanned && myEnergy >= myNeed;

  const accent = turn === BLACK ? "#7dd3fc" : "#fda4af";
  const isCpuTurn = mode === "cpu" && winner === null && turn !== humanSide;

  function decideWinner(nextBoard) {
    const { black, white, empty } = countStones(nextBoard);
    if (empty === 0) {
      if (black > white) return "black";
      if (white > black) return "white";
      return "draw";
    }
    const bm = getLegalMoves(nextBoard, BLACK).size;
    const wm = getLegalMoves(nextBoard, WHITE).size;
    if (bm === 0 && wm === 0) {
      if (black > white) return "black";
      if (white > black) return "white";
      return "draw";
    }
    return null;
  }

  // このプレイヤーの「直後ターン禁止」をその手番で消費（解除）
  function consumeSkillBan(player) {
    setSkillBan((prev) => {
      if (player === BLACK && prev.black) return { ...prev, black: false };
      if (player === WHITE && prev.white) return { ...prev, white: false };
      return prev;
    });
  }

  function maybeAutoPass(nextBoard, nextTurn) {
    const moves = getLegalMoves(nextBoard, nextTurn);
    if (moves.size > 0) return nextTurn;

    const otherTurn = other(nextTurn);
    const movesOther = getLegalMoves(nextBoard, otherTurn);
    if (movesOther.size > 0) {
      consumeSkillBan(nextTurn);
      setMessage(`${formatPlayer(nextTurn)}は置ける場所がないのでパス`);
      return otherTurn;
    }
    return nextTurn;
  }

  function applyMoveAndAdvance(r, c) {
    if (winner !== null) return;

    const flips = legalMoves.get(`${r},${c}`);
    if (!flips) return;

    consumeSkillBan(turn);

    const nextBoard = applyMove(board, r, c, turn, flips);

    // 裏返された側がエネルギー獲得（上限は「その人の必要量」まで）
    const flippedPlayer = other(turn);
    setEnergy((prev) => {
      const next = { ...prev };
      const cap = flippedPlayer === BLACK ? skillNeed.black : skillNeed.white;

      if (flippedPlayer === BLACK) next.black = clamp(next.black + flips.length, 0, cap);
      else next.white = clamp(next.white + flips.length, 0, cap);

      return next;
    });

    setBoard(nextBoard);

    const w = decideWinner(nextBoard);
    if (w) {
      setWinner(w);
      return;
    }

    const nextTurn = maybeAutoPass(nextBoard, other(turn));
    setTurn(nextTurn);
  }

  // 必殺：反転 → 置ける場所が無ければ相手ターンへ
  function useSkillNoAdvanceButPassIfNoMove() {
    if (!canUseSkill || winner !== null) return;

    const nextBoard = invertAll(board);
    setBoard(nextBoard);

    // 使用者のエネルギー0、次の必要量+5（最大20）
    setEnergy((prev) => {
      const next = { ...prev };
      if (turn === BLACK) next.black = 0;
      else next.white = 0;
      return next;
    });

    setSkillNeed((prev) => {
      const next = { ...prev };
      if (turn === BLACK) next.black = Math.min(SKILL_MAX, next.black + SKILL_STEP);
      else next.white = Math.min(SKILL_MAX, next.white + SKILL_STEP);
      return next;
    });

    // 相手の「次の手番」は必殺禁止
    setSkillBan((prev) => {
      const next = { ...prev };
      const opp = other(turn);
      if (opp === BLACK) next.black = true;
      else next.white = true;
      return next;
    });

    const w = decideWinner(nextBoard);
    if (w) {
      setWinner(w);
      setMessage(`${formatPlayer(turn)}が必殺「全反転」を発動！`);
      return;
    }

    const myMovesAfter = getLegalMoves(nextBoard, turn).size;
    if (myMovesAfter === 0) {
      setMessage(`${formatPlayer(turn)}が必殺「全反転」→ 置けないので相手ターンへ`);
      const nextTurn = maybeAutoPass(nextBoard, other(turn));
      setTurn(nextTurn);
      return;
    }

    setMessage(`${formatPlayer(turn)}が必殺「全反転」を発動！（このターンに続けて置けます）`);
  }

  function reset() {
    setBoard(createInitialBoard());
    setTurn(BLACK);
    setEnergy({ black: 0, white: 0 });
    setSkillNeed({ black: SKILL_BASE, white: SKILL_BASE });
    setSkillBan({ black: false, white: false });
    setWinner(null);
    setMessage("");
  }

  // CPUの手番で自動実行
  useEffect(() => {
    if (!isCpuTurn) return;

    const t = setTimeout(() => {
      const action = pickCpuAction({
        board,
        turn,
        energy,
        skillNeed,
        skillBan,
        difficulty,
      });

      if (action.type === "skill") {
        useSkillNoAdvanceButPassIfNoMove();
        return;
      }
      if (action.type === "move") {
        applyMoveAndAdvance(action.r, action.c);
        return;
      }

      const nextTurn = maybeAutoPass(board, turn);
      if (nextTurn !== turn) setTurn(nextTurn);
    }, difficulty === "easy" ? 280 : 420);

    return () => clearTimeout(t);
  }, [isCpuTurn, board, turn, energy, skillNeed, skillBan, difficulty]); // eslint-disable-line react-hooks/exhaustive-deps

  const statusText = useMemo(() => {
    if (winner === "black") return "黒の勝ち！";
    if (winner === "white") return "白の勝ち！";
    if (winner === "draw") return "引き分け！";
    return `手番：${formatPlayer(turn)}`;
  }, [turn, winner]);

  const skillDisabledReason = useMemo(() => {
    if (winner !== null) return "対局終了";
    if (myBanned) return "相手が直前に必殺を使ったため、この手番は必殺不可";
    if (myEnergy < myNeed) return `Energy不足（必要: ${myNeed}）`;
    if (mode === "cpu" && turn !== humanSide) return "CPUの手番";
    return "";
  }, [winner, myBanned, myEnergy, myNeed, mode, turn, humanSide]);

  return (
    <div className="page" style={{ "--accent": accent }}>
      <div className="wrap">
        <header className="header">
          <div className="brand">
            <div className="titleRow">
              <div className="title">リバーシ・チャージ</div>
              <span className="pill turn">{winner ? "結果" : `${formatPlayer(turn)}のターン`}</span>
            </div>
            <div className="sub">
              必殺コスト：黒 {skillNeed.black} / 白 {skillNeed.white}（使うたび +5、最大20）
              {(skillBan.black || skillBan.white) && " / 直後ターン必殺禁止あり"}
            </div>
          </div>

          <button onClick={reset} className="btn ghost">
            リセット
          </button>
        </header>

        <section className="settings">
          <div className="settingsGrid">
            <div className="setting">
              <div className="label">モード</div>
              <div className="seg">
                <button className={`segBtn ${mode === "cpu" ? "on" : ""}`} onClick={() => setMode("cpu")}>
                  CPU
                </button>
                <button className={`segBtn ${mode === "pvp" ? "on" : ""}`} onClick={() => setMode("pvp")}>
                  2人
                </button>
              </div>
            </div>

            <div className="setting">
              <div className="label">あなたの色</div>
              <div className="seg">
                <button
                  className={`segBtn ${humanSide === BLACK ? "on" : ""} ${mode !== "cpu" ? "disabled" : ""}`}
                  disabled={mode !== "cpu"}
                  onClick={() => setHumanSide(BLACK)}
                >
                  黒
                </button>
                <button
                  className={`segBtn ${humanSide === WHITE ? "on" : ""} ${mode !== "cpu" ? "disabled" : ""}`}
                  disabled={mode !== "cpu"}
                  onClick={() => setHumanSide(WHITE)}
                >
                  白
                </button>
              </div>
            </div>

            <div className="setting">
              <div className="label">CPU強さ</div>
              <div className="seg">
                <button
                  className={`segBtn ${difficulty === "easy" ? "on" : ""} ${mode !== "cpu" ? "disabled" : ""}`}
                  disabled={mode !== "cpu"}
                  onClick={() => setDifficulty("easy")}
                >
                  かんたん
                </button>
                <button
                  className={`segBtn ${difficulty === "normal" ? "on" : ""} ${mode !== "cpu" ? "disabled" : ""}`}
                  disabled={mode !== "cpu"}
                  onClick={() => setDifficulty("normal")}
                >
                  ふつう
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="hud">
          {/* 黒白カウント */}
          <div className="scoreGrid">
            <div className="card">
              <div className="scoreLabel">
                <span className="miniStone black" /> 黒
                {skillBan.black && <span className="miniPill">ロック中</span>}
              </div>
              <div className="scoreValue">{counts.black}</div>
              <div className="energyRow">
                <div className="energyText">Energy</div>
                <div className="energyBar">
                  <div className="energyFill" style={{ width: `${(energy.black / skillNeed.black) * 100}%` }} />
                </div>
                <div className="energyNum">
                  {energy.black}/{skillNeed.black}
                </div>
              </div>
            </div>

            <div className="card">
              <div className="scoreLabel">
                <span className="miniStone white" /> 白
                {skillBan.white && <span className="miniPill">ロック中</span>}
              </div>
              <div className="scoreValue">{counts.white}</div>
              <div className="energyRow">
                <div className="energyText">Energy</div>
                <div className="energyBar">
                  <div className="energyFill" style={{ width: `${(energy.white / skillNeed.white) * 100}%` }} />
                </div>
                <div className="energyNum">
                  {energy.white}/{skillNeed.white}
                </div>
              </div>
            </div>
          </div>

          {/* ★必殺ボタンを黒白UIの下に横長で配置 */}
          <div className="skillBar">
            <button
              onClick={useSkillNoAdvanceButPassIfNoMove}
              disabled={!canUseSkill || (mode === "cpu" && turn !== humanSide) || winner !== null}
              className={`btn skill wide ${
                canUseSkill && !(mode === "cpu" && turn !== humanSide) && winner === null ? "active" : "disabled"
              }`}
              title={skillDisabledReason || "必殺を発動"}
            >
              ⚡ 必殺：全反転（必要 Energy {myNeed}）
            </button>
          </div>

          {/* 状態 */}
          <div className="card state">
            <div className="stateTitle">状態</div>
            <div className="status">{statusText}</div>
            <div className="small">{message || (isCpuTurn ? "CPU思考中…" : " ")}</div>

            <div className="tip">
              置けるマスは <span className="dotLegend" /> で表示
            </div>
          </div>
        </section>

        <section className="boardWrap">
          <div className="board">
            {board.map((row, r) =>
              row.map((cell, c) => {
                const legal = winner === null && legalMoves.has(`${r},${c}`);
                const canClick = legal && !(mode === "cpu" && turn !== humanSide);

                return (
                  <button
                    key={`${r}-${c}`}
                    onClick={canClick ? () => applyMoveAndAdvance(r, c) : undefined}
                    disabled={!canClick}
                    className={`cell ${legal ? "legal" : ""}`}
                    title={!legal ? "" : canClick ? "ここに置けます" : "CPUの手番です"}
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
          <div className="note">
            {winner ? "リセットで再戦できます。" : "必殺ボタンは黒白カウントの下に固定（スマホで崩れない）"}
          </div>
        </footer>
      </div>
    </div>
  );
}