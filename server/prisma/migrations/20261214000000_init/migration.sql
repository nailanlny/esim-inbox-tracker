-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'USER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Counter" (
    "name" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "Device" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "brand" TEXT,
    "model" TEXT,
    "serialNumber" TEXT,
    "imei" TEXT,
    "eid" TEXT,
    "esimSlotCount" INTEGER NOT NULL DEFAULT 1,
    "physicalSimSlotCount" INTEGER NOT NULL DEFAULT 1,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Esim" (
    "id" TEXT NOT NULL,
    "internalId" TEXT NOT NULL,
    "msisdn" TEXT,
    "iccid" TEXT,
    "providerRef" TEXT,
    "qrCodeData" TEXT,
    "qrImagePath" TEXT,
    "activationCode" TEXT,
    "smDpAddress" TEXT,
    "puk" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'Provider X',
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "deviceId" TEXT,
    "mailboxAccountId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "notes" TEXT,
    "lastUpdated" TIMESTAMP(3) NOT NULL,
    "sourceEmailRef" TEXT NOT NULL,
    "needsNewBarcode" BOOLEAN NOT NULL DEFAULT false,
    "barcodeReviewNeeded" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Esim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EsimBarcode" (
    "id" TEXT NOT NULL,
    "esimId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "qrCodeData" TEXT,
    "qrImagePath" TEXT,
    "activationCode" TEXT,
    "smDpAddress" TEXT,
    "puk" TEXT,
    "iccid" TEXT,
    "providerRef" TEXT,
    "sourceEmailRef" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EsimBarcode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EsimBarcodeRequest" (
    "id" TEXT NOT NULL,
    "esimId" TEXT NOT NULL,
    "note" TEXT,
    "requestedById" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fulfilledAt" TIMESTAMP(3),
    "barcodeId" TEXT,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "EsimBarcodeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EsimStatusHistory" (
    "id" TEXT NOT NULL,
    "esimId" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "note" TEXT,
    "changedById" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EsimStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailLog" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "subject" TEXT,
    "sender" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "result" TEXT NOT NULL,
    "errorMessage" TEXT,
    "esimId" TEXT,
    "mailboxAccountId" TEXT,

    CONSTRAINT "EmailLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailboxAccount" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "dedicatedEmail" TEXT NOT NULL,
    "providerType" TEXT NOT NULL DEFAULT 'IMAP',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "pollingIntervalMinutes" INTEGER NOT NULL DEFAULT 5,
    "status" TEXT NOT NULL DEFAULT 'IDLE',
    "lastSyncAt" TIMESTAMP(3),
    "lastSuccessfulSyncAt" TIMESTAMP(3),
    "lastErrorMessage" TEXT,
    "totalEmailProcessed" INTEGER NOT NULL DEFAULT 0,
    "totalEsimCollected" INTEGER NOT NULL DEFAULT 0,
    "imapHost" TEXT,
    "imapPort" INTEGER,
    "imapSecure" BOOLEAN NOT NULL DEFAULT true,
    "imapUser" TEXT,
    "imapPassword" TEXT,
    "gmailRefreshToken" TEXT,
    "gmailAccessToken" TEXT,
    "gmailTokenExpiry" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailboxAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhysicalSim" (
    "id" TEXT NOT NULL,
    "internalId" TEXT NOT NULL,
    "iccid" TEXT,
    "msisdn" TEXT,
    "labelMsisdn" TEXT,
    "provider" TEXT,
    "product" TEXT,
    "materialCode" TEXT,
    "location" TEXT,
    "locationDesc" TEXT,
    "corporateName" TEXT,
    "segment" TEXT,
    "soDoReference" TEXT,
    "accountManager" TEXT,
    "providerAssignedAt" TIMESTAMP(3),
    "handlingUnit1" TEXT,
    "handlingUnit2" TEXT,
    "notes" TEXT,
    "deviceId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUpdated" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhysicalSim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhysicalSimStatusHistory" (
    "id" TEXT NOT NULL,
    "physicalSimId" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "note" TEXT,
    "changedById" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhysicalSimStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "esimId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Device_label_key" ON "Device"("label");

-- CreateIndex
CREATE UNIQUE INDEX "Device_serialNumber_key" ON "Device"("serialNumber");

-- CreateIndex
CREATE INDEX "Device_label_idx" ON "Device"("label");

-- CreateIndex
CREATE UNIQUE INDEX "Esim_internalId_key" ON "Esim"("internalId");

-- CreateIndex
CREATE UNIQUE INDEX "Esim_iccid_key" ON "Esim"("iccid");

-- CreateIndex
CREATE UNIQUE INDEX "Esim_providerRef_key" ON "Esim"("providerRef");

-- CreateIndex
CREATE UNIQUE INDEX "Esim_sourceEmailRef_key" ON "Esim"("sourceEmailRef");

-- CreateIndex
CREATE INDEX "Esim_status_idx" ON "Esim"("status");

-- CreateIndex
CREATE INDEX "Esim_provider_idx" ON "Esim"("provider");

-- CreateIndex
CREATE INDEX "Esim_deviceId_idx" ON "Esim"("deviceId");

-- CreateIndex
CREATE INDEX "Esim_mailboxAccountId_idx" ON "Esim"("mailboxAccountId");

-- CreateIndex
CREATE INDEX "Esim_msisdn_idx" ON "Esim"("msisdn");

-- CreateIndex
CREATE UNIQUE INDEX "EsimBarcode_esimId_sequence_key" ON "EsimBarcode"("esimId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "EsimBarcodeRequest_barcodeId_key" ON "EsimBarcodeRequest"("barcodeId");

-- CreateIndex
CREATE INDEX "EsimBarcodeRequest_esimId_idx" ON "EsimBarcodeRequest"("esimId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailLog_messageId_key" ON "EmailLog"("messageId");

-- CreateIndex
CREATE INDEX "EmailLog_mailboxAccountId_idx" ON "EmailLog"("mailboxAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "MailboxAccount_label_key" ON "MailboxAccount"("label");

-- CreateIndex
CREATE UNIQUE INDEX "MailboxAccount_dedicatedEmail_key" ON "MailboxAccount"("dedicatedEmail");

-- CreateIndex
CREATE UNIQUE INDEX "PhysicalSim_internalId_key" ON "PhysicalSim"("internalId");

-- CreateIndex
CREATE UNIQUE INDEX "PhysicalSim_iccid_key" ON "PhysicalSim"("iccid");

-- CreateIndex
CREATE INDEX "PhysicalSim_status_idx" ON "PhysicalSim"("status");

-- CreateIndex
CREATE INDEX "PhysicalSim_provider_idx" ON "PhysicalSim"("provider");

-- CreateIndex
CREATE INDEX "PhysicalSim_deviceId_idx" ON "PhysicalSim"("deviceId");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");

-- AddForeignKey
ALTER TABLE "Esim" ADD CONSTRAINT "Esim_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Esim" ADD CONSTRAINT "Esim_mailboxAccountId_fkey" FOREIGN KEY ("mailboxAccountId") REFERENCES "MailboxAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EsimBarcode" ADD CONSTRAINT "EsimBarcode_esimId_fkey" FOREIGN KEY ("esimId") REFERENCES "Esim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EsimBarcodeRequest" ADD CONSTRAINT "EsimBarcodeRequest_esimId_fkey" FOREIGN KEY ("esimId") REFERENCES "Esim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EsimBarcodeRequest" ADD CONSTRAINT "EsimBarcodeRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EsimBarcodeRequest" ADD CONSTRAINT "EsimBarcodeRequest_barcodeId_fkey" FOREIGN KEY ("barcodeId") REFERENCES "EsimBarcode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EsimStatusHistory" ADD CONSTRAINT "EsimStatusHistory_esimId_fkey" FOREIGN KEY ("esimId") REFERENCES "Esim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EsimStatusHistory" ADD CONSTRAINT "EsimStatusHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailLog" ADD CONSTRAINT "EmailLog_esimId_fkey" FOREIGN KEY ("esimId") REFERENCES "Esim"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailLog" ADD CONSTRAINT "EmailLog_mailboxAccountId_fkey" FOREIGN KEY ("mailboxAccountId") REFERENCES "MailboxAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhysicalSim" ADD CONSTRAINT "PhysicalSim_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhysicalSimStatusHistory" ADD CONSTRAINT "PhysicalSimStatusHistory_physicalSimId_fkey" FOREIGN KEY ("physicalSimId") REFERENCES "PhysicalSim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhysicalSimStatusHistory" ADD CONSTRAINT "PhysicalSimStatusHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_esimId_fkey" FOREIGN KEY ("esimId") REFERENCES "Esim"("id") ON DELETE SET NULL ON UPDATE CASCADE;

