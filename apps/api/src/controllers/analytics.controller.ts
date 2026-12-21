import { Request, Response, NextFunction } from 'express';
import { prisma } from '@dokanmela/db';
import {
  ContactType,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/shared';
import {
  cacheService,
  CACHE_KEYS,
  CACHE_TTL,
  type CachedAnalyticsOverview,
} from '@dokanmela/core';
import { AppError } from '../middleware/errorHandler.js';

const SCORE_BUCKETS = [
  { bucket: '0-24', min: 0, max: 24 },
  { bucket: '25-49', min: 25, max: 49 },
  { bucket: '50-74', min: 50, max: 74 },
  { bucket: '75-100', min: 75, max: 100 },
] as const;

const HIGH_POTENTIAL_SCORE = 75;

async function computeAnalyticsOverview(
  userId: string
): Promise<CachedAnalyticsOverview> {
  const [scores, noWebsiteLeads, verifiedPhones, categoryGroups] =
    await Promise.all([
      prisma.lead.findMany({
        where: { createdById: userId },
        select: { totalScore: true },
      }),
      prisma.lead.count({
        where: {
          createdById: userId,
          websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
        },
      }),
      prisma.leadContact.count({
        where: {
          type: ContactType.PHONE,
          verificationStatus: VerificationStatus.VERIFIED,
          lead: { createdById: userId },
        },
      }),
      prisma.lead.groupBy({
        by: ['category'],
        where: { createdById: userId },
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
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));

  return {
    totalLeads,
    noWebsiteCount: noWebsiteLeads,
    verifiedPhoneCount: verifiedPhones,
    highPotentialCount: highPotentialLeads,
    scoreDistribution: Object.fromEntries(
      scoreDistribution.map(b => [b.bucket, b.count])
    ),
    categoryBreakdown: Object.fromEntries(
      categoryBreakdown.map(c => [c.category, c.count])
    ),
    generatedAt: new Date().toISOString(),
  };
}

export async function getAnalyticsOverview(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const refresh = req.query.refresh === 'true';
    const cacheKey = CACHE_KEYS.analyticsOverview(userId);

    if (!refresh) {
      const cached = await cacheService.get<CachedAnalyticsOverview>(cacheKey);
      if (cached) {
        res.status(200).json({
          success: true,
          data: {
            totalLeads: cached.totalLeads,
            noWebsiteLeads: cached.noWebsiteCount,
            verifiedPhones: cached.verifiedPhoneCount,
            highPotentialLeads: cached.highPotentialCount,
            highPotentialThreshold: HIGH_POTENTIAL_SCORE,
            scoreDistribution: Object.entries(cached.scoreDistribution).map(
              ([bucket, count]) => ({
                bucket,
                count,
              })
            ),
            categoryBreakdown: Object.entries(cached.categoryBreakdown).map(
              ([category, count]) => ({
                category,
                count,
              })
            ),
          },
        });
        return;
      }
    }

    const overview = await computeAnalyticsOverview(userId);
    await cacheService.set(cacheKey, overview, CACHE_TTL.ANALYTICS_OVERVIEW);

    res.status(200).json({
      success: true,
      data: {
        totalLeads: overview.totalLeads,
        noWebsiteLeads: overview.noWebsiteCount,
        verifiedPhones: overview.verifiedPhoneCount,
        highPotentialLeads: overview.highPotentialCount,
        highPotentialThreshold: HIGH_POTENTIAL_SCORE,
        scoreDistribution: Object.entries(overview.scoreDistribution).map(
          ([bucket, count]) => ({
            bucket,
            count,
          })
        ),
        categoryBreakdown: Object.entries(overview.categoryBreakdown).map(
          ([category, count]) => ({
            category,
            count,
          })
        ),
      },
    });
  } catch (error) {
    next(error);
  }
}
