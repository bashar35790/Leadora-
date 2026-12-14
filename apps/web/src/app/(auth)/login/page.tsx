import { ShieldCheck, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

export default function LoginPage() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-surface-sidebar px-4 py-12">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 h-96 w-96 rounded-full bg-primary/10 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <Link
            href="/"
            className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/20 transition-transform hover:scale-105"
          >
            <Sparkles className="h-5 w-5" />
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            DokanMela Lead Finder
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            দোকানমেলা লিড ফাইন্ডার · B2B Lead Discovery Console
          </p>
        </div>

        <Card className="ai-suggestion-glow border-white/10 shadow-2xl">
          <CardHeader className="space-y-2 pb-4">
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg">Sign in</CardTitle>
              <Badge variant="secondary" className="gap-1">
                <ShieldCheck className="h-3 w-3 text-primary" />
                Workspace Auth
              </Badge>
            </div>
            <CardDescription>
              Sign in with your email and password or continue with Google.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <Suspense
              fallback={
                <div className="h-52 animate-pulse rounded-xl bg-surface-elevated/50" />
              }
            >
              <LoginForm />
            </Suspense>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted-foreground">
          Don&apos;t have an account?{' '}
          <Link
            href="/register"
            className="font-medium text-primary hover:underline"
          >
            Create an account
          </Link>
        </p>
      </div>
    </main>
  );
}
