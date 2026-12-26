// Appointment approval test: the whole workflow against the LOCAL database,
// with a pretend Google Calendar and a pretend Resend (nothing real is sent).
//
//   npm run test:appointments
//
// Creates its own users and bookings and deletes them again at the end.
import "dotenv/config";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { NextRequest } from "next/server";

const host = new URL(process.env.DATABASE_URL ?? "postgresql://none").hostname;
if (host != "localhost" && host != "127.0.0.1") {
  console.error(`Refusing to run: DATABASE_URL points to ${host}, not to this computer.`);
  process.exit(1);
}

const TEAM = ["team-one@test.local", "team-two@test.local"];
process.env.RESEND_API_KEY = "re_test";
process.env.EMAIL_FROM = "Test <noreply@test.local>";
process.env.OFFICE_ALERT_EMAIL = `${TEAM[0]}, ${TEAM[1]},${TEAM[0]}`; // one listed twice on purpose
process.env.OFFICE_ALERT_PHONE = "";
process.env.SMS_ENABLED = "false";
process.env.GOOGLE_CALENDAR_ID = "test-calendar";
process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "robot@test.local";
const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
// pasted without its BEGIN/END lines, as happened on the live site
process.env.GOOGLE_PRIVATE_KEY = PEM.replace(/-----[A-Z ]+-----/g, "").trim();

// ── pretend Resend and Google ──
type Mail = { to: string; subject: string; text: string };
let mails: Mail[] = [];
const events = new Map<string, { status: string; start: string }>();
let googleDown = false;
let badMailbox = "";
const json = (body: unknown, status = 200) => new Response(status == 204 ? null : JSON.stringify(body), { status });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  if (url.hostname == "api.resend.com") {
    const mail = JSON.parse(String(init?.body));
    if (mail.to[0] == badMailbox) return json({ message: "mailbox refused" }, 422);
    mails.push({ to: mail.to[0], subject: mail.subject, text: mail.text });
    return json({ id: randomUUID() });
  }
  if (url.hostname == "oauth2.googleapis.com") return json({ access_token: "token", expires_in: 3600 });
  if (url.hostname != "www.googleapis.com") throw new Error(`Unexpected request to ${url.hostname}`);
  if (googleDown) return json({ error: { message: "Google is down" } }, 500);
  const id = decodeURIComponent(url.pathname.split("/events/")[1] ?? "");
  if (method == "GET") return json({ items: [] });
  if (method == "DELETE") {
    const event = events.get(id);
    if (!event || event.status == "cancelled") return json({ error: { message: "gone" } }, 410);
    event.status = "cancelled";
    return json(null, 204);
  }
  const body = JSON.parse(String(init?.body));
  const eventId = method == "POST" ? (body.id ?? randomUUID()) : id;
  if (method == "POST" && events.has(eventId)) return json({ error: { message: "duplicate" } }, 409);
  if (method == "PATCH" && !events.has(eventId)) return json({ error: { message: "not found" } }, 404);
  events.set(eventId, { status: body.status, start: body.start.dateTime });
  return json({ id: eventId, htmlLink: `https://calendar.test/${eventId}` });
}) as typeof fetch;

// after() needs a running Next.js server: here the work is simply awaited
const background: Promise<unknown>[] = [];
const nextServer = createRequire(path.join(process.cwd(), "package.json"))("next/server");
nextServer.after = (work: () => unknown) => void background.push(Promise.resolve(work()));

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, extra: unknown = "") {
  if (condition) passed++;
  else failed++;
  console.log(`  ${condition ? "ok  " : "FAIL"} ${name}`, condition ? "" : JSON.stringify(extra));
}
const liveEvents = () => [...events.values()].filter((event) => event.status != "cancelled");
const teamMails = () => mails.filter((mail) => TEAM.includes(mail.to));
const eachMailboxOnce = () => teamMails().length == 2 && TEAM.every((to) => teamMails().filter((mail) => mail.to == to).length == 1);

