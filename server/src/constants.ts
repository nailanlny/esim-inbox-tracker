// eSIM status & state transitions. An eSIM goes RECEIVED (collected from an email) -> AVAILABLE
// (checked) -> ASSIGNED (installed in a device) -> DEACTIVATED once it's no longer in use. INVALID
// (QR/barcode unreadable or data invalid on manual review) is distinct from FAILED, which is
// reserved for emails that failed at the collector/log stage. LOGIN_NOT_AVAILABLE and
// OTP_NOT_RECEIVED are variants of ASSIGNED: the number is still physically in its device, but the
// last attempt to activate/sign in to a service with it failed (login refused, or the verification
// SMS never arrived) - kept as statuses so they're filterable in the Inventory table.
export const ESIM_STATUSES = [
  "RECEIVED",
  "AVAILABLE",
  "ASSIGNED",
  "LOGIN_NOT_AVAILABLE",
  "OTP_NOT_RECEIVED",
  "FAILED",
  "INVALID",
  "DUPLICATE",
  "DEACTIVATED",
] as const;

export type EsimStatus = (typeof ESIM_STATUSES)[number];


// The failed outcomes of an activation attempt on an eSIM/SIM. Both keep the number in its device
// (a slot stays taken) and can be retried.
export const REGISTRATION_FAILED_STATUSES = ["LOGIN_NOT_AVAILABLE", "OTP_NOT_RECEIVED"] as const;
// Statuses that mean the eSIM/SIM is in its device: it occupies a slot, and leaving them clears the
// device (and, for an eSIM, means it needs a new barcode).
export const IN_DEVICE_STATUSES: string[] = ["ASSIGNED", ...REGISTRATION_FAILED_STATUSES];

// Status transitions allowed for manual updates by Ops. FAILED, INVALID and DEACTIVATED all lead
// back to AVAILABLE - a manual status change is a common place for a misclick, so every "risky"
// outcome has a way back rather than being a dead end.
export const ALLOWED_MANUAL_TRANSITIONS: Record<string, EsimStatus[]> = {
  RECEIVED: ["AVAILABLE", "FAILED"],
  AVAILABLE: ["ASSIGNED", "INVALID"],
  ASSIGNED: ["AVAILABLE", "INVALID", "DEACTIVATED", "LOGIN_NOT_AVAILABLE", "OTP_NOT_RECEIVED"],
  LOGIN_NOT_AVAILABLE: ["ASSIGNED", "AVAILABLE", "INVALID", "DEACTIVATED", "OTP_NOT_RECEIVED"],
  OTP_NOT_RECEIVED: ["ASSIGNED", "AVAILABLE", "INVALID", "DEACTIVATED", "LOGIN_NOT_AVAILABLE"],
  FAILED: ["AVAILABLE"],
  INVALID: ["AVAILABLE"],
  DEACTIVATED: ["AVAILABLE"],
};

// User roles, from highest to lowest privilege.
// - SUPER_ADMIN: full access, including user management
// - ADMIN: full operational access (devices, collector config, inventory), no user management
// - OPERATIONS_ADMIN: eSIM/SIM inventory work (status updates, manual sync); Devices are view-only
// - USER: read-only across every module
export const ROLES = ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN", "USER"] as const;
export type Role = (typeof ROLES)[number];

// Reusable role groups for route guards, so permission intent stays readable at the call site.
export const ROLE_GROUPS = {
  MANAGE_USERS: ["SUPER_ADMIN"] as Role[],
  MANAGE_DEVICES: ["SUPER_ADMIN", "ADMIN"] as Role[],
  MANAGE_COLLECTOR_CONFIG: ["SUPER_ADMIN", "ADMIN"] as Role[],
  UPDATE_ESIM_STATUS: ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN"] as Role[],
  TRIGGER_SYNC: ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN"] as Role[],
  // Creating/editing/deleting a physical SIM record - same bar as MANAGE_DEVICES, since unlike
  // eSIM there's no collector populating these; every record is manually entered.
  MANAGE_PHYSICAL_SIMS: ["SUPER_ADMIN", "ADMIN"] as Role[],
  // Day-to-day status transitions/device assignment - same bar as UPDATE_ESIM_STATUS.
  UPDATE_PHYSICAL_SIM_STATUS: ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN"] as Role[],
  // Asking the provider for a new eSIM barcode (EsimBarcodeRequest) - Admin and above.
  REQUEST_NEW_BARCODE: ["SUPER_ADMIN", "ADMIN"] as Role[],
};

