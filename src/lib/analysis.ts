// AIMS Chess Coach, demo: game review + puzzles from the player's own mistakes.
// Pure logic (no browser APIs), so it can be tested in Node with the same engine.
import { Chess, type Move, type Square, type Color, type PieceSymbol } from 'chess.js';

export type Score = { cp?: number; mate?: number };           // from the side to move
export type EngineLine = { score: Score; pv: string[] };      // pv in UCI (e2e4, e7e8q)
export type PositionEval = { lines: EngineLine[] };           // lines[0] = best, lines[1] = second best (if any)
export type Analyse = (fen: string) => Promise<PositionEval>;

export type Lang = 'ar' | 'en';
export type Kind = 'inaccuracy' | 'mistake' | 'blunder';
export type Flagged = {
  ply: number; moveNo: number; color: Color;
  played: string; best: string; bestUci: string; playedUci: string;
  drop: number; kind: Kind; explain: { ar: string; en: string };
  fenBefore: string; puzzle: boolean; bestLineSan: string[]; bestWin: number;
};
export type GameInfo = { white: string; black: string; result: string; date?: string; timeControl?: string; plies: number; sans: string[]; fens: string[]; ucis: string[]; note?: 'firstGameOnly' };
export type ParseError = 'empty' | 'unreadable' | 'noResult' | 'customStart' | 'noMoves';

