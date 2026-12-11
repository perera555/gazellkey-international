import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { PRIVILEGES } from "@/lib/privileges";
import { PolicyUpdateRequestSchema } from "@/types/dto/policy";
import { isprivileged, requirePrivilege } from "@/utils/authentication";
import { ApiError, handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";

type SlugContext = { params: Promise<{ slug: string }> };

// One policy with its full text. Visitors get published policies only;
// content editors also get drafts and the list of earlier versions.
export async function GET(request: NextRequest, { params }: SlugContext) {
  const { slug } = await params;
  try {
    const editor = await isprivileged(request, PRIVILEGES.CONTENT_EDIT);
    const policy = await prisma.policy.findUnique({
      where: { slug: slug },
      include: editor ? { versions: { orderBy: { replacedAt: "desc" } } } : undefined,
    });
    if (policy == null || (!editor && policy.status != PublishStatus.PUBLISHED)) {
      return notFound("Policy");
    }
    if (!editor) {
      // internal review details stay in the admin
      const { legalReviewed, reviewedBy, reviewedAt, updatedById, ...publicPolicy } = policy;
      return NextResponse.json({ message: "Policy fetched", data: publicPolicy });
    }
    return NextResponse.json({ message: "Policy fetched", data: policy });
  } catch (error) {
    return handleError(error);
  }
}

// Content editors change a policy. With "newVersion" the current text is kept
// in the history first, so we always know what a customer accepted.
export async function PATCH(request: NextRequest, { params }: SlugContext) {
  const { slug } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const body = PolicyUpdateRequestSchema.parse(await request.json());
    const policy = await prisma.policy.findUnique({ where: { slug: slug } });
    if (policy == null) {
      return notFound("Policy");
    }
    if (body.newVersion && body.newVersion.version == policy.version) {
      throw new ApiError(400, `Version ${policy.version} already exists. Use a new number, for example ${nextVersion(policy.version)}.`);
    }

    const { newVersion, ...changes } = body;
    const updated = await prisma.$transaction(async (tx) => {
      if (newVersion) {
        await tx.policyVersion.create({
          data: {
            policyId: policy.id,
            version: policy.version,
            title: policy.title,
            body: policy.body,
            effectiveDate: policy.effectiveDate,
            changeNote: newVersion.changeNote,
            replacedById: auth.user.id,
          },
        });
      }
      return tx.policy.update({
        where: { id: policy.id },
        data: {
          ...changes,
          ...(newVersion ? { version: newVersion.version, effectiveDate: newVersion.effectiveDate } : {}),
          // a lawyer's check is for the text that was checked
          ...(changes.legalReviewed === true && !policy.legalReviewed ? { reviewedAt: new Date() } : {}),
          ...(changes.legalReviewed === false ? { reviewedAt: null } : {}),
          ...(newVersion && changes.legalReviewed === undefined ? { legalReviewed: false, reviewedAt: null } : {}),
          updatedById: auth.user.id,
        },
      });
    });

    await audit({
      userId: auth.user.id,
      action: newVersion ? "policy.new_version" : "policy.updated",
      entityType: "POLICY",
      entityId: policy.id,
      details: { slug: slug, version: updated.version, fields: Object.keys(changes) },
    });
    return NextResponse.json({ message: newVersion ? `Version ${updated.version} saved` : "Policy saved", data: updated });
  } catch (error) {
    return handleError(error);
  }
}

// "1.0" -> "1.1", "2" -> "3"
function nextVersion(version: string) {
  const parts = version.split(".");
  const last = Number(parts.at(-1));
  if (Number.isNaN(last)) return `${version}.1`;
  parts[parts.length - 1] = String(last + 1);
  return parts.join(".");
}
