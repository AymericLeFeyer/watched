// Tier lists, créées à partir d'une saga. Deux façons de ranger :
// - à la main : chaque film va dans un rang (S, A, B…) ;
// - par duels : deux films, je choisis mon préféré ; un score Elo par film construit le classement, qu'on peut ensuite
//   répartir dans les rangs. Les films « à revoir » sont signalés et exclus des duels par défaut (option pour les inclure).
// Le classement ne touche jamais à la note : les deux restent indépendants.
import { db, newId, tx } from './db.ts';
import { HttpError, notFound } from './http.ts';
import { getSaga } from './sagas.ts';
import { DEFAULT_TIERS, type DuelPair, type Tier, type TierItem, type TierList, type TierListDetail } from '../shared/types.ts';

interface Row { id: string; saga_id: string; name: string; tiers: string; include_rewatch: number; created_at: string; updated_at: string; saga_name: string }
const toList = (r: Row): TierList => ({
  id: r.id, sagaId: r.saga_id, sagaName: r.saga_name, name: r.name, tiers: JSON.parse(r.tiers) as Tier[], includeRewatch: !!r.include_rewatch,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const SELECT = 'SELECT t.*, s.name AS saga_name FROM tierlists t JOIN sagas s ON s.id = t.saga_id';
const now = () => new Date().toISOString();
const K = 32;

export const listTierLists = (sagaId?: string): TierList[] =>
  ((sagaId ? db.prepare(`${SELECT} WHERE t.saga_id = ? ORDER BY t.created_at`).all(sagaId) : db.prepare(`${SELECT} ORDER BY t.updated_at DESC`).all()) as unknown as Row[]).map(toList);

export function createTierList(sagaId: string, name?: string): TierList {
  const s = getSaga(sagaId);
  if (!s) throw notFound();
  const id = newId(), t = now();
  db.prepare('INSERT INTO tierlists (id, saga_id, name, tiers, include_rewatch, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
    .run(id, sagaId, name?.trim() || s.name, JSON.stringify(DEFAULT_TIERS), t, t);
  return toList(db.prepare(`${SELECT} WHERE t.id = ?`).get(id) as unknown as Row);
}

/** Les films vus de la saga entrent (sans rang) ; ceux qui en sont sortis ou redevenus « pas vus » s'en vont. */
function sync(list: TierList): void {
  const saga = getSaga(list.sagaId);
  if (!saga) return;
  const seen = new Set(saga.works.filter((w) => w.state !== 'pas_vu').map((w) => w.id));
  const have = new Set((db.prepare('SELECT work_id FROM tier_items WHERE tierlist_id = ?').all(list.id) as { work_id: string }[]).map((r) => r.work_id));
  for (const w of seen) if (!have.has(w)) db.prepare('INSERT INTO tier_items (tierlist_id, work_id) VALUES (?, ?)').run(list.id, w);
  for (const w of have) if (!seen.has(w)) db.prepare('DELETE FROM tier_items WHERE tierlist_id = ? AND work_id = ?').run(list.id, w);
}

export function getTierList(id: string): TierListDetail {
  const r = db.prepare(`${SELECT} WHERE t.id = ?`).get(id) as Row | undefined;
  if (!r) throw notFound();
  const list = toList(r);
  sync(list);
  const works = new Map(getSaga(list.sagaId)!.works.map((w) => [w.id, w]));
  const rows = db.prepare('SELECT * FROM tier_items WHERE tierlist_id = ? ORDER BY position, score DESC').all(id) as { work_id: string; tier: string | null; position: number; score: number; duels: number }[];
  const items: TierItem[] = rows.filter((x) => works.has(x.work_id))
    .map((x) => ({ work: works.get(x.work_id)!, tier: x.tier, position: x.position, score: Math.round(x.score), duels: x.duels }));
  const duelsDone = (db.prepare('SELECT COUNT(*) AS n FROM duels WHERE tierlist_id = ?').get(id) as { n: number }).n;
  return { ...list, items, duelsDone };
}

export function updateTierList(id: string, p: { name?: string; includeRewatch?: boolean; tiers?: Tier[] }): void {
  if (!db.prepare('SELECT 1 FROM tierlists WHERE id = ?').get(id)) throw notFound();
  if (p.name !== undefined) db.prepare('UPDATE tierlists SET name = ? WHERE id = ?').run(p.name.trim(), id);
  if (p.includeRewatch !== undefined) db.prepare('UPDATE tierlists SET include_rewatch = ? WHERE id = ?').run(p.includeRewatch ? 1 : 0, id);
  if (p.tiers) {
    db.prepare('UPDATE tierlists SET tiers = ? WHERE id = ?').run(JSON.stringify(p.tiers), id);
    const ids = p.tiers.map((t) => t.id);
    db.prepare(`UPDATE tier_items SET tier = NULL WHERE tierlist_id = ? AND tier NOT IN (${ids.map(() => '?').join(',') || "''"})`).run(id, ...ids);
  }
  db.prepare('UPDATE tierlists SET updated_at = ? WHERE id = ?').run(now(), id);
}
export const deleteTierList = (id: string): void => { db.prepare('DELETE FROM tierlists WHERE id = ?').run(id); };

/** Place un film dans un rang (null = la réserve), à une position (les autres du rang se décalent). */
export function placeItem(id: string, workId: string, tier: string | null, index: number): void {
  const list = getTierList(id);
  if (tier !== null && !list.tiers.some((t) => t.id === tier)) throw new HttpError(400, 'Rang inconnu');
  if (!list.items.some((i) => i.work.id === workId)) throw new HttpError(400, 'Ce film n’est pas dans la tier list (pas vu ?)');
  tx(() => {
    const row = list.items.filter((i) => i.tier === tier && i.work.id !== workId).map((i) => i.work.id);
    row.splice(Math.max(0, Math.min(index, row.length)), 0, workId);
    const set = db.prepare('UPDATE tier_items SET tier = ?, position = ? WHERE tierlist_id = ? AND work_id = ?');
    row.forEach((w, i) => set.run(tier, i, id, w));
    db.prepare('UPDATE tierlists SET updated_at = ? WHERE id = ?').run(now(), id);
  });
}

// ── duels ──
const eligible = (d: TierListDetail): TierItem[] => d.items.filter((i) => d.includeRewatch || i.work.state !== 'a_revoir');

/**
 * Le prochain duel : le film qui a le moins combattu, contre un adversaire de score proche qu'il n'a pas encore
 * affronté (sinon le moins souvent affronté). Un peu de hasard pour ne pas tourner en rond.
 */
export function nextDuel(id: string): DuelPair | null {
  const d = getTierList(id);
  const pool = eligible(d);
  if (pool.length < 2) return null;
  const minDuels = Math.min(...pool.map((i) => i.duels));
  const fresh = pool.filter((i) => i.duels === minDuels);
  const a = fresh[Math.floor(Math.random() * fresh.length)]!;
  const met = new Map<string, number>();
  for (const r of db.prepare('SELECT winner, loser FROM duels WHERE tierlist_id = ? AND (winner = ? OR loser = ?)').all(id, a.work.id, a.work.id) as { winner: string; loser: string }[]) {
    const o = r.winner === a.work.id ? r.loser : r.winner;
    met.set(o, (met.get(o) ?? 0) + 1);
  }
  const others = pool.filter((i) => i.work.id !== a.work.id)
    .sort((x, y) => (met.get(x.work.id) ?? 0) - (met.get(y.work.id) ?? 0) || Math.abs(x.score - a.score) - Math.abs(y.score - a.score));
  const leastMet = met.get(others[0]!.work.id) ?? 0;
  const close = others.filter((o) => (met.get(o.work.id) ?? 0) === leastMet).slice(0, 3);
  const b = close[Math.floor(Math.random() * close.length)]!;
  const [x, y] = Math.random() < 0.5 ? [a, b] : [b, a];
  return { a: x.work, b: y.work, done: d.duelsDone, eligible: pool.length };
}

export function recordDuel(id: string, winner: string, loser: string): void {
  const d = getTierList(id);
  const w = d.items.find((i) => i.work.id === winner), l = d.items.find((i) => i.work.id === loser);
  if (!w || !l || winner === loser) throw new HttpError(400, 'Duel invalide');
  const expW = 1 / (1 + 10 ** ((l.score - w.score) / 400));
  tx(() => {
    const set = db.prepare('UPDATE tier_items SET score = score + ?, duels = duels + 1 WHERE tierlist_id = ? AND work_id = ?');
    set.run(K * (1 - expW), id, winner);
    set.run(-K * (1 - expW), id, loser);
    db.prepare('INSERT INTO duels (id, tierlist_id, winner, loser, at) VALUES (?, ?, ?, ?, ?)').run(newId(), id, winner, loser, now());
  });
}

/** Annule le dernier duel : on rejoue tous les duels restants depuis zéro (les scores Elo dépendent de l'ordre). */
export function undoDuel(id: string): void {
  const last = db.prepare('SELECT id FROM duels WHERE tierlist_id = ? ORDER BY at DESC, rowid DESC LIMIT 1').get(id) as { id: string } | undefined;
  if (!last) return;
  tx(() => {
    db.prepare('DELETE FROM duels WHERE id = ?').run(last.id);
    replay(id);
  });
}
function replay(id: string): void {
  db.prepare('UPDATE tier_items SET score = 1000, duels = 0 WHERE tierlist_id = ?').run(id);
  const score = new Map<string, number>();
  const get = (w: string) => score.get(w) ?? 1000;
  const count = new Map<string, number>();
  for (const r of db.prepare('SELECT winner, loser FROM duels WHERE tierlist_id = ? ORDER BY at, rowid').all(id) as { winner: string; loser: string }[]) {
    const e = 1 / (1 + 10 ** ((get(r.loser) - get(r.winner)) / 400));
    score.set(r.winner, get(r.winner) + K * (1 - e));
    score.set(r.loser, get(r.loser) - K * (1 - e));
    count.set(r.winner, (count.get(r.winner) ?? 0) + 1);
    count.set(r.loser, (count.get(r.loser) ?? 0) + 1);
  }
  const set = db.prepare('UPDATE tier_items SET score = ?, duels = ? WHERE tierlist_id = ? AND work_id = ?');
  for (const [w, s] of score) set.run(s, count.get(w) ?? 0, id, w);
}
export function resetDuels(id: string): void {
  tx(() => { db.prepare('DELETE FROM duels WHERE tierlist_id = ?').run(id); replay(id); });
}

/**
 * Range dans les rangs d'après le classement des duels : les films classés sont coupés en parts à peu près égales,
 * du meilleur rang au moins bon. Les films sans duel restent où ils sont. On ajuste ensuite à la main.
 */
export function applyRanking(id: string): void {
  const d = getTierList(id);
  const ranked = eligible(d).filter((i) => i.duels > 0).sort((a, b) => b.score - a.score);
  if (!ranked.length) throw new HttpError(409, 'Aucun duel pour l’instant');
  const n = d.tiers.length;
  tx(() => {
    const set = db.prepare('UPDATE tier_items SET tier = ?, position = ? WHERE tierlist_id = ? AND work_id = ?');
    ranked.forEach((it, i) => {
      const t = Math.min(n - 1, Math.floor((i * n) / ranked.length));
      set.run(d.tiers[t]!.id, i, id, it.work.id);
    });
  });
}

/** Pour la fiche d'un film : son rang dans chaque tier list. */
export function tiersOf(workId: string): { listId: string; name: string; tier: Tier | null }[] {
  const rows = db.prepare(`${SELECT} JOIN tier_items i ON i.tierlist_id = t.id WHERE i.work_id = ?`).all(workId) as unknown as (Row & { tier: string | null })[];
  return rows.map((r) => { const l = toList(r); return { listId: l.id, name: l.name, tier: l.tiers.find((t) => t.id === r.tier) ?? null }; });
}