export const EMAIL_PROCESS_RESULTS = ["SUCCESS", "FAILED", "DUPLICATE", "IGNORED"] as const;
export type EmailProcessResult = (typeof EMAIL_PROCESS_RESULTS)[number];

function addressList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((address) => address.trim().toLowerCase())
    .filter(Boolean);
}

// Senders the Collector skips entirely (COLLECTOR_IGNORED_SENDERS, comma-separated): their mail
// lands in the dedicated mailbox but never carries an eSIM, so it gets no EmailLog row and no
// Inventory record. Matched on the address, case-insensitive.
export function collectorIgnoredSenders(): string[] {
  return addressList(process.env.COLLECTOR_IGNORED_SENDERS);
}

export function isIgnoredCollectorSender(sender: string): boolean {
  const lower = sender.toLowerCase();
  return collectorIgnoredSenders().some((address) => lower.includes(address));
}

// The only senders whose mail may create an eSIM or add a barcode - the provider's eSIM delivery
// addresses, from COLLECTOR_ALLOWED_SENDERS (comma-separated, matched as a substring of the From
// address, so a bare domain like "@provider.example" works too). Anything else in the mailbox
// (replies, notices, ...) is logged as IGNORED and touches nothing in Inventory.
// Left empty, every sender is accepted - fine for a demo, not recommended for a shared mailbox.
export function collectorProviderSenders(): string[] {
  return addressList(process.env.COLLECTOR_ALLOWED_SENDERS);
}

export function isCollectorProviderSender(sender: string): boolean {
  const allowed = collectorProviderSenders();
  if (allowed.length === 0) return true;
  const lower = sender.toLowerCase();
  return allowed.some((address) => lower.includes(address));
}

export const COLLECTOR_STATUSES = ["RUNNING", "IDLE", "ERROR"] as const;
export type CollectorStatusValue = (typeof COLLECTOR_STATUSES)[number];

// Sentinel for Device.esimSlotCount meaning "no cap" (shown client-side as "8/∞") - some devices
// don't have a fixed eSIM profile limit. Kept distinct from 0, which would mean "no slots at all".
export const ESIM_SLOT_UNLIMITED = -1;

// Same sentinel, for Device.physicalSimSlotCount.
export const PHYSICAL_SIM_SLOT_UNLIMITED = -1;

// SIM Inventory (physical) menu. Deliberately not shared with ESIM_STATUSES: there's no FAILED
// here (that's specifically "the collector couldn't parse the email," which doesn't apply to a
// manually-entered physical card), and LOST is unique to a physical item that can actually go
// missing.
export const PHYSICAL_SIM_STATUSES = [
  "RECEIVED",
  "AVAILABLE",
  "ASSIGNED",
  "LOGIN_NOT_AVAILABLE",
  "OTP_NOT_RECEIVED",
  "INVALID",
  "LOST",
  "DUPLICATE",
  "DEACTIVATED",
] as const;
export type PhysicalSimStatus = (typeof PHYSICAL_SIM_STATUSES)[number];

// Same "every risky outcome has a way back to AVAILABLE" philosophy as ALLOWED_MANUAL_TRANSITIONS
// for eSIM. DUPLICATE has no manual transition - a true duplicate entry is fixed by deleting the
// erroneous record, not by transitioning it.
export const ALLOWED_PHYSICAL_SIM_TRANSITIONS: Record<string, PhysicalSimStatus[]> = {
  RECEIVED: ["AVAILABLE", "INVALID", "LOST"],
  AVAILABLE: ["ASSIGNED", "INVALID", "LOST"],
  ASSIGNED: ["AVAILABLE", "INVALID", "LOST", "DEACTIVATED", "LOGIN_NOT_AVAILABLE", "OTP_NOT_RECEIVED"],
  LOGIN_NOT_AVAILABLE: ["ASSIGNED", "AVAILABLE", "DEACTIVATED", "OTP_NOT_RECEIVED"],
  OTP_NOT_RECEIVED: ["ASSIGNED", "AVAILABLE", "DEACTIVATED", "LOGIN_NOT_AVAILABLE"],
  INVALID: ["AVAILABLE"],
  LOST: ["AVAILABLE"],
  DEACTIVATED: ["AVAILABLE"],
};
