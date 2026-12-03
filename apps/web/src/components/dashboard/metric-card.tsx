import { Info } from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export interface MetricCardProps {
  title: string;
  value: string | number;
  badgeText?: string;
  badgeVariant?: BadgeProps['variant'];
  tooltip?: string;
  isLoading?: boolean;
}

export function MetricCard({
  title,
  value,
  badgeText,
  badgeVariant = 'secondary',
  tooltip,
  isLoading = false,
}: MetricCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="text-sm font-medium text-[#d4d8d5]">
          {title}
        </CardTitle>
        {tooltip ? (
          <span title={tooltip} className="cursor-help text-muted-foreground">
            <Info className="h-3.5 w-3.5" aria-label={tooltip} />
          </span>
        ) : (
          <Info className="h-3.5 w-3.5 text-muted-foreground" />
        )}
      </CardHeader>
      <CardContent className="flex flex-wrap items-baseline gap-2.5">
        {isLoading ? (
          <div className="h-8 w-28 animate-pulse rounded-lg bg-surface-elevated" />
        ) : (
          <>
            <span className="text-[26px] font-semibold tabular-nums tracking-tight text-white">
              {typeof value === 'number' ? value.toLocaleString() : value}
            </span>
            {badgeText ? (
              <Badge variant={badgeVariant}>{badgeText}</Badge>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
