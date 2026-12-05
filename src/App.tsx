import { useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import { Chess, type Color } from 'chess.js';
import { parseGame, reviewGame, checkPuzzle, type Analyse, type Flagged, type GameInfo, type Lang } from './lib/analysis';
import { createEngine } from './lib/engine';
import { makeRecords, addGame, removeGame, grade, dueToday, makeBackup, backupFileName, readBackup, mergeBackup, localDay,
  type Data, type GameRecord, type PuzzleRecord, type Grade } from './lib/store';
import * as db from './lib/db';
import { T, type Text } from './i18n';
import SAMPLE from './sample-game.pgn?raw';

const BOARD = { darkSquareStyle: { backgroundColor: '#2c4a5e' }, lightSquareStyle: { backgroundColor: '#c9d8de' }, animationDurationInMs: 200 };
const KIND_COLOR = { inaccuracy: '#ffb547', mistake: '#ff8a4c', blunder: '#ff5d73' } as const;
const arrow = (uci: string, color: string) => ({ startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4), color });
type View = { k: 'home' } | { k: 'add' } | { k: 'game'; id: string; tab: 'review' | 'puzzles' } | { k: 'today' };

export default function App() {
  const [lang, setLang] = useState<Lang>(() => (new URLSearchParams(location.search).get('lang') === 'ar' ? 'ar' : 'en'));
  const t = T[lang];
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = t.dir; document.title = t.title; }, [lang, t]);

  // ---- data on this device ----
  // If this browser blocks storage, the app still works for this visit (canSave = false, with a warning).
  const [data, setData] = useState<Data | undefined>(undefined);
  const [canSave, setCanSave] = useState(true);
  useEffect(() => { db.load().then((d) => { if (d) setData(d); else { setData(db.empty()); setCanSave(false); } }); db.askToKeep(); }, []);
  const commit = async (d: Data) => { setData(d); if (canSave) try { await db.save(d); } catch { setCanSave(false); } };
  const [view, setView] = useState<View>({ k: 'home' });
  const go = (v: View) => { setView(v); scrollTo(0, 0); };

  const engine = useRef<ReturnType<typeof createEngine> | null>(null);
  const getEngine = () => (engine.current ??= createEngine());
  useEffect(() => () => engine.current?.stop(), []);

  const dataRef = useRef(data); dataRef.current = data;
  const onGrade = (p: PuzzleRecord, g: Grade) => {
    const d = dataRef.current; if (!d) return;
    commit({ ...d, puzzles: d.puzzles.map((x) => (x.id === p.id ? grade(x, g) : x)) });
  };

  return (
    <div className="page">
      <header className="top">
        <button className="brand" onClick={() => go({ k: 'home' })}><span className="dot" />{t.title}<span className="badge">{t.demo}</span></button>
        <button className="ghost" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')} lang={lang === 'en' ? 'ar' : 'en'}>{t.other}</button>
      </header>
      <p className="rule">♞ {t.rule}</p>
      {!canSave && <p className="error card" role="alert">{t.cantSave}</p>}

      {data && view.k === 'home' && <Home t={t} data={data} go={go} commit={commit} canSave={canSave} />}
      {view.k === 'add' && (
        <AddGame t={t} engine={getEngine} onDone={async (game, me, review) => {
          const rec = makeRecords(game, me, review);
          const r = addGame(dataRef.current ?? db.empty(), rec);
          if (r.added) await commit(r.data);
          go({ k: 'game', id: rec.game.id, tab: 'review' });
          return { saved: r.added, game: rec.game, puzzles: rec.puzzles };
        }} />
      )}
      {view.k === 'game' && data && <GameView key={view.id} t={t} lang={lang} data={data} id={view.id} tab={view.tab} go={go} analyse={getEngine().analyse} onGrade={onGrade} />}
      {view.k === 'today' && data && <Today t={t} lang={lang} data={data} go={go} analyse={getEngine().analyse} onGrade={onGrade} />}

      <footer className="foot">
        <p>{t.noPromise}</p>
        <p>{t.engine} <a href="https://github.com/nmrugg/stockfish.js" rel="noopener">{t.source}</a> · <a href="/engine/Copying.txt">GPL-3</a></p>
      </footer>
    </div>
  );
}

