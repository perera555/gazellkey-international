// Bank transfer slip test: the whole workflow against the LOCAL database, with
// a pretend Resend (nothing real is sent) and files in a temporary folder.
//
//   npm run test:transfers
//
// Creates its own users, items and orders and deletes them again at the end.
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

const host = new URL(process.env.DATABASE_URL ?? "postgresql://none").hostname;
if (host != "localhost" && host != "127.0.0.1") {
  console.error(`Refusing to run: DATABASE_URL points to ${host}, not to this computer.`);
  process.exit(1);
}

const TEAM = ["team-one@test.local", "team-two@test.local"];
Object.assign(process.env, {
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "Test <noreply@test.local>",
  OFFICE_ALERT_EMAIL: TEAM.join(","),
  OFFICE_ALERT_PHONE: "",
  SMS_ENABLED: "false",
  BLOB_READ_WRITE_TOKEN: "", // files stay on this computer
  BANK_ACCOUNT_NAME: "Test Company",
  BANK_ACCOUNT_NUMBER: "123456",
  BANK_NAME: "Test Bank",
  BANK_TRANSFER_HOLD_DAYS: "3",
});

type Mail = { to: string; subject: string; text: string };
let mails: Mail[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.hostname != "api.resend.com") throw new Error(`Unexpected request to ${url.hostname}`);
  const mail = JSON.parse(String(init?.body));
  mails.push({ to: mail.to[0], subject: mail.subject, text: mail.text });
  return new Response(JSON.stringify({ id: randomUUID() }));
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

