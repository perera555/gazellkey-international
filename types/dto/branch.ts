import { z } from "zod";
import { BranchType, Division, PublishStatus } from "@/app/generated/prisma/enums";
import { toUpdateSchema } from "@/types/dto/common";

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

// A link on our own site ("/api/...") or a full https:// address
const link = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value == "" || value.startsWith("/") || /^https?:\/\//.test(value), "Use a full https:// link")
  .nullable()
  .optional();

// ── Branches (admin: Website > Branches) ──
const BranchBaseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  type: z.enum(BranchType).default(BranchType.BRANCH),
  country: z.string().trim().min(2).max(80).default("Sri Lanka"),
  city: z.string().trim().min(2).max(80),
  address: optionalText(300),
  phone: optionalText(40),
  whatsapp: optionalText(40),
  email: z.union([z.literal(""), z.email().max(120)]).nullable().optional(),
  openingHours: optionalText(120),
  managerName: optionalText(120),
  mapUrl: link,
  photo: link,
  description: optionalText(600),
  divisions: z.array(z.enum(Division)).default([]),
  sortOrder: z.number().int().min(0).max(10_000).default(100),
  status: z.enum(PublishStatus).default(PublishStatus.PUBLISHED),
});

export const BranchCreateRequestSchema = BranchBaseSchema;
export const BranchUpdateRequestSchema = toUpdateSchema(BranchBaseSchema);

// "" from an emptied form box is saved as null
export function cleanBranchInput<T extends Record<string, unknown>>(body: T): T {
  const out: Record<string, unknown> = { ...body };
  for (const key of Object.keys(out)) {
    if (out[key] === "") out[key] = null;
  }
  return out as T;
}
