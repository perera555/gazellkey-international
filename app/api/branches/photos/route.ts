import { NextRequest, NextResponse } from "next/server";
import { BRANCH_FOLDER } from "@/lib/branches";
import { PRIVILEGES } from "@/lib/privileges";
import { saveFile } from "@/lib/storage";
import { requirePrivilege } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";

// Staff upload an office photo (multipart "file").
// Returns the address to store in the branch's "photo" field.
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
    const key = await saveFile(file, { folder: BRANCH_FOLDER, imagesOnly: true });
    return NextResponse.json(
      { message: "Photo uploaded", data: { url: `/api/branches/photos/${key.slice(BRANCH_FOLDER.length + 1)}` } },
      { status: 201 },
    );
  } catch (error) {
    return handleError(error);
  }
}
