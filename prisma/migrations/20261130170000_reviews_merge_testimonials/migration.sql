-- Reviews and testimonials become one: a review is written on the website by a
-- signed-in customer, or added by staff from elsewhere (authorName + source).

-- DropForeignKey
ALTER TABLE "Review" DROP CONSTRAINT "Review_customerId_fkey";

-- DropForeignKey
ALTER TABLE "Review" DROP CONSTRAINT "Review_userId_fkey";

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "addedById" TEXT,
ADD COLUMN     "authorName" TEXT,
ADD COLUMN     "authorPhoto" TEXT,
ADD COLUMN     "source" TEXT,
ALTER COLUMN "customerId" DROP NOT NULL,
ALTER COLUMN "userId" DROP NOT NULL;

-- Copy every testimonial into Review (5 stars, with name, photo and source).
-- Dates in 2022 (when they were written on the old website), keeping their order.
INSERT INTO "Review" ("id", "division", "rating", "body", "status", "authorName", "authorPhoto", "source", "createdAt", "updatedAt")
SELECT
  "id",
  'TRAVEL',
  5,
  "text",
  CASE WHEN "status" = 'PUBLISHED' THEN 'PUBLISHED'::"ReviewStatus" ELSE 'HIDDEN'::"ReviewStatus" END,
  "name",
  "photo",
  COALESCE("source", 'Previous website (gazellekey.com)'),
  TIMESTAMP '2022-06-30 12:00:00' - ("sortOrder" * INTERVAL '1 hour'),
  CURRENT_TIMESTAMP
FROM "Testimonial";

-- DropTable
DROP TABLE "Testimonial";

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
