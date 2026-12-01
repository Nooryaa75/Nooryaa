import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { copyFor, isRtl, normalizeLocale, type MailLocale } from "@/lib/email-i18n";

const SITE_NAME = "Nooryaa";
const SITE_URL = "https://nooryaa.lovable.app";
const LOGO_URL = `${SITE_URL}/__l5e/assets-v1/8bac8c57-59cb-45bd-a929-b1bb843cf2e2/nooryaa-logo.png`;
const GATEWAY_URL = "https://connector-gateway.lovable.dev/resend";

export type NotifyKind = "like" | "match" | "message" | "visit";

/** Correspondance entre un événement et la clé de préférence enregistrée dans le profil. */
const PREF_KEY: Record<NotifyKind, string> = {
  like: "likes",
  match: "matchs",
  message: "messages",
  visit: "visites",
};

/** Anti-spam : délai minimum (en minutes) entre deux emails du même type pour le même destinataire. */
const THROTTLE_MINUTES: Record<NotifyKind, number> = {
  like: 60,
  match: 0,
  message: 30,
  visit: 1440,
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function layout(title: string, body: string, ctaLabel: string, ctaUrl: string, locale: MailLocale = "fr") {
  const dir = isRtl(locale) ? "rtl" : "ltr";
  return `<!doctype html>
<html lang="${locale}" dir="${dir}"><head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="light only" />
  <meta name="supported-color-schemes" content="light only" />
  <style>
    :root { color-scheme: light only; supported-color-schemes: light only; }
    /* Neutralise l'inversion automatique du mode sombre (Gmail, Outlook, iOS) */
    u + .body .glist { color: inherit !important; }
    [data-ogsc] .nry-card { background:#ffffff !important; }
    [data-ogsc] .nry-title { color:#2b1f57 !important; }
    [data-ogsc] .nry-text { color:#4a4468 !important; }
    [data-ogsc] .nry-foot { background:#faf9ff !important; color:#8a83a6 !important; }
    [data-ogsc] .nry-cta { background:#c2185b !important; color:#ffffff !important; }
    @media (prefers-color-scheme: dark) {
      .nry-card { background:#ffffff !important; }
      .nry-title { color:#2b1f57 !important; }
      .nry-text { color:#4a4468 !important; }
      .nry-foot { background:#faf9ff !important; color:#8a83a6 !important; }
      .nry-cta { background:#c2185b !important; color:#ffffff !important; }
    }
  </style>
</head>
<body class="body" style="margin:0;padding:0;background:#f6f5fb;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f5fb;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" class="nry-card" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e6e3f2;">
        <tr><td align="center" style="background:#3b2a7a;padding:24px;"><img src="${LOGO_URL}" alt="${SITE_NAME}" width="96" height="96" style="display:block;margin:0 auto;border-radius:20px;" /></td></tr>
        <tr><td style="padding:24px;">
          <h1 class="nry-title" style="margin:0 0 12px;font-size:18px;color:#2b1f57;">${title}</h1>
          <div class="nry-text" style="font-size:15px;line-height:1.6;color:#4a4468;">${body}</div>

          <div style="margin-top:24px;">
            <a class="nry-cta" href="${ctaUrl}" style="display:inline-block;background:#c2185b;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-size:15px;font-weight:bold;">${ctaLabel}</a>
          </div>
        </td></tr>
        <tr><td class="nry-foot" style="padding:16px 24px;background:#faf9ff;font-size:12px;color:#8a83a6;">

          ${copyFor(locale).footer(`${SITE_URL}/compte/notifications`)}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

function actorAvatar(avatarUrl?: string | null, actorName?: string, blurred?: boolean) {
  // Si le membre a flouté sa photo, on ne l'inclut pas du tout dans l'email
  // (le filtre CSS n'est pas supporté par tous les clients mail, ex. Outlook).
  if (!avatarUrl || blurred) return "";
  return `<div style="text-align:center;margin:0 0 16px;"><img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(actorName || "Membre")}" width="72" height="72" style="display:block;margin:0 auto;border-radius:50%;object-fit:cover;border:3px solid #e6e3f2;" /></div>`;
}

