import prisma from "@/lib/prisma";
import { after, NextRequest, NextResponse } from "next/server";
import { EntityType, OrderStatus } from "@/app/generated/prisma/enums";
import { findOrCreateCustomer, getCustomerForUser } from "@/lib/customers";
import { FIRST_REPLY_DAYS, NEEDS_ORDER, REQUEST_TYPE_LABELS } from "@/lib/customer-requests";
import { notifyCustomer } from "@/lib/notifications";
import { adminUrl, customerContact, emailOffice, smsOffice } from "@/lib/officeAlerts";
import { CustomerRequestCreateSchema } from "@/types/dto/policy";
import { requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { nextReference } from "@/utils/reference";

// The signed-in customer's cancellation, refund, support requests and complaints
export async function GET(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    const customer = await getCustomerForUser(auth.user.id);
    if (customer == null) {
      return NextResponse.json({ message: "No requests yet", data: [] });
    }
    const requests = await prisma.customerRequest.findMany({
      where: { customerId: customer.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        reference: true,
        type: true,
        status: true,
        subject: true,
        message: true,
        amount: true,
        staffResponse: true,
        respondedAt: true,
        createdAt: true,
        order: { select: { id: true, reference: true, currency: true } },
      },
    });
    return NextResponse.json({ message: "Requests fetched", data: requests });
  } catch (error) {
    return handleError(error);
  }
}

// New request. Cancellation and refund requests must name one of the
// customer's own bookings.
export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    const body = CustomerRequestCreateSchema.parse(await request.json());
    if (NEEDS_ORDER.includes(body.type) && !body.orderId) {
      throw new ApiError(400, "Please choose the booking / order this request is about.");
    }
    const customer = await findOrCreateCustomer({
      email: auth.user.email,
      firstName: auth.user.firstName,
      lastName: auth.user.lastName,
      userId: auth.user.id,
    });

    let order = null;
    if (body.orderId) {
      order = await prisma.order.findFirst({ where: { id: body.orderId, customerId: customer.id } });
      if (order == null) {
        throw new ApiError(404, "Booking not found.");
      }
      if (body.type == "CANCELLATION" && (order.status == OrderStatus.CANCELLED || order.status == OrderStatus.COMPLETED)) {
        throw new ApiError(409, `This booking is already ${order.status.toLowerCase()}.`);
      }
      const open = await prisma.customerRequest.findFirst({
        where: { orderId: order.id, type: body.type, status: { in: ["OPEN", "IN_REVIEW"] } },
      });
      if (open) {
        throw new ApiError(409, `You already have an open ${REQUEST_TYPE_LABELS[body.type].toLowerCase()} for this booking (${open.reference}).`);
      }
    }

    const created = await prisma.customerRequest.create({
      data: {
        reference: await nextReference("REQ"),
        type: body.type,
        customerId: customer.id,
        orderId: order?.id,
        subject: body.subject,
        message: body.message,
        amount: body.amount,
      },
    });

    await audit({
      userId: auth.user.id,
      action: "customer_request.created",
      entityType: "CUSTOMER_REQUEST",
      entityId: created.id,
      details: { type: created.type, orderId: order?.id ?? null },
    });

    const label = REQUEST_TYPE_LABELS[created.type];
    await notifyCustomer({
      customer: customer,
      subject: `We received your ${label.toLowerCase()} ${created.reference}`,
      body:
        `Dear ${customer.firstName},\n\nThank you. We received your ${label.toLowerCase()} "${created.subject}"` +
        (order ? ` about booking ${order.reference}` : "") +
        `. Your request reference is ${created.reference}.\n\n` +
        `We will reply within ${FIRST_REPLY_DAYS[created.type]} working days. ` +
        (created.type == "CANCELLATION" || created.type == "REFUND"
          ? "Cancellation charges and refunds follow the conditions of your booking and of the airline, hotel or other supplier, as set out in our Cancellation Policy and Refund Policy. "
          : "") +
        "You can follow the request in My account > Requests.",
      entityType: EntityType.CUSTOMER_REQUEST,
      entityId: created.id,
    });

    after(async () => {
      const openUrl = adminUrl(`/requests/${created.id}`);
      await emailOffice(
        `New ${label.toLowerCase()} ${created.reference}: ${created.subject}`,
        `${order ? `Booking: ${order.reference}\n` : ""}Customer: ${customerContact(customer)}\nEmail: ${customer.email}\n\nOpen it:\n${openUrl}`,
        EntityType.CUSTOMER_REQUEST,
        created.id,
      );
      await smsOffice(
        `Gazellekey: New ${label.toLowerCase()} ${created.reference}${order ? ` for ${order.reference}` : ""}. ` +
          `${customerContact(customer)}. Open: ${openUrl}`,
        EntityType.CUSTOMER_REQUEST,
        created.id,
      );
    });

    return NextResponse.json({ message: `${label} sent - reference ${created.reference}`, data: created }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
