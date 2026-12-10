/**
 * Estados de tela compartilhados: vazio (com orientação + ação),
 * carregando (esqueleto) e erro (com tentar de novo).
 */
import type { ComponentChildren } from "preact";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: ComponentChildren;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 px-4 py-10 text-center", className)}>
      <p className="text-base font-semibold text-foreground">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

export function PageSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-4 p-4 sm:p-6", className)} aria-busy="true" aria-label="Carregando">
      <div className="h-8 w-48 animate-pulse rounded-full bg-muted" />
      <div className="h-12 w-full animate-pulse rounded-2xl bg-muted" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-16 w-full animate-pulse rounded-2xl bg-muted" />
      ))}
    </div>
  );
}

export function StateError({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-6 text-center text-sm text-red-800",
        className,
      )}
    >
      <p>{message}</p>
      {onRetry && (
        <Button variant="outline" className="min-h-12" onClick={onRetry}>
          Tentar de novo
        </Button>
      )}
    </div>
  );
}