function buildEmail(
  kind: NotifyKind,
  recipientName: string,
  actorName: string,
  preview?: string | null,
  actorAvatarUrl?: string | null,
  actorBlurred?: boolean,
  locale: MailLocale = "fr",
) {
  const c = copyFor(locale);
  const who = escapeHtml(actorName || c.memberFallback);
  const hi = c.greeting(escapeHtml(recipientName || "")).trim();
  const avatar = actorAvatar(actorAvatarUrl, actorName, actorBlurred);
  const quote = locale === "en" ? (s: string) => `“${s}”` : locale === "ar" ? (s: string) => `«${s}»` : (s: string) => `« ${s} »`;

  switch (kind) {
    case "like":
      return {
        subject: c.like.subject(who, SITE_NAME),
        html: layout(c.like.title, `${avatar}<p>${hi}</p><p>${c.like.body(who, SITE_NAME)}</p>`, c.like.cta, `${SITE_URL}/likes`, locale),
      };
    case "match":
      return {
        subject: c.match.subject(who),
        html: layout(c.match.title, `${avatar}<p>${hi}</p><p>${c.match.body(who, SITE_NAME)}</p>`, c.match.cta, `${SITE_URL}/matchs`, locale),
      };
    case "message":
      return {
        subject: c.message.subject(who),
        html: layout(
          c.message.title,
          `${avatar}<p>${hi}</p><p>${c.message.body(who, SITE_NAME)}</p>${
            preview ? `<p style="padding:12px 14px;background:#faf9ff;border-radius:12px;color:#2b1f57;">${quote(escapeHtml(preview.slice(0, 140)))}</p>` : ""
          }`,
          c.message.cta,
          `${SITE_URL}/messages`,
          locale,
        ),
      };
    case "visit":
      return {
        subject: c.visit.subject(who),
        html: layout(c.visit.title, `${avatar}<p>${hi}</p><p>${c.visit.body(who, SITE_NAME)}</p>`, c.visit.cta, `${SITE_URL}/compte/profil`, locale),
      };
  }
}

/**
 * Envoie une notification email (like, match, message, visite) au destinataire,
 * en respectant ses préférences et un anti-spam par type d'événement.
 */
