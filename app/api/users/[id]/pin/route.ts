import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { PRIVILEGES } from "@/lib/privileges";
import { requirePrivilege } from "@/utils/authentication";
import { handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";

// Administrators: the devices where a user has PIN sign-in
export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.USERS_READ);
  if (auth.error) {
    return auth.error;
  }
  try {
    const devices = await prisma.pinDevice.findMany({
      where: { userId: id },
      select: { id: true, label: true, createdAt: true, lastUsedAt: true, failedAttempts: true },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ message: "PIN devices fetched", data: devices });
  } catch (error) {
    return handleError(error);
  }
}

// Administrators: reset a user's PIN (forgotten PIN, lost device). PIN
// sign-in is switched off on all their devices; they sign in with email +
// password and choose a new PIN.
export async function DELETE(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.USERS_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const user = await prisma.user.findUnique({ where: { id: id }, select: { id: true } });
    if (user == null) {
      return notFound("User");
    }
    const removed = await prisma.pinDevice.deleteMany({ where: { userId: id } });
    await audit({ userId: auth.user.id, action: "auth.pin_reset", entityType: "USER", entityId: id, details: { devices: removed.count } });
    return NextResponse.json({ message: `PIN reset - removed from ${removed.count} device${removed.count == 1 ? "" : "s"}.` });
  } catch (error) {
    return handleError(error);
  }
}
