import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { BranchType, PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { BranchCreateRequestSchema, cleanBranchInput } from "@/types/dto/branch";
import { getUser, hasPrivilege, requirePrivilege } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { enumParam, searchParam } from "@/utils/params";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";

// Our offices: /api/branches?type=BRANCH&country=Sri Lanka&search=kandy
// Visitors get published branches. Staff with content:edit add &all=true to
// see every branch (drafts and archived too).
export async function GET(request: NextRequest) {
  try {
    const params = getPageInfo(request);
    const user = await getUser(request);
    const all = searchParam(request, "all") == "true" && hasPrivilege(user, PRIVILEGES.CONTENT_EDIT);
    const search = searchParam(request, "search");
    const country = searchParam(request, "country");

    const where: Prisma.BranchWhereInput = {
      status: all ? enumParam(request, "status", PublishStatus) : PublishStatus.PUBLISHED,
      type: enumParam(request, "type", BranchType),
      country: country ? { equals: country, mode: "insensitive" } : undefined,
      OR: search
        ? [
            { name: { contains: search, mode: "insensitive" } },
            { city: { contains: search, mode: "insensitive" } },
            { country: { contains: search, mode: "insensitive" } },
            { address: { contains: search, mode: "insensitive" } },
          ]
        : undefined,
    };

    const [branches, totalCount] = await Promise.all([
      prisma.branch.findMany({
        where,
        skip: params.skip,
        take: params.take,
        orderBy: [{ sortOrder: "asc" }, { country: "asc" }, { city: "asc" }],
      }),
      prisma.branch.count({ where }),
    ]);

    return NextResponse.json({ message: "Branches fetched", data: branches, pagination: buildPagination(params, totalCount) });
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
    const body = cleanBranchInput(BranchCreateRequestSchema.parse(await request.json()));
    const branch = await prisma.branch.create({ data: body });
    await audit({ userId: auth.user.id, action: "branch.created", entityType: "BRANCH", entityId: branch.id });
    return NextResponse.json({ message: "Branch added", data: branch }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
