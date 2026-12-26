import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { slipHistory, isBankTransfer } from "@/lib/bank-transfers";
import { PRIVILEGES } from "@/lib/privileges";
import { customerSummaryFields, staffNameFields } from "@/lib/selects";
import { canAccessDivision, requirePrivilege } from "@/utils/authentication";
import { handleError, notFound } from "@/utils/handleError";
import { IdContext } from "@/utils/params";

// Staff: one bank transfer with its orders, every slip sent and its history
export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.PAYMENTS_READ);
  if (auth.error) {
    return auth.error;
  }

  try {
    const payment = await prisma.payment.findUnique({
      where: { id: id },
      include: {
        customer: { select: customerSummaryFields },
        order: { select: { division: true } },
        confirmedBy: { select: staffNameFields },
      },
    });
    if (payment == null || !isBankTransfer(payment) || !canAccessDivision(auth.user, payment.order.division)) {
      return notFound("Bank transfer");
    }

    const { ids, slips, alsoUsedFor } = await slipHistory(payment);
    const [payments, history] = await Promise.all([
      prisma.payment.findMany({
        where: { id: { in: ids } },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          reference: true,
          amount: true,
          status: true,
          order: {
            select: {
              id: true,
              reference: true,
              division: true,
              status: true,
              total: true,
              amountPaid: true,
              items: { orderBy: { sortOrder: "asc" }, select: { id: true, description: true, quantity: true, unit: true, lineTotal: true } },
            },
          },
        },
      }),
      prisma.auditLog.findMany({
        where: { entityType: "PAYMENT", entityId: id },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { id: true, action: true, details: true, createdAt: true, user: { select: staffNameFields } },
      }),
    ]);
    return NextResponse.json({
      message: "Bank transfer fetched",
      data: { ...payment, payments, slips, alsoUsedFor, history },
    });
  } catch (error) {
    return handleError(error);
  }
}
