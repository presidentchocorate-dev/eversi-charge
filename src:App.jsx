import { useMemo, useState } from "react";

const N = 8;
const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;

function other(p) {
  return p === BLACK ? WHITE : BLACK;
}

function inBounds(r, c) {
  return r >= 0 && r < N && c >= 0 && c < N;
}

function createInitialBoard() {
  const b = Array.from({ length: N }, () => Array(N).fill(EMPTY));
  b[3][3] = WHITE;
  b[3][4] = BLACK;
  b[4][3] = BLACK;
  b[4][4] = WHITE;
  return b;
}

const DIRS = [
  [-1,-1],[-1,0],[-1,1],
  [0,-1],[0,1],
  [1,-1],[1,0],[1,1]
];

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

    if (line.length && inBounds(rr, cc) && board[rr][cc] === player) {
      flips.push(...line);
    }
  }

  return flips;
}

function getLegalMoves(board, player) {
  const moves = new Map();
  for (let r=0;r<N;r++){
    for (let c=0;c<N;c++){
      const flips = getFlips(board,r,c,player);
      if (flips.length) moves.set(`${r},${c}`, flips);
    }
  }
  return moves;
}

function deepCopyBoard(b){
  return b.map(r=>r.slice());
}

function applyMove(board, r, c, player, flips){
  const next = deepCopyBoard(board);
  next[r][c]=player;
  flips.forEach(([fr,fc])=>next[fr][fc]=player);
  return next;
}

function invertAll(board){
  const next = deepCopyBoard(board);
  for(let r=0;r<N;r++){
    for(let c=0;c<N;c++){
      if(next[r][c]===BLACK) next[r][c]=WHITE;
      else if(next[r][c]===WHITE) next[r][c]=BLACK;
    }
  }
  return next;
}

function countStones(board){
  let black=0,white=0,empty=0;
  for(let r=0;r<N;r++){
    for(let c=0;c<N;c++){
      if(board[r][c]===BLACK) black++;
      else if(board[r][c]===WHITE) white++;
      else empty++;
    }
  }
  return {black,white,empty};
}

export default function App(){

  const [board,setBoard] = useState(createInitialBoard);
  const [turn,setTurn] = useState(BLACK);
  const [energy,setEnergy] = useState({black:0,white:0});

  const legalMoves = useMemo(()=>getLegalMoves(board,turn),[board,turn]);

  function handleMove(r,c){
    const flips = legalMoves.get(`${r},${c}`);
    if(!flips) return;

    const next = applyMove(board,r,c,turn,flips);
    const flippedPlayer = other(turn);

    setEnergy(prev=>{
      const nextE={...prev};
      if(flippedPlayer===BLACK)
        nextE.black=Math.min(10,nextE.black+flips.length);
      else
        nextE.white=Math.min(10,nextE.white+flips.length);
      return nextE;
    });

    setBoard(next);
    setTurn(other(turn));
  }

  function useSkill(){
    if(turn===BLACK && energy.black<10) return;
    if(turn===WHITE && energy.white<10) return;

    const next = invertAll(board);

    setBoard(next);

    setEnergy(prev=>{
      const nextE={...prev};
      if(turn===BLACK) nextE.black=0;
      else nextE.white=0;
      return nextE;
    });

    setTurn(other(turn));
  }

  return (
    <div style={{padding:20,fontFamily:"sans-serif"}}>
      <h2>リバーシ・チャージ</h2>
      <p>手番：{turn===BLACK?"黒":"白"}</p>
      <p>黒 Energy: {energy.black} / 白 Energy: {energy.white}</p>

      <button onClick={useSkill}>
        必殺（Energy10で使用）
      </button>

      <div style={{
        display:"grid",
        gridTemplateColumns:`repeat(${N},50px)`,
        gap:"4px",
        marginTop:"20px"
      }}>
        {board.map((row,r)=>
          row.map((cell,c)=>{
            const legal = legalMoves.has(`${r},${c}`);
            return (
              <div
                key={r+"-"+c}
                onClick={()=>handleMove(r,c)}
                style={{
                  width:50,
                  height:50,
                  background:"green",
                  display:"flex",
                  alignItems:"center",
                  justifyContent:"center",
                  cursor: legal?"pointer":"default"
                }}
              >
                {cell!==0 && (
                  <div style={{
                    width:30,
                    height:30,
                    borderRadius:"50%",
                    background: cell===1?"black":"white"
                  }}/>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  )
}