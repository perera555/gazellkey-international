import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { CustomerRequestStatus, CustomerRequestType } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { requirePrivilege } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";
import { enumParam, searchParam } from "@/utils/params";

// Staff: customer requests (cancellations, refunds, support, complaints)
//   ?type=REFUND  ?status=OPEN  ?open=true (OPEN + IN_REVIEW)  ?search=REQ-... / ORD ref / name / email
export async function GET(request: NextRequest) {
  const auth = await requirePrivilege(request, PRIVILEGES.ORDERS_READ);
  if (auth.error) {
    return auth.error;
  }
  try {
    const page = getPageInfo(request);
    const type = enumParam(request, "type", CustomerRequestType);
    const status = enumParam(request, "status", CustomerRequestStatus);
    const search = searchParam(request, "search")?.trim();
    const where: Prisma.CustomerRequestWhereInput = {
      ...(type ? { type } : {}),
      ...(status
        ? { status }
        : searchParam(request, "open") == "true"
          ? { status: { in: [CustomerRequestStatus.OPEN, CustomerRequestStatus.IN_REVIEW] } }
          : {}),
      ...(search
        ? {
            OR: [
              { reference: { contains: search, mode: "insensitive" } },
              { subject: { contains: search, mode: "insensitive" } },
              { order: { reference: { contains: search, mode: "insensitive" } } },
              { customer: { email: { contains: search, mode: "insensitive" } } },
              { customer: { firstName: { contains: search, mode: "insensitive" } } },
              { customer: { lastName: { contains: search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    const [data, total, openCount] = await Promise.all([
      prisma.customerRequest.findMany({
        where,
        skip: page.skip,
        take: page.take,
        orderBy: { createdAt: "desc" },
        include: {
          customer: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
          order: { select: { id: true, reference: true, status: true, currency: true, total: true, amountPaid: true } },
          handledBy: { select: { firstName: true, lastName: true } },
        },
      }),
      prisma.customerRequest.count({ where }),
      prisma.customerRequest.count({ where: { status: { in: [CustomerRequestStatus.OPEN, CustomerRequestStatus.IN_REVIEW] } } }),
    ]);
    return NextResponse.json({ message: "Requests fetched", data, openCount, pagination: buildPagination(page, total) });
  } catch (error) {
    return handleError(error);
  }
}
