import { NextRequest, NextResponse } from "next/server";
import { makeBackup } from "@/lib/backup";
import { handleError } from "@/utils/handleError";

// The daily backup, called by Vercel Cron (vercel.json, about 01:00 Sri Lanka
// time). Vercel sends "Authorization: Bearer <CRON_SECRET>"; without the
// right secret nobody else can start it.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ message: "Daily backup is not set up: add CRON_SECRET in the Vercel project settings." }, { status: 503 });
  }
  if (request.headers.get("authorization") != `Bearer ${secret}`) {
    return NextResponse.json({ message: "Not allowed." }, { status: 401 });
  }
  try {
    const backup = await makeBackup("daily");
    return NextResponse.json({ message: "Daily backup saved", data: backup });
  } catch (error) {
    return handleError(error);
  }
}
