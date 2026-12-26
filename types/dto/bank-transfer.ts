import { z } from "zod";
import { idSchema } from "@/types/dto/common";

// Sent as multipart/form-data together with the "file" field
export const SlipUploadRequestSchema = z.object({
  transferDate: z.iso.date("Please enter the date of your transfer"),
  bankReference: z.string().trim().max(200).optional(), // number printed on the slip
});

export const TransferReviewRequestSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("APPROVE"),
    slipDocumentId: idSchema.nullable(), // the slip the administrator looked at
    bankChecked: z.literal(true, "Please confirm that the money is in our bank account."),
    bankReference: z.string().trim().max(200).optional(),
  }),
  z.object({
    decision: z.literal("REJECT"),
    slipDocumentId: idSchema.nullable(),
    reason: z.string().trim().min(3, "Please give a reason. The customer will see it.").max(1000),
  }),
]);
