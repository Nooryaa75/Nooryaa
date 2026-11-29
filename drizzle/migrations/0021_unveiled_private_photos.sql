CREATE TABLE public.unveiled_photos (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.unveiled_photo_grants (
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, viewer_id),
  CHECK (owner_id <> viewer_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.unveiled_photos TO authenticated;
GRANT ALL ON public.unveiled_photos TO service_role;
GRANT SELECT, INSERT, DELETE ON public.unveiled_photo_grants TO authenticated;
GRANT ALL ON public.unveiled_photo_grants TO service_role;
ALTER TABLE public.unveiled_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.unveiled_photo_grants ENABLE ROW LEVEL SECURITY;

CREATE POLICY "owner manages unveiled photo" ON public.unveiled_photos FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "granted viewer sees unveiled photo" ON public.unveiled_photos FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.unveiled_photo_grants g WHERE g.owner_id = unveiled_photos.user_id AND g.viewer_id = auth.uid()));

CREATE POLICY "owner manages grants" ON public.unveiled_photo_grants FOR ALL TO authenticated
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE POLICY "viewer sees own grants" ON public.unveiled_photo_grants FOR SELECT TO authenticated
  USING (viewer_id = auth.uid());

CREATE POLICY "unveiled owner insert" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'unveiled-photos' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "unveiled owner delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'unveiled-photos' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "unveiled owner or granted read" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'unveiled-photos' AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR EXISTS (SELECT 1 FROM public.unveiled_photo_grants g
      WHERE g.owner_id::text = (storage.foldername(name))[1] AND g.viewer_id = auth.uid())
  ));