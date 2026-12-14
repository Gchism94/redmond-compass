import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Compass, ExternalLink, MapPin } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { Button, Card, EmptyState, ErrorState, SegmentedToggle, Thumb } from "@/components";
import { ScreenHeader } from "@/components/layout/ScreenHeader";
import { RouteFallback } from "@/components/layout/RouteFallback";
import { useBusinesses, useEvents, useResources } from "@/data/queries";
import { useI18n } from "@/i18n";
import { usePageMeta } from "@/lib/pageMeta";
import {
  DISCOVERY_STALE_MS, DISCOVERY_ZONE, discoveryArtwork, loadDiscoverySnapshot, type DiscoveryListing,
} from "./discoveryFeed";
import {
  discoveryCuratedState, discoveryLocationFilter, discoveryTimes, matchesCuratedEvent, matchesCuratedService,
  visibleDiscoveryEvent, type DiscoveryLocation,
} from "./discoveryListings";

const LOCATIONS = ["redmond", "nearby", "regional", "all"] as const;
const PUBLIC_FEED_KEY = ["discovery-public-v1"] as const;
type FeedResult = Awaited<ReturnType<typeof loadDiscoverySnapshot>>;

export function DiscoveryScreen() {
  const { t, locale } = useI18n();
  usePageMeta(`${t("discovery.title")} | Redmond Compass`);
  const [params, setParams] = useSearchParams();
  const kind = params.get("type") === "services" ? "services" : "events";
  const [location, setLocation] = useState<DiscoveryLocation>("redmond");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const { data, isPending, isFetching, refetch } = useQuery({
    queryKey: PUBLIC_FEED_KEY,
    queryFn: ({ client }) => loadDiscoverySnapshot(client.getQueryData<FeedResult>(PUBLIC_FEED_KEY)?.snapshot),
    retry: false,
    networkMode: "always", refetchOnWindowFocus: true, refetchOnReconnect: "always",
  });
  const snapshot = data?.snapshot;
  const capture = snapshot ? Date.parse(snapshot.captured_at) : undefined;
  const visibleItems = snapshot?.items.filter((item) => kind === "events"
    ? item.type === "Events" && visibleDiscoveryEvent(item, now)
    : item.type === "Services-Offers") ?? [];
  const items = discoveryLocationFilter(visibleItems, location);
  const firstDate = visibleItems.reduce((first, item) => item.date_start && item.date_start < first ? item.date_start : first, "9999-12-31");

  return (
    <div className="pb-6">
      <ScreenHeader title={t("discovery.title")} />
      <div className="space-y-4 px-4">
        <p className="text-sm text-muted-foreground">{t("discovery.intro")}</p>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <SegmentedToggle
            ariaLabel={t("discovery.type")} value={kind}
            onChange={(value) => setParams(value === "services" ? { type: value } : {}, { preventScrollReset: true })}
            options={[{ value: "events", label: t("events.title") }, { value: "services", label: t("discovery.services") }]}
          />
          <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-foreground">
            {t("discovery.location")}
            <select
              className="min-h-tap max-w-full rounded-md border border-border bg-card px-2.5 text-sm font-medium"
              value={location} onChange={(event) => setLocation(event.target.value as DiscoveryLocation)}
            >
              {LOCATIONS.map((value) => <option key={value} value={value}>{t(`discovery.location.${value}`)}</option>)}
            </select>
          </label>
        </div>

        {snapshot && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary px-3 py-2 text-xs text-secondary-foreground">
            <div>
              <p className="font-medium">{t("discovery.snapshot", { date: new Intl.DateTimeFormat(locale, {
                timeZone: DISCOVERY_ZONE, dateStyle: "medium", timeStyle: "short",
              }).format(capture) })}</p>
              {data.fallback && <p>{t("discovery.fallback")}</p>}
              {capture !== undefined && now - capture > DISCOVERY_STALE_MS && <p>{t("discovery.stale")}</p>}
            </div>
            {data.fallback && <Button variant="ghost" size="sm" disabled={isFetching} onClick={() => refetch()}>{t("discovery.retry")}</Button>}
          </div>
        )}

        {isPending ? <RouteFallback /> : !snapshot ? (
          <EmptyState icon={<Compass size={20} />} title={t("discovery.unavailable")} message={t("discovery.unavailableMessage")}
            action={isFetching ? undefined : { label: t("discovery.retry"), onClick: () => refetch() }} />
        ) : items.length === 0 ? <DiscoveryGrid items={[]} />
          : kind === "events" ? <DiscoveryEvents items={items} from={firstDate} /> : <DiscoveryServices items={items} />}
      </div>
    </div>
  );
}

