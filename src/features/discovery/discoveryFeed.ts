const DISCOVERY_ORIGIN = "https://compass-steppe-discovery.vercel.app";
export const DISCOVERY_FEED_URL = `${DISCOVERY_ORIGIN}/data.json`;
export const DISCOVERY_CACHE_KEY = "rc.discovery.public.v1";
export const DISCOVERY_STALE_MS = 48 * 60 * 60 * 1000;
export const DISCOVERY_ZONE = "America/Los_Angeles";

export interface DiscoveryListing {
  id: string;
  purpose: "Compass";
  type: "Events" | "Services-Offers";
  title: string;
  summary: string;
  location: string;
  areas: string[];
  address: string;
  availability: string;
  source_url: string;
  date_start: string | null;
  date_end: string | null;
  start_iso: string;
  end_iso: string;
  all_day: string;
}

interface DiscoverySnapshot {
  schema_version: 1;
  synthetic: false;
  captured_at: string;
  items: DiscoveryListing[];
}

export function discoveryDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+day) && day.toISOString().slice(0, 10) === value;
}

export function discoveryInstant(value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return;
  const time = Date.parse(value);
  if (discoveryDay(value.slice(0, 10)) && Number.isFinite(time)) return time;
}

function record(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  throw new Error("Invalid Discovery record");
}

export function publicSourceUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url;
  } catch {
    return;
  }
}

// Only the fields used by Compass are retained. Routing is required even for rows we discard.
export function parseDiscoverySnapshot(value: unknown, now = Date.now()): DiscoverySnapshot {
  const input = record(value);
  const capturedAt = typeof input.captured_at === "string" ? input.captured_at : "";
  const captured = discoveryInstant(capturedAt);
  if (input.schema_version !== 1 || input.synthetic !== false || !Array.isArray(input.items)
      || captured === undefined || captured > now + 5 * 60_000) {
    throw new Error("Invalid Discovery snapshot");
  }

  const items: DiscoveryListing[] = [];
  const ids = new Set<string>();
  for (const value of input.items) {
    const row = record(value);
    if (row.purpose !== "Compass" && row.purpose !== "Steppe") throw new Error("Missing Discovery route");
    if (row.purpose === "Steppe") continue;
    if (row.type !== "Events" && row.type !== "Services-Offers") throw new Error("Invalid Discovery listing type");

    const read = (key: string) => typeof row[key] === "string" ? row[key].trim() : "";
    const id = read("id");
    const title = read("title");
    const source = publicSourceUrl(read("source_url"));
    const startDay = read("date_start");
    const endDay = read("date_end");
    if (!id || !title || !source || ids.has(id)
        || !Array.isArray(row.areas) || !row.areas.every((area) => typeof area === "string")
        || (row.type === "Events" && (!discoveryDay(startDay) || (endDay && (!discoveryDay(endDay) || endDay < startDay))))) {
      throw new Error("Invalid Compass listing");
    }

    ids.add(id);
    items.push({
      id, title, purpose: "Compass", type: row.type, source_url: source.href, areas: row.areas,
      summary: read("summary"), location: read("location"), address: read("address"),
      availability: read("availability"), date_start: startDay || null, date_end: endDay || null,
      start_iso: read("start_iso"), end_iso: read("end_iso"), all_day: read("all_day"),
    });
  }

  return { schema_version: 1, synthetic: false, captured_at: capturedAt, items };
}

function cachedSnapshot(): DiscoverySnapshot | null {
  try {
    const value = localStorage.getItem(DISCOVERY_CACHE_KEY);
    return value ? parseDiscoverySnapshot(JSON.parse(value)) : null;
  } catch {
    return null;
  }
}

export async function loadDiscoverySnapshot(inMemory?: DiscoverySnapshot | null) {
  const lastVerified = () => {
    const stored = cachedSnapshot();
    return stored && (!inMemory || Date.parse(stored.captured_at) > Date.parse(inMemory.captured_at))
      ? stored : inMemory ?? null;
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(DISCOVERY_FEED_URL, {
      credentials: "omit", redirect: "error", cache: "no-store", signal: controller.signal,
    });
    if (!response.ok) throw new Error("Discovery feed unavailable");
    const snapshot = parseDiscoverySnapshot(await response.json());
    const previous = lastVerified();
    if (previous && Date.parse(previous.captured_at) > Date.parse(snapshot.captured_at)) {
      return { snapshot: previous, fallback: true };
    }
    try {
      localStorage.setItem(DISCOVERY_CACHE_KEY, JSON.stringify(snapshot));
    } catch {
      // The current snapshot is still usable when browser storage is disabled or full.
    }
    return { snapshot, fallback: false };
  } catch {
    return { snapshot: lastVerified(), fallback: true };
  } finally {
    clearTimeout(timeout);
  }
}

// The v1 feed has no image field. Discovery's public catalog binds these approved publisher
// assets to exact listings. Keep the source URL and occurrence checks when adding an association.
const APPROVED_ARTWORK = new Map([
  ["4f57c05580e1038e7907", ["https://www.towertheatre.org/event/america-in-pursuit-1-9-27", "2027-01-09", "tower-lara-thumb.png"]],
  ["48f8901e34eeaa3ccd9c", ["https://www.towertheatre.org/event/an-evening-with-david-sedaris-11-16-26", "2026-11-16", "tower-sedaris-thumb.jpg"]],
]);

export function discoveryArtwork(listing: DiscoveryListing): string | undefined {
  const match = APPROVED_ARTWORK.get(listing.id);
  if (listing.type === "Events" && match && listing.source_url === match[0] && listing.date_start === match[1]) {
    return `${DISCOVERY_ORIGIN}/${match[2]}`;
  }
}
