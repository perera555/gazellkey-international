import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { BannerPlacement, PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { BannerCreateRequestSchema } from "@/types/dto/banner";
import { getUser, hasPrivilege, requirePrivilege } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { enumParam, searchParam } from "@/utils/params";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";

// Ads & banners: /api/banners?placement=HOME_SLIDER
// Visitors get published banners that are showing now (between startsAt and
// endsAt). Staff with content:edit add &all=true to see every banner.
export async function GET(request: NextRequest) {
  try {
    const params = getPageInfo(request);
    const user = await getUser(request);
    const all = searchParam(request, "all") == "true" && hasPrivilege(user, PRIVILEGES.CONTENT_EDIT);
    const now = new Date();

    const where: Prisma.BannerWhereInput = {
      placement: enumParam(request, "placement", BannerPlacement),
      ...(all
        ? { status: enumParam(request, "status", PublishStatus) }
        : {
            status: PublishStatus.PUBLISHED,
            AND: [
              { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
              { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
            ],
          }),
    };

    const [banners, totalCount] = await Promise.all([
      prisma.banner.findMany({
        where,
        skip: params.skip,
        take: params.take,
        orderBy: [{ placement: "asc" }, { sortOrder: "asc" }, { createdAt: "desc" }],
      }),
      prisma.banner.count({ where }),
    ]);

    return NextResponse.json({ message: "Banners fetched", data: banners, pagination: buildPagination(params, totalCount) });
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
    const body = BannerCreateRequestSchema.parse(await request.json());
    const banner = await prisma.banner.create({ data: body });
    await audit({ userId: auth.user.id, action: "banner.created", entityType: "BANNER", entityId: banner.id });
    return NextResponse.json({ message: "Banner added", data: banner }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
