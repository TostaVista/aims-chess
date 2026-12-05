// Phase 2: saving on the device + backup file. Pure logic (no browser APIs), tested in Node.
// Privacy: a saved game keeps only the moves, the result, the date, the time control and the player's own name.
// The opponent's name and any site links in the PGN are not stored.
import { Chess, type Color } from 'chess.js';
import type { Flagged, GameInfo, Kind } from './analysis';

export const APP = 'aims-chess-coach';
export const SCHEMA = 1;
export const ENGINE = 'stockfish-19-lite depth 16';
export const INTERVALS = [1, 2, 4, 8, 16];   // days until a puzzle comes back, by box 1..5
export const DAILY_LIMIT = 10;                 // puzzles shown per day at most

export type GameRecord = {
  id: string; addedAt: string; pgn: string; me: Color; myName: string;
  result: string; date?: string; timeControl?: string; plies: number;
  flagged: Flagged[]; engine: string;
};
export type PuzzleRecord = {
  id: string; gameId: string; p: Flagged;
  box: number; due: string; attempts: number; solved: number;
  lastSeen?: string; lastResult?: Grade;
};
export type Grade = 'right' | 'wrong' | 'shown';
export type Backup = { app: typeof APP; schema: number; exportedAt: string; games: GameRecord[]; puzzles: PuzzleRecord[] };
export type Data = { games: GameRecord[]; puzzles: PuzzleRecord[] };

// ---------- dates: the player's own calendar day ----------
const pad = (n: number) => String(n).padStart(2, '0');
export const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function addDays(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number);
  return localDay(new Date(y, m - 1, d + n));
}

// ---------- ids ----------
function hash(s: string) {   // FNV-1a, 53-bit safe
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; }
  return (h2 >>> 11).toString(36) + h1.toString(36);
}
// The same game reviewed from the same side gets the same id, so it is saved once.
export const gameIdOf = (g: GameInfo, me: Color) => 'g' + hash([g.ucis.join(' '), me, g.result, g.date ?? ''].join('|'));

// ---------- records ----------
export function sanitizedPgn(g: GameInfo, me: Color) {
  const c = new Chess();
  for (const san of g.sans) c.move(san);
  const myName = (me === 'w' ? g.white : g.black) || 'Me';
  c.setHeader('Event', 'AIMS Chess Coach');
  if (g.date) c.setHeader('Date', g.date);
  c.setHeader('White', me === 'w' ? myName : 'Opponent');
  c.setHeader('Black', me === 'b' ? myName : 'Opponent');
  c.setHeader('Result', g.result);
  if (g.timeControl) c.setHeader('TimeControl', g.timeControl);
  return c.pgn();
}
export function makeRecords(g: GameInfo, me: Color, review: { flagged: Flagged[]; puzzles: Flagged[] }, now = new Date()): Data & { game: GameRecord } {
  const id = gameIdOf(g, me), today = localDay(now);
  const game: GameRecord = {
    id, addedAt: now.toISOString(), pgn: sanitizedPgn(g, me), me, myName: (me === 'w' ? g.white : g.black) || '',
    result: g.result, date: g.date, timeControl: g.timeControl, plies: g.plies, flagged: review.flagged, engine: ENGINE,
  };
  const puzzles = review.puzzles.map((p): PuzzleRecord => ({ id: `${id}:${p.ply}`, gameId: id, p, box: 1, due: today, attempts: 0, solved: 0 }));
  return { game, games: [game], puzzles };
}
export function addGame(data: Data, rec: { game: GameRecord; puzzles: PuzzleRecord[] }): { data: Data; added: boolean } {
  if (data.games.some((g) => g.id === rec.game.id)) return { data, added: false };
  const have = new Set(data.puzzles.map((p) => p.id));
  return { data: { games: [rec.game, ...data.games], puzzles: [...data.puzzles, ...rec.puzzles.filter((p) => !have.has(p.id))] }, added: true };
}
export const removeGame = (data: Data, id: string): Data => ({ games: data.games.filter((g) => g.id !== id), puzzles: data.puzzles.filter((p) => p.gameId !== id) });

// ---------- schedule (Leitner boxes) ----------
// Right first time: next box, comes back later. Wrong or "show the answer": back to box 1, comes back tomorrow.
export function grade(p: PuzzleRecord, g: Grade, now = new Date()): PuzzleRecord {
  const today = localDay(now);
  const box = g === 'right' ? Math.min(INTERVALS.length, p.box + 1) : 1;
  return { ...p, box, due: addDays(today, INTERVALS[box - 1]), attempts: p.attempts + 1, solved: p.solved + (g === 'right' ? 1 : 0), lastSeen: now.toISOString(), lastResult: g };
}
export function dueToday(puzzles: PuzzleRecord[], now = new Date(), limit = DAILY_LIMIT) {
  const today = localDay(now);
  return puzzles.filter((p) => p.due <= today).sort((a, b) => a.due.localeCompare(b.due) || a.box - b.box || b.p.drop - a.p.drop).slice(0, limit);
}

