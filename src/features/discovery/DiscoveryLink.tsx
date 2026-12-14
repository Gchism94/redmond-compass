import { ArrowRight, Compass } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "@/i18n";

export function DiscoveryLink({ services = false }: { services?: boolean }) {
  const { t } = useI18n();
  return (
    <Link
      to={services ? "/discovery?type=services" : "/discovery"}
      className="flex min-h-tap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary"
    >
      <Compass size={17} className="shrink-0 text-positive" aria-hidden />
      {t(services ? "discovery.linkServices" : "discovery.linkEvents")}
      <ArrowRight size={16} className="ml-auto shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}
