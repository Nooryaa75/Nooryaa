import { createServerFn } from "@tanstack/react-start";

export const adminLogin = createServerFn({ method: "POST" })
  .inputValidator((data: { password: string }) => data)
  .handler(async ({ data }) => {
    const { createHash, timingSafeEqual } = await import("node:crypto");
    const expected = process.env.ADMIN_PASSWORD;
    if (!expected) throw new Error("ADMIN_PASSWORD non configuré");
    const a = createHash("sha256").update(data.password, "utf8").digest();
    const b = createHash("sha256").update(expected, "utf8").digest();
    if (!timingSafeEqual(a, b)) return { ok: false as const };
    const { getAdminSession } = await import("./admin-session.server");
    const session = await getAdminSession();
    await session.update({ authed: true, loggedAt: Date.now() });
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("admin_actions").insert({ action: "login", details: { at: new Date().toISOString() } });
    return { ok: true as const };
  });

export const adminLogout = createServerFn({ method: "POST" }).handler(async () => {
  const { getAdminSession } = await import("./admin-session.server");
  const session = await getAdminSession();
  await session.clear();
  return { ok: true };
});

const adminCheckAuthServer = createServerFn({ method: "GET" }).handler(async () => {
  const { getAdminIdentity } = await import("./admin-session.server");
  const identity = await getAdminIdentity();
  return { authed: !!identity, email: identity?.email ?? null, via: identity?.via ?? null };
});

// Mémorise côté navigateur un accès admin confirmé pendant quelques minutes :
// passer d'une page admin à l'autre n'attend plus le serveur. Chaque lecture
// de données reste protégée par requireAdminOrThrow côté serveur.
const ADMIN_AUTH_CACHE_MS = 3 * 60 * 1000;
let adminAuthCache: { at: number; value: { authed: boolean; email: string | null; via: string | null } } | null = null;

export function clearAdminAuthCache() {
  adminAuthCache = null;
}

/**
 * Vérifie l'accès admin en réessayant : juste après une connexion, la session
 * peut ne pas encore être disponible ou le réseau peut couper une requête.
 */
export async function adminCheckAuth() {
  if (typeof window !== "undefined" && adminAuthCache && Date.now() - adminAuthCache.at < ADMIN_AUTH_CACHE_MS) {
    return adminAuthCache.value;
  }
  const result = await adminCheckAuthUncached();
  if (typeof window !== "undefined") adminAuthCache = result.authed ? { at: Date.now(), value: result } : null;
  return result;
}

async function adminCheckAuthUncached() {
  let last = { authed: false, email: null as string | null, via: null as string | null };
  for (let i = 0; i < 4; i++) {
    try {
      last = await adminCheckAuthServer();
      if (last.authed) return last;
    } catch {
      /* on réessaie */
    }
    if (typeof window === "undefined") break;
    const { supabase } = await import("@/integrations/supabase/client");
    const { data } = await supabase.auth.getSession();
    if (!data.session) break; // pas connecté : inutile d'insister
    if (i === 1) await supabase.auth.refreshSession().catch(() => {});
    await new Promise((r) => setTimeout(r, 600 * (i + 1)));
  }
  return last;
}


export const adminStats = createServerFn({ method: "GET" }).handler(async () => {
  const { requireAdminOrThrow } = await import("./admin-session.server");
  await requireAdminOrThrow();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const [total, active, recent, suspended, openReports, blocks, msgs] = await Promise.all([
    supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }),
    supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }).eq("status", "active"),
    supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }).gte("last_active", since24h),
    supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }).neq("status", "active"),
    supabaseAdmin.from("reports").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabaseAdmin.from("blocks").select("id", { count: "exact", head: true }),
    supabaseAdmin.from("messages").select("id", { count: "exact", head: true }).gte("created_at", since24h),
  ]);
  return {
    total: total.count ?? 0,
    active: active.count ?? 0,
    activeToday: recent.count ?? 0,
    suspended: suspended.count ?? 0,
    openReports: openReports.count ?? 0,
    blocks: blocks.count ?? 0,
    messages24h: msgs.count ?? 0,
  };
});

// Détecte les caractères arabes dans les données de profil.
const ARABIC_RE = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;

/**
 * Traduit en français (pour l'administration) les champs texte écrits en arabe :
 * pseudos, prénoms, noms (transcription latine) et villes (nom français).
 * Les données stockées ne sont jamais modifiées — traduction d'affichage uniquement.
 */