export const sendNotificationEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { kind: NotifyKind; recipientId: string; preview?: string | null }) => {
    if (!data?.recipientId || !["like", "match", "message", "visit"].includes(data.kind)) {
      throw new Error("Paramètres de notification invalides");
    }
    return data;
  })
  .handler(async ({ context, data }) => {
    if (data.recipientId === context.userId) return { sent: false, reason: "self" as const };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [{ data: recipient }, { data: actor }] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("id, email, pseudo, first_name, preferences, locale")
        .eq("id", data.recipientId)
        .maybeSingle(),
      supabaseAdmin.from("profiles").select("id, pseudo, first_name, primary_photo_blurred").eq("id", context.userId).maybeSingle(),
    ]);

    const { data: actorPhoto } = await supabaseAdmin
      .from("photos")
      .select("url")
      .eq("user_id", context.userId)
      .order("position")
      .limit(1)
      .maybeSingle();

    if (!recipient?.email) return { sent: false, reason: "no_email" as const };

    const prefs = (recipient.preferences as any)?.notifications?.[PREF_KEY[data.kind]];
    // Langue choisie par le destinataire : emails et notifications in-app
    // sont rédigés dans sa langue (fr / en / ar).
    const locale = normalizeLocale((recipient as any)?.locale);
    const c = copyFor(locale);
    // Le pseudo (identité publique du membre) est toujours utilisé dans les
    // notifications : jamais le prénom réel. Fallback prénom si pseudo absent.
    const actorName = actor?.pseudo || actor?.first_name || c.memberFallback;

    // Notification in-app (centre de notifications) — respecte la préférence "push in-app".
    // La page de réglages enregistre la clé « inapp » ; on accepte aussi
    // l'ancienne clé « in_app » pour les préférences déjà sauvegardées.
    const inAppPref = typeof prefs?.inapp === "boolean" ? prefs.inapp : prefs?.in_app;
    const inAppEnabled = typeof inAppPref === "boolean" ? inAppPref : true;
    if (inAppEnabled) {
      const titles: Record<NotifyKind, string> = {
        like: c.like.inApp(actorName),
        match: c.match.inApp(actorName),
        message: c.message.inApp(actorName),
        visit: c.visit.inApp(actorName),
      };
      const links: Record<NotifyKind, string> = {
        like: "/likes",
        match: "/matchs",
        message: "/messages",
        visit: actor?.pseudo ? `/profile/${encodeURIComponent(actor.pseudo)}` : "/notifications",
      };
      // Anti-doublon : une seule notification in-app par expéditeur et par type
      // dans la fenêtre anti-spam (sinon le centre de notifications se remplit
      // de dizaines d'entrées identiques).
      const inAppMinutes = THROTTLE_MINUTES[data.kind];
      let duplicate = false;
      if (inAppMinutes > 0) {
        const sinceInApp = new Date(Date.now() - inAppMinutes * 60000).toISOString();
        const { data: recentInApp } = await supabaseAdmin
          .from("notifications")
          .select("id")
          .eq("user_id", recipient.id)
          .eq("actor_id", context.userId)
          .eq("kind", data.kind)
          .gte("created_at", sinceInApp)
          .limit(1);
        duplicate = !!(recentInApp && recentInApp.length > 0);
      }
      if (!duplicate) {
        await supabaseAdmin.from("notifications").insert({
          user_id: recipient.id,
          actor_id: context.userId,
          kind: data.kind,
          title: titles[data.kind],
          body: data.kind === "message" && data.preview ? `« ${data.preview.slice(0, 140)} »` : null,
          link: links[data.kind],
        });
      }
    }

    // Notification push mobile (application Android) — respecte la préférence
    // « Push mobile » de Mon compte → Mes notifications. Par défaut, activée
    // pour les messages, likes et matchs (comme sur la page de réglages).
    const MOBILE_ON_BY_DEFAULT = new Set<NotifyKind>(["like", "match", "message"]);
    const mobileEnabled =
      typeof prefs?.mobile === "boolean" ? prefs.mobile : MOBILE_ON_BY_DEFAULT.has(data.kind);
    if (mobileEnabled) {
      const pushTitles: Record<NotifyKind, string> = {
        like: c.like.inApp(actorName),
        match: c.match.inApp(actorName),
        message: c.message.inApp(actorName),
        visit: c.visit.inApp(actorName),
      };
      const pushLinks: Record<NotifyKind, string> = {
        like: "/likes",
        match: "/matchs",
        message: "/messages",
        visit: actor?.pseudo ? `/profile/${encodeURIComponent(actor.pseudo)}` : "/notifications",
      };
      const pushBody =
        data.kind === "message" && data.preview ? `« ${data.preview.slice(0, 140)} »` : null;
      const { sendPushToUser } = await import("@/lib/push.server");
      // Attendu : sinon le serveur s'arrête avant l'envoi et la notification est perdue.
      try {
        await sendPushToUser(recipient.id, pushTitles[data.kind], pushBody, pushLinks[data.kind]);
      } catch (e) {
        console.error("Push send failed", e);
      }
    }


    // Aligné sur « Mon compte → Mes notifications » : par défaut, pas d'email
    // pour les messages, likes et visites ; les matchs sont notifiés par email
    // dès l'inscription. Une préférence enregistrée est toujours respectée.
    const EMAIL_OFF_BY_DEFAULT = new Set<NotifyKind>(["like", "message", "visit"]);
    const emailEnabled =
      typeof prefs?.email === "boolean" ? prefs.email : !EMAIL_OFF_BY_DEFAULT.has(data.kind);
    if (!emailEnabled) return { sent: false, reason: "disabled" as const };

    // Anti-spam : pas deux emails identiques dans la fenêtre définie.
    const minutes = THROTTLE_MINUTES[data.kind];
    if (minutes > 0) {
      const since = new Date(Date.now() - minutes * 60000).toISOString();
      const { data: recent } = await supabaseAdmin
        .from("email_notifications")
        .select("id")
        .eq("user_id", recipient.id)
        .eq("kind", data.kind)
        .eq("status", "sent")
        .gte("created_at", since)
        .limit(1);
      if (recent && recent.length > 0) return { sent: false, reason: "throttled" as const };
    }

    const lovableKey = process.env["LOVABLE_API_KEY"];
    const resendKey = process.env["RESEND_API_KEY"];
    if (!lovableKey || !resendKey) return { sent: false, reason: "not_configured" as const };

    const { subject, html } = buildEmail(
      data.kind,
      recipient.first_name || recipient.pseudo || "",
      actorName,
      data.preview ?? null,
      actorPhoto?.url ?? null,
      (actor as any)?.primary_photo_blurred === true,
      locale,
    );

    let status = "sent";
    let errorText: string | null = null;
    try {
      const response = await fetch(`${GATEWAY_URL}/emails`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${lovableKey}`,
          "X-Connection-Api-Key": resendKey,
        },
        body: JSON.stringify({
          from: `${SITE_NAME} <noreply@info.nooryaa.com>`,
          to: [recipient.email],
          subject,
          html,
        }),
      });
      if (!response.ok) {
        status = "failed";
        errorText = `[${response.status}] ${await response.text()}`;
        console.error("Resend gateway error", errorText);
      }
    } catch (e: any) {
      status = "failed";
      errorText = e?.message ?? "unknown error";
      console.error("Resend gateway exception", errorText);
    }

    await supabaseAdmin.from("email_notifications").insert({
      user_id: recipient.id,
      kind: data.kind,
      actor_id: context.userId,
      email: recipient.email,
      status,
      error: errorText,
    });

    return { sent: status === "sent", reason: status === "sent" ? ("ok" as const) : ("failed" as const) };
  });

/**
 * Email de bienvenue envoyé à la création du compte.
 * Fonction publique mais protégée : l'email n'est envoyé que si le profil
 * existe (compte réellement créé) et qu'aucun email de bienvenue n'a déjà
 * été envoyé à cette adresse.
 */
export const sendWelcomeEmail = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string; locale?: string }) => {
    const email = String(data?.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Email invalide");
    return { email, locale: data?.locale };
  })
  .handler(async ({ data }) => deliverWelcomeEmail(data));

/** Social sign-in: the recipient is always the authenticated owner, never browser input. */
export const sendOwnWelcomeEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { locale?: string }) => ({ locale: data?.locale }))
  .handler(async ({ data, context }) => {
    const { data: profile, error } = await context.supabase
      .from("profiles")
      .select("email")
      .eq("id", context.userId)
      .maybeSingle();
    if (error) throw error;
    if (!profile?.email) return { sent: false, reason: "no_account" };
    return deliverWelcomeEmail({ email: profile.email, locale: data.locale });
  });

async function deliverWelcomeEmail(data: { email: string; locale?: string }) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id, email, pseudo, first_name, locale")
      .ilike("email", data.email)
      .maybeSingle();
    if (!profile?.email) return { sent: false, reason: "no_account" as const };
    const locale = normalizeLocale(data.locale ?? (profile as any)?.locale);
    const c = copyFor(locale);

    const { data: already, error: historyError } = await supabaseAdmin
      .from("email_notifications")
      .select("id")
      .eq("user_id", profile.id)
      .eq("kind", "welcome")
      .eq("status", "sent")
      .limit(1);
    if (historyError) throw historyError;
    if (already && already.length > 0) return { sent: false, reason: "already_sent" as const };

    const lovableKey = process.env["LOVABLE_API_KEY"];
    const resendKey = process.env["RESEND_API_KEY"];
    if (!lovableKey || !resendKey) return { sent: false, reason: "not_configured" as const };

    const name = escapeHtml(profile.first_name || profile.pseudo || "");
    const html = layout(
      c.welcome.title(SITE_NAME),
      `<p>${c.greeting(name)}</p>${c.welcome.body(SITE_NAME)}`,
      c.welcome.cta,
      `${SITE_URL}/onboarding`,
      locale,
    );

    let status = "sent";
    let errorText: string | null = null;
    try {
      const response = await fetch(`${GATEWAY_URL}/emails`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${lovableKey}`,
          "X-Connection-Api-Key": resendKey,
          "Idempotency-Key": `welcome-${profile.id}`,
        },
        body: JSON.stringify({
          from: `${SITE_NAME} <noreply@info.nooryaa.com>`,
          to: [profile.email],
          subject: c.welcome.subject(SITE_NAME),
          html,
        }),
      });
      if (!response.ok) {
        status = "failed";
        errorText = `[${response.status}] ${await response.text()}`;
        console.error("Resend gateway error (welcome)", errorText);
      }
    } catch (e: any) {
      status = "failed";
      errorText = e?.message ?? "unknown error";
      console.error("Resend gateway exception (welcome)", errorText);
    }

    await supabaseAdmin.from("email_notifications").insert({
      user_id: profile.id,
      kind: "welcome",
      actor_id: null,
      email: profile.email,
      status,
      error: errorText,
    });

    return { sent: status === "sent", reason: status === "sent" ? "ok" : "failed" };
}

