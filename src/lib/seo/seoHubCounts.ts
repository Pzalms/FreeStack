import { CATALOG_NO_CARD_OFFERS } from './catalogStats.ts';

/**
 * Lightweight count constants for decision hubs and curated homepage lists so
 * `HomePage.tsx` does not import the full `src/lib/seo/seoHubs.ts` payload
 * into the initial client bundle.
 *
 * `seoHubCounts.test.ts` asserts these values match `ALTERNATIVE_HUBS.length`,
 * `COMPARISON_HUBS.length`, `STACK_BLUEPRINTS.length`, and the live predicate
 * counts from `SEO_COLLECTIONS` against `data/offers/**`.
 */
export const ALTERNATIVE_HUBS_COUNT = 41;
export const COMPARISON_HUBS_COUNT = 31;
export const STACK_BLUEPRINTS_COUNT = 29;

export const HOME_CURATED_STACK_COUNTS = {
  noCreditCard: CATALOG_NO_CARD_OFFERS,
  freeLlmApis: 67,
  officialMcpServers: 456,
  noApiKeyApis: 1_152,
  corsEnabledApis: 1_100,
  freeDatabasesNoCard: 124,
} as const;
