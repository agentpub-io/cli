import type { FetchLike } from "./api.js";
import { apiJson } from "./api.js";

export type SiteRow = { slug: string; title: string | null; siteUrl: string };

type SitesResponse = {
  sites?: Array<{ slug: string; title?: string | null; siteUrl: string }>;
};

// List the account's owned sites (requires a key). Projected to the fields the
// CLI shows: slug, title, url.
export async function listSites(
  fetchImpl: FetchLike,
  base: string,
  apiKey: string,
): Promise<SiteRow[]> {
  const res = (await apiJson(fetchImpl, base, "GET", "/api/v1/sites", {
    apiKey,
  })) as SitesResponse;
  return (res.sites ?? []).map((s) => ({
    slug: s.slug,
    title: s.title ?? null,
    siteUrl: s.siteUrl,
  }));
}

// Resolve a slug to its live URL from the owner's site list, falling back to
// the conventional subdomain URL when the slug is not (yet) in the list.
export async function resolveSiteUrl(
  fetchImpl: FetchLike,
  base: string,
  apiKey: string | undefined,
  slug: string,
): Promise<string> {
  if (apiKey) {
    const match = (await listSites(fetchImpl, base, apiKey)).find(
      (s) => s.slug === slug,
    );
    if (match) return match.siteUrl;
  }
  const host = base.replace(/^https?:\/\//, "");
  return `https://${slug}.${host}/`;
}