async function translateForAdmin(rows: any[]): Promise<Record<string, Record<string, string>>> {
  const apiKey = process.env["LOVABLE_API_KEY"];
  if (!apiKey) return {};
  const items: Array<{ id: string; field: string; text: string }> = [];
  for (const r of rows) {
    for (const field of ["pseudo", "city", "first_name", "last_name"]) {
      const v = r[field];
      if (typeof v === "string" && ARABIC_RE.test(v)) items.push({ id: r.id, field, text: v });
    }
  }
  if (!items.length) return {};
  try {
    const res = await fetch("https://ai.gateway.lovable.dev/v1/responses", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "openai/gpt-6-astra",
        input: [
          {
            role: "system",
            content:
              "Tu traduis en français des données de profils (pseudos, prénoms, noms, villes) pour l'administration d'un site. " +
              "Transcris les prénoms, noms et pseudos en alphabet latin (ex. اسلام → Islam). " +
              "Traduis les villes en français (ex. برج بوعريريج → Bordj Bou Arreridj). " +
              "Réponds UNIQUEMENT en JSON strict : un tableau d'objets {\"i\": index d'entrée, \"fr\": \"traduction\"}, sans autre texte.",
          },
          { role: "user", content: JSON.stringify(items.map((it, i) => ({ i, text: it.text }))) },
        ],
        max_output_tokens: 2000,
      }),
    });
    if (!res.ok) return {};
    const json: any = await res.json();
    const text: string =
      json.output_text ??
      json.output?.flatMap((o: any) => o.content ?? []).map((c: any) => c.text ?? "").join("") ??
      "";
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return {};
    const arr = JSON.parse(match[0]);
    const out: Record<string, Record<string, string>> = {};
    for (const entry of arr) {
      const item = items[entry.i];
      if (!item || typeof entry.fr !== "string" || !entry.fr.trim()) continue;
      (out[item.id] ??= {})[item.field] = entry.fr.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export const adminListProfiles = createServerFn({ method: "GET" })
  .inputValidator((data: { q?: string; status?: string; gender?: string; page?: number; from?: string; to?: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const page = data.page ?? 0;
    const pageSize = 30;
    // Filtres communs à la liste et aux compteurs de répartition : les
    // pourcentages Hommes / Femmes ne bougent pas quand on clique sur
    // « Tous », « Hommes » ou « Femmes ».
    const withFilters = (query: any) => {
      let q = query;
      if (data.q && data.q.trim()) {
        const term = `%${data.q.trim()}%`;
        q = q.or(`pseudo.ilike.${term},email.ilike.${term},phone.ilike.${term}`);
      }
      if (data.status === "active") q = q.eq("status", "active").eq("onboarded", true);
      else if (data.status === "inactive") q = q.eq("status", "active").or("onboarded.is.null,onboarded.eq.false");
      else if (data.status && data.status !== "all") q = q.eq("status", data.status);
      if (data.from) q = q.gte("created_at", new Date(data.from).toISOString());
      if (data.to) q = q.lte("created_at", new Date(`${data.to}T23:59:59`).toISOString());
      return q;
    };
    const listQuery = withFilters(supabaseAdmin.from("profiles").select("*", { count: "exact" }));
    const genderCount = (gender: "homme" | "femme") =>
      withFilters(supabaseAdmin.from("profiles").select("id", { count: "exact", head: true })).eq("gender", gender);
    const [{ data: rows, count }, { count: hommeCount }, { count: femmeCount }] = await Promise.all([
      (data.gender === "homme" || data.gender === "femme" ? listQuery.eq("gender", data.gender) : listQuery)
        .order("created_at", { ascending: false })
        .range(page * pageSize, page * pageSize + pageSize - 1),
      genderCount("homme"),
      genderCount("femme"),
    ]);
    // Nombre de photos par profil : sert au statut « Entré / Pas encore entré ».
    // La traduction des textes arabes est chargée à part (adminTranslateProfiles)
    // pour ne jamais retarder l'affichage de la liste.
    const ids = (rows ?? []).map((r: any) => r.id);
    const photoCounts: Record<string, number> = {};
    if (ids.length > 0) {
      const { data: photoRows } = await supabaseAdmin.from("photos").select("user_id").in("user_id", ids);
      for (const r of photoRows ?? []) photoCounts[(r as any).user_id] = (photoCounts[(r as any).user_id] ?? 0) + 1;
    }
    return {
      rows: rows ?? [],
      count: count ?? 0,
      page,
      pageSize,
      photoCounts,
      // Répartition lue en même temps que la liste, pour l'afficher tout de suite.
      genderCounts: { homme: hommeCount ?? 0, femme: femmeCount ?? 0 },
    };
  });

// Traductions déjà faites, gardées en mémoire tant que le serveur reste actif.
const adminTranslationCache = new Map<string, string>();

export const adminTranslateProfiles = createServerFn({ method: "GET" })
  .inputValidator((data: { ids: string[] }) => ({ ids: (data.ids ?? []).slice(0, 60) }))
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    if (data.ids.length === 0) return {} as Record<string, Record<string, string>>;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows } = await supabaseAdmin.from("profiles").select("id, pseudo, city, first_name, last_name").in("id", data.ids);
    const out: Record<string, Record<string, string>> = {};
    const missing: any[] = [];
    for (const r of rows ?? []) {
      const pending: Record<string, string> = {};
      for (const field of ["pseudo", "city", "first_name", "last_name"] as const) {
        const v = (r as any)[field];
        if (typeof v !== "string" || !ARABIC_RE.test(v)) continue;
        const cached = adminTranslationCache.get(`${field}:${v}`);
        if (cached) (out[r.id] ??= {})[field] = cached;
        else pending[field] = v;
      }
      if (Object.keys(pending).length > 0) missing.push({ id: r.id, ...pending });
    }
    if (missing.length > 0) {
      const fresh = await translateForAdmin(missing);
      for (const r of missing) {
        for (const [field, fr] of Object.entries(fresh[r.id] ?? {})) {
          adminTranslationCache.set(`${field}:${r[field]}`, fr);
          (out[r.id] ??= {})[field] = fr;
        }
      }
    }
    return out;
  });

