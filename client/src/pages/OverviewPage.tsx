import { ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { DateRangeFilter } from "../components/DateRangeFilter";
import { RefreshButton } from "../components/RefreshButton";
import { useDateRangeParam } from "../hooks/useDateRangeParam";
import { writeDateRangeParams } from "../lib/dateRangeParam";
import { statusLabel } from "../lib/statusLabel";
import { ESIM_STATUSES, OverviewData, PHYSICAL_SIM_STATUSES } from "../types";

const COLLECTOR_BADGE: Record<string, string> = {
  RUNNING: "badge-info",
  IDLE: "badge-ghost",
  ERROR: "badge-error",
};

function formatDate(value: string | null) {
  if (!value) return "-";
  return new Date(value).toLocaleString("en-GB");
}

function Tile({ title, value, to, tone = "" }: { title: string; value: number; to?: string; tone?: string }) {
  const body = (
    <div className="stat py-3">
      <div className="stat-title">{title}</div>
      <div className={`stat-value text-2xl ${tone}`}>{value}</div>
    </div>
  );
  return to ? (
    <Link to={to} className="transition-colors hover:bg-base-200">
      {body}
    </Link>
  ) : (
    body
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

// Overview: headline counts for eSIMs, physical SIMs, devices and the Collector's mailboxes.
export function OverviewPage() {
  // Received in period: in the URL (?range=7d / ?from=...&to=...), so it survives a refresh and Back.
  const received = useDateRangeParam();
  const withPeriod = (path: string, extra: Record<string, string> = {}) => {
    const query = writeDateRangeParams(new URLSearchParams(extra), received.selection, "received").toString();
    return query ? `${path}?${query}` : path;
  };

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["overview", received.range],
    queryFn: async () =>
      (
        await api.get<OverviewData>("/overview", {
          params: { receivedFrom: received.range.from, receivedTo: received.range.to },
        })
      ).data,
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Overview</h1>
          <p className="text-sm text-base-content/50">eSIMs collected from email, physical SIMs, devices and mailbox health at a glance.</p>
        </div>
        <RefreshButton onClick={() => refetch()} isFetching={isFetching} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-base-content/60">Received</span>
        <DateRangeFilter value={received.selection} onSelect={received.setSelection} />
      </div>

      {isLoading && <p className="text-sm text-base-content/40">Loading...</p>}

      {data && (
        <>
          <Section title="eSIM">
            <div className="stats stats-vertical w-full shadow sm:stats-horizontal">
              <Tile title="Total eSIM" value={data.esims.total} to="/inventory" tone="text-primary" />
              <Tile title="Received in period" value={data.esims.receivedInPeriod} to={withPeriod("/inventory")} />
              <Tile title="Needs new barcode" value={data.esims.needsNewBarcode} to="/inventory?barcode=released" tone="text-warning" />
              <Tile title="Waiting for barcode" value={data.esims.openBarcodeRequests} to="/inventory?barcode=waiting" />
              <Tile title="New barcode - check" value={data.esims.barcodeReviewNeeded} to="/inventory?barcode=review" tone="text-warning" />
            </div>
            <div className="stats stats-vertical w-full shadow sm:stats-horizontal">
              {ESIM_STATUSES.map((status) => (
                <Tile key={status} title={statusLabel(status)} value={data.esims.byStatus[status] ?? 0} to={`/inventory?status=${status}`} />
              ))}
            </div>
          </Section>

          <Section title="Physical SIM">
            <div className="stats stats-vertical w-full shadow sm:stats-horizontal">
              <Tile title="Total SIM" value={data.physicalSims.total} to="/sim-inventory" tone="text-primary" />
              <Tile title="Received in period" value={data.physicalSims.receivedInPeriod} to={withPeriod("/sim-inventory")} />
              {PHYSICAL_SIM_STATUSES.filter((status) => (data.physicalSims.byStatus[status] ?? 0) > 0).map((status) => (
                <Tile key={status} title={statusLabel(status)} value={data.physicalSims.byStatus[status]} to={`/sim-inventory?status=${status}`} />
              ))}
            </div>
          </Section>

          <Section title="Devices">
            <div className="stats stats-vertical w-full shadow sm:stats-horizontal">
              <Tile title="Devices" value={data.devices.total} to="/devices" tone="text-primary" />
              <Tile title="Holding at least one SIM" value={data.devices.inUse} to="/devices" />
            </div>
          </Section>

          <Section title="Collector">
            <div className="stats stats-vertical w-full shadow sm:stats-horizontal">
              {(["SUCCESS", "DUPLICATE", "FAILED", "IGNORED"] as const).map((result) => (
                <Tile
                  key={result}
                  title={`Emails ${statusLabel(result).toLowerCase()}`}
                  value={data.collector.emails[result] ?? 0}
                  tone={result === "FAILED" ? "text-error" : ""}
                />
              ))}
            </div>
            <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
              <table className="table">
                <thead>
                  <tr>
                    <th>Mailbox</th>
                    <th>Status</th>
                    <th>Last sync</th>
                    <th>Last successful sync</th>
                    <th>eSIMs collected</th>
                  </tr>
                </thead>
                <tbody>
                  {data.collector.mailboxes.length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center text-base-content/40">
                        No mailbox connected yet - add one in Collector.
                      </td>
                    </tr>
                  )}
                  {data.collector.mailboxes.map((mailbox) => (
                    <tr key={mailbox.id}>
                      <td>
                        <Link to="/collector" className="link link-hover">
                          {mailbox.label}
                        </Link>
                        {!mailbox.isActive && <span className="badge badge-ghost badge-sm ml-2">paused</span>}
                      </td>
                      <td>
                        <span className={`badge badge-sm ${COLLECTOR_BADGE[mailbox.status] ?? ""}`}>{statusLabel(mailbox.status)}</span>
                      </td>
                      <td>{formatDate(mailbox.lastSyncAt)}</td>
                      <td>{formatDate(mailbox.lastSuccessfulSyncAt)}</td>
                      <td>{mailbox.totalEsimCollected}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
