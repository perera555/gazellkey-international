import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextRequest, NextResponse } from "next/server";
import { MAX_VIDEO_BYTES, VIDEO_FOLDER } from "@/lib/success-stories";
import { getUser } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";

// Short success story videos go straight from the browser to the public media
// Blob store (too big for a normal request). This route only hands out an
// upload permission to signed-in users: video files, at most MAX_VIDEO_BYTES.
export async function POST(request: NextRequest) {
  try {
    const token = process.env.MEDIA_BLOB_READ_WRITE_TOKEN;
    if (!token) {
      return NextResponse.json({ message: "Video upload is not set up yet. Please paste a YouTube or Facebook link instead." }, { status: 503 });
    }
    const user = await getUser(request);
    const body = (await request.json()) as HandleUploadBody;
    const result = await handleUpload({
      token,
      request,
      body,
      onBeforeGenerateToken: async (pathname) => {
        if (user == null) {
          throw new Error("Please sign in to upload a video.");
        }
        if (!pathname.startsWith(`${VIDEO_FOLDER}/`)) {
          throw new Error("Invalid video name.");
        }
        return {
          allowedContentTypes: ["video/mp4", "video/quicktime", "video/webm", "video/3gpp", "video/x-m4v"],
          maximumSizeInBytes: MAX_VIDEO_BYTES,
          addRandomSuffix: true,
        };
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof Error && !("issues" in error)) {
      return NextResponse.json({ message: error.message }, { status: 400 });
    }
    return handleError(error);
  }
}
