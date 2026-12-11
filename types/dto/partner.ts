import { z } from "zod";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { toUpdateSchema } from "@/types/dto/common";
export { cleanBranchInput as cleanPartnerInput } from "@/types/dto/branch";

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

// A link on our own site ("/api/...") or a full https:// address
const link = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value == "" || value.startsWith("/") || /^https?:\/\//.test(value), "Use a full https:// link")
  .nullable()
  .optional();

// ── Partners (admin: Website > Partners) ──
const PartnerBaseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(2).max(60).default("Other"),
  country: optionalText(80),
  logo: link,
  website: link,
  description: optionalText(600),
  featured: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(10_000).default(100),
  status: z.enum(PublishStatus).default(PublishStatus.PUBLISHED),
});

export const PartnerCreateRequestSchema = PartnerBaseSchema;
export const PartnerUpdateRequestSchema = toUpdateSchema(PartnerBaseSchema);
