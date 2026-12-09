// Our head office in Kottawa (from the old gazellekey.com website), so the
// website's Branches page is not empty. Add the other branches in the admin
// portal (Website > Branches).
// Safe to run again: only added when there is no head office yet.
//   npm run seed:branches
import "dotenv/config";
import prisma from "../lib/prisma";
import { BranchType, Division, PublishStatus } from "../app/generated/prisma/enums";

async function main() {
  const existing = await prisma.branch.findFirst({ where: { type: BranchType.HEAD_OFFICE } });
  if (existing) {
    console.log("Head office already added - nothing to do.");
    return;
  }
  await prisma.branch.create({
    data: {
      name: "Head office - Kottawa",
      type: BranchType.HEAD_OFFICE,
      country: "Sri Lanka",
      city: "Pannipitiya",
      address: "No: 1566/B Sirimalwatta, Kottawa, Pannipitiya 10230",
      phone: "+94 11 753 5950",
      email: "info@gazellekey.com",
      openingHours: "Mon - Sat, 8.30 am - 5.30 pm",
      mapUrl: "https://g.page/GKTSP?share",
      description: "Our main office: travel, work visas, events, gems, vehicles, import and export - one team for everything.",
      divisions: Object.values(Division),
      sortOrder: 0,
      status: PublishStatus.PUBLISHED,
    },
  });
  console.log("Added the head office.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
