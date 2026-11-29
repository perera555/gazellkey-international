import prisma from "@/lib/prisma";
import { hash } from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import { UserStatus } from "@/app/generated/prisma/enums";
import {
  clearPinCookie,
  deviceKeyOf,
  hashDeviceKey,
  isWeakPin,
  newDeviceKey,
  setPinCookie,
  PIN_ROLES,
} from "@/lib/pin-login";
import { PinSetupRequestSchema } from "@/types/dto/pin";
import { requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";

// Does this browser have PIN sign-in? Used by the staff login page.
// { enabled, pinLength, firstName } - nothing else about the account.
export async function GET(request: NextRequest) {
  try {
    const key = deviceKeyOf(request);
    if (key == null) {
      return NextResponse.json({ enabled: false });
    }
    const device = await prisma.pinDevice.findUnique({
      where: { deviceKeyHash: hashDeviceKey(key) },
      include: { user: { select: { firstName: true, status: true, role: true } } },
    });
    if (device == null || device.user.status != UserStatus.ACTIVE || !PIN_ROLES.includes(device.user.role)) {
      return NextResponse.json({ enabled: false });
    }
    return NextResponse.json({ enabled: true, pinLength: device.pinLength, firstName: device.user.firstName });
  } catch (error) {
    return handleError(error);
  }
}

// Signed-in staff: turn on (or change) PIN sign-in on this device
export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }

  try {
    if (!PIN_ROLES.includes(auth.user.role)) {
      throw new ApiError(403, "PIN sign-in is for administrator accounts only.");
    }
    const body = PinSetupRequestSchema.parse(await request.json());
    if (isWeakPin(body.pin)) {
      throw new ApiError(400, "pin: This PIN is too easy to guess (like 1111 or 1234). Please choose another.");
    }

    const pinHash = await hash(body.pin, 12);
    const existingKey = deviceKeyOf(request);
    const existing = existingKey ? await prisma.pinDevice.findUnique({ where: { deviceKeyHash: hashDeviceKey(existingKey) } }) : null;

    // same person on the same device: change the PIN; otherwise a new device key
    const key = existing && existing.userId == auth.user.id ? existingKey! : newDeviceKey();
    if (existing && existing.userId == auth.user.id) {
      await prisma.pinDevice.update({
        where: { id: existing.id },
        data: { pinHash, pinLength: body.pin.length, failedAttempts: 0, label: body.label ?? existing.label },
      });
    } else {
      await prisma.pinDevice.create({
        data: {
          userId: auth.user.id,
          deviceKeyHash: hashDeviceKey(key),
          pinHash,
          pinLength: body.pin.length,
          label: body.label || request.headers.get("user-agent")?.slice(0, 80) || null,
        },
      });
    }

    await audit({ userId: auth.user.id, action: "auth.pin_enabled", entityType: "USER", entityId: auth.user.id });
    const response = NextResponse.json({ message: "PIN sign-in is on for this device." }, { status: 201 });
    setPinCookie(response, key);
    return response;
  } catch (error) {
    return handleError(error);
  }
}

// Forget the PIN on this device
export async function DELETE(request: NextRequest) {
  try {
    const key = deviceKeyOf(request);
    if (key != null) {
      await prisma.pinDevice.deleteMany({ where: { deviceKeyHash: hashDeviceKey(key) } });
    }
    const response = NextResponse.json({ message: "PIN sign-in is off for this device." });
    clearPinCookie(response);
    return response;
  } catch (error) {
    return handleError(error);
  }
}
