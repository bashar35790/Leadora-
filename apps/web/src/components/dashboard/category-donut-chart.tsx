'use client';

import { Info } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export interface CategoryBreakdownDatum {
  category: string;
  count: number;
}

interface CategoryDonutChartProps {
  data: CategoryBreakdownDatum[];
  totalLeads: number;
  isLoading?: boolean;
}

const CHART_COLORS = [
  '#B8F22E',
  '#7C4DFF',
  '#F59E0B',
  '#38BDF8',
  '#4ADE80',
  '#FB7185',
];

function CustomCategoryTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: CategoryBreakdownDatum }>;
}) {
  const item = payload?.[0]?.payload;
  if (!active || !item) {
    return null;
  }

  return (
    <div className="rounded-xl border border-white/10 bg-[#2a2d2b] px-3 py-2 text-xs shadow-xl">
      <div className="font-semibold text-white">{item.category}</div>
      <div className="mt-0.5 tabular-nums text-[#cbd0cd]">
        {item.count.toLocaleString()} leads
      </div>
    </div>
  );
}

export function CategoryDonutChart({
  data,
  totalLeads,
  isLoading = false,
}: CategoryDonutChartProps) {
  return (
    <Card className="flex-1">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <CardTitle>Category Breakdown</CardTitle>
          <span
            title="Distribution of discovered leads across retail categories"
            className="cursor-help text-muted-foreground"
          >
            <Info className="h-3.5 w-3.5" />
          </span>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-40 w-full animate-pulse rounded-xl bg-[#151716]" />
        ) : data.length === 0 ? (
          <div className="flex h-40 items-center justify-center rounded-xl border border-white/[0.04] bg-[#151716] text-xs text-muted-foreground">
            No categories indexed yet.
          </div>
        ) : (
          <div className="flex flex-col items-center gap-5 sm:flex-row">
            <div className="relative h-36 w-36 shrink-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <PieChart>
                  <Pie
                    data={data}
                    dataKey="count"
                    nameKey="category"
                    innerRadius={44}
                    outerRadius={62}
                    paddingAngle={3}
                    stroke="none"
                  >
                    {data.map((entry, idx) => (
                      <Cell
                        key={entry.category}
                        fill={CHART_COLORS[idx % CHART_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip content={<CustomCategoryTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-lg font-semibold tabular-nums text-white">
                  {totalLeads.toLocaleString()}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  Total Leads
                </span>
              </div>
            </div>

            <div className="w-full flex-1 space-y-2.5 text-xs">
              {data.slice(0, 5).map((item, idx) => {
                const pct =
                  totalLeads > 0
                    ? Math.round((item.count / totalLeads) * 100)
                    : 0;
                const color = CHART_COLORS[idx % CHART_COLORS.length];

                return (
                  <div
                    key={item.category}
                    className="flex items-center justify-between gap-3"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-[#d4d8d5]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                      <span className="truncate">{item.category}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {item.count.toLocaleString()} · {pct}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
