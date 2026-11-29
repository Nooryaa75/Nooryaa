import { UnveiledPhotoManager } from "@/components/UnveiledPhoto";
import { PhoneInput, isValidPhone } from "@/components/PhoneInput";
import { YesNoRadio } from "@/components/YesNoRadio";
import { ChoiceRadio } from "@/components/ChoiceRadio";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { OBJECTIVES, COUNTRIES, CITIES, isAdult } from "@/lib/profile";
import { EyeOff } from "lucide-react";
import { PhotoManager } from "@/components/PhotoManager";
import { SelfieVerification } from "@/components/SelfieVerification";
import { CityAutocomplete } from "@/components/CityAutocomplete";
import { OriginsPicker } from "@/components/OriginsPicker";
import { frenchError } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";
import { OpenInAppButton } from "@/components/OpenInAppButton";
import { BirthdateCalendar } from "@/components/BirthdateCalendar";
import { registrationChecks } from "@/lib/registration-requirements";
import { loadPresignup, clearPresignup, hasPresignup, presignupProfilePatch } from "@/lib/presignup";
import { wantsChildrenChoice } from "@/lib/wants-children";
import { pseudoValid, PSEUDO_TOO_SHORT } from "@/lib/pseudo";


export const Route = createFileRoute("/_authenticated/onboarding")({
  head: () => ({ meta: [
    { title: "Compléter mon profil — Nooryaa" },
    { name: "description", content: "Créez votre profil Nooryaa avec les informations essentielles et une vérification confidentielle de votre identité." },
    { property: "og:title", content: "Compléter mon profil — Nooryaa" },
    { property: "og:description", content: "Renseignez les informations essentielles pour rejoindre Nooryaa et complétez les autres détails plus tard." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: Onboarding,
});

function Onboarding() {
  const navigate = useNavigate();
  const ctx = Route.useRouteContext();
  const { t } = useI18n();
  const [lockedPhone, setLockedPhone] = useState(false);
  const [form, setForm] = useState({
    pseudo: "",
    gender: "" as "homme" | "femme" | "",
    birthdate: "",
    phone: "",
    city: "",
    country: "",
    grew_up: "",
    countries_origin: [] as string[],
    marital_status: "" as "celibataire" | "divorce" | "veuf" | "",
    height_cm: "",
    has_children: null as boolean | null,
    children_count: "",
    wants_children: "" as string,
    activities: "",
    salat_quotidienne: null as boolean | null,
    ramadan: null as boolean | null,
    hadj: null as boolean | null,
    omra: null as boolean | null,
    porte_voile: null as boolean | null,
    objective: "",
    bio: "",
    photo_verified: false,
  });
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [pseudoError, setPseudoError] = useState<string | null>(null);
  // Le champ pseudo reste visible dès que le pseudo enregistré ne respecte pas la règle.
  const [askPseudo, setAskPseudo] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [extraError, setExtraError] = useState<string | null>(null);
  const errorBoxRef = useRef<HTMLDivElement | null>(null);
  // 20h00 à Paris ce soir (UTC+2 en septembre) = 18h00 UTC
  const SELFIE_REQUIRED_AFTER = useMemo(() => new Date("2026-09-04T18:00:00.000Z"), []);
  const selfieRequired = new Date() >= SELFIE_REQUIRED_AFTER;

  const STEPS = ["Votre situation", "Votre pratique religieuse", "Votre objectif et votre présentation", "Vos photos et la vérification"];
  const [step, setStep] = useState(0);
  // Membre déjà validé revenu ici (ex. photo retirée) : il garde son pseudo et son statut d'inscrit.
  const [wasOnboarded, setWasOnboarded] = useState(false);
  const [storedPseudo, setStoredPseudo] = useState("");
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [photoRejected, setPhotoRejected] = useState(false);

  function checks(): [number, string, boolean][] {
    return [
      [0, t("Téléphone (numéro valide)"), isValidPhone(form.phone)],
      ...registrationChecks({
        ...form,
        wants_children_answer: form.wants_children,
        onboarded: wasOnboarded && form.pseudo.trim() === storedPseudo,
      })
        .map(([s, label, ok]) => [s, t(label), ok] as [number, string, boolean]),
    ];
  }
  function computeMissing(upTo = 3): string[] {
    return checks().filter(([s, , ok]) => s <= upTo && !ok).map(([, l]) => l);
  }
  const missingFields = attempted ? computeMissing(step) : [];
  // « Suivant » reste inactif tant que la page courante n'est pas entièrement renseignée.
  const stepComplete = ready && computeMissing(step).length === 0;

  function scrollTop() {
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function goNext() {
    if (!ready || loading) return;
    setAttempted(true);
    if (step === 0 && !(await checkPseudo(form.pseudo))) { scrollTop(); return; }
    if (step === 0 && form.birthdate && !isAdult(form.birthdate)) {
      toast.error("Vous devez avoir au moins 18 ans pour vous inscrire."); return;
    }
    if (computeMissing(step).length > 0) { scrollTop(); return; }
    if (!(await saveProgress(false))) return;
    setAttempted(false);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
    scrollTop();
  }
  function goBack() {
    setAttempted(false);
    setExtraError(null);
    setStep((s) => Math.max(s - 1, 0));
    scrollTop();
  }

  useEffect(() => {
    // Réponses de l'inscription guidée (avant création du compte), lues une seule fois.
    const pre = loadPresignup();
    supabase.from("profiles").select("*").eq("id", ctx.userId).maybeSingle().then(async ({ data }) => {
      // Aucune réponse guidée nulle part (ex. compte Google/Apple créé depuis la page
      // de connexion) : on fait d'abord les questions une par une.
      if (!(data as any)?.gender && !(data as any)?.birthdate && !hasPresignup(pre)) {
        navigate({ to: "/inscription", replace: true });
        return;
      }
      // Enregistre tout de suite les réponses guidées dans la fiche pour ne jamais les perdre.
      if (hasPresignup(pre)) {
        const patch = presignupProfilePatch(pre, data as any);
        if (patch.pseudo) {
          const { data: taken } = await supabase
            .from("profiles").select("id").eq("pseudo", patch.pseudo).neq("id", ctx.userId).maybeSingle();
          if (taken) delete patch.pseudo;
        }
        if (patch.birthdate && !isAdult(patch.birthdate)) delete patch.birthdate;
        if (Object.keys(patch).length > 0) {
          const { error } = await supabase.from("profiles").update(patch as any).eq("id", ctx.userId);
          if (!error) clearPresignup();
        } else {
          clearPresignup();
        }
      }
      if (data && isValidPhone((data as any).phone)) setLockedPhone(true);
      setForm((f) => {
        const origins =
          Array.isArray((data as any)?.countries_origin) && (data as any).countries_origin.length > 0
            ? (data as any).countries_origin as string[]
            : (data as any)?.country_origin
              ? [(data as any).country_origin as string]
              : pre.origins && pre.origins.length > 0
                ? pre.origins
                : f.countries_origin;
        if (!data && !pre.pseudo) return f;
        return {
          ...f,
          pseudo:
            data?.pseudo && !data.pseudo.startsWith("user_")
              ? data.pseudo
              : pre.pseudo || f.pseudo,
          // Pré-remplissage avec les infos déjà connues (inscription) — on ignore un numéro invalide
          phone: isValidPhone((data as any)?.phone) ? (data as any).phone : f.phone,
          gender: ((data as any)?.gender as any) || pre.gender || f.gender,
          birthdate: (data as any)?.birthdate || pre.birthdate || f.birthdate,
          city: (data as any)?.city || pre.city || f.city,
          country: (data as any)?.country || pre.country || f.country,
          grew_up: data?.grew_up || pre.grewUp || f.grew_up,
          countries_origin: origins,
          marital_status: data?.marital_status || f.marital_status,
          has_children: (data as any)?.has_children ?? f.has_children,
          children_count: (data as any)?.children_count ? String((data as any).children_count) : f.children_count,
          wants_children:
            wantsChildrenChoice((data as any)?.wants_children_answer ?? (data as any)?.wants_children) || f.wants_children,
          height_cm: (data as any)?.height_cm ? String((data as any).height_cm) : f.height_cm,
          salat_quotidienne: (data as any)?.salat_quotidienne ?? f.salat_quotidienne,
          ramadan: (data as any)?.ramadan ?? f.ramadan,
          hadj: (data as any)?.hadj ?? f.hadj,
          omra: (data as any)?.omra ?? f.omra,
          porte_voile: (data as any)?.porte_voile ?? f.porte_voile,
          activities: data?.activities || f.activities,
          objective: data?.objective || f.objective,
          bio: data?.bio || f.bio,
          photo_verified: !!(data as any)?.photo_verified,
          ...((data as any)?.latitude != null
            ? { latitude: (data as any).latitude, longitude: (data as any).longitude }
            : pre.latitude != null
              ? { latitude: pre.latitude, longitude: pre.longitude }
              : {}),
        };
      });
      const already = (data as any)?.onboarded === true;
      setWasOnboarded(already);
      setStoredPseudo(String((data as any)?.pseudo ?? "").trim());
      setPhotoRemoved(!!(data as any)?.photo_removed_at);
      setPhotoRejected(!!(data as any)?.photo_removed_at && (data as any)?.photo_verification_status === "photo_rejected");
      // Fiche déjà remplie : on ouvre directement la page des photos et du selfie.
      if (already && isValidPhone((data as any)?.phone) &&
          registrationChecks(data as any).every(([s, , ok]) => s > 2 || ok)) setStep(3);
      setReady(true);
    });
  }, [ctx.userId, navigate]);

  useEffect(() => {
    if (ready && !pseudoValid(form.pseudo) && !(wasOnboarded && form.pseudo.trim() === storedPseudo)) setAskPseudo(true);
    // Seulement au chargement : on ne masque pas le champ pendant la saisie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  async function checkPseudo(p: string) {
    if (!p.trim()) {
      setPseudoError("Pseudo requis");
      return false;
    }
    if (!pseudoValid(p) && !(wasOnboarded && p.trim() === storedPseudo)) {
      setAskPseudo(true);
      setPseudoError(t(PSEUDO_TOO_SHORT));
      return false;
    }
    const { data } = await supabase.from("profiles").select("id").eq("pseudo", p).neq("id", ctx.userId).maybeSingle();
    if (data) { setPseudoError("Ce pseudo est déjà pris"); return false; }
    setPseudoError(null);
    return true;
  }

  async function saveProgress(complete: boolean) {
    setLoading(true);
    const { error } = await supabase.from("profiles").update(profilePayload(complete) as any).eq("id", ctx.userId);
    setLoading(false);
    if (error) { toast.error(frenchError(error, "L'enregistrement a échoué.")); return false; }
    return true;
  }

  function profilePayload(complete: boolean) {
    return {
      pseudo: form.pseudo.trim(), gender: form.gender,
      looking_for: form.gender === "homme" ? "femme" : "homme",
      birthdate: form.birthdate, phone: form.phone || null,
      city: form.city || null, country: form.country || null, grew_up: form.grew_up || null,
      latitude: (form as any).latitude ?? null, longitude: (form as any).longitude ?? null,
      country_origin: form.countries_origin[0] || null,
      countries_origin: form.countries_origin.length ? form.countries_origin : null,
      marital_status: form.marital_status || null, height_cm: form.height_cm ? Number(form.height_cm) : null,
      has_children: form.has_children, children_count: form.has_children ? Number(form.children_count) || null : null,
      wants_children_answer: wantsChildrenChoice(form.wants_children) || null,
      salat_quotidienne: form.salat_quotidienne, ramadan: form.ramadan, hadj: form.hadj, omra: form.omra,
      porte_voile: form.gender === "femme" ? form.porte_voile : null,
      objective: form.objective || null, bio: form.bio || null, onboarded: complete || wasOnboarded,
    };
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || loading) return;
    if (step < STEPS.length - 1) { await goNext(); return; }
    setAttempted(true);
    if (!(await checkPseudo(form.pseudo))) { setStep(0); scrollTop(); return; }
    const failing = checks().find(([, , ok]) => !ok);
    if (failing) { setStep(failing[0]); scrollTop(); return; }
    if (!isAdult(form.birthdate)) {
      toast.error("Vous devez avoir au moins 18 ans pour vous inscrire."); return;
    }
    setExtraError(null);
    if (selfieRequired && !form.photo_verified) {
      // La vérification a pu aboutir après le chargement du formulaire : on relit l'état réel.
      const { data: fresh } = await supabase
        .from("profiles").select("photo_verified, photo_verification_status").eq("id", ctx.userId).maybeSingle();
      // « pending » = selfie reçu mais vérification impossible (panne) : contrôle admin, inscription non bloquée.
      if (!(fresh as any)?.photo_verified && (fresh as any)?.photo_verification_status !== "pending") {
        setExtraError("Vérification par selfie obligatoire");
        errorBoxRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      setForm((f) => ({ ...f, photo_verified: true }));
    }
    const { count: photoCount } = await supabase.from("photos").select("*", { count: "exact", head: true }).eq("user_id", ctx.userId);
    if (!photoCount || photoCount === 0) {
      setExtraError("Photo de profil (au moins une)");
      errorBoxRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (!(await saveProgress(true))) return;
    toast.success("Profil créé !");
    navigate({ to: "/browse" });
  }

  return (
    <div className="max-w-2xl mx-auto bg-card rounded-2xl p-6 md:p-8 shadow-[var(--shadow-card)] border border-border/60">
      <h1 className="text-3xl font-serif text-primary mb-1">Votre profil Nooryaa</h1>
      <p className="text-muted-foreground text-sm mb-2">{t("Les champs marqués * sont obligatoires pour finaliser votre profil.")}</p>
      <p className="text-muted-foreground text-sm mb-6">{t("Encore quelques questions par thème pour compléter votre profil.")}</p>
      <OpenInAppButton />
      {photoRemoved && (
        <div className="mb-5 rounded-xl border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive" role="alert">
          <p className="font-semibold">{t("Photo de profil obligatoire")}</p>
          <p className="mt-1">{photoRejected
            ? t("Notre équipe a retiré une de vos photos : les photos torse nu ne sont pas autorisées sur Nooryaa. Votre compte n'est plus validé. Ajoutez une nouvelle photo de vous habillé(e), dans le respect des règles de pudeur, puis refaites le selfie de vérification. Sans nouvelle photo conforme, votre compte sera supprimé.")
            : t("Vous avez retiré votre photo de profil. La photo est obligatoire : votre compte n'est plus validé. Ajoutez une vraie photo de vous puis refaites le selfie de vérification pour retrouver l'accès.")}</p>
        </div>
      )}
      <h2 className="text-lg font-serif text-primary mb-4">{t(STEPS[step])}</h2>
      {(missingFields.length > 0 || extraError || (attempted && pseudoError && step === 0)) && (
        <div ref={errorBoxRef} className="mb-5 rounded-xl border border-destructive/50 bg-destructive/10 p-4" role="alert">
          <p className="font-semibold text-destructive text-sm">{t("Champs obligatoires à compléter :")}</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-destructive space-y-0.5">
            {pseudoError && attempted && step === 0 && <li>{t("Pseudo :")} {pseudoError}</li>}
            {missingFields.map((m) => <li key={m}>{m}</li>)}
            {extraError && missingFields.length === 0 && <li>{extraError}</li>}
          </ul>
        </div>
      )}
      <form onSubmit={submit} className="space-y-5">
        {step === 0 && (<div key="s0" className="space-y-5 animate-in fade-in slide-in-from-right-4 duration-300">
        {(askPseudo || !form.pseudo.trim() || pseudoError) && (
        <div>
          <Label htmlFor="pseudo">Pseudo *</Label>
          <p className="text-xs text-muted-foreground mb-1">{t(PSEUDO_TOO_SHORT)}</p>
          <Input id="pseudo" value={form.pseudo} onChange={(e) => setForm({ ...form, pseudo: e.target.value })} onBlur={(e) => checkPseudo(e.target.value)} placeholder="amina_92" />
          {pseudoError && <p className="text-xs text-destructive mt-1">{pseudoError}</p>}
        </div>
        )}
        {lockedPhone ? (
          <p className="text-[11px] text-muted-foreground">{t("Téléphone repris de votre inscription — il garantit un seul compte par personne.")}</p>
        ) : (
          <div>
            <Label htmlFor="phone">Téléphone *</Label>
            <PhoneInput id="phone" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} />
            <p className="text-[11px] text-muted-foreground mt-1">{t("Il garantit un seul compte par personne.")}</p>
          </div>
        )}
        {!form.gender && (
        <div>
          <Label>Je suis *</Label>
          <Select value={form.gender || undefined} onValueChange={(v: any) => setForm({ ...form, gender: v })}>
            <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="homme">Un homme</SelectItem>
              <SelectItem value="femme">Une femme</SelectItem>
            </SelectContent>
          </Select>
          {form.gender && (
            <p className="text-[11px] text-muted-foreground mt-1">
              Vous verrez uniquement des profils {form.gender === "homme" ? "femmes" : "hommes"}.
            </p>
          )}
        </div>
        )}
        {!form.birthdate && (
        <div>
          <Label htmlFor="birthdate">Date de naissance *</Label>
          <BirthdateCalendar id="birthdate" value={form.birthdate} onChange={(birthdate) => setForm({ ...form, birthdate })} />
          <p className="text-[11px] text-muted-foreground mt-1">Inscription réservée aux 18 ans et plus.</p>
        </div>
        )}
        <div>
          <Label>Situation *</Label>
          <Select value={form.marital_status || undefined} onValueChange={(v: any) => setForm({ ...form, marital_status: v })}>
            <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="celibataire">Célibataire</SelectItem>
              <SelectItem value="divorce">Divorcé·e</SelectItem>
              <SelectItem value="veuf">Veuf·ve</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor="height_cm">Taille (en cm) *</Label>
          <Input id="height_cm" type="number" inputMode="numeric" min={120} max={230} value={form.height_cm} onChange={(e) => setForm({ ...form, height_cm: e.target.value.replace(/\D/g, "").slice(0, 3) })} placeholder="175" />
        </div>
        <div className="space-y-2">
          <YesNoRadio name="has_children" label="Avez-vous des enfants ? *" value={form.has_children} onChange={(v) => setForm({ ...form, has_children: v, children_count: v ? form.children_count : "" })} />
          {form.has_children === true && (
            <div>
              <Label htmlFor="children_count">Combien d'enfants ? *</Label>
              <Input id="children_count" type="number" inputMode="numeric" min={1} max={20} value={form.children_count} onChange={(e) => setForm({ ...form, children_count: e.target.value.replace(/\D/g, "").slice(0, 2) })} placeholder="1" />
            </div>
          )}
          <ChoiceRadio
            name="wants_children"
            label="Voulez-vous des enfants ? *"
            value={form.wants_children}
            onChange={(v) => setForm({ ...form, wants_children: v })}
            options={[
              { value: "oui", label: "Oui" },
              { value: "non", label: "Non" },
              { value: "je_ne_sais_pas", label: "Je ne sais pas" },
            ]}
          />
        </div>
        {(!form.city || !form.country) && (
        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <Label>Ville de résidence *</Label>
            <CityAutocomplete
              value={form.city}
              onChange={(v) => setForm({ ...form, city: v })}
              onCoords={(c) => setForm((f: any) => ({ ...f, latitude: c?.latitude ?? null, longitude: c?.longitude ?? null }))}
              suggestions={CITIES}
              placeholder="Commencez à taper votre ville..."
            />
          </div>
          <div>
            <Label>Pays de résidence *</Label>
            <Select value={form.country} onValueChange={(v) => setForm({ ...form, country: v })}>
              <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
              <SelectContent>
                {COUNTRIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        )}
        {form.countries_origin.length === 0 && (
        <div>
          <Label>Pays d'origine *</Label>
          <p className="text-[11px] text-muted-foreground mb-2">{t("Vous pouvez choisir jusqu'à 3 pays d'origine.")}</p>
          <OriginsPicker
            value={form.countries_origin}
            onChange={(countries_origin) => setForm({ ...form, countries_origin })}
          />
        </div>
        )}
        {!form.grew_up && (
          <div>
            <Label htmlFor="grew_up">{t("Où as-tu grandi ?")} *</Label>
            <Select value={form.grew_up} onValueChange={(grew_up) => setForm({ ...form, grew_up })}>
              <SelectTrigger id="grew_up"><SelectValue placeholder={t("Choisir")} /></SelectTrigger>
              <SelectContent>{COUNTRIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        </div>)}
        {step === 1 && (<div key="s1" className="space-y-5 animate-in fade-in slide-in-from-right-4 duration-300">
        <div className="pt-2">
          <p className="text-sm text-muted-foreground mb-3">{t("Merci de répondre à chaque question. Il n'y a pas de bonne ou de mauvaise réponse : elles aident simplement à de belles rencontres.")}</p>
          <div className="space-y-2">
            <YesNoRadio name="salat" label="Salat quotidienne *" value={form.salat_quotidienne} onChange={(v) => setForm({ ...form, salat_quotidienne: v })} />
            <YesNoRadio name="ramadan" label="Ramadan *" value={form.ramadan} onChange={(v) => setForm({ ...form, ramadan: v })} />
            <YesNoRadio name="hadj" label="Avez-vous fait le Hadj ? *" value={form.hadj} onChange={(v) => setForm({ ...form, hadj: v })} />
            <YesNoRadio name="omra" label="Avez-vous fait la Omra ? *" value={form.omra} onChange={(v) => setForm({ ...form, omra: v })} />
            {form.gender === "femme" && (
              <YesNoRadio name="voile" label="Portez-vous le voile ? *" value={form.porte_voile} onChange={(v) => setForm({ ...form, porte_voile: v })} />
            )}
          </div>
        </div>
        </div>)}
        {step === 2 && (<div key="s2" className="space-y-5 animate-in fade-in slide-in-from-right-4 duration-300">
        <div>
          <Label>Mon objectif sur Nooryaa *</Label>
          <Select value={form.objective} onValueChange={(v) => setForm({ ...form, objective: v })}>
            <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
            <SelectContent>
              {OBJECTIVES.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor="bio">À propos de vous et de votre objectif *</Label>
          <Textarea id="bio" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} rows={5} maxLength={500} placeholder="Présentez-vous et expliquez ce que vous recherchez..." />
          <div className="mt-1 flex items-center justify-between text-xs">
            {form.bio.length < 30 ? (
              <span className="font-medium text-destructive">Encore {30 - form.bio.length} caractère{30 - form.bio.length > 1 ? "s" : ""} minimum</span>
            ) : (
              <span className="font-medium text-emerald-600">Minimum atteint ✓</span>
            )}
            <span className={form.bio.length >= 450 ? "font-medium text-destructive" : "text-muted-foreground"}>{form.bio.length}/500</span>
          </div>
        </div>
        </div>)}
        {step === 3 && (<div key="s3" className="space-y-5 animate-in fade-in slide-in-from-right-4 duration-300">
        <div className="space-y-2 rounded-xl border border-border/60 p-4">
          <Label>Photos de profil *</Label>
          <div className="flex items-start gap-2 bg-secondary/40 p-3 rounded-lg">
            <EyeOff className="h-5 w-5 shrink-0 text-primary" />
            <div className="text-sm">
              <p className="font-medium text-primary">{t("Votre photo, votre choix")}</p>
              <p className="text-muted-foreground">{t("Vous pouvez flouter vos photos en cochant « Flouter cette photo ». Les autres membres ne les verront pas en clair ; vous seul·e décidez de retirer le floutage.")}</p>
            </div>
          </div>
          <PhotoManager userId={ctx.userId} />
          {form.gender === "femme" && form.porte_voile === true && <UnveiledPhotoManager userId={ctx.userId} />}
        </div>
        <SelfieVerification
          userId={ctx.userId}
          onVerified={() => setForm((f) => ({ ...f, photo_verified: true }))}
        />
        <p className="text-xs text-muted-foreground">
          {selfieRequired && !form.photo_verified
            ? t("La vérification par selfie est obligatoire pour finaliser votre profil.")
            : form.photo_verified
              ? t("Votre photo est vérifiée ✅")
              : t("Vérification par selfie (facultative) : elle ajoute un badge vérifié à votre profil.")}
        </p>
        </div>)}
        <div className="flex gap-3 pt-2">
          {step > 0 && (
            <Button type="button" variant="outline" size="lg" className="flex-1 rounded-full" onClick={goBack}>
              {t("Retour")}
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button type="button" disabled={!ready || loading || !stepComplete} size="lg" className="flex-1 rounded-full" onClick={goNext}>
              {t("Suivant")}
            </Button>
          ) : (
            <Button type="submit" disabled={!ready || loading} size="lg" className="flex-1 rounded-full">
              {loading ? "Enregistrement..." : t("Terminer mon profil")}
            </Button>
          )}
        </div>
        <div className="pt-1">
          <div className="flex justify-between text-xs text-muted-foreground mb-1.5">
            <span>{t(STEPS[step])}</span>
            <span>{step + 1} / {STEPS.length}</span>
          </div>
          <div className="h-2 w-full rounded-full bg-secondary overflow-hidden" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1}>
            <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
          </div>
        </div>
      </form>
    </div>
  );
}
