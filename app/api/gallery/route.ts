import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { Division, GalleryAlbum, PublishStatus } from "@/app/generated/prisma/enums";
import { isCatalogueEditor } from "@/lib/catalogue";
import { galleryOmit, withImageSrc } from "@/lib/gallery";
import { deleteStoredFile, saveFile } from "@/lib/storage";
import { GalleryPhotoSchema } from "@/types/dto/review";
import { getUser, requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { enumParam, searchParam } from "@/utils/params";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";

// Public photo gallery of past trips
//   /api/gallery?division=TRAVEL&country=Sri Lanka&place=Ella&year=2023&pageSize=24
// "places" lists every country / place pair with its photo count, for the
// destination filter; "years" the trip years (of the chosen country) with
// their photo count, for the year buttons.
// Catalogue editors add &all=true to see draft / archived photos too.
export async function GET(request: NextRequest) {
  try {
    const params = getPageInfo(request);
    const division = enumParam(request, "division", Division) ?? Division.TRAVEL;
    const user = await getUser(request);
    const showAll =
      searchParam(request, "all") == "true" && isCatalogueEditor(user, division);
    const country = searchParam(request, "country");
    const place = searchParam(request, "place");
    const yearText = searchParam(request, "year");
    const year = yearText && /^\d{4}$/.test(yearText) ? Number(yearText) : undefined;

    // ?album=STAFF_TRIP,COMPANY_VISIT (one or more); without it, every album
    const albums = (searchParam(request, "album") ?? "")
      .split(",")
      .filter((value): value is GalleryAlbum => (Object.values(GalleryAlbum) as string[]).includes(value));
    const scope: Prisma.GalleryPhotoWhereInput = {
      division: division,
      album: albums.length > 0 ? { in: albums } : undefined,
      status: showAll ? enumParam(request, "status", PublishStatus) : PublishStatus.PUBLISHED,
    };
    const countryFilter = country ? { equals: country, mode: "insensitive" as const } : undefined;
    const where: Prisma.GalleryPhotoWhereInput = {
      ...scope,
      country: countryFilter,
      place: place ? { equals: place, mode: "insensitive" } : undefined,
      takenAt: year ? { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } : undefined,
    };

    const [photos, totalCount, countries, places, dates] = await Promise.all([
      prisma.galleryPhoto.findMany({
        where,
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
        skip: params.skip,
        take: params.take,
        omit: galleryOmit,
      }),
      prisma.galleryPhoto.count({ where }),
      prisma.galleryPhoto.findMany({
        where: { ...scope, country: { not: null } },
        distinct: ["country"],
        orderBy: { country: "asc" },
        select: { country: true },
      }),
      prisma.galleryPhoto.groupBy({
        by: ["country", "place"],
        where: scope,
        _count: { _all: true },
        orderBy: [{ country: "asc" }, { place: "asc" }],
      }),
      prisma.galleryPhoto.findMany({
        where: { ...scope, country: countryFilter, takenAt: { not: null } },
        select: { takenAt: true },
      }),
    ]);

    // trip years, newest first: [{ year: 2024, count: 12 }, ...]
    const yearCounts = new Map<number, number>();
    for (const row of dates) {
      const taken = row.takenAt!.getUTCFullYear();
      yearCounts.set(taken, (yearCounts.get(taken) ?? 0) + 1);
    }
    const years = [...yearCounts.entries()].sort((a, b) => b[0] - a[0]).map(([value, count]) => ({ year: value, count }));

    return NextResponse.json({
      message: "Gallery fetched",
      data: photos.map(withImageSrc),
      countries: countries.map((row) => row.country),
      places: places.map((row) => ({
        country: row.country,
        place: row.place,
        count: row._count._all,
      })),
      years: years,
      pagination: buildPagination(params, totalCount),
    });
  } catch (error) {
    return handleError(error);
  }
}

// Staff add a photo: multipart/form-data with "file" (JPG, PNG, WEBP)
// or an "imageUrl", plus title, caption, place, country, takenAt ...
export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }

  let storageKey: string | null = null;
  try {
    const form = await request.formData();
    const text = (name: string) => {
      const value = form.get(name);
      return typeof value == "string" && value.trim() != "" ? value : undefined;
    };
    const body = GalleryPhotoSchema.parse({
      division: text("division"),
      title: text("title"),
      caption: text("caption"),
      place: text("place"),
      country: text("country"),
      takenAt: text("takenAt"),
      takenYearOnly: text("takenYearOnly"),
      album: text("album"),
      videoUrl: text("videoUrl"),
      imageUrl: text("imageUrl"),
      sortOrder: text("sortOrder"),
      status: text("status"),
    });

    if (!isCatalogueEditor(auth.user, body.division)) {
      throw new ApiError(403, "You do not have the required privilege to access this resource.");
    }

    const file = form.get("file");
    const hasFile = file instanceof File && file.size > 0;
    if (!hasFile && !body.imageUrl) {
      throw new ApiError(400, "Choose a photo to upload or give an image link.");
    }
    if (hasFile && !file.type.startsWith("image/")) {
      throw new ApiError(400, "Only JPG, PNG and WEBP photos are allowed.");
    }
    if (hasFile) {
      // one folder per country, e.g. gallery/cambodia/<random>.jpg
      const countryFolder = (body.country ?? "other").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "other";
      storageKey = await saveFile(file, { folder: `gallery/${countryFolder}`, imagesOnly: true });
    }

    const photo = await prisma.galleryPhoto.create({
      data: {
        ...body,
        imageUrl: hasFile ? null : body.imageUrl,
        storageKey: storageKey,
        mimeType: hasFile ? file.type : null,
        createdById: auth.user.id,
      },
      omit: galleryOmit,
    });

    await audit({
      userId: auth.user.id,
      action: "gallery.photo_added",
      entityType: "GALLERY_PHOTO",
      entityId: photo.id,
      details: { title: photo.title },
    });

    return NextResponse.json(
      { message: "Photo added to the gallery", data: withImageSrc(photo) },
      { status: 201 },
    );
  } catch (error) {
    if (storageKey) {
      await deleteStoredFile(storageKey); // do not leave an orphan file
    }
    return handleError(error);
  }
}
