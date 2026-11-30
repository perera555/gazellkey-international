import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { TestimonialUpdateRequestSchema } from "@/types/dto/testimonial";
import { getUser, hasPrivilege, requirePrivilege } from "@/utils/authentication";
import { handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";

export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  try {
    const user = await getUser(request);
    const item = await prisma.testimonial.findUnique({ where: { id } });
    if (item == null || (item.status != PublishStatus.PUBLISHED && !hasPrivilege(user, PRIVILEGES.CONTENT_EDIT))) {
      return notFound("Testimonial");
    }
    return NextResponse.json({ message: "Testimonial fetched", data: item });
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
    const body = TestimonialUpdateRequestSchema.parse(await request.json());
    const item = await prisma.testimonial.update({ where: { id }, data: body });
    await audit({ userId: auth.user.id, action: "testimonial.updated", entityType: "TESTIMONIAL", entityId: id });
    return NextResponse.json({ message: "Testimonial updated", data: item });
  } catch (error) {
    return handleError(error);
  }
}

// Soft delete: archived (hidden from the website, can be restored)
export async function DELETE(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    await prisma.testimonial.update({ where: { id }, data: { status: PublishStatus.ARCHIVED } });
    await audit({ userId: auth.user.id, action: "testimonial.archived", entityType: "TESTIMONIAL", entityId: id });
    return NextResponse.json({ message: "Testimonial removed from the website" });
  } catch (error) {
    return handleError(error);
  }
}
