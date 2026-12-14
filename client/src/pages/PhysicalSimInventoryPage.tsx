import { ChangeEvent, FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { DeviceCombobox } from "../components/DeviceCombobox";
import { DeviceMultiSelect } from "../components/DeviceMultiSelect";
import { PageSizeSelect } from "../components/PageSizeSelect";
import { ClearFiltersButton } from "../components/ClearFiltersButton";
import { DateRangeFilter } from "../components/DateRangeFilter";
import { useDateRangeParam } from "../hooks/useDateRangeParam";
import { StatusMultiSelect } from "../components/StatusMultiSelect";
import { PHYSICAL_SIM_STATUSES, PhysicalSim, PhysicalSimDetail, PhysicalSimStatus, OverviewData } from "../types";
import { statusLabel } from "../lib/statusLabel";
import { toastError } from "../components/Toast";
import { confirmDialog } from "../components/ConfirmDialog";

interface PhysicalSimListResponse {
  items: PhysicalSim[];
  total: number;
  page: number;
  pageSize: number;
}

interface PhysicalSimImportResult {
  created: number;
  skipped: number;
  errors: { row: number; message: string }[];
}

// Same "every risky outcome has a way back to AVAILABLE" transition table as
// server/src/constants.ts (ALLOWED_PHYSICAL_SIM_TRANSITIONS) - duplicated client-side, same
// convention already used for eSIM transitions elsewhere in this app.
const ALLOWED_TRANSITIONS: Partial<Record<PhysicalSimStatus, PhysicalSimStatus[]>> = {
  RECEIVED: ["AVAILABLE", "INVALID", "LOST"],
  AVAILABLE: ["ASSIGNED", "INVALID", "LOST"],
  ASSIGNED: ["LOGIN_NOT_AVAILABLE", "OTP_NOT_RECEIVED", "AVAILABLE", "INVALID", "LOST", "DEACTIVATED"],
  LOGIN_NOT_AVAILABLE: ["ASSIGNED", "OTP_NOT_RECEIVED", "AVAILABLE", "DEACTIVATED"],
  OTP_NOT_RECEIVED: ["ASSIGNED", "LOGIN_NOT_AVAILABLE", "AVAILABLE", "DEACTIVATED"],
  INVALID: ["AVAILABLE"],
  LOST: ["AVAILABLE"],
  DEACTIVATED: ["AVAILABLE"],
};

// Roles allowed to create/edit/delete SIM records - matches server ROLE_GROUPS.MANAGE_PHYSICAL_SIMS.
const CAN_MANAGE = ["SUPER_ADMIN", "ADMIN"];
// Roles allowed to change status / assign to a device - matches UPDATE_PHYSICAL_SIM_STATUS.
const CAN_UPDATE_STATUS = ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN"];

const STATUS_BADGE: Record<string, string> = {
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

const STATUS_BTN_COLOR: Record<string, string> = {
  AVAILABLE: "btn-success",
  ASSIGNED: "btn-info",
  LOGIN_NOT_AVAILABLE: "btn-warning",
  OTP_NOT_RECEIVED: "btn-accent",
  INVALID: "btn-error",
  LOST: "btn-warning",
  DEACTIVATED: "btn-neutral",
};

interface SimFormValues {
  iccid: string;
  msisdn: string;
  labelMsisdn: string;
  provider: string;
  product: string;
  materialCode: string;
  location: string;
  locationDesc: string;
  corporateName: string;
  segment: string;
  soDoReference: string;
  accountManager: string;
  handlingUnit1: string;
  handlingUnit2: string;
  notes: string;
}

type SortField = "internalId" | "receivedAt" | "lastUpdated";

const EMPTY_FORM: SimFormValues = {
  iccid: "",
  msisdn: "",
  labelMsisdn: "",
  provider: "",
  product: "",
  materialCode: "",
  location: "",
  locationDesc: "",
  corporateName: "",
  segment: "",
  soDoReference: "",
  accountManager: "",
  handlingUnit1: "",
  handlingUnit2: "",
  notes: "",
};

export function PhysicalSimInventoryPage() {
  const { user } = useAuth();
  const canManage = Boolean(user && CAN_MANAGE.includes(user.role));
  const canUpdateStatus = Boolean(user && CAN_UPDATE_STATUS.includes(user.role));
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  // Received At range in the URL (?receivedRange= / ?receivedFrom=&receivedTo=), the way Overview's
  // "Received in period" opens this list.
  const received = useDateRangeParam({ prefix: "received" });

  const [status, setStatus] = useState<PhysicalSimStatus[]>([]);
  const [deviceIds, setDeviceIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  // SIMs once in a phone but since taken out of it. Seeded from ?released=true.
  const [released, setReleased] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [sortBy, setSortBy] = useState<SortField>("receivedAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<PhysicalSim | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState<PhysicalSimImportResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);


  useEffect(() => {
    if (searchParams.get("released") === "true") setReleased(true);
    const statusFromUrl = searchParams.get("status");
    if (statusFromUrl) setStatus(statusFromUrl.split(",") as PhysicalSimStatus[]);
    // Seeded from ?search= so other pages can deep-link straight to a physical SIM.
    const searchFromUrl = searchParams.get("search");
    if (searchFromUrl) setSearch(searchFromUrl);
    // Only meant to seed initial state from a deep link (e.g. from Overview) - intentionally
    // does not react to further URL changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const statusParam = status.length > 0 ? status.join(",") : undefined;
  const deviceIdsParam = deviceIds.length > 0 ? deviceIds.join(",") : undefined;
  const releasedParam = released ? "true" : undefined;

  const anyFilter =
    status.length > 0 ||
    deviceIds.length > 0 ||
    search !== "" ||
    released ||
    !received.isDefault;
  function clearFilters() {
    setStatus([]);
    setDeviceIds([]);
    setSearch("");
    setReleased(false);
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
    queryKey: ["physical-sims", { status, deviceIds, search, released, received: received.range, page, pageSize, sortBy, sortOrder }],
    queryFn: async () =>
      (
        await api.get<PhysicalSimListResponse>("/physical-sims", {
          params: {
            status: statusParam,
            deviceIds: deviceIdsParam,
            search: search || undefined,
            released: releasedParam,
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

  // All-time status counts (independent of the table's own filter/search), same as eSIM Inventory.
  const { data: overview } = useQuery({
    queryKey: ["overview"],
    queryFn: async () => (await api.get<OverviewData>("/overview")).data,
    refetchInterval: 15_000,
  });

  const { data: detail } = useQuery({
    queryKey: ["physical-sims", detailId],
    queryFn: async () => (await api.get<PhysicalSimDetail>(`/physical-sims/${detailId}`)).data,
    enabled: Boolean(detailId),
  });

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ["physical-sims"] });
    queryClient.invalidateQueries({ queryKey: ["overview"] });
    queryClient.invalidateQueries({ queryKey: ["devices"] });
  }

  const createMutation = useMutation({
    mutationFn: async (payload: Partial<SimFormValues>) => (await api.post("/physical-sims", payload)).data,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err: any) => setFormError(err?.response?.data?.error ?? "Failed to save this SIM"),
  });

  const updateMutation = useMutation({
    mutationFn: async (payload: Partial<SimFormValues> & { id: string }) =>
      (await api.patch(`/physical-sims/${payload.id}`, payload)).data,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err: any) => setFormError(err?.response?.data?.error ?? "Failed to save this SIM"),
  });

  const statusMutation = useMutation({
    mutationFn: async (payload: { id: string; status: PhysicalSimStatus; deviceId?: string; note?: string }) =>
      (await api.patch(`/physical-sims/${payload.id}/status`, payload)).data,
    onSuccess: () => {
      invalidate();
      setDetailId(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/physical-sims/${id}`),
    onSuccess: () => {
      invalidate();
      setDetailId(null);
    },
    onError: (err: any) => toastError(err, "Couldn't delete this SIM"),
  });

  function openCreate() {
    setEditing(null);
    setFormError(null);
    setShowForm(true);
  }

  function openEdit(sim: PhysicalSim) {
    setEditing(sim);
    setFormError(null);
    setShowForm(true);
    setDetailId(null);
  }

  function closeForm() {
    setShowForm(false);
    setEditing(null);
    setFormError(null);
  }

  function handleFormSubmit(values: SimFormValues) {
    setFormError(null);
    const payload = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, v.trim() || undefined])
    ) as Partial<SimFormValues>;
    if (editing) {
      updateMutation.mutate({ id: editing.id, ...payload });
    } else {
      createMutation.mutate(payload);
    }
  }

  async function handleExport() {
    setIsExporting(true);
    try {
      const response = await api.get("/physical-sims/export", {
        params: {
          status: statusParam,
          deviceIds: deviceIdsParam,
          search: search || undefined,
          released: releasedParam,
          receivedFrom: received.range.from,
          receivedTo: received.range.to,
        },
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement("a");
      link.href = url;
      link.download = `sim-inventory-export-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  }

  async function handleDownloadTemplate() {
    const response = await api.get("/physical-sims/import-template", { responseType: "blob" });
    const url = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement("a");
    link.href = url;
    link.download = "sim-inventory-import-template.xlsx";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  }

  async function handleImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file to re-trigger onChange
    if (!file) return;

    setIsImporting(true);
    setImportResult(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const { data } = await api.post<PhysicalSimImportResult>("/physical-sims/import", formData);
      setImportResult(data);
      invalidate();
    } catch (err: any) {
      toastError(err, "Couldn't import this workbook");
    } finally {
      setIsImporting(false);
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">SIM Inventory</h1>
          <p className="text-sm text-base-content/50">
            Physical SIM cards - procurement, testing, and assignment to a device's physical SIM slot.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={handleExport} disabled={isExporting} className="btn btn-outline btn-sm">
            {isExporting && <span className="loading loading-spinner loading-xs" />}
            Export to Excel
          </button>
          {canManage && (
            <>
              <button
                onClick={handleDownloadTemplate}
                className="btn btn-outline btn-sm"
                title="Download the Excel template for bulk SIM import"
              >
                Download Template
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={isImporting}
                className="btn btn-outline btn-sm"
                title="Import a batch of newly-procured SIM cards from an Excel (.xlsx) file"
              >
                {isImporting && <span className="loading loading-spinner loading-xs" />}
                Import Excel
              </button>
              <input ref={fileInputRef} type="file" accept=".xlsx" className="hidden" onChange={handleImportFile} />
              <button onClick={openCreate} className="btn btn-primary btn-sm">
                + Add SIM
              </button>
            </>
          )}
        </div>
      </div>

      {importResult && (
        <div
          role="alert"
          className={`alert ${importResult.errors.length > 0 ? "alert-warning" : "alert-success"} items-start text-sm`}
        >
          <div className="flex-1">
            <p>
              Imported <strong>{importResult.created}</strong> SIM(s)
              {importResult.skipped > 0 && <> · skipped {importResult.skipped} blank row(s)</>}
              {importResult.errors.length > 0 && <> · {importResult.errors.length} row(s) failed</>}
            </p>
            {importResult.errors.length > 0 && (
              <ul className="mt-1 list-disc pl-5">
                {importResult.errors.map((err) => (
                  <li key={err.row}>
                    Row {err.row}: {err.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button onClick={() => setImportResult(null)} className="btn btn-ghost btn-xs">
            Dismiss
          </button>
        </div>
      )}

      {overview && (
        <div className="stats stats-vertical w-full shadow sm:stats-horizontal">
          <div className="stat py-3">
            <div className="stat-title">Total SIM</div>
            <div className="stat-value text-2xl text-primary">{overview.physicalSims.total}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Available</div>
            <div className="stat-value text-2xl">{overview.physicalSims.byStatus.AVAILABLE ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Assigned</div>
            <div className="stat-value text-2xl">{overview.physicalSims.byStatus.ASSIGNED ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Login Not Available</div>
            <div className="stat-value text-2xl text-warning">{overview.physicalSims.byStatus.LOGIN_NOT_AVAILABLE ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">OTP Not Received</div>
            <div className="stat-value text-2xl text-accent">{overview.physicalSims.byStatus.OTP_NOT_RECEIVED ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Invalid</div>
            <div className="stat-value text-2xl text-error">{overview.physicalSims.byStatus.INVALID ?? 0}</div>
          </div>
          <div className="stat py-3">
            <div className="stat-title">Lost</div>
            <div className="stat-value text-2xl text-error">{overview.physicalSims.byStatus.LOST ?? 0}</div>
          </div>
        </div>
      )}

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
          options={PHYSICAL_SIM_STATUSES}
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
          placeholder="Search Internal ID, ICCID, MSISDN, or label MSISDN..."
          className="input input-bordered input-sm w-80"
        />
        <label className="flex items-center gap-2 text-sm" title="Was installed in a device but has since been removed">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={released}
            onChange={(e) => {
              setReleased(e.target.checked);
              setPage(1);
            }}
          />
          Released from device
        </label>
        <ClearFiltersButton active={anyFilter} onClear={clearFilters} />
      </div>

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th className="w-px whitespace-nowrap">
                <SortButton field="internalId" label="SIM ID" active={sortBy} order={sortOrder} onClick={toggleSort} />
              </th>
              <th>MSISDN</th>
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
                <td colSpan={7} className="text-center text-base-content/40">
                  Loading data...
                </td>
              </tr>
            )}
            {!isLoading && data?.items.length === 0 && (
              <tr>
                <td colSpan={7} className="text-center text-base-content/40">
                  No physical SIMs yet.
                </td>
              </tr>
            )}
            {data?.items.map((sim) => (
              <tr key={sim.id}>
                <td className="whitespace-nowrap font-mono text-xs font-medium">{sim.internalId}</td>
                <td className="text-base-content/60">{sim.msisdn ?? "-"}</td>
                <td className="whitespace-nowrap">
                  <span className={`badge badge-sm whitespace-nowrap ${STATUS_BADGE[sim.status]}`}>{statusLabel(sim.status)}</span>
                </td>
                <td className="text-base-content/60">{sim.device?.label ?? "-"}</td>
                <td className="whitespace-nowrap text-base-content/60">
                  {new Date(sim.receivedAt).toLocaleString("en-GB")}
                </td>
                <td className="whitespace-nowrap text-base-content/60">
                  {new Date(sim.lastUpdated).toLocaleString("en-GB")}
                </td>
                <td className="sticky right-0 border-l border-base-300 bg-base-100 text-right">
                  <button onClick={() => setDetailId(sim.id)} className="btn btn-ghost btn-xs">
                    {canManage || canUpdateStatus ? "Detail / Update" : "Detail"}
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
            Page {data.page} of {totalPages} ({data.total} SIMs)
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
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="join-item btn btn-sm">
                «
              </button>
              <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="join-item btn btn-sm">
                »
              </button>
            </div>
          </div>
        </div>
      )}

      {detailId && detail && (
        <PhysicalSimDetailModal
          sim={detail}
          canManage={canManage}
          canUpdateStatus={canUpdateStatus}
          onClose={() => {
            statusMutation.reset();
            setDetailId(null);
          }}
          onEdit={() => openEdit(detail)}
          onDelete={async () => {
            if (await confirmDialog({ title: `Delete SIM "${detail.internalId}"?`, confirmLabel: "Delete", danger: true })) deleteMutation.mutate(detail.id);
          }}
          onUpdateStatus={(payload) => statusMutation.mutate({ id: detail.id, ...payload })}
          isSaving={statusMutation.isPending}
          error={statusMutation.isError ? "Failed to update this SIM" : null}
        />
      )}

      {showForm && (
        <PhysicalSimFormModal
          initial={editing}
          onClose={closeForm}
          onSubmit={handleFormSubmit}
          isSaving={createMutation.isPending || updateMutation.isPending}
          error={formError}
        />
      )}
    </div>
  );
}

function PhysicalSimDetailModal({
  sim,
  canManage,
  canUpdateStatus,
  onClose,
  onEdit,
  onDelete,
  onUpdateStatus,
  isSaving,
  error,
}: {
  sim: PhysicalSimDetail;
  canManage: boolean;
  canUpdateStatus: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onUpdateStatus: (payload: { status: PhysicalSimStatus; deviceId?: string; note?: string }) => void;
  isSaving: boolean;
  error: string | null;
}) {
  const [nextStatus, setNextStatus] = useState<PhysicalSimStatus | "">("");
  const [device, setDevice] = useState<{ id: string; label: string } | null>(sim.device);
  const [note, setNote] = useState("");
  const options = canUpdateStatus ? [sim.status, ...(ALLOWED_TRANSITIONS[sim.status] ?? [])] : [];


  return (
    <dialog open className="modal modal-open">
      <div className="modal-box flex max-h-[85vh] max-w-lg flex-col gap-0 p-0">
        <div className="flex items-start justify-between border-b border-base-300 p-6 pb-4">
          <div>
            <h2 className="text-lg font-bold">{sim.internalId}</h2>
            <p className="caption">{sim.iccid ?? "No ICCID recorded"}</p>
          </div>
          <div className="flex items-center gap-1">
            {canManage && (
              <button onClick={onEdit} className="btn btn-ghost btn-sm">
                Edit
              </button>
            )}
            <button onClick={onClose} className="btn btn-ghost btn-sm btn-circle" aria-label="Close">
              ✕
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Field
              label="Status"
              // col-span-2 + whitespace-nowrap: LOGIN_NOT_AVAILABLE is much longer than every
              // other status - in a single narrow grid column it wraps, and since .badge has a
              // fixed height (not min-height), the wrapped second line overflows past the badge
              // and bleeds into the field below it (MSISDN) instead of pushing it down.
              value={
                <span className={`badge badge-sm whitespace-nowrap ${STATUS_BADGE[sim.status]}`}>{statusLabel(sim.status)}</span>
              }
              className="col-span-2"
            />
            <Field label="Assigned Device" value={sim.device?.label ?? "-"} />
            <Field label="MSISDN (Real)" value={sim.msisdn ?? "-"} />
            <Field label="Label MSISDN" value={sim.labelMsisdn ?? "-"} className={sim.labelMsisdn && sim.msisdn && sim.labelMsisdn !== sim.msisdn ? "text-warning" : undefined} />
            <Field label="Provider" value={sim.provider ?? "-"} />
            <Field label="Product" value={sim.product ?? "-"} />
            <Field label="Location / Dealer" value={sim.location ?? "-"} />
            <Field label="Location Desc" value={sim.locationDesc ?? "-"} />
            <Field label="Corporate Name" value={sim.corporateName ?? "-"} />
            <Field label="Segment" value={sim.segment ?? "-"} />
            <Field label="Received At" value={new Date(sim.receivedAt).toLocaleDateString("en-GB")} />
            <Field
              label="Provider Assign Date"
              value={sim.providerAssignedAt ? new Date(sim.providerAssignedAt).toLocaleDateString("en-GB") : "-"}
            />
            <Field label="SO/DO Reference" value={sim.soDoReference ?? "-"} />
            <Field label="AM/SM (Account Manager)" value={sim.accountManager ?? "-"} />
            <Field label="Handling Unit 1" value={sim.handlingUnit1 ?? "-"} />
            <Field label="Handling Unit 2" value={sim.handlingUnit2 ?? "-"} />
            <Field label="Material Code" value={sim.materialCode ?? "-"} />
            <Field label="Notes" value={sim.notes ?? "-"} className="col-span-2" />
          </dl>

          {sim.labelMsisdn && sim.msisdn && sim.labelMsisdn !== sim.msisdn && (
            <div role="alert" className="alert alert-warning py-2 text-sm">
              <span>The number printed on this card's label differs from its real MSISDN - double-check before handing it out.</span>
            </div>
          )}

          {canUpdateStatus && options.length > 0 ? (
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
                    {statusLabel(s)}{s === sim.status ? " (current status)" : ""}
                  </button>
                ))}
              </div>

              {nextStatus === "ASSIGNED" && (
                <DeviceCombobox
                  value={device}
                  onChange={setDevice}
                  slotType="physicalSim"
                  placeholder="Search device (e.g. Device-01)..."
                />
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
              {canUpdateStatus ? "No manual transitions are available for this status." : "You have read-only access to this SIM."}
            </p>
          )}

          {canManage && (
            <div className="border-t border-base-300 pt-4">
              <button onClick={onDelete} className="btn btn-ghost btn-xs text-error" disabled={sim.status === "ASSIGNED"}>
                Delete this SIM record
              </button>
            </div>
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
              disabled={!nextStatus || (nextStatus === "ASSIGNED" && !device) || isSaving}
              onClick={() =>
                nextStatus &&
                onUpdateStatus({ status: nextStatus, deviceId: device?.id, note: note.trim() || undefined })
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

function PhysicalSimFormModal({
  initial,
  onClose,
  onSubmit,
  isSaving,
  error,
}: {
  initial: PhysicalSim | null;
  onClose: () => void;
  onSubmit: (values: SimFormValues) => void;
  isSaving: boolean;
  error: string | null;
}) {
  const [values, setValues] = useState<SimFormValues>(
    initial
      ? {
          iccid: initial.iccid ?? "",
          msisdn: initial.msisdn ?? "",
          labelMsisdn: initial.labelMsisdn ?? "",
          provider: initial.provider ?? "",
          product: initial.product ?? "",
          materialCode: initial.materialCode ?? "",
          location: initial.location ?? "",
          locationDesc: initial.locationDesc ?? "",
          corporateName: initial.corporateName ?? "",
          segment: initial.segment ?? "",
          soDoReference: initial.soDoReference ?? "",
          accountManager: initial.accountManager ?? "",
          handlingUnit1: initial.handlingUnit1 ?? "",
          handlingUnit2: initial.handlingUnit2 ?? "",
          notes: initial.notes ?? "",
        }
      : EMPTY_FORM
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onSubmit(values);
  }

  function field(key: keyof SimFormValues, label: string, placeholder?: string) {
    return (
      <div>
        <label className="label py-1" htmlFor={key}>
          <span className="label-text">{label}</span>
        </label>
        <input
          id={key}
          value={values[key]}
          onChange={(e) => setValues({ ...values, [key]: e.target.value })}
          placeholder={placeholder}
          className="input input-bordered w-full"
        />
      </div>
    );
  }

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box max-h-[85vh] overflow-y-auto">
        <h3 className="text-lg font-bold">{initial ? `Edit ${initial.internalId}` : "Add SIM"}</h3>
        {!initial && (
          <p className="mt-1 text-xs text-base-content/50">
            The Internal SIM ID is auto-generated (e.g. SIM-000001). New records start as RECEIVED - update status
            from Detail once tested.
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            {field("iccid", "ICCID")}
            {field("msisdn", "MSISDN (Real)")}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {field("labelMsisdn", "Label MSISDN", "Number printed on the card, if different")}
            {field("location", "Location / Dealer")}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {field("provider", "Provider", "e.g. Acme Mobile")}
            {field("product", "Product", "e.g. Prepaid Plus")}
          </div>

          <details className="collapse-arrow collapse border border-base-300 bg-base-100">
            <summary className="collapse-title text-sm font-medium">Procurement details (optional)</summary>
            <div className="collapse-content space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {field("corporateName", "Corporate Name")}
                {field("segment", "Segment")}
              </div>
              <div className="grid grid-cols-2 gap-3">
                {field("soDoReference", "SO/DO Reference")}
                {field("accountManager", "AM/SM (Account Manager)")}
              </div>
              <div className="grid grid-cols-2 gap-3">
                {field("handlingUnit1", "Handling Unit 1")}
                {field("handlingUnit2", "Handling Unit 2")}
              </div>
              <div className="grid grid-cols-2 gap-3">
                {field("materialCode", "Material Code")}
                {field("locationDesc", "Location Desc")}
              </div>
            </div>
          </details>

          <div>
            <label className="label py-1" htmlFor="notes">
              <span className="label-text">Notes</span>
            </label>
            <textarea
              id="notes"
              value={values.notes}
              onChange={(e) => setValues({ ...values, notes: e.target.value })}
              className="textarea textarea-bordered w-full"
              rows={2}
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

function Field({ label, value, className }: { label: string; value: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="field-label">{label}</dt>
      <dd className="mt-0.5 text-sm [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}
