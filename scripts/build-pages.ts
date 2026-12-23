import { execSync } from 'node:child_process';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildPickerIndexPayload } from '../src/lib/compare/pickerSchema.ts';
import {
  loadCategoriesFromDisk,
  loadOffersFromDisk,
  loadSourceRegistryFromDisk,
} from '../src/lib/data/nodeLoader.ts';
import {
  LIST_PAGE_SIZE,
  categoryPageCount,
  categoryPagePath,
  parseCategoryPagePath,
} from '../src/lib/data/pagination.ts';
import { getStaticDetailBucketId } from '../src/lib/data/staticCatalogFallback.ts';
import { SEO_COLLECTIONS, getSeoCollectionBySlug } from '../src/lib/seo/collections.ts';
import {
  ALTERNATIVE_HUBS,
  COMPARISON_HUBS,
  STACK_BLUEPRINTS,
} from '../src/lib/seo/seoHubs.ts';
import {
  buildContentSecurityPolicy,
  extractInlineCspHashes,
} from '../src/lib/server/contentSecurityPolicy.ts';
import { createApp } from '../src/lib/server/createApp.ts';
import { LEGACY_REDIRECTS } from '../src/lib/server/legacyRedirects.ts';
import { injectHtmlMeta, resolveRouteMeta } from '../src/lib/server/htmlMeta.ts';
import { OfferCatalogIndex, toCardOffer } from '../src/lib/server/offerCatalogIndex.ts';
import {
  buildRouteBootstrap,
  runOffersListQuery,
  serializeRouteBootstrap,
} from '../src/lib/server/routeBootstrap.ts';
import { buildHomeSsrAsideHtml, buildRouteSsrSnapshot } from '../src/lib/server/ssrSnapshot.ts';
import { buildStateReportCsv, computeStateReportStats } from '../src/lib/seo/stateReportStats.ts';
import { buildBadgeIndex } from '../src/lib/seo/badgeIndex.ts';
import { buildCollectionSummaries } from '../src/lib/seo/collectionSummary.ts';
import {
  buildHreflangAlternates,
  buildI18nSitemapXml,
  getLocaleUrlPath,
  groupApprovedLocalesByRoute,
  injectHreflangIntoHtml,
  loadLocalizedEntries,
  renderLocalizedPageHtml,
} from '../src/lib/seo/i18n.ts';
import type { CategorySlug, Offer } from '../src/types/resource.ts';
import { validateSiteUrl } from '../src/lib/server/securityUtils.ts';

const ROOT_DIR = process.cwd();
const OUT_DIR = path.join(ROOT_DIR, 'dist-pages');
// Canonical origin must never diverge between pre-rendered canonicals and the
// generated sitemap/discovery documents: a set SITE_URL is strictly validated
// (https origin required); unset falls back to the production origin by design.
const RAW_SITE_URL = (process.env.SITE_URL ?? '').trim();
const SITE_URL = RAW_SITE_URL
  ? validateSiteUrl(RAW_SITE_URL, true, true)
  : 'https://thefreestack.com';

// Cloudflare Pages hard deployment limits
const CF_MAX_FILES = 20_000;
const CF_MAX_FILE_BYTES = 25 * 1024 * 1024;

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function writeFileEnsureDir(filePath: string, content: string | Buffer): void {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, content);
}

function walkFiles(dir: string, acc: Array<{ path: string; size: number }> = []): Array<{ path: string; size: number }> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, acc);
    } else if (entry.isFile()) {
      acc.push({ path: full, size: fs.statSync(full).size });
    }
  }
  return acc;
}

/**
 * Single-origin guard: every <loc> in the emitted sitemap (index children
 * included) must live on the canonical SITE_URL origin. Fails the build if a
 * future change starts emitting a second origin (host split-brain).
 */
