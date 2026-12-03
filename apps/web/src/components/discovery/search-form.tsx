'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  createSearchJobSchema,
  type CreateSearchJobInput,
  type SearchJobDto,
} from '@dokanmela/shared';
import { useMutation } from '@tanstack/react-query';
import { Compass, Loader2, Plus, Sparkles, X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { apiClient, isApiError } from '@/lib/api-client';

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

const QUICK_CITIES = ['Dhaka', 'Chattogram', 'Sylhet', 'Rajshahi', 'Khulna'];

interface StartDiscoveryResponse {
  job?: SearchJobDto;
  searchJob?: SearchJobDto;
}

interface SearchFormProps {
  onJobCreated: (job: SearchJobDto) => void;
}

type SearchFormValues = z.input<typeof createSearchJobSchema>;

export function SearchForm({ onJobCreated }: SearchFormProps) {
  const [keywordDraft, setKeywordDraft] = useState('');

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<SearchFormValues, unknown, CreateSearchJobInput>({
    resolver: zodResolver(createSearchJobSchema),
    defaultValues: {
      category: 'Clothing',
      location: 'Dhaka',
      keywords: [],
      leadLimit: 50,
      requireFacebook: true,
      requirePhone: false,
      noWebsiteOnly: true,
      includeUnknownWebsite: false,
    },
  });

  const keywords = watch('keywords') ?? [];
  const leadLimit = watch('leadLimit') ?? 50;
  const noWebsiteOnly = watch('noWebsiteOnly');
  const currentLocation = watch('location');

  const launchMutation = useMutation({
    mutationFn: (payload: CreateSearchJobInput) =>
      apiClient.post<
        StartDiscoveryResponse | SearchJobDto,
        CreateSearchJobInput
      >('/discovery/search', payload),
    onSuccess: response => {
      const createdJob =
        'id' in response
          ? response
          : (response.job ?? response.searchJob ?? null);

      if (createdJob) {
        onJobCreated(createdJob);
      }
      toast.success('Discovery job launched');
    },
    onError: error => {
      toast.error(
        isApiError(error)
          ? error.message
          : 'Failed to start discovery search job'
      );
    },
  });

  function addKeywordsFromDraft() {
    const tokens = keywordDraft
      .split(',')
      .map(item => item.trim())
      .filter(Boolean);

    if (tokens.length === 0) {
      return;
    }

    const merged = Array.from(new Set([...keywords, ...tokens]));
    setValue('keywords', merged, { shouldValidate: true });
    setKeywordDraft('');
  }

  function handleKeywordKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addKeywordsFromDraft();
    }
  }

  function removeKeyword(target: string) {
    setValue(
      'keywords',
      keywords.filter(item => item !== target),
      { shouldValidate: true }
    );
  }

  function onSubmit(values: CreateSearchJobInput) {
    const pendingTokens = keywordDraft
      .split(',')
      .map(item => item.trim())
      .filter(Boolean);
    const mergedKeywords = Array.from(
      new Set([...values.keywords, ...pendingTokens])
    );

    if (pendingTokens.length > 0) {
      setValue('keywords', mergedKeywords);
      setKeywordDraft('');
    }

    launchMutation.mutate({
      ...values,
      keywords: mergedKeywords,
    });
  }

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-primary" />
          <CardTitle>Launch Merchant Discovery</CardTitle>
        </div>
        <CardDescription>
          Discover Bangladeshi SMEs across Google Places, Brave Search, and
          Facebook pages, then verify websites and qualify with AI.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form
          onSubmit={handleSubmit(onSubmit)}
          className="space-y-5"
          noValidate
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Category Select */}
            <div className="space-y-1.5">
              <label
                htmlFor="category"
                className="block text-xs font-medium text-[#d4d8d5]"
              >
                Business Category
              </label>
              <select
                id="category"
                aria-invalid={Boolean(errors.category)}
                className="h-10 w-full rounded-xl border border-white/10 bg-[#141615] px-3 text-sm text-foreground focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                {...register('category')}
              >
                {CATEGORY_OPTIONS.map(cat => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              {errors.category ? (
                <p className="text-xs text-[#f87171]">
                  {errors.category.message}
                </p>
              ) : null}
            </div>

            {/* Location Input */}
            <div className="space-y-1.5">
              <label
                htmlFor="location"
                className="block text-xs font-medium text-[#d4d8d5]"
              >
                Target Location / City
              </label>
              <Input
                id="location"
                placeholder="e.g. Dhaka, Dhanmondi, Chattogram"
                aria-invalid={Boolean(errors.location)}
                {...register('location')}
              />
              {errors.location ? (
                <p className="text-xs text-[#f87171]">
                  {errors.location.message}
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {QUICK_CITIES.map(city => (
                    <button
                      key={city}
                      type="button"
                      onClick={() =>
                        setValue('location', city, { shouldValidate: true })
                      }
                      className={
                        currentLocation === city
                          ? 'rounded-md bg-primary/20 px-2 py-0.5 text-[11px] font-medium text-primary'
                          : 'rounded-md bg-surface-elevated px-2 py-0.5 text-[11px] text-muted-foreground hover:text-white'
                      }
                    >
                      {city}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Custom Keywords */}
          <div className="space-y-2">
            <label
              htmlFor="keywords-input"
              className="block text-xs font-medium text-[#d4d8d5]"
            >
              Custom Keywords (Optional)
            </label>
            <div className="flex gap-2">
              <Input
                id="keywords-input"
                value={keywordDraft}
                onChange={e => setKeywordDraft(e.target.value)}
                onKeyDown={handleKeywordKeyDown}
                placeholder="Type keyword (e.g. panjabi, sharee, বুটিক) and press Enter..."
              />
              <Button
                type="button"
                variant="secondary"
                onClick={addKeywordsFromDraft}
              >
                <Plus className="h-4 w-4" />
                Add
              </Button>
            </div>
            {keywords.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {keywords.map(keyword => (
                  <Badge key={keyword} variant="secondary" className="gap-1.5">
                    <span>{keyword}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${keyword}`}
                      onClick={() => removeKeyword(keyword)}
                      className="text-muted-foreground hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>

          {/* Lead Limit Slider */}
          <div className="space-y-2 rounded-xl border border-white/[0.06] bg-[#151716] p-4">
            <div className="flex items-center justify-between">
              <label
                htmlFor="leadLimit"
                className="text-xs font-medium text-[#d4d8d5]"
              >
                Lead Limit per Run
              </label>
              <Badge variant="default" className="tabular-nums">
                {leadLimit} leads
              </Badge>
            </div>
            <input
              id="leadLimit"
              type="range"
              min={5}
              max={200}
              step={5}
              value={leadLimit}
              onChange={e =>
                setValue('leadLimit', Number(e.target.value), {
                  shouldValidate: true,
                })
              }
              className="h-2 w-full cursor-pointer accent-[#b8f22e]"
            />
            <div className="flex justify-between text-[11px] tabular-nums text-muted-foreground">
              <span>5 min</span>
              <span>100</span>
              <span>200 max</span>
            </div>
            {errors.leadLimit ? (
              <p className="text-xs text-[#f87171]">
                {errors.leadLimit.message}
              </p>
            ) : null}
          </div>

          {/* Criteria Checkboxes */}
          <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-[#151716] p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Verification &amp; Qualification Filters
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#e4e7e5]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#141615] accent-[#b8f22e]"
                  {...register('noWebsiteOnly')}
                />
                <span>
                  <span className="font-medium text-white">
                    No website only
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    Focus on merchants with NO_WEBSITE_FOUND status
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#e4e7e5]">
                <input
                  type="checkbox"
                  disabled={!noWebsiteOnly}
                  className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#141615] accent-[#b8f22e] disabled:opacity-40"
                  {...register('includeUnknownWebsite')}
                />
                <span className={!noWebsiteOnly ? 'opacity-50' : ''}>
                  <span className="font-medium text-white">
                    Include UNKNOWN website status
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    Also include timed-out or unverified candidate domains
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#e4e7e5]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#141615] accent-[#b8f22e]"
                  {...register('requireFacebook')}
                />
                <span>
                  <span className="font-medium text-white">
                    Require Facebook
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    Prioritize businesses with active Facebook pages
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#e4e7e5]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#141615] accent-[#b8f22e]"
                  {...register('requirePhone')}
                />
                <span>
                  <span className="font-medium text-white">Require phone</span>
                  <span className="block text-[11px] text-muted-foreground">
                    Require public +880 phone number availability
                  </span>
                </span>
              </label>
            </div>
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={launchMutation.isPending}
          >
            {launchMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Queuing Discovery Job...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Start Lead Discovery
              </>
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
