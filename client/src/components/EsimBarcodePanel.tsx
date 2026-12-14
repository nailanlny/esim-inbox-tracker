import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { api } from "../api/client";
import { gmailSearchUrl } from "../lib/gmail";
import { EsimBarcode, EsimBarcodeRequest, EsimDetail } from "../types";

// eSIM detail modal: every barcode the number has had (Barcode 1, 2, ...) and the
// "Request new barcode" flow - see server/src/lib/esimBarcode.ts.

type BarcodeImage = Pick<EsimBarcode, "qrImagePath" | "qrCodeData">;

function BarcodeImageBox({ barcode, fileName }: { barcode: BarcodeImage; fileName: string }) {
  if (barcode.qrImagePath) {
    return (
      <div className="rounded-box border border-base-300 bg-white p-2">
        {barcode.qrImagePath.startsWith("data:application/pdf") ? (
          <a
            href={barcode.qrImagePath}
            download={fileName}
            className="flex h-[120px] w-[120px] flex-col items-center justify-center gap-1 text-center"
          >
            <span className="text-3xl">📄</span>
            <span className="text-xs underline">Download PDF</span>
          </a>
        ) : (
          <img src={barcode.qrImagePath} alt="eSIM QR code" className="h-[120px] w-[120px] object-contain" />
        )}
      </div>
    );
  }
  if (barcode.qrCodeData) {
    return (
      <div className="rounded-box border border-base-300 bg-white p-2">
        <QRCodeSVG value={barcode.qrCodeData} size={120} />
      </div>
    );
  }
  return null;
}

