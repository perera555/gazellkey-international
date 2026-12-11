import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { PartnerUpdateRequestSchema, cleanPartnerInput } from "@/types/dto/partner";
import { requirePrivilege } from "@/utils/authentication";
import { handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";

// Staff: one partner (for the edit form)
export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const partner = await prisma.partner.findUnique({ where: { id } });
    return partner ? NextResponse.json({ message: "Partner fetched", data: partner }) : notFound("Partner");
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
    const body = cleanPartnerInput(PartnerUpdateRequestSchema.parse(await request.json()));
    const partner = await prisma.partner.update({ where: { id }, data: body });
    await audit({ userId: auth.user.id, action: "partner.updated", entityType: "PARTNER", entityId: id, details: { changedFields: Object.keys(body) } });
    return NextResponse.json({ message: "Partner saved", data: partner });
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
    await prisma.partner.update({ where: { id }, data: { status: PublishStatus.ARCHIVED } });
    await audit({ userId: auth.user.id, action: "partner.archived", entityType: "PARTNER", entityId: id });
    return NextResponse.json({ message: "Partner removed from the website" });
  } catch (error) {
    return handleError(error);
  }
}
