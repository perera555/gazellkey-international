import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { AppointmentStatus, EntityType, Role } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import {
  ACTIVE_STATUSES,
  appointmentPlace,
  assertNoClash,
  customerAppointmentView,
  formatAppointmentTime,
  googleCalendarAddUrl,
  lockSlot,
  MODE_LABELS,
  slotEnd,
  syncAppointmentCalendar,
} from "@/lib/appointments";
import { isRecordOwner } from "@/lib/access";
import { isCalendarEnabled, missingCalendarSettings } from "@/lib/googleCalendar";
import { notifyCustomer } from "@/lib/notifications";
import { adminUrl, customerContact, emailOffice } from "@/lib/officeAlerts";
import { assertAssignableStaff } from "@/lib/staff";
import { staffNameFields } from "@/lib/selects";
import { AppointmentUpdateRequestSchema } from "@/types/dto/appointment";
import {
  canAccessDivision,
  hasPrivilege,
  requirePrivilege,
  requireUser,
} from "@/utils/authentication";
import { ApiError, handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";

// Status changes. Leaving REQUESTED (approve or reject) is for admins only,
// see PUT. A customer cancels a request through the cancel route. Finished appointments stay finished -
// book a new one instead of reopening.
const NEXT_STATUSES: Record<AppointmentStatus, AppointmentStatus[]> = {
  REQUESTED: [AppointmentStatus.CONFIRMED, AppointmentStatus.REJECTED],
  CONFIRMED: [
    AppointmentStatus.COMPLETED,
    AppointmentStatus.CANCELLED,
    AppointmentStatus.NO_SHOW,
  ],
  REJECTED: [],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

function staffInclude() {
  return {
    customer: true,
    assignedTo: { select: staffNameFields },
    enquiry: { select: { id: true, reference: true, subject: true } },
  };
}

// Staff with the privilege (their divisions), or the customer it belongs to
export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }

  try {
    const appointment = await prisma.appointment.findUnique({
      where: { id: id },
      include: staffInclude(),
    });
    if (appointment == null) {
      return notFound("Appointment");
    }

    if (hasPrivilege(auth.user, PRIVILEGES.APPOINTMENTS_READ)) {
      if (!canAccessDivision(auth.user, appointment.division)) {
        return notFound("Appointment");
      }
      return NextResponse.json({
        message: "Appointment fetched",
        data: {
          ...appointment,
          calendarEnabled: isCalendarEnabled(),
          calendarMissing: missingCalendarSettings(),
          googleCalendarUrl: googleCalendarAddUrl(appointment),
        },
      });
    }

    if (!(await isRecordOwner(auth.user, appointment))) {
      return notFound("Appointment");
    }
    return NextResponse.json({
      message: "Appointment fetched",
      data: customerAppointmentView(appointment),
    });
  } catch (error) {
    return handleError(error);
  }
}

