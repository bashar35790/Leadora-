import {
  ArrowRight,
  CheckCircle2,
  Compass,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

const CAPABILITIES = [
  {
    icon: Compass,
    title: 'Multi-Source Merchant Discovery',
    description:
      'Discover active retail businesses across Dhaka, Chattogram, and major Bangladeshi hubs via Google Places, Brave Search, and Facebook presence checks.',
  },
  {
    icon: ShieldCheck,
    title: 'Safe Website & Contact Verification',
    description:
      'SSRF-hardened domain probing classifies storefronts lacking dedicated websites while normalizing public +880 phones and email contacts.',
  },
  {
    icon: Zap,
    title: 'Deterministic Score + Bangla AI Pitch',
    description:
      'Transparent 0–100 lead scoring paired with Gemini-generated Bangla and English outreach recommendations ready for Google Sheets export.',
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-surface-sidebar text-foreground">
      {/* Top Public Navbar */}
      <header className="border-b border-white/[0.06] bg-surface-sidebar/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="text-base font-semibold tracking-tight text-white">
              DokanMela Lead Finder
            </span>
          </Link>

          <div className="flex items-center gap-3">
            <Button asChild variant="ghost" size="sm">
              <Link href="/dashboard">Dashboard</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/login">
                Sign in
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="mx-auto max-w-6xl px-6 py-16 lg:py-24">
        <section className="ai-suggestion-glow relative overflow-hidden rounded-3xl border border-white/[0.08] p-8 sm:p-12 lg:p-16">
          <div className="max-w-3xl space-y-6">
            <Badge variant="secondary" className="gap-1.5 px-3 py-1">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>Internal B2B Lead Generation Platform</span>
            </Badge>

            <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-5xl sm:leading-[1.12]">
              Discover high-intent Bangladeshi SMEs ready for their own store.
            </h1>

            <p className="max-w-2xl text-base leading-relaxed text-[#a8aea9]">
              দোকানমেলা লিড ফাইন্ডার — Automated merchant discovery, safe website
              verification, E.164 phone normalization, and AI-assisted Bangla
              sales outreach inside one workspace.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <Button asChild size="lg">
                <Link href="/login">
                  Sign in to Workspace
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-primary" />
                <span>Authorized DokanMela team access only</span>
              </div>
            </div>
          </div>
        </section>

        {/* Feature Highlights */}
        <section className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
          {CAPABILITIES.map(item => {
            const Icon = item.icon;
            return (
              <Card key={item.title} className="bg-surface-card">
                <CardHeader className="space-y-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <Icon className="h-5 w-5" />
                  </div>
                  <CardTitle className="text-base">{item.title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <CardDescription className="text-sm leading-relaxed">
                    {item.description}
                  </CardDescription>
                </CardContent>
              </Card>
            );
          })}
        </section>
      </main>
    </div>
  );
}
