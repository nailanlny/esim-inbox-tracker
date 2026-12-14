import { Router } from "express";
import multer from "multer";
import ExcelJS from "exceljs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { ESIM_SLOT_UNLIMITED, IN_DEVICE_STATUSES, PHYSICAL_SIM_SLOT_UNLIMITED, ROLE_GROUPS } from "../constants";
import { generateDeviceLabel } from "../lib/internalId";
import { buildColumnIndex, excelCellText } from "../lib/excelCells";

export const devicesRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// A device slot is considered occupied when an eSIM with status ASSIGNED, LOGIN_NOT_AVAILABLE or
// OTP_NOT_RECEIVED sits on it - a failed activation doesn't remove the eSIM from the device, so the slot stays
// taken (same OCCUPYING_STATUSES definition as esims.ts/physicalSims.ts).
const OCCUPYING_STATUSES = IN_DEVICE_STATUSES;

const listQuerySchema = z.object({
  search: z.string().trim().optional(),
  // z.coerce.boolean() would treat the literal string "false" as truthy (any non-empty string
  // coerces to true) - only "true" should mean true.
  availableOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  // Which slot kind the assignment pickers care about: availableOnly checks it, and when it is
  // given the devices with a free slot of that kind come first (so they survive the page cut).
  slotType: z.enum(["esim", "physicalSim"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// IMEI/EID are typed (or pasted) with spaces/dashes as often as not - only the digits are kept.
// An empty value clears the field (null), so Edit can remove a wrong number.
function digitIdSchema(name: string, length: number) {
  return z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ""))
    .refine((v) => v === "" || (v.length === length && /^\d+$/.test(v)), {
      message: `${name} must be ${length} digits`,
    })
    .transform((v) => (v === "" ? null : v))
    .optional();
}

const deviceBaseSchema = z.object({
  brand: z.string().trim().optional(),
  model: z.string().trim().optional(),
  serialNumber: z.string().trim().optional(),
  imei: digitIdSchema("IMEI", 15),
  eid: digitIdSchema("EID", 32),
  // ESIM_SLOT_UNLIMITED (-1) is the "no cap" sentinel - see constants.ts.
  esimSlotCount: z.union([z.literal(ESIM_SLOT_UNLIMITED), z.number().int().min(1).max(10)]).default(1),
  physicalSimSlotCount: z
    .union([z.literal(PHYSICAL_SIM_SLOT_UNLIMITED), z.number().int().min(0).max(2)])
    .default(1),
  notes: z.string().trim().optional(),
});

// Device menu: device list + occupied/available slot info, also used as the source for the
// eSIM assignment search dropdown on the Inventory menu. Read access is open to every role.
devicesRouter.get("/", requireAuth, async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { search, availableOnly, slotType, page, pageSize } = parsed.data;

  const where: Record<string, unknown> = {};
  if (search) {
    // An MSISDN or eSIM/SIM ID also finds the device it currently sits on (occupying statuses only,
    // not a SIM that has since moved away).
    const linkedSimMatch = {
      some: {
        status: { in: OCCUPYING_STATUSES },
        OR: [
          { internalId: { contains: search, mode: "insensitive" } },
          { msisdn: { contains: search, mode: "insensitive" } },
        ],
      },
    };
    where.OR = [
      { esims: linkedSimMatch },
      { physicalSims: linkedSimMatch },
      { label: { contains: search, mode: "insensitive" } },
      { brand: { contains: search, mode: "insensitive" } },
      { model: { contains: search, mode: "insensitive" } },
      { serialNumber: { contains: search, mode: "insensitive" } },
      { imei: { contains: search } },
      { eid: { contains: search } },
    ];
  }

  const devices = await prisma.device.findMany({
    where,
    orderBy: { label: "asc" },
    include: {
      esims: {
        where: { status: { in: OCCUPYING_STATUSES } },
        select: { id: true, internalId: true, status: true, msisdn: true },
      },
      physicalSims: {
        where: { status: { in: OCCUPYING_STATUSES } },
        select: { id: true, internalId: true, status: true, msisdn: true },
      },
    },
  });

  let shaped = devices.map((d) => ({
    ...d,
    occupiedEsimSlots: d.esims.length,
    occupiedPhysicalSimSlots: d.physicalSims.length,
    // null (not a huge number) so it stays JSON-safe and callers must handle the unlimited case
    // explicitly instead of accidentally comparing against it - see ESIM_SLOT_UNLIMITED.
    availableEsimSlots: d.esimSlotCount === ESIM_SLOT_UNLIMITED ? null : d.esimSlotCount - d.esims.length,
    availablePhysicalSimSlots:
      d.physicalSimSlotCount === PHYSICAL_SIM_SLOT_UNLIMITED
        ? null
        : d.physicalSimSlotCount - d.physicalSims.length,
  }));

  const hasFreeSlot = (d: (typeof shaped)[number]) =>
    slotType === "physicalSim"
      ? d.availablePhysicalSimSlots === null || d.availablePhysicalSimSlots > 0
      : d.availableEsimSlots === null || d.availableEsimSlots > 0;

  if (availableOnly) {
    shaped = shaped.filter(hasFreeSlot);
  } else if (slotType) {
    // Stable sort: label order is kept within the free and the full group.
    shaped.sort((a, b) => Number(hasFreeSlot(b)) - Number(hasFreeSlot(a)));
  }

  const total = shaped.length;
  const paged = shaped.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize);

  res.json({ items: paged, total, page, pageSize });
});

