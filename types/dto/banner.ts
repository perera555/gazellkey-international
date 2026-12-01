import { z } from "zod";
import { BannerPlacement, PublishStatus } from "@/app/generated/prisma/enums";
import { toUpdateSchema } from "@/types/dto/common";

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

// A link on our own site ("/travel") or a full https:// address
const link = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value == "" || value.startsWith("/") || /^https?:\/\//.test(value), "Use a page like /travel or a full https:// link")
  .nullable()
  .optional();

// ── Ads & banners (admin: Website > Ads & banners) ──
const BannerBaseSchema = z.object({
  placement: z.enum(BannerPlacement),
  title: z.string().trim().min(2).max(120),
  text: optionalText(300),
  image: link,
  linkUrl: link,
  buttonText: optionalText(40),
  sponsor: optionalText(80), // advertiser of a paid ad
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).default(100),
  status: z.enum(PublishStatus).default(PublishStatus.PUBLISHED),
});

export const BannerCreateRequestSchema = BannerBaseSchema;
export const BannerUpdateRequestSchema = toUpdateSchema(BannerBaseSchema);