function assertSitemapSingleOrigin(): number {
  const readLocs = (xml: string): string[] =>
    [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  const indexPath = path.join(OUT_DIR, 'sitemap.xml');
  const indexXml = fs.readFileSync(indexPath, 'utf-8');
  let locs: string[];
  if (indexXml.includes('<sitemapindex')) {
    locs = [];
    for (const childLoc of readLocs(indexXml)) {
      if (!childLoc.startsWith(SITE_URL)) {
        throw new Error(`Sitemap index child off-origin: ${childLoc} (expected ${SITE_URL})`);
      }
      const childRel = childLoc.slice(SITE_URL.length).replace(/^\/+/, '');
      locs.push(...readLocs(fs.readFileSync(path.join(OUT_DIR, childRel), 'utf-8')));
    }
  } else {
    locs = readLocs(indexXml);
  }
  const offOrigin = locs.find((loc) => loc !== SITE_URL && !loc.startsWith(`${SITE_URL}/`));
  if (offOrigin) {
    throw new Error(`Sitemap URL off-origin: ${offOrigin} (expected ${SITE_URL})`);
  }
  return locs.length;
}

async function emitServerDiscoveryEndpoints(
  offers: Offer[],
  categories: ReturnType<typeof loadCategoriesFromDisk>,
  sourceRegistry: ReturnType<typeof loadSourceRegistryFromDisk>
): Promise<void> {
  const { app } = createApp({
    rootDir: ROOT_DIR,
    isProduction: true,
    siteUrl: SITE_URL,
    strictSiteUrl: true,
    denyFraming: true,
    offers,
    categories,
    sourceRegistry,
    enableRateLimits: false,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const endpoints: Array<{ urlPath: string; outPath: string }> = [
      { urlPath: '/robots.txt', outPath: 'robots.txt' },
      { urlPath: '/sitemap.xml', outPath: 'sitemap.xml' },
      { urlPath: '/sitemaps/pages.xml', outPath: 'sitemaps/pages.xml' },
      { urlPath: '/sitemaps/offers-mcp.xml', outPath: 'sitemaps/offers-mcp.xml' },
      { urlPath: '/sitemaps/offers-apis.xml', outPath: 'sitemaps/offers-apis.xml' },
      { urlPath: '/sitemaps/offers-rest.xml', outPath: 'sitemaps/offers-rest.xml' },
      { urlPath: '/llms.txt', outPath: 'llms.txt' },
      { urlPath: '/llms-full.txt', outPath: 'llms-full.txt' },
      { urlPath: '/changelog.xml', outPath: 'changelog.xml' },
      { urlPath: '/.well-known/ai-catalog.json', outPath: '.well-known/ai-catalog.json' },
      { urlPath: '/.well-known/api-catalog', outPath: '.well-known/api-catalog' },
      { urlPath: '/.well-known/openapi.json', outPath: '.well-known/openapi.json' },
      { urlPath: '/.well-known/mcp/server-card.json', outPath: '.well-known/mcp/server-card.json' },
      { urlPath: '/.well-known/agent-skills/index.json', outPath: '.well-known/agent-skills/index.json' },
      { urlPath: '/.well-known/oauth-protected-resource', outPath: '.well-known/oauth-protected-resource' },
      { urlPath: '/.well-known/ard.json', outPath: '.well-known/ard.json' },
      { urlPath: '/.well-known/brand-facts.json', outPath: '.well-known/brand-facts.json' },
      { urlPath: '/api/health', outPath: 'api/health' },
      { urlPath: '/api/quality-report', outPath: 'api/quality-report' },
    ];

    for (const ep of endpoints) {
      const res = await fetch(`${baseUrl}${ep.urlPath}`, {
        headers: { 'Accept-Encoding': 'identity' },
      });
      if (!res.ok) {
        throw new Error(`Failed to generate static endpoint ${ep.urlPath}: HTTP ${res.status}`);
      }
      const body = Buffer.from(await res.arrayBuffer());
      writeFileEnsureDir(path.join(OUT_DIR, ep.outPath), body);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function buildHeadersFile(baseHtml: string): string {
  const { styleHashes } = extractInlineCspHashes(baseHtml);
  const csp = buildContentSecurityPolicy({
    isProduction: true,
    denyFraming: true,
    scriptHashes: [],
    styleHashes,
  });

  return [
    '# FreeStack — Cloudflare Pages Security, SEO & Edge Caching Headers',
    '# Generated automatically by scripts/build-pages.ts (zero unsafe-inline script CSP)',
    '',
    '/*',
    `  Content-Security-Policy: ${csp}`,
    '  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    '  Cross-Origin-Opener-Policy: same-origin',
    // NOTE: no global Cross-Origin-Resource-Policy here. Cloudflare merges
    // duplicate headers across matching _headers rules, so a global
    // `same-origin` would combine with the OG/discovery `cross-origin`
    // rules below into `same-origin, cross-origin` (verified live
    // 2026-12-16). CORP isolation for HTML is covered by the CSP above;
    // public preview/discovery assets keep their explicit cross-origin rules.
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/logos/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/fonts/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/.webmcp/*',
    '  Cache-Control: public, max-age=86400',
    '  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '',
    '/badges/*',
    '  Content-Type: image/svg+xml; charset=utf-8',
    '  Cache-Control: public, max-age=86400',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/badge/*',
    '  Content-Type: image/svg+xml; charset=utf-8',
    '  Cache-Control: public, max-age=3600, s-maxage=86400',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '  X-Content-Type-Options: nosniff',
    '',
    '/og-image.png',
    '  Content-Type: image/png',
    '  Cache-Control: public, max-age=86400',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/og/*',
    '  Content-Type: image/png',
    '  Cache-Control: public, max-age=86400',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/_data/*',
    '  Cache-Control: public, max-age=3600, stale-while-revalidate=86400',
    '  Content-Type: application/json; charset=utf-8',
    '  X-Robots-Tag: noindex, nofollow',
    '',
    '/search',
    '  X-Robots-Tag: noindex, follow',
    '',
    '/search/*',
    '  X-Robots-Tag: noindex, follow',
    '',
    '/saved',
    '  X-Robots-Tag: noindex, follow',
    '',
    '/saved/*',
    '  X-Robots-Tag: noindex, follow',
    '',
    '/404.html',
    '  X-Robots-Tag: noindex, follow',
    '',
    '/api/health',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: no-store',
    '  X-Robots-Tag: noindex, nofollow',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/api/quality-report',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  X-Robots-Tag: noindex, nofollow',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/ai-catalog.json',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/ard.json',
    '  Content-Type: application/json; charset=utf-8',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '  Cache-Control: public, max-age=3600',
    '',
    '/.well-known/brand-facts.json',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/api-catalog',
    '  Content-Type: application/linkset+json; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/openapi.json',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/mcp/server-card.json',
    '  Content-Type: application/mcp-server-card+json; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/agent-skills/index.json',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/agent-skills/freestack-catalog-search/SKILL.md',
    '  Content-Type: text/markdown; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/oauth-protected-resource',
    '  Content-Type: application/json; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/auth.md',
    '  Content-Type: text/markdown; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/.well-known/security.txt',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/robots.txt',
    '  Cache-Control: public, max-age=3600',
    '',
    '/sitemap.xml',
    '  Cache-Control: public, max-age=3600',
    '',
    '/sitemaps/*',
    '  Cache-Control: public, max-age=3600',
    '',
    '/llms.txt',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/llms-full.txt',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
    '/changelog.xml',
    '  Content-Type: application/rss+xml; charset=utf-8',
    '  Cache-Control: public, max-age=3600',
    '  Access-Control-Allow-Origin: *',
    '  Cross-Origin-Resource-Policy: cross-origin',
    '',
  ].join('\n');
}

async function main() {
  const startedAt = Date.now();
  console.log(`[build:pages] Starting Cloudflare Pages static build (SITE_URL=${SITE_URL})...`);

  // 1. Clean output directory and run bootstrap + home SSR + Vite static client build
  fs.rmSync(OUT_DIR, { recursive: true, force: true });

  const buildEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    VITE_STATIC_PAGES: 'true',
  };

  execSync('npx tsx scripts/build-bootstrap.ts', { stdio: 'inherit', env: buildEnv });
  execSync('npx tsx scripts/build-home-ssr.ts', { stdio: 'inherit', env: buildEnv });
  execSync('npx vite build --outDir dist-pages', { stdio: 'inherit', env: buildEnv });

  // Strip internal AI Studio attachment directory if present in public/
  const leakedAistudioDir = path.join(OUT_DIR, 'assets', 'aistudio');
  if (fs.existsSync(leakedAistudioDir)) {
    fs.rmSync(leakedAistudioDir, { recursive: true, force: true });
    console.log('[build:pages] Stripped public/assets/aistudio from dist-pages/.');
  }

  // 2. Load catalog and build index
  const categories = loadCategoriesFromDisk(ROOT_DIR);
  const sourceRegistry = loadSourceRegistryFromDisk(ROOT_DIR);
  const offers = loadOffersFromDisk(ROOT_DIR);
  const catalogIndex = new OfferCatalogIndex(offers, categories);
  const offerBySlug = catalogIndex.fullBySlug;
  const categoryBySlug = catalogIndex.categoryBySlug;

  const baseTemplatePath = path.join(OUT_DIR, 'index.html');
  const baseTemplateHtml = fs.readFileSync(baseTemplatePath, 'utf-8');
  const homeSsrBodyPath = path.join(ROOT_DIR, 'src', 'lib', 'server', 'homeSsrBody.html');
  const homeSsrBody = fs.existsSync(homeSsrBodyPath)
    ? fs.readFileSync(homeSsrBodyPath, 'utf-8').trim()
    : '';
  const homeSsrAside = buildHomeSsrAsideHtml({
    categories,
    offers: catalogIndex.fullOffers,
  });

  // 3. Emit exact Express-parity discovery & JSON metadata endpoints
  await emitServerDiscoveryEndpoints(offers, categories, sourceRegistry);
  const sitemapUrlCount = assertSitemapSingleOrigin();
  console.log(`[build:pages] Sitemap single-origin check passed (${sitemapUrlCount} URLs on ${SITE_URL}).`);

  // Strictly gate localized pages on human reviewStatus === "approved"
  const approvedI18nEntries = loadLocalizedEntries(ROOT_DIR);
  const approvedLocalesByRoute = groupApprovedLocalesByRoute(approvedI18nEntries);

  // 4. Emit static client catalog index + 200 hash-sharded offer detail buckets
  const dataDir = path.join(OUT_DIR, '_data');
  const detailsDir = path.join(dataDir, 'details');
  ensureDir(detailsDir);

  const indexOffers: Offer[] = offers.map((offer) => {
    const projected = toCardOffer(offer);
    const { _card: _omitCard, ...offerWithoutCardMeta } = projected;
    // Preserve full classification.tags & eligibility.regions so client-side
    // OfferCatalogIndex runs identical MCP, AI, API, and collection filters.
    return {
      ...offerWithoutCardMeta,
      classification: {
        ...offerWithoutCardMeta.classification,
        tags: offer.classification.tags,
      },
      eligibility: {
        ...offerWithoutCardMeta.eligibility,
        regions: offer.eligibility.regions,
      },
    };
  });
  writeFileEnsureDir(path.join(dataDir, 'catalog-index.json'), JSON.stringify(indexOffers));
  const pickerIndexBuf = Buffer.from(
    JSON.stringify(buildPickerIndexPayload(catalogIndex.fullOffers)),
    'utf-8'
  );
  const pickerIndexRawKB = (pickerIndexBuf.byteLength / 1024).toFixed(1);
  const pickerIndexGzipKB = (zlib.gzipSync(pickerIndexBuf, { level: 9 }).byteLength / 1024).toFixed(1);
  writeFileEnsureDir(path.join(dataDir, 'picker-index.json'), pickerIndexBuf);
  const reportStats = computeStateReportStats(offers, categories);
  writeFileEnsureDir(
    path.join(dataDir, 'free-tier-state-2026.json'),
    JSON.stringify(reportStats, null, 2)
  );
  writeFileEnsureDir(
    path.join(dataDir, 'free-tier-state-2026.csv'),
    buildStateReportCsv(reportStats)
  );
  const badgeIndex = buildBadgeIndex(offers, SEO_COLLECTIONS);
  writeFileEnsureDir(path.join(dataDir, 'badge-index.json'), JSON.stringify(badgeIndex));
  const collectionSummaries = buildCollectionSummaries(offers, SEO_COLLECTIONS);
  writeFileEnsureDir(
    path.join(dataDir, 'collection-summaries.json'),
    JSON.stringify(collectionSummaries),
  );

  const detailBuckets = new Map<string, Record<string, { offer: Offer; related: Offer[] }>>();
  for (const offer of offers) {
    const slug = offer.identity.slug;
    const detail = catalogIndex.getOfferDetail(slug, 3);
    if (!detail) continue;
    const bucketId = getStaticDetailBucketId(slug);
    let bucket = detailBuckets.get(bucketId);
    if (!bucket) {
      bucket = {};
      detailBuckets.set(bucketId, bucket);
    }
    bucket[slug] = detail;
  }
  for (const [bucketId, bucketObj] of detailBuckets.entries()) {
    writeFileEnsureDir(path.join(detailsDir, `${bucketId}.json`), JSON.stringify(bucketObj));
  }

  // 5. Pre-render every canonical route with full SEO meta, JSON-LD, SSR snapshot, and route bootstrap
  const renderRoute = (pathname: string): string => {
    const meta = resolveRouteMeta(
      pathname,
      false,
      SITE_URL,
      offerBySlug,
      categoryBySlug,
      catalogIndex.fullOffers
    );

    const bootstrap = buildRouteBootstrap({ pathname, offerBySlug, catalogIndex });
    const routeDataJson = bootstrap ? serializeRouteBootstrap(bootstrap) : null;

    let pageOffers: Offer[] | undefined;
    const categoryLocation = parseCategoryPagePath(pathname);
    if (categoryLocation && categoryBySlug.has(categoryLocation.slug as CategorySlug)) {
      const window = runOffersListQuery(catalogIndex, {
        queryString: `category=${categoryLocation.slug}&sort=relevance`,
        limit: LIST_PAGE_SIZE,
        offset: (Math.max(1, categoryLocation.page) - 1) * LIST_PAGE_SIZE,
      });
      if (window) pageOffers = window.items;
    } else if (pathname.startsWith('/collections/')) {
      const colSlug = pathname.slice('/collections/'.length).replace(/\/+$/, '');
      const col = getSeoCollectionBySlug(colSlug);
      if (col) {
        const window = runOffersListQuery(catalogIndex, {
          queryString: col.apiQueryString,
          limit: 24,
          offset: 0,
        });
        if (window) pageOffers = window.items;
      }
    }

    if (pathname === '/' && homeSsrBody) {
      return injectHtmlMeta(baseTemplateHtml, meta, homeSsrBody, {
        isHomeSsr: true,
        ssrAsideHtml: homeSsrAside,
        ...(routeDataJson ? { routeDataJson } : {}),
      });
    }

    const ssrSnapshot = buildRouteSsrSnapshot({
      pathname,
      categories,
      offers: catalogIndex.fullOffers,
      offerBySlug,
      categoryBySlug,
      categoryCounts: catalogIndex.categoryCounts,
      ...(pageOffers ? { pageOffers } : {}),
    });

    return injectHtmlMeta(baseTemplateHtml, meta, ssrSnapshot, {
      ...(routeDataJson ? { routeDataJson } : {}),
    });
  };

  let htmlCount = 0;
  const writeRouteHtml = (routePath: string, customOutputFile?: string) => {
    let html = renderRoute(routePath);
    const hreflangAlternates = buildHreflangAlternates(
      routePath,
      approvedLocalesByRoute,
      SITE_URL
    );
    if (hreflangAlternates.length > 0) {
      html = injectHreflangIntoHtml(html, hreflangAlternates);
    }
    // Single-origin guard: a pre-rendered canonical on any other origin would
    // split indexing signals across hosts. Fail the build instead of shipping it.
    const canonicalMatch = /<link rel="canonical" href="([^"]+)"/.exec(html);
    if (canonicalMatch) {
      const href = canonicalMatch[1];
      if (href !== SITE_URL && !href.startsWith(`${SITE_URL}/`)) {
        throw new Error(
          `Pre-rendered canonical off-origin for ${routePath}: ${href} (expected ${SITE_URL})`
        );
      }
    }
    // Flat-file output (e.g. category/ai-ml.html): Cloudflare Pages serves
    // extensionless URLs directly at HTTP 200. Directory indexes
    // (category/ai-ml/index.html) instead force a 308 redirect from the
    // canonical no-slash URL to the slash form on every crawler/social hit.
    const outFile =
      customOutputFile ??
      (routePath === '/'
        ? path.join(OUT_DIR, 'index.html')
        : path.join(OUT_DIR, `${routePath.replace(/^\/+/, '')}.html`));
    writeFileEnsureDir(outFile, html);
    htmlCount += 1;
  };

  // Static app routes
  const staticRoutes = [
    '/',
    '/explore',
    '/collections',
    '/categories',
    '/learning',
    '/students',
    '/changelog',
    '/alternatives',
    '/compare',
    '/stacks',
    '/reports/free-tier-state-2026',
    '/badge',
    '/for-providers',
    '/status',
    '/submit',
    '/about',
    '/contact',
    '/methodology',
    '/privacy',
    '/privacy-requests',
    '/terms',
    '/design-system',
    '/search',
    '/saved',
  ];
  for (const route of staticRoutes) {
    writeRouteHtml(route);
  }

  // 12 Curated SEO Collections
  for (const col of SEO_COLLECTIONS) {
    writeRouteHtml(`/collections/${col.slug}`);
  }

  // Free Alternative Hubs (12)
  for (const hub of ALTERNATIVE_HUBS) {
    writeRouteHtml(`/alternatives/${hub.slug}`);
  }

  // Head-to-Head Comparison Hubs (10)
  for (const hub of COMPARISON_HUBS) {
    writeRouteHtml(`/compare/${hub.slug}`);
  }

  // $0 Starter Stack Blueprints (4)
  for (const stack of STACK_BLUEPRINTS) {
    writeRouteHtml(`/stacks/${stack.slug}`);
  }

  // 11 Categories + all crawlable paginated pages
  for (const cat of categories) {
    writeRouteHtml(`/category/${cat.slug}`);
    const count = catalogIndex.categoryCounts[cat.slug] ?? 0;
    const totalPages = categoryPageCount(count);
    for (let page = 2; page <= totalPages; page += 1) {
      writeRouteHtml(categoryPagePath(cat.slug, page));
    }
  }

  // All offers
  for (const offer of offers) {
    if (!/^[a-z0-9-]+$/.test(offer.identity.slug)) continue;
    writeRouteHtml(`/offer/${offer.identity.slug}`);
  }

  // Cloudflare Pages native 404.html
  writeRouteHtml('/404', path.join(OUT_DIR, '404.html'));

  // Emit ONLY human-approved localized pages + sitemaps/i18n.xml (zero draft leakage)
  if (approvedI18nEntries.length > 0) {
    for (const entry of approvedI18nEntries) {
      const localesForRoute = approvedLocalesByRoute.get(entry.route) ?? [];
      const localizedHtml = renderLocalizedPageHtml(
        baseTemplateHtml,
        entry,
        localesForRoute,
        SITE_URL
      );
      const localizedPath = getLocaleUrlPath(entry.locale, entry.route);
      writeFileEnsureDir(
        path.join(OUT_DIR, `${localizedPath.replace(/^\/+/, '')}.html`),
        localizedHtml
      );
      htmlCount += 1;
    }

    const i18nSitemapXml = buildI18nSitemapXml(approvedI18nEntries, SITE_URL);
    writeFileEnsureDir(path.join(OUT_DIR, 'sitemaps', 'i18n.xml'), i18nSitemapXml);

    const sitemapIndexPath = path.join(OUT_DIR, 'sitemap.xml');
    const sitemapIndexXml = fs.readFileSync(sitemapIndexPath, 'utf-8');
    const i18nEntryXml = `  <sitemap>\n    <loc>${SITE_URL}/sitemaps/i18n.xml</loc>\n  </sitemap>\n`;
    if (sitemapIndexXml.includes('</sitemapindex>') && !sitemapIndexXml.includes('/sitemaps/i18n.xml')) {
      fs.writeFileSync(
        sitemapIndexPath,
        sitemapIndexXml.replace('</sitemapindex>', `${i18nEntryXml}</sitemapindex>`)
      );
    }
  }
  console.log(
    `[build:pages] i18n: ${approvedI18nEntries.length} approved localized page(s) emitted (drafts excluded).`
  );

  // 6. Write Cloudflare Pages _headers with strict hash-based CSP & edge cache rules,
  //    plus _routes.json. Page-like paths invoke functions/_middleware.js for
  //    Markdown-for-Agents negotiation (Accept: text/markdown), 404/query
  //    X-Robots-Tag noindex, and host consolidation; static assets and
  //    discovery documents are excluded via _routes.json `exclude` (which
  //    always takes priority over `include`) so they cost no Function
  //    invocations. History: the middleware was fully excluded after launch
  //    because every HTML page routing through Functions burned the shared
  //    100,000 requests/day Workers Free quota under crawler traffic
  //    (~50k requests/day observed in the first 3 days). It is re-enabled for
  //    pages only, with the project set to fail open (verified in the API:
  //    deployment_configs fail_open=true for production and preview), so if
  //    the allowance is ever exhausted static assets keep serving and only
  //    Markdown conversion degrades. Zone-level www->apex redirect and
  //    Pages Access on *.pages.dev remain as independent consolidation layers.
  writeFileEnsureDir(path.join(OUT_DIR, '_headers'), buildHeadersFile(baseTemplateHtml));
  writeFileEnsureDir(
    path.join(OUT_DIR, '_routes.json'),
    `${JSON.stringify(
      {
        version: 1,
        include: ['/*'],
        // Middleware runs for page-like paths only (Markdown negotiation,
        // 404/query noindex, host consolidation). Static assets and
        // discovery documents are excluded so they cost no Function
        // invocations. The Pages project is set to fail open, so if the
        // daily Functions allowance is ever exhausted, static assets keep
        // serving; only Markdown conversion degrades.
        exclude: [
          '/assets/*',
          '/_data/*',
          '/fonts/*',
          '/logos/*',
          '/og/*',
          '/sitemaps/*',
          '/.well-known/*',
          '/api/*',
          '/*.json',
          '/*.txt',
          '/*.xml',
          '/*.md',
          '/*.css',
          '/*.js',
          '/*.png',
          '/*.jpg',
          '/*.jpeg',
          '/*.gif',
          '/*.webp',
          '/*.ico',
          '/*.woff2',
          '/*.woff',
          '/*.webmanifest',
          '/*.pdf',
          '/badges/*',
          '/robots.txt',
          '/sitemap.xml',
          '/llms.txt',
          '/llms-full.txt',
          '/changelog.xml',
          '/favicon.ico',
          '/favicon.svg',
          '/apple-touch-icon.png',
          '/icon-192.png',
          '/icon-512.png',
          '/manifest.webmanifest',
          '/_headers',
          '/_routes.json',
          '/_redirects',
        ],
      },
      null,
      2
    )}\n`
  );

  // 6b. Codified redirects (query strings are preserved by Pages by default):
  // /index.html collapses to /, category page/1 duplicates collapse to the hub,
  // and permanently retired routes 301 to their canonical successors.
  const redirectsLines = [
    '# FreeStack — generated by scripts/build-pages.ts (do not edit by hand)',
    '/index.html / 301',
    ...categories.map(
      (cat) => `/category/${encodeURIComponent(cat.slug)}/page/1 /category/${encodeURIComponent(cat.slug)} 301`
    ),
    // `_redirects` matches exact paths only, so the trailing-slash variant of a
    // retired route needs its own rule (one hop, never a redirect chain).
    ...LEGACY_REDIRECTS.flatMap((redirect) => [
      `${redirect.from} ${redirect.to} ${redirect.status}`,
      `${redirect.from}/ ${redirect.to} ${redirect.status}`,
    ]),
    '',
  ];
  writeFileEnsureDir(path.join(OUT_DIR, '_redirects'), redirectsLines.join('\n'));

  // 7. Verify Cloudflare Pages file count & single-file size limits
  const allFiles = walkFiles(OUT_DIR);
  let largestFile = { path: '', size: 0 };
  let totalBytes = 0;
  for (const f of allFiles) {
    totalBytes += f.size;
    if (f.size > largestFile.size) largestFile = f;
  }

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log('\n=== FreeStack Cloudflare Pages Build Summary ===');
  console.log(`  Site URL:          ${SITE_URL}`);
  console.log(`  Pre-rendered HTML: ${htmlCount.toLocaleString('en-US')} pages`);
  console.log(`  Detail shards:     ${detailBuckets.size} buckets`);
  console.log(`  Picker index:      ${pickerIndexRawKB} KB raw / ${pickerIndexGzipKB} KB gzip`);
  console.log(`  Total files:       ${allFiles.length.toLocaleString('en-US')} / ${CF_MAX_FILES.toLocaleString('en-US')} (Cloudflare Pages limit)`);
  console.log(`  Largest file:      ${(largestFile.size / 1048576).toFixed(2)} MB (${path.relative(OUT_DIR, largestFile.path)}) / 25.00 MB limit`);
  console.log(`  Total output size: ${(totalBytes / 1048576).toFixed(1)} MB`);
  console.log(`  Elapsed time:      ${elapsedSec}s`);

  const requiredOutputs = [
    '_headers',
    '_routes.json',
    '_redirects',
    'index.html',
    '404.html',
    'changelog.html',
    'changelog.xml',
    'badge.html',
    'for-providers.html',
    'status.html',
    'submit.html',
    'alternatives.html',
    'compare.html',
    'stacks.html',
    'reports/free-tier-state-2026.html',
    'badges/listed-on-freestack.svg',
    'badges/verified-free-tier.svg',
    'badges/no-credit-card.svg',
    'robots.txt',
    'sitemap.xml',
    'sitemaps/pages.xml',
    'sitemaps/offers-mcp.xml',
    'sitemaps/offers-apis.xml',
    'sitemaps/offers-rest.xml',
    'llms.txt',
    'llms-full.txt',
    'og-image.png',
    ...categories.map((cat) => `og/category/${cat.slug}.png`),
    'favicon.svg',
    'favicon.ico',
    '.well-known/security.txt',
    '.well-known/ai-catalog.json',
    '.well-known/api-catalog',
    '.well-known/openapi.json',
    '.well-known/oauth-protected-resource',
    '.well-known/mcp/server-card.json',
    '.well-known/agent-skills/index.json',
    '.well-known/agent-skills/freestack-catalog-search/SKILL.md',
    'auth.md',
    '.well-known/ard.json',
    '.well-known/brand-facts.json',
    'api/health',
    'api/quality-report',
    '_data/catalog-index.json',
    '_data/picker-index.json',
    '_data/badge-index.json',
    '_data/collection-summaries.json',
  ];
  for (const rel of requiredOutputs) {
    if (!fs.existsSync(path.join(OUT_DIR, rel))) {
      throw new Error(`Missing required Cloudflare Pages output file: ${rel}`);
    }
  }
  if (!fs.existsSync(path.join(ROOT_DIR, 'functions', '_middleware.js'))) {
    throw new Error('Missing required Cloudflare Pages Functions middleware: functions/_middleware.js');
  }

  if (fs.existsSync(path.join(OUT_DIR, 'assets', 'aistudio'))) {
    throw new Error('Unexpected internal audit directory leaked into dist-pages/assets/aistudio');
  }
  if (!fs.existsSync(path.join(OUT_DIR, 'og', 'report', 'free-tier-state-2026.png'))) {
    throw new Error('Missing generated report OG image: og/report/free-tier-state-2026.png');
  }
  if (!fs.existsSync(path.join(OUT_DIR, 'og', 'collection', 'free-llm-apis.png'))) {
    throw new Error('Missing generated collection OG image: og/collection/free-llm-apis.png');
  }
  if (allFiles.length >= CF_MAX_FILES) {
    throw new Error(`Exceeded Cloudflare Pages 20,000-file limit (${allFiles.length} files).`);
  }
  if (largestFile.size >= CF_MAX_FILE_BYTES) {
    throw new Error(`Exceeded Cloudflare Pages 25 MB per-file limit (${largestFile.path}).`);
  }

  console.log('[build:pages] READY for Cloudflare Pages deployment (dist-pages/).');
}

main().catch((err) => {
  console.error('[build:pages] Failed:', err);
  process.exit(1);
});
