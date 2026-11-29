// SAMPLE visa success stories, so the Success stories page can be seen before
// real customers send theirs. Every sample is marked "Sample" - delete them in
// the admin portal (Website > Visa success stories) when real stories arrive.
// Safe to run again: samples are matched by name and only added when missing.
//   npm run seed:success-stories
import "dotenv/config";
import prisma from "../lib/prisma";
import { PublishStatus } from "../app/generated/prisma/enums";

const SAMPLES = [
  {
    name: "Sample - Nimal P.",
    country: "Dubai, United Arab Emirates",
    jobTitle: "Hotel housekeeping supervisor",
    story:
      "This is a sample story to show how this page looks. Gazellekey helped me find a hotel job in Dubai, checked my documents, booked my medical and explained every step of the work visa. Two months later I was on the plane. Thank you to the whole team!",
    photos: ["/images/travel-plane.jpg"],
  },
  {
    name: "Sample - Kumari S.",
    country: "Doha, Qatar",
    jobTitle: "Care assistant",
    story:
      "This is a sample story to show how this page looks. I was worried about agents asking for money, but Gazellekey was clear about every cost and kept me updated on WhatsApp. My visa came through and I started work in Doha.",
    photos: [],
  },
  {
    name: "Sample - Ruwan D.",
    country: "Seoul, South Korea",
    jobTitle: "Factory worker",
    story:
      "This is a sample story to show how this page looks. The team helped me prepare for the language test and the interview. When the visa was approved they arranged my ticket too. I recommend Gazellekey to my friends.",
    photos: [],
  },
];

async function main() {
  let added = 0;
  for (const sample of SAMPLES) {
    const exists = await prisma.successStory.findFirst({ where: { name: sample.name } });
    if (exists) continue;
    await prisma.successStory.create({
      data: { ...sample, consent: true, status: PublishStatus.PUBLISHED, publishedAt: new Date() },
    });
    added++;
  }
  console.log(`Added ${added} sample success stories.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
