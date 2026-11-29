import { z } from "zod";

const pin = z.string().regex(/^\d{4,6}$/, "The PIN must be 4 to 6 digits.");

// Turn on PIN sign-in on this device (signed-in staff)
export const PinSetupRequestSchema = z.object({
  pin: pin,
  label: z.string().trim().max(80).optional(),
});

// Sign in with the PIN (device key comes from the cookie)
export const PinLoginRequestSchema = z.object({
  pin: pin,
});
