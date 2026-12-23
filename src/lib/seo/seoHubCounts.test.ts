import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadOffersFromDisk } from '../data/nodeLoader.ts';
import { SEO_COLLECTIONS } from './collections.ts';
import {
  ALTERNATIVE_HUBS,
  COMPARISON_HUBS,
  STACK_BLUEPRINTS,
} from './seoHubs.ts';
import {
  ALTERNATIVE_HUBS_COUNT,
  COMPARISON_HUBS_COUNT,
  HOME_CURATED_STACK_COUNTS,
  STACK_BLUEPRINTS_COUNT,
} from './seoHubCounts.ts';

describe('seoHubCounts drift guard', () => {
  it('matches ALTERNATIVE_HUBS, COMPARISON_HUBS, and STACK_BLUEPRINTS lengths', () => {
    assert.equal(ALTERNATIVE_HUBS_COUNT, ALTERNATIVE_HUBS.length);
    assert.equal(COMPARISON_HUBS_COUNT, COMPARISON_HUBS.length);
    assert.equal(STACK_BLUEPRINTS_COUNT, STACK_BLUEPRINTS.length);
  });

  it('matches exact live predicate counts from SEO_COLLECTIONS and data/offers', () => {
    const offers = loadOffersFromDisk();
    const countForSlug = (slug: string): number => {
      const col = SEO_COLLECTIONS.find((c) => c.slug === slug);
      assert.ok(col, `Missing SEO collection "${slug}"`);
      return offers.filter((o) => col.matchesOffer(o)).length;
    };

    assert.equal(HOME_CURATED_STACK_COUNTS.noCreditCard, countForSlug('no-credit-card'));
    assert.equal(HOME_CURATED_STACK_COUNTS.freeLlmApis, countForSlug('free-llm-apis'));
    assert.equal(HOME_CURATED_STACK_COUNTS.officialMcpServers, countForSlug('official-mcp-servers'));
    assert.equal(HOME_CURATED_STACK_COUNTS.noApiKeyApis, countForSlug('no-api-key-apis'));
    assert.equal(HOME_CURATED_STACK_COUNTS.corsEnabledApis, countForSlug('cors-enabled-apis'));
    assert.equal(HOME_CURATED_STACK_COUNTS.freeDatabasesNoCard, countForSlug('free-databases-no-card'));

    const siteFacts = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'data/site-facts.json'), 'utf8')
    ) as { catalogMetrics: { noCreditCardOffers: number; highlights: Record<string, number> } };

    assert.equal(
      HOME_CURATED_STACK_COUNTS.noCreditCard,
      siteFacts.catalogMetrics.noCreditCardOffers
    );
    assert.equal(
      HOME_CURATED_STACK_COUNTS.officialMcpServers,
      siteFacts.catalogMetrics.highlights.officialMcpServers
    );
    assert.equal(
      HOME_CURATED_STACK_COUNTS.noApiKeyApis,
      siteFacts.catalogMetrics.highlights.noApiKeyPublicApis
    );
    assert.equal(
      HOME_CURATED_STACK_COUNTS.corsEnabledApis,
      siteFacts.catalogMetrics.highlights.corsEnabledPublicApis
    );
    assert.equal(
      HOME_CURATED_STACK_COUNTS.freeDatabasesNoCard,
      siteFacts.catalogMetrics.highlights.freeDatabasesNoCard
    );
  });
});
