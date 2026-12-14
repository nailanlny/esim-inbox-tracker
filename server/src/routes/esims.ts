import { Router } from "express";
import ExcelJS from "exceljs";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { ALLOWED_MANUAL_TRANSITIONS, ESIM_SLOT_UNLIMITED, ESIM_STATUSES, IN_DEVICE_STATUSES, ROLE_GROUPS } from "../constants";
import { parseStatusFilter } from "../lib/statusFilter";
import { receivedInPeriodWhere } from "../lib/segments";
import { OPEN_BARCODE_REQUEST, recordBarcode } from "../lib/esimBarcode";

export const esimsRouter = Router();

const SORTABLE_FIELDS = ["createdAt", "receivedAt", "internalId", "lastUpdated", "msisdn"] as const;

const listQuerySchema = z.object({
  status: z.string().optional(), // comma-separated EsimStatus values (multi-select filter)
  search: z.string().trim().optional(),
  provider: z.string().trim().optional(),
  deviceIds: z.string().trim().optional(), // comma-separated Device ids (multi-select filter)
  // Barcode lifecycle (see EsimBarcode/EsimBarcodeRequest):
  // - released: taken out of its device, so its QR can't be re-installed - needs a new barcode
  // - waiting: a new barcode was requested and hasn't arrived yet (the list to forward to the provider)
  // - review: a new barcode arrived that Ops should check (unrequested, or eSIM still in a device)
  barcode: z.enum(["released", "waiting", "review"]).optional(),
  // Received At range (ISO), as Overview's "Received in period" links it.
  receivedFrom: z.string().datetime().optional(),
  receivedTo: z.string().datetime().optional(),
  sortBy: z.enum(SORTABLE_FIELDS).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// LOGIN_NOT_AVAILABLE / OTP_NOT_RECEIVED are included here too: the number is still physically in its
// device, just failed its last activation attempt - it shouldn't free the slot up for another eSIM.
const OCCUPYING_STATUSES = IN_DEVICE_STATUSES;

const OPEN_REQUEST_SELECT = { id: true, note: true, requestedAt: true, requestedBy: { select: { name: true } } } as const;

function buildEsimWhere(params: {
  status?: string;
  search?: string;
  provider?: string;
  deviceIds?: string;
  barcode?: string;
  receivedFrom?: string;
  receivedTo?: string;
}) {
  const statuses = parseStatusFilter(params.status);
  const where: Record<string, unknown> = {};
  if (statuses) where.status = { in: statuses };
  if (params.provider) where.provider = { contains: params.provider, mode: "insensitive" };
  if (params.deviceIds) where.deviceId = { in: params.deviceIds.split(",").filter(Boolean) };
  Object.assign(where, receivedInPeriodWhere(params.receivedFrom, params.receivedTo));
  if (params.barcode === "released") where.needsNewBarcode = true;
  if (params.barcode === "waiting") where.barcodeRequests = { some: OPEN_BARCODE_REQUEST };
  if (params.barcode === "review") where.barcodeReviewNeeded = true;
  if (params.search) {
    where.OR = [
      { internalId: { contains: params.search, mode: "insensitive" } },
      { msisdn: { contains: params.search, mode: "insensitive" } },
      { iccid: { contains: params.search, mode: "insensitive" } },
      { providerRef: { contains: params.search, mode: "insensitive" } },
    ];
  }
  return where;
}

// Inventory table with filter/search by Status (multi-select), Internal
// eSIM ID, or Provider
esimsRouter.get("/", requireAuth, async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const { status, search, provider, deviceIds, barcode, receivedFrom, receivedTo, sortBy, sortOrder, page, pageSize } = parsed.data;
  const where = buildEsimWhere({ status, search, provider, deviceIds, barcode, receivedFrom, receivedTo });

  const [items, total] = await Promise.all([
    prisma.esim.findMany({
      where,
      include: {
        device: { select: { id: true, label: true } },
        // Latest note (e.g. why an eSIM was marked FAILED) surfaced directly on the inventory
        // table, so Ops doesn't have to open Logs to see the reason for the current status.
        statusHistory: { orderBy: { changedAt: "desc" }, take: 1, select: { note: true } },
        barcodeRequests: { where: OPEN_BARCODE_REQUEST, take: 1, select: OPEN_REQUEST_SELECT },
        _count: { select: { barcodes: true } },
      },
      // `id` as a tie-breaker keeps pagination stable when many rows share the same sortBy value
      // (e.g. a burst of eSIMs collected in the same sync all have the same receivedAt/createdAt
      // second) - without it, skip/take ordering isn't guaranteed, so paging could duplicate or
      // skip rows.
      orderBy: [{ [sortBy]: sortOrder }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.esim.count({ where }),
  ]);

  const itemsWithNote = items.map(({ statusHistory, barcodeRequests, _count, ...esim }) => ({
    ...esim,
    note: statusHistory[0]?.note ?? null,
    openBarcodeRequest: barcodeRequests[0] ?? null,
    barcodeCount: _count.barcodes,
  }));

  res.json({ items: itemsWithNote, total, page, pageSize });
});

// Export the currently filtered inventory (e.g. FAILED/INVALID/DUPLICATE eSIMs that need to be
// reported back to the provider) as an Excel workbook. Lives on Inventory rather than Logs, since
// this is a deliberate reporting action, not something that should risk a stray click on a log row.
esimsRouter.get("/export", requireAuth, async (req, res) => {
  const parsed = listQuerySchema.pick({ status: true, search: true, provider: true, deviceIds: true, barcode: true, receivedFrom: true, receivedTo: true }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const where = buildEsimWhere(parsed.data);

  const items = await prisma.esim.findMany({
    where,
    include: {
      device: { select: { label: true } },
      barcodeRequests: { where: OPEN_BARCODE_REQUEST, take: 1, select: OPEN_REQUEST_SELECT },
    },
    orderBy: { createdAt: "desc" },
  });

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("eSIM Inventory");
  sheet.columns = [
    { header: "Internal eSIM ID", key: "internalId", width: 18 },
    { header: "Status", key: "status", width: 14 },
    { header: "ICCID", key: "iccid", width: 24 },
    { header: "MSISDN", key: "msisdn", width: 16 },
    { header: "Provider Reference", key: "providerRef", width: 18 },
    { header: "Provider", key: "provider", width: 14 },
    { header: "Activation Code", key: "activationCode", width: 32 },
    { header: "SM-DP+ Address", key: "smDpAddress", width: 24 },
    { header: "PUK", key: "puk", width: 14 },
    { header: "Assigned Device", key: "device", width: 20 },
    { header: "Received At", key: "receivedAt", width: 20 },
    { header: "Last Updated", key: "lastUpdated", width: 20 },
    { header: "Source Email Ref", key: "sourceEmailRef", width: 36 },
    // Open new-barcode request, if any - the "Waiting for barcode" export is what Ops forwards to
    // the provider.
    { header: "New Barcode Requested At", key: "barcodeRequestedAt", width: 22 },
    { header: "Requested By", key: "barcodeRequestedBy", width: 18 },
    { header: "Request Note", key: "barcodeRequestNote", width: 30 },
  ];
  sheet.getRow(1).font = { bold: true };

  for (const esim of items) {
    sheet.addRow({
      internalId: esim.internalId,
      status: esim.status,
      iccid: esim.iccid ?? "",
      msisdn: esim.msisdn ?? "",
      providerRef: esim.providerRef ?? "",
      provider: esim.provider,
      activationCode: esim.activationCode ?? "",
      smDpAddress: esim.smDpAddress ?? "",
      puk: esim.puk ?? "",
      device: esim.device?.label ?? "",
      receivedAt: esim.receivedAt.toISOString(),
      lastUpdated: esim.lastUpdated.toISOString(),
      sourceEmailRef: esim.sourceEmailRef,
      barcodeRequestedAt: esim.barcodeRequests[0]?.requestedAt.toISOString() ?? "",
      barcodeRequestedBy: esim.barcodeRequests[0]?.requestedBy?.name ?? "",
      barcodeRequestNote: esim.barcodeRequests[0]?.note ?? "",
    });
  }

  const filename = `esim-export-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  await workbook.xlsx.write(res);
  res.end();
});

// What we ask the provider for, per status, in the INVALID/FAILED report below.
const PROVIDER_REPORT_REASONS: Record<string, string> = {
  INVALID:
    "The number is already in use on another device and can't be activated. Please replace it with a new number and a new QR code.",
  FAILED: "The QR code could not be read. Please send a new QR code for the same number.",
};

// Status-history notes written by the collector or one-off scripts, not by an operator - left out
// of the report (the collector's FAILED note just repeats PROVIDER_REPORT_REASONS.FAILED).
const SYSTEM_NOTE_PREFIXES = ["QR code could not be read / incomplete data", "Reprocessed by extractor backfill", "Removed Barcode"];

// Latest operator-written note on the transition into the eSIM's current status, flattened to one line.
function operatorNote(status: string, history: { toStatus: string; note: string | null }[]) {
  const note = history.find(
    (h) => h.toStatus === status && h.note?.trim() && !SYSTEM_NOTE_PREFIXES.some((prefix) => h.note!.startsWith(prefix)),
  )?.note;
  return note?.trim().replace(/\s*\n\s*/g, ", ") ?? null;
}

// Dates in the provider report use REPORT_TIMEZONE (an IANA zone, default UTC).
const reportDate = new Intl.DateTimeFormat("en-GB", { timeZone: process.env.REPORT_TIMEZONE || "UTC", day: "2-digit", month: "2-digit", year: "numeric" });

// Report sent to the provider for every INVALID (needs a new number + new QR) and FAILED (same
// number, new QR) eSIM. Always covers both statuses in full, independent of the Inventory filters.
esimsRouter.get("/export/provider-report", requireAuth, async (_req, res) => {
  const items = await prisma.esim.findMany({
    where: { status: { in: Object.keys(PROVIDER_REPORT_REASONS) } },
    select: {
      msisdn: true,
      activationCode: true,
      receivedAt: true,
      status: true,
      notes: true,
      statusHistory: { orderBy: { changedAt: "desc" }, select: { toStatus: true, note: true } },
    },
    orderBy: [{ status: "desc" }, { receivedAt: "asc" }], // INVALID first, then FAILED
  });

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Invalid & Failed");
  sheet.columns = [
    { header: "No", key: "no", width: 6 },
    { header: "MSISDN", key: "msisdn", width: 16 },
    { header: "Activation Code", key: "activationCode", width: 40 },
    { header: "Received", key: "receivedAt", width: 14 },
    { header: "Status", key: "status", width: 10 },
    { header: "Reason", key: "reason", width: 70 },
    // What the operator typed: the status-change note plus the eSIM's own working notes, if any.
    { header: "Additional Notes", key: "additionalNotes", width: 50 },
  ];
  sheet.getRow(1).font = { bold: true };

  items.forEach((esim, index) => {
    const notes = [operatorNote(esim.status, esim.statusHistory), esim.notes?.trim().replace(/\s*\n\s*/g, ", ")].filter(Boolean);
    sheet.addRow({
      no: index + 1,
      msisdn: esim.msisdn ?? "",
      activationCode: esim.activationCode ?? "",
      receivedAt: reportDate.format(esim.receivedAt),
      status: esim.status,
      reason: PROVIDER_REPORT_REASONS[esim.status],
      additionalNotes: notes.join("; "),
    });
  });
  for (const key of ["reason", "additionalNotes"]) sheet.getColumn(key).alignment = { wrapText: true, vertical: "top" };

  const filename = `provider-report-invalid-failed-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  await workbook.xlsx.write(res);
  res.end();
});

esimsRouter.get("/:id", requireAuth, async (req, res) => {
  const esim = await prisma.esim.findUnique({
    where: { id: req.params.id },
    include: {
      device: { select: { id: true, label: true } },
      statusHistory: { orderBy: { changedAt: "desc" } },
      emailLogs: true,
      barcodes: { orderBy: { sequence: "asc" } },
      barcodeRequests: { orderBy: { requestedAt: "desc" }, include: { requestedBy: { select: { id: true, name: true } } } },
    },
  });
  if (!esim) return res.status(404).json({ error: "eSIM not found" });
  res.json(esim);
});

const createBarcodeRequestSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

// Ops asks the provider for a new barcode for this number (outside the app - see the "Waiting for
// barcode" filter/export). Allowed in any status: the number may still be in a phone, in which
// case the UI warns that the new barcode will likely kill the profile installed there.
esimsRouter.post("/:id/barcode-requests", requireAuth, requireRole(...ROLE_GROUPS.REQUEST_NEW_BARCODE), async (req, res) => {
  const parsed = createBarcodeRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const esim = await prisma.esim.findUnique({ where: { id: req.params.id } });
  if (!esim) return res.status(404).json({ error: "eSIM not found" });
  const open = await prisma.esimBarcodeRequest.findFirst({ where: { esimId: esim.id, ...OPEN_BARCODE_REQUEST } });
  if (open) return res.status(409).json({ error: "A new barcode has already been requested for this eSIM" });

  const { note } = parsed.data;
  const [request] = await prisma.$transaction([
    prisma.esimBarcodeRequest.create({ data: { esimId: esim.id, note, requestedById: req.user?.sub } }),
    prisma.esimStatusHistory.create({
      data: {
        esimId: esim.id,
        fromStatus: esim.status,
        toStatus: esim.status,
        note: `New barcode requested${note ? `: ${note}` : ""}`,
        changedById: req.user?.sub,
      },
    }),
  ]);
  res.status(201).json(request);
});

esimsRouter.post(
  "/:id/barcode-requests/:requestId/cancel",
  requireAuth,
  requireRole(...ROLE_GROUPS.REQUEST_NEW_BARCODE),
  async (req, res) => {
    const request = await prisma.esimBarcodeRequest.findFirst({
      where: { id: req.params.requestId, esimId: req.params.id, ...OPEN_BARCODE_REQUEST },
      include: { esim: { select: { status: true } } },
    });
    if (!request) return res.status(404).json({ error: "No open barcode request found" });
    await prisma.$transaction([
      prisma.esimBarcodeRequest.update({ where: { id: request.id }, data: { cancelledAt: new Date() } }),
      prisma.esimStatusHistory.create({
        data: {
          esimId: request.esimId,
          fromStatus: request.esim.status,
          toStatus: request.esim.status,
          note: "New barcode request cancelled",
          changedById: req.user?.sub,
        },
      }),
    ]);
    res.json({ ok: true });
  }
);

// Ops has looked at a barcode the collector flagged (unrequested, or eSIM still in a device).
esimsRouter.post("/:id/barcode-review/resolve", requireAuth, requireRole(...ROLE_GROUPS.UPDATE_ESIM_STATUS), async (req, res) => {
  const esim = await prisma.esim.findUnique({ where: { id: req.params.id } });
  if (!esim) return res.status(404).json({ error: "eSIM not found" });
  if (!esim.barcodeReviewNeeded) return res.json({ ok: true });
  await prisma.$transaction([
    prisma.esim.update({ where: { id: esim.id }, data: { barcodeReviewNeeded: false } }),
    prisma.esimStatusHistory.create({
      data: { esimId: esim.id, fromStatus: esim.status, toStatus: esim.status, note: "New barcode checked", changedById: req.user?.sub },
    }),
  ]);
  res.json({ ok: true });
});

const updateStatusSchema = z.object({
  status: z.enum(ESIM_STATUSES),
  deviceId: z.string().trim().optional(),
  note: z.string().trim().optional(),
});

// Lets Ops re-upload the barcode/QR when marking an eSIM AVAILABLE that never got one from the
// collector (e.g. a FAILED eSIM whose source email had no readable barcode). Accepts a PDF as
// well as an image - same as the collector itself (see extractor.ts's findQrAttachment), some
// providers send the barcode as a PDF rather than an image file. Same memoryStorage + fileFilter
// pattern as the Excel-import uploads elsewhere in this file's siblings (devices.ts,
// physicalSims.ts) - kept as multipart/form-data rather than a base64 JSON field so it doesn't
// need a body-size-limit change for every other request this route handles.
const uploadBarcodeFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype.startsWith("image/") || file.mimetype === "application/pdf"),
});

const uploadNewBarcodeSchema = z.object({
  activationCode: z.string().trim().optional(),
  smDpAddress: z.string().trim().optional(),
  note: z.string().trim().max(500).optional(),
});

// A new barcode the provider handed over outside the collector (a file sent by hand, or an email
// whose QR the collector couldn't read). Same outcome as a collector-attached barcode: it becomes
// the current one, the old one stays in the history, and it answers an open request. An eSIM
// still in a device keeps its status - Ops moves it themselves.
esimsRouter.post(
  "/:id/barcodes",
  requireAuth,
  requireRole(...ROLE_GROUPS.UPDATE_ESIM_STATUS),
  uploadBarcodeFile.single("qrImage"),
  async (req, res) => {
    const parsed = uploadNewBarcodeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
    if (!req.file) return res.status(400).json({ error: "A barcode/QR file (image or PDF) is required" });
    const esim = await prisma.esim.findUnique({ where: { id: req.params.id } });
    if (!esim) return res.status(404).json({ error: "eSIM not found" });
    if (esim.status === "DUPLICATE") return res.status(400).json({ error: "Upload the barcode on the original eSIM, not its duplicate" });

    const { activationCode, smDpAddress, note } = parsed.data;
    const qrImagePath = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;
    const inDevice = OCCUPYING_STATUSES.includes(esim.status);
    const status = inDevice ? esim.status : "AVAILABLE";

    const updated = await prisma.$transaction(async (tx) => {
      const { barcode, request } = await recordBarcode(tx, esim.id, {
        qrImagePath,
        activationCode: activationCode || null,
        smDpAddress: smDpAddress || null,
        receivedAt: new Date(),
      });
      await tx.esimStatusHistory.create({
        data: {
          esimId: esim.id,
          fromStatus: esim.status,
          toStatus: status,
          note: [`Barcode ${barcode.sequence} uploaded manually`, note].filter(Boolean).join(" - "),
          changedById: req.user?.sub,
        },
      });
      if (request?.requestedById && request.requestedById !== req.user?.sub) {
        await tx.notification.create({
          data: {
            userId: request.requestedById,
            kind: "BARCODE_RECEIVED",
            title: `New barcode received - ${esim.internalId}`,
            message: `Barcode ${barcode.sequence} for ${esim.msisdn ?? esim.internalId} was uploaded manually.`,
            esimId: esim.id,
          },
        });
      }
      // The old QR text/activation belong to the previous barcode (kept in its history row).
      return tx.esim.update({
        where: { id: esim.id },
        data: {
          status,
          qrImagePath,
          qrCodeData: null,
          activationCode: activationCode || null,
          smDpAddress: smDpAddress || null,
          needsNewBarcode: false,
          barcodeReviewNeeded: false,
        },
      });
    });
    res.status(201).json(updated);
  }
);

// Ops can manually update an eSIM's status, including assignment to a device.
// Restricted to roles that manage day-to-day operations (SUPER_ADMIN/ADMIN/OPERATIONS_ADMIN) -
// USER accounts are read-only.
esimsRouter.patch(
  "/:id/status",
  requireAuth,
  requireRole(...ROLE_GROUPS.UPDATE_ESIM_STATUS),
  uploadBarcodeFile.single("qrImage"),
  async (req, res) => {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }
    const { status, deviceId } = parsed.data;
    let { note } = parsed.data;
    const qrImagePath = req.file ? `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}` : undefined;

    const esim = await prisma.esim.findUnique({ where: { id: req.params.id } });
    if (!esim) return res.status(404).json({ error: "eSIM not found" });

    // A same-status "transition" (status unchanged) is always allowed - it's how a note gets
    // attached without moving the eSIM anywhere, e.g. "Login Not Available" on an ASSIGNED eSIM
    // whose activation attempt failed but that stays ASSIGNED either way.
    const allowed = ALLOWED_MANUAL_TRANSITIONS[esim.status] ?? [];
    if (status !== esim.status && !allowed.includes(status)) {
      return res.status(400).json({
        error: `Transition from ${esim.status} to ${status} is not allowed`,
      });
    }

    // An eSIM can't be marked AVAILABLE without a barcode/QR (e.g. a FAILED eSIM whose source
    // email never had a readable one) - Ops must re-upload it (image or PDF) in this same request.
    if (status === "AVAILABLE" && !esim.qrCodeData && !esim.qrImagePath && !qrImagePath) {
      return res.status(400).json({ error: "A barcode/QR file (image or PDF) is required before this eSIM can be marked AVAILABLE" });
    }

    // Device menu: assigning an eSIM to a device is limited by available slots (set manually by Ops).
    // Checked for every occupying target status, not just "ASSIGNED" - this also covers the Device
    // detail modal's "Change device" shortcut, which re-sends the eSIM's current status (ASSIGNED or
    // LOGIN_NOT_AVAILABLE) alongside a new deviceId to move it without resolving the status first.
    let nextDeviceId: string | null = esim.deviceId;
    if (OCCUPYING_STATUSES.includes(status)) {
      const targetDeviceId = deviceId ?? esim.deviceId;
      if (!targetDeviceId) {
        return res.status(400).json({ error: "deviceId is required for assignment" });
      }

      const device = await prisma.device.findUnique({
        where: { id: targetDeviceId },
        include: { esims: { where: { status: { in: OCCUPYING_STATUSES }, NOT: { id: esim.id } } } },
      });
      if (!device) return res.status(404).json({ error: "Device not found" });
      // esimSlotCount === ESIM_SLOT_UNLIMITED (-1) means the device has no cap - see devices.ts.
      if (device.esimSlotCount !== ESIM_SLOT_UNLIMITED && device.esims.length >= device.esimSlotCount) {
        return res
          .status(400)
          .json({ error: `Device ${device.label} is full (${device.esimSlotCount} eSIM slots)` });
      }
      nextDeviceId = device.id;
    } else {
      // Status leaving the device (AVAILABLE/FAILED/INVALID/DEACTIVATED) -> free up the slot
      nextDeviceId = null;
    }

    // Leaving the device means its profile was taken out of the phone - the QR can't be
    // re-installed, so it needs a new barcode. Going (back) into a device clears that.
    let needsNewBarcode = esim.needsNewBarcode;
    if (OCCUPYING_STATUSES.includes(status)) needsNewBarcode = false;
    else if (esim.deviceId) needsNewBarcode = true;

    const updated = await prisma.$transaction(async (tx) => {
      // A barcode uploaded by hand is a new barcode like any other: kept in the barcode history,
      // and it answers an open request.
      if (qrImagePath) {
        const { barcode } = await recordBarcode(tx, esim.id, { qrImagePath, receivedAt: new Date() });
        needsNewBarcode = false;
        note = [note, `Barcode ${barcode.sequence} uploaded manually`].filter(Boolean).join(" - ");
      }
      await tx.esimStatusHistory.create({
        data: { esimId: esim.id, fromStatus: esim.status, toStatus: status, note, changedById: req.user?.sub },
      });
      return tx.esim.update({
        where: { id: esim.id },
        data: { status, deviceId: nextDeviceId, qrImagePath, needsNewBarcode },
        include: { device: { select: { id: true, label: true } } },
      });
    });

    res.json(updated);
  }
);


const bulkStatusSchema = z.object({
  ids: z.array(z.string()).min(1).max(500),
  status: z.enum(ESIM_STATUSES),
  note: z.string().trim().max(500).optional(),
});

// Bulk status update (e.g. mark multiple invalid numbers as INVALID/destroyed, or bulk verify to AVAILABLE)
esimsRouter.post(
  "/bulk-status",
  requireAuth,
  requireRole(...ROLE_GROUPS.UPDATE_ESIM_STATUS),
  async (req, res) => {
    const parsed = bulkStatusSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const { ids, status, note } = parsed.data;
    const esims = await prisma.esim.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true, deviceId: true, needsNewBarcode: true },
    });

    if (esims.length === 0) return res.status(404).json({ error: "No matching eSIMs found" });

    const isLeavingDevice = !OCCUPYING_STATUSES.includes(status);

    await prisma.$transaction(async (tx) => {
      for (const esim of esims) {
        const nextDeviceId = isLeavingDevice ? null : esim.deviceId;
        const needsNewBarcode = isLeavingDevice && esim.deviceId ? true : esim.needsNewBarcode;

        await tx.esimStatusHistory.create({
          data: {
            esimId: esim.id,
            fromStatus: esim.status,
            toStatus: status,
            note: note || ("Bulk status update to " + status),
            changedById: req.user?.sub,
          },
        });

        await tx.esim.update({
          where: { id: esim.id },
          data: {
            status,
            deviceId: nextDeviceId,
            needsNewBarcode,
          },
        });
      }
    });

    res.json({ ok: true, count: esims.length });
  }
);

