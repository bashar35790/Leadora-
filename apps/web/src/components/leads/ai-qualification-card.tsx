'use client';

import type { AiQualificationDto } from '@dokanmela/shared';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Languages,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface AiQualificationCardProps {
  aiQualification?: AiQualificationDto | null;
}

export function AiQualificationCard({
  aiQualification,
}: AiQualificationCardProps) {
  const [copiedPitch, setCopiedPitch] = useState(false);

  async function handleCopyOutreach(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPitch(true);
      toast.success('Outreach pitch copied to clipboard');
      setTimeout(() => setCopiedPitch(false), 1500);
    } catch {
      toast.error('Unable to copy outreach pitch');
    }
  }

  return (
    <Card className="ai-suggestion-glow border-primary/20">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <CardTitle>DokanMela AI Qualification &amp; Pitch</CardTitle>
        </div>
        {aiQualification ? (
          <Badge variant="secondary" className="gap-1">
            <Languages className="h-3 w-3 text-primary" />
            {aiQualification.outreachLanguage === 'bn'
              ? 'Bangla (bn)'
              : 'English (en)'}
          </Badge>
        ) : null}
      </CardHeader>

      <CardContent>
        {!aiQualification ? (
          <div className="rounded-xl border border-white/[0.06] bg-[#151716]/80 px-4 py-6 text-center text-xs text-muted-foreground">
            AI qualification has not been executed for this lead yet.
          </div>
        ) : (
          <div className="space-y-5">
            {/* Business Summary & Products */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Business Summary
              </h3>
              <p className="text-sm leading-relaxed text-[#e4e7e5]">
                {aiQualification.businessSummary}
              </p>

              {aiQualification.identifiedProducts.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {aiQualification.identifiedProducts.map(product => (
                    <Badge key={product} variant="secondary">
                      {product}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Deterministic AI Evidence Verification */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.06] bg-[#151716] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-white">
                    Product Showcase
                  </span>
                  {aiQualification.hasProductShowcase ? (
                    <CheckCircle2 className="h-4 w-4 text-[#4ade80]" />
                  ) : (
                    <XCircle className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
                {aiQualification.productEvidenceSnippet ? (
                  <p className="mt-2 text-xs italic leading-relaxed text-[#cbd0cd]">
                    &ldquo;{aiQualification.productEvidenceSnippet}&rdquo;
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">
                    No snippet cited.
                  </p>
                )}
                {aiQualification.productEvidenceUrl ? (
                  <a
                    href={aiQualification.productEvidenceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#38bdf8] hover:underline"
                  >
                    Evidence source
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                ) : null}
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#151716] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-white">
                    Online Ordering Signals
                  </span>
                  {aiQualification.hasOnlineOrdering ? (
                    <CheckCircle2 className="h-4 w-4 text-[#4ade80]" />
                  ) : (
                    <XCircle className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
                {aiQualification.orderingEvidenceSnippet ? (
                  <p className="mt-2 text-xs italic leading-relaxed text-[#cbd0cd]">
                    &ldquo;{aiQualification.orderingEvidenceSnippet}&rdquo;
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">
                    No ordering snippet cited.
                  </p>
                )}
                {aiQualification.orderingEvidenceUrl ? (
                  <a
                    href={aiQualification.orderingEvidenceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#38bdf8] hover:underline"
                  >
                    Evidence source
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                ) : null}
              </div>
            </div>

            {/* DokanMela Fit Pitch */}
            <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-[#151716] p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                DokanMela Fit Angle
              </h3>
              <p className="text-sm leading-relaxed text-[#e4e7e5]">
                {aiQualification.dokanMelaFitPitch}
              </p>
            </div>

            {/* Recommended Outreach Pitch */}
            <div className="space-y-2 rounded-xl border border-primary/25 bg-[#192013]/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">
                  Recommended Outreach Pitch
                </h3>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    void handleCopyOutreach(aiQualification.recommendedOutreach)
                  }
                >
                  {copiedPitch ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-primary" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Pitch
                    </>
                  )}
                </Button>
              </div>
              <p className="whitespace-pre-line text-sm leading-relaxed text-white">
                {aiQualification.recommendedOutreach}
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
