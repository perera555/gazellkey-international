import { NextRequest, NextResponse } from "next/server";
import { readStoredFile } from "@/lib/storage";
import { SUCCESS_PHOTO_FOLDER } from "@/lib/success-stories";
import { notFound } from "@/utils/handleError";

const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

type NameContext = { params: Promise<{ name: string }> };

// A success story photo. Only files from the story photo folder, and only
// names this API created (random), can be read.
export async function GET(_request: NextRequest, { params }: NameContext) {
  const { name } = await params;
  const match = /^[0-9a-f-]{36}\.(jpg|png|webp)$/.exec(name);
  if (match == null) {
    return notFound("Photo");
  }
  try {
    const bytes = await readStoredFile(`${SUCCESS_PHOTO_FOLDER}/${name}`);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": TYPES[match[1]],
        "cache-control": "public, max-age=31536000, immutable",
        // the CDN keeps a copy, so the file store is read once per photo
        "vercel-cdn-cache-control": "max-age=31536000",
      },
    });
  } catch {
    return notFound("Photo");
  }
}
