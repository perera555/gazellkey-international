import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { EntityType } from "@/app/generated/prisma/enums";
import { REQUEST_STATUS_LABELS, REQUEST_TYPE_LABELS } from "@/lib/customer-requests";
import { notifyCustomer } from "@/lib/notifications";
import { PRIVILEGES } from "@/lib/privileges";
import { CustomerRequestUpdateSchema } from "@/types/dto/policy";
import { requirePrivilege } from "@/utils/authentication";
import { ApiError, handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";

const INCLUDE = {
  customer: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
  order: {
    select: {
      id: true,
      reference: true,
      status: true,
      division: true,
      currency: true,
      total: true,
      amountPaid: true,
      createdAt: true,
      payments: { select: { id: true, reference: true, amount: true, refundedAmount: true, status: true, method: true, paidAt: true } },
    },
  },
  handledBy: { select: { firstName: true, lastName: true } },
} as const;

// Staff: one customer request with the booking and its payments
export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.ORDERS_READ);
  if (auth.error) {
    return auth.error;
  }
  try {
    const found = await prisma.customerRequest.findUnique({ where: { id: id }, include: INCLUDE });
    if (found == null) {
      return notFound("Request");
    }
    return NextResponse.json({ message: "Request fetched", data: found });
  } catch (error) {
    return handleError(error);
  }
}

// Staff answer a request: change its status and / or write a reply.
// Approving a cancellation or refund here does not cancel the booking or pay
// money back - staff do that on the order / payment, after checking the
// supplier's conditions. The customer gets the reply by email / SMS.
export async function PATCH(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.ORDERS_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const body = CustomerRequestUpdateSchema.parse(await request.json());
    if (body.status == undefined && body.staffResponse == undefined) {
      throw new ApiError(400, "Nothing to change.");
    }
    const existing = await prisma.customerRequest.findUnique({ where: { id: id } });
    if (existing == null) {
      return notFound("Request");
    }
    const answered = body.staffResponse != undefined && body.staffResponse != existing.staffResponse;
    const updated = await prisma.customerRequest.update({
      where: { id: id },
      data: {
        status: body.status,
        staffResponse: body.staffResponse,
        handledById: auth.user.id,
        ...(answered || body.status ? { respondedAt: new Date() } : {}),
      },
      include: INCLUDE,
    });

    await audit({
      userId: auth.user.id,
      action: "customer_request.updated",
      entityType: "CUSTOMER_REQUEST",
      entityId: id,
      details: { from: existing.status, to: updated.status, answered },
    });

    if (body.notifyCustomer && (answered || updated.status != existing.status)) {
      const label = REQUEST_TYPE_LABELS[updated.type].toLowerCase();
      await notifyCustomer({
        customer: { id: updated.customer.id, email: updated.customer.email, phone: updated.customer.phone },
        subject: `Your ${label} ${updated.reference} is ${REQUEST_STATUS_LABELS[updated.status]}`,
        body:
          `Dear ${updated.customer.firstName},\n\nYour ${label} ${updated.reference}` +
          (updated.order ? ` (booking ${updated.order.reference})` : "") +
          ` is now ${REQUEST_STATUS_LABELS[updated.status]}.` +
          (updated.staffResponse ? `\n\nOur reply:\n${updated.staffResponse}` : "") +
          "\n\nYou can see the full request in My account > Requests. If you are not satisfied with the answer, please see our Complaints and Dispute Resolution Policy.",
        entityType: EntityType.CUSTOMER_REQUEST,
        entityId: id,
      });
    }

    return NextResponse.json({ message: "Request updated", data: updated });
  } catch (error) {
    return handleError(error);
  }
}
