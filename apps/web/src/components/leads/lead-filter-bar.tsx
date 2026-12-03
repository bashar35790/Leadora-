'use client';

import { LeadStatus, WebsiteStatus } from '@dokanmela/shared';
import { RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface LeadFiltersState {
  search: string;
  category: string;
  status: LeadStatus | '';
  websiteStatus: WebsiteStatus | '';
  minScore: number | undefined;
  includeUnknown: boolean;
}

export const DEFAULT_LEAD_FILTERS: LeadFiltersState = {
  search: '',
  category: '',
  status: '',
  websiteStatus: '',
  minScore: undefined,
  includeUnknown: false,
};

const CATEGORY_OPTIONS = [
  'Clothing',
  'Cosmetics',
  'Shoes',
  'Boutique',
  'Accessories',
  'Home Decor',
  'Electronics',
  'Food & Bakery',
];

const SCORE_THRESHOLD_OPTIONS = [
  { label: 'Any Score', value: '' },
  { label: 'Score >= 50', value: '50' },
  { label: 'Score >= 75 (High Potential)', value: '75' },
  { label: 'Score >= 85', value: '85' },
];

interface LeadFilterBarProps {
  filters: LeadFiltersState;
  onChange: (patch: Partial<LeadFiltersState>) => void;
  onReset: () => void;
}

const SELECT_CLASS_NAME =
  'h-10 rounded-xl border border-white/10 bg-[#141615] px-3 text-xs text-foreground focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30';

export function LeadFilterBar({
  filters,
  onChange,
  onReset,
}: LeadFilterBarProps) {
  const hasActiveFilters =
    filters.search !== '' ||
    filters.category !== '' ||
    filters.status !== '' ||
    filters.websiteStatus !== '' ||
    filters.minScore !== undefined ||
    filters.includeUnknown;

  return (
    <div className="space-y-3 rounded-2xl border border-white/[0.07] bg-surface-card p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search leads"
            placeholder="Search business name, Bangla name, phone, city, or Facebook..."
            value={filters.search}
            onChange={e => onChange({ search: e.target.value })}
            className="pl-10"
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:flex lg:items-center">
          <select
            aria-label="Filter by category"
            value={filters.category}
            onChange={e => onChange({ category: e.target.value })}
            className={SELECT_CLASS_NAME}
          >
            <option value="">All Categories</option>
            {CATEGORY_OPTIONS.map(cat => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by lead status"
            value={filters.status}
            onChange={e =>
              onChange({ status: e.target.value as LeadStatus | '' })
            }
            className={SELECT_CLASS_NAME}
          >
            <option value="">All Lead Statuses</option>
            {Object.values(LeadStatus).map(status => (
              <option key={status} value={status}>
                {status.replaceAll('_', ' ')}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by website status"
            value={filters.websiteStatus}
            onChange={e =>
              onChange({ websiteStatus: e.target.value as WebsiteStatus | '' })
            }
            className={SELECT_CLASS_NAME}
          >
            <option value="">All Website Statuses</option>
            <option value={WebsiteStatus.NO_WEBSITE_FOUND}>
              No Website Found
            </option>
            <option value={WebsiteStatus.UNKNOWN}>Unknown Website</option>
            <option value={WebsiteStatus.HAS_WEBSITE}>Has Website</option>
          </select>

          <select
            aria-label="Filter by minimum score"
            value={
              filters.minScore === undefined ? '' : String(filters.minScore)
            }
            onChange={e =>
              onChange({
                minScore: e.target.value ? Number(e.target.value) : undefined,
              })
            }
            className={SELECT_CLASS_NAME}
          >
            {SCORE_THRESHOLD_OPTIONS.map(option => (
              <option key={option.label} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#d4d8d5]">
            <input
              type="checkbox"
              checked={filters.includeUnknown}
              onChange={e => onChange({ includeUnknown: e.target.checked })}
              className="h-4 w-4 rounded border-white/20 bg-[#141615] accent-[#b8f22e]"
            />
            <span>Include UNKNOWN website status</span>
          </label>

          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <SlidersHorizontal className="h-3 w-3" />
            <span>
              No Website Found = no independent site discovered through
              configured sources
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={filters.minScore === 75 ? 'default' : 'secondary'}
            size="sm"
            onClick={() =>
              onChange({
                minScore: filters.minScore === 75 ? undefined : 75,
              })
            }
          >
            Score &gt;= 75
          </Button>

          {hasActiveFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onReset}
              className="gap-1.5"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
