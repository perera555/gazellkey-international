import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Role } from "@/app/generated/prisma/enums";
import { requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";

// Administrators: download every table of the database as one JSON file
// (admin: Administration > Backup). It contains customer details and
// password hashes, so it must be kept somewhere safe.
// Restoring is done in the Neon console (point-in-time restore), not here.
export async function GET(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    if (auth.user.role != Role.ADMIN) {
      throw new ApiError(403, "Only administrators can download a backup.");
    }
    const tables = await prisma.$queryRaw<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
      order by table_name`;

    const data: Record<string, unknown[]> = {};
    for (const { table_name } of tables) {
      // table names come from the database itself, not from the request
      data[table_name] = await prisma.$queryRawUnsafe(`select * from "${table_name.replace(/"/g, '""')}"`);
    }

    const now = new Date();
    await audit({ userId: auth.user.id, action: "backup.downloaded", entityType: "BACKUP", entityId: null });
    const body = JSON.stringify(
      { app: "gazellekey", createdAt: now.toISOString(), tables: data },
      (_key, value) => (typeof value == "bigint" ? value.toString() : value),
    );
    return new NextResponse(body, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="gazellekey-backup-${now.toISOString().slice(0, 10)}.json"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleError(error);
  }
}
