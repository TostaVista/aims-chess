// Stockfish 19 (lite, single thread) in a Web Worker, in the visitor's browser. Nothing is sent to a server.
import { parseInfo, type PositionEval, type Analyse } from './analysis';

export function createEngine(): { analyse: Analyse; newGame: () => void; stop: () => void } {
  const w = new Worker('/engine/stockfish-19-lite-single.js');
  let lines: PositionEval['lines'] = [];
  let queue: Promise<unknown> = Promise.resolve();
  let resolve: ((e: PositionEval) => void) | null = null;
  w.onmessage = (ev) => {
    const line = String(ev.data);
    const i = parseInfo(line); if (i) lines[i.multipv - 1] = { score: i.score, pv: i.pv };
    if (line.startsWith('bestmove') && resolve) { const r = resolve; resolve = null; r({ lines: lines.filter(Boolean) }); }
  };
  ['uci', 'setoption name MultiPV value 2', 'isready'].forEach((c) => w.postMessage(c));
  // One search at a time, fixed depth 16 (no time cap, so the same game always gets the same review).
  const analyse: Analyse = (fen) => {
    const run = queue.then(() => new Promise<PositionEval>((res) => {
      lines = []; resolve = res; w.postMessage('position fen ' + fen); w.postMessage('go depth 16');
    }));
    queue = run.catch(() => {});
    return run;
  };
  // Clear the engine's memory before each game, so earlier games don't change the result.
  const newGame = () => { queue = queue.then(() => { w.postMessage('ucinewgame'); }); };
  return { analyse, newGame, stop: () => w.terminate() };
}
