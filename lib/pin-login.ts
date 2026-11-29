import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Role } from "@/app/generated/prisma/enums";

// Staff PIN sign-in on trusted devices (model PinDevice).
// - A staff member signs in with email + password, then turns on "PIN on this
//   device": the browser gets a random device key in an httpOnly cookie.
// - Next time, PIN + that cookie sign them in. Without the cookie a PIN is useless.
// - MAX_ATTEMPTS wrong PINs delete the device: email + password again.
// - An administrator can reset a user's PIN (all their devices).

export const PIN_COOKIE = "pin-device";
export const PIN_COOKIE_SECONDS = 60 * 60 * 24 * 180; // 180 days
export const MAX_ATTEMPTS = 5;
// Only administrators may use PIN sign-in (owners' decision); staff and
// finance always sign in with email + password
export const PIN_ROLES: Role[] = [Role.ADMIN];

export function hashDeviceKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

export function newDeviceKey() {
  return randomBytes(32).toString("base64url");
}

export function deviceKeyOf(request: NextRequest) {
  return request.cookies.get(PIN_COOKIE)?.value ?? null;
}

export function setPinCookie(response: NextResponse, key: string) {
  response.cookies.set({
    name: PIN_COOKIE,
    value: key,
    httpOnly: true,
    secure: process.env.NODE_ENV == "production",
    sameSite: "strict",
    path: "/api/auth/pin", // only sent to the PIN routes
    maxAge: PIN_COOKIE_SECONDS,
  });
}

export function clearPinCookie(response: NextResponse) {
  response.cookies.set({ name: PIN_COOKIE, value: "", path: "/api/auth/pin", maxAge: 0 });
}

// PINs anyone would guess first: 1111, 1234, 4321 ...
export function isWeakPin(pin: string) {
  if (/^(\d)\1+$/.test(pin)) return true;
  const digits = pin.split("").map(Number);
  const steps = digits.slice(1).map((digit, index) => digit - digits[index]);
  return steps.every((step) => step == 1) || steps.every((step) => step == -1);
}