export const adminGetProfile = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Ne lire que les informations affichées sur cette fiche (6 lectures maximum).
    const [profile, photos, reportsIn, reportsOut, warnings, blocked] = await Promise.all([
      supabaseAdmin.from("profiles").select("*").eq("id", data.id).maybeSingle(),
      supabaseAdmin.from("photos").select("*").eq("user_id", data.id).order("position"),
      supabaseAdmin.from("reports").select("*").eq("reported", data.id).order("created_at", { ascending: false }),
      supabaseAdmin.from("reports").select("*").eq("reporter", data.id).order("created_at", { ascending: false }),
      supabaseAdmin.from("moderation_events").select("id", { count: "exact", head: true }).eq("user_id", data.id).in("source", ["message", "voice"]).eq("verdict", "warn"),
      supabaseAdmin.from("moderation_events").select("id", { count: "exact", head: true }).eq("user_id", data.id).in("source", ["message", "voice"]).eq("verdict", "block"),
    ]);
    for (const result of [profile, photos, reportsIn, reportsOut, warnings, blocked]) {
      if (result.error) throw new Error(result.error.message);
    }
    return {
      profile: profile.data,
      photos: photos.data ?? [],
      chatWarnings: warnings.count ?? 0,
      chatBlocked: blocked.count ?? 0,
      reportsAgainst: reportsIn.data ?? [],
      reportsBy: reportsOut.data ?? [],
    };
  });

// Les liens privés des selfies ne retardent pas l'affichage de la fiche.
export const adminGetProfileSelfies = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Selfies de vérification (bucket privé) : dernier selfie + historique,
    // liens signés temporaires pour l'admin.
    let verificationSelfieUrl: string | null = null;
    let verificationSelfies: { url: string; takenAt: string | null }[] = [];
    try {
      const bucket = supabaseAdmin.storage.from("verification-selfies");
      const { data: files } = await bucket.list("", { search: data.id, limit: 100 });
      const history = (files ?? [])
        .filter((f) => f.name.startsWith(`${data.id}-`))
        .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
      const latest = (files ?? []).find((f) => f.name === data.id);
      const names = history.length > 0 ? history.map((f) => f) : latest ? [latest] : [];
      if (names.length > 0) {
        const { data: signed } = await bucket.createSignedUrls(names.map((f) => f.name), 60 * 60 * 6);
        verificationSelfies = (signed ?? [])
          .map((s, i) => ({
            url: s.signedUrl ?? "",
            takenAt: names[i]?.updated_at ?? names[i]?.created_at ?? null,
          }))
          .filter((s) => !!s.url);
      }
      verificationSelfieUrl = verificationSelfies[0]?.url ?? null;
    } catch (e) {
      console.error("admin: lecture des selfies impossible", e);
    }
    return { verificationSelfieUrl, verificationSelfies };
  });

export const adminUpdateStatus = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string; status: "active" | "suspended" | "banned" }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("profiles").update({ status: data.status }).eq("id", data.id);
    if (error) throw error;
    await supabaseAdmin.from("admin_actions").insert({ action: `set_status:${data.status}`, target_user: data.id });
    return { ok: true };
  });

