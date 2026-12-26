import * as jose from "jose";

// Google Calendar through a service account (no extra npm package).
//
// Setup (once):
//   1. Google Cloud console -> enable "Google Calendar API"
//   2. IAM -> Service accounts -> create one -> Keys -> add a JSON key
//   3. In Google Calendar, share the company calendar with the service
//      account's email and give it "Make changes to events"
//   4. Put these in the settings of THIS project, the API (.env here, and the
//      "gazellekey-api" project on Vercel - not the website or admin project):
//        GOOGLE_CALENDAR_ID            (calendar settings -> "Calendar ID")
//        GOOGLE_SERVICE_ACCOUNT_EMAIL  (client_email from the JSON key)
//        GOOGLE_PRIVATE_KEY            (private_key from the JSON key, with \n)
//
// When these are missing the calendar is simply switched off: appointments
// still work, they are just not copied to Google Calendar.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_URL = "https://www.googleapis.com/calendar/v3";
const TIMEOUT_MS = 10_000;
const SCOPE = "https://www.googleapis.com/auth/calendar";

export type CalendarEvent = {
  summary: string;
  description: string;
  location?: string | null;
  start: Date;
  end: Date;
  timeZone: string;
  // which record the event belongs to (stored on the event, see getBusyTimes)
  appointmentId?: string;
  enquiryId?: string;
  // phone/app pop-up reminders, minutes before the start (default: the calendar's own)
  reminderMinutes?: number[];
  colorId?: string; // Google's event colours: "5" yellow, "10" green, "11" red ...
  transparent?: boolean; // "show as free": a to-do note, not a meeting
};

const SETTINGS = ["GOOGLE_CALENDAR_ID", "GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY"];

// Names (never values) of the settings still to be filled in
export function missingCalendarSettings() {
  return SETTINGS.filter((name) => !process.env[name]?.trim());
}

// The key is often pasted without its BEGIN/END lines, with quotes, or with \n
// written out. Only the text between those lines matters, so rebuild the rest.
function cleanPrivateKey(value: string) {
  const text = value
    .replace(/\\[nr]/g, "")
    .replace(/-----[A-Z ]+-----/g, "")
    .replace(/[^A-Za-z0-9+/=]/g, "");
  const lines = text.match(/.{1,64}/g) ?? [];
  return ["-----BEGIN PRIVATE KEY-----", ...lines, "-----END PRIVATE KEY-----", ""].join("\n");
}

function config() {
  const calendarId = process.env.GOOGLE_CALENDAR_ID?.trim();
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const privateKey = process.env.GOOGLE_PRIVATE_KEY?.trim();
  if (!calendarId || !email || !privateKey) {
    return null;
  }
  return { calendarId, email, privateKey: cleanPrivateKey(privateKey) };
}

export function isCalendarEnabled() {
  return config() != null;
}

let cachedToken: { value: string; expiresAt: number } | null = null;

// OAuth access token from a signed JWT (service account flow), cached
// until a minute before it expires.
async function getAccessToken() {
  const settings = config()!;
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }

  const key = await jose.importPKCS8(settings.privateKey, "RS256").catch(() => {
    throw new Error("GOOGLE_PRIVATE_KEY is not a valid key. Copy private_key again from the service account's JSON file.");
  });
  const assertion = await new jose.SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(settings.email)
    .setAudience(TOKEN_URL)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key);

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: assertion,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(
      `Google sign-in failed: ${body.error_description ?? body.error ?? response.status}`,
    );
  }

  cachedToken = {
    value: body.access_token,
    expiresAt: Date.now() + body.expires_in * 1000,
  };
  return cachedToken.value;
}

