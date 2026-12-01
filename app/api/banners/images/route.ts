import { NextRequest, NextResponse } from "next/server";
import { BANNER_FOLDER } from "@/lib/banners";
import { PRIVILEGES } from "@/lib/privileges";
import { saveFile } from "@/lib/storage";
import { requirePrivilege } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";

// Staff upload a banner picture (multipart "file").
// Returns the address to store in the banner's "image" field.
export async function POST(request: NextRequest) {
  const auth = await requirePrivilege(request, PRIVILEGES.CONTENT_EDIT);
  if (auth.error) {
    return auth.error;
  }
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || file.size == 0) {
      throw new ApiError(400, "file: Please choose a picture.");
    }
    const key = await saveFile(file, { folder: BANNER_FOLDER, imagesOnly: true });
    return NextResponse.json(
      { message: "Picture uploaded", data: { url: `/api/banners/images/${key.slice(BANNER_FOLDER.length + 1)}` } },
      { status: 201 },
    );
  } catch (error) {
    return handleError(error);
  }
}
