import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { MailboxAccount } from "../types";

const STATUS_BADGE: Record<string, string> = {
  RUNNING: "badge-info",
  IDLE: "badge-ghost",
  ERROR: "badge-error",
};

const CAN_SYNC = ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN"];

function formatDate(value: string | null) {
  if (!value) return "never";
  return new Date(value).toLocaleString("en-GB");
}

function aggregateStatus(accounts: MailboxAccount[]): "RUNNING" | "IDLE" | "ERROR" {
  if (accounts.some((a) => a.status === "ERROR")) return "ERROR";
  if (accounts.some((a) => a.status === "RUNNING")) return "RUNNING";
  return "IDLE";
}

function latestSync(accounts: MailboxAccount[]): string | null {
  const dates = accounts.map((a) => a.lastSyncAt).filter((d): d is string => d !== null);
  if (dates.length === 0) return null;
  return dates.reduce((latest, d) => (new Date(d) > new Date(latest) ? d : latest));
}

// Compact Collector summary + a global "Sync Now" surfaced on eSIM Inventory - this is where
// eSIMs actually show up, so Ops doesn't need to jump to the Collector menu just to trigger a
// sync. Collector itself is reserved for adding/configuring mailboxes (see CollectorPage).
export function CollectorStatusBar() {
  const { user } = useAuth();
  const canSync = Boolean(user && CAN_SYNC.includes(user.role));
  const queryClient = useQueryClient();
  const [syncError, setSyncError] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["collector-accounts-summary"],
    queryFn: async () => (await api.get<{ items: MailboxAccount[] }>("/collector/accounts")).data,
    refetchInterval: 15_000,
  });

  const syncMutation = useMutation({
    mutationFn: async () => (await api.post("/collector/sync")).data,
    onSuccess: () => {
      setSyncError(null);
      queryClient.invalidateQueries({ queryKey: ["esims"] });
      queryClient.invalidateQueries({ queryKey: ["overview"] });
      queryClient.invalidateQueries({ queryKey: ["devices"] });
      queryClient.invalidateQueries({ queryKey: ["collector-accounts-summary"] });
      queryClient.invalidateQueries({ queryKey: ["mailbox-accounts"] });
    },
    onError: (err: any) => setSyncError(err?.response?.data?.error ?? "Sync failed. Please try again."),
  });

  const accounts = data?.items ?? [];
  const status = aggregateStatus(accounts);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-box border border-base-300 bg-base-100 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5">
            Collector
            <span className={`badge badge-sm ${STATUS_BADGE[status]}`}>{status}</span>
          </span>
          <span className="text-base-content/50">
            {accounts.length} mailbox{accounts.length === 1 ? "" : "es"}
          </span>
          <span className="text-base-content/50">Last sync: {formatDate(latestSync(accounts))}</span>
        </div>
        {canSync && (
          <button
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            className="btn btn-primary btn-sm"
          >
            {syncMutation.isPending && <span className="loading loading-spinner loading-xs" />}
            {syncMutation.isPending ? "Syncing..." : "Sync Now"}
          </button>
        )}
      </div>
      {syncError && (
        <div role="alert" className="alert alert-error py-2 text-sm">
          <span>{syncError}</span>
        </div>
      )}
    </div>
  );
}
