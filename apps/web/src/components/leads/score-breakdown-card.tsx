import type { LeadScoreDto } from '@dokanmela/shared';
import { Gauge } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface ScoreBreakdownCardProps {
  totalScore: number;
  scoreBreakdown?: LeadScoreDto | null;
}

interface ScoreCriterion {
  label: string;
  rule: string;
  points: number;
  max: number;
}

export function ScoreBreakdownCard({
  totalScore,
  scoreBreakdown,
}: ScoreBreakdownCardProps) {
  const clampedScore = Math.max(0, Math.min(100, totalScore));
  const isHighPotential = clampedScore >= 75;

  const criteria: ScoreCriterion[] = scoreBreakdown
    ? [
        {
          label: 'Active Facebook Presence',
          rule: 'Verified canonical business page',
          points: scoreBreakdown.activeFacebookScore,
          max: 20,
        },
        {
          label: 'No Independent Website',
          rule: '30 pts if NO_WEBSITE_FOUND, 10 pts if UNKNOWN',
          points: scoreBreakdown.noWebsiteScore,
          max: 30,
        },
        {
          label: 'Public Business Phone',
          rule: 'Valid +880 E.164 phone contact',
          points: scoreBreakdown.phoneAvailableScore,
          max: 15,
        },
        {
          label: 'Public Business Email',
          rule: 'Valid public business email',
          points: scoreBreakdown.emailAvailableScore,
          max: 15,
        },
        {
          label: 'Product Retail Activity',
          rule: 'Verified product showcase evidence',
          points: scoreBreakdown.productActivityScore,
          max: 10,
        },
        {
          label: 'Online Ordering Evidence',
          rule: 'Inbox/delivery ordering evidence snippet',
          points: scoreBreakdown.onlineOrderingScore,
          max: 10,
        },
      ]
    : [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-primary" />
          <CardTitle>Deterministic Fit Score</CardTitle>
        </div>
        <Badge variant={isHighPotential ? 'success' : 'secondary'}>
          {isHighPotential ? 'High Potential' : 'Standard Fit'}
        </Badge>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Overall Score Meter */}
        <div className="rounded-xl border border-white/[0.06] bg-[#151716] p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-muted-foreground">
              Total Lead Score
            </span>
            <div className="flex items-baseline gap-1">
              <span
                className={cn(
                  'text-3xl font-bold tabular-nums tracking-tight',
                  isHighPotential ? 'text-primary' : 'text-white'
                )}
              >
                {clampedScore}
              </span>
              <span className="text-xs text-muted-foreground">/ 100</span>
            </div>
          </div>

          <div
            role="progressbar"
            aria-valuenow={clampedScore}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Total deterministic lead score"
            className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-surface-elevated"
          >
            <div
              style={{ width: `${clampedScore}%` }}
              className={cn(
                'h-full rounded-full transition-all duration-300',
                isHighPotential
                  ? 'bg-primary'
                  : clampedScore >= 50
                    ? 'bg-[#f59e0b]'
                    : 'bg-[#64748b]'
              )}
            />
          </div>
        </div>

        {/* Criterion Breakdown */}
        {!scoreBreakdown ? (
          <div className="rounded-xl border border-white/[0.05] bg-[#151716] px-3.5 py-4 text-center text-xs text-muted-foreground">
            Detailed score breakdown will populate after verification and
            qualification complete.
          </div>
        ) : (
          <div className="space-y-3">
            {criteria.map(item => {
              const pct =
                item.max > 0
                  ? Math.min(100, (item.points / item.max) * 100)
                  : 0;

              return (
                <div key={item.label} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-medium text-[#e4e7e5]">
                        {item.label}
                      </span>
                      <p className="text-[11px] text-muted-foreground">
                        {item.rule}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 font-semibold tabular-nums',
                        item.points > 0
                          ? 'text-primary'
                          : 'text-muted-foreground'
                      )}
                    >
                      {item.points} / {item.max}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated">
                    <div
                      style={{ width: `${pct}%` }}
                      className={cn(
                        'h-full rounded-full transition-all',
                        item.points > 0 ? 'bg-primary' : 'bg-transparent'
                      )}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