// Admins: approve, reject, reschedule. Staff: assign, add meeting details, and
// complete / no-show / cancel an appointment that was approved.
export async function PUT(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.APPOINTMENTS_EDIT);
  if (auth.error) {
    return auth.error;
  }

  try {
    const body = AppointmentUpdateRequestSchema.parse(await request.json());

    const existing = await prisma.appointment.findUnique({ where: { id: id } });
    if (existing == null || !canAccessDivision(auth.user, existing.division)) {
      return notFound("Appointment");
    }

    const status = body.status ?? existing.status;
    const isAdmin = auth.user.role == Role.ADMIN;
    if (!isAdmin && existing.status == AppointmentStatus.REQUESTED && status != existing.status) {
      throw new ApiError(403, "Only an administrator can approve or reject an appointment.");
    }
    if (status != existing.status && !NEXT_STATUSES[existing.status].includes(status)) {
      throw new ApiError(
        400,
        `A ${existing.status.toLowerCase()} appointment cannot be changed to ${status.toLowerCase()}.`,
      );
    }
    const isEnding = status == AppointmentStatus.CANCELLED || status == AppointmentStatus.REJECTED;
    if (isEnding && existing.status != status && !body.cancelReason) {
      throw new ApiError(400, "cancelReason: please give a reason for the customer");
    }

    // reschedule: new start and/or length
    const wantsNewTime = body.startAt != undefined || body.durationMinutes != undefined;
    const startAt = body.startAt ?? existing.startAt;
    const minutes =
      body.durationMinutes ??
      Math.round((existing.endAt.getTime() - existing.startAt.getTime()) / 60_000);
    const endAt = slotEnd(startAt, minutes);
    const timeChanged =
      startAt.getTime() != existing.startAt.getTime() ||
      endAt.getTime() != existing.endAt.getTime();

    if (wantsNewTime && timeChanged && !ACTIVE_STATUSES.includes(status)) {
      throw new ApiError(400, "Only pending or confirmed appointments can be rescheduled.");
    }
    if (timeChanged && !isAdmin) {
      throw new ApiError(403, "Only an administrator can reschedule an appointment.");
    }
    const isApproval = status == AppointmentStatus.CONFIRMED && existing.status != status;
    if ((isApproval || timeChanged) && startAt <= new Date()) {
      throw new ApiError(400, "This time has already passed. Please choose a new time.");
    }

    if (body.assignedToId) {
      await assertAssignableStaff(body.assignedToId, existing.division);
    }

    await prisma.$transaction(async (tx) => {
      if (timeChanged || isApproval) {
        await lockSlot(tx, existing.division, startAt, endAt);
        await assertNoClash(startAt, endAt, existing.division, id, tx);
      }
      // Only if nobody changed it since we read it: two admins pressing Approve
      // together must not send two emails, or undo a customer's cancellation
      const saved = await tx.appointment.updateMany({
        where: { id: id, status: existing.status, updatedAt: existing.updatedAt },
        data: {
          status: status,
          startAt: startAt,
          endAt: endAt,
          mode: body.mode,
          assignedToId: body.assignedToId,
          location: body.location,
          meetingLink: body.meetingLink,
          staffNotes: body.staffNotes,
          cancelReason: isEnding ? body.cancelReason : undefined,
        },
      });
      if (saved.count == 0) {
        throw new ApiError(409, "Someone else just changed this appointment. Please refresh the page.");
      }
    });

    // Google Calendar follows the new state (adds, moves or removes the event)
    await syncAppointmentCalendar(id);

    const appointment = await prisma.appointment.findUniqueOrThrow({
      where: { id: id },
      include: staffInclude(),
    });

    if (status != existing.status) {
      await audit({
        userId: auth.user.id,
        action: "appointment.status_changed",
        entityType: "APPOINTMENT",
        entityId: id,
        details: { from: existing.status, to: status, reason: body.cancelReason ?? null },
      });
    }
    if (timeChanged) {
      await audit({
        userId: auth.user.id,
        action: "appointment.rescheduled",
        entityType: "APPOINTMENT",
        entityId: id,
        details: { from: existing.startAt.toISOString(), to: startAt.toISOString() },
      });
    }
    if (body.assignedToId !== undefined && body.assignedToId != existing.assignedToId) {
      await audit({
        userId: auth.user.id,
        action: "appointment.assigned",
        entityType: "APPOINTMENT",
        entityId: id,
        details: { from: existing.assignedToId, to: body.assignedToId },
      });
    }

    // Tell the customer about the changes that matter to them
    const customer = appointment.customer;
    const when = formatAppointmentTime(appointment.startAt);
    const details = `When: ${when}\nType: ${MODE_LABELS[appointment.mode]}\nWhere: ${appointmentPlace(appointment)}`;
    const addLink = `\n\nAdd it to your Google Calendar:\n${googleCalendarAddUrl(appointment)}`;

    if (isApproval) {
      await notifyCustomer({
        customer: customer,
        subject: `Appointment ${appointment.reference} confirmed`,
        body: `Dear ${customer.firstName},\n\nYour appointment "${appointment.subject}" is confirmed.\n\n${details}${addLink}\n\nIf you cannot make it, you can cancel it in your account or reply to this email.`,
        entityType: EntityType.APPOINTMENT,
        entityId: id,
      });
    } else if (status == AppointmentStatus.REJECTED && existing.status != status) {
      await notifyCustomer({
        customer: customer,
        subject: `Appointment request ${appointment.reference} not approved`,
        body: `Dear ${customer.firstName},\n\nWe are sorry, we cannot accept your appointment request "${appointment.subject}" for ${when}.\nReason: ${body.cancelReason}\n\nYou are welcome to choose another time on our website.`,
        entityType: EntityType.APPOINTMENT,
        entityId: id,
      });
    } else if (status == AppointmentStatus.CANCELLED && existing.status != status) {
      await notifyCustomer({
        customer: customer,
        subject: `Appointment ${appointment.reference} cancelled`,
        body: `Dear ${customer.firstName},\n\nWe are sorry, your appointment on ${when} has been cancelled.\nReason: ${body.cancelReason}\n\nYou are welcome to book a new time on our website.`,
        entityType: EntityType.APPOINTMENT,
        entityId: id,
      });
    } else if (ACTIVE_STATUSES.includes(status) && timeChanged) {
      await notifyCustomer({
        customer: customer,
        subject: `Appointment ${appointment.reference} moved to a new time`,
        body: `Dear ${customer.firstName},\n\nYour appointment "${appointment.subject}" has a new time.\n\n${details}${status == AppointmentStatus.CONFIRMED ? addLink : "\n\nIt still has to be approved: we will email you again when it is confirmed."}`,
        entityType: EntityType.APPOINTMENT,
        entityId: id,
      });
    }

    // One email to the team for this change (every team mailbox)
    const change = isApproval
      ? "confirmed"
      : isEnding && existing.status != status
        ? status.toLowerCase() // rejected, cancelled
        : timeChanged
          ? "rescheduled"
          : null;
    if (change) {
      const lines = [
        `${auth.user.firstName} ${auth.user.lastName}: this appointment is ${change}.`,
        "",
        details,
        timeChanged ? `Old time: ${formatAppointmentTime(existing.startAt)}` : null,
        `Customer: ${customerContact(customer)}`,
        `Email: ${customer.email}`,
        `Staff: ${appointment.assignedTo ? `${appointment.assignedTo.firstName} ${appointment.assignedTo.lastName}` : "Not assigned yet"}`,
        isEnding ? `Reason: ${body.cancelReason}` : null,
        status == AppointmentStatus.REQUESTED ? "\nIt still has to be approved." : null,
        `\nOpen it:\n${adminUrl(`/appointments/${id}`)}`,
      ];
      await emailOffice(
        `Appointment ${appointment.reference} ${change}: ${appointment.subject}`,
        lines.filter((line) => line != null).join("\n"),
        EntityType.APPOINTMENT,
        id,
      );
    }

    return NextResponse.json({
      message: "Appointment updated successfully",
      data: {
        ...appointment,
        calendarEnabled: isCalendarEnabled(),
        calendarMissing: missingCalendarSettings(),
        googleCalendarUrl: googleCalendarAddUrl(appointment),
      },
    });
  } catch (error) {
    return handleError(error);
  }
}
