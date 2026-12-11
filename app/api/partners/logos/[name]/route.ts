import { NextRequest, NextResponse } from "next/server";
import { PARTNER_FOLDER } from "@/lib/partners";
import { readStoredFile } from "@/lib/storage";
import { notFound } from "@/utils/handleError";

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

type NameContext = { params: Promise<{ name: string }> };

// Public: a partner logo. Only names this API created can be read.
export async function GET(_request: NextRequest, { params }: NameContext) {
  const { name } = await params;
  const match = /^[0-9a-f-]{36}\.(jpg|png|webp)$/.exec(name);
  if (match == null) {
    return notFound("Photo");
  }
  try {
    const bytes = await readStoredFile(`${PARTNER_FOLDER}/${name}`);
    return new NextResponse(new Uint8Array(bytes), {
      headers: { "content-type": TYPES[match[1]], "cache-control": "public, max-age=31536000, immutable", "vercel-cdn-cache-control": "max-age=31536000" },
    });
  } catch {
    return notFound("Photo");
  }
}
