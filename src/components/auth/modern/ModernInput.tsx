import React, { forwardRef, useId, useState } from 'react';
import { AlertCircle, Check, Eye, EyeOff, LucideIcon } from 'lucide-react';
import { cn } from '../../../lib/utils';

interface ModernInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  icon?: LucideIcon;
  error?: string;
  success?: boolean;
  showPasswordToggle?: boolean;
  helpText?: string;
  /** Rendered at the end of the label row, e.g. a "Forgot password?" link. */
  labelAddon?: React.ReactNode;
}

/**
 * Auth-form field. The label always stays visible above the control, so it is
 * never confused with placeholder text and survives browser autofill.
 * Styling follows the web `Input` primitive: muted resting fill, card surface
 * and ring on focus, 12px corners.
 */
const ModernInput = forwardRef<HTMLInputElement, ModernInputProps>(
  (
    {
      label,
      icon: Icon,
      error,
      success,
      showPasswordToggle,
      helpText,
      labelAddon,
      type,
      className,
      id,
      ...props
    },
    ref,
  ) => {
    const [showPassword, setShowPassword] = useState(false);
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const messageId = `${inputId}-message`;

    const inputType = showPasswordToggle ? (showPassword ? 'text' : 'password') : type;
    const hasError = Boolean(error);
    const hasSuccess = Boolean(success) && !hasError;
    const message = error || helpText;

    return (
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={inputId} className="text-sm font-medium text-foreground">
            {label}
          </label>
          {labelAddon}
        </div>

        <div className="relative">
          {Icon && (
            <Icon
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2',
                hasError ? 'text-destructive' : 'text-muted-foreground',
              )}
            />
          )}

          <input
            {...props}
            ref={ref}
            id={inputId}
            type={inputType}
            aria-invalid={hasError || undefined}
            aria-describedby={message ? messageId : undefined}
            className={cn(
              'flex h-12 w-full rounded-xl border bg-muted/80 px-3.5 text-base text-foreground',
              'placeholder:text-muted-foreground/80',
              'transition-[background-color,border-color,box-shadow] duration-150 ease-out motion-reduce:transition-none',
              'hover:bg-muted',
              'focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
              'disabled:cursor-not-allowed disabled:opacity-50',
              hasError
                ? 'border-destructive/70 bg-destructive/[0.04] focus-visible:ring-destructive/60'
                : 'border-transparent focus-visible:border-primary/35',
              Icon && 'pl-10',
              (showPasswordToggle || hasSuccess) && 'pr-11',
              className,
            )}
          />

          {showPasswordToggle && (
            <button
              type="button"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className={cn(
                'absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg',
                'text-muted-foreground transition-colors hover:bg-background hover:text-foreground',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )}
            >
              {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            </button>
          )}

          {hasSuccess && !showPasswordToggle && (
            <Check aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-success" />
          )}
        </div>

        {message && (
          <p
            id={messageId}
            className={cn('flex items-start gap-1.5 text-sm', hasError ? 'text-destructive' : 'text-muted-foreground')}
          >
            {hasError && <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
            <span>{message}</span>
          </p>
        )}
      </div>
    );
  },
);

ModernInput.displayName = 'ModernInput';

export { ModernInput };
