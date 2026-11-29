import { useI18n } from "@/lib/i18n";
import { isImperial } from "@/lib/units";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Globe, MapPin } from "lucide-react";
import { MAX_SEARCH_RADIUS_KM } from "@/lib/discovery";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PersonalityPicker } from "@/components/PersonalityPicker";
import { ActivitiesPicker } from "@/components/ActivitiesPicker";
import { BODY_TYPES, COUNTRIES, EDUCATION_LEVELS, OBJECTIVES, PROFESSIONS } from "@/lib/profile";

export type Preferences = Record<string, any>;

const ANY = "indifferent";

function TriState({ label, value, onChange }: { label: string; value: any; onChange: (v: any) => void }) {
  const v = value === true ? "true" : value === false ? "false" : ANY;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2">
      <Label className="text-sm font-normal">{label}</Label>
      <Select value={v} onValueChange={(x) => onChange(x === ANY ? null : x === "true")}>
        <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Indifférent</SelectItem>
          <SelectItem value="true">Oui</SelectItem>
          <SelectItem value="false">Non</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

function OptionalSelect({
  label, value, onChange, options,
}: { label: string; value: any; onChange: (v: string | null) => void; options: readonly string[] }) {
  return (
    <div>
      <Label>{label}</Label>
      <Select value={value ?? ANY} onValueChange={(v) => onChange(v === ANY ? null : v)}>
        <SelectTrigger><SelectValue placeholder="Indifférent" /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Indifférent</SelectItem>
          {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

export function SearchPreferences({
  value,
  onChange,
  gender,
}: {
  value: Preferences | null | undefined;
  onChange: (p: Preferences) => void;
  gender?: "homme" | "femme" | string | null;
}) {
  const p: Preferences = value ?? {};
  const set = (k: string, v: any) => onChange({ ...p, [k]: v });
  const isWoman = gender === "femme";

  const { locale, t } = useI18n();
  const imperial = isImperial(locale);
  const toDistance = (km: number | null | undefined) => (km == null ? "" : imperial ? Math.round(km * 0.621371) : km);
  const fromDistance = (v: number) => (imperial ? Math.round(v / 0.621371) : v);
  const toHeight = (cm: number | null | undefined) => (cm == null ? "" : imperial ? Math.round(cm / 2.54) : cm);
  const fromHeight = (v: number) => (imperial ? Math.round(v * 2.54) : v);

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Facultatif — ces critères ne sont pas obligatoires pour valider votre fiche.
      </p>
      <Accordion type="multiple" className="w-full">
        <AccordionItem value="base">
          <AccordionTrigger>Âge et localisation</AccordionTrigger>
          <AccordionContent>
            <div className="grid md:grid-cols-2 gap-4 pt-1">
              <div>
                <Label>Âge minimum</Label>
                <Input type="number" min={18} max={90} value={p.age_min ?? ""} onChange={(e) => set("age_min", e.target.value ? Number(e.target.value) : null)} />
              </div>
              <div>
                <Label>Âge maximum</Label>
                <Input type="number" min={18} max={90} value={p.age_max ?? ""} onChange={(e) => set("age_max", e.target.value ? Number(e.target.value) : null)} />
              </div>
              <div>
                <Label>{imperial ? "Distance maximale (miles)" : "Distance maximale (km)"}</Label>
                <div className="grid grid-cols-2 gap-2 my-2" role="group" aria-label={t("Localisation")}>
                  <Button type="button" variant={p.distance_km == null ? "default" : "outline"} aria-pressed={p.distance_km == null} onClick={() => set("distance_km", null)}>
                    <Globe className="h-4 w-4 shrink-0" /><span data-no-translate>{t("Monde entier")}</span>
                  </Button>
                  <Button type="button" variant={p.distance_km != null ? "default" : "outline"} aria-pressed={p.distance_km != null} onClick={() => set("distance_km", p.distance_km ?? 50)}>
                    <MapPin className="h-4 w-4 shrink-0" /><span data-no-translate>{t("Autour de moi")}</span>
                  </Button>
                </div>
                {p.distance_km != null && <Input type="number" min={1} max={toDistance(MAX_SEARCH_RADIUS_KM)} value={toDistance(p.distance_km)} onChange={(e) => set("distance_km", e.target.value ? fromDistance(Number(e.target.value)) : null)} placeholder="Indifférent" />}
              </div>
              <div>
                <Label>{imperial ? "Taille minimum (in)" : "Taille minimum (cm)"}</Label>
                <Input type="number" min={imperial ? 47 : 120} max={imperial ? 91 : 230} value={toHeight(p.height_min)} onChange={(e) => set("height_min", e.target.value ? fromHeight(Number(e.target.value)) : null)} placeholder="Indifférent" />
              </div>
              <div>
                <Label>{imperial ? "Taille maximum (in)" : "Taille maximum (cm)"}</Label>
                <Input type="number" min={imperial ? 47 : 120} max={imperial ? 91 : 230} value={toHeight(p.height_max)} onChange={(e) => set("height_max", e.target.value ? fromHeight(Number(e.target.value)) : null)} placeholder="Indifférent" />
              </div>
              <OptionalSelect label="Corpulence" value={p.body_type} onChange={(v) => set("body_type", v)} options={BODY_TYPES} />
              <OptionalSelect label="Pays de résidence" value={p.country} onChange={(v) => set("country", v)} options={COUNTRIES} />
              <OptionalSelect label="Pays d'origine" value={p.country_origin} onChange={(v) => set("country_origin", v)} options={COUNTRIES} />
            </div>
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="situation">
          <AccordionTrigger>Situation et famille</AccordionTrigger>
          <AccordionContent>
            <div className="grid md:grid-cols-2 gap-4 pt-1">
              <OptionalSelect label="Situation" value={p.marital_status} onChange={(v) => set("marital_status", v)} options={["Célibataire", "Divorcé·e", "Veuf·ve"]} />
              <div className="md:col-span-2 space-y-2">
                <TriState label="A des enfants" value={p.has_children} onChange={(v) => set("has_children", v)} />
                <TriState label="Souhaite avoir des enfants" value={p.wants_children} onChange={(v) => set("wants_children", v)} />
              </div>
            </div>
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="pratique">
          <AccordionTrigger>Pratique religieuse</AccordionTrigger>
          <AccordionContent>
            <div className="space-y-2 pt-1">
              <TriState label="Salat quotidienne" value={p.salat_quotidienne} onChange={(v) => set("salat_quotidienne", v)} />
              <TriState label="Ramadan" value={p.ramadan} onChange={(v) => set("ramadan", v)} />
              <TriState label="A fait le Hadj" value={p.hadj} onChange={(v) => set("hadj", v)} />
              <TriState label="A fait la Omra" value={p.omra} onChange={(v) => set("omra", v)} />
              {!isWoman && (
                <TriState label="Porte le voile" value={p.porte_voile} onChange={(v) => set("porte_voile", v)} />
              )}
            </div>
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="parcours">
          <AccordionTrigger>Parcours et objectif</AccordionTrigger>
          <AccordionContent>
            <div className="grid md:grid-cols-2 gap-4 pt-1">
              <OptionalSelect label="Profession" value={p.profession} onChange={(v) => set("profession", v)} options={PROFESSIONS} />
              <OptionalSelect label="Niveau d'études" value={p.education_level} onChange={(v) => set("education_level", v)} options={EDUCATION_LEVELS} />
              <div className="md:col-span-2">
                <OptionalSelect label="Objectif recherché" value={p.objective} onChange={(v) => set("objective", v)} options={OBJECTIVES} />
              </div>
            </div>
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="mode-de-vie">
          <AccordionTrigger>Mode de vie et centres d'intérêt</AccordionTrigger>
          <AccordionContent>
            <div className="space-y-3 pt-1">
              <TriState label="Fumeur·se" value={p.smoker} onChange={(v) => set("smoker", v)} />
              <div>
                <Label>Type de personnalité recherché</Label>
                <PersonalityPicker name="pref-personality" allowAny value={p.personality} onChange={(v) => set("personality", v)} />
              </div>
              <div>
                <Label>Activités partagées (3 max)</Label>
                <ActivitiesPicker value={p.activities} onChange={(v) => set("activities", v)} />
              </div>
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
