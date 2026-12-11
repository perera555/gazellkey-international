import { NextRequest, NextResponse } from "next/server";
import { PARTNER_FOLDER } from "@/lib/partners";
import { PRIVILEGES } from "@/lib/privileges";
import { saveFile } from "@/lib/storage";
import { requirePrivilege } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";

// Staff upload a partner logo (multipart "file").
// Returns the address to store in the partner's "logo" field.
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
    const key = await saveFile(file, { folder: PARTNER_FOLDER, imagesOnly: true });
    return NextResponse.json(
      { message: "Logo uploaded", data: { url: `/api/partners/logos/${key.slice(PARTNER_FOLDER.length + 1)}` } },
      { status: 201 },
    );
  } catch (error) {
    return handleError(error);
  }
}
