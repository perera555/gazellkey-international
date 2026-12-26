import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { PaymentMethod, PaymentStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { customerSummaryFields, staffNameFields } from "@/lib/selects";
import { divisionWhere, requirePrivilege } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { searchParam } from "@/utils/params";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";

const VIEWS: Record<string, Prisma.PaymentWhereInput> = {
  WAITING: { status: PaymentStatus.PENDING, slipDocumentId: { not: null } }, // to approve
  NO_SLIP: { status: PaymentStatus.PENDING, slipDocumentId: null },
  APPROVED: { status: { in: [PaymentStatus.PAID, PaymentStatus.PARTIALLY_REFUNDED, PaymentStatus.REFUNDED] } },
  REJECTED: { status: PaymentStatus.REJECTED },
  ALL: {},
};

// Staff: /api/bank-transfers?view=WAITING&search=perera
export async function GET(request: NextRequest) {
  const auth = await requirePrivilege(request, PRIVILEGES.PAYMENTS_READ);
  if (auth.error) {
    return auth.error;
  }

  try {
    const params = getPageInfo(request);
    const view = VIEWS[searchParam(request, "view") ?? "ALL"];
    if (view == undefined) {
      throw new ApiError(400, `view must be one of: ${Object.keys(VIEWS).join(", ")}`);
    }
    const search = searchParam(request, "search");
    const contains = { contains: search, mode: "insensitive" as const };
    const where: Prisma.PaymentWhereInput = {
      AND: [
        { method: PaymentMethod.BANK_TRANSFER, provider: null, order: divisionWhere(auth.user) },
        view,
        search
          ? {
              OR: [
                { reference: contains },
                { checkoutReference: contains },
                { providerReference: contains },
                { order: { reference: contains } },
                { customer: { email: contains } },
                { customer: { firstName: contains } },
                { customer: { lastName: contains } },
              ],
            }
          : {},
      ],
    };

    const [payments, totalCount] = await Promise.all([
      prisma.payment.findMany({
        where: where,
        skip: params.skip,
        take: params.take,
        orderBy: [{ slipSubmittedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
        include: {
          customer: { select: customerSummaryFields },
          order: { select: { id: true, reference: true, division: true, total: true, status: true } },
          confirmedBy: { select: staffNameFields },
        },
      }),
      prisma.payment.count({ where: where }),
    ]);
    return NextResponse.json({
      message: "Bank transfers fetched",
      data: payments,
      pagination: buildPagination(params, totalCount),
    });
  } catch (error) {
    return handleError(error);
  }
}
