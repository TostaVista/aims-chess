// Phase 2 storage logic: no engine needed (uses a fixed review).
import { parseGame, type Flagged } from '../src/lib/analysis.ts';
import { makeRecords, addGame, removeGame, grade, dueToday, makeBackup, readBackup, mergeBackup, addDays, localDay, gameIdOf, type Data } from '../src/lib/store.ts';
import { TRAP, OPERA } from './samples.ts';

let fail = 0; const ok = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const trap = (parseGame(TRAP + '\n') as any).game;
const withLink = (parseGame(`[Site "https://example.com/game/123"]\n[Link "https://example.com/game/123"]\n[Date "2026.11.30"]\n[TimeControl "600"]\n` + TRAP) as any).game;
const flagged: Flagged = { ply: 5, moveNo: 3, color: 'b', played: 'Nf6', best: 'g6', bestUci: 'g7g6', playedUci: 'g8f6', drop: 53, kind: 'blunder',
  explain: { en: 'x', ar: 'س' }, fenBefore: trap.fens[5], puzzle: true, bestLineSan: ['g6'], bestWin: 47 };
const day1 = new Date(2026, 11, 4, 10, 0);

// records + privacy
const rec = makeRecords(withLink, 'b', { flagged: [flagged], puzzles: [flagged] }, day1);
ok(!rec.game.pgn.includes('Sam') && rec.game.pgn.includes('Opponent') && rec.game.pgn.includes('Lina'), 'opponent name dropped, own name kept');
ok(!rec.game.pgn.includes('example.com'), 'site links not stored');
ok(rec.game.pgn.includes('2026.11.30') && rec.game.pgn.includes('TimeControl "600"'), 'date and time control kept');
ok(rec.puzzles.length === 1 && rec.puzzles[0].box === 1 && rec.puzzles[0].due === '2026-12-04', 'new puzzle is due today, box 1');
ok(gameIdOf(trap, 'b') === gameIdOf((parseGame(TRAP) as any).game, 'b') && gameIdOf(trap, 'b') !== gameIdOf(trap, 'w'), 'same game + side = same id; other side = other id');

// add / duplicate / remove
let data: Data = { games: [], puzzles: [] };
let r = addGame(data, rec); ok(r.added && r.data.games.length === 1 && r.data.puzzles.length === 1, 'game added with its puzzle');
data = r.data;
r = addGame(data, rec); ok(!r.added && r.data.games.length === 1, 'same game is not saved twice');
const opera = (parseGame(OPERA) as any).game;
data = addGame(data, makeRecords(opera, 'w', { flagged: [], puzzles: [] }, day1)).data;
ok(data.games.length === 2 && removeGame(data, rec.game.id).puzzles.length === 0, 'removing a game removes its puzzles');

// schedule
const p0 = data.puzzles[0];
ok(dueToday(data.puzzles, day1).length === 1, 'puzzle shows today');
const p1 = grade(p0, 'right', day1);
ok(p1.box === 2 && p1.due === '2026-12-06' && p1.solved === 1 && p1.attempts === 1, 'right: box 2, back in 2 days');
ok(dueToday([p1], day1).length === 0 && dueToday([p1], new Date(2026, 11, 6, 9)).length === 1, 'not due tomorrow, due on day 2');
const p2 = grade(p1, 'wrong', new Date(2026, 11, 6, 9));
ok(p2.box === 1 && p2.due === '2026-12-07', 'wrong: back to box 1, tomorrow');
ok(grade(p2, 'shown', new Date(2026, 11, 7)).box === 1, '"show the answer" counts as not solved');
let p = p0; for (let i = 0; i < 8; i++) p = grade(p, 'right', day1); ok(p.box === 5 && p.due === addDays('2026-12-04', 16), 'box stops at 5 (16 days)');
ok(addDays('2026-12-31', 1) === '2027-01-01' && addDays('2026-03-28', 2) === '2026-03-30', 'day arithmetic across year end');
ok(localDay(new Date(2026, 0, 5, 23, 59)) === '2026-01-05', 'local day uses the device calendar');
const many = Array.from({ length: 15 }, (_, i) => ({ ...p0, id: 'x' + i }));
ok(dueToday(many, day1).length === 10, 'at most 10 puzzles a day');

// backup
const b = makeBackup(data, day1);
const text = JSON.stringify(b);
const back = readBackup(text); ok(back.ok && back.backup.games.length === 2, 'backup reads back');
ok(!readBackup('nope').ok && (readBackup('nope') as any).error === 'notJson', 'not JSON refused');
ok((readBackup('{"app":"other"}') as any).error === 'wrongApp', 'other app file refused');
ok((readBackup(JSON.stringify({ ...b, schema: 99 })) as any).error === 'newerSchema', 'newer format refused');
const broken = JSON.parse(text); broken.puzzles[0].p.fenBefore = 'not a fen';
ok((readBackup(JSON.stringify(broken)) as any).error === 'badShape', 'damaged puzzle refused');
const orphan = JSON.parse(text); orphan.games = orphan.games.filter((g: any) => g.id !== orphan.puzzles[0].gameId);
ok((readBackup(JSON.stringify(orphan)) as any).error === 'badShape', 'puzzle without its game refused');
const badPgn = JSON.parse(text); badPgn.games[0].pgn = '1. e4 e5 2. Ke3 Ke6 3. Kxe5';
ok((readBackup(JSON.stringify(badPgn)) as any).error === 'badShape', 'illegal game refused');

// merge
const empty: Data = { games: [], puzzles: [] };
let m = mergeBackup(empty, b); ok(m.addedGames === 2 && m.addedPuzzles === 1, 'restore onto an empty device');
m = mergeBackup(data, b); ok(m.addedGames === 0 && m.addedPuzzles === 0 && m.data.games.length === 2, 'restore of the same data adds nothing');
const progressed = { ...data, puzzles: [p1] };
m = mergeBackup(data, makeBackup(progressed)); ok(m.updatedPuzzles === 1 && m.data.puzzles[0].box === 2, 'more practice in the file wins');
m = mergeBackup(progressed, b); ok(m.updatedPuzzles === 0 && m.data.puzzles[0].box === 2, 'more practice on the device is kept');

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS'); process.exit(fail ? 1 : 0);