async function main() {
  const storage = await mkdtemp(path.join(tmpdir(), "slips-"));
  process.env.STORAGE_DIR = storage;
  const { default: prisma } = await import("@/lib/prisma");
  const { createLoginToken, LOGIN_COOKIE } = await import("@/utils/authentication");
  const { expireStaleCheckouts } = await import("@/lib/shop");
  const { nextReference } = await import("@/utils/reference");
  const checkout = await import("@/app/api/shop/checkout/route");
  const list = await import("@/app/api/bank-transfers/route");
  const one = await import("@/app/api/bank-transfers/[id]/route");
  const slipRoute = await import("@/app/api/bank-transfers/[id]/slip/route");
  const reviewRoute = await import("@/app/api/bank-transfers/[id]/review/route");
  const paymentRoute = await import("@/app/api/payments/[id]/route");
  const receipt = await import("@/app/api/payments/[id]/receipt/route");
  const orderRoute = await import("@/app/api/orders/[id]/route");
  const documentRoute = await import("@/app/api/documents/[id]/route");
  const download = await import("@/app/api/documents/[id]/download/route");
  const me = await import("@/app/api/me/[resource]/route");

  const run = Date.now().toString(36);
  const buyerEmail = `buyer.${run}@test.local`;
  const newUser = (name: string, role: "ADMIN" | "FINANCE" | "STAFF" | "CUSTOMER") =>
    prisma.user.create({
      data: {
        email: `${name}.${run}@test.local`,
        firstName: name,
        lastName: "Test",
        password: randomUUID(), // not a hash: nobody can sign in with it
        role: role,
        privileges: role == "STAFF" || role == "FINANCE" ? ["payments:read", "payments:confirm", "orders:read", "orders:edit", "documents:read", "documents:edit"] : [],
        divisions: role == "STAFF" ? ["GEMS", "IMPORT", "EVENTS"] : [],
      },
    });
  const users = await Promise.all([
    newUser("admin", "ADMIN"),
    newUser("finance", "FINANCE"),
    newUser("staff", "STAFF"),
    newUser("buyer", "CUSTOMER"),
    newUser("stranger", "CUSTOMER"),
  ]);
  const [admin, finance, staff, buyer, stranger] = await Promise.all(users.map((user) => createLoginToken(user.id)));
  const userIds = users.map((user) => user.id);

  const headers = (token?: string) => (token ? { cookie: `${LOGIN_COOKIE}=${token}` } : undefined);
  const get = (token?: string, query = "") => new NextRequest(`http://localhost/api/test${query}`, { headers: headers(token) });
  const send = (method: string, body: unknown, token?: string) =>
    new NextRequest("http://localhost/api/test", { method, headers: { "content-type": "application/json", ...headers(token) }, body: JSON.stringify(body) });
  const context = (id: string) => ({ params: Promise.resolve({ id: id }) });
  const finish = async (response: Response) => {
    await Promise.all(background.splice(0));
    return { status: response.status, body: await response.json() };
  };

  const PDF = `%PDF-1.4 test ${run}`;
  const upload = async (id: string, token?: string, { content = PDF as string | Uint8Array, type = "application/pdf", date = "2026-01-05" } = {}) => {
    const form = new FormData();
    form.set("file", new File([content as BlobPart], "my slip.pdf", { type }));
    form.set("transferDate", date);
    form.set("bankReference", "TX-1");
    return finish(await slipRoute.POST(new NextRequest("http://localhost/api/test", { method: "POST", headers: headers(token), body: form }), context(id)));
  };
  const review = async (id: string, body: unknown, token?: string) => finish(await reviewRoute.POST(send("POST", body, token), context(id)));
  const mine = async (id: string) => (await finish(await slipRoute.GET(get(buyer), context(id)))).body.data;
  const read = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id: id }, include: { order: true } });
  const mailsTo = (to: string) => mails.filter((mail) => mail.to == to);

  const gem = await prisma.gemItem.create({
    data: { sku: `T-GEM-${run}`, name: "Test gem", itemType: "GEMSTONE", category: "Test", description: "Test", pricingMode: "FIXED", price: 45000, currency: "LKR", status: "PUBLISHED" },
  });
  const product = await prisma.shopProduct.create({
    data: { sku: `T-SHOP-${run}`, name: "Test product", category: "Test", description: "Test", price: 1500, currency: "LKR", stockQty: 10, status: "PUBLISHED" },
  });
  const event = await prisma.event.create({
    data: { slug: `t-event-${run}`, name: "Test event", eventType: "WORKSHOP", description: "Test", venue: "Test", startDate: new Date(), endDate: new Date(), fee: 2000, currency: "LKR" },
  });
  const buy = async (items: { itemType: string; itemId: string; quantity: number }[]) => {
    const result = await finish(
      await checkout.POST(send("POST", { items, paymentMethod: "BANK_TRANSFER", delivery: { phone: "0770000000", address: "Test road", city: "Colombo", country: "Sri Lanka" }, acceptTerms: true }, buyer)),
    );
    if (result.status != 201) throw new Error(JSON.stringify(result));
    return prisma.payment.findMany({ where: { checkoutReference: result.body.data.checkoutReference }, orderBy: { createdAt: "asc" }, include: { order: true } });
  };
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

  try {
    console.log("\nCustomer orders and sends the slip");
    const cart = await buy([
      { itemType: "GEM_ITEM", itemId: gem.id, quantity: 1 },
      { itemType: "SHOP_PRODUCT", itemId: product.id, quantity: 2 },
    ]);
    const [first, second] = cart.map((payment) => payment.id);
    let view = await mine(first);
    check("one transfer for both orders: bank details and full amount", cart.length == 2 && view.amount == 48000 && view.canSubmit && view.bank.accountNumber == "123456", view);
    check("visitor cannot send a slip", (await upload(first)).status == 401);
    check("another customer cannot send a slip", (await upload(first, stranger)).status == 404);
    check("another customer cannot see the payment", (await finish(await slipRoute.GET(get(stranger), context(first)))).status == 404);
    check("a file that is not a picture or PDF is refused", (await upload(first, buyer, { content: "<html>", type: "text/html" })).status == 400);
    check("a false PDF is refused", (await upload(first, buyer, { content: "not a pdf" })).status == 400);
    check("a file over 4 MB is refused", (await upload(first, buyer, { content: new Uint8Array(4 * 1024 * 1024 + 1) })).status == 400);
    check("a future date is refused", (await upload(first, buyer, { date: "2099-01-01" })).status == 400);
    check("still no slip", (await read(first)).slipDocumentId == null);
    mails = [];
    const twice = await Promise.all([upload(first, buyer), upload(first, buyer)]);
    check("pressed twice: one slip is taken", twice.map((each) => each.status).sort().join() == "201,409", twice);
    check("the customer reads the right message", twice.some((each) => each.body.message == "Your payment slip has been submitted successfully. Awaiting admin approval."), twice);
    view = await mine(first);
    check("status is PENDING, no second slip possible", view.status == "PENDING" && view.slip != null && !view.canSubmit, view);
    check("customer gets one email, each team mailbox one", mailsTo(buyerEmail).length == 1 && TEAM.every((to) => mailsTo(to).length == 1), mails);
    const oldSlip = (await read(first)).slipDocumentId!;
    check("both orders share the slip", (await read(second)).slipDocumentId == oldSlip);

    console.log("\nNothing is released before approval");
    const locked = async () => {
      const [a, b, item] = await Promise.all([read(first), read(second), prisma.gemItem.findUniqueOrThrow({ where: { id: gem.id } })]);
      return a.order.status == "PENDING" && b.order.status == "PENDING" && Number(a.order.amountPaid) == 0 && item.availability == "RESERVED";
    };
    check("orders are locked", await locked());
    check("no receipt", (await receipt.GET(get(buyer), context(first))).status == 409);
    check("staff cannot confirm the order by hand", (await finish(await orderRoute.PUT(send("PUT", { status: "CONFIRMED" }, staff), context(cart[0].orderId)))).status == 409);
    await prisma.payment.updateMany({ where: { id: { in: [first, second] } }, data: { createdAt: daysAgo(10) } });
    await expireStaleCheckouts();
    check("a waiting slip is never cancelled for being late", (await read(first)).status == "PENDING" && (await locked()));

    console.log("\nOnly administrators decide");
    const approve = { decision: "APPROVE", slipDocumentId: oldSlip, bankChecked: true };
    check("visitor", (await review(first, approve)).status == 401);
    check("customer", (await review(first, approve, buyer)).status == 403);
    check("staff", (await review(first, approve, staff)).status == 403);
    check("finance", (await review(first, approve, finance)).status == 403);
    check("finance through the old way", (await finish(await paymentRoute.PUT(send("PUT", { status: "PAID" }, finance), context(first)))).status == 403);
    check("the bank account must be checked first", (await review(first, { ...approve, bankChecked: false }, admin)).status == 400);
    check("still locked", await locked());

    console.log("\nAdmin sees the slip");
    let result = await finish(await list.GET(get(admin, `?view=WAITING&search=${encodeURIComponent(buyerEmail)}`)));
    const row = result.body.data?.find((each: { id: string }) => each.id == first);
    check("list: customer, email, order, amount, date", row?.customer.email == buyerEmail && row.order.reference == cart[0].order.reference && Number(row.amount) == 45000 && row.transferDate.startsWith("2026-01-05"), result);
    result = await finish(await one.GET(get(admin), context(first)));
    check("details: both orders, the slip and the history", result.body.data?.payments.length == 2 && result.body.data.slips.length == 1 && result.body.data.history.length == 1, result);
    check("customers cannot open the list", (await list.GET(get(buyer))).status == 403);
    const file = await download.GET(get(admin, "?download=1"), context(oldSlip));
    check("the slip can be downloaded", file.status == 200 && file.headers.get("content-disposition")!.startsWith("attachment") && (await file.text()) == PDF);
    check("another customer cannot open the slip", (await download.GET(get(stranger), context(oldSlip))).status == 404);
    check("a slip cannot be deleted", (await documentRoute.DELETE(new NextRequest("http://localhost/api/test", { method: "DELETE", headers: headers(admin) }), context(oldSlip))).status == 409);

    console.log("\nReject");
    check("a reason is required", (await review(first, { decision: "REJECT", slipDocumentId: oldSlip, reason: "" }, admin)).status == 400);
    mails = [];
    result = await review(first, { decision: "REJECT", slipDocumentId: oldSlip, reason: "The picture is not clear" }, admin);
    view = await mine(first);
    check("status is REJECTED, order stays locked", result.status == 200 && view.status == "REJECTED" && (await locked()), { result, view });
    check("customer is told the reason once", mailsTo(buyerEmail).length == 1 && mailsTo(buyerEmail)[0].text.includes("The picture is not clear"), mails);
    check("a rejected slip cannot be approved", (await review(first, approve, admin)).status == 409 && (await locked()));
    check("customer may send a new slip", view.canSubmit && (await upload(first, buyer, { content: `${PDF} new` })).status == 201);
    const newSlip = (await read(first)).slipDocumentId!;
    check("approving the old slip is refused", newSlip != oldSlip && (await review(first, approve, admin)).status == 409 && (await locked()));

    console.log("\nApprove (pressed four times at the same moment, on both orders)");
    mails = [];
    const good = { ...approve, slipDocumentId: newSlip, bankReference: "BANK-77" };
    const presses = await Promise.all([first, second, first, second].map((id) => review(id, good, admin)));
    check("exactly one press counts", presses.map((each) => each.status).sort().join() == "200,409,409,409", presses);
    const [a, b] = await Promise.all([read(first), read(second)]);
    check("payments are PAID with admin, date and time", [a, b].every((each) => each.status == "PAID" && each.paidAt && each.reviewedAt && each.confirmedById == users[0].id && each.providerReference == "BANK-77"), [a, b]);
    check("orders are released", a.order.status == "CONFIRMED" && b.order.status == "CONFIRMED");
    check("the money is counted once", Number(a.order.amountPaid) == 45000 && Number(b.order.amountPaid) == 3000, [a.order.amountPaid, b.order.amountPaid]);
    check("the gem is SOLD, stock is lowered once", (await prisma.gemItem.findUniqueOrThrow({ where: { id: gem.id } })).availability == "SOLD" && (await prisma.shopProduct.findUniqueOrThrow({ where: { id: product.id } })).stockQty == 8);
    check("membership points are given once", (await prisma.pointsTransaction.count({ where: { paymentId: { in: [first, second] } } })) == 2);
    check("customer gets one email with the right message", mailsTo(buyerEmail).length == 1 && mailsTo(buyerEmail)[0].text.includes("Payment Approved! Your payment has been verified and your purchased service is now available."), mails);
    const pdf = await receipt.GET(get(buyer), context(first));
    check("the receipt is ready", pdf.status == 200 && (await pdf.text()).startsWith("%PDF"));
    const orders = await finish(await me.GET(get(buyer), { params: Promise.resolve({ resource: "orders" }) }));
    check("the customer's account shows it", orders.body.data.every((order: { status: string; payments: { status: string }[] }) => order.status == "CONFIRMED" && order.payments[0].status == "PAID"), orders.body);
    const actions = (await prisma.auditLog.findMany({ where: { entityId: first }, orderBy: { createdAt: "asc" } })).map((each) => each.action);
    check("the history keeps every step", actions.join() == "payment.slip_submitted,payment.rejected,payment.slip_submitted,payment.confirmed", actions);
    check("a paid order takes no more slips", (await upload(first, buyer)).status == 409);

    console.log("\nEvent booking");
    const customer = await prisma.customer.findFirstOrThrow({ where: { email: buyerEmail } });
    const eventOrder = await prisma.order.create({ data: { reference: `T-ORD-${run}`, division: "EVENTS", customerId: customer.id, currency: "LKR", total: 2000 } });
    const seat = await prisma.eventRegistration.create({ data: { reference: `T-REG-${run}`, eventId: event.id, customerId: customer.id, participants: [], orderId: eventOrder.id } });
    const half = async () => prisma.payment.create({ data: { reference: await nextReference("PAY"), orderId: eventOrder.id, customerId: customer.id, amount: 1000, currency: "LKR", method: "BANK_TRANSFER" } });
    const seatStatus = async () => (await prisma.eventRegistration.findUniqueOrThrow({ where: { id: seat.id } })).status;
    const pay = async (content: string) => {
      const payment = await half();
      await upload(payment.id, buyer, { content });
      return { id: payment.id, result: await review(payment.id, { decision: "APPROVE", slipDocumentId: (await read(payment.id)).slipDocumentId, bankChecked: true }, admin) };
    };
    mails = [];
    const part = await pay(PDF); // the same file as the first order
    check("half paid: the seat stays locked and the email says so", part.result.status == 200 && (await seatStatus()) == "PENDING" && !mails.some((mail) => mail.text.includes("now available")), { part, mails });
    result = await finish(await one.GET(get(admin), context(part.id)));
    check("the admin is warned that this file was used before", result.body.data?.alsoUsedFor.some((each: { id: string }) => each.id == first), result);
    check("fully paid: the booking is active", (await pay(`${PDF} rest`)).result.status == 200 && (await seatStatus()) == "CONFIRMED");

    console.log("\nNot paid in time");
    const [late] = await buy([{ itemType: "SHOP_PRODUCT", itemId: product.id, quantity: 1 }]);
    await prisma.payment.update({ where: { id: late.id }, data: { createdAt: daysAgo(10) } });
    const [refused] = await buy([{ itemType: "SHOP_PRODUCT", itemId: product.id, quantity: 1 }]); // the checkout also sweeps old ones
    check("no slip after 3 days: cancelled, stock given back", (await read(late.id)).order.status == "CANCELLED" && (await prisma.shopProduct.findUniqueOrThrow({ where: { id: product.id } })).stockQty == 7);
    check("no slip for a cancelled order", (await upload(late.id, buyer)).status == 409);
    await upload(refused.id, buyer, { content: `${PDF} 3` });
    await review(refused.id, { decision: "REJECT", slipDocumentId: (await read(refused.id)).slipDocumentId, reason: "Wrong amount" }, admin);
    await prisma.payment.update({ where: { id: refused.id }, data: { createdAt: daysAgo(10) } });
    await expireStaleCheckouts();
    check("rejected today: 3 more days to send a new slip", (await read(refused.id)).order.status == "PENDING");
    await prisma.payment.update({ where: { id: refused.id }, data: { reviewedAt: daysAgo(4) } });
    await expireStaleCheckouts();
    check("nothing new after 3 days: cancelled, stock given back", (await read(refused.id)).order.status == "CANCELLED" && (await prisma.shopProduct.findUniqueOrThrow({ where: { id: product.id } })).stockQty == 8);
  } finally {
    const customers = await prisma.customer.findMany({ where: { OR: [{ email: buyerEmail }, { userId: { in: userIds } }] }, select: { id: true } });
    const own = { customerId: { in: customers.map((each) => each.id) } };
    const payments = await prisma.payment.findMany({ where: own, select: { id: true, orderId: true } });
    const records = payments.flatMap((each) => [each.id, each.orderId]);
    const emails = users.map((user) => user.email);
    await prisma.notification.deleteMany({ where: { OR: [own, { entityId: { in: records } }] } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { entityId: { in: records } }] } });
    await prisma.policyAcceptance.deleteMany({ where: { email: { in: emails } } });
    await prisma.pointsTransaction.deleteMany({ where: { membership: own } });
    await prisma.eventRegistration.deleteMany({ where: own });
    await prisma.payment.deleteMany({ where: own });
    await prisma.document.deleteMany({ where: own });
    await prisma.order.deleteMany({ where: own }); // its items go with it
    await prisma.membership.deleteMany({ where: own });
    await prisma.customer.deleteMany({ where: { id: own.customerId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.event.delete({ where: { id: event.id } });
    await prisma.shopProduct.delete({ where: { id: product.id } });
    await prisma.gemItem.delete({ where: { id: gem.id } });
    await rm(storage, { recursive: true, force: true });
    console.log("\nTest records deleted");
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