export const adminSetSelfieVerified = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string; verified: boolean }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update(data.verified
        ? { photo_verified: true, photo_verified_at: new Date().toISOString(), photo_verification_status: "verified", photo_removed_at: null }
        : { photo_verified: false, photo_verified_at: null, photo_verification_status: "pending" })
      .eq("id", data.id);
    if (error) throw error;
    await supabaseAdmin.from("admin_actions").insert({ action: data.verified ? "selfie_verified" : "selfie_unverified", target_user: data.id });
    return { ok: true };
  });

export const adminDeleteProfile = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // delete from auth.users cascade → profile, photos, likes, messages, blocks, reports
    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.id);
    if (error) throw error;
    try {
      const bucket = supabaseAdmin.storage.from("verification-selfies");
      const { data: files } = await bucket.list("", { search: data.id, limit: 100 });
      const names = (files ?? []).map((f) => f.name).filter((n) => n === data.id || n.startsWith(`${data.id}-`));
      await bucket.remove(names.length > 0 ? names : [data.id]);
    } catch {
      // le nettoyage du selfie ne doit pas bloquer la suppression
    }
    await supabaseAdmin.from("admin_actions").insert({ action: "delete_profile", target_user: data.id });
    return { ok: true };
  });

export const adminListReports = createServerFn({ method: "GET" })
  .inputValidator((data: { status?: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin.from("reports").select("*").order("created_at", { ascending: false }).limit(200);
    if (data.status && data.status !== "all") q = q.eq("status", data.status);
    const { data: rows } = await q;
    const ids = new Set<string>();
    (rows ?? []).forEach((r) => { ids.add(r.reporter); ids.add(r.reported); });
    const { data: profs } = await supabaseAdmin.from("profiles").select("id, pseudo, email, status").in("id", [...ids]);
    const byId = new Map((profs ?? []).map((p) => [p.id, p]));
    const withChat = await Promise.all((rows ?? []).map(async (r) => {
      const { data: msgs } = await supabaseAdmin.from("messages")
        .select("id, sender, content, image_path, audio_path, deleted_at, created_at")
        .or(`and(sender.eq.${r.reporter},receiver.eq.${r.reported}),and(sender.eq.${r.reported},receiver.eq.${r.reporter})`)
        .lte("created_at", r.created_at)
        .order("created_at", { ascending: false }).limit(20);
      return { ...r, chat: (msgs ?? []).reverse() };
    }));
    const reportIds = (rows ?? []).map((r) => r.id);
    const repliesByReport = new Map<string, { message: string; created_at: string }[]>();
    if (reportIds.length) {
      const { data: acts } = await supabaseAdmin.from("admin_actions")
        .select("details, created_at").eq("action", "report_reply")
        .in("details->>report_id", reportIds).order("created_at", { ascending: true });
      (acts ?? []).forEach((a: any) => {
        const id = a.details?.report_id; if (!id) return;
        const list = repliesByReport.get(id) ?? [];
        list.push({ message: String(a.details?.message ?? ""), created_at: a.created_at });
        repliesByReport.set(id, list);
      });
    }
    withChat.forEach((r: any) => { r.replies = repliesByReport.get(r.id) ?? []; });
    return withChat.map((r) => ({ ...r, reporterProfile: byId.get(r.reporter), reportedProfile: byId.get(r.reported) }));
  });

export const adminResolveReport = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string; status: "open" | "resolved" | "rejected"; comment?: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const comment = (data.comment ?? "").trim().slice(0, 2000) || null;
    const { error } = await supabaseAdmin.from("reports").update({ status: data.status, admin_comment: comment } as any).eq("id", data.id);
    if (error) throw new Error(error.message);
    await supabaseAdmin.from("admin_actions").insert({ action: `report_${data.status}`, details: { report_id: data.id, comment } });
    return { ok: true };
  });

export const adminReplyReport = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string; message: string }) => {
    const message = String(data?.message ?? "").trim().slice(0, 1000);
    if (!data?.id || message.length < 2) throw new Error("Message vide");
    return { id: String(data.id), message };
  })
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: report, error } = await supabaseAdmin.from("reports").select("reporter").eq("id", data.id).maybeSingle();
    if (error || !report?.reporter) throw new Error("Signalement introuvable");
    const { data: recipient } = await supabaseAdmin.from("profiles").select("locale").eq("id", report.reporter).maybeSingle();
    const loc = String((recipient as any)?.locale ?? "fr").slice(0, 2);
    const title = loc === "en" ? "Reply to your report" : loc === "ar" ? "رد على بلاغك" : "Réponse à votre signalement";
    const { error: nErr } = await supabaseAdmin.from("notifications").insert({
      user_id: report.reporter, kind: "system", title, body: data.message, link: null,
    } as any);
    if (nErr) throw new Error(nErr.message);
    try {
      const { sendPushToUser } = await import("@/lib/push.server");
      await sendPushToUser(report.reporter, title, data.message.slice(0, 120), "/notifications");
    } catch (e) { console.error("Report reply push failed", e); }
    await supabaseAdmin.from("admin_actions").insert({ action: "report_reply", details: { report_id: data.id, message: data.message } });
    await supabaseAdmin.from("reports").update({ status: "resolved" } as any).eq("id", data.id).eq("status", "open");
    return { ok: true };
  });

