import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { AppNotification } from "../types";
import { useToast } from "./Toast";

const KIND_TOAST = {
  BARCODE_RECEIVED: "success",
  BARCODE_UNREADABLE: "warning",
} as const;
const KIND_DOT: Record<AppNotification["kind"], string> = {
  BARCODE_RECEIVED: "bg-success",
  BARCODE_UNREADABLE: "bg-warning",
};

// Header bell: eSIM barcode events for the signed-in user (e.g. a requested barcode arrived). Polled, so a result that
// lands while the user is on another page still reaches them - as a toast the moment it arrives,
// and in this list until they read it.
export function NotificationBell() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  // Notifications already on screen when the page loaded shouldn't all pop up as toasts.
  const seen = useRef<Set<string> | null>(null);

  const { data } = useQuery({
    queryKey: ["notifications"],
    queryFn: async () => (await api.get<{ items: AppNotification[]; unreadCount: number }>("/notifications")).data,
    refetchInterval: 15_000,
  });

  const markRead = useMutation({
    mutationFn: async (id: string) => api.post(`/notifications/${id}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const markAllRead = useMutation({
    mutationFn: async () => api.post("/notifications/read-all"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  function open(n: AppNotification) {
    if (!n.readAt) markRead.mutate(n.id);
    if (n.esim) navigate(`/inventory?search=${n.esim.internalId}`);
  }

  useEffect(() => {
    if (!data) return;
    if (!seen.current) {
      seen.current = new Set(data.items.map((n) => n.id));
      return;
    }
    const fresh = data.items.filter((n) => !seen.current!.has(n.id) && !n.readAt);
    for (const n of fresh) {
      seen.current.add(n.id);
      toast({
        kind: KIND_TOAST[n.kind],
        title: n.title,
        message: n.message,
        action: n.esim ? { label: "Open eSIM", onClick: () => open(n) } : undefined,
      });
    }
    if (fresh.length > 0) {
      // An eSIM just changed server-side - refresh whatever list is on screen.
      queryClient.invalidateQueries({ queryKey: ["overview"] });
      queryClient.invalidateQueries({ queryKey: ["esims"] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const unread = data?.unreadCount ?? 0;

  return (
    <div className="dropdown dropdown-end">
      <button tabIndex={0} className="btn btn-ghost btn-circle" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
        <div className="indicator">
          <BellIcon />
          {unread > 0 && <span className="badge indicator-item badge-error badge-xs">{unread > 9 ? "9+" : unread}</span>}
        </div>
      </button>
      <div tabIndex={0} className="dropdown-content z-30 mt-2 w-80 rounded-box border border-base-300 bg-base-100 shadow-lg">
        <div className="flex items-center justify-between border-b border-base-300 px-4 py-2">
          <p className="text-sm font-semibold">Notifications</p>
          {unread > 0 && (
            <button type="button" onClick={() => markAllRead.mutate()} className="btn btn-ghost btn-xs">
              Mark all read
            </button>
          )}
        </div>
        <ul className="max-h-96 overflow-y-auto">
          {!data?.items.length && <li className="px-4 py-6 text-center text-xs text-base-content/40">No notifications yet.</li>}
          {data?.items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => open(n)}
                className={`flex w-full gap-2 px-4 py-2 text-left hover:bg-base-200 ${n.readAt ? "opacity-60" : ""}`}
              >
                <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.readAt ? "bg-base-300" : KIND_DOT[n.kind]}`} />
                <span className="min-w-0 text-xs">
                  <span className="block font-semibold">{n.title}</span>
                  <span className="block text-base-content/70">{n.message}</span>
                  <span className="block text-base-content/40">{new Date(n.createdAt).toLocaleString("en-GB")}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function BellIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 00-4-5.66V5a2 2 0 10-4 0v.34A6 6 0 006 11v3.2a2 2 0 01-.6 1.4L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
    </svg>
  );
}