// ---------- PGN: finished games only (hard rule: no help during a game) ----------
const RESULTS = new Set(['1-0', '0-1', '1/2-1/2']);
export function parseGame(text: string): { ok: true; game: GameInfo } | { ok: false; error: ParseError } {
  const raw = text.replace(/\r/g, '').trim();
  if (!raw) return { ok: false, error: 'empty' };
  const games = raw.split(/\n\s*\n(?=\[Event\s)/);
  const pgn = games[0];
  const chess = new Chess();
  try { chess.loadPgn(pgn); } catch { return { ok: false, error: 'unreadable' }; }
  const h = chess.getHeaders();
  // A game from a custom position could be used to analyse a live position: refuse it.
  if (h.FEN || h.SetUp === '1') return { ok: false, error: 'customStart' };
  const tail = pgn.trim().split(/\s+/).pop() ?? '';
  const result = h.Result && RESULTS.has(h.Result) ? h.Result : RESULTS.has(tail) ? tail : '';
  if (!result || tail === '*' || h.Result === '*') return { ok: false, error: 'noResult' };
  const hist = chess.history({ verbose: true }) as Move[];
  if (!hist.length) return { ok: false, error: 'noMoves' };
  const fens = [hist[0].before, ...hist.map((m) => m.after)];
  return { ok: true, game: {
    white: h.White && h.White !== '?' ? h.White : '', black: h.Black && h.Black !== '?' ? h.Black : '',
    result, date: h.Date && !h.Date.includes('?') ? h.Date : undefined, timeControl: h.TimeControl && h.TimeControl !== '-' ? h.TimeControl : undefined,
    plies: hist.length, sans: hist.map((m) => m.san), ucis: hist.map((m) => m.from + m.to + (m.promotion ?? '')), fens,
    note: games.length > 1 ? 'firstGameOnly' : undefined,
  } };
}

// ---------- scoring ----------
// Winning chance (0..100) for the side to move, Lichess's formula. Mate counts as 100 / 0.
export function winChance(s: Score): number {
  if (s.mate !== undefined) return s.mate > 0 ? 100 : s.mate < 0 ? 0 : 0;
  const cp = Math.max(-1500, Math.min(1500, s.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}
export const KIND_AT: [Kind, number][] = [['blunder', 30], ['mistake', 20], ['inaccuracy', 10]];

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME: Record<Lang, Record<PieceSymbol, string>> = {
  en: { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' },
  ar: { p: 'عسكري', n: 'حصان', b: 'فيل', r: 'طابية', q: 'وزير', k: 'ملك' },
};
function material(c: Chess, me: Color) {
  let s = 0;
  for (const row of c.board()) for (const p of row) if (p) s += (p.color === me ? 1 : -1) * VALUE[p.type];
  return s;
}
function play(fen: string, ucis: string[]) {
  const c = new Chess(fen); const moves: Move[] = [];
  for (const u of ucis) { try { moves.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })); } catch { break; } }
  return { c, moves };
}
function sanLine(fen: string, ucis: string[], n: number) { return play(fen, ucis.slice(0, n)).moves.map((m) => m.san); }

// Pieces of value >= 3 (or the king) that the piece on `sq` attacks.
function forkTargets(c: Chess, sq: Square, me: Color) {
  const out: PieceSymbol[] = [];
  for (const row of c.board()) for (const p of row) {
    if (!p || p.color === me || (p.type !== 'k' && VALUE[p.type] < 3)) continue;
    if (c.attackers(p.square, me).includes(sq)) out.push(p.type);
  }
  return out;
}

// ---------- plain explanation, built only from board facts ----------
function explain(fenBefore: string, played: string, me: Color, before: PositionEval, after: PositionEval | null, afterFen: string, mateNow: boolean) {
  const best = before.lines[0], bestUci = best.pv[0];
  const bestSan = sanLine(fenBefore, [bestUci], 1)[0];
  const say = (en: string, ar: string) => ({ en, ar });
  const nowMat = material(new Chess(fenBefore), me);

  // 1. You missed a forced mate.
  if (best.score.mate && best.score.mate > 0)
    return say(`${bestSan} would have forced checkmate in ${best.score.mate}. Look for checks first when the enemy king is exposed.`,
      `${bestSan} كانت هتجيب كش مات في ${best.score.mate}. لما الملك التاني يبقى مكشوف، دوّر على الكشّات الأول.`);
  // 2. Your move lets the opponent mate.
  const opp = after?.lines[0];
  if (!mateNow && opp?.score.mate && opp.score.mate > 0) {
    const reply = sanLine(afterFen, opp.pv, 1)[0];
    return say(`After ${played}, your opponent has a forced mate starting with ${reply}. ${bestSan} keeps your king safe.`,
      `بعد ${played}، الخصم عنده كش مات إجباري بيبدأ بـ ${reply}. ${bestSan} كانت بتحمي ملكك.`);
  }
  // 3. Your move loses material.
  if (opp) {
    const { c, moves } = play(afterFen, opp.pv.slice(0, 3));
    const lost = nowMat - material(c, me);
    const cap = moves.find((m) => m.color !== me && m.captured);
    if (lost >= 2 && cap) {
      const piece = NAME.en[cap.captured!], pieceAr = NAME.ar[cap.captured!];
      return say(`After ${played}, ${cap.san} wins your ${piece}. ${bestSan} was safer.`,
        `بعد ${played}، ${cap.san} بتكسب ${pieceAr} بتاعك. ${bestSan} كانت أأمن.`);
    }
  }
  // 4. You missed a fork or a free piece.
  const { c: cb, moves: mb } = play(fenBefore, best.pv.slice(0, 3));
  const won = material(cb, me) - nowMat;
  if (mb[0]) {
    const afterBest = new Chess(fenBefore); afterBest.move(mb[0].san);
    const targets = forkTargets(afterBest, mb[0].to as Square, me);
    if (targets.length >= 2 && won >= 2) {
      const list = (l: Lang) => targets.map((t) => NAME[l][t]).join(l === 'en' ? ' and ' : ' و');
      return say(`${bestSan} attacks your opponent's ${list('en')} at the same time (a fork), and wins material.`,
        `${bestSan} بتهاجم ${list('ar')} في نفس الوقت (شوكة)، وبتكسب خامات.`);
    }
    if (won >= 2 && mb[0].captured && VALUE[mb[0].captured] >= won)
      return say(`${bestSan} wins a ${NAME.en[mb[0].captured]} that wasn't defended well enough.`,
        `${bestSan} بتكسب ${NAME.ar[mb[0].captured]} مكانش محمي كفاية.`);
    if (won >= 2)
      return say(`${bestSan} starts a sequence that wins material.`, `${bestSan} بتبدأ سلسلة نقلات بتكسب خامات.`);
  }
  // 5. Fallback: positional.
  return say(`${bestSan} keeps a better position. ${played} gives your opponent more chances.`,
    `${bestSan} بتحافظ على وضع أحسن. ${played} بتدّي الخصم فرص أكتر.`);
}

// ---------- the review ----------
export async function reviewGame(game: GameInfo, me: Color, analyse: Analyse, onProgress?: (done: number, total: number) => void) {
  const evals: (PositionEval | null)[] = [];
  // Only the positions we need: before and after each of the player's moves.
  const need = new Set<number>();
  game.fens.forEach((_, i) => { if (i < game.plies && new Chess(game.fens[i]).turn() === me) { need.add(i); need.add(i + 1); } });
  const list = [...need].sort((a, b) => a - b);
  for (let k = 0; k < list.length; k++) {
    const i = list[k]; const c = new Chess(game.fens[i]);
    evals[i] = c.isGameOver() ? null : await analyse(game.fens[i]);
    onProgress?.(k + 1, list.length);
  }
  const flagged: Flagged[] = [];
  for (let i = 0; i < game.plies; i++) {
    const c = new Chess(game.fens[i]);
    if (c.turn() !== me || !evals[i]) continue;
    const before = evals[i]!, bestLine = before.lines[0];
    if (!bestLine?.pv[0] || bestLine.pv[0] === game.ucis[i]) continue;
    const afterBoard = new Chess(game.fens[i + 1]);
    const mateNow = afterBoard.isCheckmate();
    const afterWin = mateNow ? 100 : afterBoard.isDraw() || afterBoard.isStalemate() ? 50 : 100 - winChance(evals[i + 1]!.lines[0].score);
    const drop = winChance(bestLine.score) - afterWin;
    // Mate rules (as Lichess): allowing a forced mate is a blunder; missing your own forced mate is at least a mistake.
    const oppMate = !mateNow && evals[i + 1]?.lines[0].score.mate;
    const allowsMate = !!oppMate && oppMate > 0 && !(bestLine.score.mate && bestLine.score.mate < 0);
    const missedMate = !!bestLine.score.mate && bestLine.score.mate > 0 && !mateNow && !(evals[i + 1]?.lines[0].score.mate && evals[i + 1]!.lines[0].score.mate! < 0);
    const kind = allowsMate ? 'blunder' : KIND_AT.find(([, at]) => drop >= at)?.[0] ?? (missedMate ? 'mistake' : undefined);
    if (!kind) continue;
    const legal = c.moves().length;
    flagged.push({
      ply: i, moveNo: Math.floor(i / 2) + 1, color: me,
      played: game.sans[i], playedUci: game.ucis[i],
      best: sanLine(game.fens[i], [bestLine.pv[0]], 1)[0], bestUci: bestLine.pv[0],
      bestLineSan: sanLine(game.fens[i], bestLine.pv, 6),
      drop: Math.round(drop), kind, fenBefore: game.fens[i],
      puzzle: kind !== 'inaccuracy' && legal > 1, bestWin: winChance(bestLine.score),
      explain: explain(game.fens[i], game.sans[i], me, before, mateNow ? null : evals[i + 1], game.fens[i + 1], mateNow),
    });
  }
  const puzzles = flagged.filter((f) => f.puzzle).sort((a, b) => b.drop - a.drop).slice(0, 5);
  return { flagged, puzzles };
}

// Puzzle check. Accepted: the engine's best move, any move that mates at once, or any move the engine rates
// within 5 points of winning chance of the best one, as long as it doesn't allow a forced mate.
export const GOOD_ENOUGH = 5;
export async function checkPuzzle(p: Flagged, uci: string, analyse: Analyse): Promise<'best' | 'good' | 'wrong' | 'illegal'> {
  const promo = p.bestUci.length > 4 ? (uci[4] ?? 'q') : '';
  if (uci.slice(0, 4) + promo === p.bestUci) return 'best';
  const c = new Chess(p.fenBefore);
  try { c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' }); } catch { return 'illegal'; }
  if (c.isCheckmate()) return 'best';
  if (uci.slice(0, 4) === p.playedUci.slice(0, 4)) return 'wrong';
  if (c.isGameOver()) return c.isDraw() && p.bestWin <= 50 + GOOD_ENOUGH ? 'good' : 'wrong';
  const reply = (await analyse(c.fen())).lines[0].score;
  if (reply.mate && reply.mate > 0) return 'wrong';
  return p.bestWin - (100 - winChance(reply)) <= GOOD_ENOUGH ? 'good' : 'wrong';
}

// UCI "info" line parser, shared by the browser worker and the Node test. Partial scores (lowerbound/upperbound) are skipped.
export function parseInfo(line: string): { multipv: number; depth: number; score: Score; pv: string[] } | null {
  if (!line.startsWith('info ')) return null;
  const t = line.split(/\s+/); const at = (k: string) => t.indexOf(k);
  const si = at('score'), pi = at('pv');
  if (si < 0 || pi < 0 || t.includes('lowerbound') || t.includes('upperbound')) return null;
  const v = +t[si + 2]; const score: Score = t[si + 1] === 'mate' ? { mate: v } : { cp: v };
  return { depth: +t[at('depth') + 1], multipv: at('multipv') >= 0 ? +t[at('multipv') + 1] : 1, score, pv: t.slice(pi + 1) };
}
