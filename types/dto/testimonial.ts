import { z } from "zod";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { toUpdateSchema } from "@/types/dto/common";

// ── Customer testimonials (admin: Website > Testimonials) ──
const TestimonialBaseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  text: z.string().trim().min(5).max(3000),
  photo: z.string().trim().max(500).nullable().optional(),
  source: z.string().trim().max(60).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).default(100),
  status: z.enum(PublishStatus).default(PublishStatus.PUBLISHED),
});

export const TestimonialCreateRequestSchema = TestimonialBaseSchema;
export const TestimonialUpdateRequestSchema = toUpdateSchema(TestimonialBaseSchema);