async function googleRequest(method: string, path: string, body?: unknown) {
  const response = await fetch(`${API_URL}${path}`, {
    method: method,
    headers: {
      authorization: `Bearer ${await getAccessToken()}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status == 204) {
    return null;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // what staff can do about the usual setup mistakes
    const hint =
      response.status == 403
        ? ` - share the calendar with ${config()!.email} and allow "Make changes to events"`
        : response.status == 404
          ? ` - check GOOGLE_CALENDAR_ID, and that the calendar is shared with ${config()!.email}`
          : "";
    const error = new Error(
      `Google Calendar error ${response.status}: ${data.error?.message ?? "unknown"}${hint}`,
    );
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  return data;
}

function eventsPath(eventId?: string) {
  const calendar = encodeURIComponent(config()!.calendarId);
  return `/calendars/${calendar}/events${eventId ? `/${encodeURIComponent(eventId)}` : ""}`;
}

// Every appointment has one fixed event id, so saving it twice at the same
// moment can never put two events in the calendar (Google allows a-v and 0-9).
export function appointmentEventId(appointmentId: string) {
  return `apt${appointmentId.replace(/-/g, "").toLowerCase()}`;
}

function toGoogleEvent(event: CalendarEvent) {
  return {
    status: "confirmed", // also brings back an event deleted by hand
    summary: event.summary,
    description: event.description,
    location: event.location ?? undefined,
    start: { dateTime: event.start.toISOString(), timeZone: event.timeZone },
    end: { dateTime: event.end.toISOString(), timeZone: event.timeZone },
    extendedProperties: {
      private: {
        ...(event.appointmentId ? { appointmentId: event.appointmentId } : {}),
        ...(event.enquiryId ? { enquiryId: event.enquiryId } : {}),
      },
    },
    reminders: event.reminderMinutes
      ? { useDefault: false, overrides: event.reminderMinutes.map((minutes) => ({ method: "popup", minutes })) }
      : { useDefault: true },
    colorId: event.colorId,
    transparency: event.transparent ? "transparent" : "opaque",
  };
}

// Creates the event, or updates it when it already exists.
// Returns Google's event id and the link that opens it in Google Calendar.
export async function saveCalendarEvent(
  event: CalendarEvent,
  existingEventId?: string | null,
): Promise<{ id: string; htmlLink: string }> {
  if (existingEventId) {
    try {
      const updated = await googleRequest(
        "PATCH",
        eventsPath(existingEventId),
        toGoogleEvent(event),
      );
      return { id: updated.id, htmlLink: updated.htmlLink };
    } catch (error) {
      // deleted by hand in Google Calendar -> create it again below
      const status = (error as { status?: number }).status;
      if (status != 404 && status != 410) {
        throw error;
      }
    }
  }
  const fixedId = event.appointmentId ? appointmentEventId(event.appointmentId) : undefined;
  let created;
  try {
    created = await googleRequest("POST", eventsPath(), { ...toGoogleEvent(event), id: fixedId });
  } catch (error) {
    // 409 = this appointment already has its event: update that one
    if (!fixedId || (error as { status?: number }).status != 409) {
      throw error;
    }
    created = await googleRequest("PATCH", eventsPath(fixedId), toGoogleEvent(event));
  }
  return { id: created.id, htmlLink: created.htmlLink };
}

export async function deleteCalendarEvent(eventId: string) {
  try {
    await googleRequest("DELETE", eventsPath(eventId));
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status != 404 && status != 410) {
      throw error; // already gone is fine
    }
  }
}

type GoogleEventTime = { dateTime?: string; date?: string };

// Busy periods added by hand in the company calendar (holidays, staff leave,
// other meetings ...) so the website does not offer those times.
// Events created for appointments and enquiries are skipped - the database
// already knows those, and one division's meeting must not block the others.
export async function getBusyTimes(from: Date, to: Date, utcOffset: string) {
  const query = new URLSearchParams({
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    singleEvents: "true",
    maxResults: "250",
  });
  const data = await googleRequest("GET", `${eventsPath()}?${query}`);
  const events: {
    status?: string;
    transparency?: string;
    start: GoogleEventTime;
    end: GoogleEventTime;
    extendedProperties?: { private?: { appointmentId?: string; enquiryId?: string } };
  }[] = data.items ?? [];

  return events
    .filter(
      (event) =>
        event.status != "cancelled" &&
        event.transparency != "transparent" && // "show as free"
        !event.extendedProperties?.private?.appointmentId &&
        !event.extendedProperties?.private?.enquiryId,
    )
    .map((event) => ({
      // all-day events (a public holiday) have a local "date", no time
      start: new Date(event.start.dateTime ?? `${event.start.date}T00:00:00${utcOffset}`),
      end: new Date(event.end.dateTime ?? `${event.end.date}T00:00:00${utcOffset}`),
    }));
}
