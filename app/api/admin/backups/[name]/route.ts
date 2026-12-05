import { NextRequest, NextResponse } from "next/server";
import { Role } from "@/app/generated/prisma/enums";
import { readBackup } from "@/lib/backup";
import { requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";

// Administrators: download one saved backup (.json.gz - holds customers'
// personal details, so keep it somewhere safe)
export async function GET(request: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    if (auth.user.role != Role.ADMIN) {
      throw new ApiError(403, "Only administrators can download backups.");
    }
    const bytes = await readBackup(name);
    await audit({ userId: auth.user.id, action: "backup.downloaded", entityType: "BACKUP", entityId: null, details: { name: name } });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": "application/gzip",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleError(error);
  }
}
