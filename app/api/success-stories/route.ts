import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { deleteStoredFile, saveFile } from "@/lib/storage";
import { assertFeaturedAllowed, isStoryEditor, MAX_STORY_PHOTOS, publicStoryView, storyView, SUCCESS_PHOTO_FOLDER } from "@/lib/success-stories";
import { SuccessStoryCreateSchema } from "@/types/dto/success-story";
import { getUser, requireUser } from "@/utils/authentication";
import { ApiError, handleError } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import getPageInfo, { buildPagination } from "@/utils/pageInfoRetrivel";

// Visa success stories.
//   /api/success-stories            published stories (everyone)
//   /api/success-stories?mine=true  the signed-in customer's own stories
//   /api/success-stories?all=true   every story (staff who approve them)
//   /api/success-stories?featured=true  only well-known personalities
export async function GET(request: NextRequest) {
  try {
    const params = getPageInfo(request);
    const user = await getUser(request);
    const mine = request.nextUrl.searchParams.get("mine") == "true" && user != null;
    const all = request.nextUrl.searchParams.get("all") == "true" && isStoryEditor(user);

    const where: Prisma.SuccessStoryWhereInput = mine
      ? { userId: user!.id }
      : all
        ? { status: { not: PublishStatus.ARCHIVED } }
        : { status: PublishStatus.PUBLISHED, consent: true };
    if (request.nextUrl.searchParams.get("featured") == "true") {
      where.featured = true;
    }

    const [stories, totalCount] = await Promise.all([
      prisma.successStory.findMany({
        where,
        skip: params.skip,
        take: params.take,
        // personalities first on the website
        orderBy: all || mine ? [{ createdAt: "desc" }] : [{ featured: "desc" }, { publishedAt: "desc" }],
        // visitors never see who sent it
        omit: all ? undefined : { userId: true },
      }),
      prisma.successStory.count({ where }),
    ]);

    return NextResponse.json({
      message: "Success stories fetched",
      data: all ? stories.map(storyView) : stories.map(publicStoryView),
      pagination: buildPagination(params, totalCount),
    });
  } catch (error) {
    return handleError(error);
  }
}

// A signed-in customer shares their story (waits for approval), or staff add
// one for a customer (they may publish it at once). multipart/form-data.
export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }

  const saved: string[] = [];
  try {
    const form = await request.formData();
    const text = (name: string) => {
      const value = form.get(name);
      return typeof value == "string" && value.trim() != "" ? value : undefined;
    };
    const body = SuccessStoryCreateSchema.parse({
      name: text("name"),
      country: text("country"),
      jobTitle: text("jobTitle"),
      visaYear: text("visaYear"),
      visaType: text("visaType"),
      story: text("story"),
      videoUrl: text("videoUrl"),
      videoFile: text("videoFile"),
      consent: text("consent"),
      status: text("status"),
      featured: text("featured"),
      knownAs: text("knownAs"),
      quote: text("quote"),
      permissionNote: text("permissionNote"),
    });

    const files = form.getAll("photos").filter((file): file is File => file instanceof File && file.size > 0);
    if (files.length > MAX_STORY_PHOTOS) {
      throw new ApiError(400, `photos: Up to ${MAX_STORY_PHOTOS} photos, please.`);
    }
    for (const file of files) {
      saved.push(await saveFile(file, { folder: SUCCESS_PHOTO_FOLDER, imagesOnly: true }));
    }

    const editor = isStoryEditor(auth.user);
    const status = editor && body.status ? body.status : PublishStatus.DRAFT;
    // only staff can mark a well-known personality
    const personality = editor
      ? { featured: body.featured == "true", knownAs: body.knownAs ?? null, quote: body.quote ?? null, permissionNote: body.permissionNote ?? null }
      : { featured: false, knownAs: null, quote: null, permissionNote: null };
    assertFeaturedAllowed({ ...personality, status });
    const story = await prisma.successStory.create({
      data: {
        userId: editor ? null : auth.user.id,
        name: body.name,
        country: body.country,
        jobTitle: body.jobTitle,
        visaYear: body.visaYear,
        visaType: body.visaType,
        story: body.story,
        videoUrl: body.videoUrl,
        videoFile: body.videoFile,
        consent: true,
        ...personality,
        photos: saved,
        status,
        publishedAt: status == PublishStatus.PUBLISHED ? new Date() : null,
      },
    });

    await audit({ userId: auth.user.id, action: "success_story.created", entityType: "SUCCESS_STORY", entityId: story.id });
    return NextResponse.json(
      {
        message: status == PublishStatus.PUBLISHED ? "Story published" : "Thank you! Your story will appear after our team checks it.",
        data: editor ? storyView(story) : publicStoryView(story),
      },
      { status: 201 },
    );
  } catch (error) {
    for (const key of saved) {
      await deleteStoredFile(key); // nothing half-saved
    }
    return handleError(error);
  }
}
