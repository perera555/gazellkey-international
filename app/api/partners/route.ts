import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { PartnerCreateRequestSchema, cleanPartnerInput } from "@/types/dto/partner";
import { getUser, hasPrivilege, requirePrivilege } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { enumParam, searchParam } from "@/utils/params";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";

// Our partners: /api/partners?category=Airline&search=emirates
// Visitors get published partners. Staff with content:edit add &all=true to
// see every partner (drafts and archived too).
export async function GET(request: NextRequest) {
  try {
    const params = getPageInfo(request);
    const user = await getUser(request);
    const all = searchParam(request, "all") == "true" && hasPrivilege(user, PRIVILEGES.CONTENT_EDIT);
    const search = searchParam(request, "search");
    const category = searchParam(request, "category");

    const where: Prisma.PartnerWhereInput = {
      status: all ? enumParam(request, "status", PublishStatus) : PublishStatus.PUBLISHED,
      category: category ? { equals: category, mode: "insensitive" } : undefined,
      OR: search
        ? [
            { name: { contains: search, mode: "insensitive" } },
            { category: { contains: search, mode: "insensitive" } },
            { country: { contains: search, mode: "insensitive" } },
          ]
        : undefined,
    };

    const [partners, totalCount] = await Promise.all([
      prisma.partner.findMany({
        where,
        skip: params.skip,
        take: params.take,
        orderBy: [{ featured: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
      }),
      prisma.partner.count({ where }),
    ]);

    return NextResponse.json({ message: "Partners fetched", data: partners, pagination: buildPagination(params, totalCount) });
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
    const body = cleanPartnerInput(PartnerCreateRequestSchema.parse(await request.json()));
    const partner = await prisma.partner.create({ data: body });
    await audit({ userId: auth.user.id, action: "partner.created", entityType: "PARTNER", entityId: partner.id });
    return NextResponse.json({ message: "Partner added", data: partner }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
