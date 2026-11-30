import prisma from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { PublishStatus } from "@/app/generated/prisma/enums";
import { deleteStoredFile } from "@/lib/storage";
import { assertFeaturedAllowed, isStoryEditor, storyView } from "@/lib/success-stories";
import { SuccessStoryUpdateSchema } from "@/types/dto/success-story";
import { requireUser } from "@/utils/authentication";
import { ApiError, handleError, notFound } from "@/utils/handleError";
import { audit } from "@/utils/audit";
import { IdContext } from "@/utils/params";
import { del } from "@vercel/blob";

// Removes an uploaded story video from the public media store
async function deleteVideo(url: string | null) {
  if (!url || !process.env.MEDIA_BLOB_READ_WRITE_TOKEN) return;
  try {
    await del(url, { token: process.env.MEDIA_BLOB_READ_WRITE_TOKEN });
  } catch (error) {
    console.error("Could not delete story video", url, error);
  }
}

// Staff: edit a story, publish it (approve) or hide it
export async function PUT(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    if (!isStoryEditor(auth.user)) {
      throw new ApiError(403, "You do not have the required privilege to access this resource.");
    }
    const existing = await prisma.successStory.findUnique({ where: { id } });
    if (existing == null) {
      return notFound("Story");
    }
    const body = SuccessStoryUpdateSchema.parse(await request.json());
    const publishing = body.status == PublishStatus.PUBLISHED && existing.status != PublishStatus.PUBLISHED;
    assertFeaturedAllowed({
      featured: body.featured ?? existing.featured,
      status: body.status ?? existing.status,
      knownAs: body.knownAs !== undefined ? body.knownAs : existing.knownAs,
      permissionNote: body.permissionNote !== undefined ? body.permissionNote : existing.permissionNote,
    });
    const story = await prisma.successStory.update({
      where: { id },
      data: { ...body, publishedAt: publishing ? new Date() : undefined },
    });
    if (body.videoFile === null) {
      await deleteVideo(existing.videoFile); // staff removed the uploaded video
    }
    await audit({
      userId: auth.user.id,
      action: publishing ? "success_story.published" : "success_story.updated",
      entityType: "SUCCESS_STORY",
      entityId: id,
    });
    return NextResponse.json({ message: publishing ? "Story published" : "Story saved", data: storyView(story) });
  } catch (error) {
    return handleError(error);
  }
}

// Staff (any story) or the customer who sent it: delete the story and its photos
export async function DELETE(request: NextRequest, { params }: IdContext) {
  const { id } = await params;
  const auth = await requireUser(request);
  if (auth.error) {
    return auth.error;
  }
  try {
    const existing = await prisma.successStory.findUnique({ where: { id } });
    if (existing == null || (!isStoryEditor(auth.user) && existing.userId != auth.user.id)) {
      return notFound("Story");
    }
    await prisma.successStory.delete({ where: { id } });
    for (const key of existing.photos) {
      await deleteStoredFile(key);
    }
    await deleteVideo(existing.videoFile);
    await audit({ userId: auth.user.id, action: "success_story.deleted", entityType: "SUCCESS_STORY", entityId: id });
    return NextResponse.json({ message: "Story deleted" });
  } catch (error) {
    return handleError(error);
  }
}
