// Content from the previous website (gazellekey.com, Gazelle Key Travels),
// saved into the database so it shows on the new website and can be edited
// in the admin:
//   - well-known clients (success stories, featured): Dhananjaya de Silva,
//     Dimuth Karunaratne, Mr. Lawrence Alexis Goldberg
//   - "Complement / Recommendations" -> 5-star reviews (source: previous website)
//   - team members not yet on the new site (Nipun Jayasinghe, G.W. Manjula)
// Text is copied as written on the old site. Photos are in the website's
// public/images/old-site folder.
// Safe to run again: anything already there (same name) is left unchanged.
//   npm run seed:old-site
import "dotenv/config";
import prisma from "../lib/prisma";
import { LeadershipRole, PublishStatus } from "../app/generated/prisma/enums";

const OLD_SITE = "previous website (gazellekey.com)";
const PERMISSION =
  "Shown with these photos on our previous website gazellekey.com since 2022. Owner instructed to publish on the new website on 30 Nov 2026. Keep a written permission on file.";

// ── well-known clients ──
const STORIES = [
  {
    name: "Dhananjaya de Silva",
    knownAs: "Sri Lanka cricketer",
    country: "Bangladesh",
    visaType: "Sportsman visa",
    visaYear: 2022,
    story:
      "Sri Lanka cricketer Dhananjaya de Silva with us in front of the Bangladesh High Commission of Sri Lanka, on the day of travel document submission to participate in the Bangabandhu Dhaka Premier Division Cricket League (BDPDCL) 2021-22. Thank you for trusting GAZELLEKEY TRAVELS with your travel arrangements.",
    photos: ["/images/old-site/dhananjaya-1.jpg", "/images/old-site/dhananjaya-2.jpg"],
  },
  {
    name: "Dimuth Karunaratne",
    knownAs: "International cricketer",
    country: "United Kingdom",
    visaType: "Travel arrangements",
    visaYear: 2022,
    story:
      "Even the international cricketer Dimuth Karunaratne chooses our services. A few clicks with our prestigious client, international cricket star Dimuth Karunaratne, after our second consecutive consultation regarding his travel arrangements for the UK. We are proud to support such remarkable athletes in their international journeys.",
    photos: ["/images/old-site/dimuth-1.jpg", "/images/old-site/dimuth-2.jpg", "/images/old-site/dimuth-3.jpg"],
  },
  {
    name: "Mr. Lawrence Alexis Goldberg",
    knownAs: "Director, Hansa Ceylon Coffee (Pvt) Ltd",
    country: "Sri Lanka",
    visaType: "Air tickets & travel arrangements",
    visaYear: 2022,
    story:
      "Another successful approach by GAZELLEKEY TRAVELS in handling air tickets and travel arrangements for Mr. Lawrence Alexis Goldberg, Director of Hansa Ceylon Coffee Pvt Ltd. Visited Ragala Silver Kandy Bungalow - thank you for inviting me and my family.",
    photos: ["/images/old-site/goldberg-1.jpg", "/images/old-site/goldberg-2.jpg", "/images/old-site/goldberg-3.jpg"],
  },
];