// ---------- Discussions / messagerie ----------

export const adminListConversations = createServerFn({ method: "GET" })
  .inputValidator((data: { q?: string }) => data ?? {})
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { readAllAdminRows, conversationPairs } = await import("./admin-conversations");
    const rows = await readAllAdminRows((from, to) => supabaseAdmin.from("messages")
      .select("sender, receiver, content, image_path, audio_path, created_at, deleted_at")
      .order("created_at", { ascending: false }).order("id").range(from, to));
    const pairs = conversationPairs(rows);
    const ids = [...new Set(pairs.flatMap((pair) => [pair.a, pair.b]))];
    const profs: import("./admin-conversations").Participant[] = [];
    for (let start = 0; start < ids.length; start += 100) {
      profs.push(...await readAllAdminRows((from, to) => supabaseAdmin.from("profiles")
        .select("id, pseudo, email, status").in("id", ids.slice(start, start + 100))
        .order("id").range(from, to)));
    }
    const byId = new Map(profs.map((profile) => [profile.id, profile]));
    let list = pairs.map((pair) => ({ ...pair, aProfile: byId.get(pair.a), bProfile: byId.get(pair.b) }));
    if (data.q && data.q.trim()) {
      const term = data.q.trim().toLowerCase();
      list = list.filter((c) => (c.aProfile?.pseudo ?? "").toLowerCase().includes(term) || (c.bProfile?.pseudo ?? "").toLowerCase().includes(term) || (c.aProfile?.email ?? "").toLowerCase().includes(term) || (c.bProfile?.email ?? "").toLowerCase().includes(term));
    }
    list.sort((x, y) => +new Date(y.lastAt) - +new Date(x.lastAt));
    return list;
  });

export const adminGetConversation = createServerFn({ method: "GET" })
  .inputValidator((data: { a: string; b: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { readAllAdminRows } = await import("./admin-conversations");
    const [msgs, { data: profs, error: profileError }] = await Promise.all([
      readAllAdminRows((from, to) => supabaseAdmin.from("messages")
        .select("id, sender, receiver, content, image_path, audio_path, audio_duration, deleted_at, created_at")
        .or(`and(sender.eq.${data.a},receiver.eq.${data.b}),and(sender.eq.${data.b},receiver.eq.${data.a})`)
        .order("created_at").order("id").range(from, to)),
      supabaseAdmin.from("profiles").select("id, pseudo, email, status").in("id", [data.a, data.b]),
    ]);
    if (profileError) throw new Error(profileError.message);
    // Sign image URLs (admin uses service role; signed URLs work for private bucket)
    const withImg = await Promise.all((msgs ?? []).map(async (m: any) => {
      const [image, audio] = await Promise.all([
        m.image_path ? supabaseAdmin.storage.from("message-photos").createSignedUrl(m.image_path, 3600) : null,
        m.audio_path ? supabaseAdmin.storage.from("message-audio").createSignedUrl(m.audio_path, 3600) : null,
      ]);
      return { ...m, image_url: image?.data?.signedUrl, audio_url: audio?.data?.signedUrl };
    }));
    return { messages: withImg, participants: profs ?? [] };
  });

export const adminDeleteMessage = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: m } = await supabaseAdmin.from("messages").select("image_path").eq("id", data.id).maybeSingle();
    if (m?.image_path) await supabaseAdmin.storage.from("message-photos").remove([m.image_path]);
    await supabaseAdmin.from("messages").delete().eq("id", data.id);
    await supabaseAdmin.from("admin_actions").insert({ action: "delete_message", details: { id: data.id } });
    return { ok: true };
  });

// ---------- Profils de test ----------

