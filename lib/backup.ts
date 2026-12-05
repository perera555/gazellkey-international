import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { del, get, list, put } from "@vercel/blob";
import prisma from "@/lib/prisma";
import { ApiError } from "@/utils/handleError";

// Backups of THIS app's database only (the one in DATABASE_URL).
//  - Every backup file says which app and which database it came from, and is
//    kept in that database's own folder: backups/gazellekey/<database>/.
//    Another project's database (e.g. Denula) is never read, listed or
//    restored, and a backup of another database is refused.
//  - Files are kept private in the Vercel Blob store (BLOB_READ_WRITE_TOKEN),
//    so they survive when this computer is off; without the token (local
//    testing) they go to STORAGE_DIR/backups.
//  - One file per backup: every table as JSON, gzipped. Photos and documents
//    are not copied - they stay in the file store.
//  - Daily backups come from /api/cron/backup (Vercel Cron); KEEP_DAYS days kept.

export const BACKUP_APP = "gazellekey";
const KEEP_DAYS = 30;
const SKIP_TABLES = new Set(["_prisma_migrations"]); // the schema history, not data
const NAME_PATTERN = /^gazellekey-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z-(daily|manual|before-restore)\.json\.gz$/;
const USE_BLOB = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const LOCAL_DIR = path.join(process.env.STORAGE_DIR || path.join(process.cwd(), "storage"), "backups");

export type BackupReason = "daily" | "manual" | "before-restore";
export type BackupInfo = { name: string; size: number; createdAt: string; reason: BackupReason };

type BackupFile = {
  app: string;
  database: string;
  createdAt: string;
  reason: BackupReason;
  migration: string | null; // the database version - a backup restores only into the same version
  counts: Record<string, number>;
  tables: Record<string, Record<string, unknown>[]>;
};

// ── where the files live ──

async function currentDatabase() {
  const rows = await prisma.$queryRaw<{ name: string }[]>`select current_database() as name`;
  return rows[0].name;
}

function folderFor(database: string) {
  return `backups/${BACKUP_APP}/${database.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

async function saveFile(folder: string, name: string, bytes: Buffer) {
  if (USE_BLOB) {
    await put(`${folder}/${name}`, bytes, { access: "private", contentType: "application/gzip", addRandomSuffix: false });
    return;
  }
  await mkdir(path.join(LOCAL_DIR, folder), { recursive: true });
  await writeFile(path.join(LOCAL_DIR, folder, name), bytes);
}

async function listFiles(folder: string): Promise<{ name: string; size: number }[]> {
  if (USE_BLOB) {
    const files: { name: string; size: number }[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: `${folder}/`, cursor: cursor, limit: 1000 });
      for (const blob of page.blobs) files.push({ name: blob.pathname.slice(folder.length + 1), size: blob.size });
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return files;
  }
  const dir = path.join(LOCAL_DIR, folder);
  const names = await readdir(dir).catch(() => [] as string[]);
  return Promise.all(names.map(async (name) => ({ name: name, size: (await stat(path.join(dir, name))).size })));
}

async function readBackupBytes(folder: string, name: string) {
  if (USE_BLOB) {
    const result = await get(`${folder}/${name}`, { access: "private" });
    if (result == null || result.statusCode != 200) throw new ApiError(404, "Backup not found.");
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }
  return readFile(path.join(LOCAL_DIR, folder, name)).catch(() => {
    throw new ApiError(404, "Backup not found.");
  });
}

async function deleteFile(folder: string, name: string) {
  if (USE_BLOB) return del(`${folder}/${name}`);
  return unlink(path.join(LOCAL_DIR, folder, name));
}

// "gazellekey-2026-12-05T19-30-00Z-daily.json.gz" -> its time and reason
function describe(name: string, size: number): BackupInfo {
  const match = /^gazellekey-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z-([a-z-]+)\.json\.gz$/.exec(name)!;
  return { name: name, size: size, createdAt: `${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`, reason: match[5] as BackupReason };
}

export function checkName(name: string) {
  if (!NAME_PATTERN.test(name)) throw new ApiError(400, "Not a Gazellekey backup file name.");
  return name;
}

// ── the database ──

async function dataTables() {
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    select table_name as name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`;
  return rows.map((row) => row.name).filter((name) => !SKIP_TABLES.has(name));
}

async function latestMigration() {
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    select migration_name as name from "_prisma_migrations"
    where finished_at is not null and rolled_back_at is null order by migration_name desc limit 1`;
  return rows[0]?.name ?? null;
}

const quote = (table: string) => `"${table.replace(/"/g, '""')}"`;

