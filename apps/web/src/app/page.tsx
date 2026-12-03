import {
  BarChart3,
  Bell,
  Briefcase,
  ChevronDown,
  ChevronsUpDown,
  Compass,
  Info,
  LayoutDashboard,
  PanelLeftClose,
  Search,
  Settings,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

const NAV_ITEMS = [
  { label: 'Dashboard', icon: LayoutDashboard, active: true },
  { label: 'Discovery', icon: Compass, active: false },
  { label: 'Leads', icon: Users, active: false },
  { label: 'Jobs', icon: Briefcase, active: false },
  { label: 'Analytics', icon: BarChart3, active: false },
  { label: 'Settings', icon: Settings, active: false },
];

const SCORE_BUCKETS = [
  { label: '0-20', value: 44, active: false },
  { label: '21-40', value: 78, active: false },
  { label: '41-60', value: 92, active: true },
  { label: '61-74', value: 64, active: false },
  { label: '75-89', value: 72, active: false },
  { label: '90-100', value: 58, active: false },
];

const SAMPLE_LEADS = [
  {
    initials: 'AC',
    name: 'Aarong Craft Studio',
    score: 94,
    source: 'Google Places',
    lastSeen: '2h ago',
    nextAction: 'Bangla Pitch Outreach',
    status: 'HIGH POTENTIAL',
    variant: 'success' as const,
  },
  {
    initials: 'SB',
    name: 'স্বপ্ন বুটিক হাউস',
    score: 82,
    source: 'Facebook Page',
    lastSeen: '5h ago',
    nextAction: 'Verify Phone (+88017...)',
    status: 'IN PROGRESS',
    variant: 'warning' as const,
  },
  {
    initials: 'DS',
    name: 'Dhaka Style Mart',
    score: 75,
    source: 'Brave Search',
    lastSeen: '1d ago',
    nextAction: 'Export to Google Sheets',
    status: 'QUALIFIED',
    variant: 'success' as const,
  },
  {
    initials: 'RG',
    name: 'Ruposhi Glow Cosmetics',
    score: 71,
    source: 'Google Places',
    lastSeen: '2d ago',
    nextAction: 'WhatsApp Follow-up',
    status: 'IN PROGRESS',
    variant: 'warning' as const,
  },
];

export default function HomePage() {
  return (
    <div className="flex min-h-screen bg-surface-sidebar text-foreground">
      {/* Left Navigation Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col justify-between bg-surface-sidebar p-4 lg:flex">
        <div className="space-y-6">
          <div className="flex items-center justify-between px-2 pt-1">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Sparkles className="h-4 w-4" />
              </div>
              <span className="text-base font-semibold tracking-tight text-white">
                DokanMela
              </span>
            </div>
            <button
              type="button"
              aria-label="Collapse sidebar"
              className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          <nav className="space-y-1.5">
            {NAV_ITEMS.map(item => {
              const Icon = item.icon;
              return (
                <a
                  key={item.label}
                  href="#"
                  className={
                    item.active
                      ? 'flex items-center gap-3 rounded-xl bg-primary px-3.5 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm'
                      : 'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-white'
                  }
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </a>
              );
            })}
          </nav>
        </div>

        {/* Bottom Spotlight Card */}
        <div className="upgrade-spotlight-card rounded-2xl p-4 text-[#0d0e0d]">
          <div className="mb-3 flex h-7 w-7 items-center justify-center rounded-full bg-[#0d0e0d] text-primary">
            <Zap className="h-3.5 w-3.5 fill-current" />
          </div>
          <h3 className="text-sm font-semibold tracking-tight">
            AI Discovery Engine
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#4b5145]">
            Run batch Facebook discovery, safe site checks, and Bangla AI pitch
            scoring.
          </p>
          <Button size="sm" className="mt-4 w-full rounded-xl">
            Start Discovery
          </Button>
        </div>
      </aside>

      {/* Main Dashboard Canvas */}
      <main className="flex-1 p-2.5 lg:p-3.5">
        <div className="min-h-full space-y-5 rounded-3xl border border-white/[0.06] bg-surface-canvas p-5 lg:p-6">
          {/* Top Bar */}
          <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-white">
                Welcome Back, Team
              </h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Bangladeshi SME Lead Scoring &amp; Qualification Overview
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                size="icon"
                aria-label="Search leads"
                className="h-10 w-10 rounded-full bg-surface-card"
              >
                <Search className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Notifications"
                className="relative h-10 w-10 rounded-full bg-surface-card"
              >
                <Bell className="h-4 w-4" />
                <span className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-[#ef4444]" />
              </Button>
              <div className="flex items-center gap-2.5 rounded-full border border-white/[0.08] bg-surface-card py-1.5 pl-1.5 pr-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-xs font-semibold text-primary">
                  DM
                </div>
                <div className="hidden text-left sm:block">
                  <div className="text-xs font-semibold text-white">
                    Sales Ops
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Admin Workspace
                  </div>
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
            </div>
          </header>

          {/* Top KPI Row */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="text-sm font-medium text-[#d4d8d5]">
                  Total Leads
                </CardTitle>
                <Info className="h-3.5 w-3.5 text-muted-foreground" />
              </CardHeader>
              <CardContent className="flex items-baseline gap-2.5">
                <span className="text-[26px] font-semibold tabular-nums tracking-tight text-white">
                  1,248
                </span>
                <Badge variant="success">+15% vs last month</Badge>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="text-sm font-medium text-[#d4d8d5]">
                  High Potential Leads
                </CardTitle>
                <Info className="h-3.5 w-3.5 text-muted-foreground" />
              </CardHeader>
              <CardContent className="flex items-baseline gap-2.5">
                <span className="text-[26px] font-semibold tabular-nums tracking-tight text-white">
                  382
                </span>
                <Badge variant="destructive">-1.2% vs last month</Badge>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="text-sm font-medium text-[#d4d8d5]">
                  No Website Found
                </CardTitle>
                <Info className="h-3.5 w-3.5 text-muted-foreground" />
              </CardHeader>
              <CardContent className="flex items-baseline gap-2.5">
                <span className="text-[26px] font-semibold tabular-nums tracking-tight text-white">
                  78.4%
                </span>
                <Badge variant="success">+26% vs last month</Badge>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="text-sm font-medium text-[#d4d8d5]">
                  Discovery Jobs Active
                </CardTitle>
                <Info className="h-3.5 w-3.5 text-muted-foreground" />
              </CardHeader>
              <CardContent className="flex items-baseline gap-2.5">
                <span className="text-[26px] font-semibold tabular-nums tracking-tight text-white">
                  12
                </span>
                <Badge variant="secondary">of 48 total jobs</Badge>
              </CardContent>
            </Card>
          </section>

          {/* Middle Bento Row */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Score Distribution Chart Card */}
            <Card className="lg:col-span-7">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
                <CardTitle>Score Distribution</CardTitle>
                <Button variant="secondary" size="sm" className="gap-1.5">
                  <span>Last Week</span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
              </CardHeader>
              <CardContent>
                <div className="flex h-52 items-end justify-between gap-3 rounded-xl border border-white/[0.04] bg-[#151716] px-5 pb-4 pt-8">
                  {SCORE_BUCKETS.map(bucket => (
                    <div
                      key={bucket.label}
                      className="flex flex-1 flex-col items-center gap-2.5"
                    >
                      <div className="flex h-36 w-full items-end justify-center">
                        <div
                          style={{ height: `${bucket.value}%` }}
                          className={
                            bucket.active
                              ? 'w-full max-w-[38px] rounded-t-lg bg-primary transition-all'
                              : 'w-full max-w-[38px] rounded-t-lg bg-[#3f4341] transition-all hover:bg-[#525754]'
                          }
                        />
                      </div>
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {bucket.label}
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Right Stack: AI Suggestion + Source Performance */}
            <div className="flex flex-col gap-4 lg:col-span-5">
              <Card className="ai-suggestion-glow border-primary/20">
                <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-white">
                      <Sparkles className="h-4 w-4 text-primary" />
                      <span>AI Qualification Suggestion</span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#a8aea9]">
                      84 Dhaka Clothing pages lack an independent storefront.
                      Run Gemini pitch generation in Bangla.
                    </p>
                  </div>
                  <Button size="sm" className="shrink-0">
                    Qualify Batch
                  </Button>
                </CardContent>
              </Card>

              <Card className="flex-1">
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
                  <div className="flex items-center gap-2">
                    <CardTitle>Source Performance Overview</CardTitle>
                    <Info className="h-3.5 w-3.5 text-muted-foreground" />
                  </div>
                </CardHeader>
                <CardContent className="flex items-center justify-between gap-6">
                  <div className="relative flex h-28 w-28 shrink-0 items-center justify-center rounded-full border-[10px] border-[#7c4dff] border-r-[#f59e0b] border-t-primary">
                    <div className="text-center">
                      <div className="text-base font-semibold tabular-nums text-white">
                        1,248
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Total Leads
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[#d4d8d5]">
                        <span className="h-2 w-2 rounded-full bg-primary" />
                        Google Places
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        424 · 34%
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[#d4d8d5]">
                        <span className="h-2 w-2 rounded-full bg-[#7c4dff]" />
                        Facebook Pages
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        374 · 30%
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[#d4d8d5]">
                        <span className="h-2 w-2 rounded-full bg-[#f59e0b]" />
                        Brave Search
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        287 · 23%
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[#d4d8d5]">
                        <span className="h-2 w-2 rounded-full bg-[#38bdf8]" />
                        Verified Phone
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        163 · 13%
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </section>

          {/* Bottom Table Card */}
          <Card>
            <CardHeader className="flex flex-col gap-3 space-y-0 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle>Potential Leads Table</CardTitle>
              <div className="flex items-center gap-2.5">
                <Input
                  placeholder="Filter merchant or city..."
                  className="h-8 w-52 text-xs"
                />
                <Button variant="secondary" size="sm" className="gap-1.5">
                  <span>Last Week</span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      <span className="inline-flex items-center gap-1.5">
                        Name <ChevronsUpDown className="h-3 w-3" />
                      </span>
                    </TableHead>
                    <TableHead>
                      <span className="inline-flex items-center gap-1.5">
                        Score <ChevronsUpDown className="h-3 w-3" />
                      </span>
                    </TableHead>
                    <TableHead>
                      <span className="inline-flex items-center gap-1.5">
                        Source <ChevronsUpDown className="h-3 w-3" />
                      </span>
                    </TableHead>
                    <TableHead>
                      <span className="inline-flex items-center gap-1.5">
                        Last Checked <ChevronsUpDown className="h-3 w-3" />
                      </span>
                    </TableHead>
                    <TableHead>
                      <span className="inline-flex items-center gap-1.5">
                        Next Action <ChevronsUpDown className="h-3 w-3" />
                      </span>
                    </TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {SAMPLE_LEADS.map(lead => (
                    <TableRow key={lead.name}>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-[11px] font-semibold text-white">
                            {lead.initials}
                          </div>
                          <span className="font-medium text-white">
                            {lead.name}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="font-semibold tabular-nums">
                        {lead.score}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {lead.source}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {lead.lastSeen}
                      </TableCell>
                      <TableCell>{lead.nextAction}</TableCell>
                      <TableCell className="text-right">
                        <Badge variant={lead.variant}>{lead.status}</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
