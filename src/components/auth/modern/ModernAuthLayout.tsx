import React from 'react';
import { ThemeToggle } from '../../ui/theme-toggle';

interface ModernAuthLayoutProps {
  children: React.ReactNode;
  title: string;
  subtitle?: React.ReactNode;
  /** Shows the example invoice on the brand panel. */
  showFeatures?: boolean;
}

export const BRAND_NAME = 'EasyBizInvoice';

function BrandLockup({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const large = size === 'lg';
  return (
    <div className="flex items-center gap-3">
      <img
        src="/logo.png"
        alt=""
        width={large ? 44 : 36}
        height={large ? 44 : 36}
        className={large ? 'h-11 w-11 rounded-xl shadow-surface ring-1 ring-border' : 'h-9 w-9 rounded-[10px] shadow-surface ring-1 ring-border'}
      />
      <span className={large ? 'text-xl font-bold tracking-tight text-foreground' : 'text-lg font-bold tracking-tight text-foreground'}>
        {BRAND_NAME}
      </span>
    </div>
  );
}

const exampleLines = [
  { description: 'Gutter clean, two-storey', amount: '380.00' },
  { description: 'Downpipe replacement × 2', amount: '260.00' },
];

/** Illustrative invoice: real interface pieces, with totals that add up. */
function ExampleInvoice() {
  return (
    <figure
      role="img"
      aria-label="Example invoice for Kauri Gutters Ltd, total $736.00 including GST, paid"
      className="relative w-full max-w-md rounded-2xl bg-card p-6 shadow-surface-lg"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Invoice INV-0042</p>
          <p className="mt-1 text-lg font-semibold text-card-foreground">Kauri Gutters Ltd</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-success/15 px-3 py-1 text-sm font-semibold text-success motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-90 motion-safe:duration-500 motion-safe:delay-500 motion-safe:fill-mode-both">
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          Paid
        </span>
      </div>

      <dl className="mt-6 space-y-3 text-sm tabular-nums">
        {exampleLines.map((line) => (
          <div key={line.description} className="flex justify-between gap-4">
            <dt className="text-card-foreground">{line.description}</dt>
            <dd className="text-card-foreground">${line.amount}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-border pt-3 text-muted-foreground">
          <dt>Subtotal</dt>
          <dd>$640.00</dd>
        </div>
        <div className="flex justify-between gap-4 text-muted-foreground">
          <dt>GST 15%</dt>
          <dd>$96.00</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 pt-1">
          <dt className="font-semibold text-card-foreground">Total NZD</dt>
          <dd className="text-2xl font-bold tracking-tight text-card-foreground">$736.00</dd>
        </div>
      </dl>
    </figure>
  );
}

export default function ModernAuthLayout({ children, title, subtitle, showFeatures = true }: ModernAuthLayoutProps) {
  return (
    <div className="min-h-dvh bg-background">
      <div className="absolute right-4 top-4 z-10">
        <ThemeToggle />
      </div>

      <div className="flex min-h-dvh lg:h-dvh lg:overflow-hidden">
        {/* Brand panel */}
        <aside className="relative hidden overflow-y-auto bg-accent/50 lg:flex lg:flex-1">
          <div className="mx-auto flex w-full max-w-xl flex-col gap-12 px-12 py-10 xl:px-16">
            <BrandLockup size="lg" />

            <div className="my-auto space-y-10">
              <div className="space-y-4">
                <p className="text-4xl font-bold leading-[1.1] tracking-tight text-foreground xl:text-[2.75rem]">
                  <span className="block">Invoice the job.</span>
                  <span className="block">Get paid.</span>
                  <span className="block">Keep GST straight.</span>
                </p>
                <p className="max-w-md text-lg leading-relaxed text-muted-foreground">
                  Quotes, invoices, online payments and GST returns for small New Zealand businesses.
                </p>
              </div>
              {showFeatures && <ExampleInvoice />}
            </div>
          </div>
        </aside>

        {/* Form panel */}
        <main className="flex min-h-dvh flex-1 flex-col items-center overflow-y-auto px-5 py-6 sm:px-6 lg:h-dvh lg:w-[480px] lg:flex-none lg:px-10 xl:w-[520px]">
          <div className="my-auto w-full max-w-sm py-8">
            <div className="mb-8 flex justify-center lg:hidden">
              <BrandLockup />
            </div>

            <div className="space-y-6 rounded-2xl bg-card p-6 shadow-surface-lg sm:p-8">
              <header className="space-y-1.5">
                <h1 className="text-2xl font-bold tracking-tight text-card-foreground">{title}</h1>
                {subtitle && <p className="text-muted-foreground">{subtitle}</p>}
              </header>
              {children}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
