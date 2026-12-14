import type { Business, EventItem, Resource } from "@/lib/types";
import { eventStartToUtc } from "@/lib/calendar";
import { DISCOVERY_ZONE, discoveryInstant, publicSourceUrl, type DiscoveryListing } from "./discoveryFeed";

export type DiscoveryLocation = "redmond" | "nearby" | "regional" | "all";

export function discoveryCuratedState<T>(query: {
  data: T | undefined;
  isError: boolean;
  isPaused: boolean;
  isFetching: boolean;
}): { state: "ready"; data: T } | { state: "loading" } | { state: "unavailable" } {
  // Missing curated data cannot confirm that a public listing is not a duplicate or cancellation.
  if (query.isError || query.isPaused) return { state: "unavailable" };
  if (query.data !== undefined) return { state: "ready", data: query.data };
  return { state: query.isFetching ? "loading" : "unavailable" };
}

const pacificCalendar = new Intl.DateTimeFormat("en-US", {
  timeZone: DISCOVERY_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

function pacificDay(time: number): string {
  const parts = pacificCalendar.formatToParts(time);
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function discoveryTimes(item: DiscoveryListing) {
  if (/^(true|yes|1)$/i.test(item.all_day)) return {};
  const start = discoveryInstant(item.start_iso);
  const end = discoveryInstant(item.end_iso);
  return {
    start: start !== undefined && pacificDay(start) === item.date_start ? start : undefined,
    end: end !== undefined && pacificDay(end) === (item.date_end ?? item.date_start)
        && (start === undefined || start <= end) ? end : undefined,
  };
}

export function visibleDiscoveryEvent(item: DiscoveryListing, now: number): boolean {
  const { end } = discoveryTimes(item);
  // A date-only listing remains usable through its last recorded Pacific date.
  // No end time or continuous opening hours are assumed.
  return end !== undefined ? now < end : (item.date_end ?? item.date_start ?? "") >= pacificDay(now);
}

function titleKey(text = ""): string {
  return text.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function locationGroup(item: DiscoveryListing): Exclude<DiscoveryLocation, "all"> {
  const places = item.location.split(";").map((place) => place.trim().toLowerCase())
    .filter((place) => place && !/^(unknown|not confirmed|not stated)$/.test(place));
  if (places.includes("redmond")) return "redmond";
  // The area slug can group a nearby town under Redmond. For services, it cannot
  // establish that a provider serves Redmond. The published place names do that.
  if (places.length && item.areas.includes("redmond")) return "nearby";
  return "regional";
}

export function discoveryLocationFilter(items: DiscoveryListing[], location: DiscoveryLocation) {
  const order = { redmond: 0, nearby: 1, regional: 2 };
  return items
    .filter((item) => location === "all" || locationGroup(item) === location)
    .sort((a, b) => order[locationGroup(a)] - order[locationGroup(b)]
      || (a.date_start ?? "").localeCompare(b.date_start ?? "")
      || (discoveryTimes(a).start ?? Infinity) - (discoveryTimes(b).start ?? Infinity)
      || a.title.localeCompare(b.title));
}

function sourceKey(text = ""): string {
  const url = publicSourceUrl(text);
  if (!url) return "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_|^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return `${url.host.replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}${url.search}`;
}

function streetKey(address = ""): string {
  const street = (address.match(/(?:^|,\s*)(\d+\s+[^,]+)/)?.[1] ?? "");
  return titleKey(street)
    .replace(/\bavenue\b/g, "ave").replace(/\bstreet\b/g, "st")
    .replace(/\broad\b/g, "rd").replace(/\bdrive\b/g, "dr");
}

export function matchesCuratedEvent(item: DiscoveryListing, event: EventItem): boolean {
  if (event.approvalStatus === "pending") return false;
  // The curated data source returns Pacific wall-clock values without an offset.
  const nativeStart = discoveryInstant(event.startAt) ?? +eventStartToUtc(event.startAt);
  if (!Number.isFinite(nativeStart) || pacificDay(nativeStart) !== item.date_start) return false;
  const a = titleKey(item.title);
  const b = titleKey(event.title);
  const sameTitle = a === b || (locationGroup(item) === "redmond"
    && a.replace(/^redmond /, "") === b.replace(/^redmond /, ""));
  if (!sameTitle) return false;

  const { start } = discoveryTimes(item);
  if (start !== undefined && start !== nativeStart) return false;
  const street = streetKey(item.address);
  const nativeStreet = streetKey(event.address) || streetKey(event.venueName);
  if (street && nativeStreet && street === nativeStreet) return true;
  if (sourceKey(item.source_url) === sourceKey(event.linkCta?.url)) return true;
  if (street && nativeStreet) return false;
  return start !== undefined && start === nativeStart;
}

export function matchesCuratedService(item: DiscoveryListing, resources: Resource[], businesses: Business[]): boolean {
  const source = sourceKey(item.source_url);
  const title = titleKey(item.title);
  const street = streetKey(item.address);
  const samePlace = (address?: string) => Boolean(street && street === streetKey(address));
  return resources.some((resource) =>
    (title === titleKey(resource.name) && (source === sourceKey(resource.url) || samePlace(resource.address)))
    || (source.includes("/") && source === sourceKey(resource.url)),
  ) || businesses.some((business) =>
    source === sourceKey(business.website)
    || (title === titleKey(business.name) && !business.hideAddress && samePlace(business.address)),
  );
}
