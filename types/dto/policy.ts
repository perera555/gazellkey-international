import { z } from "zod";
import { CustomerRequestStatus, CustomerRequestType, PublishStatus } from "@/app/generated/prisma/enums";
import { idSchema, moneySchema } from "@/types/dto/common";

const dateSchema = z.coerce.date({ error: "Please enter a valid date" });

// Admin edits a policy. Small corrections keep the version number;
// "newVersion" publishes a new version and keeps the old text in the history.
export const PolicyUpdateRequestSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    summary: z.string().trim().max(500).nullable().optional(),
    body: z.string().trim().min(20, "The policy text is too short").max(100_000).optional(),
    status: z.enum(PublishStatus).optional(),
    legalReviewed: z.boolean().optional(),
    reviewedBy: z.string().trim().max(200).nullable().optional(),
    effectiveDate: dateSchema.optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    newVersion: z
      .object({
        version: z.string().trim().min(1).max(20),
        effectiveDate: dateSchema,
        changeNote: z.string().trim().max(1000).optional(),
      })
      .optional(),
  })
  .strict();

// A customer asks to cancel, for a refund, for help, or complains
export const CustomerRequestCreateSchema = z.object({
  type: z.enum(CustomerRequestType),
  orderId: idSchema.optional(),
  subject: z.string().trim().min(3, "Please add a short subject").max(200),
  message: z.string().trim().min(10, "Please tell us a little more (at least 10 characters)").max(5000),
  amount: moneySchema.optional(),
});

// Staff answer a request
export const CustomerRequestUpdateSchema = z
  .object({
    status: z.enum(CustomerRequestStatus).optional(),
    staffResponse: z.string().trim().max(5000).optional(),
    notifyCustomer: z.boolean().default(true),
  })
  .strict();
