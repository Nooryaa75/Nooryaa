import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { asMemberLocale, memberLanguageRule } from "./moderation-language";
import { ageGapMatch } from "./photo-age";
import {
  BARE_CHEST_REASON,
  checksSummary,
  parsePhotoRuleChecks,
  PHOTO_BEFORE_SELFIE_REASON,
  PHOTO_RULES_PROMPT,
  photoRuleViolation,
  SINGLE_PERSON_REASON,
  type PhotoRuleChecks,
  SELFIE_UNCERTAIN_REASON,
  VEILED_RESEMBLANCE_REASON,
  veiledResemblanceHint,
} from "./photo-rules";

const SELFIE_AGE_REASON =
  "L'âge visible sur cette photo ne correspond pas à votre âge déclaré. Merci d'utiliser une photo récente de vous.";

export type SelfieVerdict = "verified" | "review" | "rejected";

export type SelfieVerificationResult = {
  /** Panne technique : vérification en attente de contrôle admin, inscription non bloquée. */
  technical?: boolean;
  verdict: SelfieVerdict;
  single_face: "yes" | "no" | "unknown";
  same_person: "yes" | "maybe" | "no" | "unknown";
  live_capture: "yes" | "maybe" | "no";
  reason: string;
  /** Copie française conservée pour le journal de modération. */
  reasonFr?: string;
  /** Règles de refus communes appliquées au selfie (Image 1). */
  checks?: PhotoRuleChecks;
  bare_chest?: "yes" | "no" | "unsure";
  apparent_age_min?: number;
  apparent_age_max?: number;
};

const SYSTEM_PROMPT = `Tu es l'agent de vérification d'identité photo de Nooryaa (plateforme de mise en relation musulmane).
On te donne le SELFIE de vérification pris en direct par la personne, puis une ou plusieurs PHOTOS DE SON PROFIL.

Sois TRÈS STRICT : en cas de doute, ne valide pas. Compare précisément la morphologie du visage (forme du visage, écartement et forme des yeux, nez, bouche, mâchoire, oreilles, grains de beauté), l'âge apparent et le genre apparent. Une simple ressemblance générale (même couleur de cheveux, même type physique, même voile) NE SUFFIT PAS : réponds "no" si un seul trait morphologique diffère nettement.

Analyse :
1. single_face : le selfie doit contenir EXACTEMENT UNE SEULE tête/personne visible. "yes" si une seule personne est clairement visible, "no" si plusieurs personnes ou plusieurs visages sont présents (une autre personne à côté, derrière, dans les bras ou en partie visible ; une photo de groupe ou à deux), "unknown" si aucun visage n'est détecté ou si le visage est trop flou/caché.
2. same_person : la personne du selfie est-elle la même que sur les photos de profil ? "yes" uniquement si tu es quasi certain (>90%) sur au moins une photo de profil nette, "maybe" si ressemblance sans certitude, "no" si les traits diffèrent, "unknown" si un visage est absent/illisible.
3. live_capture : le selfie semble-t-il pris en direct par la webcam/le téléphone ? "no" si c'est une photo d'écran, une photo d'une photo, une image téléchargée d'internet, une image générée par IA ou fortement retouchée.
4. Le selfie doit rester conforme (pas de nudité, pas de torse nu — interdit pour les hommes comme pour les femmes —, pas de contenu choquant) : sinon verdict "rejected". bare_chest = "yes" si torse/poitrine/ventre nus sur le selfie, "unsure" si on ne voit pas assez, "no" sinon.
5. Âge apparent sur le selfie : apparent_age_min / apparent_age_max (entiers, 0 si aucun visage).
6. Pour le SELFIE (Image 1 uniquement), remplis aussi les champs suivants :
${PHOTO_RULES_PROMPT}

Verdict :
- "verified" si single_face = yes ET same_person = yes ET live_capture = yes.
- "rejected" si single_face = no, ou same_person = no, ou live_capture = no, ou contenu non conforme.
- "review" dans les autres cas.

Réponds UNIQUEMENT en JSON strict :
{"verdict":"verified|review|rejected","single_face":"yes|no|unknown","same_person":"yes|maybe|no|unknown","live_capture":"yes|maybe|no","bare_chest":"yes|no|unsure","apparent_age_min":0,"apparent_age_max":0,"too_dark":"yes|no|unsure","shorts":"yes|no|unsure","face_complete":"yes|no|unsure","tilted":"yes|no|unsure","face_angle":"front|three_quarter|profile|unknown","apparent_gender":"homme|femme|unknown","sexual":"yes|no|unsure","added_text":"yes|no|unsure","ai_generated":"no|maybe|yes","filtered":"no|light|heavy","reason":"phrase courte adressée à la personne, dans la langue demandée","reason_fr":"la même phrase en français"}`;

function safeEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function bytesToDataUrl(buf: Uint8Array, mime: string): string {
  let bin = "";
  const chunk = 8192;
  for (let i = 0; i < buf.length; i += chunk) {
    bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return `data:${mime || "image/jpeg"};base64,${btoa(bin)}`;
}

/** Extrait le chemin de stockage à partir d'une URL signée Supabase. */
function storagePathFromUrl(url: string): string | null {
  const m = url.match(/\/object\/(?:sign|public)\/profile-photos\/([^?]+)/);
  return m ? decodeURIComponent(m[1]!) : null;
}

/** Télécharge une photo de profil redimensionnée (chemin de stockage) en base64. */
async function downloadPhoto(path: string, bucketName = "profile-photos"): Promise<string | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const bucket = supabaseAdmin.storage.from(bucketName);
    // Redimensionnement côté stockage obligatoire : les originaux peuvent peser
    // plusieurs Mo / faire plusieurs milliers de pixels, ce qui dépasse la limite
    // d'images acceptée par le service de vérification (erreur 400 "patches").
    const sizes: { width: number; height: number; quality: number }[] = [
      { width: 640, height: 640, quality: 65 },
      { width: 448, height: 448, quality: 60 },
    ];
    for (const s of sizes) {
      const res = await bucket.download(path, {
        transform: { width: s.width, height: s.height, resize: "contain", quality: s.quality },
      });
      if (res.error || !res.data || res.data.size === 0 || res.data.size > 700_000) continue;
      const buf = new Uint8Array(await res.data.arrayBuffer());
      return bytesToDataUrl(buf, res.data.type || "image/jpeg");
    }
    // Repli : si le redimensionnement côté stockage est indisponible, on envoie
    // l'original tant qu'il reste raisonnable.
    const orig = await bucket.download(path);
    if (!orig.error && orig.data && orig.data.size > 0 && orig.data.size <= 3_500_000) {
      const buf = new Uint8Array(await orig.data.arrayBuffer());
      return bytesToDataUrl(buf, orig.data.type || "image/jpeg");
    }
    console.error("selfie-verification: photo non redimensionnable", path, orig.error);
    return null;
  } catch (e) {
    console.error("selfie-verification: échec téléchargement photo", path, e);
    return null;
  }
}

/**
 * Enregistre le selfie dans le coffre privé "verification-selfies" :
 * - `<userId>` = dernier selfie (affiché en administration) ;
 * - `<userId>-<horodatage>` = historique de chaque tentative.
 * Ne bloque jamais la vérification en cas d'échec.
 */
async function keepVerificationSelfie(userId: string, dataUrl: string) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const base64 = dataUrl.split(",")[1] ?? "";
    const mime = dataUrl.slice(5, dataUrl.indexOf(";")) || "image/jpeg";
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bucket = supabaseAdmin.storage.from("verification-selfies");
    const { error } = await bucket.upload(userId, bytes, { contentType: mime, upsert: true, cacheControl: "0" });
    if (error) console.error("selfie-verification: échec conservation du selfie", error);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const { error: histErr } = await bucket.upload(`${userId}-${stamp}`, bytes, { contentType: mime, upsert: true });
    if (histErr) console.error("selfie-verification: échec historique du selfie", histErr);
  } catch (e) {
    console.error("selfie-verification: échec conservation du selfie", e);
  }
}





