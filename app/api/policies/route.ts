import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { isprivileged } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import { searchParam } from "@/utils/params";

// The list of customer policies (without the full text).
//   public: published policies, for the website footer and /policies
//   ?all=true (content editors): also drafts and archived ones, for the admin
export async function GET(request: NextRequest) {
  try {
    const all = searchParam(request, "all") == "true" && (await isprivileged(request, PRIVILEGES.CONTENT_EDIT));
    const policies = await prisma.policy.findMany({
      where: all ? {} : { status: PublishStatus.PUBLISHED },
      orderBy: [{ sortOrder: "asc" }, { title: "asc" }],
      select: {
        id: true,
        slug: true,
        title: true,
        summary: true,
        category: true,
        version: true,
        effectiveDate: true,
        status: true,
        updatedAt: true,
        ...(all ? { legalReviewed: true, reviewedBy: true, reviewedAt: true, _count: { select: { versions: true } } } : {}),
      },
    });
    return NextResponse.json({ message: "Policies fetched", data: policies });
  } catch (error) {
    return handleError(error);
  }
}