// ---------------- home: today's puzzles, saved games, backup ----------------
function Home({ t, data, go, commit, canSave }: { t: Text; data: Data; go: (v: View) => void; commit: (d: Data) => Promise<void>; canSave: boolean }) {
  const due = dueToday(data.puzzles).length;
  const next = data.puzzles.map((p) => p.due).filter((d) => d > localDay()).sort()[0];
  const [confirm, setConfirm] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const download = () => {
    const blob = new Blob([JSON.stringify(makeBackup(data), null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = backupFileName(); a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const restore = async (f: File) => {
    const r = readBackup(await f.text());
    if (!r.ok) { setMsg({ ok: false, text: t.restoreErrors[r.error] }); return; }
    const m = mergeBackup(data, r.backup);
    await commit(m.data);
    setMsg({ ok: true, text: t.restored(m.addedGames, m.addedPuzzles, m.updatedPuzzles) });
  };

  return (
    <>
      <section className="card today">
        <div>
          <h2>{t.todayTitle}</h2>
          <p className="muted">{data.games.length === 0 ? t.todayEmpty : due ? t.todayDue(due) : next ? t.todayDone(fmtDay(t, next)) : t.todayNone}</p>
        </div>
        {due > 0 && <button className="go" onClick={() => go({ k: 'today' })}>{t.todayStart}</button>}
      </section>

      <section className="card">
        <div className="head-row"><h2>{t.gamesTitle}</h2><button className="go small" onClick={() => go({ k: 'add' })}>+ {t.addGame}</button></div>
        {data.games.length === 0 && <p className="muted">{t.noGames}</p>}
        <ul className="list">
          {data.games.map((g) => {
            const n = data.puzzles.filter((p) => p.gameId === g.id).length;
            return (
              <li key={g.id} className="game-row">
                <button className="item" onClick={() => go({ k: 'game', id: g.id, tab: 'review' })}>
                  <span className="moves">{outcome(t, g)} · {g.me === 'w' ? t.white : t.black}</span>
                  <span className="muted small">{fmtDay(t, g.date ?? localDay(new Date(g.addedAt)))} · {t.movesCount(Math.ceil(g.plies / 2))} · {t.flaggedCount(g.flagged.length)} · {t.puzzlesCount(n)}</span>
                </button>
                {confirm === g.id
                  ? <span className="confirm"><button className="danger" onClick={async () => { await commit(removeGame(data, g.id)); setConfirm(null); }}>{t.deleteYes}</button><button className="ghost" onClick={() => setConfirm(null)}>{t.cancel}</button></span>
                  : <button className="ghost icon" aria-label={t.deleteGame} title={t.deleteGame} onClick={() => setConfirm(g.id)}>🗑</button>}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card">
        <h2>{t.backupTitle}</h2>
        <p className="muted">{t.backupWhy}</p>
        <div className="row">
          <button className="ghost" onClick={download} disabled={data.games.length === 0}>⬇ {t.download}</button>
          <button className="ghost" onClick={() => file.current?.click()} disabled={!canSave}>⬆ {t.restore}</button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) restore(f); }} />
          <span className="grow" />
          {confirm === '*'
            ? <span className="confirm"><span className="small">{t.deleteAllSure}</span><button className="danger" onClick={async () => { await db.clearAll(); await commit(db.empty()); setConfirm(null); setMsg(null); }}>{t.deleteYes}</button><button className="ghost" onClick={() => setConfirm(null)}>{t.cancel}</button></span>
            : <button className="ghost danger-text" onClick={() => setConfirm('*')} disabled={data.games.length === 0}>{t.deleteAll}</button>}
        </div>
        {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.text}</p>}
      </section>
    </>
  );
}
// Dates in the player's language, from their own calendar day (PGN dates use dots: 2026.11.30).
function fmtDay(t: Text, day: string) {
  const [y, m, d] = day.replace(/\./g, '-').split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Intl.DateTimeFormat(t.locale, { day: 'numeric', month: 'long', ...(y !== new Date().getFullYear() ? { year: 'numeric' } : {}) }).format(new Date(y, m - 1, d));
}
function outcome(t: Text, g: GameRecord) {
  if (g.result === '1/2-1/2') return t.draw;
  return (g.result === '1-0') === (g.me === 'w') ? t.won : t.lost;
}

// ---------------- add a game: paste / upload / sample, then review ----------------
type Done = (g: GameInfo, me: Color, r: { flagged: Flagged[]; puzzles: Flagged[] }) => Promise<{ saved: boolean; game: GameRecord; puzzles: PuzzleRecord[] }>;
function AddGame({ t, engine, onDone }: { t: Text; engine: () => ReturnType<typeof createEngine>; onDone: Done }) {
  const [text, setText] = useState('');
  const [isSample, setIsSample] = useState(false);
  const parsed = useMemo(() => (text.trim() ? parseGame(text) : null), [text]);
  const [me, setMe] = useState<Color | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const start = async () => {
    if (!parsed?.ok || !me) return;
    setProgress(0);
    engine().newGame();
    const r = await reviewGame(parsed.game, me, engine().analyse, (d, n) => setProgress(d / n));
    await onDone(parsed.game, me, r);
  };
  return (
    <section className="card">
      <h2>{t.pasteTitle}</h2>
      <p className="muted">{t.pasteHelp}</p>
      <textarea dir="ltr" value={text} placeholder={t.pastePh} rows={8} spellCheck={false}
        onChange={(e) => { setText(e.target.value); setMe(null); setIsSample(false); }} disabled={progress !== null} />
      <div className="row">
        <label className="ghost file">{t.upload}
          <input type="file" accept=".pgn,text/plain" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); setMe(null); setIsSample(false); } }} />
        </label>
        <button className="ghost" onClick={() => { setText(SAMPLE); setMe('b'); setIsSample(true); }} disabled={progress !== null}>{t.sample}</button>
      </div>
      {isSample && <p className="muted small">{t.sampleNote}</p>}
      {parsed && !parsed.ok && <p className="error" role="alert">{t.errors[parsed.error]}</p>}
      {parsed?.ok && (
        <>
          {parsed.game.note === 'firstGameOnly' && <p className="muted small">{t.firstOnly}</p>}
          <h3>{t.whichSide}</h3>
          <div className="row">
            {(['w', 'b'] as Color[]).map((c) => (
              <button key={c} className={me === c ? 'choice on' : 'choice'} onClick={() => setMe(c)} disabled={progress !== null}>
                <span className={'piece ' + c}>{c === 'w' ? '♔' : '♚'}</span>
                <span><b>{(c === 'w' ? parsed.game.white : parsed.game.black) || (c === 'w' ? t.white : t.black)}</b><small>{c === 'w' ? t.white : t.black}</small></span>
              </button>
            ))}
          </div>
          <button className="go" onClick={start} disabled={!me || progress !== null}>{t.review}</button>
        </>
      )}
      {progress !== null && (
        <div className="progress" aria-live="polite">
          <p>{t.analysing} <span dir="ltr">{Math.round(progress * 100)}%</span></p>
          <div className="bar"><i style={{ width: `${progress * 100}%` }} /></div>
        </div>
      )}
      <p className="muted small">🔒 {t.privacy}</p>
    </section>
  );
}

