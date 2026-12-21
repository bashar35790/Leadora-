import fs from 'node:fs';
import path from 'node:path';
import {
  Role,
  LeadStatus,
  WebsiteStatus,
  VerificationStatus,
  ContactType,
} from '@dokanmela/shared';
import { normalizeBusinessName, normalizeBdPhone } from '@dokanmela/shared';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/index.js';

export async function runSeed(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@dokanmela.local';
  const adminPassword =
    process.env.SEED_ADMIN_PASSWORD || 'change-me-in-production';

  // 1. Production Security Guard
  if (nodeEnv === 'production' && adminPassword === 'change-me-in-production') {
    throw new Error(
      'CRITICAL SECURITY ERROR: Cannot seed default admin password in production environment. Please set a strong SEED_ADMIN_PASSWORD.'
    );
  }

  console.log('--- Starting DokanMela Lead Finder Database Seed ---');
  console.log(`Environment: ${nodeEnv}`);
  console.log(`Seeding Admin: ${adminEmail}`);

  // 2. Upsert Default Administrator Account
  const passwordHash = await bcrypt.hash(adminPassword, 10);
  const adminUser = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      role: Role.ADMIN,
      name: 'DokanMela Administrator',
    },
    create: {
      email: adminEmail,
      name: 'DokanMela Administrator',
      passwordHash,
      role: Role.ADMIN,
    },
  });
  console.log(`✔ Admin user ready: ${adminUser.email} (ID: ${adminUser.id})`);

  // 3. Seed Default Application Settings
  await prisma.appSetting.upsert({
    where: { key: 'outreachLanguage' },
    update: { value: 'bn', updatedById: adminUser.id },
    create: { key: 'outreachLanguage', value: 'bn', updatedById: adminUser.id },
  });

  await prisma.appSetting.upsert({
    where: { key: 'sheetsConfig' },
    update: {
      value: { spreadsheetId: '', defaultSheetName: 'Leads' },
      updatedById: adminUser.id,
    },
    create: {
      key: 'sheetsConfig',
      value: { spreadsheetId: '', defaultSheetName: 'Leads' },
      updatedById: adminUser.id,
    },
  });
  console.log('✔ Default application settings initialized.');

  // 4. Seed 5 Realistic Bangladeshi Merchant Leads
  const mockLeadsData = [
    {
      businessName: 'আড়ং বুটিক ও হ্যান্ডিক্রাফটস',
      category: 'Clothing & Boutique',
      city: 'Dhaka',
      location: 'Dhanmondi, Dhaka, Bangladesh',
      address: 'House 42, Road 27, Dhanmondi, Dhaka 1209',
      status: LeadStatus.NEW,
      facebookUrl: 'https://facebook.com/aarongbd',
      facebookPageId: '100234567890123',
      hasActiveFacebook: true,
      websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
      websiteCheckedAt: new Date(),
      phone: '01711001122',
      email: 'sales@aarong-crafts.local',
      score: {
        activeFacebookScore: 20,
        noWebsiteScore: 30,
        phoneAvailableScore: 15,
        emailAvailableScore: 15,
        productActivityScore: 10,
        onlineOrderingScore: 10,
        totalScore: 100,
      },
      ai: {
        businessSummary:
          'Traditional and contemporary Bangladeshi boutique showcasing handcrafted sarees, kurtis, and home décor with an active Facebook customer base.',
        identifiedProducts: [
          'Jamdani Saree',
          'Silk Kurti',
          'Handmade Jewellery',
          'Clay Home Décor',
        ],
        hasProductShowcase: true,
        productEvidenceSnippet:
          'Weekly live Facebook sessions showcasing new Eid collection with direct inbox ordering.',
        productEvidenceUrl: 'https://facebook.com/aarongbd/posts/101',
        hasOnlineOrdering: true,
        orderingEvidenceSnippet:
          'Orders accepted via Facebook inbox message and bKash merchant payment.',
        orderingEvidenceUrl: 'https://facebook.com/aarongbd/about',
        dokanMelaFitPitch:
          'High volume of Facebook inbox orders causes lost sales and manual order tracking chaos during festival seasons. DokanMela provides an instant branded storefront with local bKash/Nagad checkout.',
        recommendedOutreach:
          'ইনবক্সে অর্ডার সামলাতে হিমশিম খাচ্ছেন? আপনার বুটিকের জন্য নিজস্ব ব্র্যান্ডেড ই-কমার্স ওয়েবসাইট চালু করুন মাত্র ১০ মিনিটে।',
        outreachLanguage: 'bn',
      },
    },
    {
      businessName: 'মায়া কসমেটিকস ও বিউটি কেয়ার',
      category: 'Cosmetics & Skincare',
      city: 'Chattogram',
      location: 'GEC Circle, Chattogram, Bangladesh',
      address: 'Central Plaza, 2nd Floor, GEC Circle, Chattogram',
      status: LeadStatus.REVIEWED,
      facebookUrl: 'https://facebook.com/mayacosmetics.ctg',
      facebookPageId: '100567890123456',
      hasActiveFacebook: true,
      websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
      websiteCheckedAt: new Date(),
      phone: '01819887766',
      email: 'maya.skincare.ctg@gmail.com',
      score: {
        activeFacebookScore: 20,
        noWebsiteScore: 30,
        phoneAvailableScore: 15,
        emailAvailableScore: 15,
        productActivityScore: 10,
        onlineOrderingScore: 0,
        totalScore: 90,
      },
      ai: {
        businessSummary:
          'Imported Korean and herbal skincare retailer operating a bustling retail shop in Chattogram and promoting heavily through Facebook video tutorials.',
        identifiedProducts: [
          'Korean Sunscreen',
          'Snail Mucin Serum',
          'Whitening Cream',
        ],
        hasProductShowcase: true,
        productEvidenceSnippet:
          'Regular photo uploads of authentic Korean skincare packages with price inquiries in comments.',
        productEvidenceUrl: 'https://facebook.com/mayacosmetics.ctg/photos',
        hasOnlineOrdering: false,
        orderingEvidenceSnippet: null,
        orderingEvidenceUrl: null,
        dokanMelaFitPitch:
          'Skincare shoppers demand product authenticity and ingredients lists. A dedicated DokanMela store establishes consumer trust over casual Facebook pages.',
        recommendedOutreach:
          'কসমেটিকসের অথেন্টিসিটি বাড়াতে এবং দ্রুত ডেলিভারি নিশ্চিত করতে আপনার স্কিনকেয়ার শপের জন্য চালু করুন নিজস্ব ওয়েবসাইট।',
        outreachLanguage: 'bn',
      },
    },
    {
      businessName: 'পাখির বাসা গিফট কর্নার',
      category: 'Gifts & Souvenirs',
      city: 'Sylhet',
      location: 'Zindabazar, Sylhet, Bangladesh',
      address: 'City Center Mall, Zindabazar, Sylhet',
      status: LeadStatus.NEW,
      facebookUrl: 'https://facebook.com/pakhirbasa.sylhet',
      facebookPageId: '100890123456789',
      hasActiveFacebook: true,
      websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
      websiteCheckedAt: new Date(),
      phone: '01912445566',
      email: null,
      score: {
        activeFacebookScore: 20,
        noWebsiteScore: 30,
        phoneAvailableScore: 15,
        emailAvailableScore: 0,
        productActivityScore: 10,
        onlineOrderingScore: 0,
        totalScore: 75,
      },
      ai: {
        businessSummary:
          'Customized birthday gifts, acrylic customized frames, and Sylheti souvenirs sold primarily to diaspora families sending gifts to Sylhet.',
        identifiedProducts: [
          'Custom Acrylic Photo Frames',
          'Handmade Chocolate Baskets',
          'Sylhet Tea Gift Boxes',
        ],
        hasProductShowcase: true,
        productEvidenceSnippet:
          'Daily customer review photos and customized gifts showcased in Facebook albums.',
        productEvidenceUrl: 'https://facebook.com/pakhirbasa.sylhet/reviews',
        hasOnlineOrdering: false,
        orderingEvidenceSnippet: null,
        orderingEvidenceUrl: null,
        dokanMelaFitPitch:
          'Expatriates ordering gifts for families in Sylhet need seamless international card and mobile wallet checkout, which DokanMela provides out of the box.',
        recommendedOutreach:
          'প্রবাসী ক্রেতাদের কাছ থেকে সরাসরি উপহারের অর্ডার নিতে চান? সহজে তৈরি করুন আপনার গিফট শপ ওয়েবসাইট।',
        outreachLanguage: 'bn',
      },
    },
    {
      businessName: 'রয়েল ফুটওয়্যার অ্যান্ড লেদার',
      category: 'Shoes & Footwear',
      city: 'Dhaka',
      location: 'Elephant Road, Dhaka, Bangladesh',
      address: 'Shop 14, Royal Plaza, Elephant Road, Dhaka',
      status: LeadStatus.CONTACTED,
      facebookUrl: 'https://facebook.com/royalfootwear.bd',
      facebookPageId: '100345678901234',
      hasActiveFacebook: true,
      websiteStatus: WebsiteStatus.UNKNOWN,
      websiteCheckedAt: new Date(),
      phone: '01611332211',
      email: 'contact@royalfootwear.local',
      score: {
        activeFacebookScore: 20,
        noWebsiteScore: 10, // UNKNOWN awards 10 points
        phoneAvailableScore: 15,
        emailAvailableScore: 15,
        productActivityScore: 10,
        onlineOrderingScore: 0,
        totalScore: 70,
      },
      ai: {
        businessSummary:
          'Local genuine leather shoe manufacturer and retailer offering formal men shoes, sandals, and belts with nationwide cash-on-delivery.',
        identifiedProducts: [
          'Leather Loafers',
          'Formal Oxford Shoes',
          'Pure Leather Belts',
        ],
        hasProductShowcase: true,
        productEvidenceSnippet:
          'Video reviews showcasing sole flexibility and leather grain with size chart in description.',
        productEvidenceUrl: 'https://facebook.com/royalfootwear.bd/videos',
        hasOnlineOrdering: false,
        orderingEvidenceSnippet: null,
        orderingEvidenceUrl: null,
        dokanMelaFitPitch:
          'Footwear requires clear size selectors, return policies, and stock inventory tracking that Facebook comments cannot handle reliably.',
        recommendedOutreach:
          'জুতার সাইজ নির্বাচন ও স্টক ট্র্যাকিং নিয়ে ঝামেলা? ডকানমেলা দিয়ে পেয়ে যান অটোমেটেড ইনভেন্টরি ও সাইজ অপশন সমৃদ্ধ ই-কমার্স স্টোর।',
        outreachLanguage: 'bn',
      },
    },
    {
      businessName: 'স্বপ্ন জুয়েলার্স ও গোল্ড হাউস',
      category: 'Jewelry & Accessories',
      city: 'Rajshahi',
      location: 'Shaheb Bazar, Rajshahi, Bangladesh',
      address: 'Gold Market, Shaheb Bazar, Rajshahi',
      status: LeadStatus.NEW,
      facebookUrl: 'https://facebook.com/swapnojewellers.raj',
      facebookPageId: '100456789012345',
      hasActiveFacebook: true,
      websiteUrl: 'https://swapnojewellers.com.bd',
      normalizedDomain: 'swapnojewellers.com.bd',
      websiteStatus: WebsiteStatus.HAS_WEBSITE,
      websiteCheckedAt: new Date(),
      phone: '01715998877',
      email: null,
      score: {
        activeFacebookScore: 20,
        noWebsiteScore: 0, // HAS_WEBSITE awards 0
        phoneAvailableScore: 15,
        emailAvailableScore: 0,
        productActivityScore: 10,
        onlineOrderingScore: 0,
        totalScore: 45,
      },
      ai: {
        businessSummary:
          'Traditional gold and bridal jewelry house with physical showroom and active Facebook showcase, already operating an informational website.',
        identifiedProducts: [
          '22K Gold Bridal Set',
          'Diamond Nose Pin',
          'Gold Plated Bangle',
        ],
        hasProductShowcase: true,
        productEvidenceSnippet:
          'Regular photo updates of gold ornaments with Hallmark verification markings.',
        productEvidenceUrl: 'https://facebook.com/swapnojewellers.raj/posts/55',
        hasOnlineOrdering: false,
        orderingEvidenceSnippet: null,
        orderingEvidenceUrl: null,
        dokanMelaFitPitch:
          'Merchant already has an informational site, but lacks full e-commerce transactional checkout for ready-to-wear ornaments.',
        recommendedOutreach:
          'Take your existing jewelry brand to the next level with integrated online payment and courier tracking.',
        outreachLanguage: 'en',
      },
    },
  ];

  for (const item of mockLeadsData) {
    const normName = normalizeBusinessName(item.businessName);
    const normPhone = normalizeBdPhone(item.phone);

    // Upsert Lead by unique normalizedPhone or canonical facebookUrl
    const existing = await prisma.lead.findFirst({
      where: {
        createdById: adminUser.id,
        OR: [
          { facebookUrl: item.facebookUrl },
          ...(normPhone ? [{ normalizedPhone: normPhone }] : []),
        ],
      },
    });

    let leadId = existing?.id;

    if (!existing) {
      const created = await prisma.lead.create({
        data: {
          createdById: adminUser.id,
          businessName: item.businessName,
          normalizedName: normName,
          category: item.category,
          city: item.city,
          location: item.location,
          address: item.address,
          status: item.status,
          facebookUrl: item.facebookUrl,
          facebookPageId: item.facebookPageId,
          hasActiveFacebook: item.hasActiveFacebook,
          websiteUrl: item.websiteUrl || null,
          normalizedDomain: item.normalizedDomain || null,
          websiteStatus: item.websiteStatus,
          websiteCheckedAt: item.websiteCheckedAt,
          normalizedPhone: normPhone,
          totalScore: item.score.totalScore,
        },
      });
      leadId = created.id;
      console.log(
        `✔ Created Lead: ${item.businessName} (Score: ${item.score.totalScore})`
      );
    } else {
      console.log(`↺ Lead already exists: ${item.businessName}`);
    }

    if (leadId) {
      // Upsert Score Breakdown
      await prisma.leadScore.upsert({
        where: { leadId },
        update: { ...item.score },
        create: { leadId, ...item.score },
      });

      // Upsert AI Qualification
      await prisma.aiQualification.upsert({
        where: { leadId },
        update: { ...item.ai },
        create: { leadId, ...item.ai },
      });

      // Add verified phone contact
      if (normPhone) {
        await prisma.leadContact.upsert({
          where: {
            leadId_type_value: {
              leadId,
              type: ContactType.PHONE,
              value: normPhone,
            },
          },
          update: { verificationStatus: VerificationStatus.VERIFIED },
          create: {
            leadId,
            type: ContactType.PHONE,
            value: normPhone,
            verificationStatus: VerificationStatus.VERIFIED,
            sourceUrl: item.facebookUrl,
          },
        });
      }

      // Add email contact if present
      if (item.email) {
        await prisma.leadContact.upsert({
          where: {
            leadId_type_value: {
              leadId,
              type: ContactType.EMAIL,
              value: item.email,
            },
          },
          update: { verificationStatus: VerificationStatus.UNVERIFIED },
          create: {
            leadId,
            type: ContactType.EMAIL,
            value: item.email,
            verificationStatus: VerificationStatus.UNVERIFIED,
            sourceUrl: item.facebookUrl,
          },
        });
      }

      // Add Facebook Discovery LeadSource
      const existingSource = await prisma.leadSource.findFirst({
        where: { leadId, provider: 'FACEBOOK_DISCOVERY' },
      });

      if (!existingSource) {
        await prisma.leadSource.create({
          data: {
            leadId,
            provider: 'FACEBOOK_DISCOVERY',
            externalId: item.facebookPageId,
            sourceUrl: item.facebookUrl,
            metadata: { category: item.category, city: item.city },
          },
        });
      }
    }
  }

  console.log('--- Seed Completed Successfully ---');
}

function loadRootEnvForCli(): void {
  const rootEnvPath = path.resolve(process.cwd(), '../../.env');
  if (!fs.existsSync(rootEnvPath)) {
    return;
  }

  for (const rawLine of fs.readFileSync(rootEnvPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    if (!key || process.env[key] !== undefined) {
      continue;
    }

    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

// Execute when invoked directly
if (
  process.argv[1]?.endsWith('seed.ts') ||
  process.argv[1]?.endsWith('seed.js')
) {
  loadRootEnvForCli();
  runSeed()
    .catch((error: unknown) => {
      console.error('Seed execution error:', error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
