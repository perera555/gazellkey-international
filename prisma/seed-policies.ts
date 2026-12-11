// Adds the customer policies (Terms and Conditions, Privacy Policy, Refund
// Policy ...) from prisma/policies/*.md as version 1.0, effective today.
// Safe to run again: a policy that already exists is NOT changed - edit it in
// the admin (Website > Policies & terms) instead, which keeps the history.
// Every policy starts as "not yet reviewed by a lawyer" - see the admin.
//   npm run seed:policies
import "dotenv/config";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import prisma from "../lib/prisma";

const FOLDER = path.join(__dirname, "policies");

// "---\ntitle: ...\nsummary: ...\n---\n<markdown>"
function parse(file: string, text: string) {
  const match = text.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error(`${file}: missing the --- header`);
  const meta: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const at = line.indexOf(":");
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  if (!meta.title) throw new Error(`${file}: no title`);
  return {
    slug: file.replace(/\.md$/, ""),
    title: meta.title,
    summary: meta.summary ?? null,
    category: meta.category ?? "GENERAL",
    sortOrder: Number(meta.order ?? 0),
    body: match[2].trim(),
  };
}

async function main() {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  let added = 0;
  const files = (await readdir(FOLDER)).filter((file) => file.endsWith(".md")).sort();
  for (const file of files) {
    const policy = parse(file, await readFile(path.join(FOLDER, file), "utf8"));
    if (await prisma.policy.findUnique({ where: { slug: policy.slug } })) continue;
    await prisma.policy.create({ data: { ...policy, version: "1.0", effectiveDate: today } });
    added++;
  }
  console.log(`Policies: ${added} added, ${files.length - added} already there.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
