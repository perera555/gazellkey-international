import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { TestimonialCreateRequestSchema } from "@/types/dto/testimonial";
import { getUser, hasPrivilege, requirePrivilege } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { enumParam, searchParam } from "@/utils/params";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";

// Customer testimonials: /api/testimonials?search=...
// Visitors get published ones; staff with content:edit see every status.
export async function GET(request: NextRequest) {
  try {
    const params = getPageInfo(request);
    const user = await getUser(request);
    const isEditor = hasPrivilege(user, PRIVILEGES.CONTENT_EDIT) && searchParam(request, "view") != "public";
    const search = searchParam(request, "search");
    const where: Prisma.TestimonialWhereInput = {
      status: isEditor ? enumParam(request, "status", PublishStatus) : PublishStatus.PUBLISHED,
      OR: search
        ? [{ name: { contains: search, mode: "insensitive" } }, { text: { contains: search, mode: "insensitive" } }]
        : undefined,
    };
    const [items, totalCount] = await Promise.all([
      prisma.testimonial.findMany({ where, skip: params.skip, take: params.take, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
      prisma.testimonial.count({ where }),
    ]);
    return NextResponse.json({ message: "Testimonials fetched", data: items, pagination: buildPagination(params, totalCount) });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: NextRequest) {
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const body = TestimonialCreateRequestSchema.parse(await request.json());
    const item = await prisma.testimonial.create({ data: { ...body, photo: body.photo || null, source: body.source || null } });
    await audit({ userId: auth.user.id, action: "testimonial.created", entityType: "TESTIMONIAL", entityId: item.id });
    return NextResponse.json({ message: "Testimonial added", data: item }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
