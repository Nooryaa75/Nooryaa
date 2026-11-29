import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { EyeOff, Eye, Loader2, Lock, Trash2, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { moderatePhoto } from "@/lib/photo-moderation.functions";
import { getStoredLocale, translateText } from "@/lib/i18n";
import { persistentAlert } from "@/lib/alert-toast";
import { memberReason } from "@/lib/member-reason";
import { PhotoWatermark } from "@/components/PhotoWatermark";

const BUCKET = "unveiled-photos";

async function fileToDataUrl(file: File, max = 768): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bitmap.width * scale);
  c.height = Math.round(bitmap.height * scale);
  c.getContext("2d")!.drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

function useUnveiled(ownerId: string | undefined) {
  return useQuery({
    queryKey: ["unveiled", ownerId],
    enabled: !!ownerId,
    queryFn: async () => {
      const { data } = await supabase.from("unveiled_photos").select("storage_path").eq("user_id", ownerId!).maybeSingle();
      if (!data) return null;
      const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrl(data.storage_path, 600);
      return { path: data.storage_path, url: signed?.signedUrl ?? null };
    },
  });
}

/** Section « Photo sans voile (privée) » dans Mon profil, pour les femmes voilées. */
export function UnveiledPhotoManager({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const check = useServerFn(moderatePhoto);
  const { data } = useUnveiled(userId);
  const locale = getStoredLocale();

  async function upload(file: File) {
    setBusy(true);
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await check({ data: { imageDataUrl: dataUrl, declaredAge: null, locale } }).catch(() => null);
      if (res?.verdict === "block") {
        persistentAlert("error", memberReason(res, "Cette photo ne respecte pas nos règles et n'a pas été ajoutée.", locale, translateText));
        return;
      }
      const blob = await (await fetch(dataUrl)).blob();
      const path = `${userId}/${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
      if (upErr) throw upErr;
      const { error } = await supabase.from("unveiled_photos").upsert({ user_id: userId, storage_path: path });
      if (error) throw error;
      if (data?.path) await supabase.storage.from(BUCKET).remove([data.path]);
      toast.success(translateText("Photo sans voile enregistrée. Elle reste privée.", locale));
      qc.invalidateQueries({ queryKey: ["unveiled", userId] });
    } catch (e) {
      console.error("UnveiledPhoto upload", e);
      toast.error(translateText("La photo n'a pas pu être enregistrée. Réessayez.", locale));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!data) return;
    await supabase.from("unveiled_photos").delete().eq("user_id", userId);
    await supabase.from("unveiled_photo_grants").delete().eq("owner_id", userId);
    await supabase.storage.from(BUCKET).remove([data.path]);
    qc.invalidateQueries({ queryKey: ["unveiled", userId] });
  }

  return (
    <div className="rounded-xl border p-4 space-y-3">
      <div className="flex items-center gap-2 font-medium"><Lock className="h-4 w-4" /> Photo sans voile (privée)</div>
      <p className="text-sm text-muted-foreground">
        Elle sert uniquement à vérifier votre selfie. Elle reste floutée et personne n'y a accès, sauf les membres à qui vous choisissez vous-même de la montrer depuis leur profil.
      </p>
      {data?.url ? (
        <div className="flex items-center gap-3">
          <div className="relative h-24 w-24 overflow-hidden rounded-lg" data-photo-guard>
            <img src={data.url} alt="" className={`h-full w-full object-cover ${preview ? "" : "blur-md scale-110"}`} />
          </div>
          <div className="flex flex-col gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setPreview((v) => !v)}>
              {preview ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />} {preview ? "Flouter" : "Voir"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={remove}><Trash2 className="h-4 w-4" /> Supprimer</Button>
          </div>
        </div>
      ) : null}
      <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} />
      <Button type="button" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        {data ? "Remplacer la photo sans voile" : "Ajouter une photo sans voile"}
      </Button>
    </div>
  );
}

/** Sur le profil d'un autre membre : la propriétaire montre / retire, le membre autorisé voit. */
export function UnveiledPhotoShare({ meId, otherId, otherPseudo }: { meId: string; otherId: string; otherPseudo: string }) {
  const qc = useQueryClient();
  const mine = useUnveiled(meId);
  const theirs = useUnveiled(otherId);
  const { data: granted } = useQuery({
    queryKey: ["unveiled-grant", meId, otherId],
    enabled: !!mine.data,
    queryFn: async () =>
      !!(await supabase.from("unveiled_photo_grants").select("viewer_id").eq("owner_id", meId).eq("viewer_id", otherId).maybeSingle()).data,
  });

  async function toggle() {
    if (granted) await supabase.from("unveiled_photo_grants").delete().eq("owner_id", meId).eq("viewer_id", otherId);
    else await supabase.from("unveiled_photo_grants").insert({ owner_id: meId, viewer_id: otherId });
    qc.invalidateQueries({ queryKey: ["unveiled-grant", meId, otherId] });
  }

  return (
    <>
      {theirs.data?.url && (
        <div className="rounded-xl border p-4 space-y-2">
          <div className="text-sm font-medium">{otherPseudo} vous montre sa photo sans voile</div>
          <div className="relative w-40 aspect-square overflow-hidden rounded-lg" data-photo-guard>
            <img src={theirs.data.url} alt="" className="h-full w-full object-cover" />
            <PhotoWatermark />
          </div>
        </div>
      )}
      {mine.data && (
        <Button type="button" variant="outline" onClick={toggle}>
          {granted ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          {granted ? "Ne plus montrer ma photo sans voile" : "Montrer ma photo sans voile"}
        </Button>
      )}
    </>
  );
}