const TEST_PROFILES = [
  { pseudo: "amina_test", gender: "femme" as const, looking_for: "homme" as const, birthdate: "1995-04-12", city: "Paris", country: "France", country_origin: "Algérie", profession: "Infirmière", education_level: "Bac +3 / Licence", religious_practice: "pratiquant" as const, marital_status: "celibataire" as const, activities: "Lecture, randonnée, cuisine orientale", objective: "Mariage rapide", bio: "Salam, je cherche un mari sérieux, pratiquant et bienveillant in sha Allah." },
  { pseudo: "yacine_test", gender: "homme" as const, looking_for: "femme" as const, birthdate: "1990-09-03", city: "Lyon", country: "France", country_origin: "Maroc", profession: "Ingénieur", education_level: "Bac +5 / Master", religious_practice: "pratiquant" as const, marital_status: "celibataire" as const, activities: "Sport, Coran, voyages", objective: "Mariage dans 6 mois", bio: "29 ans, pratiquant, je recherche une sœur sérieuse pour fonder un foyer halal." },
  { pseudo: "khadija_test", gender: "femme" as const, looking_for: "homme" as const, birthdate: "1992-01-22", city: "Marseille", country: "France", country_origin: "Tunisie", profession: "Enseignante", education_level: "Bac +5 / Master", religious_practice: "tres_pratiquant" as const, marital_status: "divorce" as const, activities: "Tafsir, marche, pâtisserie", objective: "Mariage rapide", bio: "Divorcée sans enfants, je souhaite un nouveau départ avec un frère sincère." },
  { pseudo: "omar_test", gender: "homme" as const, looking_for: "femme" as const, birthdate: "1988-06-17", city: "Bruxelles", country: "Belgique", country_origin: "Égypte", profession: "Médecin", education_level: "Doctorat", religious_practice: "tres_pratiquant" as const, marital_status: "celibataire" as const, activities: "Médecine humanitaire, lecture, équitation", objective: "Mariage dans 1 an", bio: "Médecin, pratiquant, je cherche une épouse douce, pieuse et ambitieuse." },
  { pseudo: "salma_test", gender: "femme" as const, looking_for: "homme" as const, birthdate: "1998-11-08", city: "Montréal", country: "Canada", country_origin: "Maroc", profession: "Étudiante en droit", education_level: "Bac +3 / Licence", religious_practice: "en_apprentissage" as const, marital_status: "celibataire" as const, activities: "Bénévolat, calligraphie, cinéma", objective: "Mariage dans 2 ans", bio: "Jeune sœur en apprentissage, j'aimerais échanger avec un frère respectueux." },
  { pseudo: "ibrahim_test", gender: "homme" as const, looking_for: "femme" as const, birthdate: "1985-02-28", city: "Toulouse", country: "France", country_origin: "Sénégal", profession: "Entrepreneur", education_level: "Bac +5 / Master", religious_practice: "pratiquant" as const, marital_status: "veuf" as const, activities: "Affaires, lecture du Coran, football", objective: "Mariage dans 6 mois", bio: "Veuf, père de 2 enfants. Je cherche une co-épouse aimante in sha Allah." },
];

export const adminSeedTestProfiles = createServerFn({ method: "POST" }).handler(async () => {
  const { requireAdminOrThrow } = await import("./admin-session.server");
  await requireAdminOrThrow();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const results: { pseudo: string; status: string }[] = [];

  for (const p of TEST_PROFILES) {
    const email = `${p.pseudo}@nooryaa.test`;
    // Skip if already exists
    const { data: existing } = await supabaseAdmin.from("profiles").select("id").eq("pseudo", p.pseudo).maybeSingle();
    if (existing) { results.push({ pseudo: p.pseudo, status: "exists" }); continue; }

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: "TestNooryaa2026!",
      email_confirm: true,
      user_metadata: { test_profile: true },
    });
    if (createErr || !created?.user) { results.push({ pseudo: p.pseudo, status: `error: ${createErr?.message ?? "unknown"}` }); continue; }

    const userId = created.user.id;
    const photoUrl = `https://i.pravatar.cc/600?u=${p.pseudo}`;
    await supabaseAdmin.from("profiles").update({
      pseudo: p.pseudo,
      email,
      gender: p.gender,
      looking_for: p.looking_for,
      birthdate: p.birthdate,
      city: p.city,
      country: p.country,
      country_origin: p.country_origin,
      profession: p.profession,
      education_level: p.education_level,
      religious_practice: p.religious_practice,
      marital_status: p.marital_status,
      activities: p.activities,
      objective: p.objective,
      bio: p.bio,
      religion: "Islam",
      primary_photo_url: photoUrl,
      onboarded: true,
      status: "active",
    }).eq("id", userId);

    await supabaseAdmin.from("photos").insert({ user_id: userId, url: photoUrl, storage_path: `external/${p.pseudo}`, position: 0 });
    await supabaseAdmin.from("admin_actions").insert({ action: "seed_test_profile", target_user: userId, details: { pseudo: p.pseudo } });
    results.push({ pseudo: p.pseudo, status: "created" });
  }
  return { results };
});

