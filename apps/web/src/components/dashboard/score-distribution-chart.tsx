'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export interface ScoreBucketDatum {
  bucket: string;
  min: number;
  max: number;
  count: number;
}

interface ScoreDistributionChartProps {
  data: ScoreBucketDatum[];
  isLoading?: boolean;
}

interface TooltipPayloadItem {
  payload?: ScoreBucketDatum;
}

function CustomScoreTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
}) {
  const item = payload?.[0]?.payload;
  if (!active || !item) {
    return null;
  }

  return (
    <div className="rounded-xl border border-white/10 bg-[#2a2d2b] px-3.5 py-2.5 text-xs shadow-xl">
      <div className="font-semibold text-white">Score {item.bucket}</div>
      <div className="mt-1 flex items-center justify-between gap-4 text-[#cbd0cd]">
        <span>Leads</span>
        <span className="font-semibold tabular-nums text-primary">
          {item.count.toLocaleString()}
        </span>
      </div>
    </div>
  );
}

export function ScoreDistributionChart({
  data,
  isLoading = false,
}: ScoreDistributionChartProps) {
  const totalInBuckets = data.reduce((sum, item) => sum + item.count, 0);

  return (
    <Card className="h-full">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <CardTitle>Score Distribution</CardTitle>
        <Badge variant="secondary">0–100 Scale</Badge>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-64 w-full animate-pulse rounded-xl bg-[#151716]" />
        ) : totalInBuckets === 0 ? (
          <div className="flex h-64 items-center justify-center rounded-xl border border-white/[0.04] bg-[#151716] text-xs text-muted-foreground">
            No scored leads available yet. Run discovery to generate score
            buckets.
          </div>
        ) : (
          <div className="h-64 w-full min-w-0 rounded-xl border border-white/[0.04] bg-[#151716] px-2 pb-2 pt-4">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={data}
                margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="rgba(255,255,255,0.08)"
                />
                <XAxis
                  dataKey="bucket"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#949996', fontSize: 12 }}
                />
                <YAxis
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#949996', fontSize: 12 }}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                  content={<CustomScoreTooltip />}
                />
                <Bar dataKey="count" radius={[8, 8, 0, 0]} maxBarSize={48}>
                  {data.map(entry => {
                    const isHighPotential = entry.min >= 75;
                    return (
                      <Cell
                        key={entry.bucket}
                        fill={isHighPotential ? '#B8F22E' : '#3F4341'}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
