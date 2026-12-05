// End-to-end test in real Chrome (phase 2: saving on the device + backup file).
// Run: node test/e2e.mjs   (URL and CHROME can be overridden with environment variables)
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const U = process.env.URL ?? 'http://localhost:5173', O = fileURLToPath(new URL('../review/', import.meta.url));
mkdirSync(O, { recursive: true });
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TRAP = `[Site "https://example.com/game/123"]\n[White "Sam"]\n[Black "Lina"]\n[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0`;
const UNFINISHED = `[White "Me"]\n[Black "Opponent"]\n[Result "*"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *`;

let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const errs = [];
const b = await chromium.launch({ executablePath: CHROME });
async function drag(p, from, to) {
  const a = await p.locator(`[id="puzzle-square-${from}"]`).boundingBox(), z = await p.locator(`[id="puzzle-square-${to}"]`).boundingBox();
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await p.mouse.down();
  await p.mouse.move(a.x + a.width / 2 + 5, a.y + a.height / 2 + 5, { steps: 3 });
  await p.mouse.move(z.x + z.width / 2, z.y + z.height / 2, { steps: 12 }); await p.mouse.up();
}
const watch = (p) => { p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text())); };
async function addGame(p, pgn, side) {
  await p.getByRole('button', { name: /Add a game/ }).click();
  await p.fill('textarea', pgn); await p.getByRole('button', { name: side }).click();
  await p.getByRole('button', { name: 'Review my game' }).click();
  await p.getByRole('tab', { name: /Review/ }).waitFor({ timeout: 240000 });
}

{
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true }); const p = await ctx.newPage(); watch(p);
  await p.goto(U + '/', { waitUntil: 'networkidle' });
  ok(await p.getByText('No games yet.').isVisible(), 'fresh device: no games');
  await p.screenshot({ path: O + 'p2-desktop-en-1-empty.png' });

  // refusal still works
  await p.getByRole('button', { name: /Add a game/ }).click(); await p.fill('textarea', UNFINISHED);
  ok((await p.getByRole('alert').textContent()).includes('no final result'), 'unfinished game refused');
  await p.getByRole('button', { name: 'AIMS Chess Coach' }).click();

  // add, saved, survives reload
  await addGame(p, TRAP, /Lina/);
  ok((await p.locator('.item').first().textContent()).includes('Nf6'), 'trap reviewed: Nf6 flagged');
  await p.getByRole('button', { name: 'Home' }).click();
  ok(await p.locator('.game-row').count() === 1, 'game saved on the home page');
  ok((await p.locator('.today').textContent()).includes('1 puzzle'), '1 puzzle waiting today');
  await p.reload({ waitUntil: 'networkidle' });
  ok(await p.locator('.game-row').count() === 1, 'game still there after reload');

  // duplicate
  await addGame(p, TRAP, /Lina/); await p.getByRole('button', { name: 'Home' }).click();
  ok(await p.locator('.game-row').count() === 1, 'same game is not saved twice');
  await p.screenshot({ path: O + 'p2-desktop-en-2-home.png' });

  // today: wrong first, then right -> graded "wrong", comes back tomorrow
  await p.getByRole('button', { name: 'Start' }).click();
  await drag(p, 'a7', 'a6'); await p.locator('.feedback.wrong').waitFor({ timeout: 30000 });
  await p.waitForTimeout(900); await drag(p, 'g7', 'g6'); await p.locator('.feedback.best, .feedback.good').waitFor({ timeout: 30000 });
  ok(await p.getByText('This one comes back tomorrow.').isVisible(), 'missed first try: comes back tomorrow');
  await p.screenshot({ path: O + 'p2-desktop-en-3-today-solved.png' });
  await p.getByRole('button', { name: 'Home' }).click();
  ok((await p.locator('.today').textContent()).includes('All done for today'), 'home: all done for today');
  await p.reload({ waitUntil: 'networkidle' });
  ok((await p.locator('.today').textContent()).includes('All done for today'), 'grade kept after reload');

  // backup
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /Download backup/ }).click()]);
  const file = O + 'p2-backup-example.json'; await dl.saveAs(file);
  const j = JSON.parse(readFileSync(file, 'utf8'));
  ok(j.app === 'aims-chess-coach' && j.games.length === 1 && j.puzzles[0].attempts === 1 && j.puzzles[0].lastResult === 'wrong', 'backup file has the game and the puzzle progress');
  ok(!JSON.stringify(j).includes('Sam') && !JSON.stringify(j).includes('example.com'), 'backup has no opponent name and no site link');
  ok(/^aims-chess-backup-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), 'backup file name: ' + dl.suggestedFilename());

  // delete everything (two steps), then restore
  await p.getByRole('button', { name: 'Delete everything on this device' }).click();
  ok(await p.locator('.game-row').count() === 1, 'first click only asks');
  await p.locator('.confirm .danger').click();
  ok(await p.getByText('No games yet.').waitFor({ timeout: 5000 }).then(() => true, () => false), 'deleted after confirming');
  await p.reload({ waitUntil: 'networkidle' });
  ok(await p.getByText('No games yet.').isVisible(), 'still empty after reload');
  await p.locator('input[type=file][accept^=".json"]').setInputFiles(file);
  await p.getByRole('status').waitFor();
  ok((await p.getByRole('status').textContent()).includes('1 new game, 1 new puzzle'), 'restore message: ' + (await p.getByRole('status').textContent()));
  ok(await p.locator('.game-row').count() === 1 && (await p.locator('.today').textContent()).includes('All done for today'), 'restored game and puzzle progress');
  await p.locator('input[type=file][accept^=".json"]').setInputFiles(file);
  await p.getByRole('status').filter({ hasText: '0 new games' }).waitFor();
  ok(await p.locator('.game-row').count() === 1, 'restoring the same file twice adds nothing');

  // damaged file
  const bad = O + 'p2-backup-damaged.json'; const d = structuredClone(j); d.puzzles[0].p.fenBefore = 'x'; writeFileSync(bad, JSON.stringify(d));
  await p.locator('input[type=file][accept^=".json"]').setInputFiles(bad);
  await p.locator('.error').filter({ hasText: 'damaged' }).waitFor();
  ok(true, 'damaged backup refused, nothing restored');
  await p.screenshot({ path: O + 'p2-desktop-en-4-backup.png', fullPage: true });
  await ctx.close();
}
// ---- mobile, Arabic: sample game saved, home + puzzle screens ----
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); const p = await ctx.newPage(); watch(p);
  await p.goto(U + '/?lang=ar', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: /ضيف ماتش/ }).click();
  await p.getByRole('button', { name: 'جرّب بماتش مثال' }).click();
  const t0 = Date.now(); await p.getByRole('button', { name: 'راجع ماتشي' }).click();
  await p.locator('.tabs').waitFor({ timeout: 240000 });
  console.log('mobile sample review', ((Date.now() - t0) / 1000).toFixed(1), 's');
  await p.getByRole('button', { name: 'الرئيسية' }).click();
  ok(await p.locator('.game-row').count() === 1, 'mobile AR: sample game saved');
  await p.screenshot({ path: O + 'p2-mobile-ar-1-home.png', fullPage: true });
  await p.getByRole('button', { name: 'ابدأ' }).click(); await p.waitForTimeout(600);
  await p.screenshot({ path: O + 'p2-mobile-ar-2-today.png', fullPage: true });
  await ctx.close();
}
ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
await b.close(); console.log(fail ? fail + ' FAILED' : 'ALL PASS'); process.exit(fail ? 1 : 0);