const bulkBarcodeRequestSchema = z.object({
  ids: z.array(z.string()).min(1).max(500),
  note: z.string().trim().max(500).optional(),
});

// Bulk request new barcode (e.g. for multiple numbers with failed/unreadable QR barcodes)
esimsRouter.post(
  "/bulk-barcode-requests",
  requireAuth,
  requireRole(...ROLE_GROUPS.REQUEST_NEW_BARCODE),
  async (req, res) => {
    const parsed = bulkBarcodeRequestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const { ids, note } = parsed.data;
    const esims = await prisma.esim.findMany({
      where: { id: { in: ids } },
      include: {
        barcodeRequests: { where: OPEN_BARCODE_REQUEST, select: { id: true } },
      },
    });

    const eligible = esims.filter((e) => e.barcodeRequests.length === 0);
    if (eligible.length === 0) {
      return res.status(400).json({ error: "All selected eSIMs already have open barcode requests" });
    }

    await prisma.$transaction(async (tx) => {
      for (const esim of eligible) {
        await tx.esimBarcodeRequest.create({
          data: {
            esimId: esim.id,
            note: note || "Bulk requested new barcode",
            requestedById: req.user?.sub,
          },
        });
        await tx.esimStatusHistory.create({
          data: {
            esimId: esim.id,
            fromStatus: esim.status,
            toStatus: esim.status,
            note: "New barcode requested (bulk)" + (note ? ": " + note : ""),
            changedById: req.user?.sub,
          },
        });
      }
    });

    res.json({ ok: true, requestedCount: eligible.length, skippedCount: esims.length - eligible.length });
  }
);