// ---------------- one saved game: review + its puzzles ----------------
function GameView({ t, lang, data, id, tab, go, analyse, onGrade }: { t: Text; lang: Lang; data: Data; id: string; tab: 'review' | 'puzzles'; go: (v: View) => void; analyse: Analyse; onGrade: (p: PuzzleRecord, g: Grade) => void }) {
  const rec = data.games.find((g) => g.id === id);
  const game = useMemo(() => { const r = rec && parseGame(rec.pgn); return r && r.ok ? r.game : null; }, [rec]);
  const [puzzles] = useState(() => data.puzzles.filter((p) => p.gameId === id).sort((a, b) => b.p.drop - a.p.drop));
  if (!rec || !game) return <p className="card">{t.gameMissing}</p>;
  return (
    <>
      <nav className="tabs" role="tablist">
        {(['review', 'puzzles'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'tab on' : 'tab'} onClick={() => go({ k: 'game', id, tab: k })}>
            {t.tabs[k]} <b>{k === 'review' ? rec.flagged.length : puzzles.length}</b>
          </button>
        ))}
        <span className="grow" />
        <button className="ghost" onClick={() => go({ k: 'home' })}>{t.backHome}</button>
      </nav>
      {tab === 'review'
        ? <ReviewView game={game} me={rec.me} flagged={rec.flagged} lang={lang} />
        : <PuzzleView puzzles={puzzles} lang={lang} analyse={analyse} onGrade={onGrade} empty={t.noPuzzles} done={t.gamePuzzlesDone} />}
    </>
  );
}

