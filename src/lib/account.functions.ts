import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sendAccountClosureEmail } from "@/lib/notify.functions";

/** Motifs proposés lors d'une suspension ou d'une suppression de compte. */
export const CLOSURE_REASONS = [
  "J'ai trouvé la personne, je me marie in cha Allah",
  "Je n'ai pas trouvé de profil qui me correspond",
  "Trop cher",
  "Pas assez de profils dans ma région",
  "Je souhaite faire une pause",
  "Trop de messages ou de sollicitations",
  "Problème technique ou application difficile à utiliser",
  "Autre",
] as const;

const SNAPSHOT_COLS = "email, first_name, pseudo, locale, gender, birthdate, city, country, created_at, onboarded, last_platform";

/** Résumé du profil conservé avec la suppression/suspension, pour l'analyse admin. */
function snapshot(p: any) {
  if (!p) return {};
  return {
    pseudo: p.pseudo ?? null, email: p.email ?? null, gender: p.gender ?? null,
    birthdate: p.birthdate ?? null, city: p.city ?? null, country: p.country ?? null,
    registered_at: p.created_at ?? null, was_onboarded: p.onboarded ?? null, platform: p.last_platform ?? null,
  };
}

function cleanReason(input: unknown) {
  const reason = typeof input === "string" ? input.trim().slice(0, 200) : "";
  return reason || null;
}

function cleanDetails(input: unknown) {
  const details = typeof input === "string" ? input.trim().slice(0, 1000) : "";
  return details || null;
}

export const suspendAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data?: { reason?: string; details?: string }) => ({
    reason: cleanReason(data?.reason),
    details: cleanDetails(data?.details),
  }))
  .handler(async ({ data, context }) => {
    const { data: profile } = await context.supabase
      .from("profiles")
      .select(SNAPSHOT_COLS)
      .eq("id", context.userId)
      .maybeSingle();

    const { error } = await context.supabase
      .from("profiles")
      .update({ status: "suspended" })
      .eq("id", context.userId);
    if (error) throw error;
    {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin.from("account_closures").insert({ user_id: context.userId, action: "suspend", reason: data.reason, details: data.details, ...snapshot(profile) });
    }

    if (profile?.email) {
      await sendAccountClosureEmail({
        email: profile.email,
        firstName: profile.first_name || profile.pseudo,
        action: "suspend",
        reason: data.reason,
        details: data.details,
        locale: (profile as any)?.locale,
      });
    }
    return { ok: true };
  });

export const deleteAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data?: { reason?: string; details?: string }) => ({
    reason: cleanReason(data?.reason),
    details: cleanDetails(data?.details),
  }))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select(SNAPSHOT_COLS)
      .eq("id", context.userId)
      .maybeSingle();

    const { error } = await supabaseAdmin.rpc("delete_own_account", {
      user_id: context.userId,
    });
    if (error) throw error;
    await supabaseAdmin.from("account_closures").insert({ user_id: context.userId, action: "delete", reason: data.reason, details: data.details, ...snapshot(profile) });

    if (profile?.email) {
      await sendAccountClosureEmail({
        email: profile.email,
        firstName: profile.first_name || profile.pseudo,
        action: "delete",
        reason: data.reason,
        details: data.details,
        locale: (profile as any)?.locale,
      });
    }
    return { ok: true };
  });