/**
 * Envoi manuel du lien de confirmation d'email (signup fallback serveur).
 * Fonction utilitaire appelée depuis d'autres server functions.
 */
export async function sendEmailConfirmation(opts: {
  email: string;
  firstName?: string;
  confirmationUrl: string;
  locale?: string;
}) {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const resendKey = process.env["RESEND_API_KEY"];
  if (!lovableKey || !resendKey) return { sent: false, reason: "not_configured" as const };

  const locale = normalizeLocale(opts.locale);
  const c = copyFor(locale);
  const name = escapeHtml(opts.firstName || "");
  const html = layout(
    c.confirmation.title,
    `<p>${c.greeting(name)}</p>${c.confirmation.body(SITE_NAME)}`,
    c.confirmation.cta,
    opts.confirmationUrl,
    locale,
  );

  let status = "sent";
  let errorText: string | null = null;
  try {
    const response = await fetch(`${GATEWAY_URL}/emails`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${lovableKey}`,
        "X-Connection-Api-Key": resendKey,
      },
      body: JSON.stringify({
        from: `${SITE_NAME} <noreply@info.nooryaa.com>`,
        to: [opts.email],
        subject: c.confirmation.subject(SITE_NAME),
        html,
      }),
    });
    if (!response.ok) {
      status = "failed";
      errorText = `[${response.status}] ${await response.text()}`;
      console.error("Resend gateway error (confirmation)", errorText);
    }
  } catch (e: any) {
    status = "failed";
    errorText = e?.message ?? "unknown error";
    console.error("Resend gateway exception (confirmation)", errorText);
  }

  return { sent: status === "sent", reason: status === "sent" ? ("ok" as const) : ("failed" as const), errorText };
}

/**
 * Confirmation de suspension ou de suppression du compte.
 * Fonction utilitaire serveur appelée depuis account.functions.ts.
 */
export async function sendAccountClosureEmail(opts: {
  email: string;
  firstName?: string | null;
  action: "suspend" | "delete";
  reason?: string | null;
  details?: string | null;
  locale?: string | null;
}) {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const resendKey = process.env["RESEND_API_KEY"];
  if (!lovableKey || !resendKey) return { sent: false, reason: "not_configured" as const };

  const locale = normalizeLocale(opts.locale);
  const c = copyFor(locale);
  const name = escapeHtml(opts.firstName || "");
  const reasonBlock = opts.reason
    ? `<p style="margin-top:12px;">${c.reasonLabel} : <strong>${escapeHtml(opts.reason)}</strong>${
        opts.details ? `<br /><em>« ${escapeHtml(opts.details)} »</em>` : ""
      }</p>`
    : "";

  const isSuspend = opts.action === "suspend";
  const title = isSuspend ? c.suspend.title : c.deleted.title;
  const body = isSuspend
    ? `<p>${c.greeting(name)}</p>${c.suspend.body(SITE_NAME)}${reasonBlock}`
    : `<p>${c.greeting(name)}</p>${c.deleted.body(SITE_NAME)}${reasonBlock}`;

  const html = layout(
    title,
    body,
    isSuspend ? c.suspend.cta : c.deleted.cta(SITE_NAME),
    isSuspend ? `${SITE_URL}/compte/service-client` : SITE_URL,
    locale,
  );

  try {
    const response = await fetch(`${GATEWAY_URL}/emails`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${lovableKey}`,
        "X-Connection-Api-Key": resendKey,
      },
      body: JSON.stringify({
        from: `${SITE_NAME} <noreply@info.nooryaa.com>`,
        to: [opts.email],
        subject: isSuspend ? c.suspend.subject(SITE_NAME) : c.deleted.subject(SITE_NAME),
        html,
      }),
    });
    if (!response.ok) {
      console.error("Resend gateway error (closure)", `[${response.status}] ${await response.text()}`);
      return { sent: false, reason: "failed" as const };
    }
  } catch (e: any) {
    console.error("Resend gateway exception (closure)", e?.message ?? e);
    return { sent: false, reason: "failed" as const };
  }

  return { sent: true, reason: "ok" as const };
}

