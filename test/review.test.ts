// Runs the same review logic with the same engine build (Stockfish 19 lite, single thread) in Node.
import { createRequire } from 'node:module';
import { parseGame, reviewGame, parseInfo, checkPuzzle, type PositionEval } from '../src/lib/analysis.ts';
import { OPERA, TRAP, UNFINISHED } from './samples.ts';
import { readFileSync } from 'node:fs';
const S2 = readFileSync(new URL('./sample-2.pgn', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

function engine() {
  let resolve: ((e: PositionEval) => void) | null = null; let lines: PositionEval['lines'] = [];
  const sf = require('stockfish')('lite-single', (line: string) => {
    const i = parseInfo(line); if (i) lines[i.multipv - 1] = { score: i.score, pv: i.pv };
    if (line.startsWith('bestmove') && resolve) { const r = resolve; resolve = null; r({ lines: lines.filter(Boolean) }); }
  });
  sf.processCommand('uci'); sf.processCommand('setoption name MultiPV value 2'); sf.processCommand('isready');
  const analyse = (fen: string) => new Promise<PositionEval>((res) => { lines = []; resolve = res; sf.processCommand('position fen ' + fen); sf.processCommand('go depth 16'); });
  return { analyse, stop: () => sf.terminate() };
}

const e = engine(); let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

const bad = parseGame(UNFINISHED); ok(!bad.ok && bad.error === 'noResult', 'unfinished game (*) is refused');
const fen = parseGame('[SetUp "1"]\n[FEN "8/8/8/8/8/8/8/K6k w - - 0 1"]\n[Result "1-0"]\n\n1. Kb1 1-0'); ok(!fen.ok && fen.error === 'customStart', 'game from a custom position is refused');
ok(!parseGame('hello').ok, 'random text is refused');

for (const [name, pgn, me] of [['TRAP as Black', TRAP, 'b'], ['OPERA as Black', OPERA, 'b'], ['OPERA as White', OPERA, 'w'], ['SAMPLE-2 as Black', S2, 'b'], ['SAMPLE-1 as Black', readFileSync(new URL('./sample-1.pgn', import.meta.url), 'utf8'), 'b']] as const) {
  const g = parseGame(pgn); if (!g.ok) { ok(false, name + ' parses'); continue; }
  const t0 = Date.now(); const r = await reviewGame(g.game, me, e.analyse);
  console.log(`\n== ${name}: ${g.game.plies} plies, ${r.flagged.length} flagged, ${r.puzzles.length} puzzles, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const f of r.flagged) console.log(`  ${f.moveNo}${f.color === 'w' ? '.' : '...'} ${f.played} [${f.kind} -${f.drop}] best ${f.best}${f.puzzle ? ' (puzzle)' : ''}\n     EN: ${f.explain.en}\n     AR: ${f.explain.ar}`);
  for (const p of r.puzzles) ok((await checkPuzzle(p, p.bestUci, e.analyse)) === 'best' && (await checkPuzzle(p, p.playedUci, e.analyse)) === 'wrong', `${name}: puzzle at move ${p.moveNo} accepts ${p.best}, rejects ${p.played}`);
  if (name === 'TRAP as Black') ok(r.flagged.some((f) => f.played === 'Nf6' && f.kind === 'blunder'), 'TRAP: 3...Nf6 is a blunder');
  if (name === 'OPERA as Black') ok(r.flagged.some((f) => f.played === 'Nxd7' && f.kind === 'blunder'), 'OPERA: 16...Nxd7 (allows mate) is a blunder');
  if (name === 'OPERA as White') ok(r.flagged.filter((f) => f.kind === 'blunder').length === 0, 'OPERA: Morphy (White) has no blunders');
}
e.stop(); console.log(fail ? `\n${fail} FAILED` : '\nALL PASS'); process.exit(fail ? 1 : 0);
