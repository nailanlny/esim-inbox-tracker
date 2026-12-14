import { ReactNode, useEffect, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { CollectorStatusBar } from "../components/CollectorStatusBar";
import { DeviceCombobox } from "../components/DeviceCombobox";
import { DeviceMultiSelect } from "../components/DeviceMultiSelect";
import { PageSizeSelect } from "../components/PageSizeSelect";
import { ClearFiltersButton } from "../components/ClearFiltersButton";
import { DateRangeFilter } from "../components/DateRangeFilter";
import { useDateRangeParam } from "../hooks/useDateRangeParam";
import { StatusMultiSelect } from "../components/StatusMultiSelect";
import { gmailSearchUrl } from "../lib/gmail";
import { Esim, EsimDetail, EsimStatus, OverviewData } from "../types";
import { EsimBarcodeRequestPanel, EsimBarcodeViewer } from "../components/EsimBarcodePanel";
import { statusLabel } from "../lib/statusLabel";
import { confirmDialog } from "../components/ConfirmDialog";
import { toastError, useToast } from "../components/Toast";

interface EsimListResponse {
  items: Esim[];
  total: number;
  page: number;
  pageSize: number;
}

// Status transitions Ops can trigger manually from the UI (mirrors the server's
// ALLOWED_MANUAL_TRANSITIONS). FAILED, INVALID and DEACTIVATED all come back to AVAILABLE - a
// status change is a common place for a misclick, so every "risky" outcome has a way back.
const ALLOWED_TRANSITIONS: Partial<Record<EsimStatus, EsimStatus[]>> = {
  RECEIVED: ["AVAILABLE", "FAILED"],
  AVAILABLE: ["ASSIGNED", "INVALID"],
  ASSIGNED: ["LOGIN_NOT_AVAILABLE", "OTP_NOT_RECEIVED", "AVAILABLE", "INVALID", "DEACTIVATED"],
  LOGIN_NOT_AVAILABLE: ["ASSIGNED", "OTP_NOT_RECEIVED", "AVAILABLE", "INVALID", "DEACTIVATED"],
  OTP_NOT_RECEIVED: ["ASSIGNED", "LOGIN_NOT_AVAILABLE", "AVAILABLE", "INVALID", "DEACTIVATED"],
  FAILED: ["AVAILABLE"],
  INVALID: ["AVAILABLE"],
  DEACTIVATED: ["AVAILABLE"],
};

// Roles that can update eSIM status / assignment - USER is read-only everywhere.
const CAN_UPDATE_STATUS = ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN"];
const CAN_REQUEST_BARCODE = ["SUPER_ADMIN", "ADMIN"];

// Barcode lifecycle filter (see server/src/lib/esimBarcode.ts).
type BarcodeFilter = "" | "released" | "waiting" | "review";
const BARCODE_FILTERS: { value: BarcodeFilter; label: string; title: string }[] = [
  { value: "", label: "Barcode: all", title: "" },
  {
    value: "released",
    label: "Released from device (needs new barcode)",
    title: "Was installed in a device but has been removed - the old QR can't be reused, request a new barcode from the provider",
  },
  { value: "waiting", label: "Waiting for barcode", title: "Requested, the new barcode hasn't arrived yet - export this list to forward to the provider" },
  { value: "review", label: "New barcode - check", title: "A new barcode arrived without a request in the app, or the number is still recorded in a device" },
];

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

// Matching solid button color for each status, used for the selected choice in the status-update
// button group (Update Status) - only ever a couple of options at once (see ALLOWED_TRANSITIONS),
// so a small set of tappable buttons replaces a dropdown that'd otherwise need opening/scrolling
// just to see 1-3 choices.
const STATUS_BTN_COLOR: Record<string, string> = {
  AVAILABLE: "btn-success",
  ASSIGNED: "btn-info",
  LOGIN_NOT_AVAILABLE: "btn-warning",
  OTP_NOT_RECEIVED: "btn-accent",
  FAILED: "btn-error",
  INVALID: "btn-error",
  DEACTIVATED: "btn-neutral",
};

type SortField = "internalId" | "msisdn" | "receivedAt" | "lastUpdated";

export function InventoryPage() {
  const { user } = useAuth();
  const canUpdate = Boolean(user && CAN_UPDATE_STATUS.includes(user.role));
  const canRequestBarcode = Boolean(user && CAN_REQUEST_BARCODE.includes(user.role));
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState<EsimStatus[]>([]);
  const [deviceIds, setDeviceIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  // Seeded from ?barcode= (released | waiting | review).
  const [barcodeFilter, setBarcodeFilter] = useState<BarcodeFilter>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [sortBy, setSortBy] = useState<SortField>("receivedAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [selected, setSelected] = useState<Esim | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const toast = useToast();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  // Received At range in the URL (?receivedRange= / ?receivedFrom=&receivedTo=), the way Overview's
  // "Received in period" opens this list.
  const received = useDateRangeParam({ prefix: "received" });

  useEffect(() => {
    const barcodeFromUrl = searchParams.get("barcode");
    if (BARCODE_FILTERS.some((f) => f.value && f.value === barcodeFromUrl)) setBarcodeFilter(barcodeFromUrl as BarcodeFilter);
    const statusFromUrl = searchParams.get("status");
    if (statusFromUrl) setStatus(statusFromUrl.split(",") as EsimStatus[]);
    // Seeded from ?search= so other pages can deep-link straight to an eSIM.
    const searchFromUrl = searchParams.get("search");
    if (searchFromUrl) setSearch(searchFromUrl);
    // Only meant to seed initial state from a deep link (e.g. from Overview) - intentionally
    // does not react to further URL changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const statusParam = status.length > 0 ? status.join(",") : undefined;
  const deviceIdsParam = deviceIds.length > 0 ? deviceIds.join(",") : undefined;
  const barcodeParam = barcodeFilter || undefined;

  const anyFilter =
    status.length > 0 ||
    deviceIds.length > 0 ||
    search !== "" ||
    barcodeFilter !== "" ||
    !received.isDefault;
  function clearFilters() {
    setStatus([]);
    setDeviceIds([]);
    setSearch("");
    setBarcodeFilter("");
    setPage(1);
    // Drop a deep link's filters (?status=, ?search=, ...) too, or a reload brings them back.
    setSearchParams({}, { replace: true });
  }

  function toggleSort(field: SortField) {
    if (sortBy === field) {
      setSortOrder((order) => (order === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(field);
      setSortOrder("asc");
    }
    setPage(1);
  }

  const { data, isLoading } = useQuery({
    queryKey: ["esims", { status, deviceIds, search, barcodeFilter, received: received.range, page, pageSize, sortBy, sortOrder }],
    queryFn: async () =>
      (
        await api.get<EsimListResponse>("/esims", {
          params: {
            status: statusParam,
            deviceIds: deviceIdsParam,
            search: search || undefined,
            barcode: barcodeParam,
            receivedFrom: received.range.from,
            receivedTo: received.range.to,
            sortBy,
            sortOrder,
            page,
            pageSize,
          },
        })
      ).data,
  });

  // All-time status counts (independent of the table's own filter/search), so Ops always has the
  // big picture (e.g. "2 FAILED out of 100") at a glance while working the filtered list below.
  const { data: overview } = useQuery({
    queryKey: ["overview"],
    queryFn: async () => (await api.get<OverviewData>("/overview")).data,
    refetchInterval: 15_000,
  });

  // Clear selections when filters or pagination change
  useEffect(() => {
    setSelectedIds(new Set());
  }, [page, statusParam, barcodeParam, search, deviceIdsParam]);

  const currentItems = data?.items ?? [];
  const allCurrentSelected = currentItems.length > 0 && currentItems.every((item) => selectedIds.has(item.id));

  const toggleSelectAll = () => {
    if (allCurrentSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(currentItems.map((item) => item.id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkStatus = async (targetStatus: EsimStatus, label: string, isDanger = false) => {
    if (selectedIds.size === 0) return;
    const ok = await confirmDialog({
      title: `${label} (${selectedIds.size} numbers)?`,
      message:
        targetStatus === "INVALID"
          ? `All ${selectedIds.size} selected numbers will be marked INVALID and released from their device slots.`
          : `Mark the ${selectedIds.size} selected numbers as ${targetStatus}?`,
      confirmLabel: label,
      danger: isDanger,
    });
    if (!ok) return;

    setIsBulkProcessing(true);
    try {
      await api.post("/esims/bulk-status", {
        ids: Array.from(selectedIds),
        status: targetStatus,
        note: targetStatus === "INVALID" ? "Bulk marked as invalid" : `Bulk marked as ${targetStatus}`,
      });
      toast({
        kind: "success",
        title: `Updated ${selectedIds.size} numbers`,
        message: `Status changed to ${targetStatus}.`,
      });
      setSelectedIds(new Set());
      queryClient.invalidateQueries({ queryKey: ["esims"] });
    } catch (err) {
      toastError(err, "Bulk status update failed");
    } finally {
      setIsBulkProcessing(false);
    }
  };

  const handleBulkRequestBarcode = async () => {
    if (selectedIds.size === 0) return;
    const ok = await confirmDialog({
      title: `Request a new barcode (${selectedIds.size} numbers)?`,
      message: `A new-barcode request will be queued for each of the ${selectedIds.size} selected numbers.`,
      confirmLabel: "Request Barcode",
    });
    if (!ok) return;

    setIsBulkProcessing(true);
    try {
      const res = await api.post("/esims/bulk-barcode-requests", {
        ids: Array.from(selectedIds),
      });
      toast({
        kind: "success",
        title: "Barcode requests created",
        message: `${res.data.requestedCount} numbers now have a new-barcode request${
          res.data.skippedCount ? ` (${res.data.skippedCount} skipped: a request is already open)` : ""
        }.`,
      });
      setSelectedIds(new Set());
      queryClient.invalidateQueries({ queryKey: ["esims"] });
    } catch (err) {
      toastError(err, "Bulk barcode request failed");
    } finally {
      setIsBulkProcessing(false);
    }
  };

  const handleCopySelectedMsisdns = () => {
    const selectedMsisdns = currentItems
      .filter((item) => selectedIds.has(item.id) && item.msisdn)
      .map((item) => item.msisdn);
    if (selectedMsisdns.length === 0) {
      toast({ kind: "warning", title: "No MSISDN", message: "None of the selected eSIMs has an MSISDN yet." });
      return;
    }
    navigator.clipboard.writeText(selectedMsisdns.join("\n"));
    toast({
      kind: "success",
      title: "MSISDNs copied",
      message: `${selectedMsisdns.length} numbers copied to the clipboard.`,
    });
  };



  async function downloadXlsx(path: string, filenamePrefix: string, params?: Record<string, string | undefined>) {
    setIsExporting(true);
    try {
      const response = await api.get(path, { params, responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  }

  function handleExport() {
    return downloadXlsx("/esims/export", "esim-export", {
      status: statusParam,
      deviceIds: deviceIdsParam,
      search: search || undefined,
      barcode: barcodeParam,
      receivedFrom: received.range.from,
      receivedTo: received.range.to,
    });
  }

  // INVALID/FAILED report for the provider - always both statuses in full, ignores the table filters.
  function handleProviderReport() {
    return downloadXlsx("/esims/export/provider-report", "provider-report-invalid-failed");
  }

  const mutation = useMutation({
    mutationFn: async (payload: {
      id: string;
      status: EsimStatus;
      deviceId?: string;
      note?: string;
      qrImageFile?: File;
    }) => {
      const { id, qrImageFile, ...fields } = payload;
      // Only switch to multipart/form-data when a barcode photo is actually attached - every
      // other status change keeps sending plain JSON, unaffected by this feature.
      if (!qrImageFile) return (await api.patch(`/esims/${id}/status`, fields)).data;

      const formData = new FormData();
      formData.append("status", fields.status);
      if (fields.deviceId) formData.append("deviceId", fields.deviceId);
      if (fields.note) formData.append("note", fields.note);
      formData.append("qrImage", qrImageFile);
      return (await api.patch(`/esims/${id}/status`, formData)).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["esims"] });
      queryClient.invalidateQueries({ queryKey: ["overview"] });
      queryClient.invalidateQueries({ queryKey: ["devices"] });
      queryClient.invalidateQueries({ queryKey: ["esim"] });
      setSelected(null);
    },
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">eSIM Inventory</h1>
          <p className="text-sm text-base-content/50">
            List of all collected eSIMs, with filtering, search, and assignment actions.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleProviderReport}
            disabled={isExporting}
            className="btn btn-outline btn-error btn-sm"
            title="Report of every INVALID (needs a new number + new QR) and FAILED (same number, new QR) eSIM, to send to the provider"
          >
            {isExporting && <span className="loading loading-spinner loading-xs" />}
            Invalid & Failed Report
          </button>
          <button
            onClick={handleExport}
            disabled={isExporting}
            className="btn btn-outline btn-sm"
            title="Export the currently filtered eSIMs to Excel (e.g. FAILED/DUPLICATE to report to the provider)"
          >
            {isExporting && <span className="loading loading-spinner loading-xs" />}
            Export to Excel
          </button>
        </div>
      </div>

      {overview && (
        <div className="stats stats-vertical w-full shadow sm:stats-horizontal">
          <div className="stat py-3">
            <div className="stat-title">Total eSIM</div>
            <div className="stat-value text-2xl text-primary">{overview.esims.total}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Available</div>
            <div className="stat-value text-2xl">{overview.esims.byStatus.AVAILABLE ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Assigned</div>
            <div className="stat-value text-2xl">{overview.esims.byStatus.ASSIGNED ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Login Not Available</div>
            <div className="stat-value text-2xl text-warning">{overview.esims.byStatus.LOGIN_NOT_AVAILABLE ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">OTP Not Received</div>
            <div className="stat-value text-2xl text-accent">{overview.esims.byStatus.OTP_NOT_RECEIVED ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Invalid</div>
            <div className="stat-value text-2xl text-error">{overview.esims.byStatus.INVALID ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Failed</div>
            <div className="stat-value text-2xl text-error">{overview.esims.byStatus.FAILED ?? 0}</div>
          </div>
        </div>
      )}

      <CollectorStatusBar />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-base-content/60">Received</span>
        <DateRangeFilter
          value={received.selection}
          onSelect={(next) => {
            received.setSelection(next);
            setPage(1);
          }}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <StatusMultiSelect
          value={status}
          onChange={(next) => {
            setStatus(next);
            setPage(1);
          }}
        />
        <DeviceMultiSelect
          value={deviceIds}
          onChange={(next) => {
            setDeviceIds(next);
            setPage(1);
          }}
        />
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search Internal eSIM ID, MSISDN, ICCID, or Provider Reference..."
          className="input input-bordered input-sm w-80"
        />
        <select
          value={barcodeFilter}
          onChange={(e) => {
            setBarcodeFilter(e.target.value as BarcodeFilter);
            setPage(1);
          }}
          title={BARCODE_FILTERS.find((f) => f.value === barcodeFilter)?.title}
          className="select select-bordered select-sm"
          aria-label="Barcode filter"
        >
          {BARCODE_FILTERS.map((f) => (
            <option key={f.value} value={f.value} title={f.title}>
              {f.label}
            </option>
          ))}
        </select>
        <ClearFiltersButton active={anyFilter} onClear={clearFilters} />
      </div>

      {data && <p className="caption">{data.items.length}/{data.total}</p>}

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th className="w-10 px-3">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={allCurrentSelected}
                  onChange={toggleSelectAll}
                  aria-label="Select all"
                />
              </th>
              <th className="w-px whitespace-nowrap">
                <SortButton field="internalId" label="SIM ID" active={sortBy} order={sortOrder} onClick={toggleSort} />
              </th>
              <th>
                <SortButton field="msisdn" label="MSISDN" active={sortBy} order={sortOrder} onClick={toggleSort} />
              </th>
              <th>Status</th>
              <th>Assigned Device</th>
              <th className="whitespace-nowrap">
                <SortButton field="receivedAt" label="Received At" active={sortBy} order={sortOrder} onClick={toggleSort} />
              </th>
              <th className="whitespace-nowrap">
                <SortButton field="lastUpdated" label="Updated At" active={sortBy} order={sortOrder} onClick={toggleSort} />
              </th>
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
                  No eSIMs yet.
                </td>
              </tr>
            )}
            {data?.items.map((esim) => (
              <tr key={esim.id} className={selectedIds.has(esim.id) ? "bg-base-200/60" : undefined}>
                <td className="w-10 px-3">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={selectedIds.has(esim.id)}
                    onChange={() => toggleSelectOne(esim.id)}
                    aria-label={`Select ${esim.internalId}`}
                  />
                </td>
                <td className="whitespace-nowrap font-mono text-xs font-medium" title={esim.internalId}>
                  {esim.internalId}
                </td>
                <td className="text-base-content/60">{esim.msisdn ?? "-"}</td>
                <td className="whitespace-nowrap">
                  <span className={`badge badge-sm whitespace-nowrap ${STATUS_BADGE[esim.status]}`}>{statusLabel(esim.status)}</span>
                  <BarcodeBadges esim={esim} />
                </td>
                <td className="text-base-content/60">{esim.device?.label ?? "-"}</td>
                <td className="whitespace-nowrap text-base-content/60">
                  {new Date(esim.receivedAt).toLocaleString("en-GB")}
                </td>
                <td className="whitespace-nowrap text-base-content/60">
                  {new Date(esim.lastUpdated).toLocaleString("en-GB")}
                </td>
                <td className="sticky right-0 border-l border-base-300 bg-base-100 text-right">
                  <button onClick={() => setSelected(esim)} className="btn btn-ghost btn-xs">
                    {canUpdate ? "Detail / Update" : "Detail"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data && data.total > 0 && (
        <div className="flex items-center justify-between text-sm text-base-content/50">
          <span>
            Page {data.page} of {totalPages} ({data.total} eSIMs)
          </span>
          <div className="flex items-center gap-2">
            <PageSizeSelect
              value={pageSize}
              onChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
            <div className="join">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="join-item btn btn-sm"
              >
                «
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="join-item btn btn-sm"
              >
                »
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-base-100 border border-base-300 shadow-2xl rounded-2xl p-3 px-5 flex items-center gap-3 animate-fade-in">
          <span className="font-semibold text-sm mr-2">{selectedIds.size} selected</span>
          {canUpdate && (
            <>
              <button
                type="button"
                disabled={isBulkProcessing}
                onClick={() => handleBulkStatus("INVALID", "Mark as Invalid", true)}
                className="btn btn-error btn-sm"
                title="Mark the selected numbers invalid and release them from their devices"
              >
                Mark Invalid
              </button>
              <button
                type="button"
                disabled={isBulkProcessing}
                onClick={() => handleBulkStatus("AVAILABLE", "Mark as Available")}
                className="btn btn-success btn-sm btn-outline"
                title="Barcode verified - mark as Available"
              >
                Mark Available
              </button>
            </>
          )}
          {canRequestBarcode && (
            <button
              type="button"
              disabled={isBulkProcessing}
              onClick={handleBulkRequestBarcode}
              className="btn btn-warning btn-sm btn-outline"
              title="Request a new barcode from the provider for these numbers"
            >
              Request New Barcode
            </button>
          )}
          <button
            type="button"
            onClick={handleCopySelectedMsisdns}
            className="btn btn-ghost btn-sm"
            title="Copy the selected MSISDNs"
          >
            Copy MSISDNs
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="btn btn-ghost btn-xs ml-2 text-base-content/60"
          >
            Cancel
          </button>
        </div>
      )}

      {selected && (
        <EsimDetailModal
          // Remount on a status change so the status picker/notes start fresh for the new status.
          key={`${selected.id}:${selected.status}`}
          esim={selected}
          canUpdate={canUpdate}
          canRequestBarcode={canRequestBarcode}
          onClose={() => {
            // Clear any error from a previous failed attempt so it doesn't reappear if this
            // eSIM (or another one) is reopened without retrying.
            mutation.reset();
            setSelected(null);
          }}
          onUpdate={(payload) => mutation.mutate(payload)}
          isSaving={mutation.isPending}
          error={
            mutation.isError
              ? (mutation.error as any)?.response?.data?.error ?? "Failed to update eSIM status"
              : null
          }
        />
      )}
    </div>
  );
}

function BarcodeBadges({ esim }: { esim: Esim }) {
  const request = esim.openBarcodeRequest;
  return (
    <>
      {request ? (
        <span className="badge badge-sm badge-info badge-outline ml-1 whitespace-nowrap" title="New barcode requested, not received yet">
          Waiting barcode · {Math.floor((Date.now() - new Date(request.requestedAt).getTime()) / 86_400_000)}d
        </span>
      ) : (
        esim.needsNewBarcode && (
          <span className="badge badge-sm badge-warning badge-outline ml-1 whitespace-nowrap" title="Taken out of its device - needs a new barcode">
            Needs new barcode
          </span>
        )
      )}
      {esim.barcodeReviewNeeded && (
        <span className="badge badge-sm badge-warning ml-1 whitespace-nowrap" title="A new barcode arrived that needs checking">
          Check barcode
        </span>
      )}
      {(esim.barcodeCount ?? 0) > 1 && (
        <span className="badge badge-sm badge-ghost ml-1 whitespace-nowrap" title="Number of barcodes this number has had">
          {esim.barcodeCount} barcodes
        </span>
      )}
    </>
  );
}

function EsimDetailModal({
  esim,
  canUpdate,
  canRequestBarcode,
  onClose,
  onUpdate,
  isSaving,
  error,
}: {
  esim: Esim;
  canUpdate: boolean;
  canRequestBarcode: boolean;
  onClose: () => void;
  onUpdate: (payload: { id: string; status: EsimStatus; deviceId?: string; note?: string; qrImageFile?: File }) => void;
  isSaving: boolean;
  error: string | null;
}) {
  const [nextStatus, setNextStatus] = useState<EsimStatus | "">("");
  const [device, setDevice] = useState<{ id: string; label: string } | null>(esim.device);
  const [note, setNote] = useState("");
  const [barcodeFile, setBarcodeFile] = useState<File | null>(null);
  const [barcodePreview, setBarcodePreview] = useState<string | null>(null);
  const options = canUpdate ? [esim.status, ...(ALLOWED_TRANSITIONS[esim.status] ?? [])] : [];
  // No barcode/QR was ever captured for this eSIM (e.g. it was marked FAILED because the source
  // email had none) - Ops must re-upload a photo of it before it can go back to AVAILABLE.
  const missingBarcode = !esim.qrCodeData && !esim.qrImagePath;
  const needsBarcodeInput = nextStatus === "AVAILABLE" && missingBarcode;

  function handleBarcodeFile(file: File | null) {
    setBarcodeFile(file);
    setBarcodePreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  }

  // Full record: barcode history and new-barcode requests aren't in the list response.
  const { data: detail } = useQuery({
    queryKey: ["esim", esim.id],
    queryFn: async () => (await api.get<EsimDetail>(`/esims/${esim.id}`)).data,
  });
  return (
    <dialog open className="modal modal-open">
      <div className="modal-box flex max-h-[85vh] max-w-lg flex-col gap-0 p-0">
        <div className="flex items-start justify-between border-b border-base-300 p-6 pb-4">
          <div>
            <h2 className="text-lg font-bold">{esim.internalId}</h2>
            <p className="caption">
              Source:{" "}
              <a
                href={gmailSearchUrl(esim.sourceEmailRef)}
                target="_blank"
                rel="noreferrer"
                className="link"
              >
                {esim.sourceEmailRef}
              </a>
            </p>
          </div>
          <button onClick={onClose} className="btn btn-ghost btn-sm btn-circle" aria-label="Close">
            ✕
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          <div className="flex gap-4">
            <dl className="grid flex-1 grid-cols-2 gap-3 text-sm">
              <Field
                label="Status"
                // col-span-2 + whitespace-nowrap: LOGIN_NOT_AVAILABLE is much longer than every
                // other status - in a single narrow grid column it wraps, and since .badge has a
                // fixed height (not min-height), the wrapped second line overflows past the badge
                // and bleeds into the field below it (MSISDN) instead of pushing it down.
                value={
                  <span className={`badge badge-sm whitespace-nowrap ${STATUS_BADGE[esim.status]}`}>
                    {statusLabel(esim.status)}
                  </span>
                }
                className="col-span-2"
              />
              <Field label="Provider" value={esim.provider} />
              <Field label="MSISDN" value={esim.msisdn ?? "-"} />
              <Field label="ICCID" value={esim.iccid ?? "-"} />
              <Field label="Provider Reference" value={esim.providerRef ?? "-"} />
              <Field label="Activation Code" value={esim.activationCode ?? "-"} />
              <Field label="SM-DP+ Address" value={esim.smDpAddress ?? "-"} />
              <Field label="PUK" value={esim.puk ?? "-"} />
              <Field label="Assigned Device" value={esim.device?.label ?? "-"} />
              <Field label="Last Updated" value={new Date(esim.lastUpdated).toLocaleString("en-GB")} />
              <Field label="Notes" value={esim.note ?? "-"} className="col-span-2" />
            </dl>

            <EsimBarcodeViewer internalId={esim.internalId} current={esim} barcodes={detail?.barcodes} />
          </div>

          <EsimBarcodeRequestPanel esim={esim} detail={detail} canRequest={canRequestBarcode} canUpdate={canUpdate} />

          {options.length > 0 ? (
            <div className="space-y-3 border-t border-base-300 pt-4">
              <p className="text-sm font-semibold">Log Action / Update Status</p>
              <p className="caption">
                Pick the current status again to log a retry. Every save is added to the history as a new
                action; notes are optional.
              </p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="New status">
                {options.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={nextStatus === s}
                    onClick={() => setNextStatus(s)}
                    className={`btn ${nextStatus === s ? STATUS_BTN_COLOR[s] : "btn-outline"}`}
                  >
                    {statusLabel(s)}{s === esim.status ? " (current status)" : ""}
                  </button>
                ))}
              </div>

              {nextStatus === "ASSIGNED" && (
                <DeviceCombobox
                  value={device}
                  onChange={setDevice}
                  placeholder="Search device (e.g. Device-01)..."
                />
              )}

              {needsBarcodeInput && (
                <div className="space-y-2">
                  <label className="label-text text-xs">
                    Barcode / QR Code (image or PDF - required, this eSIM doesn't have a barcode yet)
                  </label>
                  <div className="flex items-center gap-3">
                    {barcodePreview && (
                      <div className="rounded-box border border-base-300 bg-white p-1">
                        {barcodeFile?.type === "application/pdf" ? (
                          <div className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 text-center">
                            <span className="text-2xl">📄</span>
                            <span className="truncate text-[9px]" title={barcodeFile.name}>
                              {barcodeFile.name}
                            </span>
                          </div>
                        ) : (
                          <img src={barcodePreview} alt="Preview barcode" className="h-16 w-16 object-contain" />
                        )}
                      </div>
                    )}
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={(e) => handleBarcodeFile(e.target.files?.[0] ?? null)}
                      className="file-input file-input-bordered file-input-sm w-full"
                    />
                  </div>
                </div>
              )}

              {nextStatus && (
                <label className="block space-y-1">
                  <span className="label-text">Notes (optional)</span>
                  <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. 2nd attempt, still no OTP SMS"
                  className="textarea textarea-bordered w-full"
                  rows={2}
                  />
                </label>
              )}
            </div>
          ) : (
            <p className="border-t border-base-300 pt-4 text-sm text-base-content/40">
              {canUpdate
                ? "No manual transitions are available for this status."
                : "You have read-only access to this eSIM."}
            </p>
          )}
        </div>

        {options.length > 0 && (
          <div className="space-y-2 border-t border-base-300 p-4">
            {error && (
              <div role="alert" className="alert alert-error py-2 text-sm">
                <span>{error}</span>
              </div>
            )}

            <button
              disabled={
                !nextStatus ||
                (nextStatus === "ASSIGNED" && !device) ||
                (needsBarcodeInput && !barcodeFile) ||
                isSaving
              }
              onClick={() =>
                nextStatus &&
                onUpdate({
                  id: esim.id,
                  status: nextStatus,
                  deviceId: device?.id,
                  note: note.trim() || undefined,
                  qrImageFile: needsBarcodeInput ? barcodeFile ?? undefined : undefined,
                })
              }
              className="btn btn-primary w-full"
            >
              {isSaving && <span className="loading loading-spinner loading-sm" />}
              Save Changes
            </button>
          </div>
        )}
      </div>
      <label className="modal-backdrop" onClick={onClose}>
        <button>close</button>
      </label>
    </dialog>
  );
}

function SortButton({
  field,
  label,
  active,
  order,
  onClick,
}: {
  field: SortField;
  label: string;
  active: SortField;
  order: "asc" | "desc";
  onClick: (field: SortField) => void;
}) {
  const isActive = active === field;
  return (
    <button
      onClick={() => onClick(field)}
      className="flex items-center gap-1 whitespace-nowrap hover:text-base-content"
    >
      {label}
      <span className={`text-[10px] ${isActive ? "opacity-100" : "opacity-30"}`}>
        {isActive && order === "asc" ? "▲" : "▼"}
      </span>
    </button>
  );
}

function Field({
  label,
  value,
  className,
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <dt className="field-label">{label}</dt>
      <dd className="mt-0.5 text-sm [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}
