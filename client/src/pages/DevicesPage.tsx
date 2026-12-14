import { ChangeEvent, FormEvent, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { BrandCombobox } from "../components/BrandCombobox";
import { DeviceCombobox } from "../components/DeviceCombobox";
import { PageSizeSelect } from "../components/PageSizeSelect";
import { Device, DeviceDetail } from "../types";
import { statusLabel } from "../lib/statusLabel";
import { toastError } from "../components/Toast";
import { confirmDialog } from "../components/ConfirmDialog";

interface DeviceListResponse {
  items: Device[];
  total: number;
  page: number;
  pageSize: number;
}

interface DeviceImportResult {
  created: number;
  skipped: number;
  errors: { row: number; message: string }[];
}

interface DeviceFormValues {
  label: string;
  brand: string;
  model: string;
  serialNumber: string;
  imei: string;
  eid: string;
  esimSlotCount: number;
  physicalSimSlotCount: number;
  notes: string;
}

const EMPTY_FORM: DeviceFormValues = {
  label: "",
  brand: "",
  model: "",
  serialNumber: "",
  imei: "",
  eid: "",
  esimSlotCount: 1,
  physicalSimSlotCount: 1,
  notes: "",
};

// Roles allowed to create/edit/delete devices - OPERATIONS_ADMIN and USER have read-only access.
const CAN_MANAGE_DEVICES = ["SUPER_ADMIN", "ADMIN"];

// Mirrors ESIM_SLOT_UNLIMITED in server/src/constants.ts (no shared package between client/server).
// Some devices (e.g. an emulator host) have no fixed eSIM profile limit - this sentinel is shown
// in the UI as "8/∞" instead of a slot count.
const ESIM_SLOT_UNLIMITED = -1;
// Mirrors PHYSICAL_SIM_SLOT_UNLIMITED in server/src/constants.ts - same "no cap" sentinel for the
// physical nano-SIM tray count.
const PHYSICAL_SIM_SLOT_UNLIMITED = -1;

// A failed zod validation comes back as { formErrors, fieldErrors } rather than a string - show its
// first message instead of rendering the object.
function saveErrorMessage(err: any): string {
  const error = err?.response?.data?.error;
  if (typeof error === "string") return error;
  const fieldMessage = Object.values(error?.fieldErrors ?? {}).flat()[0];
  return typeof fieldMessage === "string" ? fieldMessage : "Failed to save device";
}

// Same rule as the server: spaces/dashes are ignored, then it must be exactly `length` digits.
function digitIdError(name: string, value: string, length: number): string | null {
  const digits = value.replace(/[\s-]/g, "");
  if (digits === "" || (digits.length === length && /^\d+$/.test(digits))) return null;
  return `${name} must be ${length} digits (now ${digits.length})`;
}

export function DevicesPage() {
  const { user } = useAuth();
  const canManage = Boolean(user && CAN_MANAGE_DEVICES.includes(user.role));
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [editing, setEditing] = useState<Device | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState<DeviceImportResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["devices", { search, page, pageSize }],
    queryFn: async () =>
      (
        await api.get<DeviceListResponse>("/devices", {
          params: { search: search || undefined, page, pageSize },
        })
      ).data,
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["devices"] });
    queryClient.invalidateQueries({ queryKey: ["esims"] });
  };

  const createMutation = useMutation({
    mutationFn: async (payload: Partial<DeviceFormValues>) => (await api.post("/devices", payload)).data,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err: any) => setFormError(saveErrorMessage(err)),
  });

  const updateMutation = useMutation({
    mutationFn: async (payload: Partial<DeviceFormValues> & { id: string }) =>
      (await api.patch(`/devices/${payload.id}`, payload)).data,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err: any) => setFormError(saveErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/devices/${id}`),
    onSuccess: invalidate,
    onError: (err: any) => toastError(err, "Couldn't delete device"),
  });

  function openCreate() {
    setEditing(null);
    setFormError(null);
    setShowForm(true);
  }

  function openEdit(device: Device) {
    setEditing(device);
    setFormError(null);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditing(null);
    setFormError(null);
  }

  async function handleDownloadTemplate() {
    const response = await api.get("/devices/import-template", { responseType: "blob" });
    const url = window.URL.createObjectURL(new Blob([response.data]));
    const link = document.createElement("a");
    link.href = url;
    link.download = "device-import-template.xlsx";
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
      const { data } = await api.post<DeviceImportResult>("/devices/import", formData);
      setImportResult(data);
      invalidate();
    } catch (err: any) {
      toastError(err, "Couldn't import devices");
    } finally {
      setIsImporting(false);
    }
  }

  function handleSubmit(values: DeviceFormValues) {
    setFormError(null);
    const payload = {
      brand: values.brand || undefined,
      model: values.model || undefined,
      serialNumber: values.serialNumber || undefined,
      // Sent even when empty: the server turns "" into null, so Edit can clear a wrong number.
      imei: values.imei,
      eid: values.eid,
      esimSlotCount: Number(values.esimSlotCount) || 1,
      physicalSimSlotCount: Number(values.physicalSimSlotCount) || 0,
      notes: values.notes || undefined,
    };
    if (editing) {
      // Label is auto-generated on create, but stays editable afterward (read-update).
      updateMutation.mutate({ id: editing.id, ...payload, label: values.label });
    } else {
      createMutation.mutate(payload);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Device</h1>
          <p className="text-sm text-base-content/50">
            Manage the list of devices and track occupied/free eSIM slots.
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleDownloadTemplate}
              className="btn btn-outline btn-sm"
              title="Download the Excel template for bulk device import"
            >
              Download Template
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={isImporting}
              className="btn btn-outline btn-sm"
              title="Import devices in bulk from an Excel (.xlsx) file"
            >
              {isImporting && <span className="loading loading-spinner loading-xs" />}
              Import Excel
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={handleImportFile}
            />
            <button onClick={openCreate} className="btn btn-primary btn-sm">
              + Add Device
            </button>
          </div>
        )}
      </div>

      {importResult && (
        <div
          role="alert"
          className={`alert ${importResult.errors.length > 0 ? "alert-warning" : "alert-success"} items-start text-sm`}
        >
          <div className="flex-1">
            <p>
              Imported <strong>{importResult.created}</strong> device(s)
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

      <input
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
        placeholder="Search device, serial number, MSISDN, or eSIM/SIM ID..."
        className="input input-bordered input-sm w-full max-w-sm"
      />

      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
        <table className="table">
          <thead>
            <tr>
              <th>Device</th>
              <th>Brand / Model</th>
              <th>Serial Number</th>
              <th>eSIM Slots</th>
              <th>Physical SIM Slots</th>
              <th className="sticky right-0 border-l border-base-300 bg-base-100"></th>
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
                  No devices yet.
                </td>
              </tr>
            )}
            {data?.items.map((device) => (
              <tr key={device.id}>
                <td className="font-medium">
                  <button onClick={() => setViewingId(device.id)} className="link link-hover text-left">
                    {device.label}
                  </button>
                </td>
                <td className="text-base-content/60">
                  {[device.brand, device.model].filter(Boolean).join(" ") || "-"}
                </td>
                <td className="text-base-content/60">{device.serialNumber ?? "-"}</td>
                <td>
                  {device.esimSlotCount === ESIM_SLOT_UNLIMITED ? (
                    <div className="flex items-center gap-2">
                      <progress className="progress progress-primary w-16" value={1} max={1} />
                      <span className="text-xs text-base-content/60">{device.occupiedEsimSlots}/∞ slots used</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <progress
                        className={`progress w-16 ${device.availableEsimSlots === 0 ? "progress-warning" : "progress-primary"}`}
                        value={device.occupiedEsimSlots}
                        max={device.esimSlotCount}
                      />
                      <span className="text-xs text-base-content/60">
                        {device.occupiedEsimSlots}/{device.esimSlotCount} slots used
                      </span>
                    </div>
                  )}
                </td>
                <td className="text-base-content/60">
                  {device.physicalSimSlotCount === PHYSICAL_SIM_SLOT_UNLIMITED ? "∞" : device.physicalSimSlotCount}
                </td>
                <td className="sticky right-0 border-l border-base-300 bg-base-100 text-right">
                  {canManage && (
                    <div className="flex justify-end gap-2">
                      <button onClick={() => openEdit(device)} className="btn btn-ghost btn-xs">
                        Edit
                      </button>
                      <button
                        onClick={async () => {
                          if (await confirmDialog({ title: `Delete device "${device.label}"?`, confirmLabel: "Delete", danger: true })) deleteMutation.mutate(device.id);
                        }}
                        className="btn btn-ghost btn-xs text-error"
                        disabled={device.occupiedEsimSlots > 0}
                        title={device.occupiedEsimSlots > 0 ? "Unassign its eSIMs first" : undefined}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data && data.total > 0 && (
        <div className="flex items-center justify-between text-sm text-base-content/50">
          <span>
            Page {data.page} of {totalPages} ({data.total} devices)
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

      {showForm && (
        <DeviceFormModal
          initial={editing}
          onClose={closeForm}
          onSubmit={handleSubmit}
          isSaving={createMutation.isPending || updateMutation.isPending}
          error={formError}
        />
      )}

      {viewingId && (
        <DeviceDetailModal deviceId={viewingId} canManage={canManage} onClose={() => setViewingId(null)} />
      )}
    </div>
  );
}

function DeviceFormModal({
  initial,
  onClose,
  onSubmit,
  isSaving,
  error,
}: {
  initial: Device | null;
  onClose: () => void;
  onSubmit: (values: DeviceFormValues) => void;
  isSaving: boolean;
  error: string | null;
}) {
  const [values, setValues] = useState<DeviceFormValues>(
    initial
      ? {
          label: initial.label,
          brand: initial.brand ?? "",
          model: initial.model ?? "",
          serialNumber: initial.serialNumber ?? "",
          imei: initial.imei ?? "",
          eid: initial.eid ?? "",
          esimSlotCount: initial.esimSlotCount,
          physicalSimSlotCount: initial.physicalSimSlotCount,
          notes: initial.notes ?? "",
        }
      : EMPTY_FORM
  );

  const [localError, setLocalError] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const idError = digitIdError("IMEI", values.imei, 15) ?? digitIdError("EID", values.eid, 32);
    setLocalError(idError);
    if (idError) return;
    onSubmit(values);
  }

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box">
        <h3 className="text-lg font-bold">{initial ? "Edit Device" : "Add Device"}</h3>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {initial ? (
            <div>
              <label className="label py-1" htmlFor="label">
                <span className="label-text">Label / Device Name *</span>
              </label>
              <input
                id="label"
                required
                autoFocus
                value={values.label}
                onChange={(e) => setValues({ ...values, label: e.target.value })}
                placeholder="e.g. Device-01"
                className="input input-bordered w-full"
              />
            </div>
          ) : (
            <p className="caption">
              The device label will be auto-generated from brand/model/serial number (e.g.
              SAMS-A54-7890) and can be renamed later from Edit.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label py-1" htmlFor="brand">
                <span className="label-text">Brand</span>
              </label>
              <BrandCombobox
                value={values.brand}
                onChange={(brand) => setValues({ ...values, brand })}
              />
            </div>
            <div>
              <label className="label py-1" htmlFor="model">
                <span className="label-text">Model</span>
              </label>
              <input
                id="model"
                value={values.model}
                onChange={(e) => setValues({ ...values, model: e.target.value })}
                className="input input-bordered w-full"
              />
            </div>
          </div>

          <div>
            <label className="label py-1" htmlFor="serialNumber">
              <span className="label-text">Serial Number</span>
            </label>
            <input
              id="serialNumber"
              value={values.serialNumber}
              onChange={(e) => setValues({ ...values, serialNumber: e.target.value })}
              className="input input-bordered w-full"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label py-1" htmlFor="imei">
                <span className="label-text">IMEI</span>
              </label>
              <input
                id="imei"
                inputMode="numeric"
                value={values.imei}
                onChange={(e) => setValues({ ...values, imei: e.target.value })}
                placeholder="15 digits"
                className="input input-bordered w-full font-mono"
              />
            </div>
            <div>
              <label className="label py-1" htmlFor="eid">
                <span className="label-text">EID</span>
              </label>
              <input
                id="eid"
                inputMode="numeric"
                value={values.eid}
                onChange={(e) => setValues({ ...values, eid: e.target.value })}
                placeholder="32 digits"
                className="input input-bordered w-full font-mono"
              />
            </div>
          </div>
          <p className="caption">Dial *#06# on the phone to see its IMEI and EID.</p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label py-1" htmlFor="esimSlotCount">
                <span className="label-text">eSIM Slots</span>
              </label>
              <input
                id="esimSlotCount"
                type="number"
                min={1}
                max={10}
                required={values.esimSlotCount !== ESIM_SLOT_UNLIMITED}
                disabled={values.esimSlotCount === ESIM_SLOT_UNLIMITED}
                value={values.esimSlotCount === ESIM_SLOT_UNLIMITED ? "" : values.esimSlotCount}
                onChange={(e) => setValues({ ...values, esimSlotCount: Number(e.target.value) })}
                className="input input-bordered w-full"
              />
              <label className="label cursor-pointer justify-start gap-2 py-1">
                <input
                  type="checkbox"
                  checked={values.esimSlotCount === ESIM_SLOT_UNLIMITED}
                  onChange={(e) =>
                    setValues({ ...values, esimSlotCount: e.target.checked ? ESIM_SLOT_UNLIMITED : 1 })
                  }
                  className="checkbox checkbox-sm"
                />
                <span className="label-text text-xs">Unlimited (∞)</span>
              </label>
              <p className="mt-1 text-xs text-base-content/40">How many eSIM profiles this device can hold.</p>
            </div>
            <div>
              <label className="label py-1" htmlFor="physicalSimSlotCount">
                <span className="label-text">Physical SIM Slots</span>
              </label>
              <input
                id="physicalSimSlotCount"
                type="number"
                min={0}
                max={2}
                required={values.physicalSimSlotCount !== PHYSICAL_SIM_SLOT_UNLIMITED}
                disabled={values.physicalSimSlotCount === PHYSICAL_SIM_SLOT_UNLIMITED}
                value={values.physicalSimSlotCount === PHYSICAL_SIM_SLOT_UNLIMITED ? "" : values.physicalSimSlotCount}
                onChange={(e) => setValues({ ...values, physicalSimSlotCount: Number(e.target.value) })}
                className="input input-bordered w-full"
              />
              <label className="label cursor-pointer justify-start gap-2 py-1">
                <input
                  type="checkbox"
                  checked={values.physicalSimSlotCount === PHYSICAL_SIM_SLOT_UNLIMITED}
                  onChange={(e) =>
                    setValues({
                      ...values,
                      physicalSimSlotCount: e.target.checked ? PHYSICAL_SIM_SLOT_UNLIMITED : 1,
                    })
                  }
                  className="checkbox checkbox-sm"
                />
                <span className="label-text text-xs">Unlimited (∞)</span>
              </label>
              <p className="mt-1 text-xs text-base-content/40">Physical nano-SIM trays (max 2).</p>
            </div>
          </div>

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

          {(localError ?? error) && (
            <div role="alert" className="alert alert-error py-2 text-sm">
              <span>{localError ?? error}</span>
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

// A slot's linked item is either an eSIM or a physical SIM - both come back from the device
// detail endpoint with the same shape (id/internalId/status/msisdn), so one row renderer covers
// both sections below.
type LinkedSlotItem = { id: string; internalId: string; status: string; msisdn: string | null };
type SlotKind = "esim" | "physicalSim";

// Device menu > click a device: shows what's currently linked to each slot type, with "Change"
// (move it to a different device without resolving its status first) and "Unlink" (free it back
// to AVAILABLE) shortcuts - so Ops doesn't have to leave this modal and go find the SIM in
// Inventory/SIM Inventory just to move or free it.
function DeviceDetailModal({
  deviceId,
  canManage,
  onClose,
}: {
  deviceId: string;
  canManage: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [changing, setChanging] = useState<{ kind: SlotKind; id: string } | null>(null);
  const [changeTarget, setChangeTarget] = useState<{ id: string; label: string } | null>(null);

  const { data: device, isLoading, isError } = useQuery({
    queryKey: ["device", deviceId],
    queryFn: async () => (await api.get<DeviceDetail>(`/devices/${deviceId}`)).data,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["devices"] });
    queryClient.invalidateQueries({ queryKey: ["device", deviceId] });
    queryClient.invalidateQueries({ queryKey: ["esims"] });
    queryClient.invalidateQueries({ queryKey: ["physical-sims"] });
  };

  function endpointFor(kind: SlotKind, id: string) {
    return kind === "esim" ? `/esims/${id}/status` : `/physical-sims/${id}/status`;
  }

  const unlinkMutation = useMutation({
    mutationFn: async ({ kind, id }: { kind: SlotKind; id: string }) =>
      (await api.patch(endpointFor(kind, id), { status: "AVAILABLE" })).data,
    onSuccess: invalidate,
    onError: (err: any) => toastError(err, "Couldn't unlink"),
  });

  const changeMutation = useMutation({
    mutationFn: async ({
      kind,
      id,
      status,
      newDeviceId,
    }: {
      kind: SlotKind;
      id: string;
      status: string;
      newDeviceId: string;
    }) => (await api.patch(endpointFor(kind, id), { status, deviceId: newDeviceId })).data,
    onSuccess: () => {
      invalidate();
      setChanging(null);
      setChangeTarget(null);
    },
    onError: (err: any) => toastError(err, "Couldn't change device"),
  });

  const isBusy = unlinkMutation.isPending || changeMutation.isPending;

  // "Currently linked" = still occupying a slot (ASSIGNED/LOGIN_NOT_AVAILABLE) - the detail
  // endpoint also returns this device's full history, which isn't shown here.
  const linkedEsims = (device?.esims ?? []).filter(
    (e) => e.status === "ASSIGNED" || e.status === "LOGIN_NOT_AVAILABLE"
  );
  const linkedPhysicalSims = (device?.physicalSims ?? []).filter(
    (s) => s.status === "ASSIGNED" || s.status === "LOGIN_NOT_AVAILABLE"
  );

  function startChange(kind: SlotKind, id: string) {
    setChanging({ kind, id });
    setChangeTarget(null);
  }

  function cancelChange() {
    setChanging(null);
    setChangeTarget(null);
  }

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box max-w-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold">{device?.label ?? "Loading..."}</h3>
            {device && (
              <p className="caption">
                {[device.brand, device.model].filter(Boolean).join(" ") || "-"}
                {device.serialNumber ? ` · SN ${device.serialNumber}` : ""}
              </p>
            )}
            {device && (device.imei || device.eid) && (
              <p className="caption break-all font-mono">
                {[device.imei && `IMEI ${device.imei}`, device.eid && `EID ${device.eid}`].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>
          <button onClick={onClose} className="btn btn-ghost btn-sm btn-circle" aria-label="Close">
            ✕
          </button>
        </div>

        {isLoading && <p className="mt-4 text-sm text-base-content/40">Loading...</p>}
        {isError && <p role="alert" className="mt-4 text-sm text-error">Couldn't load device details. Close and try again.</p>}

        {device && (
          <div className="mt-4 space-y-4">
            <SlotSection
              title="eSIM"
              kind="esim"
              items={linkedEsims}
              occupied={device.occupiedEsimSlots}
              slotCount={device.esimSlotCount}
              unlimited={device.esimSlotCount === ESIM_SLOT_UNLIMITED}
              canManage={canManage}
              changing={changing}
              changeTarget={changeTarget}
              onChangeTargetChange={setChangeTarget}
              onStartChange={(id) => startChange("esim", id)}
              onCancelChange={cancelChange}
              onConfirmChange={(id, status) =>
                changeTarget &&
                changeMutation.mutate({ kind: "esim", id, status, newDeviceId: changeTarget.id })
              }
              onUnlink={async (id) => {
                if (await confirmDialog({ title: "Unlink this eSIM from the device?", message: "It will become Available again.", confirmLabel: "Unlink" })) {
                  unlinkMutation.mutate({ kind: "esim", id });
                }
              }}
              isSaving={isBusy}
            />

            <SlotSection
              title="Physical SIM"
              kind="physicalSim"
              items={linkedPhysicalSims}
              occupied={device.occupiedPhysicalSimSlots}
              slotCount={device.physicalSimSlotCount}
              unlimited={device.physicalSimSlotCount === PHYSICAL_SIM_SLOT_UNLIMITED}
              canManage={canManage}
              changing={changing}
              changeTarget={changeTarget}
              onChangeTargetChange={setChangeTarget}
              onStartChange={(id) => startChange("physicalSim", id)}
              onCancelChange={cancelChange}
              onConfirmChange={(id, status) =>
                changeTarget &&
                changeMutation.mutate({ kind: "physicalSim", id, status, newDeviceId: changeTarget.id })
              }
              onUnlink={async (id) => {
                if (await confirmDialog({ title: "Unlink this physical SIM from the device?", message: "It will become Available again.", confirmLabel: "Unlink" })) {
                  unlinkMutation.mutate({ kind: "physicalSim", id });
                }
              }}
              isSaving={isBusy}
            />
          </div>
        )}

        <div className="modal-action">
          <button onClick={onClose} className="btn btn-ghost">
            Close
          </button>
        </div>
      </div>
      <label className="modal-backdrop" onClick={onClose}>
        <button>close</button>
      </label>
    </dialog>
  );
}

function SlotSection({
  title,
  kind,
  items,
  occupied,
  slotCount,
  unlimited,
  canManage,
  changing,
  changeTarget,
  onChangeTargetChange,
  onStartChange,
  onCancelChange,
  onConfirmChange,
  onUnlink,
  isSaving,
}: {
  title: string;
  kind: SlotKind;
  items: LinkedSlotItem[];
  occupied: number;
  slotCount: number;
  unlimited: boolean;
  canManage: boolean;
  changing: { kind: SlotKind; id: string } | null;
  changeTarget: { id: string; label: string } | null;
  onChangeTargetChange: (device: { id: string; label: string } | null) => void;
  onStartChange: (id: string) => void;
  onCancelChange: () => void;
  onConfirmChange: (id: string, status: string) => void;
  onUnlink: (id: string) => void;
  isSaving: boolean;
}) {
  return (
    <div className="space-y-2 rounded-box border border-base-300 p-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">{title}</p>
        <span className="text-xs text-base-content/50">
          {occupied}/{unlimited ? "∞" : slotCount} used
        </span>
      </div>

      {items.length === 0 ? (
        <p className="caption">None linked.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => {
            const isChangingThis = changing?.kind === kind && changing.id === item.id;
            return (
              <li key={item.id} className="rounded-box border border-base-300 p-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{item.internalId}</p>
                    <p className="truncate text-xs text-base-content/50">
                      {item.msisdn ?? "-"} · <span className="badge badge-xs badge-ghost">{statusLabel(item.status)}</span>
                    </p>
                  </div>
                  {canManage && !isChangingThis && (
                    <div className="flex shrink-0 gap-1">
                      <button onClick={() => onStartChange(item.id)} className="btn btn-outline btn-xs">
                        Change
                      </button>
                      <button
                        onClick={() => onUnlink(item.id)}
                        disabled={isSaving}
                        className="btn btn-outline btn-error btn-xs"
                      >
                        Unlink
                      </button>
                    </div>
                  )}
                </div>

                {isChangingThis && (
                  <div className="mt-2 space-y-2 border-t border-base-300 pt-2">
                    <DeviceCombobox
                      value={changeTarget}
                      onChange={onChangeTargetChange}
                      slotType={kind}
                      placeholder="Search new device..."
                    />
                    <div className="flex justify-end gap-2">
                      <button onClick={onCancelChange} className="btn btn-ghost btn-xs">
                        Cancel
                      </button>
                      <button
                        disabled={!changeTarget || isSaving}
                        onClick={() => onConfirmChange(item.id, item.status)}
                        className="btn btn-primary btn-xs"
                      >
                        {isSaving && <span className="loading loading-spinner loading-xs" />}
                        Move
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
