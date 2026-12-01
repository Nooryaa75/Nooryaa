import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { adminCheckAuth } from "@/lib/admin.functions";
import { adminListDeletedAccounts } from "@/lib/admin-insights.functions";
import { AdminNav } from "@/components/AdminNav";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { analyzeDeleted, daysRegistered, formatDuration } from "@/lib/deleted-accounts";

export const Route = createFileRoute("/admin/deleted")({
  ssr: false,
  head: () => ({ meta: [{ title: "Comptes supprimés — Admin" }, { name: "robots", content: "noindex,nofollow" }] }),
  beforeLoad: async () => {
    const { authed } = await adminCheckAuth();
    if (!authed) throw redirect({ to: "/admin/login" });
  },
  component: AdminDeleted,
});

function age(birthdate: string | null) {
  if (!birthdate) return null;
  const b = new Date(birthdate);
  const n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--;
  return a;
}
const genderLabel = (g: string | null) => (g === "homme" ? "Homme" : g === "femme" ? "Femme" : "—");
const platformLabel = (p: string | null) => (p === "ios" ? "iPhone" : p === "android" ? "Android" : p === "web" ? "Site" : "—");

function AdminDeleted() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState<string | null>(null);
  const list = useServerFn(adminListDeletedAccounts);
  const { data, isLoading } = useQuery({
    queryKey: ["admin-deleted", from, to],
    queryFn: () => list({ data: { from: from || undefined, to: to || undefined } }),
  });
  const rows = data ?? [];
  const stats = useMemo(() => analyzeDeleted(rows), [rows]);
  const shown = reason ? rows.filter((r) => (r.reason || "Non précisé") === reason) : rows;

  return (
    <div className="min-h-screen bg-background">
      <AdminNav />
      <main className="container mx-auto max-w-7xl px-4 py-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-serif font-semibold">Comptes supprimés</h1>
            <p className="text-sm text-muted-foreground">Pourquoi les membres partent, et après combien de temps.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted-foreground">Du<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="text-xs text-muted-foreground">Au<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            {(from || to) && <Button variant="ghost" size="sm" onClick={() => { setFrom(""); setTo(""); }}>Effacer</Button>}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border bg-card p-4">
            <div className="text-xs text-muted-foreground">Comptes supprimés</div>
            <div className="text-3xl font-semibold">{isLoading ? "…" : stats.total}</div>
          </div>
          <div className="rounded-2xl border bg-card p-4">
            <div className="text-xs text-muted-foreground">Temps moyen passé inscrit</div>
            <div className="text-3xl font-semibold">{isLoading ? "…" : formatDuration(stats.averageDays)}</div>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold mb-3">Raisons de suppression</h2>
            <ul className="space-y-2">
              {stats.reasons.map((r) => (
                <li key={r.label}>
                  <button
                    type="button"
                    onClick={() => setReason(reason === r.label ? null : r.label)}
                    className={`w-full text-left rounded-xl p-2 transition-colors ${reason === r.label ? "bg-primary/10" : "hover:bg-muted"}`}
                  >
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-sm">
                      <span className="min-w-0">{r.label}</span>
                      <span className="shrink-0 font-medium">{r.count} · {r.percent} %</span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-primary" style={{ width: `${r.percent}%` }} />
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">Temps moyen inscrit : {formatDuration(r.averageDays)}</div>
                  </button>
                </li>
              ))}
              {!isLoading && stats.total === 0 && <li className="text-sm text-muted-foreground">Aucune suppression sur cette période.</li>}
            </ul>
          </section>
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="font-semibold mb-3">Temps passé inscrit</h2>
            <ul className="space-y-2 text-sm">
              {stats.durations.map((d) => (
                <li key={d.label} className="flex justify-between"><span>{d.label}</span><span className="font-medium">{d.count}</span></li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">« Inconnue » : suppressions faites avant la mise en place de cette rubrique, pour lesquelles le profil n'avait pas été gardé.</p>
          </section>
        </div>

        <section className="rounded-2xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="font-semibold">Liste des profils supprimés {reason && <span className="text-muted-foreground font-normal">— {reason}</span>}</h2>
            {reason && <Button variant="ghost" size="sm" onClick={() => setReason(null)}>Voir toutes les raisons</Button>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="p-2">Supprimé le</th><th className="p-2">Pseudo</th><th className="p-2">Sexe / âge</th>
                  <th className="p-2">Ville</th><th className="p-2">Inscrit le</th><th className="p-2">Temps inscrit</th>
                  <th className="p-2">Raison</th><th className="p-2">Commentaire</th><th className="p-2">Appareil</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const a = age(r.birthdate);
                  return (
                    <tr key={r.id} className="border-t align-top">
                      <td className="p-2 whitespace-nowrap">{new Date(r.created_at).toLocaleDateString("fr-FR")}</td>
                      <td className="p-2"><div className="font-medium">{r.pseudo || "—"}</div>{r.email && <div className="text-xs text-muted-foreground">{r.email}</div>}</td>
                      <td className="p-2 whitespace-nowrap">{genderLabel(r.gender)}{a != null ? ` · ${a} ans` : ""}</td>
                      <td className="p-2">{[r.city, r.country].filter(Boolean).join(", ") || "—"}</td>
                      <td className="p-2 whitespace-nowrap">{r.registered_at ? new Date(r.registered_at).toLocaleDateString("fr-FR") : "—"}</td>
                      <td className="p-2 whitespace-nowrap">{formatDuration(daysRegistered(r.registered_at, r.created_at))}</td>
                      <td className="p-2 min-w-48">{r.reason || "Non précisé"}</td>
                      <td className="p-2 min-w-48 text-muted-foreground">{r.details || "—"}</td>
                      <td className="p-2">{platformLabel(r.platform)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
