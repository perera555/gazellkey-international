import { NextRequest, NextResponse } from "next/server";
import { Role } from "@/app/generated/prisma/enums";
import { restoreBackup } from "@/lib/backup";
import { requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";

// Administrators: put the whole database back as it was in this backup.
// Needs { "confirm": "RESTORE" }. A safety backup of the current data is
// made first (shown in the list as "before restore"), so it can be undone.
export async function POST(request: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    if (auth.user.role != Role.ADMIN) {
      throw new ApiError(403, "Only administrators can restore a backup.");
    }
    const body = await request.json().catch(() => ({}));
    if (body?.confirm != "RESTORE") {
      throw new ApiError(400, 'Type RESTORE to confirm.');
    }
    const result = await restoreBackup(name);
    // after the restore, so the log entry is not replaced by the backup's log
    await audit({ userId: auth.user.id, action: "backup.restored", entityType: "BACKUP", entityId: null, details: { name: name, safety: result.safety.name } }).catch(() => {});
    return NextResponse.json({ message: "Backup restored", data: result });
  } catch (error) {
    return handleError(error);
  }
}