// Tables in an order where every table comes after the tables it points to
async function insertOrder(tables: string[]) {
  const links = await prisma.$queryRaw<{ child: string; parent: string }[]>`
    select distinct c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname = 'public' and c.conrelid <> c.confrelid`;
  const strip = (name: string) => name.replace(/^"|"$/g, "");
  const parents = new Map(tables.map((table) => [table, new Set<string>()]));
  for (const link of links) parents.get(strip(link.child))?.add(strip(link.parent));
  const order: string[] = [];
  const placed = new Set<string>();
  while (order.length < tables.length) {
    const ready = tables.filter((table) => !placed.has(table) && [...parents.get(table)!].every((parent) => placed.has(parent) || !parents.has(parent)));
    if (ready.length == 0) throw new Error("Tables point to each other in a circle; cannot order the restore.");
    for (const table of ready) {
      order.push(table);
      placed.add(table);
    }
  }
  return order;
}

// ── backup ──

export async function makeBackup(reason: BackupReason): Promise<BackupInfo> {
  const [database, migration, tables] = await Promise.all([currentDatabase(), latestMigration(), dataTables()]);
  const createdAt = new Date();

  // each table as the database's own JSON, so it goes back exactly as it was
  const parts: string[] = [];
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const rows = await prisma.$queryRawUnsafe<{ rows: string; count: number }[]>(
      `select coalesce(jsonb_agg(t), '[]'::jsonb)::text as rows, count(*)::int as count from ${quote(table)} t`,
    );
    counts[table] = rows[0].count;
    parts.push(`${JSON.stringify(table)}:${rows[0].rows}`);
  }
  const head = { app: BACKUP_APP, database: database, createdAt: createdAt.toISOString(), reason: reason, migration: migration, counts: counts };
  const body = `${JSON.stringify(head).slice(0, -1)},"tables":{${parts.join(",")}}}`;
  const bytes = gzipSync(body);

  const name = `gazellekey-${createdAt.toISOString().slice(0, 19).replace(/:/g, "-")}Z-${reason}.json.gz`;
  const folder = folderFor(database);
  await saveFile(folder, name, bytes);
  await pruneOld(folder);
  return describe(name, bytes.length);
}

// keep KEEP_DAYS days, but never fewer than the newest 7
async function pruneOld(folder: string) {
  const files = (await listFiles(folder)).filter((file) => NAME_PATTERN.test(file.name)).map((file) => describe(file.name, file.size));
  files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
  for (const file of files.slice(7)) {
    if (new Date(file.createdAt).getTime() < cutoff) await deleteFile(folder, file.name);
  }
}

export async function listBackups() {
  const folder = folderFor(await currentDatabase());
  const files = (await listFiles(folder)).filter((file) => NAME_PATTERN.test(file.name)).map((file) => describe(file.name, file.size));
  return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readBackup(name: string) {
  return readBackupBytes(folderFor(await currentDatabase()), checkName(name));
}

// ── restore ──

// Puts the database back as it was in the backup: one all-or-nothing step
// (if anything fails nothing changes). A safety backup of the data as it is
// now is made first, so a restore can itself be undone.
export async function restoreBackup(name: string) {
  const database = await currentDatabase();
  const bytes = await readBackupBytes(folderFor(database), checkName(name));
  let backup: BackupFile;
  try {
    backup = JSON.parse(gunzipSync(bytes).toString("utf8"));
  } catch {
    throw new ApiError(400, "This backup file is damaged and cannot be read.");
  }
  if (backup.app != BACKUP_APP || backup.database != database) {
    throw new ApiError(400, `This backup is not from this Gazellekey database (it is from "${backup.app}/${backup.database}").`);
  }
  const migration = await latestMigration();
  if (backup.migration != migration) {
    throw new ApiError(400, "This backup was made with a different version of the database, so it cannot be restored safely. Ask your developer.");
  }
  const tables = await dataTables();
  const missing = Object.keys(backup.tables).filter((table) => !tables.includes(table));
  if (missing.length > 0) {
    throw new ApiError(400, `This backup has tables this database does not have (${missing.join(", ")}).`);
  }

  const safety = await makeBackup("before-restore");
  const order = await insertOrder(tables);

  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`truncate table ${tables.map(quote).join(", ")} cascade`);
      for (const table of order) {
        const rows = backup.tables[table] ?? [];
        // in parts, so one statement never gets too large
        for (let start = 0; start < rows.length; start += 1000) {
          await tx.$executeRawUnsafe(
            `insert into ${quote(table)} select * from jsonb_populate_recordset(null::${quote(table)}, $1::jsonb)`,
            JSON.stringify(rows.slice(start, start + 1000)),
          );
        }
      }
    },
    { timeout: 10 * 60_000, maxWait: 30_000 },
  );

  return { restored: describe(name, bytes.length), safety: safety, counts: backup.counts };
}
