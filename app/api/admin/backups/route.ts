import { NextRequest, NextResponse } from "next/server";
import { Role } from "@/app/generated/prisma/enums";
import { listBackups, makeBackup } from "@/lib/backup";
import { requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";

// Administrators: the saved backups of this database (daily, manual and the
// safety copies made before a restore), newest first; POST makes one now.
export async function GET(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    if (auth.user.role != Role.ADMIN) {
      throw new ApiError(403, "Only administrators can see backups.");
    }
    return NextResponse.json({ message: "Backups fetched", data: await listBackups() });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    if (auth.user.role != Role.ADMIN) {
      throw new ApiError(403, "Only administrators can make backups.");
    }
    const backup = await makeBackup("manual");
    await audit({ userId: auth.user.id, action: "backup.created", entityType: "BACKUP", entityId: null, details: { name: backup.name } });
    return NextResponse.json({ message: "Backup saved", data: backup }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
}