/**
 * Demande automatique de refaire le selfie de vérification, déclenchée par le
 * contrôle d'identité des photos (photo-identity.functions.ts) quand le badge
 * « vérifié » est retiré suite à l'ajout d'une photo douteuse.
 * Envoie : notification in-app (centre de notifications) + email Resend.
 * Cet envoi est volontairement indépendant des préférences de notification :
 * c'est une information de sécurité du compte, pas une notification sociale.
 */
export async function requestSelfieRedo(opts: {
  userId: string;
  email: string;
  firstName?: string | null;
  reason?: string | null;
}) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { data: localeRow } = await supabaseAdmin.from("profiles").select("locale").eq("id", opts.userId).maybeSingle();
  const locale = normalizeLocale((localeRow as any)?.locale);
  const c = copyFor(locale);

  // Notification in-app (anti-doublon 24 h : une seule demande à la fois).
  try {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data: recent } = await supabaseAdmin
      .from("notifications")
      .select("id")
      .eq("user_id", opts.userId)
      .eq("kind", "system")
      .gte("created_at", since)
      .limit(1);
    if (!recent || recent.length === 0) {
      await supabaseAdmin.from("notifications").insert({
        user_id: opts.userId,
        actor_id: null,
        kind: "system",
        title: c.selfie.inAppTitle,
        body: c.selfie.inAppBody,
        link: "/compte/profil",
      });
    }
  } catch (e) {
    console.error("requestSelfieRedo notification error", e);
  }

  const lovableKey = process.env["LOVABLE_API_KEY"];
  const resendKey = process.env["RESEND_API_KEY"];
  if (!lovableKey || !resendKey) return { sent: false, reason: "not_configured" as const };

  const name = escapeHtml(opts.firstName || "");
  const reasonBlock = opts.reason
    ? `<p style="padding:12px 14px;background:#faf9ff;border-radius:12px;color:#2b1f57;">${escapeHtml(opts.reason)}</p>`
    : "";
  const html = layout(
    c.selfie.title,
    `<p>${c.greeting(name)}</p>${c.selfie.body(SITE_NAME)}${reasonBlock}<p>${c.selfie.inAppBody}</p>`,
    c.selfie.cta,
    `${SITE_URL}/compte/profil`,
    locale,
  );

  let status = "sent";
  let errorText: string | null = null;
  try {
    const response = await fetch(`${GATEWAY_URL}/emails`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${lovableKey}`,
        "X-Connection-Api-Key": resendKey,
      },
      body: JSON.stringify({
        from: `${SITE_NAME} <noreply@info.nooryaa.com>`,
        to: [opts.email],
        subject: c.selfie.subject(SITE_NAME),
        html,
      }),
    });
    if (!response.ok) {
      status = "failed";
      errorText = `[${response.status}] ${await response.text()}`;
      console.error("Resend gateway error (selfie redo)", errorText);
    }
  } catch (e: any) {
    status = "failed";
    errorText = e?.message ?? "unknown error";
    console.error("Resend gateway exception (selfie redo)", errorText);
  }

  try {
    await supabaseAdmin.from("email_notifications").insert({
      user_id: opts.userId,
      kind: "selfie_redo",
      actor_id: null,
      email: opts.email,
      status,
      error: errorText,
    });
  } catch {
    // la journalisation ne doit pas bloquer
  }

  return { sent: status === "sent" };
}


/**
 * Photo de profil retirée par un membre validé : le compte repasse en non
 * validé (déclencheur base sur photos). Prévient le membre une seule fois par
 * retrait (notification in-app + email). Indépendant des préférences de
 * notification : c'est une information sur l'accès au compte.
 */
export async function sendPhotoRemovedNotice(opts: { userId: string }) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("id, email, first_name, pseudo, locale, photo_removed_at")
    .eq("id", opts.userId)
    .maybeSingle();
  if (!profile?.photo_removed_at) return { sent: false, reason: "not_removed" as const };
  const { count } = await supabaseAdmin.from("photos").select("id", { count: "exact", head: true }).eq("user_id", opts.userId);
  if ((count ?? 0) > 0) return { sent: false, reason: "has_photo" as const };

  const { data: already } = await supabaseAdmin
    .from("email_notifications")
    .select("id")
    .eq("user_id", opts.userId)
    .eq("kind", "photo_removed")
    .gte("created_at", profile.photo_removed_at)
    .limit(1);
  if (already && already.length > 0) return { sent: false, reason: "already_sent" as const };

  const locale = normalizeLocale(profile.locale);
  const c = copyFor(locale);
  try {
    await supabaseAdmin.from("notifications").insert({
      user_id: opts.userId,
      actor_id: null,
      kind: "system",
      title: c.photoRemoved.inAppTitle,
      body: c.photoRemoved.inAppBody,
      link: "/onboarding",
    });
  } catch (e) {
    console.error("photo removed notification error", e);
  }

  const lovableKey = process.env["LOVABLE_API_KEY"];
  const resendKey = process.env["RESEND_API_KEY"];
  if (!lovableKey || !resendKey || !profile.email) return { sent: false, reason: "not_configured" as const };

  const name = escapeHtml(profile.first_name || profile.pseudo || "");
  const html = layout(
    c.photoRemoved.title,
    `<p>${c.greeting(name)}</p>${c.photoRemoved.body(SITE_NAME)}`,
    c.photoRemoved.cta,
    `${SITE_URL}/onboarding`,
    locale,
  );

  let status = "sent";
  let errorText: string | null = null;
  try {
    const response = await fetch(`${GATEWAY_URL}/emails`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${lovableKey}`,
        "X-Connection-Api-Key": resendKey,
        "Idempotency-Key": `photo-removed-${opts.userId}-${new Date(profile.photo_removed_at).getTime()}`,
      },
      body: JSON.stringify({
        from: `${SITE_NAME} <noreply@info.nooryaa.com>`,
        to: [profile.email],
        subject: c.photoRemoved.subject(SITE_NAME),
        html,
      }),
    });
    if (!response.ok) {
      status = "failed";
      errorText = `[${response.status}] ${await response.text()}`;
      console.error("Resend gateway error (photo removed)", errorText);
    }
  } catch (e: any) {
    status = "failed";
    errorText = e?.message ?? "unknown error";
  }

  try {
    await supabaseAdmin.from("email_notifications").insert({
      user_id: opts.userId,
      kind: "photo_removed",
      actor_id: null,
      email: profile.email,
      status,
      error: errorText,
    });
  } catch {
    // la journalisation ne doit pas bloquer
  }
  return { sent: status === "sent" };
}

