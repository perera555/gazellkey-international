import { after, NextRequest, NextResponse } from "next/server";
import { EntityType } from "@/app/generated/prisma/enums";
import { getMyTransfer, submitSlip } from "@/lib/bank-transfers";
import { adminUrl, customerContact, emailOffice } from "@/lib/officeAlerts";
import { SlipUploadRequestSchema } from "@/types/dto/bank-transfer";
import { requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { IdContext } from "@/utils/params";

// The customer's own bank transfer: what to pay, and where the slip stands
export async function GET(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    return NextResponse.json({ message: "Bank transfer fetched", data: await getMyTransfer(auth.user, id) });
  } catch (error) {
    return handleError(error);
  }
}

// The customer sends the slip: multipart/form-data with file, transferDate
// (YYYY-MM-DD) and bankReference (optional)
export async function POST(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }

  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size == 0) {
      throw new ApiError(400, "Please choose your payment slip.");
    }
    const body = SlipUploadRequestSchema.parse({
      transferDate: form.get("transferDate"),
      bankReference: form.get("bankReference") ?? undefined,
    });

    const sent = await submitSlip(auth.user, id, { file, ...body });
    after(() =>
      emailOffice(
        `Payment slip to approve: ${sent.orders} (${sent.amount})`,
        `A customer sent a bank transfer slip. Check the money in the bank account, then approve or reject it.\n\nOrder: ${sent.orders}\nAmount: ${sent.amount}\nTransfer reference: ${sent.reference}\nTransfer date: ${body.transferDate}\nCustomer: ${customerContact(sent.customer)}\nEmail: ${sent.customer.email}\n\nOpen it:\n${adminUrl(`/bank-transfers/${id}`)}`,
        EntityType.PAYMENT,
        id,
      ),
    );
    return NextResponse.json(
      {
        message: "Your payment slip has been submitted successfully. Awaiting admin approval.",
        data: await getMyTransfer(auth.user, id),
      },
      { status: 201 },
    );
  } catch (error) {
    return handleError(error);
  }
}
