import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-primary text-primary-foreground hover:bg-lime-hover',
        secondary:
          'border-white/[0.08] bg-surface-elevated text-[#cbd0cd] hover:bg-[#2d312f]',
        destructive:
          'border-[#522327] bg-[#381a1c] text-[#f87171] hover:bg-[#462023]',
        outline:
          'border-white/10 bg-transparent text-muted-foreground hover:text-foreground',
        success:
          'border-[#1e4627] bg-[#14331b] text-[#4ade80] hover:bg-[#193f21]',
        warning:
          'border-[#4e2c1e] bg-[#382118] text-[#fb923c] hover:bg-[#46291e]',
        info: 'border-[#1b3e52] bg-[#132a38] text-[#38bdf8] hover:bg-[#183446]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
