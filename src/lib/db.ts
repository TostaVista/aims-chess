// The player's data, saved in this browser (IndexedDB). Nothing goes to a server.
import { createStore, get, set, del } from 'idb-keyval';
import type { Data } from './store';

const store = createStore('aims-chess-coach', 'data');
const KEY = 'data-v1';
export const empty = (): Data => ({ games: [], puzzles: [] });

export async function load(): Promise<Data | null> {
  try { return (await get<Data>(KEY, store)) ?? empty(); } catch { return null; }   // null = this browser can't save (e.g. storage blocked)
}
export async function save(d: Data) { await set(KEY, d, store); }
export async function clearAll() { await del(KEY, store); }
// Ask the browser not to clear our data when space runs low. Browsers may say no; the backup file is the real safety net.
export async function askToKeep() { try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; } }
