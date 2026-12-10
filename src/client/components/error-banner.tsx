import { useApp } from "../context";
import { X } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { friendlyMessage } from "../lib/friendly-message";

export function ErrorBanner() {
  const { error, setError } = useApp();
  if (!error) return null;
  const message = friendlyMessage(error);
  return (
    <div
      role="alert"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto flex max-w-lg flex-col gap-3 rounded-2xl border border-destructive/30 bg-background px-4 py-4 text-sm text-destructive shadow-lg sm:left-auto sm:right-4 sm:flex-row sm:items-center"
    >
      <span className="min-w-0 flex-1">{message}</span>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant="outline"
          className="min-h-12"
          onClick={() => {
            setError(null);
            window.location.reload();
          }}
        >
          Tentar de novo
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-12 w-12"
          aria-label="Fechar aviso"
          onClick={() => setError(null)}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
