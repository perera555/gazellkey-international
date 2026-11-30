import { z } from "zod";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { isOwnVideoUrl } from "@/lib/success-stories";

const videoUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => /^https:\/\//.test(value), "Paste the full video link, starting with https://");

// A visa success story (multipart: these fields + up to 5 "photos" files)
export const SuccessStoryCreateSchema = z.object({
  name: z.string().trim().min(2, "Please enter the name to show").max(80),
  country: z.string().trim().min(2, "Where did you go?").max(80),
  jobTitle: z.string().trim().max(120).optional(),
  visaYear: z.coerce.number().int().min(1990).max(2100).optional(),
  visaType: z.string().trim().max(60).optional(),
  story: z.string().trim().min(20, "Please tell us a little more (at least 20 characters)").max(3000),
  videoUrl: videoUrl.optional(),
  videoFile: z.string().trim().max(500).refine(isOwnVideoUrl, "Please upload the video again.").optional(),
  consent: z.literal("true", { message: "Please agree that we may show your story on our website" }),
  status: z.enum(PublishStatus).optional(), // staff only
  // well-known personality (staff only)
  featured: z.literal("true").optional(),
  knownAs: z.string().trim().max(80).optional(),
  quote: z.string().trim().max(300).optional(),
  permissionNote: z.string().trim().max(300).optional(),
});

// Staff: edit, publish / hide
export const SuccessStoryUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    country: z.string().trim().min(2).max(80),
    jobTitle: z.string().trim().max(120).nullable(),
    visaYear: z.number().int().min(1990).max(2100).nullable(),
    visaType: z.string().trim().max(60).nullable(),
    story: z.string().trim().min(20).max(3000),
    videoUrl: videoUrl.nullable(),
    videoFile: z.null(), // staff may only remove an uploaded video
    status: z.enum(PublishStatus),
    featured: z.boolean(),
    knownAs: z.string().trim().max(80).nullable(),
    quote: z.string().trim().max(300).nullable(),
    permissionNote: z.string().trim().max(300).nullable(),
  })
  .partial()
  .strict();
