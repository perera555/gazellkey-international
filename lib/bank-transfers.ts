import { createHash } from "node:crypto";
import prisma from "@/lib/prisma";
import { Prisma } from "@/app/generated/prisma/client";
import {
  DocumentAccess,
  DocumentType,
  EntityType,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Role,
} from "@/app/generated/prisma/enums";
import { getCustomerForUser } from "@/lib/customers";
import { notifyCustomer } from "@/lib/notifications";
import { addPaymentToOrder } from "@/lib/payments";
import { bankHoldDays, bankTransferDetails } from "@/lib/shop";
import { deleteStoredFile, saveFile } from "@/lib/storage";
import { websiteUrl } from "@/lib/stripe";
import { RequestUserType } from "@/types/requestUser";
import { audit } from "@/utils/audit";
import { ApiError } from "@/utils/handleError";
import { fromCents, toCents } from "@/utils/money";
import { Db } from "@/utils/reference";

// Bank transfers with a payment slip:
//
//   1. customer sends the slip      -> payment PENDING with a slip, waits for an admin
//   2. an administrator checks the bank account, then
//        approves -> PAID; the order, its event seats, stock and points follow in
//                    the same transaction (lib/payments.ts): all of it or nothing
//        rejects  -> REJECTED; the order stays closed and the customer may send a
//                    new slip
//
// One transfer can pay several orders (one cart makes an order per division), so
// all open payments of a checkout share the slip and are decided together.

// Vercel refuses requests over 4.5 MB, so slips are kept a little smaller
export const MAX_SLIP_SIZE = 4 * 1024 * 1024;

export function isBankTransfer(payment: { method: PaymentMethod; provider: unknown }) {
  return payment.method == PaymentMethod.BANK_TRANSFER && payment.provider == null;
}

// The payment itself, or every payment of its online shop checkout
function sameTransfer(payment: { id: string; checkoutReference: string | null }): Prisma.PaymentWhereInput {
  return payment.checkoutReference ? { checkoutReference: payment.checkoutReference } : { id: payment.id };
}

const totalOf = (payments: { amount: Prisma.Decimal }[]) =>
  fromCents(payments.reduce((sum, payment) => sum + toCents(payment.amount), 0));

// ── customer ──

// Why no slip can be sent now; null = it can
function slipProblem(payment: { status: PaymentStatus; slipDocumentId: string | null; order: { status: OrderStatus } }) {
  if (payment.status == PaymentStatus.FAILED || payment.order.status == OrderStatus.CANCELLED) {
    return "This order was cancelled. If you already paid, please contact us.";
  }
  if (payment.status == PaymentStatus.PENDING) {
    return payment.slipDocumentId ? "Your payment slip was already submitted. Awaiting admin approval." : null;
  }
  return payment.status == PaymentStatus.REJECTED ? null : "This payment is already approved.";
}

async function ownTransfer(user: RequestUserType, paymentId: string) {
  const customer = await getCustomerForUser(user.id);
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { order: true, slipDocument: true },
  });
  if (customer == null || payment == null || payment.customerId != customer.id || !isBankTransfer(payment)) {
    throw new ApiError(404, "Payment not found.");
  }
  return { customer, payment };
}

// What the customer sees: amount, our bank account, and where the slip stands
export async function getMyTransfer(user: RequestUserType, paymentId: string) {
  const { payment } = await ownTransfer(user, paymentId);
  const payments = await prisma.payment.findMany({
    where: sameTransfer(payment),
    orderBy: { createdAt: "asc" },
    include: { order: { select: { reference: true, status: true } } },
  });
  const problem = slipProblem(payment);
  const holdFrom = payment.status == PaymentStatus.REJECTED ? payment.reviewedAt : payment.createdAt;
  return {
    paymentId: payment.id,
    reference: payment.checkoutReference ?? payment.reference, // to write on the transfer
    status: payment.status,
    // an order of this checkout that was cancelled is not paid any more
    amount: totalOf(payments.filter((each) => each.status == payment.status)),
    currency: payment.currency,
    orders: payments.map((each) => ({ ...each.order, paymentId: each.id, paymentStatus: each.status })),
    slip: payment.slipDocument && {
      documentId: payment.slipDocument.id,
      fileName: payment.slipDocument.fileName,
      submittedAt: payment.slipSubmittedAt,
      transferDate: payment.transferDate,
    },
    rejectionReason: payment.status == PaymentStatus.REJECTED ? payment.rejectionReason : null,
    approvedAt: payment.paidAt,
    canSubmit: problem == null,
    problem: problem,
    // only online shop orders are cancelled when nothing arrives in time
    payBefore:
      problem == null && payment.checkoutReference && holdFrom
        ? new Date(holdFrom.getTime() + bankHoldDays() * 86_400_000)
        : null,
    bank: problem == null ? bankTransferDetails() : null,
  };
}