// The QR beside the detail fields. With more than one barcode, buttons switch between them - the
// latest (current) one is shown first. Falls back to the eSIM's own fields while the detail
// (with its barcode history) is still loading, or for a record with no history row.
export function EsimBarcodeViewer({
  internalId,
  current,
  barcodes,
}: {
  internalId: string;
  current: BarcodeImage;
  barcodes: EsimBarcode[] | undefined;
}) {
  const list = barcodes ?? [];
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const latest = list[list.length - 1];
  const shown = list.find((b) => b.sequence === selectedSeq) ?? latest;

  if (!shown) {
    if (!current.qrImagePath && !current.qrCodeData) return null;
    return (
      <div className="flex shrink-0 flex-col items-center gap-1">
        <BarcodeImageBox barcode={current} fileName={`${internalId}-barcode.pdf`} />
        <p className="caption text-center">eSIM QR Code (from email)</p>
      </div>
    );
  }

  const isCurrent = shown === latest;
  return (
    <div className="flex w-[150px] shrink-0 flex-col items-center gap-1">
      <BarcodeImageBox barcode={shown} fileName={`${internalId}-barcode-${shown.sequence}.pdf`} />
      <p className="caption text-center">
        Barcode {shown.sequence}
        {list.length > 1 && (isCurrent ? " (current)" : " (old)")}
        <br />
        {new Date(shown.receivedAt).toLocaleDateString("en-GB")}
        {" · "}
        {shown.sourceEmailRef ? (
          <a href={gmailSearchUrl(shown.sourceEmailRef)} target="_blank" rel="noreferrer" className="link">
            email
          </a>
        ) : (
          "manual upload"
        )}
      </p>
      {!isCurrent && shown.activationCode && (
        <p className="caption break-all text-center" title="Activation code of this older barcode">
          {shown.activationCode}
        </p>
      )}
      {list.length > 1 && (
        <div className="flex flex-wrap justify-center gap-1" role="radiogroup" aria-label="Barcode">
          {list.map((b) => (
            <button
              key={b.id}
              type="button"
              role="radio"
              aria-checked={b === shown}
              onClick={() => setSelectedSeq(b.sequence)}
              className={`btn btn-xs ${b === shown ? "btn-primary" : "btn-outline"}`}
            >
              {b.sequence}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function daysSince(iso: string) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

export function openBarcodeRequest(requests: EsimBarcodeRequest[] | undefined) {
  return requests?.find((r) => !r.fulfilledAt && !r.cancelledAt) ?? null;
}

// "New Barcode" section: the open request (if any), the request form, and the flag the collector
// raises when a barcode arrives that needs checking.
export function EsimBarcodeRequestPanel({
  esim,
  detail,
  canRequest,
  canUpdate,
}: {
  esim: { id: string; needsNewBarcode: boolean; barcodeReviewNeeded: boolean; device: { label: string } | null };
  detail: EsimDetail | undefined;
  canRequest: boolean;
  canUpdate: boolean;
}) {
  const queryClient = useQueryClient();
  const [requesting, setRequesting] = useState(false);
  const [note, setNote] = useState("");
  const open = openBarcodeRequest(detail?.barcodeRequests);
  const reviewNeeded = detail?.barcodeReviewNeeded ?? esim.barcodeReviewNeeded;
  const needsNewBarcode = detail?.needsNewBarcode ?? esim.needsNewBarcode;
  // Latest collector note explaining the flag ("New barcode received ... - check", or the QR of
  // the provider's email couldn't be read).
  const reviewNote = detail?.statusHistory?.find((h) => /^New barcode (received|email)/.test(h.note ?? ""))?.note;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["esims"] });
    queryClient.invalidateQueries({ queryKey: ["esim", esim.id] });
  };
  const requestMutation = useMutation({
    mutationFn: async () => api.post(`/esims/${esim.id}/barcode-requests`, { note: note.trim() || undefined }),
    onSuccess: () => {
      setRequesting(false);
      setNote("");
      refresh();
    },
  });
  const cancelMutation = useMutation({
    mutationFn: async (requestId: string) => api.post(`/esims/${esim.id}/barcode-requests/${requestId}/cancel`),
    onSuccess: refresh,
  });
  const reviewMutation = useMutation({
    mutationFn: async () => api.post(`/esims/${esim.id}/barcode-review/resolve`),
    onSuccess: refresh,
  });
  const error = [requestMutation, cancelMutation, reviewMutation].find((m) => m.isError)?.error as any;

  if (!open && !reviewNeeded && !needsNewBarcode && !canRequest && !canUpdate) return null;

  return (
    <div className="space-y-2 border-t border-base-300 pt-4">
      <p className="text-sm font-semibold">New Barcode</p>

      {reviewNeeded && (
        <div role="alert" className="alert alert-warning flex-col items-start gap-2 py-2 text-xs">
          <span>{reviewNote ?? "A new barcode arrived that needs checking."}</span>
          {canUpdate && (
            <button
              type="button"
              disabled={reviewMutation.isPending}
              onClick={() => reviewMutation.mutate()}
              className="btn btn-xs"
            >
              Mark checked
            </button>
          )}
        </div>
      )}

      {open ? (
        <div className="flex items-start justify-between gap-2 rounded-box border border-base-300 p-3 text-sm">
          <span>
            Requested {new Date(open.requestedAt).toLocaleDateString("en-GB")} ({daysSince(open.requestedAt)} days ago)
            {open.requestedBy ? ` by ${open.requestedBy.name}` : ""}
            {open.note ? ` - ${open.note}` : ""}. Waiting for the provider.
          </span>
          {canRequest && (
            <button
              type="button"
              disabled={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate(open.id)}
              className="btn btn-ghost btn-xs"
            >
              Cancel request
            </button>
          )}
        </div>
      ) : !canRequest ? (
        needsNewBarcode && <p className="caption">Taken out of its device - needs a new barcode.</p>
      ) : !requesting ? (
        <div className="space-y-1">
          {needsNewBarcode && <p className="caption">Taken out of its device - the current barcode can't be installed again.</p>}
          <button type="button" onClick={() => setRequesting(true)} className="btn btn-outline btn-sm">
            Request new barcode
          </button>
        </div>
      ) : (
        <div className="space-y-2 rounded-box border border-base-300 p-3">
          {esim.device && (
            <div role="alert" className="alert alert-warning py-2 text-xs">
              <span>
                This eSIM is still recorded in {esim.device.label}. A new barcode usually deactivates the profile
                installed there.
              </span>
            </div>
          )}
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Notes (optional), e.g. operator X needs it for OTP"
            className="textarea textarea-bordered w-full text-sm"
            rows={2}
          />
          <p className="caption">
            Forward the request to the provider yourself - the "Waiting for barcode" filter + Export gives the list.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={requestMutation.isPending}
              onClick={() => requestMutation.mutate()}
              className="btn btn-primary btn-sm flex-1"
            >
              {requestMutation.isPending && <span className="loading loading-spinner loading-xs" />}
              Request
            </button>
            <button type="button" onClick={() => setRequesting(false)} className="btn btn-ghost btn-sm">
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="alert alert-error py-2 text-xs">
          <span>{error?.response?.data?.error ?? "Something went wrong"}</span>
        </div>
      )}

      {canUpdate && <UploadNewBarcode esimId={esim.id} deviceLabel={esim.device?.label ?? null} onDone={refresh} />}
    </div>
  );
}

// The provider handed the new barcode over outside the collector (a file sent by hand, or an
// email whose QR couldn't be read) - see POST /esims/:id/barcodes.
function UploadNewBarcode({ esimId, deviceLabel, onDone }: { esimId: string; deviceLabel: string | null; onDone: () => void }) {
  const [openForm, setOpenForm] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [activationCode, setActivationCode] = useState("");
  const [smDpAddress, setSmDpAddress] = useState("");
  const [note, setNote] = useState("");
  const upload = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("qrImage", file!);
      if (activationCode.trim()) form.append("activationCode", activationCode.trim());
      if (smDpAddress.trim()) form.append("smDpAddress", smDpAddress.trim());
      if (note.trim()) form.append("note", note.trim());
      return api.post(`/esims/${esimId}/barcodes`, form);
    },
    onSuccess: () => {
      setOpenForm(false);
      setFile(null);
      setActivationCode("");
      setSmDpAddress("");
      setNote("");
      onDone();
    },
  });

  if (!openForm) {
    return (
      <button type="button" onClick={() => setOpenForm(true)} className="btn btn-ghost btn-sm">
        Upload new barcode (file from provider)
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-box border border-base-300 p-3">
      <p className="caption">
        For a barcode the provider sent by hand, or an email whose QR couldn't be read. It becomes the current barcode;
        the old one stays in the history.
        {deviceLabel ? ` This eSIM is still recorded in ${deviceLabel} - its status won't change.` : " Status goes back to Available."}
      </p>
      <input
        type="file"
        accept="image/*,application/pdf"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        className="file-input file-input-bordered file-input-sm w-full"
        aria-label="Barcode file (image or PDF)"
      />
      <input
        value={activationCode}
        onChange={(e) => setActivationCode(e.target.value)}
        placeholder="Activation code (optional)"
        className="input input-bordered input-sm w-full"
      />
      <input
        value={smDpAddress}
        onChange={(e) => setSmDpAddress(e.target.value)}
        placeholder="SM-DP+ address (optional)"
        className="input input-bordered input-sm w-full"
      />
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Notes (optional)"
        className="input input-bordered input-sm w-full"
      />
      {upload.isError && (
        <div role="alert" className="alert alert-error py-2 text-xs">
          <span>{(upload.error as any)?.response?.data?.error ?? "Upload failed"}</span>
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!file || upload.isPending}
          onClick={() => upload.mutate()}
          className="btn btn-primary btn-sm flex-1"
        >
          {upload.isPending && <span className="loading loading-spinner loading-xs" />}
          Upload
        </button>
        <button type="button" onClick={() => setOpenForm(false)} className="btn btn-ghost btn-sm">
          Cancel
        </button>
      </div>
    </div>
  );
}
