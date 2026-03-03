import { useEffect, useMemo, useState } from "react";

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

// ========== CPU評価（ふつう） ==========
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

  // 必殺の使いどころ（ざっくり）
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
      // パス＝その人の手番が消費された扱いなので、直後ターン禁止も解除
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

    // 手を打った＝その人の手番が消費されたので、直後ターン禁止を解除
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

  // ★変更点：必殺を使っても手番は交代しない（このターンに置ける）
  function useSkillNoAdvance() {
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

    setMessage(`${formatPlayer(turn)}が必殺「全反転」を発動！（このターンに続けて置けます）`);

    const w = decideWinner(nextBoard);
    if (w) setWinner(w);
    // ここで setTurn はしない！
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
        // 手番は変わらないので、state更新後にもう一度effectが走って「置く」行動になる
        useSkillNoAdvance();
        return;
      }
      if (action.type === "move") {
        applyMoveAndAdvance(action.r, action.c);
        return;
      }

      const nextTurn = maybeAutoPass(board, turn);
      if (nextTurn !== turn) setTurn(nextTurn);
    }, difficulty === "easy" ? 350 : 550);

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
    <div style={{ ...styles.page, "--accent": accent }}>
      <div style={styles.wrap}>
        <header style={styles.header}>
          <div style={styles.brand}>
            <div style={styles.titleRow}>
              <div style={styles.title}>リバーシ・チャージ</div>
              <span style={styles.turnPill}>
                {winner ? "結果" : `${formatPlayer(turn)}のターン`}
              </span>
              {mode === "cpu" && (
                <span style={styles.cpuPill}>
                  CPU対戦：{formatPlayer(other(humanSide))}（{difficulty === "easy" ? "かんたん" : "ふつう"}）
                </span>
              )}
            </div>
            <div style={styles.sub}>
              必殺コスト：黒 {skillNeed.black} / 白 {skillNeed.white}（使うたび +5、最大20）
              {skillBan.black || skillBan.white ? " / 直後ターン必殺禁止あり" : ""}
            </div>
          </div>

          <button onClick={reset} style={styles.resetBtn}>
            リセット
          </button>
        </header>

        <div style={styles.hud}>
          <div style={styles.scoreGrid}>
            <div style={styles.scoreCard}>
              <div style={styles.scoreLabel}>
                <span style={{ ...styles.miniStone, background: "#111" }} /> 黒
                {skillBan.black && <span style={styles.lockPill}>次の手番ロック中</span>}
              </div>
              <div style={styles.scoreValue}>{counts.black}</div>
              <div style={styles.energyRow}>
                <div style={styles.energyText}>Energy</div>
                <div style={styles.energyBar}>
                  <div
                    style={{
                      ...styles.energyFill,
                      width: `${(energy.black / skillNeed.black) * 100}%`,
                    }}
                  />
                </div>
                <div style={styles.energyNum}>
                  {energy.black}/{skillNeed.black}
                </div>
              </div>
            </div>

            <div style={styles.scoreCard}>
              <div style={styles.scoreLabel}>
                <span
                  style={{
                    ...styles.miniStone,
                    background: "#f5f5f5",
                    border: "1px solid rgba(0,0,0,0.25)",
                  }}
                />{" "}
                白
                {skillBan.white && <span style={styles.lockPill}>次の手番ロック中</span>}
              </div>
              <div style={styles.scoreValue}>{counts.white}</div>
              <div style={styles.energyRow}>
                <div style={styles.energyText}>Energy</div>
                <div style={styles.energyBar}>
                  <div
                    style={{
                      ...styles.energyFill,
                      width: `${(energy.white / skillNeed.white) * 100}%`,
                    }}
                  />
                </div>
                <div style={styles.energyNum}>
                  {energy.white}/{skillNeed.white}
                </div>
              </div>
            </div>
          </div>

          <div style={styles.stateCard}>
            <div style={styles.stateTitle}>状態</div>
            <div style={styles.status}>{statusText}</div>
            <div style={styles.small}>{message || (isCpuTurn ? "CPU思考中…" : " ")}</div>

            <button
              onClick={useSkillNoAdvance}
              disabled={!canUseSkill || (mode === "cpu" && turn !== humanSide) || winner !== null}
              style={{
                ...styles.skillBtn,
                ...((canUseSkill && !(mode === "cpu" && turn !== humanSide) && winner === null)
                  ? styles.skillBtnActive
                  : styles.skillBtnDisabled),
              }}
              title={skillDisabledReason || "必殺を発動"}
            >
              <span style={styles.skillIcon}>⚡</span>
              <span>
                必殺：全反転 <span style={styles.skillSub}>（必要 Energy {myNeed}）</span>
              </span>
            </button>

            <div style={styles.tip}>
              置けるマスは <span style={styles.tipDot} /> で表示
            </div>
          </div>
        </div>

        <div style={styles.boardWrap}>
          <div style={styles.board}>
            {board.map((row, r) =>
              row.map((cell, c) => {
                const legal = winner === null && legalMoves.has(`${r},${c}`);
                const canClick = legal && !(mode === "cpu" && turn !== humanSide);

                return (
                  <button
                    key={`${r}-${c}`}
                    onClick={canClick ? () => applyMoveAndAdvance(r, c) : undefined}
                    disabled={!canClick}
                    style={{
                      ...styles.cell,
                      outline: legal ? `2px solid rgba(255,255,255,0.70)` : "none",
                      cursor: canClick ? "pointer" : "default",
                      opacity: winner !== null && legal ? 0.65 : 1,
                    }}
                    title={!legal ? "" : canClick ? "ここに置けます" : "CPUの手番です"}
                  >
                    {cell !== EMPTY ? (
                      <span
                        style={{
                          ...styles.stone,
                          background: cell === BLACK ? "#0a0a0a" : "#f7f7f7",
                          border:
                            cell === WHITE
                              ? "1px solid rgba(0,0,0,0.18)"
                              : "1px solid rgba(255,255,255,0.06)",
                        }}
                      />
                    ) : (
                      legal && <span style={styles.dot} />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        <footer style={styles.footer}>
          <div style={styles.note}>
            {winner ? "リセットで再戦できます。" : "新ルール：必殺を使っても同じターンに置けます。"}
          </div>
        </footer>
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background:
      "radial-gradient(1200px 800px at 20% 10%, rgba(125, 211, 252, 0.12), transparent 55%), radial-gradient(900px 700px at 80% 20%, rgba(253, 164, 175, 0.10), transparent 60%), #07101f",
    color: "#e8eefc",
    display: "flex",
    justifyContent: "center",
    padding: 20,
    boxSizing: "border-box",
    fontFamily:
      'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, "Helvetica Neue", Arial, "Noto Sans", "Apple Color Emoji","Segoe UI Emoji"',
  },
  wrap: { width: "min(1040px, 100%)" },

  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 12,
  },
  brand: { display: "flex", flexDirection: "column", gap: 6 },
  titleRow: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  title: { fontSize: 26, fontWeight: 900, letterSpacing: 0.3 },
  turnPill: {
    padding: "6px 10px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.14)",
    background: "rgba(255,255,255,0.06)",
    boxShadow: "0 10px 30px rgba(0,0,0,0.22)",
    fontSize: 13,
    fontWeight: 800,
    color: "var(--accent)",
  },
  cpuPill: {
    padding: "6px 10px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.14)",
    background: "rgba(255,255,255,0.06)",
    fontSize: 13,
    fontWeight: 800,
    opacity: 0.92,
  },
  sub: { opacity: 0.82, fontSize: 13, lineHeight: 1.4 },

  resetBtn: {
    padding: "10px 12px",
    borderRadius: 14,
    border: "1px solid rgba(255,255,255,0.14)",
    background: "rgba(255,255,255,0.06)",
    color: "#e8eefc",
    cursor: "pointer",
    fontWeight: 800,
  },

  hud: {
    display: "grid",
    gridTemplateColumns: "1.25fr 1fr",
    gap: 12,
    marginBottom: 14,
  },

  scoreGrid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: 12,
  },
  scoreCard: {
    borderRadius: 18,
    padding: 14,
    border: "1px solid rgba(255,255,255,0.12)",
    background: "rgba(255,255,255,0.05)",
    boxShadow: "0 14px 40px rgba(0,0,0,0.22)",
  },
  scoreLabel: {
    fontSize: 13,
    opacity: 0.9,
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontWeight: 800,
    flexWrap: "wrap",
  },
  lockPill: {
    marginLeft: 6,
    padding: "3px 8px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.14)",
    background: "rgba(255,255,255,0.06)",
    fontSize: 11,
    fontWeight: 900,
    opacity: 0.9,
  },
  scoreValue: { fontSize: 44, fontWeight: 900, letterSpacing: 0.3, marginTop: 6, lineHeight: 1 },
  miniStone: { width: 14, height: 14, borderRadius: 999, display: "inline-block" },

  energyRow: { marginTop: 10, display: "grid", gridTemplateColumns: "52px 1fr 62px", gap: 8, alignItems: "center" },
  energyText: { fontSize: 12, opacity: 0.85, fontWeight: 700 },
  energyNum: { fontSize: 12, opacity: 0.9, textAlign: "right", fontWeight: 800 },
  energyBar: {
    height: 10,
    borderRadius: 999,
    background: "rgba(255,255,255,0.08)",
    border: "1px solid rgba(255,255,255,0.10)",
    overflow: "hidden",
  },
  energyFill: {
    height: "100%",
    borderRadius: 999,
    background: "linear-gradient(90deg, var(--accent), rgba(255,255,255,0.65))",
  },

  stateCard: {
    borderRadius: 18,
    padding: 14,
    border: "1px solid rgba(255,255,255,0.12)",
    background: "rgba(255,255,255,0.05)",
    boxShadow: "0 14px 40px rgba(0,0,0,0.22)",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  stateTitle: { fontSize: 12, opacity: 0.8, fontWeight: 800 },
  status: { fontSize: 18, fontWeight: 900, color: "var(--accent)" },
  small: { fontSize: 12, opacity: 0.85, minHeight: 16 },

  skillBtn: {
    marginTop: 6,
    width: "100%",
    borderRadius: 18,
    padding: "14px 14px",
    border: "1px solid rgba(255,255,255,0.14)",
    fontWeight: 950,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    letterSpacing: 0.2,
    userSelect: "none",
  },
  skillBtnActive: {
    background: "linear-gradient(135deg, rgba(255, 199, 0, 0.95), rgba(255, 85, 0, 0.95))",
    color: "#0b0b0b",
    cursor: "pointer",
  },
  skillBtnDisabled: {
    background: "rgba(255,255,255,0.06)",
    color: "rgba(232,238,252,0.75)",
    cursor: "not-allowed",
  },
  skillIcon: { fontSize: 18 },
  skillSub: { fontSize: 12, opacity: 0.85, fontWeight: 900 },

  tip: { marginTop: "auto", fontSize: 12, opacity: 0.85, display: "flex", alignItems: "center", gap: 8 },
  tipDot: { width: 10, height: 10, borderRadius: 999, background: "rgba(255,255,255,0.70)" },

  boardWrap: {
    borderRadius: 22,
    padding: 14,
    border: "1px solid rgba(255,255,255,0.12)",
    background: "rgba(255,255,255,0.04)",
    boxShadow: "0 18px 60px rgba(0,0,0,0.25)",
  },
  board: {
    display: "grid",
    gridTemplateColumns: `repeat(${N}, 1fr)`,
    gap: 8,
  },
  cell: {
    width: "100%",
    aspectRatio: "1 / 1",
    borderRadius: 14,
    border: "1px solid rgba(255,255,255,0.12)",
    background: "linear-gradient(180deg, rgba(38, 184, 120, 0.25), rgba(38, 184, 120, 0.16))",
    position: "relative",
    display: "grid",
    placeItems: "center",
  },
  stone: {
    width: "72%",
    height: "72%",
    borderRadius: 9999,
    boxShadow: "0 10px 22px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.22)",
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 999,
    background: "rgba(255,255,255,0.75)",
  },

  footer: { marginTop: 12, opacity: 0.82, fontSize: 12 },
  note: { lineHeight: 1.5 },
};