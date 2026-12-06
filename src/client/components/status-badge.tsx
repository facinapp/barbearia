import { Badge } from "@/components/ui/badge";
import { statusLabel } from "@/lib/status-labels";

const STATUS_CONFIG: Record<string, { variant: "default" | "secondary" | "destructive" | "outline" }> = {
  booked: { variant: "default" },
  confirmed: { variant: "secondary" },
  in_progress: { variant: "outline" },
  completed: { variant: "secondary" },
  cancelled: { variant: "destructive" },
  no_show: { variant: "destructive" },
};

export function StatusBadge({ status }: { status: string }) {
  const config = STATUS_CONFIG[status] || { variant: "outline" as const };
  return <Badge variant={config.variant}>{statusLabel(status)}</Badge>;
}
