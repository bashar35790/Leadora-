'use client';

import {
  ContactType,
  VerificationStatus,
  WebsiteStatus,
  type LeadContactDto,
  type LeadSourceDto,
} from '@dokanmela/shared';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Mail,
  MessageCircle,
  Phone,
  Share2,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { WebsiteStatusBadge } from '@/components/leads/lead-status-badge';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface ContactCardProps {
  contacts?: LeadContactDto[];
  sources?: LeadSourceDto[];
  facebookUrl?: string | null;
  hasActiveFacebook: boolean;
  normalizedPhone?: string | null;
  websiteUrl?: string | null;
  websiteStatus: WebsiteStatus;
}

function getVerificationBadgeVariant(
  status: VerificationStatus
): BadgeProps['variant'] {
  switch (status) {
    case VerificationStatus.VERIFIED:
      return 'success';
    case VerificationStatus.INVALID:
      return 'destructive';
    case VerificationStatus.NOT_FOUND:
      return 'warning';
    default:
      return 'secondary';
  }
}

function getContactIcon(type: ContactType) {
  switch (type) {
    case ContactType.PHONE:
      return Phone;
    case ContactType.EMAIL:
      return Mail;
    case ContactType.WHATSAPP:
      return MessageCircle;
    case ContactType.CONTACT_PAGE:
      return Globe;
  }
}

function getContactHref(type: ContactType, value: string): string | null {
  if (type === ContactType.PHONE) {
    return `tel:${value}`;
  }
  if (type === ContactType.EMAIL) {
    return `mailto:${value}`;
  }
  if (value.startsWith('http://') || value.startsWith('https://')) {
    return value;
  }
  return null;
}

function formatDate(dateValue: Date | string): string {
  const date = typeof dateValue === 'string' ? new Date(dateValue) : dateValue;
  if (Number.isNaN(date.getTime())) {
    return 'Unknown date';
  }
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function ContactCard({
  contacts = [],
  sources = [],
  facebookUrl,
  hasActiveFacebook,
  normalizedPhone,
  websiteUrl,
  websiteStatus,
}: ContactCardProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const hasGooglePlacesSource = sources.some(
    source => source.provider === 'GOOGLE_PLACES'
  );

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      toast.success('Copied to clipboard');
      setTimeout(() => {
        setCopiedId(current => (current === key ? null : current));
      }, 1500);
    } catch {
      toast.error('Unable to copy to clipboard');
    }
  }

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle>Contacts &amp; Digital Presence</CardTitle>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Primary Channels Summary */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#151716] px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Share2 className="h-4 w-4 text-[#38bdf8]" />
              <div>
                <div className="text-xs font-medium text-white">
                  Facebook Page
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {facebookUrl || 'No canonical Facebook URL discovered'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={hasActiveFacebook ? 'success' : 'secondary'}>
                {hasActiveFacebook ? 'Active Presence' : 'Not Verified'}
              </Badge>
              {facebookUrl ? (
                <Button asChild variant="outline" size="sm">
                  <a
                    href={facebookUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </Button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#151716] px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Globe className="h-4 w-4 text-primary" />
              <div>
                <div className="text-xs font-medium text-white">
                  Website Verification
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {websiteUrl ||
                    'No independent website discovered through configured sources'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <WebsiteStatusBadge status={websiteStatus} />
              {websiteUrl ? (
                <Button asChild variant="outline" size="sm">
                  <a
                    href={websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Visit
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </Button>
              ) : null}
            </div>
          </div>

          {normalizedPhone && contacts.length === 0 ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#151716] px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <Phone className="h-4 w-4 text-primary" />
                <div>
                  <div className="text-xs font-medium tabular-nums text-white">
                    {normalizedPhone}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Primary E.164 Phone
                  </div>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Copy phone number"
                onClick={() =>
                  void handleCopy('primary-phone', normalizedPhone)
                }
                className="h-8 w-8 rounded-lg"
              >
                {copiedId === 'primary-phone' ? (
                  <Check className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </Button>
            </div>
          ) : null}
        </div>

        {/* Indexed Lead Contacts */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Extracted Contacts ({contacts.length})
            </h3>
          </div>

          {contacts.length === 0 ? (
            <div className="rounded-xl border border-white/[0.05] bg-[#151716] px-3.5 py-4 text-center text-xs text-muted-foreground">
              No individual extracted contacts recorded yet.
            </div>
          ) : (
            <div className="space-y-2">
              {contacts.map(contact => {
                const Icon = getContactIcon(contact.type);
                const href = getContactHref(contact.type, contact.value);

                return (
                  <div
                    key={contact.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#151716] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {href ? (
                            <a
                              href={href}
                              target={
                                contact.type === ContactType.CONTACT_PAGE
                                  ? '_blank'
                                  : undefined
                              }
                              rel={
                                contact.type === ContactType.CONTACT_PAGE
                                  ? 'noopener noreferrer'
                                  : undefined
                              }
                              className="truncate text-xs font-semibold text-white hover:text-primary"
                            >
                              {contact.value}
                            </a>
                          ) : (
                            <span className="truncate text-xs font-semibold text-white">
                              {contact.value}
                            </span>
                          )}
                          <Badge
                            variant={getVerificationBadgeVariant(
                              contact.verificationStatus
                            )}
                          >
                            {contact.verificationStatus}
                          </Badge>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span>{contact.type}</span>
                          <span>·</span>
                          <span>{formatDate(contact.extractedAt)}</span>
                          {contact.sourceUrl ? (
                            <>
                              <span>·</span>
                              <a
                                href={contact.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#38bdf8] hover:underline"
                              >
                                Source
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Copy ${contact.value}`}
                      onClick={() => void handleCopy(contact.id, contact.value)}
                      className="h-8 w-8 shrink-0 rounded-lg"
                    >
                      {copiedId === contact.id ? (
                        <Check className="h-3.5 w-3.5 text-primary" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Discovery Sources */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Discovery Sources ({sources.length})
            </h3>
            {hasGooglePlacesSource ? (
              <span className="text-[11px] text-muted-foreground">
                Place data powered by Google
              </span>
            ) : null}
          </div>

          {sources.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No source records linked yet.
            </p>
          ) : (
            <div className="space-y-1.5">
              {sources.map(source => (
                <div
                  key={source.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-[#151716] px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary">{source.provider}</Badge>
                    {source.externalId ? (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {source.externalId}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    <span>{formatDate(source.collectedAt)}</span>
                    {source.sourceUrl ? (
                      <a
                        href={source.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#38bdf8] hover:underline"
                      >
                        Link
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
