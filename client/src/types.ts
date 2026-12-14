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

export interface Esim {
  id: string;
  internalId: string;
  msisdn: string | null;
  iccid: string | null;
  providerRef: string | null;
  qrCodeData: string | null;
  qrImagePath: string | null;
  activationCode: string | null;
  smDpAddress: string | null;
  puk: string | null;
  provider: string;
  receivedAt: string;
  device: { id: string; label: string } | null;
  deviceId: string | null;
  status: EsimStatus;
  lastUpdated: string;
  sourceEmailRef: string;
  createdAt: string;
  note: string | null;
  // Taken out of its device - its QR can't be installed again (server/src/lib/esimBarcode.ts).
  needsNewBarcode: boolean;
  // A new barcode arrived that Ops should check (not requested in the app, or still in a device).
  barcodeReviewNeeded: boolean;
  // List endpoint only.
  openBarcodeRequest?: { id: string; note: string | null; requestedAt: string; requestedBy: { name: string } | null } | null;
  barcodeCount?: number;
}

export interface EsimBarcode {
  id: string;
  sequence: number;
  qrCodeData: string | null;
  qrImagePath: string | null;
  activationCode: string | null;
  smDpAddress: string | null;
  puk: string | null;
  iccid: string | null;
  providerRef: string | null;
  sourceEmailRef: string | null;
  receivedAt: string;
}

export interface EsimBarcodeRequest {
  id: string;
  note: string | null;
  requestedAt: string;
  fulfilledAt: string | null;
  cancelledAt: string | null;
  requestedBy: { id: string; name: string } | null;
}

// GET /esims/:id
export interface EsimDetail extends Esim {
  barcodes: EsimBarcode[];
  barcodeRequests: EsimBarcodeRequest[];
  statusHistory: { id: string; fromStatus: EsimStatus | null; toStatus: EsimStatus; note: string | null; changedAt: string }[];
}

export interface EsimStatusHistoryEntry {
  id: string;
  fromStatus: EsimStatus | null;
  toStatus: EsimStatus;
  note: string | null;
  changedAt: string;
  esim: { id: string; internalId: string; device: { label: string } | null };
  changedBy: { id: string; name: string } | null;
}

export interface DeviceEsimSummary {
  id: string;
  internalId: string;
  status: EsimStatus;
  msisdn: string | null;
}

export interface Device {
  id: string;
  label: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  imei: string | null;
  eid: string | null;
  // -1 (ESIM_SLOT_UNLIMITED, mirrored client-side - no shared package with the server) means the
  // device has no eSIM cap, shown in the UI as "8/∞".
  esimSlotCount: number;
  // -1 (PHYSICAL_SIM_SLOT_UNLIMITED, mirrored client-side) means the device has no physical SIM
  // tray cap, shown in the UI as "8/∞".
  physicalSimSlotCount: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  esims: DeviceEsimSummary[];
  occupiedEsimSlots: number;
  // null when esimSlotCount is unlimited.
  availableEsimSlots: number | null;
  occupiedPhysicalSimSlots: number;
  // null when physicalSimSlotCount is unlimited.
  availablePhysicalSimSlots: number | null;
}

export interface DevicePhysicalSimSummary {
  id: string;
  internalId: string;
  status: PhysicalSimStatus;
  msisdn: string | null;
}

// GET /devices/:id (Device menu > click a device to open its detail modal). esims/physicalSims
// here are every one ever assigned to this device (not just currently-occupying), matching
// DeviceEsimSummary's own status field so the modal can filter to "currently linked" itself.
export interface DeviceDetail extends Device {
  physicalSims: DevicePhysicalSimSummary[];
}