// ── "Complement / Recommendations" (as written on the old site) ──
const TESTIMONIALS: { name: string; text: string; photo?: string }[] = [
  { name: "Damith Rathnayake", text: "Nipun and Sachithra are friendly, in providing professional service when it matters most. They did a great job, in getting down my daughter from Canada during recent lockdown. (Buying tickets at the best price to taking necessary approvals) I have no hesitation in recommending their professional and friendly service. Keep it up !!!!!!!" },
  { name: "Pree Jeewandara", text: "I stumbled upon Gazelle Key Travels almost by accident but I could not be more thankful that I did! Gazelle has delivered what their competitors couldn't. The level of care and attention to detail is second to none. Nipun and team have done everything in their power to assist me with my travels and I could not be more pleased with what they have achieved. Thank you!" },
  { name: "Tuân Nguyễn", text: "Trusted company!" },
  { name: "Sashika Thiraj Munasinghe", photo: "/images/old-site/review-sashika-thiraj-munasinghe.png", text: "Sachithra & Nipun is a great combination to get visa consultation and travel arrangements done their dedication and follow and documentation to success our UK student vs dependent visas done was valuable i recommend them for any person who needs assistance." },
  { name: "Udani Chandrasiri Munasinghe", text: "I highly recommend GAZELLE KEY TRAVELS for anyone hoping to go to the UK for higher education. I am truly greatful to my education counselors Sachithra & Nipun who guided to me and to my husband(dependent visa) throughout the process. Sachithra & Nipun were always there to help to us and guide us A to Z. They replied to our msg and calls every 24 hours. Their instructions were very clear and very very friendly. I highly recommend them for any person who needs assistance to achieve your 🇬🇧 Dream for student and dependent visa and also travel arrangements as well.Thank you very much for everything 🙏❤️" },
  { name: "Hayanthi Fernando", text: "Mr. Nipun and Mr. Sachithra, we were given an excellent service by them.. Highly recommend them to anyone who is hope to do thier dependant visa. Really appreciate their costumer friendly service.. Thank you Mr. Nipun and Mr. Sachithra." },
  { name: "Ruchira Hettiarachchi", text: "you can keep full trust on them to do the complete documentation , consultation n handling with reliable updates n service. It made our travel to Australia very easy n quick thanks to Gazelle Key travells. All the best !!" },
  { name: "Buddini Hansika", text: "Thank you Gazelle key travels for making our trip so comfortable. Everything was well organized and provided guidance although it was 3 months trip we did not face any difficulties.\nThere were nothing to complain about.\nYou guys were amazingly supportive. I will recommend anyone your service.\nSpecial thanks to Sachithra aiya, our agent.\nHe has taken all the responsibilities and helped us. He did everything he could to let us enjoy our journey.\nGazelle key travels had provided an amazing after service and Appreciate your prompt response and quality of service." },
  { name: "Senesh Palliyaguru", text: "I recommend their service Everyone, 100% reliable, best travel agent in the world" },
  { name: "Vũ Mạnh Tùng", text: "Good services, i recommend this company." },
  { name: "Niresh Dharmawardane", photo: "/images/old-site/review-niresh-dharmawardane.png", text: "My student visa got refused recently so I consulted Nipun and his friend Sachithra who provides professional visa services. He helped me create a new application from scratch by visiting us several times in person during lockdown by figuring out how best to do the application documentation. The process was tougher than normal due to it being an online submission but Nipun and Sachithra handled it very well. I highly recommend them if you are applying for any visa especially if it requires careful documentation.\nThanks for the support!" },
  { name: "Ngọc Hân", photo: "/images/old-site/review-ngoc-han.png", text: "Good services. I Would Highly Recommend This Company To Everyone🥰" },
  { name: "Hồng Ngọc Nguyễn", photo: "/images/old-site/review-hong-ngoc-nguyen.png", text: "I recommend their service Everyone, 100% reliable, best travel agent in the world" },
  { name: "Avin Seneviratne", text: "They helped me with all my Visa documentation and it really helped me to understand what needed to be done and painted a full picture of the whole process. I recommend them to anyone who is applying for visa in the US or Canada!!!!" },
  { name: "Roshan Senaka", photo: "/images/old-site/review-roshan-senaka.png", text: "Nipun and Sachithra was contacted by me to get done my dependent visa to UK to travel with my spouse for her higher education. Very pleasant service and had a nice first impression. Also when i and my spouse met him for the first time we didn't have a clear idea and documentation on our UK visas. Though we went there to get consultation for my UK DEPENDENT VISA Nipun & Sachithra paid attention on both visas and assisted us. They guided us properly the service was tremendous. And he followed us and was in touch from the beginning to the very end. Speciality in them is that they have answers and options for any circumstances we face in visa processing. I and my spouse got our UK visas together within a very short period of processing time within the embassy of UK.\nI gave them to do air ticketing for us after visa. The ticketing service was nice and all requirements fulfilled. Recommend for any traveler or a visa seeker to UK to get the constitution from Nipun and Sachithra!!!" },
  { name: "Vajira Dias", text: "Gazelle Key Travels gave us precise information and guided us all the way to get down our son from Australia during the pandemic .\nTheir service is efficient and reliable . I do not hesitate to recommend this company to anyone looking for a good travel agent in Sri Lanka ." },
  { name: "Mohamed Amrin", text: "Very professional! Was able to pull off the humongous task of arranging the dependent visas which included a infant to uk. 200% reliable and highly recommended" },
  { name: "Pabodha Ranawaka", text: "In these trying times, it is difficult to find a good travel agency with a service that you can trust completely. With Gazelle Key Travels you can get everything you would expect from a top level travel agency.\nI was more than impressed with the service I received. In a time of need, I sincerely appreciate the effort, care, attention to detail, responsiveness and adaptability throughout the entire process." },
  { name: "Dilini Anthony", text: "I found Sachitra and Nipun to be extremely professional and going above and beyond to ensure my journey was a good one. They have definitely earned my trust with the way they handle their clients and their wellbeing.. I wish you all the best in these tough times!" },
  { name: "Nadeetha Hettiarachchi", photo: "/images/old-site/review-nadeetha-hettiarachchi.jpg", text: "Nipun and Sachithra of Gazelle Key Travels assisted me in my dependent visa application to UK. They even assisted in my wife's student visa application even though it was not their responsibility. They were highly responsible from day one and kept track of everything even better than us. They ensured our applications were perfect without any loopholes. I highly recommend them for a successful visa." },
];