// Bulk import template: an .xlsx with the expected headers plus a few sample rows, so Ops can
// fill it in from a spreadsheet instead of adding devices one by one through the form.
devicesRouter.get(
  "/import-template",
  requireAuth,
  requireRole(...ROLE_GROUPS.MANAGE_DEVICES),
  async (_req, res) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Devices");
    sheet.columns = [
      { header: "Brand", key: "brand", width: 16 },
      { header: "Model", key: "model", width: 20 },
      { header: "Label", key: "label", width: 16 },
      { header: "Serial Number", key: "serialNumber", width: 22 },
      { header: "IMEI", key: "imei", width: 18 },
      { header: "EID", key: "eid", width: 36 },
      { header: "eSIM Slots", key: "esimSlotCount", width: 12 },
      { header: "Physical SIM Slots", key: "physicalSimSlotCount", width: 18 },
      { header: "Notes", key: "notes", width: 30 },
    ];
    sheet.getRow(1).font = { bold: true };
    // Text format, or Excel turns a 32-digit EID into 8.9E+31 and loses the digits.
    sheet.getColumn("imei").numFmt = "@";
    sheet.getColumn("eid").numFmt = "@";

    // Sample rows illustrate the expected format - Ops replaces these with real data before
    // re-uploading. Label is optional: filled in (e.g. "BLACK-1") it's used as-is, left blank it's
    // auto-generated from brand/model/serial number, same as the single-device Add Device form.
    sheet.addRows([
      {
        brand: "Samsung",
        model: "Galaxy A54",
        label: "STOCK-1",
        serialNumber: "SN-SAMS-0001",
        imei: "350000000000001",
        eid: "89000000000000000000000000000001",
        esimSlotCount: 2,
        physicalSimSlotCount: 1,
        notes: "Warehouse unit",
      },
      {
        brand: "Xiaomi",
        model: "Redmi Note 13",
        serialNumber: "SN-XIAO-0002",
        esimSlotCount: 1,
        physicalSimSlotCount: 1,
        notes: "",
      },
      {
        brand: "OPPO",
        model: "A78",
        serialNumber: "SN-OPPO-0003",
        esimSlotCount: 1,
        physicalSimSlotCount: 2,
        notes: "Spare unit",
      },
    ]);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="device-import-template.xlsx"');
    await workbook.xlsx.write(res);
    res.end();
  }
);

// Bulk import: reads the workbook produced by /import-template (or any .xlsx with the same
// headers, in any column order) and creates one device per row. Rows are processed independently
// so one bad row (duplicate serial, invalid slot count) doesn't block the rest of the batch -
// the response reports which rows succeeded and which failed, and why.
devicesRouter.post(
  "/import",
  requireAuth,
  requireRole(...ROLE_GROUPS.MANAGE_DEVICES),
  upload.single("file"),
  async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });

    const workbook = new ExcelJS.Workbook();
    try {
      // Two @types/node copies in the dependency tree give exceljs's `Buffer` a different
      // structural identity than multer's - functionally identical at runtime, so cast through
      // `any` rather than chase a duplicate-types false positive.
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

      const brand = excelCellText(row, columnIndex, "brand");
      const model = excelCellText(row, columnIndex, "model");
      const customLabel = excelCellText(row, columnIndex, "label");
      const serialNumber =
        excelCellText(row, columnIndex, "serial number") ?? excelCellText(row, columnIndex, "serial");
      const imei = excelCellText(row, columnIndex, "imei");
      const eid = excelCellText(row, columnIndex, "eid");
      const notes = excelCellText(row, columnIndex, "notes");
      const esimSlotsRaw = excelCellText(row, columnIndex, "esim slots");
      const physicalSlotsRaw = excelCellText(row, columnIndex, "physical sim slots");

      if (!brand && !model && !serialNumber) {
        skipped += 1;
        continue; // blank row - nothing to identify the device by
      }

      const parsed = deviceBaseSchema.safeParse({
        brand,
        model,
        serialNumber,
        imei,
        eid,
        esimSlotCount: esimSlotsRaw !== undefined ? Number(esimSlotsRaw) : undefined,
        physicalSimSlotCount: physicalSlotsRaw !== undefined ? Number(physicalSlotsRaw) : undefined,
        notes,
      });

      if (!parsed.success) {
        errors.push({ row: rowNumber, message: parsed.error.issues.map((i) => i.message).join("; ") });
        continue;
      }

      // A typed label must be unique - checked up front so the row gets a clear message instead
      // of the generic serial-number one below.
      if (customLabel && (await prisma.device.findUnique({ where: { label: customLabel } }))) {
        errors.push({ row: rowNumber, message: `Label "${customLabel}" is already in use` });
        continue;
      }

      try {
        const label =
          customLabel ?? (await generateDeviceLabel(parsed.data.brand, parsed.data.model, parsed.data.serialNumber));
        await prisma.device.create({ data: { ...parsed.data, label } });
        created += 1;
      } catch {
        errors.push({ row: rowNumber, message: "That serial number is already in use" });
      }
    }

    res.json({ created, skipped, errors });
  }
);