// ---------- backup file ----------
export const makeBackup = (data: Data, now = new Date()): Backup => ({ app: APP, schema: SCHEMA, exportedAt: now.toISOString(), games: data.games, puzzles: data.puzzles });
export const backupFileName = (now = new Date()) => `aims-chess-backup-${localDay(now)}.json`;

export type RestoreError = 'notJson' | 'wrongApp' | 'newerSchema' | 'badShape';
const KINDS: Kind[] = ['inaccuracy', 'mistake', 'blunder'];
const isStr = (x: unknown): x is string => typeof x === 'string';
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isDay = (x: unknown) => isStr(x) && /^\d{4}-\d{2}-\d{2}$/.test(x);
const isUci = (x: unknown) => isStr(x) && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(x);
const isText = (x: unknown) => !!x && typeof x === 'object' && isStr((x as any).en) && isStr((x as any).ar);
function okFen(f: unknown) { if (!isStr(f)) return false; try { new Chess(f); return true; } catch { return false; } }
function okFlagged(f: any): f is Flagged {
  return f && isNum(f.ply) && isNum(f.moveNo) && (f.color === 'w' || f.color === 'b') && isStr(f.played) && isStr(f.best)
    && isUci(f.bestUci) && isUci(f.playedUci) && isNum(f.drop) && KINDS.includes(f.kind) && isText(f.explain) && okFen(f.fenBefore)
    && typeof f.puzzle === 'boolean' && Array.isArray(f.bestLineSan) && f.bestLineSan.every(isStr) && isNum(f.bestWin);
}
function okGame(g: any): g is GameRecord {
  if (!g || !isStr(g.id) || !isStr(g.addedAt) || !isStr(g.pgn) || !(g.me === 'w' || g.me === 'b') || !isStr(g.myName) || !isStr(g.result)
    || !isNum(g.plies) || !Array.isArray(g.flagged) || !g.flagged.every(okFlagged)) return false;
  try { new Chess().loadPgn(g.pgn); return true; } catch { return false; }
}
const okPuzzle = (p: any): p is PuzzleRecord => p && isStr(p.id) && isStr(p.gameId) && okFlagged(p.p) && isNum(p.box) && p.box >= 1 && p.box <= INTERVALS.length
  && isDay(p.due) && isNum(p.attempts) && isNum(p.solved);

export function readBackup(text: string): { ok: true; backup: Backup } | { ok: false; error: RestoreError } {
  let j: any;
  try { j = JSON.parse(text); } catch { return { ok: false, error: 'notJson' }; }
  if (!j || j.app !== APP) return { ok: false, error: 'wrongApp' };
  if (!isNum(j.schema) || j.schema > SCHEMA) return { ok: false, error: 'newerSchema' };
  if (!Array.isArray(j.games) || !Array.isArray(j.puzzles) || !j.games.every(okGame) || !j.puzzles.every(okPuzzle)) return { ok: false, error: 'badShape' };
  const ids = new Set(j.games.map((g: GameRecord) => g.id));
  if (!j.puzzles.every((p: PuzzleRecord) => ids.has(p.gameId))) return { ok: false, error: 'badShape' };
  return { ok: true, backup: j as Backup };
}
// Restore merges: nothing on this device is deleted. For a puzzle on both sides, the one with more practice wins.
export function mergeBackup(data: Data, b: Backup): { data: Data; addedGames: number; addedPuzzles: number; updatedPuzzles: number } {
  const games = new Map(data.games.map((g) => [g.id, g]));
  let addedGames = 0, addedPuzzles = 0, updatedPuzzles = 0;
  for (const g of b.games) if (!games.has(g.id)) { games.set(g.id, g); addedGames++; }
  const puzzles = new Map(data.puzzles.map((p) => [p.id, p]));
  for (const p of b.puzzles) {
    const have = puzzles.get(p.id);
    if (!have) { puzzles.set(p.id, p); addedPuzzles++; }
    else if (p.attempts > have.attempts) { puzzles.set(p.id, p); updatedPuzzles++; }
  }
  const sorted = [...games.values()].sort((x, y) => y.addedAt.localeCompare(x.addedAt));
  return { data: { games: sorted, puzzles: [...puzzles.values()] }, addedGames, addedPuzzles, updatedPuzzles };
}
