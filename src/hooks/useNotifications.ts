import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type AppNotification = {
  id: string;
  kind: "like" | "match" | "message" | "visit" | "system";
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
  actor_id: string | null;
  actor_pseudo?: string | null;
};

/** Page à ouvrir au clic : le profil du membre concerné plutôt qu'une page générale. */
export function notificationTarget(n: AppNotification): string | null {
  const who = n.actor_pseudo ? encodeURIComponent(n.actor_pseudo) : null;
  if (who && (n.kind === "visit" || n.kind === "like" || n.kind === "match")) return `/profile/${who}`;
  if (who && n.kind === "message") return `/messages/${who}`;
  if (n.kind === "visit") return null; // ancien lien vers sa propre fiche : rien d'utile à ouvrir
  return n.link;
}

export function useNotifications() {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: async (): Promise<AppNotification[]> => {
      const { data, error } = await supabase
        .from("notifications")
        .select("id, kind, title, body, link, read_at, created_at, actor_id, actor:profiles!notifications_actor_id_fkey(pseudo)")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []).map((n: any) => ({ ...n, actor_pseudo: n.actor?.pseudo ?? null, actor: undefined })) as AppNotification[];
    },
    refetchInterval: 60_000,
  });
}

export function useUnreadNotificationsCount() {
  return useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: async (): Promise<number> => {
      const { count, error } = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .is("read_at", null);
      if (error) throw error;
      return count ?? 0;
    },
    refetchInterval: 60_000,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", id)
        .is("read_at", null);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .is("read_at", null);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}