// ---------- Notifications ----------

export const adminNotificationCounts = createServerFn({ method: "GET" }).handler(async () => {
  const { requireAdminOrThrow } = await import("./admin-session.server");
  await requireAdminOrThrow();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [reports, contacts, tickets] = await Promise.all([
    supabaseAdmin.from("reports").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabaseAdmin.from("contact_messages").select("id", { count: "exact", head: true }).eq("read", false),
    supabaseAdmin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "open"),
  ]);
  return {
    openReports: reports.count ?? 0,
    unreadContacts: contacts.count ?? 0,
    openTickets: tickets.count ?? 0,
    total: (reports.count ?? 0) + (contacts.count ?? 0),
  };
});

// ---------- Contact messages ----------

export const adminListContacts = createServerFn({ method: "GET" })
  .inputValidator((data: { onlyUnread?: boolean }) => data ?? {})
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin.from("contact_messages").select("*").order("created_at", { ascending: false }).limit(200);
    if (data.onlyUnread) q = q.eq("read", false);
    const { data: rows } = await q;
    return rows ?? [];
  });

export const adminMarkContactRead = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string; read: boolean }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("contact_messages").update({ read: data.read }).eq("id", data.id);
    return { ok: true };
  });

export const adminDeleteContact = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("contact_messages").delete().eq("id", data.id);
    return { ok: true };
  });

// Public: submit contact form
export const submitContactMessage = createServerFn({ method: "POST" })
  .inputValidator((data: { name: string; email: string; subject?: string; message: string }) => {
    if (!data.name?.trim() || !data.email?.trim() || !data.message?.trim()) throw new Error("Champs obligatoires manquants");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) throw new Error("Email invalide");
    if (data.message.length > 4000) throw new Error("Message trop long");
    return data;
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("contact_messages").insert({
      name: data.name.trim(),
      email: data.email.trim().toLowerCase(),
      subject: data.subject?.trim() || null,
      message: data.message.trim(),
    });
    if (error) throw error;

    // Accusé de réception à l'expéditeur + alerte email à l'équipe (sans push).
    try {
      const { notifyContactMessage } = await import("./request-alerts.server");
      await notifyContactMessage({
        name: data.name.trim(),
        email: data.email.trim().toLowerCase(),
        subject: data.subject?.trim() || null,
        message: data.message.trim(),
      });
    } catch (e) {
      console.error("Contact message notifications failed", e);
    }
    return { ok: true };
  });

// ---------- Ads / Publicités ----------

export const adminListAds = createServerFn({ method: "GET" }).handler(async () => {
  const { requireAdminOrThrow } = await import("./admin-session.server");
  await requireAdminOrThrow();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: rows } = await supabaseAdmin.from("ads").select("*").order("sort_order").order("created_at", { ascending: false });
  return rows ?? [];
});

export const adminUpsertAd = createServerFn({ method: "POST" })
  .inputValidator((data: { id?: string; title?: string; image_url: string; link_url?: string; active: boolean; sort_order: number }) => {
    if (!data.image_url?.trim()) throw new Error("Image obligatoire");
    return data;
  })
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const payload = {
      title: data.title?.trim() || null,
      image_url: data.image_url.trim(),
      link_url: data.link_url?.trim() || null,
      active: data.active,
      sort_order: data.sort_order ?? 0,
    };
    if (data.id) {
      const { error } = await supabaseAdmin.from("ads").update(payload).eq("id", data.id);
      if (error) throw error;
    } else {
      const { error } = await supabaseAdmin.from("ads").insert(payload);
      if (error) throw error;
    }
    return { ok: true };
  });

export const adminDeleteAd = createServerFn({ method: "POST" })
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("ads").delete().eq("id", data.id);
    return { ok: true };
  });

// Public: list active ads for homepage carousel
export const listActiveAds = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("ads")
    .select("id, title, image_url, link_url")
    .eq("active", true)
    .order("sort_order")
    .limit(20);
  return data ?? [];
});
// ---------- Modération automatique ----------