/** Appelé par le membre après avoir retiré sa dernière photo ; le destinataire vient de la session. */
export const notifyOwnPhotoRemoved = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => sendPhotoRemovedNotice({ userId: context.userId }));

/**
 * Mot de passe oublié : génère un lien de réinitialisation sécurisé
 * et l'envoie avec le template email Nooryaa (Resend).
 * Réponse volontairement neutre : on n'indique jamais si l'email existe.
 */
export const sendPasswordReset = createServerFn({ method: "POST" })
  .inputValidator((data: { email: string; origin?: string; locale?: string }) => {
    const email = String(data?.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Email invalide");
    const origin = typeof data?.origin === "string" && /^https?:\/\//.test(data.origin) ? data.origin : undefined;
    const locale = typeof data?.locale === "string" ? normalizeLocale(data.locale) : undefined;
    return { email, origin, locale };
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const base = data.origin ?? SITE_URL;

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id, email, pseudo, first_name, locale")
      .ilike("email", data.email)
      .maybeSingle();
    if (!profile?.email) return { sent: true };
    const locale = normalizeLocale(data.locale ?? (profile as any)?.locale);
    const c = copyFor(locale);

    const { data: link, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
      type: "recovery",
      email: profile.email,
      options: { redirectTo: `${base}/reinitialiser-mot-de-passe` },
    });
    if (linkError || !link?.properties?.action_link) {
      console.error("generateLink recovery error", linkError?.message);
      return { sent: true };
    }

    const lovableKey = process.env["LOVABLE_API_KEY"];
    const resendKey = process.env["RESEND_API_KEY"];
    if (!lovableKey || !resendKey) return { sent: true };

    const name = escapeHtml(profile.first_name || profile.pseudo || "");
    const html = layout(
      c.reset.title,
      `<p>${c.greeting(name)}</p>${c.reset.body(SITE_NAME)}`,
      c.reset.cta,
      link.properties.action_link,
      locale,
    );

    let status = "sent";
    let errorText: string | null = null;
    try {
      const response = await fetch(`${GATEWAY_URL}/emails`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${lovableKey}`,
          "X-Connection-Api-Key": resendKey,
        },
        body: JSON.stringify({
          from: `${SITE_NAME} <noreply@info.nooryaa.com>`,
          to: [profile.email],
          subject: c.reset.subject(SITE_NAME),
          html,
        }),
      });
      if (!response.ok) {
        status = "failed";
        errorText = `[${response.status}] ${await response.text()}`;
        console.error("Resend gateway error (reset)", errorText);
      }
    } catch (e: any) {
      status = "failed";
      errorText = e?.message ?? "unknown error";
      console.error("Resend gateway exception (reset)", errorText);
    }

    await supabaseAdmin.from("email_notifications").insert({
      user_id: profile.id,
      kind: "password_reset",
      actor_id: null,
      email: profile.email,
      status,
      error: errorText,
    });

    return { sent: true };
  });
