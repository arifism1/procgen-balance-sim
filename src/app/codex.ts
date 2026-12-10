import { ENEMIES, type EnemyKind } from '../game/content.ts';

/** Bestiary flavour text (presentation only; every stat shown comes from the engine's ENEMIES table). */
export const LORE: Record<EnemyKind, string> = {
  rat: 'They grew fat on the bones of the first delvers.',
  bat: 'Blind, fast, and always hungry for something warm.',
  archer: 'Goblins learned the bow from the dead they robbed.',
  spider: 'It waits in the ceiling cracks for anything that breathes.',
  slime: 'What the Lich discards, the slime digests. Slowly.',
  brute: 'Horned, hulking, and proud of every dent in its skull.',
  mimic: 'Greed is the oldest lure in the depths.',
  lich: 'A sorcerer who refused to die, and now refuses to let anyone leave.',
};

const KEY = 'depths.codex.v1';
interface Codex { seen: Partial<Record<EnemyKind, number>>; slain: Partial<Record<EnemyKind, number>> }

export function loadCodex(): Codex {
  try { return { seen: {}, slain: {}, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } as Codex; } catch { return { seen: {}, slain: {} }; }
}
function save(c: Codex) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* ignore */ } }

/** Marks kinds as met; returns the kinds met for the first time. */
export function meet(kinds: EnemyKind[]): EnemyKind[] {
  const c = loadCodex();
  const fresh = kinds.filter((k) => !c.seen[k]);
  if (!fresh.length) return [];
  for (const k of fresh) c.seen[k] = Date.now();
  save(c);
  return fresh;
}

export function slay(kind: EnemyKind) {
  if (!(kind in ENEMIES)) return;
  const c = loadCodex();
  c.slain[kind] = (c.slain[kind] ?? 0) + 1;
  c.seen[kind] ??= Date.now();
  save(c);
}