// Device detail (Device menu > click a device) - includes every eSIM/physical SIM ever assigned to
// it (not just currently-occupying ones), so the client can show "currently linked" (filtering by
// OCCUPYING_STATUSES) alongside past history if it ever wants to.
devicesRouter.get("/:id", requireAuth, async (req, res) => {
  const device = await prisma.device.findUnique({
    where: { id: req.params.id },
    include: {
      esims: { orderBy: { createdAt: "desc" } },
      physicalSims: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!device) return res.status(404).json({ error: "Device not found" });

  const occupiedEsimSlots = device.esims.filter((e) => OCCUPYING_STATUSES.includes(e.status)).length;
  const availableEsimSlots =
    device.esimSlotCount === ESIM_SLOT_UNLIMITED ? null : device.esimSlotCount - occupiedEsimSlots;
  const occupiedPhysicalSimSlots = device.physicalSims.filter((s) => OCCUPYING_STATUSES.includes(s.status)).length;
  const availablePhysicalSimSlots =
    device.physicalSimSlotCount === PHYSICAL_SIM_SLOT_UNLIMITED
      ? null
      : device.physicalSimSlotCount - occupiedPhysicalSimSlots;
  res.json({
    ...device,
    occupiedEsimSlots,
    availableEsimSlots,
    occupiedPhysicalSimSlots,
    availablePhysicalSimSlots,
  });
});

// Device CRUD (create/update/delete) is limited to SUPER_ADMIN/ADMIN. The label is always
// auto-generated on create from brand/model/serial number (e.g. "SAMS-A54-7890") rather than
// typed by Ops - any `label` sent in the request body is ignored here. It stays editable
// afterward via PATCH below (read-update), so Ops can still rename a device later if they want to.
devicesRouter.post("/", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_DEVICES), async (req, res) => {
  const parsed = deviceBaseSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  try {
    const label = await generateDeviceLabel(parsed.data.brand, parsed.data.model, parsed.data.serialNumber);
    const device = await prisma.device.create({ data: { ...parsed.data, label } });
    res.status(201).json(device);
  } catch {
    res.status(409).json({ error: "That serial number is already in use" });
  }
});

const deviceUpdateSchema = deviceBaseSchema.partial().extend({
  label: z.string().trim().min(1).optional(),
});

devicesRouter.patch("/:id", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_DEVICES), async (req, res) => {
  const parsed = deviceUpdateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const device = await prisma.device.findUnique({
    where: { id: req.params.id },
    include: { esims: { where: { status: { in: OCCUPYING_STATUSES } } } },
  });
  if (!device) return res.status(404).json({ error: "Device not found" });

  const nextEsimSlotCount = parsed.data.esimSlotCount ?? device.esimSlotCount;
  if (nextEsimSlotCount !== ESIM_SLOT_UNLIMITED && nextEsimSlotCount < device.esims.length) {
    return res.status(400).json({
      error: `Cannot reduce eSIM slots below the number of eSIMs currently occupying them (${device.esims.length})`,
    });
  }

  try {
    const updated = await prisma.device.update({ where: { id: device.id }, data: parsed.data });
    res.json(updated);
  } catch {
    res.status(409).json({ error: "That label or serial number is already in use" });
  }
});

devicesRouter.delete("/:id", requireAuth, requireRole(...ROLE_GROUPS.MANAGE_DEVICES), async (req, res) => {
  const device = await prisma.device.findUnique({
    where: { id: req.params.id },
    include: {
      esims: { where: { status: { in: OCCUPYING_STATUSES } } },
      // SIM Inventory (physical) also references a Device - checked here too so deleting one
      // doesn't hit the FK constraint below.
      physicalSims: { where: { status: { in: OCCUPYING_STATUSES } }, select: { id: true } },
    },
  });
  if (!device) return res.status(404).json({ error: "Device not found" });

  if (device.esims.length > 0) {
    return res.status(400).json({
      error: "This device still has active eSIMs (Assigned, Login Not Available or OTP Not Received). Unassign them before deleting.",
    });
  }
  if (device.physicalSims.length > 0) {
    return res.status(400).json({
      error: "This device still has active physical SIMs (Assigned, Login Not Available or OTP Not Received). Unassign them before deleting.",
    });
  }

  try {
    await prisma.device.delete({ where: { id: device.id } });
    res.status(204).send();
  } catch {
    res.status(409).json({ error: "This device is still referenced elsewhere and can't be deleted" });
  }
});
