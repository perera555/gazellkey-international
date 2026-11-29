import prisma from "@/lib/prisma";
import { compare } from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import { UserStatus } from "@/app/generated/prisma/enums";
import { clearPinCookie, deviceKeyOf, hashDeviceKey, MAX_ATTEMPTS, STAFF_ROLES } from "@/lib/pin-login";
import { PinLoginRequestSchema } from "@/types/dto/pin";
import { createLoginToken, SESSION_SECONDS, setLoginCookie } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";

// Staff sign in with their PIN on a trusted device. The sign-in lasts until
// the browser closes (or a day), then the PIN is asked again.
export async function POST(request: NextRequest) {
  try {
    const body = PinLoginRequestSchema.parse(await request.json());
    const key = deviceKeyOf(request);
    const device = key
      ? await prisma.pinDevice.findUnique({ where: { deviceKeyHash: hashDeviceKey(key) }, include: { user: true } })
      : null;

    if (device == null || device.user.status != UserStatus.ACTIVE || !STAFF_ROLES.includes(device.user.role)) {
      const response = NextResponse.json(
        { message: "PIN sign-in is not set up on this device. Please sign in with email and password.", pinOff: true },
        { status: 401 },
      );
      clearPinCookie(response);
      return response;
    }

    if (!(await compare(body.pin, device.pinHash))) {
      const attempts = device.failedAttempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await prisma.pinDevice.delete({ where: { id: device.id } });
        await audit({ userId: device.userId, action: "auth.pin_locked", entityType: "USER", entityId: device.userId });
        const response = NextResponse.json(
          { message: "Too many wrong PINs. PIN sign-in is now off on this device - please sign in with email and password.", pinOff: true },
          { status: 401 },
        );
        clearPinCookie(response);
        return response;
      }
      await prisma.pinDevice.update({ where: { id: device.id }, data: { failedAttempts: attempts } });
      const left = MAX_ATTEMPTS - attempts;
      return NextResponse.json({ message: `Wrong PIN. ${left} ${left == 1 ? "try" : "tries"} left.` }, { status: 401 });
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.pinDevice.update({ where: { id: device.id }, data: { failedAttempts: 0, lastUsedAt: now } }),
      prisma.user.update({ where: { id: device.userId }, data: { lastLogin: now } }),
    ]);

    const response = NextResponse.json({
      message: "Login successful",
      user: {
        id: device.user.id,
        email: device.user.email,
        firstName: device.user.firstName,
        lastName: device.user.lastName,
        role: device.user.role,
        divisions: device.user.divisions,
      },
    });
    setLoginCookie(response, await createLoginToken(device.userId, SESSION_SECONDS), null);
    return response;
  } catch (error) {
    return handleError(error);
  }
}