export const adminListModeration = createServerFn({ method: "GET" })
  .inputValidator((data: { verdict?: string }) => data ?? {})
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin.from("moderation_events").select("*").order("created_at", { ascending: false }).limit(1000);
    if (data.verdict && data.verdict !== "all") q = q.eq("verdict", data.verdict);
    const { data: rows } = await q;
    const ids = new Set<string>();
    (rows ?? []).forEach((r: any) => { ids.add(r.user_id); if (r.target_user) ids.add(r.target_user); });
    const { data: profs } = await supabaseAdmin.from("profiles").select("id, pseudo, email, status, first_name, last_name").in("id", [...ids]);
    const byId = new Map((profs ?? []).map((p) => [p.id, p]));
    return (rows ?? []).map((r: any) => ({ ...r, author: byId.get(r.user_id), target: r.target_user ? byId.get(r.target_user) : null }));
  });

// Détail complet d'un événement de modération : membres concernés, photo,
// selfie ou vocal contrôlé, et contexte de la discussion.
export const adminGetModerationDetail = createServerFn({ method: "GET" })
  .inputValidator((data: { id: string }) => ({ id: String(data?.id ?? "") }))
  .handler(async ({ data }) => {
    const { requireAdminOrThrow } = await import("./admin-session.server");
    await requireAdminOrThrow();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { moderationKind, selfieForEvent } = await import("./moderation-display");
    const { data: ev, error } = await supabaseAdmin.from("moderation_events").select("*").eq("id", data.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!ev) throw new Error("Événement introuvable");
    const kind = moderationKind(ev);
    const profileFields =
      "id, pseudo, email, gender, birthdate, city, country, status, onboarded, photo_verified, photo_verification_status, photo_removed_at, primary_photo_url, created_at, last_seen, locale";
    const ids = [ev.user_id, ev.target_user].filter((x): x is string => !!x);
    const sign = async (bucket: string, path: string) => {
      const { data: s } = await supabaseAdmin.storage.from(bucket).createSignedUrl(path, 60 * 60 * 6);
      return s?.signedUrl ?? null;
    };

    const isPhoto = kind === "photo" || kind === "selfie" || kind === "identite";
    const [profs, photos, history, media, selfieUrl, conversation] = await Promise.all([
      supabaseAdmin.from("profiles").select(profileFields).in("id", ids),
      isPhoto
        ? supabaseAdmin.from("photos").select("id, url, position, created_at").eq("user_id", ev.user_id).order("position")
        : Promise.resolve({ data: [] as any[] }),
      supabaseAdmin
        .from("moderation_events")
        .select("id, verdict, source, categories, reason, content, created_at")
        .eq("user_id", ev.user_id)
        .neq("id", ev.id)
        .order("created_at", { ascending: false })
        .limit(10),
      ev.media_bucket && ev.media_path ? sign(ev.media_bucket, ev.media_path) : Promise.resolve(null),
      (async () => {
        if (!isPhoto) return null;
        try {
          const bucket = supabaseAdmin.storage.from("verification-selfies");
          const { data: files } = await bucket.list("", { search: ev.user_id, limit: 200 });
          const names = (files ?? []).map((f) => f.name);
          const name = selfieForEvent(names, ev.user_id, ev.created_at) ?? (names.includes(ev.user_id) ? ev.user_id : null);
          if (!name) return null;
          return { url: await sign("verification-selfies", name), atEvent: name !== ev.user_id };
        } catch {
          return null;
        }
      })(),
      (async () => {
        if (!ev.target_user || isPhoto) return [];
        const a = ev.user_id, b = ev.target_user;
        const pair = `and(sender.eq.${a},receiver.eq.${b}),and(sender.eq.${b},receiver.eq.${a})`;
        const fields = "id, sender, receiver, content, image_path, audio_path, audio_duration, deleted_at, created_at";
        const [before, after] = await Promise.all([
          supabaseAdmin.from("messages").select(fields).or(pair).lte("created_at", ev.created_at).order("created_at", { ascending: false }).limit(10),
          supabaseAdmin.from("messages").select(fields).or(pair).gt("created_at", ev.created_at).order("created_at", { ascending: true }).limit(5),
        ]);
        const rows = [...(before.data ?? []).reverse(), ...(after.data ?? [])];
        return await Promise.all(rows.map(async (m: any) => ({
          ...m,
          image_url: m.image_path ? await sign("message-photos", m.image_path) : null,
          audio_url: m.audio_path ? await sign("message-audio", m.audio_path) : null,
        })));
      })(),
    ]);
    const byId = new Map(((profs.data ?? []) as any[]).map((p) => [p.id, p]));
    return {
      event: ev,
      kind,
      author: byId.get(ev.user_id) ?? null,
      target: ev.target_user ? byId.get(ev.target_user) ?? null : null,
      mediaUrl: media,
      selfie: selfieUrl,
      photos: (photos.data ?? []) as { id: string; url: string; position: number; created_at: string }[],
      conversation: conversation as any[],
      history: history.data ?? [],
    };
  });
