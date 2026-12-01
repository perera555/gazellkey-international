import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { BannerUpdateRequestSchema } from "@/types/dto/banner";
import { requirePrivilege } from "@/utils/authentication";
import { handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";

// Staff: one banner (for the edit form)
export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const banner = await prisma.banner.findUnique({ where: { id } });
    return banner ? NextResponse.json({ message: "Banner fetched", data: banner }) : notFound("Banner");
  } catch (error) {
    return handleError(error);
  }
}

export async function PUT(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const body = BannerUpdateRequestSchema.parse(await request.json());
    const banner = await prisma.banner.update({ where: { id }, data: body });
    await audit({ userId: auth.user.id, action: "banner.updated", entityType: "BANNER", entityId: id, details: { changedFields: Object.keys(body) } });
    return NextResponse.json({ message: "Banner saved", data: banner });
  } catch (error) {
    return handleError(error);
  }
}

// Soft delete: archived (off the website, can be restored)
export async function DELETE(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    await prisma.banner.update({ where: { id }, data: { status: PublishStatus.ARCHIVED } });
    await audit({ userId: auth.user.id, action: "banner.archived", entityType: "BANNER", entityId: id });
    return NextResponse.json({ message: "Banner removed from the website" });
  } catch (error) {
    return handleError(error);
  }
}