export interface OverviewData {
  esims: {
    total: number;
    byStatus: Record<EsimStatus, number>;
    receivedInPeriod: number;
    needsNewBarcode: number;
    barcodeReviewNeeded: number;
    openBarcodeRequests: number;
  };
  physicalSims: {
    total: number;
    byStatus: Record<PhysicalSimStatus, number>;
    receivedInPeriod: number;
  };
  devices: { total: number; inUse: number };
  collector: {
    mailboxes: {
      id: string;
      label: string;
      status: "RUNNING" | "IDLE" | "ERROR";
      isActive: boolean;
      lastSyncAt: string | null;
      lastSuccessfulSyncAt: string | null;
      totalEsimCollected: number;
    }[];
    emails: Partial<Record<"SUCCESS" | "FAILED" | "DUPLICATE" | "IGNORED", number>>;
  };
}

// SIM Inventory (physical) menu. Deliberately its own status set, not shared with EsimStatus:
// no FAILED (there's no collector step to fail at - every record is entered by hand), and LOST is
// unique to a physical item that can actually go missing.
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

export interface PhysicalSim {
  id: string;
  internalId: string;
  iccid: string | null;
  // Some provider batch files label these confusingly: their
  // "MSISDN fisik" column is actually the number printed on the card's physical label (NOT the
  // real number), while their "New MSISDN" column is the real/genuine one. msisdn = real number,
  // labelMsisdn = the printed one - see server/prisma/schema.prisma for the full explanation.
  msisdn: string | null;
  labelMsisdn: string | null;
  provider: string | null;
  product: string | null;
  materialCode: string | null;
  location: string | null;
  locationDesc: string | null;
  corporateName: string | null;
  segment: string | null;
  soDoReference: string | null;
  accountManager: string | null; // the telco's Account Manager / Sales Manager name
  providerAssignedAt: string | null; // when the provider assigned/allocated this batch
  handlingUnit1: string | null;
  handlingUnit2: string | null;
  notes: string | null;
  device: { id: string; label: string } | null;
  deviceId: string | null;
  status: PhysicalSimStatus;
  receivedAt: string;
  lastUpdated: string;
  createdAt: string;
}

export interface PhysicalSimStatusHistoryEntry {
  id: string;
  fromStatus: PhysicalSimStatus | null;
  toStatus: PhysicalSimStatus;
  note: string | null;
  changedAt: string;
  // Present on the flat Logs-tab list (/logs/physical-sim-history); absent when embedded directly
  // under a SIM's own detail response (GET /physical-sims/:id), where it would be redundant.
  physicalSim?: { id: string; internalId: string; device: { label: string } | null };
  changedBy: { id: string; name: string } | null;
}

export interface PhysicalSimDetail extends PhysicalSim {
  statusHistory: PhysicalSimStatusHistoryEntry[];
}

export interface EmailLogEntry {
  id: string;
  messageId: string;
  subject: string | null;
  sender: string | null;
  receivedAt: string;
  processedAt: string;
  result: "SUCCESS" | "FAILED" | "DUPLICATE" | "IGNORED";
  errorMessage: string | null;
  esimId: string | null;
  esim?: { id: string; internalId: string } | null;
  mailboxAccount?: { id: string; label: string } | null;
}

export type MailboxProviderType = "IMAP" | "GMAIL_OAUTH";
export type MailboxStatus = "RUNNING" | "IDLE" | "ERROR";

// Collector menu: one dedicated mailbox account. IMAP fields are only meaningful when
// providerType is "IMAP"; a Gmail-connected mailbox has none of them set.
export interface MailboxAccount {
  id: string;
  label: string;
  dedicatedEmail: string;
  providerType: MailboxProviderType;
  isActive: boolean;
  pollingIntervalMinutes: number;
  status: MailboxStatus;
  lastSyncAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastErrorMessage: string | null;
  totalEmailProcessed: number;
  totalEsimCollected: number;
  imapHost: string | null;
  imapPort: number | null;
  imapSecure: boolean;
  imapUser: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MailboxAccountDetail extends MailboxAccount {
  recentFailures: EmailLogEntry[];
}

export const ROLES = ["SUPER_ADMIN", "ADMIN", "OPERATIONS_ADMIN", "USER"] as const;
export type Role = (typeof ROLES)[number];

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  kind: "BARCODE_RECEIVED" | "BARCODE_UNREADABLE";
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
  esim: { id: string; internalId: string } | null;
}
