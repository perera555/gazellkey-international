import { NextRequest, NextResponse } from "next/server";
import { reviewTransfer } from "@/lib/bank-transfers";
import { PRIVILEGES } from "@/lib/privileges";
import { TransferReviewRequestSchema } from "@/types/dto/bank-transfer";
import { requirePrivilege } from "@/utils/authentication";
import { handleError } from "@/utils/handleError";
import { IdContext } from "@/utils/params";

// Administrators only (checked in reviewTransfer):
//   { decision: "APPROVE", slipDocumentId, bankChecked: true, bankReference? }
//   { decision: "REJECT", slipDocumentId, reason }
export async function POST(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requirePrivilege(request, PRIVILEGES.PAYMENTS_CONFIRM);
  if (auth.error) {
    return auth.error;
  }

  try {
    const body = TransferReviewRequestSchema.parse(await request.json());
    const { orders, released } = await reviewTransfer(auth.user, id, body, body.slipDocumentId);
    return NextResponse.json({
      message:
        body.decision == "REJECT"
          ? "Payment rejected. The customer can send a new slip."
          : released
            ? "Payment approved. The order was released to the customer."
            : "Payment approved. The order still has a balance to pay.",
      data: { orders },
    });
  } catch (error) {
    return handleError(error);
  }
}
