import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { DateRangeFilter } from "../components/DateRangeFilter";
import { useDateRangeParam } from "../hooks/useDateRangeParam";
import { PageSizeSelect } from "../components/PageSizeSelect";
import { ClearFiltersButton } from "../components/ClearFiltersButton";
import { RefreshButton } from "../components/RefreshButton";
import { gmailSearchUrl } from "../lib/gmail";
import {
  EmailLogEntry,
  ESIM_STATUSES,
  EsimStatusHistoryEntry,
  PHYSICAL_SIM_STATUSES,
  PhysicalSimStatusHistoryEntry,
} from "../types";
import { statusLabel } from "../lib/statusLabel";

const RESULT_OPTIONS = ["SUCCESS", "FAILED", "DUPLICATE", "IGNORED"] as const;

const RESULT_BADGE: Record<string, string> = {
  SUCCESS: "badge-success",
  FAILED: "badge-error",
  DUPLICATE: "badge-warning",
  IGNORED: "badge-ghost",
};

const STATUS_BADGE: Record<string, string> = {
  RECEIVED: "badge-ghost",
  AVAILABLE: "badge-success",
  ASSIGNED: "badge-info",
  LOGIN_NOT_AVAILABLE: "badge-warning",
  OTP_NOT_RECEIVED: "badge-accent",
  FAILED: "badge-error",
  INVALID: "badge-error badge-outline",
  DUPLICATE: "badge-warning badge-outline",
  DEACTIVATED: "badge-ghost badge-outline",
};

const PHYSICAL_SIM_STATUS_BADGE: Record<string, string> = {
  RECEIVED: "badge-ghost",
  AVAILABLE: "badge-success",
  ASSIGNED: "badge-info",
  LOGIN_NOT_AVAILABLE: "badge-warning",
  OTP_NOT_RECEIVED: "badge-accent",
  INVALID: "badge-error badge-outline",
  LOST: "badge-warning",
  DUPLICATE: "badge-warning badge-outline",
  DEACTIVATED: "badge-ghost badge-outline",
};

function formatDate(value: string) {
  return new Date(value).toLocaleString("en-GB");
}

// Matches SYSTEM_USER on the server: entries no user made (Collector, Excel import, background syncs).
const SYSTEM_USER = "SYSTEM";

// "Filter by user" on the audit tabs - narrows the list to what one user changed or requested.
function UserFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { data } = useQuery({
    queryKey: ["logs-users"],
    queryFn: async () => (await api.get<{ items: { id: string; name: string }[] }>("/logs/users")).data.items,
    staleTime: 5 * 60 * 1000,
  });

  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="select select-bordered select-sm">
      <option value="">All Users</option>
      {data?.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
        </option>
      ))}
      <option value={SYSTEM_USER}>System (no user)</option>
    </select>
  );
}

type Tab = "email" | "status" | "physical-sim-history";
const TABS: readonly Tab[] = ["email", "status", "physical-sim-history"];

export function LogsPage() {
  // The tab and the date range live in the URL (?tab=status&range=7d): a refresh, Back or a shared
  // link keeps them, and the tabs share one date range, so switching tab keeps the period.
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab") as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : "email";
  const setTab = (next: Tab) =>
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === "email") params.delete("tab");
        else params.set("tab", next);
        return params;
      },
      { replace: true }
    );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Logs</h1>
        <p className="text-sm text-base-content/50">
          Full system activity history: email processing, eSIM and physical SIM status changes (audit trail).
        </p>
      </div>

      <div role="tablist" className="tabs tabs-boxed w-fit">
        <button role="tab" className={`tab ${tab === "email" ? "tab-active" : ""}`} onClick={() => setTab("email")}>
          Email Processing
        </button>
        <button
          role="tab"
          className={`tab ${tab === "status" ? "tab-active" : ""}`}
          onClick={() => setTab("status")}
        >
          eSIM Status History
        </button>
        <button
          role="tab"
          className={`tab ${tab === "physical-sim-history" ? "tab-active" : ""}`}
          onClick={() => setTab("physical-sim-history")}
        >
          SIM Inventory History
        </button>
      </div>

      {tab === "email" && <EmailLogTab />}
      {tab === "status" && <StatusHistoryTab />}
      {tab === "physical-sim-history" && <PhysicalSimHistoryTab />}
    </div>
  );
}

