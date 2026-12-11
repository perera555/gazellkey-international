import prisma from "@/lib/prisma";
import { NextRequest } from "next/server";
import { PublishStatus, Role } from "@/app/generated/prisma/enums";
import { RequestUserType } from "@/types/requestUser";
import { ApiError } from "@/utils/handleError";
import { Db } from "@/utils/reference";

// Customer policies (Website > Policies & terms in the admin) and the record
// of which versions a customer accepted, and when.

// What the customer must accept at each step. The website shows the same
// lists next to its "I accept" checkbox (gazellekey-web lib/policies.ts).
export const CONSENT_SETS = {
  REGISTER: ["terms", "privacy"],
  ENQUIRY: ["privacy"],
  VISA_ENQUIRY: ["privacy", "visa-disclaimer"],
  QUOTATION_ACCEPT: ["terms", "cancellation", "refund", "payment"],
  CHECKOUT: ["terms", "payment", "refund", "cancellation"],
  RENTAL_BOOKING: ["terms", "payment", "cancellation", "refund"],
} as const;
export type ConsentContext = keyof typeof CONSENT_SETS;

// Travel bookings also need the policy for that kind of booking
export function travelPoliciesFor(serviceType: string | null | undefined): string[] {
  const type = (serviceType ?? "").toUpperCase();
  if (/TICKET|FLIGHT|AIR/.test(type)) return ["flight-booking", "travel-insurance"];
  if (/HOTEL/.test(type)) return ["hotel-reservation", "travel-insurance"];
  if (/TOUR|HOLIDAY|PACKAGE/.test(type)) return ["tour-package", "travel-insurance"];
  if (/VISA/.test(type)) return ["visa-disclaimer"];
  if (/INSURANCE/.test(type)) return ["travel-insurance"];
  return ["travel-insurance"];
}

// Staff record answers for customers (e.g. "accepted by phone") - the
// checkbox is for customers using the website themselves.
export function isCustomerOrVisitor(user: RequestUserType | null) {
  return user == null || user.role == Role.CUSTOMER;
}

// The public page with every policy, for emails
export function policiesUrl(slug?: string) {
  const base = (process.env.WEBSITE_URL ?? "http://localhost:3002").replace(/\/$/, "");
  return `${base}/policies${slug ? `/${slug}` : ""}`;
}

export function requireAcceptance(accepted: boolean | undefined) {
  if (accepted !== true) {
    throw new ApiError(400, "Please read and accept the terms and policies before you continue.");
  }
}

// Saves which published versions were accepted. Never throws: a missing
// policy text must not block a booking (it is logged instead).
export async function recordAcceptance(
  entry: {
    context: ConsentContext;
    extraSlugs?: string[];
    reference?: string | null;
    userId?: string | null;
    customerId?: string | null;
    email?: string | null;
    request?: NextRequest;
  },
  db: Db = prisma,
) {
  try {
    const slugs = [...new Set<string>([...CONSENT_SETS[entry.context], ...(entry.extraSlugs ?? [])])];
    const policies = await db.policy.findMany({
      where: { slug: { in: slugs }, status: PublishStatus.PUBLISHED },
      select: { slug: true, version: true, title: true },
    });
    const missing = slugs.filter((slug) => !policies.some((policy) => policy.slug == slug));
    if (missing.length > 0) {
      console.warn(`Policies not published, accepted without them: ${missing.join(", ")}`);
    }
    await db.policyAcceptance.create({
      data: {
        context: entry.context,
        reference: entry.reference ?? null,
        policies: policies.map((policy) => ({ slug: policy.slug, version: policy.version, title: policy.title })),
        userId: entry.userId ?? null,
        customerId: entry.customerId ?? null,
        email: entry.email ?? null,
        ipAddress: entry.request?.headers.get("x-forwarded-for")?.split(",")[0].trim().slice(0, 64) || null,
        userAgent: entry.request?.headers.get("user-agent")?.slice(0, 300) || null,
      },
    });
  } catch (error) {
    console.error("Could not record policy acceptance", error);
  }
}
