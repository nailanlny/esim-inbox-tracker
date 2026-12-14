import { Router } from "express";
import multer from "multer";
import ExcelJS from "exceljs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  ALLOWED_PHYSICAL_SIM_TRANSITIONS,
  IN_DEVICE_STATUSES,
  PHYSICAL_SIM_SLOT_UNLIMITED,
  PHYSICAL_SIM_STATUSES,
  ROLE_GROUPS,
} from "../constants";
import { parseMultiFilter } from "../lib/statusFilter";
import { receivedInPeriodWhere } from "../lib/segments";
import { nextPhysicalSimInternalId } from "../lib/internalId";
import { buildColumnIndex, excelCellDate, excelCellText } from "../lib/excelCells";

export const physicalSimsRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const SORTABLE_FIELDS = ["createdAt", "receivedAt", "internalId", "lastUpdated"] as const;

const listQuerySchema = z.object({
  status: z.string().optional(), // comma-separated PhysicalSimStatus values (multi-select filter)
  search: z.string().trim().optional(),
  provider: z.string().trim().optional(),
  deviceIds: z.string().trim().optional(), // comma-separated Device ids (multi-select filter)
  // SIMs that were once in a device but have since been taken out of it - mirrors the eSIM
  // Inventory filter of the same name.
  released: z.enum(["true"]).optional(),
  // Received At range (ISO), as Overview's "Received in period" links it.
  receivedFrom: z.string().datetime().optional(),
  receivedTo: z.string().datetime().optional(),
  sortBy: z.enum(SORTABLE_FIELDS).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// LOGIN_NOT_AVAILABLE / OTP_NOT_RECEIVED are included here too: the number is still physically in its
// device, just failed its last activation attempt - it shouldn't free the slot up for another SIM.
const OCCUPYING_STATUSES = IN_DEVICE_STATUSES;

function buildWhere(params: {
  status?: string;
  search?: string;
  provider?: string;
  deviceIds?: string;
  released?: string;
  receivedFrom?: string;
  receivedTo?: string;
}) {
  const statuses = parseMultiFilter(params.status, PHYSICAL_SIM_STATUSES);
  const where: Record<string, unknown> = {};
  if (statuses) where.status = { in: statuses };
  if (params.provider) where.provider = { contains: params.provider, mode: "insensitive" };
  if (params.deviceIds) where.deviceId = { in: params.deviceIds.split(",").filter(Boolean) };
  Object.assign(where, receivedInPeriodWhere(params.receivedFrom, params.receivedTo));
  // "Once in a device" = its history ever entered or left an occupying status - fromStatus too,
  // since a SIM created/imported straight as ASSIGNED has no history row entering it. Every way
  // out of ASSIGNED/LOGIN_NOT_AVAILABLE clears deviceId, so no device now means it was taken out.
  if (params.released === "true") {
    where.AND = [
      ...((where.AND as unknown[]) ?? []),
      { deviceId: null },
      {
        statusHistory: {
          some: { OR: [{ toStatus: { in: OCCUPYING_STATUSES } }, { fromStatus: { in: OCCUPYING_STATUSES } }] },
        },
      },
    ];
  }
  if (params.search) {
    where.OR = [
      { internalId: { contains: params.search, mode: "insensitive" } },
      { iccid: { contains: params.search, mode: "insensitive" } },
      { msisdn: { contains: params.search, mode: "insensitive" } },
      { labelMsisdn: { contains: params.search, mode: "insensitive" } },
    ];
  }
  return where;
}

// SIM Inventory (physical) menu: table with a multi-select status filter, search by Internal ID/
// ICCID/MSISDN/label MSISDN, and provider filter - same shape as GET /esims.
physicalSimsRouter.get("/", requireAuth, async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { status, search, provider, deviceIds, released, receivedFrom, receivedTo, sortBy, sortOrder, page, pageSize } = parsed.data;
  const where = buildWhere({ status, search, provider, deviceIds, released, receivedFrom, receivedTo });

  const [items, total] = await Promise.all([
    prisma.physicalSim.findMany({
      where,
      include: {
        device: { select: { id: true, label: true } },
      },
      orderBy: [{ [sortBy]: sortOrder }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.physicalSim.count({ where }),
  ]);

  res.json({ items, total, page, pageSize });
});

physicalSimsRouter.get("/export", requireAuth, async (req, res) => {
  const parsed = listQuerySchema.pick({ status: true, search: true, provider: true, deviceIds: true, released: true, receivedFrom: true, receivedTo: true }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const where = buildWhere(parsed.data);

  const items = await prisma.physicalSim.findMany({
    where,
    include: { device: { select: { label: true } } },
    orderBy: { createdAt: "desc" },
  });

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("SIM Inventory");
  sheet.columns = [
    { header: "Internal SIM ID", key: "internalId", width: 16 },
    { header: "Status", key: "status", width: 14 },
    { header: "ICCID", key: "iccid", width: 24 },
    { header: "MSISDN", key: "msisdn", width: 16 },
    { header: "Label MSISDN", key: "labelMsisdn", width: 16 },
    { header: "Provider", key: "provider", width: 14 },
    { header: "Product", key: "product", width: 18 },
    { header: "Location", key: "location", width: 18 },
    { header: "Corporate Name", key: "corporateName", width: 24 },
    { header: "Account Manager", key: "accountManager", width: 18 },
    { header: "SO/DO Reference", key: "soDoReference", width: 18 },
    { header: "Assigned Device", key: "device", width: 20 },
    { header: "Received At", key: "receivedAt", width: 20 },
    { header: "Last Updated", key: "lastUpdated", width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };

  for (const sim of items) {
    sheet.addRow({
      internalId: sim.internalId,
      status: sim.status,
      iccid: sim.iccid ?? "",
      msisdn: sim.msisdn ?? "",
      labelMsisdn: sim.labelMsisdn ?? "",
      provider: sim.provider ?? "",
      product: sim.product ?? "",
      location: sim.location ?? "",
      corporateName: sim.corporateName ?? "",
      accountManager: sim.accountManager ?? "",
      soDoReference: sim.soDoReference ?? "",
      device: sim.device?.label ?? "",
      receivedAt: sim.receivedAt.toISOString(),
      lastUpdated: sim.lastUpdated.toISOString(),
    });
  }

  const filename = `sim-inventory-export-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  await workbook.xlsx.write(res);
  res.end();
});

// Bulk import template: an .xlsx with the expected headers plus a few sample rows. The headers
// deliberately match the real provider batch file format - that's
// the format these imports actually arrive in, not a from-scratch template - so a provider's file
// can usually be uploaded as-is. Registered before GET /:id so "/import-template" isn't swallowed
// as an :id value by that route.
physicalSimsRouter.get(
  "/import-template",
  requireAuth,
  requireRole(...ROLE_GROUPS.MANAGE_PHYSICAL_SIMS),
  async (_req, res) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("SIM Inventory");
    sheet.columns = [
      { header: "Location/Dealer", key: "location", width: 16 },
      { header: "Desc", key: "locationDesc", width: 18 },
      { header: "Product", key: "product", width: 12 },
      { header: "Material", key: "materialCode", width: 22 },
      { header: "ICCID", key: "iccid", width: 24 },
      { header: "Label MSISDN", key: "labelMsisdn", width: 16 },
      { header: "New MSISDN", key: "msisdn", width: 16 },
      { header: "HU1", key: "handlingUnit1", width: 20 },
      { header: "HU2", key: "handlingUnit2", width: 20 },
      { header: "Corporate Name", key: "corporateName", width: 26 },
      { header: "Segment", key: "segment", width: 14 },
      { header: "AM / SM", key: "accountManager", width: 16 },
      { header: "Assign Date", key: "providerAssignedAt", width: 14 },
      { header: "SODO / GI", key: "soDoReference", width: 20 },
      { header: "Notes", key: "notes", width: 30 },
    ];
    sheet.getRow(1).font = { bold: true };

    // Sample rows illustrate the expected format - Ops replaces these with real data (or just
    // uploads the provider's file directly) before re-uploading. Provider is left blank here since
    // the provider's own files don't include it - fill it in per-batch if needed. Internal SIM ID
    // and Status aren't columns: the ID is always auto-generated and every imported row starts
    // RECEIVED regardless of what the provider's own "Status" column says, since that only
    // reflects the provider's side, not whether Ops has tested it yet.
    sheet.addRows([
      {
        location: "WH01",
        locationDesc: "Central Warehouse",
        product: "SP",
        materialCode: "SP-POSTPAID-001",
        iccid: "8900000000000000001",
        labelMsisdn: "628000000001",
        msisdn: "628000000002",
        handlingUnit1: "HU1-0000000001",
        handlingUnit2: "HU2-0000000001",
        corporateName: "PT Example Corp",
        segment: "",
        accountManager: "Jane Doe",
        providerAssignedAt: "2026-06-19",
        soDoReference: "for testing",
        notes: "",
      },
    ]);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="sim-inventory-import-template.xlsx"');
    await workbook.xlsx.write(res);
    res.end();
  }
);

const physicalSimImportRowSchema = z.object({
  iccid: z.string().trim().optional(),
  msisdn: z.string().trim().optional(),
  labelMsisdn: z.string().trim().optional(),
  provider: z.string().trim().optional(),
  product: z.string().trim().optional(),
  materialCode: z.string().trim().optional(),
  location: z.string().trim().optional(),
  locationDesc: z.string().trim().optional(),
  corporateName: z.string().trim().optional(),
  segment: z.string().trim().optional(),
  soDoReference: z.string().trim().optional(),
  accountManager: z.string().trim().optional(),
  handlingUnit1: z.string().trim().optional(),
  handlingUnit2: z.string().trim().optional(),
  notes: z.string().trim().optional(),
});

// Bulk import: reads the workbook produced by /import-template - or a real provider batch file
// with the same headers (Location/Dealer, Desc, Product, Material, ICCID, MSISDN fisik, New
// MSISDN, HU1, HU2, Corporate Name, Segment, AM / SM, Assign Date, SODO / GI), in any column
// order - and creates one physical SIM per row, each starting RECEIVED. Rows are processed
// independently so one bad row (duplicate ICCID) doesn't block the rest of the batch - same
// per-row-error-accumulation pattern as POST /devices/import.
//
// Note the provider's own column naming is the reverse of what it looks like: "MSISDN fisik" is
// the number printed on the card's label (labelMsisdn), NOT the real one - "New MSISDN" is the
// real number (msisdn). See the PhysicalSim.msisdn field comment in schema.prisma.
physicalSimsRouter.post(
  "/import",
  requireAuth,
  requireRole(...ROLE_GROUPS.MANAGE_PHYSICAL_SIMS),
  upload.single("file"),
  async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });

    const workbook = new ExcelJS.Workbook();
    try {
      // Two @types/node copies in the dependency tree give exceljs's `Buffer` a different
      // structural identity than multer's - functionally identical at runtime.
      await workbook.xlsx.load(req.file.buffer as any);
    } catch {
      return res.status(400).json({ error: "Could not read the uploaded file. Please upload a valid .xlsx file." });
    }

    const sheet = workbook.worksheets[0];
    if (!sheet) return res.status(400).json({ error: "The uploaded workbook has no sheets" });

    const columnIndex = buildColumnIndex(sheet);
    const errors: { row: number; message: string }[] = [];
    let created = 0;
    let skipped = 0;

    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
      const row = sheet.getRow(rowNumber);
      if (row.cellCount === 0) continue;

      const iccid = excelCellText(row, columnIndex, "iccid");
      // "New MSISDN" is the real number; the provider's own "New MSSIDN" header has a typo in some
      // exports, so both spellings are recognized.
      const msisdn =
        excelCellText(row, columnIndex, "new msisdn") ??
        excelCellText(row, columnIndex, "new mssidn") ??
        excelCellText(row, columnIndex, "msisdn (real)") ??
        excelCellText(row, columnIndex, "msisdn");
      // "MSISDN fisik" is the number printed on the card's label - NOT the real one.
      const labelMsisdn =
        excelCellText(row, columnIndex, "msisdn fisik") ?? excelCellText(row, columnIndex, "label msisdn");
      const provider = excelCellText(row, columnIndex, "provider");
      const product = excelCellText(row, columnIndex, "product");
      const location = excelCellText(row, columnIndex, "location/dealer") ?? excelCellText(row, columnIndex, "location");
      const locationDesc = excelCellText(row, columnIndex, "desc");
      const corporateName = excelCellText(row, columnIndex, "corporate name");
      const segment = excelCellText(row, columnIndex, "segment");
      const soDoReference =
        excelCellText(row, columnIndex, "sodo / gi") ??
        excelCellText(row, columnIndex, "so/do reference") ??
        excelCellText(row, columnIndex, "sodo");
      const accountManager =
        excelCellText(row, columnIndex, "am / sm") ??
        excelCellText(row, columnIndex, "am/sm") ??
        excelCellText(row, columnIndex, "am / sn") ??
        excelCellText(row, columnIndex, "am/sn");
      const handlingUnit1 = excelCellText(row, columnIndex, "hu1") ?? excelCellText(row, columnIndex, "handling unit 1");
      const handlingUnit2 = excelCellText(row, columnIndex, "hu2") ?? excelCellText(row, columnIndex, "handling unit 2");
      const materialCode = excelCellText(row, columnIndex, "material") ?? excelCellText(row, columnIndex, "material code");
      const providerAssignedAt = excelCellDate(row, columnIndex, "assign date");
      const notes = excelCellText(row, columnIndex, "notes");

      if (!iccid && !msisdn) {
        skipped += 1;
        continue; // blank row - nothing to identify the SIM by
      }

      const parsed = physicalSimImportRowSchema.safeParse({
        iccid,
        msisdn,
        labelMsisdn,
        provider,
        product,
        location,
        locationDesc,
        corporateName,
        segment,
        soDoReference,
        accountManager,
        handlingUnit1,
        handlingUnit2,
        materialCode,
        notes,
      });

      if (!parsed.success) {
        errors.push({ row: rowNumber, message: parsed.error.issues.map((i) => i.message).join("; ") });
        continue;
      }

      try {
        const internalId = await nextPhysicalSimInternalId();
        await prisma.physicalSim.create({ data: { ...parsed.data, providerAssignedAt, internalId } });
        created += 1;
      } catch {
        errors.push({ row: rowNumber, message: "That ICCID is already in use" });
      }
    }

    res.json({ created, skipped, errors });
  }
);

physicalSimsRouter.get("/:id", requireAuth, async (req, res) => {
  const sim = await prisma.physicalSim.findUnique({
    where: { id: req.params.id },
    include: {
      device: { select: { id: true, label: true } },
      statusHistory: { orderBy: { changedAt: "desc" }, include: { changedBy: { select: { id: true, name: true } } } },
    },
  });
  if (!sim) return res.status(404).json({ error: "Physical SIM not found" });
  res.json(sim);
});

const physicalSimBaseSchema = z.object({
  iccid: z.string().trim().optional(),
  msisdn: z.string().trim().optional(),
  labelMsisdn: z.string().trim().optional(),
  provider: z.string().trim().optional(),
  product: z.string().trim().optional(),
  materialCode: z.string().trim().optional(),
  location: z.string().trim().optional(),
  locationDesc: z.string().trim().optional(),
  corporateName: z.string().trim().optional(),
  segment: z.string().trim().optional(),
  soDoReference: z.string().trim().optional(),
  accountManager: z.string().trim().optional(),
  handlingUnit1: z.string().trim().optional(),
  handlingUnit2: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  receivedAt: z.string().datetime().optional(),
  providerAssignedAt: z.string().datetime().optional(),
});

// Unlike eSIM, there's no collector populating this - every record is entered by hand, so create/
// edit/delete exist here (mirroring the Device CRUD pattern) alongside the eSIM-style status
// transition/assignment endpoint below.
physicalSimsRouter.post("/", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_PHYSICAL_SIMS), async (req, res) => {
  const parsed = physicalSimBaseSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  try {
    const internalId = await nextPhysicalSimInternalId();
    const receivedAt = parsed.data.receivedAt ? new Date(parsed.data.receivedAt) : undefined;
    const providerAssignedAt = parsed.data.providerAssignedAt ? new Date(parsed.data.providerAssignedAt) : undefined;
    const sim = await prisma.physicalSim.create({
      data: { ...parsed.data, receivedAt, providerAssignedAt, internalId },
    });
    res.status(201).json(sim);
  } catch {
    res.status(409).json({ error: "That ICCID is already in use" });
  }
});

const physicalSimUpdateSchema = physicalSimBaseSchema.partial();

physicalSimsRouter.patch("/:id", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_PHYSICAL_SIMS), async (req, res) => {
  const parsed = physicalSimUpdateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const sim = await prisma.physicalSim.findUnique({ where: { id: req.params.id } });
  if (!sim) return res.status(404).json({ error: "Physical SIM not found" });

  const receivedAt = parsed.data.receivedAt ? new Date(parsed.data.receivedAt) : undefined;
  const providerAssignedAt = parsed.data.providerAssignedAt ? new Date(parsed.data.providerAssignedAt) : undefined;

  try {
    const updated = await prisma.physicalSim.update({
      where: { id: sim.id },
      data: { ...parsed.data, receivedAt, providerAssignedAt },
    });
    res.json(updated);
  } catch {
    res.status(409).json({ error: "That ICCID is already in use" });
  }
});

physicalSimsRouter.delete("/:id", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_PHYSICAL_SIMS), async (req, res) => {
  const sim = await prisma.physicalSim.findUnique({ where: { id: req.params.id } });
  if (!sim) return res.status(404).json({ error: "Physical SIM not found" });

  if (sim.status === "ASSIGNED") {
    return res.status(400).json({ error: "This SIM is currently ASSIGNED. Unassign it before deleting." });
  }

  try {
    await prisma.physicalSim.delete({ where: { id: sim.id } });
    res.status(204).send();
  } catch {
    res.status(409).json({ error: "This SIM record can't be deleted right now" });
  }
});

const updateStatusSchema = z.object({
  status: z.enum(PHYSICAL_SIM_STATUSES),
  deviceId: z.string().trim().optional(),
  note: z.string().trim().optional(),
});

// Same shape as PATCH /esims/:id/status: validates against ALLOWED_PHYSICAL_SIM_TRANSITIONS,
// assigns to a device with a free physical SIM slot (Device.physicalSimSlotCount), and writes a
// PhysicalSimStatusHistory row in the same transaction.
physicalSimsRouter.patch(
  "/:id/status",
  requireAuth,
  requireRole(...ROLE_GROUPS.UPDATE_PHYSICAL_SIM_STATUS),
  async (req, res) => {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
    const { status, deviceId, note } = parsed.data;

    const sim = await prisma.physicalSim.findUnique({ where: { id: req.params.id } });
    if (!sim) return res.status(404).json({ error: "Physical SIM not found" });

    // A same-status "transition" (status unchanged) is always allowed - it's how a note gets
    // attached without moving the SIM anywhere, e.g. "Login Not Available" on an ASSIGNED SIM
    // whose activation attempt failed but that stays ASSIGNED either way.
    const allowed = ALLOWED_PHYSICAL_SIM_TRANSITIONS[sim.status] ?? [];
    if (status !== sim.status && !allowed.includes(status)) {
      return res.status(400).json({ error: `Transition from ${sim.status} to ${status} is not allowed` });
    }

    // Checked for every occupying target status, not just "ASSIGNED" - this also covers the Device
    // detail modal's "Change device" shortcut, which re-sends the SIM's current status (ASSIGNED or
    // LOGIN_NOT_AVAILABLE) alongside a new deviceId to move it without resolving the status first.
    let nextDeviceId: string | null = sim.deviceId;
    if (OCCUPYING_STATUSES.includes(status)) {
      const targetDeviceId = deviceId ?? sim.deviceId;
      if (!targetDeviceId) {
        return res.status(400).json({ error: "deviceId is required for assignment" });
      }

      const device = await prisma.device.findUnique({
        where: { id: targetDeviceId },
        include: { physicalSims: { where: { status: { in: OCCUPYING_STATUSES }, NOT: { id: sim.id } } } },
      });
      if (!device) return res.status(404).json({ error: "Device not found" });
      // physicalSimSlotCount === PHYSICAL_SIM_SLOT_UNLIMITED (-1) means the device has no cap - see devices.ts.
      if (
        device.physicalSimSlotCount !== PHYSICAL_SIM_SLOT_UNLIMITED &&
        device.physicalSims.length >= device.physicalSimSlotCount
      ) {
        return res
          .status(400)
          .json({ error: `Device ${device.label} is full (${device.physicalSimSlotCount} physical SIM slots)` });
      }
      nextDeviceId = device.id;
    } else {
      nextDeviceId = null; // leaving an occupying status frees the slot
    }

    const [updated] = await prisma.$transaction([
      prisma.physicalSim.update({
        where: { id: sim.id },
        data: { status, deviceId: nextDeviceId },
        include: { device: { select: { id: true, label: true } } },
      }),
      prisma.physicalSimStatusHistory.create({
        data: {
          physicalSimId: sim.id,
          fromStatus: sim.status,
          toStatus: status,
          note,
          changedById: req.user?.sub,
        },
      }),
    ]);

    res.json(updated);
  }
);