/**
 * Panne technique (photos illisibles, service indisponible) : le membre n'est
 * jamais bloqué. Sa vérification passe « en attente » (contrôle admin) et
 * l'inscription peut se terminer ; l'admin voit le selfie et peut valider.
 */
async function technicalPending(userId: string, r: SelfieVerificationResult): Promise<SelfieVerificationResult> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Panne : jamais bloquant. Le membre a remis une photo (le selfie l'exige), l'admin contrôlera.
    await supabaseAdmin.from("profiles").update({ photo_verification_status: "pending", photo_removed_at: null }).eq("id", userId).eq("photo_verified", false);
    await supabaseAdmin.from("moderation_events").insert({
      user_id: userId,
      content: "Vérification selfie non effectuée (problème technique) — selfie à contrôler",
      verdict: "warn",
      categories: ["selfie_verification"],
      reason: r.reason,
      source: "photo",
    });
  } catch (e) {
    console.error("selfie-verification: échec mise en attente", e);
  }
  return { ...r, technical: true };
}

export const verifySelfie = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { selfieDataUrl: string; locale?: string }) => ({
    selfieDataUrl: String(data?.selfieDataUrl ?? ""),
    locale: asMemberLocale(data?.locale),
  }))
  .handler(async ({ data, context }): Promise<SelfieVerificationResult> => {
    const userId = (context as any).userId as string;
    const supabase = (context as any).supabase;

    // Le selfie n'apparaît JAMAIS dans la fiche profil (ni dans la table photos,
    // ni dans un bucket public). Il est conservé dans le bucket privé
    // "verification-selfies", accessible uniquement à l'administration en cas
    // de doute sur un profil.
    if (!data.selfieDataUrl.startsWith("data:image/")) {
      return {
        verdict: "rejected",
        single_face: "unknown",
        same_person: "unknown",
        live_capture: "no",
        reason: "Selfie invalide.",
      };
    }

    // Conservation immédiate du selfie pour l'administration, AVANT toute
    // analyse : il est gardé même si la vérification échoue ou s'interrompt.
    await keepVerificationSelfie(userId, data.selfieDataUrl);


    const { data: profile } = await supabase
      .from("profiles")
      .select("primary_photo_url, gender, birthdate, porte_voile")
      .eq("id", userId)
      .single();

    const { data: photos } = await supabase
      .from("photos")
      .select("url, storage_path, position")
      .eq("user_id", userId)
      .order("position", { ascending: true });

    const paths = Array.from(
      new Set(
        [
          ...((photos ?? []) as { url: string; storage_path: string | null }[]).map(
            (p) => p.storage_path || storagePathFromUrl(p.url ?? ""),
          ),
          profile?.primary_photo_url ? storagePathFromUrl(profile.primary_photo_url) : null,
        ].filter((p): p is string => typeof p === "string" && p.length > 0),
      ),
    ).slice(0, 2);

    // Pas de photo de profil : rien à comparer. Ce n'est PAS une panne : le
    // selfie n'est pas mis « en attente » et la personne doit d'abord ajouter
    // une vraie photo d'elle (sinon on validerait un profil sans photo).
    if (paths.length === 0) {
      return {
        verdict: "review",
        single_face: "unknown",
        same_person: "unknown",
        live_capture: "maybe",
        reason: PHOTO_BEFORE_SELFIE_REASON,
        reasonFr: PHOTO_BEFORE_SELFIE_REASON,
      };
    }

    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) {
      return await technicalPending(userId, {
        verdict: "review",
        single_face: "unknown",
        same_person: "unknown",
        live_capture: "maybe",
        reason: "Vérification indisponible pour le moment, réessayez plus tard.",
      });
    }

    // Les photos de profil sont téléchargées depuis le stockage puis converties en
    // base64 : les URL signées expirent et ne sont pas lisibles par le modèle.
    const profileImages = (await Promise.all(paths.map((p) => downloadPhoto(p)))).filter(
      (i): i is string => !!i,
    );
    // Femme voilée : sa photo sans voile privée (jamais montrée aux autres)
    // sert aussi de référence pour la ressemblance du selfie.
    const veiled = profile?.gender === "femme" && profile?.porte_voile === true;
    if (veiled && profileImages.length > 0) {
      const { data: unveiled } = await supabase
        .from("unveiled_photos").select("storage_path").eq("user_id", userId).maybeSingle();
      if (unveiled?.storage_path) {
        const img = await downloadPhoto(unveiled.storage_path, "unveiled-photos");
        if (img) profileImages.push(img);
      }
    }

    if (profileImages.length === 0) {
      return await technicalPending(userId, {
        verdict: "review",
        single_face: "unknown",
        same_person: "unknown",
        live_capture: "maybe",
        reason: "Vos photos de profil n'ont pas pu être chargées. Réessayez dans un instant.",
      });
    }


    let result: SelfieVerificationResult = {
      verdict: "review",
      single_face: "unknown",
      same_person: "unknown",
      live_capture: "maybe",
      reason: "Vérification en attente de contrôle.",
    };

    let gatewayFailed = true;
    for (let attempt = 0; attempt < 2 && gatewayFailed; attempt++) {
      try {
        const res = await fetch("https://ai.gateway.lovable.dev/v1/responses", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: "openai/gpt-5.6-luna",
            input: [
              { role: "system", content: `${SYSTEM_PROMPT}\n${memberLanguageRule(data.locale)}` },
              {
                role: "user",
                content: [
                  {
                    type: "input_text",
                    text: `Image 1 = selfie de vérification pris en direct. Images suivantes (${profileImages.length}) = photos du profil.`,
                  },
                  { type: "input_image", image_url: data.selfieDataUrl },
                  ...profileImages.map((image_url) => ({ type: "input_image", image_url })),
                ],
              },
            ],
            max_output_tokens: 1500,
          }),
        });
        if (!res.ok) {
          console.error("selfie-verification gateway error", res.status, (await res.text()).slice(0, 500));
          continue;
        }
        const json: any = await res.json();
        const text: string =
          json.output_text ??
          json.output
            ?.flatMap((o: any) => o.content ?? [])
            .map((c: any) => c.text ?? "")
            .join("") ??
          "";
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) {
          console.error("selfie-verification: réponse illisible", text.slice(0, 300));
          continue;
        }
        const parsed = JSON.parse(match[0]);
        result = {
          verdict: safeEnum(parsed.verdict, ["verified", "review", "rejected"] as const, "review"),
          single_face: safeEnum(parsed.single_face, ["yes", "no", "unknown"] as const, "unknown"),
          same_person: safeEnum(parsed.same_person, ["yes", "maybe", "no", "unknown"] as const, "unknown"),
          live_capture: safeEnum(parsed.live_capture, ["yes", "maybe", "no"] as const, "maybe"),
          reason: typeof parsed.reason === "string" ? parsed.reason : "",
          reasonFr: typeof parsed.reason_fr === "string" ? parsed.reason_fr : "",
          checks: parsePhotoRuleChecks(parsed),
          bare_chest: safeEnum(parsed.bare_chest, ["yes", "no", "unsure"] as const, "no"),
          apparent_age_min: Number.isFinite(Number(parsed.apparent_age_min)) ? Number(parsed.apparent_age_min) : 0,
          apparent_age_max: Number.isFinite(Number(parsed.apparent_age_max)) ? Number(parsed.apparent_age_max) : 0,
        };
        gatewayFailed = false;
      } catch (e) {
        console.error("selfie-verification exception", e);
      }
    }

    if (gatewayFailed) {
      return await technicalPending(userId, {
        verdict: "review",
        single_face: "unknown",
        same_person: "unknown",
        live_capture: "maybe",
        reason: "Le service de vérification n'a pas répondu. Merci de réessayer dans un instant.",
      });
    }


    // Garde-fous côté serveur (stricts : le doute ne valide jamais)
    if (result.single_face === "no" || result.same_person === "no" || result.live_capture === "no") {
      result.verdict = "rejected";
      if (result.single_face === "no") {
        // Selfie avec plusieurs personnes : toujours le même message clair.
        result.reason = SINGLE_PERSON_REASON;
        result.reasonFr = SINGLE_PERSON_REASON;
      } else if (!result.reason) {
        result.reason =
          "Le selfie ne correspond pas à vos photos de profil.";
      }
    } else if (result.single_face !== "yes" || result.same_person !== "yes" || result.live_capture !== "yes") {
      result.verdict = "review";
    }

    // Règles de refus communes aux photos et au selfie : seul un problème
    // certain refuse le selfie (le doute reste géré par « à contrôler »).
    if (result.verdict !== "rejected") {
      const declaredGender = profile?.gender === "homme" || profile?.gender === "femme" ? profile.gender : null;
      const violation = result.checks ? photoRuleViolation(result.checks, declaredGender, false) : null;
      let rejectReason: string | null = null;
      if (result.bare_chest === "yes") rejectReason = BARE_CHEST_REASON;
      else if (violation) rejectReason = violation.reason;
      else if (profile?.birthdate && (result.apparent_age_min ?? 0) > 0 && (result.apparent_age_max ?? 0) > 0) {
        const birth = new Date(profile.birthdate);
        const now = new Date();
        let age = now.getUTCFullYear() - birth.getUTCFullYear();
        const m = now.getUTCMonth() - birth.getUTCMonth();
        if (m < 0 || (m === 0 && now.getUTCDate() < birth.getUTCDate())) age--;
        if (ageGapMatch(age, result.apparent_age_min!, result.apparent_age_max!) === "mismatch") {
          rejectReason = SELFIE_AGE_REASON;
        }
      }
      if (rejectReason) {
        result.verdict = "rejected";
        result.reason = rejectReason;
        result.reasonFr = rejectReason;
      }
    }

    // Plus de statut « à contrôler » : un doute refuse le selfie (à refaire).
    if (result.verdict === "review") {
      result.verdict = "rejected";
      if (!result.reason) result.reason = SELFIE_UNCERTAIN_REASON;
      if (!result.reasonFr) result.reasonFr = result.reason;
    }

    // Refus pour ressemblance chez une femme voilée : on lui explique comment
    // faire (photo avec et sans voile, la sans-voile restant privée).
    if (veiledResemblanceHint(result, profile?.gender ?? null, profile?.porte_voile ?? null)) {
      result.reason = VEILED_RESEMBLANCE_REASON;
      result.reasonFr = VEILED_RESEMBLANCE_REASON;
    }

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("profiles")
        .update({
          photo_verified: result.verdict === "verified",
          photo_verified_at: result.verdict === "verified" ? new Date().toISOString() : null,
          photo_verification_status: result.verdict,
          // Selfie validé : un compte repassé en non validé (photo retirée) est de nouveau validé.
          ...(result.verdict === "verified" ? { photo_removed_at: null } : {}),
        })
        .eq("id", userId);

      if (result.verdict !== "verified") {
        await supabaseAdmin.from("moderation_events").insert({
          user_id: userId,
          content: `Vérification selfie — une seule tête:${result.single_face} / même personne:${result.same_person} / prise en direct:${result.live_capture} / torse nu:${result.bare_chest ?? "?"} / âge apparent:${result.apparent_age_min ?? 0}-${result.apparent_age_max ?? 0}${checksSummary(result.checks)}`,
          verdict: result.verdict === "rejected" ? "block" : "warn",
          categories: ["selfie_verification"],
          reason: result.reasonFr || result.reason,
          source: "photo",
        });
      }
    } catch {
      // la persistance ne doit pas casser le retour
    }

    if (!result.reason) {
      result.reason =
        result.verdict === "verified"
          ? "Votre photo est vérifiée."
          : result.verdict === "rejected"
            ? "Le selfie ne correspond pas à vos photos de profil."
            : "Vérification à confirmer, réessayez avec un meilleur éclairage.";
    }

    return result;
  });