// ---------------- today's puzzles ----------------
function Today({ t, lang, data, go, analyse, onGrade }: { t: Text; lang: Lang; data: Data; go: (v: View) => void; analyse: Analyse; onGrade: (p: PuzzleRecord, g: Grade) => void }) {
  const [list] = useState(() => dueToday(data.puzzles));   // fixed for this session
  return (
    <>
      <nav className="tabs"><h2 className="grow">{t.todayTitle}</h2><button className="ghost" onClick={() => go({ k: 'home' })}>{t.backHome}</button></nav>
      <PuzzleView puzzles={list} lang={lang} analyse={analyse} onGrade={onGrade} empty={t.todayNone} done={t.todayFinished} />
    </>
  );
}

function ReviewView({ game, me, flagged, lang }: { game: GameInfo; me: Color; flagged: Flagged[]; lang: Lang }) {
  const t = T[lang];
  const [sel, setSel] = useState<Flagged | null>(flagged[0] ?? null);
  const [ply, setPly] = useState(sel ? sel.ply : game.plies);
  const at = (f: Flagged) => { setSel(f); setPly(f.ply); };
  const showArrows = sel && ply === sel.ply;
  const counts = (['blunder', 'mistake', 'inaccuracy'] as const).map((k) => [k, flagged.filter((f) => f.kind === k).length] as const);
  return (
    <section className="grid">
      <div className="boardbox" dir="ltr">
        <Chessboard options={{ ...BOARD, id: 'review', position: game.fens[ply], boardOrientation: me === 'w' ? 'white' : 'black', allowDragging: false,
          arrows: showArrows ? [arrow(sel!.playedUci, '#ff5d73cc'), arrow(sel!.bestUci, '#2ee6d6dd')] : [] }} />
        <div className="nav">
          <button onClick={() => setPly(0)} aria-label="Start">⏮</button>
          <button onClick={() => setPly(Math.max(0, ply - 1))} aria-label="Back">◀</button>
          <span className="muted">{ply === 0 ? '—' : `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '...'} ${game.sans[ply - 1]}`}</span>
          <button onClick={() => setPly(Math.min(game.plies, ply + 1))} aria-label="Forward">▶</button>
          <button onClick={() => setPly(game.plies)} aria-label="End">⏭</button>
        </div>
      </div>
      <div className="side">
        <div className="chips">{counts.map(([k, n]) => <span key={k} className="chip" style={{ borderColor: KIND_COLOR[k] }}><b style={{ color: KIND_COLOR[k] }}>{n}</b> {t.kinds[k]}</span>)}</div>
        {flagged.length === 0 && <p className="card">{t.none}</p>}
        <ul className="list">
          {flagged.map((f) => (
            <li key={f.ply}>
              <button className={sel?.ply === f.ply ? 'item on' : 'item'} onClick={() => at(f)}>
                <span className="kind" style={{ background: KIND_COLOR[f.kind] }}>{t.kinds[f.kind]}</span>
                <span className="moves" dir="ltr">{f.moveNo}{f.color === 'w' ? '.' : '...'} <s>{f.played}</s> → <b>{f.best}</b></span>
                <span className="why">{f.explain[lang]}</span>
                {sel?.ply === f.ply && <span className="line muted small"><bdi>{t.line}:</bdi> <span dir="ltr">{f.bestLineSan.join(' ')}</span></span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// Each puzzle is graded once per session: right first time = 'right'; any wrong try first = 'wrong'; answer shown = 'shown'.
function PuzzleView({ puzzles, lang, analyse, onGrade, empty, done }: { puzzles: PuzzleRecord[]; lang: Lang; analyse: Analyse; onGrade: (p: PuzzleRecord, g: Grade) => void; empty: string; done: string }) {
  const t = T[lang];
  const [i, setI] = useState(0);
  const rec = puzzles[i], p = rec?.p;
  const [fen, setFen] = useState(p?.fenBefore ?? '');
  const [state, setState] = useState<'idle' | 'checking' | 'best' | 'good' | 'wrong' | 'shown'>('idle');
  const [missed, setMissed] = useState(false);
  const graded = useRef(new Set<string>());
  useEffect(() => { if (p) { setFen(p.fenBefore); setState('idle'); setMissed(false); } }, [p]);
  if (!p) return <p className="card">{empty}</p>;
  const solved = state === 'best' || state === 'good' || state === 'shown';
  const once = (g: Grade) => { if (!graded.current.has(rec.id)) { graded.current.add(rec.id); onGrade(rec, g); } };
  const onDrop = ({ sourceSquare, targetSquare }: { sourceSquare: string; targetSquare: string | null }) => {
    if (!targetSquare || solved || state === 'checking') return false;
    const c = new Chess(p.fenBefore);
    try { c.move({ from: sourceSquare, to: targetSquare, promotion: 'q' }); } catch { return false; }
    setFen(c.fen()); setState('checking');
    checkPuzzle(p, sourceSquare + targetSquare, analyse).then((r) => {
      if (r === 'best' || r === 'good') { setState(r); once(missed ? 'wrong' : 'right'); }
      else { setState('wrong'); setMissed(true); setTimeout(() => setFen(p.fenBefore), 700); }
    });
    return true;
  };
  const side = p.color === 'w' ? t.white : t.black;
  const last = i === puzzles.length - 1;
  return (
    <section className="grid">
      <div className="boardbox" dir="ltr">
        <Chessboard options={{ ...BOARD, id: 'puzzle', position: fen, boardOrientation: p.color === 'w' ? 'white' : 'black', allowDragging: !solved, onPieceDrop: onDrop,
          arrows: state === 'shown' ? [arrow(p.bestUci, '#2ee6d6dd')] : [] }} />
      </div>
      <div className="side">
        <p className="muted">{t.puzzleOf(i + 1, puzzles.length)} · {t.boxLabel(rec.box)}</p>
        <h2>{t.find(side, p.moveNo)}</h2>
        <p className="muted small">{t.yourMove} <s dir="ltr">{p.played}</s></p>
        <p className={'feedback ' + state} aria-live="polite">
          {state === 'checking' ? t.checking : state === 'best' ? '✓ ' + t.right : state === 'good' ? '✓ ' + t.good : state === 'wrong' ? '✗ ' + t.wrong : ''}
        </p>
        {solved && <div className="card"><b>{t.answer}: <span dir="ltr">{p.best}</span></b><p>{p.explain[lang]}</p><p className="muted small" dir="ltr">{p.bestLineSan.join(' ')}</p>
          <p className="muted small">{state === 'shown' || missed ? t.comesBackTomorrow : t.comesBackLater}</p></div>}
        <div className="row">
          {!solved && <button className="ghost" onClick={() => { setState('shown'); setFen(p.fenBefore); once('shown'); }}>{t.show}</button>}
          {i > 0 && <button className="ghost" onClick={() => setI(i - 1)}>{t.prev}</button>}
          {!last && <button className="go small" onClick={() => setI(i + 1)}>{t.next}</button>}
        </div>
        {last && solved && <p className="okmsg">{done}</p>}
      </div>
    </section>
  );
}