export async function submitSlip(
  user: RequestUserType,
  paymentId: string,
  slip: { file: File; transferDate: string; bankReference?: string },
) {
  const { customer, payment } = await ownTransfer(user, paymentId);
  const problem = slipProblem(payment);
  if (problem) {
    throw new ApiError(409, problem);
  }
  if (slip.file.size > MAX_SLIP_SIZE) {
    throw new ApiError(400, "The file is larger than 4 MB. Please send a photo or a smaller PDF.");
  }
  // a day of margin: the customer's date can be ahead of ours
  const transferDate = new Date(`${slip.transferDate}T00:00:00Z`);
  if (transferDate.getTime() > Date.now() + 86_400_000) {
    throw new ApiError(400, "The date of your transfer cannot be in the future.");
  }

  const contentHash = createHash("sha256").update(new Uint8Array(await slip.file.arrayBuffer())).digest("hex");
  const storageKey = await saveFile(slip.file); // private; also checks the real file type
  let payments;
  try {
    payments = await prisma.$transaction(async (tx) => {
      const open = await tx.payment.findMany({
        where: { ...sameTransfer(payment), status: { in: [PaymentStatus.PENDING, PaymentStatus.REJECTED] } },
        orderBy: { id: "asc" },
        include: { order: { select: { reference: true, division: true } } },
      });
      const document = await tx.document.create({
        data: {
          type: DocumentType.PAYMENT_SLIP,
          title: `Payment slip ${payment.checkoutReference ?? payment.reference}`,
          fileName: slip.file.name.slice(0, 200),
          storageKey: storageKey,
          mimeType: slip.file.type,
          size: slip.file.size,
          accessLevel: DocumentAccess.CUSTOMER,
          division: payment.order.division,
          entityType: EntityType.PAYMENT,
          entityId: payment.id,
          customerId: customer.id,
          uploadedById: user.id,
          contentHash: contentHash,
        },
      });
      for (const each of open) {
        // conditional: pressed twice, or the order was cancelled meanwhile
        const saved = await tx.payment.updateMany({
          where: {
            id: each.id,
            OR: [{ status: PaymentStatus.PENDING, slipDocumentId: null }, { status: PaymentStatus.REJECTED }],
          },
          data: {
            status: PaymentStatus.PENDING,
            slipDocumentId: document.id,
            slipSubmittedAt: new Date(),
            transferDate: transferDate,
            providerReference: slip.bankReference || null,
            confirmedById: null,
            reviewedAt: null,
            rejectionReason: null,
          },
        });
        if (saved.count == 0) {
          throw new ApiError(409, "This payment was just changed. Please refresh the page.");
        }
        await audit(
          {
            userId: user.id,
            action: "payment.slip_submitted",
            entityType: "PAYMENT",
            entityId: each.id,
            details: { documentId: document.id, transferDate: slip.transferDate, amount: Number(each.amount), currency: each.currency },
          },
          tx,
        );
      }
      if (open.length == 0) {
        throw new ApiError(409, "This payment was just changed. Please refresh the page.");
      }
      return open;
    });
  } catch (error) {
    await deleteStoredFile(storageKey); // do not leave orphan files
    throw error;
  }

  const summary = {
    customer: customer,
    orders: payments.map((each) => each.order.reference).join(", "),
    amount: `${payment.currency} ${totalOf(payments).toFixed(2)}`,
    reference: payment.checkoutReference ?? payment.reference,
  };
  await notifyCustomer({
    customer: customer,
    subject: `Payment slip received - ${summary.orders}`,
    body: `Dear ${customer.firstName},\n\nYour payment slip has been submitted successfully. Awaiting admin approval.\n\nOrder: ${summary.orders}\nAmount: ${summary.amount}\nReference: ${summary.reference}\n\nWe check the transfer in our bank account and email you when it is approved.`,
    entityType: EntityType.PAYMENT,
    entityId: payment.id,
  });
  return summary;
}

// ── administrator ──

type Decision =
  | { decision: "APPROVE"; bankReference?: string }
  | { decision: "REJECT"; reason: string };

