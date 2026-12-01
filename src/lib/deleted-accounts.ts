/** Analyse des comptes supprimés (fonctions pures, partagées par l'admin et les tests). */
export type DeletedAccount = {
  id: string; reason: string | null; details: string | null; created_at: string;
  pseudo: string | null; email: string | null; gender: string | null; birthdate: string | null;
  city: string | null; country: string | null; registered_at: string | null;
  was_onboarded: boolean | null; platform: string | null;
};

const DAY = 86_400_000;

/** Nombre de jours entre l'inscription et la suppression (null si inconnu). */
export function daysRegistered(registeredAt: string | null, deletedAt: string): number | null {
  if (!registeredAt) return null;
  const d = (new Date(deletedAt).getTime() - new Date(registeredAt).getTime()) / DAY;
  return Number.isFinite(d) && d >= 0 ? d : null;
}

export function formatDuration(days: number | null): string {
  if (days == null) return "Inconnue";
  if (days < 1) {
    const h = Math.round(days * 24);
    return h < 1 ? "Moins d'une heure" : `${h} h`;
  }
  const n = Math.round(days);
  return n === 1 ? "1 jour" : `${n} jours`;
}

export const DURATION_BUCKETS = ["Moins d'un jour", "1 à 7 jours", "8 à 30 jours", "Plus de 30 jours", "Inconnue"] as const;

export function durationBucket(days: number | null): (typeof DURATION_BUCKETS)[number] {
  if (days == null) return "Inconnue";
  if (days < 1) return "Moins d'un jour";
  if (days <= 7) return "1 à 7 jours";
  if (days <= 30) return "8 à 30 jours";
  return "Plus de 30 jours";
}

export function analyzeDeleted(rows: DeletedAccount[]) {
  const reasons = new Map<string, { count: number; days: number[] }>();
  const buckets = new Map<string, number>(DURATION_BUCKETS.map((b) => [b, 0]));
  const allDays: number[] = [];
  for (const r of rows) {
    const label = r.reason || "Non précisé";
    const d = daysRegistered(r.registered_at, r.created_at);
    const e = reasons.get(label) ?? { count: 0, days: [] };
    e.count++;
    if (d != null) { e.days.push(d); allDays.push(d); }
    reasons.set(label, e);
    const b = durationBucket(d);
    buckets.set(b, (buckets.get(b) ?? 0) + 1);
  }
  const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const total = rows.length;
  return {
    total,
    averageDays: avg(allDays),
    reasons: [...reasons.entries()]
      .map(([label, v]) => ({ label, count: v.count, percent: total ? Math.round((v.count / total) * 100) : 0, averageDays: avg(v.days) }))
      .sort((a, b) => b.count - a.count),
    durations: DURATION_BUCKETS.map((label) => ({ label, count: buckets.get(label) ?? 0 })),
  };
}
