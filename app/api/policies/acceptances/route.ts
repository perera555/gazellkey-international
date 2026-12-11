import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { PRIVILEGES } from "@/lib/privileges";
import { requirePrivilege } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";
import { searchParam } from "@/utils/params";

// Staff: the record of accepted policies (who, which versions, when, for what).
//   ?search= a reference (TRV-ORD-..., CHK-...) or an email address
export async function GET(request: NextRequest) {
  const auth = await requirePrivilege(request, PRIVILEGES.CUSTOMERS_READ);
  if (auth.error) {
    return auth.error;
  }
  try {
    const page = getPageInfo(request);
    const search = searchParam(request, "search")?.trim();
    const where: Prisma.PolicyAcceptanceWhereInput = search
      ? {
          OR: [
            { reference: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
          ],
        }
      : {};
    const [data, total] = await Promise.all([
      prisma.policyAcceptance.findMany({ where, skip: page.skip, take: page.take, orderBy: { createdAt: "desc" } }),
      prisma.policyAcceptance.count({ where }),
    ]);
    return NextResponse.json({ message: "Acceptances fetched", data, pagination: buildPagination(page, total) });
  } catch (error) {
    return handleError(error);
  }
}