// Approves or rejects the transfer. seenSlipId is the slip the administrator
// looked at (undefined = not checked): a newer slip is never decided unseen.
export async function reviewTransfer(
  admin: RequestUserType,
  paymentId: string,
  review: Decision,
  seenSlipId?: string | null,
) {
  if (admin.role != Role.ADMIN) {
    throw new ApiError(403, "Only an administrator can approve or reject a bank transfer.");
  }
  const approve = review.decision == "APPROVE";

  const { payment, payments } = await prisma.$transaction(
    async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { customer: true },
      });
      if (payment == null || !isBankTransfer(payment)) {
        throw new ApiError(404, "Bank transfer not found.");
      }
      if (payment.status != PaymentStatus.PENDING) {
        throw new ApiError(409, "This payment was already processed.");
      }
      if (seenSlipId !== undefined && seenSlipId != payment.slipDocumentId) {
        throw new ApiError(409, "The customer sent a new slip. Please refresh the page and check it.");
      }

      const payments = await tx.payment.findMany({
        where: { ...sameTransfer(payment), status: PaymentStatus.PENDING },
        orderBy: { id: "asc" }, // same order for everybody, so two admins never block each other
        include: { order: { select: { reference: true, status: true } } },
      });
      for (const each of payments) {
        if (approve && each.order.status == OrderStatus.CANCELLED) {
          throw new ApiError(409, `Order ${each.order.reference} is cancelled, so it cannot be released. Refund the customer instead.`);
        }
        // conditional: pressed twice, or two admins, still counts the money once
        const saved = await tx.payment.updateMany({
          where: { id: each.id, status: PaymentStatus.PENDING, slipDocumentId: payment.slipDocumentId },
          data: {
            status: approve ? PaymentStatus.PAID : PaymentStatus.REJECTED,
            confirmedById: admin.id,
            reviewedAt: new Date(),
            paidAt: approve ? new Date() : null,
            rejectionReason: approve ? null : review.reason,
            ...(approve && review.bankReference ? { providerReference: review.bankReference } : {}),
          },
        });
        if (saved.count == 0) {
          throw new ApiError(409, "This payment was already processed.");
        }
        if (approve) {
          await addPaymentToOrder(tx, each); // releases what was bought
        }
        await audit(
          {
            userId: admin.id,
            action: approve ? "payment.confirmed" : "payment.rejected",
            entityType: "PAYMENT",
            entityId: each.id,
            details: {
              amount: Number(each.amount),
              currency: each.currency,
              slipDocumentId: each.slipDocumentId,
              ...(approve ? { bankReference: review.bankReference ?? each.providerReference } : { reason: review.reason }),
            },
          },
          tx,
        );
      }
      return { payment, payments };
    },
    { timeout: 20_000, maxWait: 10_000 },
  );

  const orders = await prisma.order.findMany({
    where: { id: { in: payments.map((each) => each.orderId) } },
    select: { reference: true, status: true },
  });
  const references = orders.map((order) => order.reference).join(", ");
  const amount = `${payment.currency} ${totalOf(payments).toFixed(2)}`;
  const customer = payment.customer;
  // a part payment leaves the order waiting for the rest
  const released = orders.every((order) => order.status != OrderStatus.PENDING);

  await notifyCustomer({
    customer: customer,
    subject: approve ? `Payment approved - ${references}` : `Payment slip not accepted - ${references}`,
    body: approve
      ? `Dear ${customer.firstName},\n\n${
          released
            ? "Payment Approved! Your payment has been verified and your purchased service is now available."
            : "Payment Approved! Your payment has been verified. Your order is released as soon as the rest of the balance is paid."
        }\n\nOrder: ${references}\nAmount: ${amount}\n\nYour order: ${websiteUrl()}/account/orders\nYour receipt: ${websiteUrl()}/account/payments`
      : `Dear ${customer.firstName},\n\nWe could not accept your payment slip for ${references} (${amount}).\nReason: ${review.reason}\n\nPlease send a new slip here:\n${websiteUrl()}/account/payments/${payment.id}`,
    entityType: EntityType.PAYMENT,
    entityId: payment.id,
  });
  return { payment, orders, released };
}

// Every slip sent for this transfer (newest first), and other payments that
// were sent the very same file
export async function slipHistory(payment: { id: string; checkoutReference: string | null }, db: Db = prisma) {
  const ids = (await db.payment.findMany({ where: sameTransfer(payment), select: { id: true } })).map((each) => each.id);
  const slips = await db.document.findMany({
    where: { type: DocumentType.PAYMENT_SLIP, entityType: EntityType.PAYMENT, entityId: { in: ids } },
    orderBy: { createdAt: "desc" },
    select: { id: true, fileName: true, mimeType: true, size: true, createdAt: true, contentHash: true },
  });
  const hashes = slips.flatMap((slip) => slip.contentHash ?? []);
  const copies = await db.document.findMany({
    where: { type: DocumentType.PAYMENT_SLIP, contentHash: { in: hashes }, entityId: { notIn: ids } },
    select: { entityId: true },
  });
  const alsoUsedFor = await db.payment.findMany({
    where: { id: { in: copies.map((copy) => copy.entityId) } },
    select: { id: true, reference: true, status: true },
  });
  return { ids, slips: slips.map(({ contentHash, ...slip }) => slip), alsoUsedFor };
}
