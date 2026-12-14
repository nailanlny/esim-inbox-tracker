import { Prisma } from "@prisma/client";

// An eSIM number's barcodes (EsimBarcode) and the requests Ops raise for a new one
// (EsimBarcodeRequest) - see schema.prisma. Shared by the collector (a re-issued barcode email)
// and the Inventory manual barcode upload.

export const OPEN_BARCODE_REQUEST = { fulfilledAt: null, cancelledAt: null } as const;

export type BarcodeData = {
  qrCodeData?: string | null;
  qrImagePath?: string | null;
  activationCode?: string | null;
  smDpAddress?: string | null;
  puk?: string | null;
  iccid?: string | null;
  providerRef?: string | null;
  sourceEmailRef?: string | null;
  receivedAt: Date;
};

// Adds the eSIM's next barcode (sequence max+1) and, if Ops had an open request for one, marks it
// fulfilled by this barcode. The caller updates the Esim row itself (current barcode fields,
// status, flags), since what changes there differs between the collector and a manual upload.
export async function recordBarcode(tx: Prisma.TransactionClient, esimId: string, data: BarcodeData) {
  const last = await tx.esimBarcode.findFirst({ where: { esimId }, orderBy: { sequence: "desc" }, select: { sequence: true } });
  const barcode = await tx.esimBarcode.create({ data: { ...data, esimId, sequence: (last?.sequence ?? 0) + 1 } });
  const open = await tx.esimBarcodeRequest.findFirst({ where: { esimId, ...OPEN_BARCODE_REQUEST }, orderBy: { requestedAt: "desc" } });
  const request = open
    ? await tx.esimBarcodeRequest.update({ where: { id: open.id }, data: { fulfilledAt: new Date(), barcodeId: barcode.id } })
    : null;
  return { barcode, request };
}
