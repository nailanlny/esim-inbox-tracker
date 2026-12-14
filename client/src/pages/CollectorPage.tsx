import { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { MailboxAccount } from "../types";
import { statusLabel } from "../lib/statusLabel";
import { toastError } from "../components/Toast";
import { confirmDialog } from "../components/ConfirmDialog";

const STATUS_BADGE: Record<string, string> = {
  RUNNING: "badge-info",
  IDLE: "badge-ghost",
  ERROR: "badge-error",
};

// Roles that can add/edit/delete mailbox accounts (and connect Gmail) - Operations Admin/User
// can view accounts but not reconfigure them.
const CAN_MANAGE_ACCOUNTS = ["SUPER_ADMIN", "ADMIN"];
// Roles that can trigger a per-account manual sync.
const CAN_SYNC = ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN"];

function formatDate(value: string | null) {
  if (!value) return "-";
  return new Date(value).toLocaleString("en-GB");
}

interface AccountFormValues {
  label: string;
  dedicatedEmail: string;
  pollingIntervalMinutes: number;
  imapHost: string;
  imapPort: string;
  imapSecure: boolean;
  imapUser: string;
  imapPassword: string;
}

const EMPTY_FORM: AccountFormValues = {
  label: "",
  dedicatedEmail: "",
  pollingIntervalMinutes: 5,
  imapHost: "",
  imapPort: "993",
  imapSecure: true,
  imapUser: "",
  imapPassword: "",
};

export function CollectorPage() {
  const { user } = useAuth();
  const canManage = Boolean(user && CAN_MANAGE_ACCOUNTS.includes(user.role));
  const canSync = Boolean(user && CAN_SYNC.includes(user.role));
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<MailboxAccount | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    if (searchParams.get("gmailConnected")) {
      setNotice({ type: "success", message: "Gmail mailbox connected successfully." });
      queryClient.invalidateQueries({ queryKey: ["mailbox-accounts"] });
      setSearchParams({}, { replace: true });
    } else if (searchParams.get("gmailError")) {
      setNotice({ type: "error", message: searchParams.get("gmailError") || "Failed to connect Gmail." });
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const { data, isLoading } = useQuery({
    queryKey: ["mailbox-accounts"],
    queryFn: async () => (await api.get<{ items: MailboxAccount[] }>("/collector/accounts")).data,
    refetchInterval: 15_000,
  });

  const { data: gmailConfig } = useQuery({
    queryKey: ["gmail-oauth-config"],
    queryFn: async () => (await api.get<{ configured: boolean }>("/collector/oauth/gmail/config")).data,
    enabled: canManage,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["mailbox-accounts"] });

  const createMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => (await api.post("/collector/accounts", payload)).data,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err: any) => setFormError(err?.response?.data?.error ?? "Failed to save mailbox account"),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, ...payload }: Record<string, unknown> & { id: string }) =>
      (await api.patch(`/collector/accounts/${id}`, payload)).data,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err: any) => setFormError(err?.response?.data?.error ?? "Failed to save mailbox account"),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/collector/accounts/${id}`),
    onSuccess: invalidate,
    onError: (err: any) => toastError(err, "Couldn't delete mailbox account"),
  });

  const syncMutation = useMutation({
    mutationFn: async (id: string) => (await api.post(`/collector/accounts/${id}/sync`)).data,
    onSuccess: (result, id) => {
      const account = data?.items.find((a) => a.id === id);
      setNotice({
        type: "success",
        message: `${account?.label ?? "Mailbox"}: ${result.emailsFetched} email(s) processed, ${result.esimsCollected} new eSIM(s), ${result.duplicates} duplicate(s), ${result.failed} failed.`,
      });
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["overview"] });
      queryClient.invalidateQueries({ queryKey: ["esims"] });
      queryClient.invalidateQueries({ queryKey: ["collector-accounts-summary"] });
    },
    onError: (err: any) =>
      setNotice({ type: "error", message: err?.response?.data?.error ?? "Sync failed. Please try again." }),
  });

  async function handleConnectGmail() {
    const { data: state } = await api.post<{ state: string }>("/collector/oauth/gmail/state");
    const apiBaseUrl = (import.meta.env.VITE_API_URL || "http://localhost:4000/api").replace(/\/$/, "");
    window.location.href = `${apiBaseUrl}/collector/oauth/gmail/authorize?state=${encodeURIComponent(state.state)}`;
  }

  function openCreate() {
    setEditing(null);
    setFormError(null);
    setShowForm(true);
  }

  function openEdit(account: MailboxAccount) {
    setEditing(account);
    setFormError(null);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditing(null);
    setFormError(null);
  }

  function handleSubmit(values: AccountFormValues) {
    setFormError(null);
    const payload = {
      label: values.label,
      dedicatedEmail: values.dedicatedEmail,
      pollingIntervalMinutes: Number(values.pollingIntervalMinutes) || 5,
      imapHost: values.imapHost || undefined,
      imapPort: values.imapPort ? Number(values.imapPort) : undefined,
      imapSecure: values.imapSecure,
      imapUser: values.imapUser || undefined,
      imapPassword: values.imapPassword || undefined,
    };
    if (editing) {
      updateMutation.mutate({ id: editing.id, ...payload });
    } else {
      createMutation.mutate(payload);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Collector</h1>
          <p className="text-sm text-base-content/50">
            Configure the dedicated mailboxes eSIMs are collected from. Add, replace, or remove a
            mailbox here and see how many eSIMs came from each one.
          </p>
        </div>
        {canManage && (
          <div className="flex gap-2">
            {gmailConfig?.configured && (
              <button onClick={handleConnectGmail} className="btn btn-outline btn-sm">
                Connect Gmail
              </button>
            )}
            <button onClick={openCreate} className="btn btn-primary btn-sm">
              + Add Mailbox (IMAP)
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div role="alert" className={`alert ${notice.type === "success" ? "alert-success" : "alert-error"} text-sm`}>
          <span>{notice.message}</span>
          <button onClick={() => setNotice(null)} className="btn btn-ghost btn-xs" aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      {canManage && gmailConfig && !gmailConfig.configured && (
        <div role="alert" className="alert text-sm">
          <span>
            Gmail OAuth isn&apos;t configured on the server yet. See{" "}
            <span className="font-medium">the README (Gmail OAuth)</span> to enable the Connect
            Gmail button.
          </span>
        </div>
      )}

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th>Mailbox</th>
              <th>Type</th>
              <th>Status</th>
              <th>Emails Processed</th>
              <th>eSIMs Collected</th>
              <th>Last Sync</th>
              <th>Interval</th>
              <th className="sticky right-0 border-l border-base-300 bg-base-100"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={8} className="text-center text-base-content/40">
                  Loading data...
                </td>
              </tr>
            )}
            {!isLoading && data?.items.length === 0 && (
              <tr>
                <td colSpan={8} className="text-center text-base-content/40">
                  No mailbox accounts yet.
                </td>
              </tr>
            )}
            {data?.items.map((account) => (
              <tr key={account.id}>
                <td>
                  <p className="font-medium">{account.label}</p>
                  <p className="caption">{account.dedicatedEmail}</p>
                </td>
                <td>
                  <span className="badge badge-sm badge-ghost">
                    {account.providerType === "GMAIL_OAUTH" ? "Gmail" : "IMAP"}
                  </span>
                  {!account.isActive && <span className="badge badge-sm badge-ghost ml-1">Inactive</span>}
                </td>
                <td>
                  <span className={`badge badge-sm ${STATUS_BADGE[account.status]}`}>{statusLabel(account.status)}</span>
                  {account.lastErrorMessage && (
                    <p className="mt-1 max-w-[16rem] text-xs text-error">{account.lastErrorMessage}</p>
                  )}
                </td>
                <td className="text-base-content/60">{account.totalEmailProcessed}</td>
                <td className="text-base-content/60">{account.totalEsimCollected}</td>
                <td className="text-base-content/60">{formatDate(account.lastSyncAt)}</td>
                <td className="text-base-content/60">{account.pollingIntervalMinutes} min</td>
                <td className="sticky right-0 border-l border-base-300 bg-base-100 text-right">
                  <div className="flex justify-end gap-2">
                    {canSync && (
                      <button
                        onClick={() => syncMutation.mutate(account.id)}
                        disabled={syncMutation.isPending}
                        className="btn btn-ghost btn-xs"
                      >
                        Sync Now
                      </button>
                    )}
                    {canManage && account.providerType === "IMAP" && (
                      <button onClick={() => openEdit(account)} className="btn btn-ghost btn-xs">
                        Edit
                      </button>
                    )}
                    {canManage && (
                      <button
                        onClick={async () => {
                          if (await confirmDialog({ title: `Delete mailbox "${account.label}"?`, confirmLabel: "Delete", danger: true })) deleteMutation.mutate(account.id);
                        }}
                        className="btn btn-ghost btn-xs text-error"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="caption">
        Full email processing and status-change history (all mailboxes) is in the{" "}
        <span className="font-medium">Logs</span> menu.
      </p>

      {showForm && (
        <AccountFormModal
          initial={editing}
          onClose={closeForm}
          onSubmit={handleSubmit}
          isSaving={createMutation.isPending || updateMutation.isPending}
          error={formError}
        />
      )}
    </div>
  );
}

function AccountFormModal({
  initial,
  onClose,
  onSubmit,
  isSaving,
  error,
}: {
  initial: MailboxAccount | null;
  onClose: () => void;
  onSubmit: (values: AccountFormValues) => void;
  isSaving: boolean;
  error: string | null;
}) {
  const [values, setValues] = useState<AccountFormValues>(
    initial
      ? {
          label: initial.label,
          dedicatedEmail: initial.dedicatedEmail,
          pollingIntervalMinutes: initial.pollingIntervalMinutes,
          imapHost: initial.imapHost ?? "",
          imapPort: initial.imapPort ? String(initial.imapPort) : "993",
          imapSecure: initial.imapSecure,
          imapUser: initial.imapUser ?? "",
          imapPassword: "",
        }
      : EMPTY_FORM
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onSubmit(values);
  }

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box max-w-lg">
        <h3 className="text-lg font-bold">{initial ? "Edit Mailbox" : "Add Mailbox (IMAP)"}</h3>
        <p className="mt-1 text-xs text-base-content/50">
          Leave the IMAP fields empty to run this mailbox in mock mode (simulated emails for demos).
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label py-1" htmlFor="label">
                <span className="label-text">Label *</span>
              </label>
              <input
                id="label"
                required
                autoFocus
                value={values.label}
                onChange={(e) => setValues({ ...values, label: e.target.value })}
                placeholder="e.g. Provider X - Secondary"
                className="input input-bordered w-full"
              />
            </div>
            <div>
              <label className="label py-1" htmlFor="dedicatedEmail">
                <span className="label-text">Dedicated Email *</span>
              </label>
              <input
                id="dedicatedEmail"
                type="email"
                required
                value={values.dedicatedEmail}
                onChange={(e) => setValues({ ...values, dedicatedEmail: e.target.value })}
                className="input input-bordered w-full"
              />
            </div>
          </div>

          <div className="divider my-1 text-xs">IMAP (optional - leave blank for mock mode)</div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label py-1" htmlFor="imapHost">
                <span className="label-text">Host</span>
              </label>
              <input
                id="imapHost"
                value={values.imapHost}
                onChange={(e) => setValues({ ...values, imapHost: e.target.value })}
                placeholder="imap.example.com"
                className="input input-bordered w-full"
              />
            </div>
            <div>
              <label className="label py-1" htmlFor="imapPort">
                <span className="label-text">Port</span>
              </label>
              <input
                id="imapPort"
                type="number"
                value={values.imapPort}
                onChange={(e) => setValues({ ...values, imapPort: e.target.value })}
                className="input input-bordered w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label py-1" htmlFor="imapUser">
                <span className="label-text">Username</span>
              </label>
              <input
                id="imapUser"
                value={values.imapUser}
                onChange={(e) => setValues({ ...values, imapUser: e.target.value })}
                className="input input-bordered w-full"
              />
            </div>
            <div>
              <label className="label py-1" htmlFor="imapPassword">
                <span className="label-text">
                  {initial ? "Password (leave blank to keep current)" : "Password"}
                </span>
              </label>
              <input
                id="imapPassword"
                type="password"
                value={values.imapPassword}
                onChange={(e) => setValues({ ...values, imapPassword: e.target.value })}
                className="input input-bordered w-full"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={values.imapSecure}
              onChange={(e) => setValues({ ...values, imapSecure: e.target.checked })}
              className="checkbox checkbox-sm"
            />
            <span className="label-text">Use TLS (secure connection)</span>
          </label>

          <div>
            <label className="label py-1" htmlFor="pollingIntervalMinutes">
              <span className="label-text">Polling Interval (minutes)</span>
            </label>
            <input
              id="pollingIntervalMinutes"
              type="number"
              min={1}
              max={1440}
              required
              value={values.pollingIntervalMinutes}
              onChange={(e) => setValues({ ...values, pollingIntervalMinutes: Number(e.target.value) })}
              className="input input-bordered w-full"
            />
          </div>

          {error && (
            <div role="alert" className="alert alert-error py-2 text-sm">
              <span>{error}</span>
            </div>
          )}

          <div className="modal-action">
            <button type="button" onClick={onClose} className="btn btn-ghost">
              Cancel
            </button>
            <button type="submit" disabled={isSaving} className="btn btn-primary">
              {isSaving && <span className="loading loading-spinner loading-sm" />}
              Save
            </button>
          </div>
        </form>
      </div>
      <label className="modal-backdrop" onClick={onClose}>
        <button>close</button>
      </label>
    </dialog>
  );
}
