-- CreateEnum
CREATE TYPE "GalleryAlbum" AS ENUM ('TRIPS', 'STAFF_TRIP', 'COMPANY_VISIT');

-- AlterTable
ALTER TABLE "GalleryPhoto" ADD COLUMN     "album" "GalleryAlbum" NOT NULL DEFAULT 'TRIPS',
ADD COLUMN     "videoUrl" TEXT;

-- the director's Cambodia business visit (old gazellekey.com website)
UPDATE "GalleryPhoto" SET "album" = 'COMPANY_VISIT' WHERE "imageUrl" LIKE '/images/old-site/cambodia-%';

