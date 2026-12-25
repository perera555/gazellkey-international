import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { AppointmentStatus, EntityType, Role } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import {
  ACTIVE_STATUSES,
  customerAppointmentView,
  formatAppointmentTime,
  syncAppointmentCalendar,
} from "@/lib/appointments";
import { isRecordOwner } from "@/lib/access";
import { notifyCustomer } from "@/lib/notifications";
import { customerContact, emailOffice } from "@/lib/officeAlerts";
import { AppointmentCancelRequestSchema } from "@/types/dto/appointment";
import {
  canAccessDivision,
  hasPrivilege,
  requireUser,
} from "@/utils/authentication";
import { ApiError, handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";

// The customer cancels their own appointment from the website account
// (staff may use it too). Removes it from Google Calendar.
export async function POST(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }

  try {
    const body = AppointmentCancelRequestSchema.parse(
      await request.json().catch(() => ({})),
    );

    const existing = await prisma.appointment.findUnique({
      where: { id: id },
      include: { customer: true },
    });
    if (existing == null) {
      return notFound("Appointment");
    }

    const isStaff =
      hasPrivilege(auth.user, PRIVILEGES.APPOINTMENTS_EDIT) &&
      canAccessDivision(auth.user, existing.division);
    const isOwner = await isRecordOwner(auth.user, existing);
    if (!isStaff && !isOwner) {
      return notFound("Appointment");
    }
    if (!isOwner && auth.user.role != Role.ADMIN && existing.status == AppointmentStatus.REQUESTED) {
      throw new ApiError(403, "Only an administrator can decide about a pending appointment.");
    }

    if (!ACTIVE_STATUSES.includes(existing.status)) {
      throw new ApiError(400, "This appointment can no longer be cancelled.");
    }
    if (existing.startAt <= new Date()) {
      throw new ApiError(400, "This appointment has already started.");
    }

    const reason =
      body.reason || (isStaff ? "Cancelled by our team" : "Cancelled by the customer");

    // only if it was not changed or cancelled by someone else just now
    const saved = await prisma.appointment.updateMany({
      where: { id: id, status: existing.status, updatedAt: existing.updatedAt },
      data: { status: AppointmentStatus.CANCELLED, cancelReason: reason },
    });
    if (saved.count == 0) {
      throw new ApiError(409, "This appointment was just changed. Please refresh the page.");
    }
    const appointment = await prisma.appointment.findUniqueOrThrow({ where: { id: id } });

    await syncAppointmentCalendar(id);

    await audit({
      userId: auth.user.id,
      action: "appointment.status_changed",
      entityType: "APPOINTMENT",
      entityId: id,
      details: { from: existing.status, to: AppointmentStatus.CANCELLED, reason: reason },
    });

    await notifyCustomer({
      customer: existing.customer,
      subject: `Appointment ${existing.reference} cancelled`,
      body: `Dear ${existing.customer.firstName},\n\nYour appointment on ${formatAppointmentTime(existing.startAt)} has been cancelled.\nReason: ${reason}\n\nYou are welcome to book a new time on our website.`,
      entityType: EntityType.APPOINTMENT,
      entityId: id,
    });

    await emailOffice(
      `Appointment ${existing.reference} cancelled: ${existing.subject}`,
      `This appointment was cancelled.\n\nWhen: ${formatAppointmentTime(existing.startAt)}\nCustomer: ${customerContact(existing.customer)}\nReason: ${reason}`,
      EntityType.APPOINTMENT,
      id,
    );

    return NextResponse.json({
      message: "Appointment cancelled",
      data: customerAppointmentView(appointment),
    });
  } catch (error) {
    return handleError(error);
  }
}
