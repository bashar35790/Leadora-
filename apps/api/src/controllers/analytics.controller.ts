import { Request, Response, NextFunction } from 'express';
import { prisma } from '@dokanmela/db';
import {
  ContactType,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/shared';

const SCORE_BUCKETS = [
  { bucket: '0-24', min: 0, max: 24 },
  { bucket: '25-49', min: 25, max: 49 },
  { bucket: '50-74', min: 50, max: 74 },
  { bucket: '75-100', min: 75, max: 100 },
] as const;

const HIGH_POTENTIAL_SCORE = 75;

export async function getAnalyticsOverview(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const [scores, noWebsiteLeads, verifiedPhones, categoryGroups] =
      await Promise.all([
        prisma.lead.findMany({ select: { totalScore: true } }),
        prisma.lead.count({
          where: { websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND },
        }),
        prisma.leadContact.count({
          where: {
            type: ContactType.PHONE,
            verificationStatus: VerificationStatus.VERIFIED,
          },
        }),
        prisma.lead.groupBy({
          by: ['category'],
          _count: { _all: true },
        }),
      ]);

    const totalLeads = scores.length;
    const highPotentialLeads = scores.filter(
      lead => lead.totalScore >= HIGH_POTENTIAL_SCORE
    ).length;

    const scoreDistribution = SCORE_BUCKETS.map(bucket => ({
      ...bucket,
      count: scores.filter(
        lead => lead.totalScore >= bucket.min && lead.totalScore <= bucket.max
      ).length,
    }));

    const categoryBreakdown = categoryGroups
      .map(group => ({
        category: group.category,
        count: group._count._all,
      }))
      .sort(
        (a, b) => b.count - a.count || a.category.localeCompare(b.category)
      );

    res.status(200).json({
      success: true,
      data: {
        totalLeads,
        noWebsiteLeads,
        verifiedPhones,
        highPotentialLeads,
        highPotentialThreshold: HIGH_POTENTIAL_SCORE,
        scoreDistribution,
        categoryBreakdown,
      },
    });
  } catch (error) {
    next(error);
  }
}
