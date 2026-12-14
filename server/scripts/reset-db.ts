// Wipes all application data (e.g. before go-live), so the demo/mock records from development testing
// don't end up in the real inventory. Schema/migrations are untouched - only rows are deleted.
// Requires RESET_DB_CONFIRM=yes so it can't be run by accident (e.g. a copy-pasted npm script).
import { prisma } from "../src/lib/prisma";

async function main() {
  if (process.env.RESET_DB_CONFIRM !== "yes") {
    throw new Error(
      "Refusing to reset the database without RESET_DB_CONFIRM=yes (this deletes all data)"
    );
  }

  // Deleted in FK-dependency order: children before the parents they reference.
  await prisma.notification.deleteMany();
  await prisma.esimBarcodeRequest.deleteMany();
  await prisma.esimBarcode.deleteMany();
  await prisma.esimStatusHistory.deleteMany();
  await prisma.physicalSimStatusHistory.deleteMany();
  await prisma.physicalSim.deleteMany();
  await prisma.emailLog.deleteMany();
  await prisma.esim.deleteMany();
  await prisma.device.deleteMany();
  await prisma.mailboxAccount.deleteMany();
  await prisma.user.deleteMany();
  await prisma.counter.deleteMany();

  console.log("Database wiped. Run `npm run seed` (with ADMIN_EMAIL/ADMIN_PASSWORD set) next.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
