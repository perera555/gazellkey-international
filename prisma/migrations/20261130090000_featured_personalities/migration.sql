-- AlterTable
ALTER TABLE "SuccessStory" ADD COLUMN     "featured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "knownAs" TEXT,
ADD COLUMN     "permissionNote" TEXT,
ADD COLUMN     "quote" TEXT;

-- CreateIndex
CREATE INDEX "SuccessStory_status_featured_idx" ON "SuccessStory"("status", "featured");
