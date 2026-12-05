// Makes a realistic club-level sample game: Stockfish at a low skill level plays both sides. Labelled as computer-generated.
import { createRequire } from 'node:module';
import { Chess } from 'chess.js';
const require = createRequire(import.meta.url);
let resolve: any = null;
const sf = require('stockfish')('lite-single', (l: string) => { if (l.startsWith('bestmove') && resolve) { const r = resolve; resolve = null; r(l.split(' ')[1]); } });
sf.processCommand('uci');
const c = new Chess(); const seed = +(process.argv[2] ?? 1);
for (let ply = 0; ply < 90 && !c.isGameOver(); ply++) {
  const skill = c.turn() === 'w' ? 8 : 2;   // White a bit stronger; Black = "you" makes the mistakes
  sf.processCommand(`setoption name Skill Level value ${skill}`); sf.processCommand('position fen ' + c.fen());
  const mv: string = await new Promise((r) => { resolve = r; sf.processCommand(`go depth ${4 + ((ply * seed) % 3)}`); });
  c.move({ from: mv.slice(0, 2), to: mv.slice(2, 4), promotion: mv[4] });
}
const res = c.isCheckmate() ? (c.turn() === 'w' ? '0-1' : '1-0') : c.isDraw() ? '1/2-1/2' : '1-0';
c.setHeader('Event', 'Sample game (computer-generated)'); c.setHeader('White', 'Opponent'); c.setHeader('Black', 'You'); c.setHeader('Result', res);
console.log(c.pgn().replace(/\s*$/, ''));
sf.terminate();
