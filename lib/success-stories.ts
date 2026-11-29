import { PRIVILEGES } from "@/lib/privileges";
import { RequestUserType } from "@/types/requestUser";
import { hasPrivilege } from "@/utils/authentication";

// Visa success stories (model SuccessStory)
export const SUCCESS_PHOTO_FOLDER = "success-photos";
export const MAX_STORY_PHOTOS = 5;

// Short videos: uploaded from the browser to the public media Blob store
// (MEDIA_BLOB_READ_WRITE_TOKEN), up to 60 MB - about 1-2 minutes from a phone
export const VIDEO_FOLDER = "success-videos";
export const MAX_VIDEO_BYTES = 60 * 1024 * 1024;

// Only videos from our own media store are accepted as "videoFile"
export function isOwnVideoUrl(url: string) {
  return /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/success-videos\//i.test(url);
}

// Staff who may approve, edit and add stories: website content editors and
// the Travel team that handles work visa cases (and administrators)
export function isStoryEditor(user: RequestUserType | null) {
  return user != null && (hasPrivilege(user, PRIVILEGES.CONTENT_EDIT) || hasPrivilege(user, PRIVILEGES.TRAVEL_CASES));
}

// Photos are served by GET /api/success-stories/photos/{name}
// (sample stories may use a site picture such as /images/travel-plane.jpg)
export function photoUrl(storageKey: string) {
  if (storageKey.startsWith("/") || storageKey.startsWith("https://")) {
    return storageKey;
  }
  return `/api/success-stories/photos/${storageKey.slice(SUCCESS_PHOTO_FOLDER.length + 1)}`;
}

// What the website shows: photo addresses instead of storage keys
export function storyView<T extends { photos: string[] }>(story: T) {
  return { ...story, photos: story.photos.map(photoUrl) };
}