function DiscoveryEvents({ items, from }: { items: DiscoveryListing[]; from: string }) {
  // Include cancelled occurrences so the feed cannot replace a curated cancellation.
  const curated = useEvents({ includePast: true, from: `${from}T00:00:00Z` });
  const checked = discoveryCuratedState(curated);
  if (checked.state === "loading") return <RouteFallback />;
  if (checked.state === "unavailable") return <CuratedUnavailable retry={() => { void curated.refetch(); }} />;
  return <DiscoveryGrid items={items.filter((item) => !checked.data.some((event) => matchesCuratedEvent(item, event)))} />;
}

function DiscoveryServices({ items }: { items: DiscoveryListing[] }) {
  const resources = useResources();
  const businesses = useBusinesses();
  const checkedResources = discoveryCuratedState(resources);
  const checkedBusinesses = discoveryCuratedState(businesses);
  if (checkedResources.state === "unavailable" || checkedBusinesses.state === "unavailable") {
    return <CuratedUnavailable retry={() => {
      if (checkedResources.state === "unavailable") void resources.refetch();
      if (checkedBusinesses.state === "unavailable") void businesses.refetch();
    }} />;
  }
  if (checkedResources.state === "loading" || checkedBusinesses.state === "loading") return <RouteFallback />;
  return <DiscoveryGrid items={items.filter((item) => !matchesCuratedService(item, checkedResources.data, checkedBusinesses.data.items))} />;
}

function CuratedUnavailable({ retry }: { retry: () => void }) {
  const { t } = useI18n();
  return <ErrorState title={t("discovery.unavailable")} message={t("discovery.curatedUnavailable")}
    retryLabel={t("discovery.retry")} onRetry={retry} />;
}

function DiscoveryGrid({ items }: { items: DiscoveryListing[] }) {
  const { t } = useI18n();
  if (!items.length) return <EmptyState icon={<Compass size={20} />} title={t("discovery.empty")} message={t("discovery.emptyMessage")} />;
  return (
    <ul className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => <li key={item.id} className="min-w-0"><DiscoveryCard item={item} /></li>)}
    </ul>
  );
}

function DiscoveryCard({ item }: { item: DiscoveryListing }) {
  const { t, locale } = useI18n();
  const artwork = discoveryArtwork(item);
  const { start, end } = discoveryTimes(item);
  const event = item.type === "Events";
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: DISCOVERY_ZONE });
  const dayLabel = (date: string, instant?: number) => `${day.format(new Date(`${date}T00:00:00Z`))}${instant === undefined ? "" : `, ${time.format(instant)}`}`;
  const date = event && item.date_start && (item.date_end && item.date_end !== item.date_start
    ? `${dayLabel(item.date_start, start)} – ${dayLabel(item.date_end, end)}`
    : `${dayLabel(item.date_start, start)}${end === undefined ? "" : start === undefined ? ` · ${t("discovery.endsAt", { time: time.format(end) })}` : ` – ${time.format(end)}`}`);
  const availability = !item.availability || /^(unknown|not confirmed)$/i.test(item.availability)
    ? t("discovery.availabilityUnknown") : item.availability;

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <Thumb src={artwork} alt={artwork ? t("discovery.artwork", { title: item.title }) : ""} seed={item.title}
        fit="contain" rounded="rounded-none" className="aspect-[16/7] w-full" />
      <div className="flex flex-1 flex-col gap-2 break-words p-3.5">
        <h2 className="font-heading text-md font-semibold leading-tight text-foreground">{item.title}</h2>
        {date && <p className="flex items-start gap-1.5 text-sm text-foreground">
          <CalendarDays size={15} className="mt-0.5 shrink-0 text-positive" aria-hidden />
          <span>{date}{start !== undefined || end !== undefined ? ` ${t("discovery.pacific")}` : ""}</span>
        </p>}
        <p className="flex items-start gap-1.5 text-sm text-foreground">
          <MapPin size={15} className="mt-0.5 shrink-0 text-positive" aria-hidden />
          <span>{item.location || t("discovery.locationUnknown")}
            {item.address && <span className="block text-xs text-muted-foreground">{item.address}</span>}
          </span>
        </p>
        <p className="text-sm text-muted-foreground"><span className="font-medium">{t("discovery.availability")}</span> {availability}</p>
        {item.summary && <p className="text-sm text-muted-foreground">{item.summary}</p>}
        <a href={item.source_url} target="_blank" rel="noreferrer" className="mt-auto inline-flex min-h-tap w-fit items-center gap-1.5 text-sm font-semibold text-positive underline-offset-4 hover:underline">
          {t("discovery.source")} <ExternalLink size={14} aria-hidden />
        </a>
      </div>
    </Card>
  );
}