// ── gallery: the director's business visit to Cambodia (2023) ──
const CAMBODIA_CAPTION =
  "Director of Gazelle Key Travels Thamara Perera visits Cambodia on business and tourism, for further discussion to promote Cambodia to Sri Lankan travellers.";
const CAMBODIA_PHOTOS = [1, 2, 3, 4, 5, 6].map((number) => `/images/old-site/cambodia-${number}.jpg`);

// ── team members not yet on the new website ──
const TEAM = [
  {
    name: "Nipun Jayasinghe",
    position: "Consultant",
    bio: "IATA-UFTAA Foundation Diploma, IATA-UFTAA Management Diploma, Diploma in Airline Ticketing GDS & Airport Operation.",
    photo: "/images/old-site/team-nipun.jpg",
  },
  { name: "G.W. Manjula", position: "Account Advisor", bio: "MAAT / CBA.", photo: "/images/old-site/team-manjula.jpg" },
];

async function main() {
  let stories = 0;
  for (const [index, story] of STORIES.entries()) {
    if (await prisma.successStory.findFirst({ where: { name: story.name } })) continue;
    await prisma.successStory.create({
      data: {
        ...story,
        consent: true,
        featured: true,
        permissionNote: PERMISSION,
        status: PublishStatus.PUBLISHED,
        // newest first on the website: keep this order (cricketers first)
        publishedAt: new Date(Date.now() - index * 60_000),
      },
    });
    stories++;
  }

  // as 5-star reviews added by staff (name, photo and source shown);
  // dated 2022 in the old website's order (the first is the newest)
  let testimonials = 0;
  for (const [index, item] of TESTIMONIALS.entries()) {
    if (await prisma.review.findFirst({ where: { authorName: item.name, userId: null } })) continue;
    await prisma.review.create({
      data: {
        rating: 5,
        body: item.text,
        authorName: item.name,
        authorPhoto: item.photo ?? null,
        source: OLD_SITE,
        createdAt: new Date(Date.UTC(2022, 5, 30, 12) - (index + 1) * 10 * 3_600_000),
      },
    });
    testimonials++;
  }

  let team = 0;
  for (const person of TEAM) {
    if (await prisma.teamMember.findFirst({ where: { name: person.name } })) continue;
    await prisma.teamMember.create({ data: { ...person, roles: [LeadershipRole.TEAM], sortOrder: 300 } });
    team++;
  }

  let photos = 0;
  for (const imageUrl of CAMBODIA_PHOTOS) {
    if (await prisma.galleryPhoto.findFirst({ where: { imageUrl } })) continue;
    await prisma.galleryPhoto.create({
      data: {
        title: "Director's business visit to Cambodia",
        caption: CAMBODIA_CAPTION,
        country: "Cambodia",
        takenAt: new Date("2023-01-01T00:00:00Z"),
        takenYearOnly: true,
        imageUrl,
        sortOrder: 0,
        status: PublishStatus.PUBLISHED,
      },
    });
    photos++;
  }

  console.log(`Old website content: ${stories} well-known clients, ${testimonials} recommendations (as reviews), ${team} team members, ${photos} gallery photos added.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