function EmailLogTab() {
  const { range, selection, setSelection, reset: resetDates, isDefault: allDates } = useDateRangeParam();
  const [result, setResult] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);

  const anyFilter = !allDates || result !== "" || search !== "";
  function clearFilters() {
    resetDates();
    setResult("");
    setSearch("");
    setPage(1);
  }

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["logs-email", { range, result, search, page, pageSize }],
    queryFn: async () =>
      (
        await api.get<{ items: EmailLogEntry[]; total: number; pageSize: number }>("/logs/email", {
          params: {
            from: range.from,
            to: range.to,
            result: result || undefined,
            search: search || undefined,
            page,
            pageSize,
          },
        })
      ).data,
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <DateRangeFilter
          value={selection}
          onSelect={(next) => {
            setSelection(next);
            setPage(1);
          }}
        />
        <select
          value={result}
          onChange={(e) => {
            setResult(e.target.value);
            setPage(1);
          }}
          className="select select-bordered select-sm"
        >
          <option value="">All Results</option>
          {RESULT_OPTIONS.map((r) => (
            <option key={r} value={r}>
              {statusLabel(r)}
            </option>
          ))}
        </select>
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search subject/sender..."
          className="input input-bordered input-sm w-64"
        />
        <ClearFiltersButton active={anyFilter} onClear={clearFilters} />
        <RefreshButton onClick={() => refetch()} isFetching={isFetching} />
      </div>

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th>Subject</th>
              <th>Sender</th>
              <th>Mailbox</th>
              <th>Result</th>
              <th>eSIM</th>
              <th>Error</th>
              <th>Processed At</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={7} className="text-center text-base-content/40">
                  Loading data...
                </td>
              </tr>
            )}
            {!isLoading && data?.items.length === 0 && (
              <tr>
                <td colSpan={7} className="text-center text-base-content/40">
                  No logs match this filter.
                </td>
              </tr>
            )}
            {data?.items.map((log) => (
              <tr key={log.id}>
                <td>
                  <a
                    href={gmailSearchUrl(log.messageId)}
                    target="_blank"
                    rel="noreferrer"
                    className="link"
                    title="Open this email in Gmail"
                  >
                    {log.subject ?? "(no subject)"}
                  </a>
                </td>
                <td className="text-base-content/60">{log.sender ?? "-"}</td>
                <td className="text-base-content/60">{log.mailboxAccount?.label ?? "-"}</td>
                <td>
                  <span className={`badge badge-sm ${RESULT_BADGE[log.result]}`}>{log.result}</span>
                </td>
                <td className="text-base-content/60">{log.esim?.internalId ?? "-"}</td>
                <td className="text-base-content/50">{log.errorMessage ?? "-"}</td>
                <td className="text-base-content/60">{formatDate(log.processedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data && data.total > 0 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          onChange={setPage}
          total={data.total}
          pageSize={pageSize}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      )}
    </div>
  );
}

function StatusHistoryTab() {
  const { range, selection, setSelection, reset: resetDates, isDefault: allDates } = useDateRangeParam();
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [userId, setUserId] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);

  const anyFilter = !allDates || status !== "" || search !== "" || userId !== "";
  function clearFilters() {
    resetDates();
    setStatus("");
    setSearch("");
    setUserId("");
    setPage(1);
  }

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["logs-status", { range, status, search, userId, page, pageSize }],
    queryFn: async () =>
      (
        await api.get<{ items: EsimStatusHistoryEntry[]; total: number; pageSize: number }>(
          "/logs/status-history",
          {
            params: {
              from: range.from,
              to: range.to,
              status: status || undefined,
              search: search || undefined,
              userId: userId || undefined,
              page,
              pageSize,
            },
          }
        )
      ).data,
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <DateRangeFilter
          value={selection}
          onSelect={(next) => {
            setSelection(next);
            setPage(1);
          }}
        />
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="select select-bordered select-sm"
        >
          <option value="">All Statuses</option>
          {ESIM_STATUSES.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
        <UserFilter
          value={userId}
          onChange={(value) => {
            setUserId(value);
            setPage(1);
          }}
        />
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search Internal eSIM ID..."
          className="input input-bordered input-sm w-64"
        />
        <ClearFiltersButton active={anyFilter} onClear={clearFilters} />
        <RefreshButton onClick={() => refetch()} isFetching={isFetching} />
      </div>

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th>eSIM</th>
              <th>Change</th>
              <th>Device</th>
              <th>Note</th>
              <th>By</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={6} className="text-center text-base-content/40">
                  Loading data...
                </td>
              </tr>
            )}
            {!isLoading && data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center text-base-content/40">
                  No logs match this filter.
                </td>
              </tr>
            )}
            {data?.items.map((entry) => (
              <tr key={entry.id}>
                <td className="font-medium">{entry.esim.internalId}</td>
                <td className="flex items-center gap-1.5">
                  {entry.fromStatus && (
                    <>
                      <span className={`badge badge-sm ${STATUS_BADGE[entry.fromStatus]}`}>
                        {statusLabel(entry.fromStatus)}
                      </span>
                      <span className="text-base-content/30">→</span>
                    </>
                  )}
                  <span className={`badge badge-sm ${STATUS_BADGE[entry.toStatus]}`}>{statusLabel(entry.toStatus)}</span>
                </td>
                <td className="text-base-content/60">{entry.esim.device?.label ?? "-"}</td>
                <td className="text-base-content/50">{entry.note ?? "-"}</td>
                <td className="text-base-content/60">{entry.changedBy?.name ?? "System (Collector)"}</td>
                <td className="text-base-content/60">{formatDate(entry.changedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data && data.total > 0 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          onChange={setPage}
          total={data.total}
          pageSize={pageSize}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      )}
    </div>
  );
}

function PhysicalSimHistoryTab() {
  const { range, selection, setSelection, reset: resetDates, isDefault: allDates } = useDateRangeParam();
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [userId, setUserId] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);

  const anyFilter = !allDates || status !== "" || search !== "" || userId !== "";
  function clearFilters() {
    resetDates();
    setStatus("");
    setSearch("");
    setUserId("");
    setPage(1);
  }

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["logs-physical-sim", { range, status, search, userId, page, pageSize }],
    queryFn: async () =>
      (
        await api.get<{ items: PhysicalSimStatusHistoryEntry[]; total: number; pageSize: number }>(
          "/logs/physical-sim-history",
          {
            params: {
              from: range.from,
              to: range.to,
              status: status || undefined,
              search: search || undefined,
              userId: userId || undefined,
              page,
              pageSize,
            },
          }
        )
      ).data,
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <DateRangeFilter
          value={selection}
          onSelect={(next) => {
            setSelection(next);
            setPage(1);
          }}
        />
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="select select-bordered select-sm"
        >
          <option value="">All Statuses</option>
          {PHYSICAL_SIM_STATUSES.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
        <UserFilter
          value={userId}
          onChange={(value) => {
            setUserId(value);
            setPage(1);
          }}
        />
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search Internal SIM ID..."
          className="input input-bordered input-sm w-64"
        />
        <ClearFiltersButton active={anyFilter} onClear={clearFilters} />
        <RefreshButton onClick={() => refetch()} isFetching={isFetching} />
      </div>

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th>SIM</th>
              <th>Change</th>
              <th>Device</th>
              <th>Note</th>
              <th>By</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={6} className="text-center text-base-content/40">
                  Loading data...
                </td>
              </tr>
            )}
            {!isLoading && data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center text-base-content/40">
                  No logs match this filter.
                </td>
              </tr>
            )}
            {data?.items.map((entry) => (
              <tr key={entry.id}>
                <td className="font-medium">{entry.physicalSim?.internalId}</td>
                <td className="flex items-center gap-1.5">
                  {entry.fromStatus && (
                    <>
                      <span className={`badge badge-sm ${PHYSICAL_SIM_STATUS_BADGE[entry.fromStatus]}`}>
                        {statusLabel(entry.fromStatus)}
                      </span>
                      <span className="text-base-content/30">→</span>
                    </>
                  )}
                  <span className={`badge badge-sm ${PHYSICAL_SIM_STATUS_BADGE[entry.toStatus]}`}>{statusLabel(entry.toStatus)}</span>
                </td>
                <td className="text-base-content/60">{entry.physicalSim?.device?.label ?? "-"}</td>
                <td className="text-base-content/50">{entry.note ?? "-"}</td>
                <td className="text-base-content/60">{entry.changedBy?.name ?? "-"}</td>
                <td className="text-base-content/60">{formatDate(entry.changedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data && data.total > 0 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          onChange={setPage}
          total={data.total}
          pageSize={pageSize}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      )}
    </div>
  );
}

function Pagination({
  page,
  totalPages,
  total,
  onChange,
  pageSize,
  onPageSizeChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  onChange: (page: number) => void;
  pageSize: number;
  onPageSizeChange: (size: number) => void;
}) {
  return (
    <div className="flex items-center justify-between text-sm text-base-content/50">
      <span>
        Page {page} of {totalPages} ({total} entries)
      </span>
      <div className="flex items-center gap-2">
        <PageSizeSelect value={pageSize} onChange={onPageSizeChange} />
        <div className="join">
          <button disabled={page <= 1} onClick={() => onChange(page - 1)} className="join-item btn btn-sm">
            «
          </button>
          <button
            disabled={page >= totalPages}
            onClick={() => onChange(page + 1)}
            className="join-item btn btn-sm"
          >
            »
          </button>
        </div>
      </div>
    </div>
  );
}
