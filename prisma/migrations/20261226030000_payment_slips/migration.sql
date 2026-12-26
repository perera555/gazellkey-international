-- Bank transfer slips: upload by the customer, approve / reject by an administrator
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'REJECTED' BEFORE 'PAID';
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'PAYMENT_SLIP' BEFORE 'OTHER';

-- AlterTable
ALTER TABLE "Document" ADD COLUMN "contentHash" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "slipDocumentId" TEXT,
ADD COLUMN "slipSubmittedAt" TIMESTAMP(3),
ADD COLUMN "transferDate" DATE,
ADD COLUMN "reviewedAt" TIMESTAMP(3),
ADD COLUMN "rejectionReason" TEXT;

-- CreateIndex
CREATE INDEX "Payment_slipDocumentId_idx" ON "Payment"("slipDocumentId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_slipDocumentId_fkey" FOREIGN KEY ("slipDocumentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
