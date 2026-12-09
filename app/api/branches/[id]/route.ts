import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { BranchUpdateRequestSchema, cleanBranchInput } from "@/types/dto/branch";
import { requirePrivilege } from "@/utils/authentication";
import { handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";

// Staff: one branch (for the edit form)
export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const branch = await prisma.branch.findUnique({ where: { id } });
    return branch ? NextResponse.json({ message: "Branch fetched", data: branch }) : notFound("Branch");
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
    const body = cleanBranchInput(BranchUpdateRequestSchema.parse(await request.json()));
    const branch = await prisma.branch.update({ where: { id }, data: body });
    await audit({ userId: auth.user.id, action: "branch.updated", entityType: "BRANCH", entityId: id, details: { changedFields: Object.keys(body) } });
    return NextResponse.json({ message: "Branch saved", data: branch });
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
    await prisma.branch.update({ where: { id }, data: { status: PublishStatus.ARCHIVED } });
    await audit({ userId: auth.user.id, action: "branch.archived", entityType: "BRANCH", entityId: id });
    return NextResponse.json({ message: "Branch removed from the website" });
  } catch (error) {
    return handleError(error);
  }
}
