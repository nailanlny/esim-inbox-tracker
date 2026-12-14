import { prisma } from "./prisma";

const ESIM_COUNTER_NAME = "esim_internal_id";
const DEVICE_COUNTER_NAME = "device_label";
const PHYSICAL_SIM_COUNTER_NAME = "physical_sim_internal_id";

// Automatically generate a sequential Internal eSIM ID (format ESIM-000001)
export async function nextEsimInternalId(): Promise<string> {
  const counter = await prisma.counter.upsert({
    where: { name: ESIM_COUNTER_NAME },
    create: { name: ESIM_COUNTER_NAME, value: 1 },
    update: { value: { increment: 1 } },
  });

  return `ESIM-${String(counter.value).padStart(6, "0")}`;
}

// SIM Inventory (physical) menu: sequential Internal SIM ID (format SIM-000001).
export async function nextPhysicalSimInternalId(): Promise<string> {
  const counter = await prisma.counter.upsert({
    where: { name: PHYSICAL_SIM_COUNTER_NAME },
    create: { name: PHYSICAL_SIM_COUNTER_NAME, value: 1 },
    update: { value: { increment: 1 } },
  });

  return `SIM-${String(counter.value).padStart(6, "0")}`;
}

// Fallback for when a device is added with no brand/model/serial at all - format DEVICE-001.
async function nextDeviceLabel(): Promise<string> {
  const counter = await prisma.counter.upsert({
    where: { name: DEVICE_COUNTER_NAME },
    create: { name: DEVICE_COUNTER_NAME, value: 1 },
    update: { value: { increment: 1 } },
  });

  return `DEVICE-${String(counter.value).padStart(3, "0")}`;
}

function alnumUpper(value: string): string {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

// Brand -> first word, short acronym-style code (e.g. "Samsung" -> "SAMS").
function brandCode(brand?: string | null): string {
  if (!brand) return "";
  return alnumUpper(brand.trim().split(/\s+/)[0]).slice(0, 4);
}

// Model -> last token, since that's usually the actual model number (e.g. "Galaxy A54" -> "A54").
function modelCode(model?: string | null): string {
  if (!model) return "";
  const tokens = model.trim().split(/\s+/);
  return alnumUpper(tokens[tokens.length - 1]).slice(0, 6);
}

// Serial -> last few characters, enough to disambiguate without making the label long.
function serialCode(serialNumber?: string | null): string {
  if (!serialNumber) return "";
  const clean = alnumUpper(serialNumber);
  return clean.slice(-4);
}

// Device menu: the label is auto-generated on create from brand/model/serial number (e.g.
// "SAMS-A54-7890") instead of typed by Ops - short, meaningful, and one less thing to type. It
// stays editable afterward (read-update) via PATCH, so it can still be renamed later. Falls back
// to the sequential DEVICE-001 format when no brand/model/serial was given at all.
export async function generateDeviceLabel(
  brand?: string | null,
  model?: string | null,
  serialNumber?: string | null
): Promise<string> {
  const parts = [brandCode(brand), modelCode(model), serialCode(serialNumber)].filter(Boolean);
  if (parts.length === 0) return nextDeviceLabel();

  const base = parts.join("-");
  let candidate = base;
  let suffix = 2;
  while (await prisma.device.findUnique({ where: { label: candidate } })) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}
