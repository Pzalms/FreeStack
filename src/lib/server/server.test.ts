import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { createApp } from './createApp';
import { loadCategoriesFromDisk, loadOffersFromDisk, loadSourceRegistryFromDisk } from '../data/nodeLoader';
import { safeJsonLdSerialize, escapeHtmlAttr } from './securityUtils';
import { resolveRouteMeta, injectHtmlMeta } from './htmlMeta';
import { extractInlineCspHashes } from './contentSecurityPolicy';
import type { Offer } from '../../types/resource';

const CATEGORIES = loadCategoriesFromDisk();
const ALL_OFFERS = loadOffersFromDisk();
const SAMPLE_OFFERS = ALL_OFFERS.slice(0, 25);
const SOURCE_REGISTRY = loadSourceRegistryFromDisk();

type TestApp = ReturnType<typeof createApp>['app'];

function listenOnce(app: TestApp): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const url = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
      resolve({ server, url });
    });
  });
}

function closeOnce(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

describe('FreeStack Server Security & API Hardening (Phase 2 & 6)', () => {
  let server: Server;
  let baseUrl: string;
  let tmpReportsDir: string;
  let reportsPath: string;
  const validAdminToken = 'adm_test_secret_token_32_characters_minimum_9999';

  before(async () => {
    tmpReportsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'freestack-test-'));
    reportsPath = path.join(tmpReportsDir, 'reports.json');

    const { app } = createApp({
      isProduction: true,
      siteUrl: 'https://freestack.example.com',
      strictSiteUrl: true,
      denyFraming: true,
      reportsPath,
      adminToken: validAdminToken,
      offers: SAMPLE_OFFERS,
      categories: CATEGORIES,
      sourceRegistry: SOURCE_REGISTRY,
      enableRateLimits: true,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    fs.rmSync(tmpReportsDir, { recursive: true, force: true });
  });

  it('fails fast when NODE_ENV=production, strictSiteUrl=true, and SITE_URL is missing or non-HTTPS', () => {
    assert.throws(
      () =>
        createApp({
          isProduction: true,
          strictSiteUrl: true,
          siteUrl: '',
          offers: SAMPLE_OFFERS,
          categories: CATEGORIES,
          sourceRegistry: SOURCE_REGISTRY,
        }),
      /SITE_URL environment variable is required in production/
    );

    assert.throws(
      () =>
        createApp({
          isProduction: true,
          siteUrl: 'http://insecure.example.com',
          offers: SAMPLE_OFFERS,
          categories: CATEGORIES,
          sourceRegistry: SOURCE_REGISTRY,
        }),
      /https:\/\//
    );
  });

  it('redirects HTTP to HTTPS (301) in production when x-forwarded-proto is http', async () => {
    const res = await fetch(`${baseUrl}/explore?q=supabase`, {
      redirect: 'manual',
      headers: {
        'x-forwarded-proto': 'http',
      },
    });
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), 'https://freestack.example.com/explore?q=supabase');
  });

  it('sets strict Helmet security headers, CSP, HSTS, Permissions-Policy, and hides X-Powered-By', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(res.headers.get('strict-transport-security')?.includes('max-age=15552000'));
    assert.ok(res.headers.get('permissions-policy')?.includes('camera=()'));

    const csp = res.headers.get('content-security-policy') ?? '';
    const directive = (name: string) =>
      csp
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${name} `)) ?? '';
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("script-src 'self'"));
    assert.ok(!csp.includes('unsafe-eval'));
    assert.ok(csp.includes("object-src 'none'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(!csp.includes('*'), 'CSP must not contain wildcard sources');
    assert.ok(!directive('script-src').includes("'unsafe-inline'"));
    assert.ok(!directive('style-src').includes("'unsafe-inline'"));
    assert.ok(directive('style-src-attr').includes("'unsafe-inline'"));
  });

  it('hashes inline style and script blocks so CSP can avoid unsafe-inline', () => {
    const hashes = extractInlineCspHashes(
      '<style>.fs-ssr-only{display:none}</style><script type="application/ld+json">{"@type":"WebSite"}</script><script src="/assets/app.js"></script>'
    );
    assert.equal(hashes.styleHashes.length, 1);
    assert.equal(hashes.scriptHashes.length, 1);
    assert.match(hashes.styleHashes[0], /^'sha256-[A-Za-z0-9+/=]+'$/);
    assert.match(hashes.scriptHashes[0], /^'sha256-[A-Za-z0-9+/=]+'$/);
  });

  it('serves HTML with a hash-based CSP that does not allow wildcards or unsafe-inline scripts', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.ok(!csp.includes('*'));
    assert.match(csp, /script-src[^;]*'sha256-/);
    assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"));
  });

  it('blocks access to dotfiles, server source files, and internal repo directories while serving /.well-known/security.txt', async () => {
    const blockedPaths = [
      '/.env',
      '/.git/config',
      '/server.ts',
      '/package.json',
      '/data/categories.json',
      '/scripts/validate-data.ts',
      '/schema/offer.schema.json',
      '/src/main.tsx',
    ];

    for (const p of blockedPaths) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 404, `Expected ${p} to return 404, got ${res.status}`);
    }

    const secTxt = await fetch(`${baseUrl}/.well-known/security.txt`);
    assert.equal(secTxt.status, 200);
    const text = await secTxt.text();
    assert.ok(text.includes('Expires:'));
  });

  it('prevents Host header poisoning in /sitemap.xml, /robots.txt, and canonical HTML tags', async () => {
    const resSitemap = await fetch(`${baseUrl}/sitemap.xml`, {
      headers: { Host: 'evil-attacker.example.org' },
    });
    assert.equal(resSitemap.status, 200);
    const indexXml = await resSitemap.text();
    assert.ok(indexXml.includes('<sitemapindex'), '/sitemap.xml must serve a sitemap index');
    assert.ok(indexXml.includes('<loc>https://freestack.example.com/sitemaps/pages.xml</loc>'));
    assert.ok(!indexXml.includes('evil-attacker.example.org'));

    const resPages = await fetch(`${baseUrl}/sitemaps/pages.xml`, {
      headers: { Host: 'evil-attacker.example.org' },
    });
    assert.equal(resPages.status, 200);
    const xml = await resPages.text();
    assert.ok(xml.includes('https://freestack.example.com/collections'));
    assert.ok(
      !xml.includes('https://freestack.example.com/explore</loc>'),
      '/explore is noindex and excluded from the sitemap (DECISIONS.md D2)'
    );
    assert.ok(!xml.includes('evil-attacker.example.org'));

    const resRobots = await fetch(`${baseUrl}/robots.txt`, {
      headers: { Host: 'evil-attacker.example.org' },
    });
    assert.equal(resRobots.status, 200);
    const robots = await resRobots.text();
    assert.ok(robots.includes('Sitemap: https://freestack.example.com/sitemap.xml'));
    assert.ok(!robots.includes('evil-attacker.example.org'));

    const resPage = await fetch(`${baseUrl}/explore`, {
      headers: { Host: 'evil-attacker.example.org' },
    });
    assert.equal(resPage.status, 200);
    const html = await resPage.text();
    assert.ok(html.includes('href="https://freestack.example.com/explore"'));
    assert.ok(!html.includes('evil-attacker.example.org'));
  });

  it('301-redirects www/legacy production hosts to the configured canonical origin', async () => {
    for (const host of [
      'www.thefreestack.com',
      'freestack.ai.studio',
      'freestack.io',
      'freestack.dev',
      'thefreestack.dev',
      'www.thefreestack.dev',
    ]) {
      const res = await fetch(`${baseUrl}/collections?x=1`, {
        redirect: 'manual',
        headers: { 'X-Forwarded-Host': host },
      });
      assert.equal(res.status, 301, `${host} must 301 to the configured canonical origin`);
      assert.equal(
        res.headers.get('location'),
        'https://freestack.example.com/collections?x=1',
        `${host} redirect must preserve path and query string`
      );
    }

    // The apex host itself serves 200, canonicalized to the configured origin
    // (the validated SITE_URL always wins over any request Host).
    const apexRes = await fetch(`${baseUrl}/`, {
      headers: { 'X-Forwarded-Host': 'thefreestack.com' },
    });
    assert.equal(apexRes.status, 200);
    const apexHtml = await apexRes.text();
    assert.ok(apexHtml.includes('href="https://freestack.example.com/"'));
    assert.ok(!apexHtml.includes('https://thefreestack.com/'));
  });

  it('escapes </script> in JSON-LD and sets noindex on search/saved/filtered/404 routes', async () => {
    const maliciousPayload = {
      name: '</script><script>alert("xss")</script>',
      description: 'Test & <tag>',
    };
    const serialized = safeJsonLdSerialize(maliciousPayload);
    assert.ok(!serialized.includes('</script>'));
    assert.ok(serialized.includes('\\u003c/script\\u003e'));

    const escaped = escapeHtmlAttr('"><img src=x onerror=alert(1)>');
    assert.ok(!escaped.includes('<'));
    assert.ok(!escaped.includes('>'));

    const offerBySlug = new Map<string, Offer>(SAMPLE_OFFERS.map((o) => [o.identity.slug, o]));
    const categoryBySlug = new Map(CATEGORIES.map((c) => [c.slug, c]));

    const searchMeta = resolveRouteMeta('/search', false, 'https://freestack.example.com', offerBySlug, categoryBySlug);
    assert.equal(searchMeta.robots, 'noindex, follow');

    const filteredExploreMeta = resolveRouteMeta('/explore', true, 'https://freestack.example.com', offerBySlug, categoryBySlug);
    assert.equal(filteredExploreMeta.robots, 'noindex, follow');

    const bareCompareMeta = resolveRouteMeta('/compare', false, 'https://freestack.example.com', offerBySlug, categoryBySlug);
    assert.match(bareCompareMeta.robots, /^index, follow/);

    const filteredCompareMeta = resolveRouteMeta('/compare', true, 'https://freestack.example.com', offerBySlug, categoryBySlug);
    assert.equal(filteredCompareMeta.robots, 'noindex, follow');

    const curatedCompareMeta = resolveRouteMeta('/compare/supabase-vs-neon', false, 'https://freestack.example.com', offerBySlug, categoryBySlug);
    assert.match(curatedCompareMeta.robots, /^index, follow/);

    const unknownMeta = resolveRouteMeta('/nonexistent-route-xyz', false, 'https://freestack.example.com', offerBySlug, categoryBySlug);
    assert.equal(unknownMeta.status, 404);
    assert.equal(unknownMeta.robots, 'noindex, follow');

    const template = '<!doctype html><html><head><title>T</title><meta name="description" content="" /><meta property="og:title" content="" /><meta property="og:description" content="" /></head><body></body></html>';
    const rendered = injectHtmlMeta(template, searchMeta);
    assert.ok(rendered.includes('<meta name="robots" content="noindex, follow" />'));
  });

  it('enforces GET-only, pagination cap (<=100), and strict query validation on /api/offers', async () => {
    const postRes = await fetch(`${baseUrl}/api/offers`, { method: 'POST' });
    assert.equal(postRes.status, 405);

    const overLimitRes = await fetch(`${baseUrl}/api/offers?limit=500`);
    assert.equal(overLimitRes.status, 400);

    const pollutedRes = await fetch(`${baseUrl}/api/offers?category=ai-ml&category=mcp`);
    assert.equal(pollutedRes.status, 400);

    const unknownParamRes = await fetch(`${baseUrl}/api/offers?unexpected=1`);
    assert.equal(unknownParamRes.status, 400);

    const validRes = await fetch(`${baseUrl}/api/offers?limit=5&offset=0`);
    assert.equal(validRes.status, 200);
    const body = (await validRes.json()) as { count: number; limit: number; items: unknown[] };
    assert.equal(body.limit, 5);
    assert.equal(body.items.length, 5);
  });

  it('hardens /go/:slug against open redirects, prototype keys, and query pollution', async () => {
    const sampleSlug = SAMPLE_OFFERS[0].identity.slug;

    const validGo = await fetch(`${baseUrl}/go/${sampleSlug}?target=official`, {
      redirect: 'manual',
    });
    assert.equal(validGo.status, 302);
    assert.equal(validGo.headers.get('location'), SAMPLE_OFFERS[0].links.official);
    assert.ok(validGo.headers.get('cache-control')?.includes('no-store'));
    assert.equal(validGo.headers.get('x-robots-tag'), 'noindex, nofollow');

    const protoGo = await fetch(`${baseUrl}/go/constructor`, { redirect: 'manual' });
    assert.equal(protoGo.status, 404);

    const badTargetGo = await fetch(`${baseUrl}/go/${sampleSlug}?target=https://evil.com`, {
      redirect: 'manual',
    });
    assert.equal(badTargetGo.status, 400);

    const extraParamGo = await fetch(`${baseUrl}/go/${sampleSlug}?url=https://evil.com`, {
      redirect: 'manual',
    });
    assert.equal(extraParamGo.status, 400);
  });

  it('protects GET /api/reports with bearer token and validates POST /api/reports + rate limits', async () => {
    const unauthGet = await fetch(`${baseUrl}/api/reports`);
    assert.equal(unauthGet.status, 401);

    const wrongTokenGet = await fetch(`${baseUrl}/api/reports`, {
      headers: { Authorization: 'Bearer wrong_token_value_that_is_long_enough_12345' },
    });
    assert.equal(wrongTokenGet.status, 401);

    const authGet = await fetch(`${baseUrl}/api/reports`, {
      headers: { Authorization: `Bearer ${validAdminToken}` },
    });
    assert.equal(authGet.status, 200);

    // Reject cross-site Sec-Fetch-Site
    const crossSitePost = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({
        offerName: SAMPLE_OFFERS[0].identity.name,
        reportType: 'outdated_limit',
        details: 'Free tier quota changed recently on official pricing page.',
      }),
    });
    assert.equal(crossSitePost.status, 403);

    // Reject honeypot filled
    const honeypotPost = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        offerName: SAMPLE_OFFERS[0].identity.name,
        reportType: 'outdated_limit',
        details: 'Free tier quota changed recently on official pricing page.',
        website: 'https://spam-bot.example.com',
      }),
    });
    assert.equal(honeypotPost.status, 400);

    // Reject unsafe sourceUrl (shortener or IP literal)
    const unsafeUrlPost = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        offerName: SAMPLE_OFFERS[0].identity.name,
        reportType: 'outdated_limit',
        details: 'Free tier quota changed recently on official pricing page.',
        sourceUrl: 'https://bit.ly/fake-pricing',
      }),
    });
    assert.equal(unsafeUrlPost.status, 400);

    // Accept valid report (201)
    const validPost = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        offerSlug: SAMPLE_OFFERS[0].identity.slug,
        offerName: SAMPLE_OFFERS[0].identity.name,
        reportType: 'outdated_limit',
        details: 'Free tier quota updated to 1,500 requests per day on official docs.',
        sourceUrl: SAMPLE_OFFERS[0].links.official,
      }),
    });
    assert.equal(validPost.status, 201);

    // Reject duplicate report (409)
    const duplicatePost = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        offerSlug: SAMPLE_OFFERS[0].identity.slug,
        offerName: SAMPLE_OFFERS[0].identity.name,
        reportType: 'outdated_limit',
        details: 'Free tier quota updated to 1,500 requests per day on official docs.',
        sourceUrl: SAMPLE_OFFERS[0].links.official,
      }),
    });
    assert.equal(duplicatePost.status, 409);

    // Trigger 429 rate limit on 6th POST within the hour window
    const r5 = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        offerName: 'New Tool Suggestion',
        reportType: 'new_resource',
        details: 'Another distinct valid report payload to test rate limiter.',
      }),
    });
    assert.equal(r5.status, 429);
  });

  it('does NOT let a rotated X-Forwarded-For or Forwarded header reset the reports bucket when trust proxy is disabled', async () => {
    const { app } = createApp({
      isProduction: true,
      siteUrl: 'https://freestack.example.com',
      strictSiteUrl: true,
      denyFraming: true,
      reportsPath: path.join(tmpReportsDir, 'reports-no-trust.json'),
      adminToken: validAdminToken,
      offers: SAMPLE_OFFERS,
      categories: CATEGORIES,
      sourceRegistry: SOURCE_REGISTRY,
      enableRateLimits: true,
      trustProxy: false,
    });

    const loggedErrors: string[] = [];
    const origError = console.error;
    const origWarn = console.warn;
    console.error = (...args: unknown[]) => {
      loggedErrors.push(args.map(String).join(' '));
    };
    console.warn = (...args: unknown[]) => {
      loggedErrors.push(args.map(String).join(' '));
    };

    const { server, url } = await listenOnce(app);
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await fetch(`${url}/api/reports`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `203.0.113.${i + 10}`,
            Forwarded: `for=203.0.113.${i + 10};proto=https`,
          },
          body: JSON.stringify({
            offerName: `Forged Header Probe ${i}`,
            reportType: 'new_resource',
            details: `Rotating X-Forwarded-For must not create a fresh rate-limit bucket (probe ${i}).`,
          }),
        });
        statuses.push(res.status);
      }

      assert.ok(
        statuses.includes(429),
        `Rotating X-Forwarded-For must not bypass the 5/hour limiter. Statuses: ${statuses.join(', ')}`
      );

      // A lone RFC 7239 Forwarded header must not bypass either (same non-spoofable key).
      const forwardedOnly = await fetch(`${url}/api/reports`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Forwarded: 'for="198.51.100.7:443";proto=https',
        },
        body: JSON.stringify({
          offerName: 'Forwarded Header Probe',
          reportType: 'new_resource',
          details: 'A lone Forwarded header must not reset the exhausted bucket.',
        }),
      });
      assert.equal(forwardedOnly.status, 429);
    } finally {
      console.error = origError;
      console.warn = origWarn;
      await closeOnce(server);
    }

    const combined = loggedErrors.join('\n');
    assert.ok(!combined.includes('ValidationError'), `Unexpected ValidationError: ${combined}`);
    assert.ok(!combined.includes('ERR_ERL_'), `Unexpected ERR_ERL error: ${combined}`);
  });

  it('honors distinct forwarded client IPs only when a trusted proxy is explicitly configured', async () => {
    const { app } = createApp({
      isProduction: true,
      siteUrl: 'https://freestack.example.com',
      strictSiteUrl: true,
      denyFraming: true,
      reportsPath: path.join(tmpReportsDir, 'reports-trusted-proxy.json'),
      adminToken: validAdminToken,
      offers: SAMPLE_OFFERS,
      categories: CATEGORIES,
      sourceRegistry: SOURCE_REGISTRY,
      enableRateLimits: true,
      trustProxy: 1,
    });

    const { server, url } = await listenOnce(app);
    try {
      const res = await fetch(`${url}/api/reports`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.99',
        },
        body: JSON.stringify({
          offerName: 'Trusted Proxy Client',
          reportType: 'new_resource',
          details: 'Distinct forwarded IPs must have their own quota behind a trusted proxy.',
        }),
      });
      assert.equal(res.status, 201);
    } finally {
      await closeOnce(server);
    }
  });

  it('prevents protocol-relative or backslash open redirects on trailing slashes and returns 400 on malformed query encoding', async () => {
    const protoRel = await fetch(`${baseUrl}//evil.com/`, { redirect: 'manual' });
    assert.equal(protoRel.status, 301);
    const loc = protoRel.headers.get('location') ?? '';
    assert.equal(loc, '/evil.com', 'must collapse leading slashes to a safe same-origin path');
    assert.ok(!loc.startsWith('//'), 'must never emit a protocol-relative redirect');

    const backslashRes = await fetch(`${baseUrl}/%5Cevil.com/`, { redirect: 'manual' });
    assert.ok(backslashRes.status === 404 || !(backslashRes.headers.get('location') ?? '').includes('\\'));

    const badEncoding = await fetch(`${baseUrl}/api/offers?%E0%A4%A=1`);
    assert.equal(badEncoding.status, 400);
  });

  it('301s permanently retired routes to their canonical successor and keeps never-existing paths at 404', async () => {
    const retired = await fetch(`${baseUrl}/data`, { redirect: 'manual' });
    assert.equal(retired.status, 301);
    assert.equal(retired.headers.get('location'), '/reports/free-tier-state-2026');

    const retiredWithQuery = await fetch(`${baseUrl}/data?utm_source=legacy`, { redirect: 'manual' });
    assert.equal(retiredWithQuery.status, 301);
    assert.equal(
      retiredWithQuery.headers.get('location'),
      '/reports/free-tier-state-2026?utm_source=legacy'
    );

    // A URL that was never live must stay a real 404, not a speculative redirect.
    const neverExisted = await fetch(`${baseUrl}/dataset`, { redirect: 'manual' });
    assert.equal(neverExisted.status, 404);

    // Trailing-slash variant must reach the successor in one hop, not 404.
    const retiredSlash = await fetch(`${baseUrl}/data/`, { redirect: 'manual' });
    assert.equal(retiredSlash.status, 301);
    assert.equal(retiredSlash.headers.get('location'), '/reports/free-tier-state-2026');

    // Homepage alias: `/home` (and its trailing-slash form) 301s to `/`,
    // preserving any query string, without capturing near-miss paths.
    const home = await fetch(`${baseUrl}/home`, { redirect: 'manual' });
    assert.equal(home.status, 301);
    assert.equal(home.headers.get('location'), '/');

    const homeSlash = await fetch(`${baseUrl}/home/`, { redirect: 'manual' });
    assert.equal(homeSlash.status, 301);
    assert.equal(homeSlash.headers.get('location'), '/');

    const homeWithQuery = await fetch(`${baseUrl}/home?utm_source=alias`, { redirect: 'manual' });
    assert.equal(homeWithQuery.status, 301);
    assert.equal(homeWithQuery.headers.get('location'), '/?utm_source=alias');

    const homeless = await fetch(`${baseUrl}/homeless`, { redirect: 'manual' });
    assert.equal(homeless.status, 404);
  });
});