async function main() {
  const { default: prisma } = await import("@/lib/prisma");
  const { createLoginToken, LOGIN_COOKIE } = await import("@/utils/authentication");
  const { getAvailableSlots, localDay } = await import("@/lib/appointments");
  const list = await import("@/app/api/appointments/route");
  const one = await import("@/app/api/appointments/[id]/route");
  const cancelRoute = await import("@/app/api/appointments/[id]/cancel/route");
  const syncRoute = await import("@/app/api/appointments/[id]/calendar/route");
  const enquiries = await import("@/app/api/enquiries/route");

  const run = Date.now().toString(36);
  const customerEmail = `approval.${run}@test.local`;
  const newUser = (name: string, role: "ADMIN" | "STAFF" | "CUSTOMER") =>
    prisma.user.create({
      data: {
        email: name == "customer" ? customerEmail : `${name}.${run}@test.local`,
        firstName: name,
        lastName: "Test",
        password: randomUUID(), // not a hash: nobody can sign in with it
        role: role,
        privileges: role == "STAFF" ? ["appointments:read", "appointments:edit"] : [],
        divisions: role == "STAFF" ? ["TRAVEL"] : [],
      },
    });
  const users = [await newUser("admin", "ADMIN"), await newUser("staff", "STAFF"), await newUser("customer", "CUSTOMER")];
  const [admin, staff, customer] = await Promise.all(users.map((user) => createLoginToken(user.id)));

  const request = (method: string, body: unknown, token?: string) =>
    new NextRequest("http://localhost/api/test", {
      method: method,
      headers: { "content-type": "application/json", ...(token ? { cookie: `${LOGIN_COOKIE}=${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const finish = async (response: Response) => {
    await Promise.all(background.splice(0));
    return { status: response.status, body: await response.json() };
  };
  const context = (id: string) => ({ params: Promise.resolve({ id: id }) });
  const book = async (startAt: Date) =>
    finish(await list.POST(request("POST", { division: "TRAVEL", subject: "Approval test", mode: "PHONE", startAt, firstName: "Approval", email: customerEmail, phone: "0770000000" }, customer)));
  const change = async (id: string, body: unknown, token?: string) => finish(await one.PUT(request("PUT", body, token), context(id)));
  const read = (id: string) => prisma.appointment.findUniqueOrThrow({ where: { id: id } });

  try {
    // a working day about a month ahead with enough free times
    let slots: Date[] = [];
    for (let days = 30; slots.length < 12 && days < 58; days++) {
      slots = await getAvailableSlots(localDay(new Date(Date.now() + days * 86_400_000)), "TRAVEL");
    }

    console.log("\nRequest");
    let result = await book(slots[0]);
    const first = result.body.data.id as string;
    check("saved as pending", result.status == 201 && (await read(first)).status == "REQUESTED", result);
    check("not in Google Calendar before approval", events.size == 0);
    check("customer gets one email", mails.filter((mail) => mail.to == customerEmail).length == 1, mails);
    check("both team mailboxes get one email", eachMailboxOnce(), mails);

    console.log("\nOnly administrators decide");
    mails = [];
    check("visitor cannot approve", (await change(first, { status: "CONFIRMED" })).status == 401);
    check("customer cannot approve", (await change(first, { status: "CONFIRMED" }, customer)).status == 403);
    check("staff cannot approve", (await change(first, { status: "CONFIRMED" }, staff)).status == 403);
    check("staff cannot reject", (await change(first, { status: "REJECTED", cancelReason: "no" }, staff)).status == 403);
    check("staff cannot reschedule", (await change(first, { startAt: slots[5] }, staff)).status == 403);
    check("staff cannot cancel a pending request", (await finish(await cancelRoute.POST(request("POST", {}, staff), context(first)))).status == 403);
    check("staff can still add notes", (await change(first, { staffNotes: "called" }, staff)).status == 200);
    check("still pending, no emails", (await read(first)).status == "REQUESTED" && mails.length == 0, mails);

    console.log("\nApprove (pressed four times at the same moment)");
    const both = await Promise.all([1, 2, 3, 4].map(() => change(first, { status: "CONFIRMED" }, admin)));
    // the late press is refused (409) or changes nothing (200); the counts below prove it
    check("both presses are answered", both.some((r) => r.status == 200) && both.every((r) => [200, 409].includes(r.status)), both.map((r) => r.status));
    let saved = await read(first);
    check("status is confirmed", saved.status == "CONFIRMED");
    check("exactly one calendar event", liveEvents().length == 1 && saved.googleEventId != null && saved.calendarError == null, saved);
    check("customer gets one confirmation", mails.filter((mail) => mail.to == customerEmail).length == 1, mails);
    check("both team mailboxes get one email", eachMailboxOnce(), mails);

    console.log("\nNo double booking");
    check("a taken time is refused", (await book(slots[0])).status == 409);
    const race = await Promise.all([book(slots[2]), book(slots[2])]);
    check("two people at the same moment: one gets it", race.map((r) => r.status).sort().join() == "201,409", race.map((r) => r.status));
    const second = race.find((r) => r.status == 201)!.body.data.id as string;
    check("reschedule onto another appointment is refused", (await change(first, { startAt: slots[1], durationMinutes: 60 }, admin)).status == 409);

    console.log("\nReschedule");
    mails = [];
    result = await change(first, { startAt: slots[6] }, admin);
    check("saved", result.status == 200 && (await read(first)).startAt.getTime() == slots[6].getTime(), result.body.message);
    check("same calendar event has the new time", liveEvents().length == 1 && liveEvents()[0].start == slots[6].toISOString(), liveEvents());
    check("customer gets one email", mails.filter((mail) => mail.to == customerEmail).length == 1, mails);
    check("both team mailboxes get one email", eachMailboxOnce(), mails);
    mails = [];
    await change(second, { startAt: slots[8] }, admin);
    check("a rescheduled request still needs approval", (await read(second)).status == "REQUESTED" && liveEvents().length == 1);

    console.log("\nReject");
    mails = [];
    check("a reason is required", (await change(second, { status: "REJECTED" }, admin)).status == 400);
    result = await change(second, { status: "REJECTED", cancelReason: "We are closed" }, admin);
    check("status is rejected, no calendar event", (await read(second)).status == "REJECTED" && liveEvents().length == 1, result.body.message);
    check("customer is told the reason", mails.filter((mail) => mail.to == customerEmail && mail.text.includes("We are closed")).length == 1, mails);
    check("both team mailboxes get one email", eachMailboxOnce(), mails);
    check("a rejected request cannot be approved", (await change(second, { status: "CONFIRMED" }, admin)).status == 400);
    result = await book(slots[8]);
    check("the rejected time is free again", result.status == 201);
    const third = result.body.data.id as string;

    console.log("\nCancel");
    mails = [];
    await change(first, { status: "CANCELLED", cancelReason: "Office closed" }, admin);
    saved = await read(first);
    check("calendar event is deleted", saved.status == "CANCELLED" && saved.googleEventId == null && liveEvents().length == 0, saved);
    check("customer gets one email", mails.filter((mail) => mail.to == customerEmail).length == 1, mails);
    check("both team mailboxes get one email", eachMailboxOnce(), mails);

    console.log("\nGoogle or a mailbox is down");
    googleDown = true;
    badMailbox = TEAM[1];
    mails = [];
    result = await change(third, { status: "CONFIRMED" }, admin);
    saved = await read(third);
    check("still approved, the error is kept for staff", result.status == 200 && saved.status == "CONFIRMED" && saved.calendarError?.includes("Google is down") == true, saved);
    const history = await prisma.notification.findMany({ where: { entityId: third, recipient: { in: TEAM }, subject: { contains: "confirmed" } } });
    check("one bad mailbox does not stop the other", history.map((row) => row.status).sort().join() == "FAILED,SENT" || history.map((row) => row.status).sort().join() == "SENT,FAILED", history.map((row) => row.status));
    googleDown = false;
    badMailbox = "";
    result = await finish(await syncRoute.POST(request("POST", {}, admin), context(third)));
    check("Sync again repairs it", result.status == 200 && (await read(third)).calendarError == null && liveEvents().length == 1, result);
    await prisma.appointment.update({ where: { id: third }, data: { googleEventId: null } });
    await syncRoute.POST(request("POST", {}, admin), context(third));
    check("syncing again never makes a second event", liveEvents().length == 1 && (await read(third)).googleEventId != null);

    mails = [];
    result = await finish(await cancelRoute.POST(request("POST", { reason: "I am ill" }, customer), context(third)));
    check("customer can cancel, the event is deleted", result.status == 200 && liveEvents().length == 0, result);
    check("both team mailboxes get one email", eachMailboxOnce(), mails);

    console.log("\nOther requests");
    mails = [];
    result = await finish(await enquiries.POST(request("POST", { division: "TRAVEL", serviceType: "VISA", subject: "Visa question", message: "Test question", firstName: "Approval", email: customerEmail, acceptTerms: true }, customer)));
    check("an enquiry also emails both mailboxes", result.status == 201 && eachMailboxOnce(), { result, mails });
  } finally {
    const customers = await prisma.customer.findMany({ where: { email: customerEmail }, select: { id: true } });
    const customerIds = customers.map((row) => row.id);
    const own = { customerId: { in: customerIds } };
    const records = [
      ...(await prisma.appointment.findMany({ where: own, select: { id: true } })),
      ...(await prisma.enquiry.findMany({ where: own, select: { id: true } })),
    ].map((row) => row.id);
    const userIds = users.map((user) => user.id);
    await prisma.notification.deleteMany({ where: { OR: [own, { entityId: { in: records } }] } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { entityId: { in: records } }] } });
    await prisma.appointment.deleteMany({ where: own });
    await prisma.enquiry.deleteMany({ where: own });
    await prisma.membership.deleteMany({ where: own });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    console.log("\nTest records deleted");
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
