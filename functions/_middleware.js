/**
 * Cloudflare Pages Functions middleware.
 *
 * Responsibilities, in order:
 * 1. Single-origin consolidation: 301 non-canonical hosts to the apex
 *    (mirrors NON_CANONICAL_PRODUCTION_HOSTS in src/lib/server/createApp.ts;
 *    the zone redirect rule covers www, these are belt-and-braces).
 * 2. Markdown for Agents: requests with `Accept: text/markdown` (and no query
 *    string, on extensionless/.html paths) receive a clean Markdown rendering
 *    of the server HTML with `Content-Type: text/markdown`. Every other
 *    request passes through byte-identical apart from a merged `Vary: Accept`
 *    header on HTML responses. This exists because Cloudflare's native
 *    Markdown for Agents toggle requires a Pro+ zone plan; on Free we convert
 *    at the edge instead. Fail-open everywhere: any conversion problem falls
 *    back to the original HTML, never an error page for a page view.
 * 3. `X-Robots-Tag: noindex, follow` for 404s and query-string variants of
 *    HTML pages (clean canonicals stay in place), matching Express behaviour.
 *
 * Routing is controlled by _routes.json (generated in scripts/build-pages.ts):
 * static assets/docs are excluded from Functions entirely; this middleware
 * only runs for page-like paths. The Pages project is set to "fail open", so
 * if the daily Functions allowance is ever exhausted, static assets keep
 * serving instead of erroring.
 */
const CANONICAL_ORIGIN = 'https://thefreestack.com';
// Known www/legacy production hosts that must never serve duplicate 200 copies
// of the apex site. Mirrors NON_CANONICAL_PRODUCTION_HOSTS in
// src/lib/server/createApp.ts (Express parity); the baked-in canonicals in the
// static HTML already point at the apex, so these hosts consolidate with a 301.
const NON_CANONICAL_HOSTS = new Set([
  'www.thefreestack.com',
  'freestack.ai.studio',
  'www.freestack.ai.studio',
  'freestack.io',
  'www.freestack.io',
  'freestack.dev',
  'www.freestack.dev',
  'thefreestack.dev',
  'www.thefreestack.dev',
  // Default Pages subdomain: cannot be removed from the project, so 301 it
  // to the apex — thefreestack.com is the only host that should serve content
  // (analytics beacon is host-regex based and unaffected by this redirect).
  'freestack.pages.dev',
]);

// Bounded conversion: pages over this (decompressed) size fall back to HTML.
const MARKDOWN_MAX_CHARS = 262144;
const MARKDOWN_CACHE_TTL = 3600;
const HTML_CACHE_CONTROL = 'public, max-age=60, s-maxage=300, stale-while-revalidate=600';

function isCacheablePublicResponse(headers) {
  if (headers.has('set-cookie') || headers.has('x-robots-tag')) return false;
  const cc = (headers.get('cache-control') || '').toLowerCase();
  if (cc.includes('private') || cc.includes('no-store')) return false;
  return true;
}

function buildEdgeCacheKey(requestUrl, variant) {
  const cacheKeyUrl = new URL(requestUrl.toString());
  cacheKeyUrl.search = '';
  cacheKeyUrl.hash = '';
  cacheKeyUrl.searchParams.set(variant, '1');
  return new Request(cacheKeyUrl.toString());
}

function mergeVaryAccept(headers) {
  const existing = headers.get('vary');
  if (!existing) {
    headers.set('vary', 'Accept');
    return;
  }
  const tokens = existing.split(',').map((t) => t.trim().toLowerCase());
  if (!tokens.includes('accept') && !tokens.includes('*')) {
    headers.set('vary', `${existing}, Accept`);
  }
}

// RFC 8288 / RFC 9727 agent discovery: point every HTML response at the
// machine-readable catalog, its OpenAPI description, the agent guide
// (llms.txt), and the described-by AI catalog manifest.
const DISCOVERY_LINK_HEADER =
  '</.well-known/api-catalog>; rel="api-catalog", </.well-known/openapi.json>; rel="service-desc", </llms.txt>; rel="service-doc", </.well-known/ai-catalog.json>; rel="describedby"';

function addDiscoveryLinks(headers) {
  if (!headers.has('link')) headers.set('link', DISCOVERY_LINK_HEADER);
}

function wantsMarkdown(request) {
  if (!request || request.method !== 'GET') return false;
  const accept = request.headers?.get?.('accept') || '';
  for (const part of accept.split(',')) {
    const [media, ...params] = part.trim().split(';');
    if (!media || media.trim().toLowerCase() !== 'text/markdown') continue;
    const qParam = params.map((p) => p.trim()).find((p) => p.toLowerCase().startsWith('q='));
    if (qParam) {
      const q = Number.parseFloat(qParam.slice(2));
      if (!Number.isNaN(q) && q <= 0) continue;
    }
    return true;
  }
  return false;
}

function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return _;
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return _;
      }
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/gi, '&');
}

function stripTags(html) {
  return html.replace(/<[^>]+>/g, '');
}

function getAttr(tagHtml, name) {
  const match = tagHtml.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
  return match ? match[1] : '';
}

function absolutize(href, base) {
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

/**
 * Bounded HTML -> Markdown conversion for server-rendered pages: slice the
 * <main> content, strip non-content regions, convert a small block/inline
 * tag vocabulary, and normalize whitespace. No DOM parsing — string ops only,
 * sized for the Workers Free CPU budget on typical page HTML (~40-160 KB).
 */
export function htmlToMarkdown(html, requestUrl) {
  const jsonLdBlocks = [];
  const withoutLd = html.replace(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
    (_m, body) => {
      const trimmed = body.trim();
      if (trimmed) jsonLdBlocks.push(trimmed.slice(0, 16384));
      return '';
    }
  );

  const meta = {};
  for (const tagMatch of withoutLd.matchAll(/<meta\s+[^>]*>/gi)) {
    const tag = tagMatch[0];
    const key = (getAttr(tag, 'property') || getAttr(tag, 'name')).toLowerCase();
    const content = getAttr(tag, 'content');
    if (key && content && !meta[key]) meta[key] = decodeEntities(content);
  }
  const titleText = decodeEntities(
    (withoutLd.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  const frontmatterTitle = meta['og:title'] || titleText || 'FreeStack';
  const frontmatterDescription = meta['description'] || meta['og:description'] || '';
  const frontmatterImage = meta['og:image'] || '';

  const mainMatch =
    withoutLd.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ||
    withoutLd.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
    withoutLd.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let content = mainMatch ? mainMatch[1] : withoutLd;

  // Preserve <pre> blocks verbatim (placeholders restored after normalization).
  const preBlocks = [];
  content = content.replace(/<pre\b([^>]*)>([\s\S]*?)<\/pre>/gi, (_m, attrs, body) => {
    const lang = (attrs.match(/language-([a-z0-9]+)/i) || [])[1] || '';
    const code = decodeEntities(stripTags(body)).replace(/\n+$/, '');
    preBlocks.push('```' + lang + '\n' + code + '\n```');
    return `\n\n%%FREESTACK_PRE_${preBlocks.length - 1}%%\n\n`;
  });

  // Drop non-content regions wholesale.
  for (const tag of ['script', 'style', 'svg', 'nav', 'header', 'footer', 'aside', 'form', 'button', 'iframe', 'noscript', 'select', 'textarea']) {
    content = content.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, 'gi'), '');
  }

  // Inline conversions first so block wrappers keep their inner markup.
  content = content.replace(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (_m, _q, href, inner) => {
    const text = decodeEntities(stripTags(inner)).replace(/\s+/g, ' ').trim();
    const trimmedHref = (href || '').trim();
    if (!trimmedHref || trimmedHref.startsWith('#') || /^javascript:/i.test(trimmedHref)) return text;
    const abs = absolutize(trimmedHref, requestUrl);
    if (!text) return `<${abs}>`;
    return `[${text.replace(/]/g, '\\]')}](${abs})`;
  });
  content = content.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = getAttr(tag, 'src');
    const alt = decodeEntities(getAttr(tag, 'alt'));
    if (!src) return alt;
    return `![${alt.replace(/]/g, '\\]')}](${absolutize(src, requestUrl)})`;
  });
  content = content.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner) => `**${inner}**`);
  content = content.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner) => `*${inner}*`);
  content = content.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner) => '`' + decodeEntities(stripTags(inner)).replace(/`/g, "'") + '`');
  content = content.replace(/<br\s*\/?>/gi, '\n');
  content = content.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');

  // Block conversions.
  content = content.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level, inner) => `\n\n${'#'.repeat(Number(level))} ${inner}\n\n`);
  content = content.replace(/<li\b[^>]*>/gi, '\n- ');
  content = content.replace(/<\/(ul|ol)>/gi, '\n\n');
  content = content.replace(/<blockquote\b[^>]*>/gi, '\n\n> ');
  content = content.replace(/<\/?p\b[^>]*>/gi, '\n\n');
  content = content.replace(/<\/t[dh]\s*>/gi, ' | ');
  content = content.replace(/<\/tr\s*>/gi, '\n');
  content = content.replace(/<\/?(div|section|article|main|table|thead|tbody|tfoot|figure|figcaption)\b[^>]*>/gi, '\n');

  content = stripTags(content);
  content = decodeEntities(content);

  content = content
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n');

  preBlocks.forEach((block, i) => {
    content = content.replace(`%%FREESTACK_PRE_${i}%%`, block);
  });

  content = content.replace(/\n{3,}/g, '\n\n').trim();

  const frontmatter = ['---'];
  frontmatter.push(`title: ${JSON.stringify(frontmatterTitle)}`);
  if (frontmatterDescription) frontmatter.push(`description: ${JSON.stringify(frontmatterDescription)}`);
  if (frontmatterImage) frontmatter.push(`image: ${JSON.stringify(frontmatterImage)}`);
  frontmatter.push('---');

  let out = frontmatter.join('\n') + '\n\n' + content + '\n';
  for (const block of jsonLdBlocks) {
    out += '\n```json\n' + block + '\n```\n';
  }
  return out;
}

function isPagePathCandidate(url) {
  const segments = url.pathname.split('/').filter(Boolean);
  const last = segments.length ? segments[segments.length - 1] : '';
  return last === '' || !last.includes('.') || last.toLowerCase().endsWith('.html');
}

function htmlFallback(text, originalResponse) {
  const headers = new Headers(originalResponse.headers);
  mergeVaryAccept(headers);
  addDiscoveryLinks(headers);
  return new Response(text, { status: originalResponse.status, headers });
}

export async function onRequest(context) {
  // Single-origin consolidation first: redirect www/legacy hosts to the apex,
  // preserving path + query string. Best-effort: any URL parse failure falls
  // through to the normal downstream handling below.
  let requestUrl = null;
  try {
    requestUrl = new URL(context.request.url);
    const hostname = requestUrl.hostname.toLowerCase();
    if (NON_CANONICAL_HOSTS.has(hostname)) {
      return new Response(null, {
        status: 301,
        headers: {
          Location: `${CANONICAL_ORIGIN}${requestUrl.pathname}${requestUrl.search}`,
          'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
        },
      });
    }
  } catch {
    // No usable request URL (e.g. unit-test contexts) — continue untouched.
  }

  const search = requestUrl ? requestUrl.search : '';
  const isCleanGetPage =
    context.request?.method === 'GET' &&
    !search &&
    requestUrl !== null &&
    isPagePathCandidate(requestUrl);
  const markdownWanted = isCleanGetPage && wantsMarkdown(context.request);

  // Serve cached clean GET HTML or Markdown immediately (isolated keys so
  // HTML and Markdown never collide). Query strings, 404s, and non-GET
  // requests never enter this cache path.
  const cacheApi = typeof caches !== 'undefined' ? caches.default : null;
  if (cacheApi && isCleanGetPage && requestUrl) {
    try {
      const lookupKey = buildEdgeCacheKey(requestUrl, markdownWanted ? '__md' : '__html');
      const cached = await cacheApi.match(lookupKey);
      if (cached && cached.status === 200) {
        const hit = new Response(cached.body, cached);
        mergeVaryAccept(hit.headers);
        addDiscoveryLinks(hit.headers);
        hit.headers.set('x-freestack-edge-cache', 'HIT');
        return hit;
      }
    } catch {
      // Cache read is best-effort only.
    }
  }

  const response = await context.next();

  if (response.status === 404) {
    const nextResponse = new Response(response.body, response);
    nextResponse.headers.set('X-Robots-Tag', 'noindex, follow');
    mergeVaryAccept(nextResponse.headers);
    return nextResponse;
  }

  const contentType = response.headers.get('content-type') || '';
  const isHtml = response.status === 200 && /text\/html/i.test(contentType);

  if (isHtml && markdownWanted) {
    let htmlText = null;
    try {
      htmlText = await response.text();
      if (htmlText.length <= MARKDOWN_MAX_CHARS) {
        const markdown = htmlToMarkdown(htmlText, context.request.url);
        if (markdown && markdown.length >= 100) {
          const headers = new Headers(response.headers);
          mergeVaryAccept(headers);
          addDiscoveryLinks(headers);
          headers.set('content-type', 'text/markdown; charset=utf-8');
          headers.delete('content-length');
          headers.delete('etag');
          headers.delete('last-modified');
          headers.delete('content-encoding');
          headers.delete('transfer-encoding');
          const markdownResponse = new Response(markdown, { status: 200, headers });

          // Cache the conversion (separate key per URL) so repeat agent hits
          // skip re-conversion; the client-visible response keeps origin
          // caching headers, the cached copy gets a short TTL.
          try {
            if (cacheApi && requestUrl && isCacheablePublicResponse(response.headers)) {
              const cacheHeaders = new Headers(headers);
              cacheHeaders.delete('vary');
              cacheHeaders.set('cache-control', `public, max-age=${MARKDOWN_CACHE_TTL}`);
              const cacheResponse = new Response(markdown, { status: 200, headers: cacheHeaders });
              const cacheKey = buildEdgeCacheKey(requestUrl, '__md');
              if (typeof context.waitUntil === 'function') {
                context.waitUntil(cacheApi.put(cacheKey, cacheResponse).catch(() => {}));
              } else {
                cacheApi.put(cacheKey, cacheResponse).catch(() => {});
              }
            }
          } catch {
            // Caching is best-effort only.
          }

          return markdownResponse;
        }
      }
    } catch {
      // Fall through to the HTML response below.
    }
    if (htmlText !== null) return htmlFallback(htmlText, response);
    return response;
  }

  const hasCompareQueryParams =
    requestUrl !== null &&
    requestUrl.pathname.replace(/\/+$/, '') === '/compare' &&
    ['a', 'b', 'c', 'q'].some((param) => requestUrl.searchParams.has(param));

  if (
    isHtml &&
    (hasCompareQueryParams || (search.length > 1 && !response.headers.has('X-Robots-Tag')))
  ) {
    const nextResponse = new Response(response.body, response);
    nextResponse.headers.set('X-Robots-Tag', 'noindex, follow');
    mergeVaryAccept(nextResponse.headers);
    addDiscoveryLinks(nextResponse.headers);
    return nextResponse;
  }

  if (isHtml) {
    const nextResponse = new Response(response.body, response);
    mergeVaryAccept(nextResponse.headers);
    addDiscoveryLinks(nextResponse.headers);

    if (isCleanGetPage && isCacheablePublicResponse(nextResponse.headers)) {
      nextResponse.headers.set('cache-control', HTML_CACHE_CONTROL);
      if (cacheApi && requestUrl) {
        try {
          const cacheKey = buildEdgeCacheKey(requestUrl, '__html');
          const cloned = nextResponse.clone();
          const cacheHeaders = new Headers(cloned.headers);
          cacheHeaders.delete('vary');
          const toCache = new Response(cloned.body, { status: cloned.status, headers: cacheHeaders });
          if (typeof context.waitUntil === 'function') {
            context.waitUntil(cacheApi.put(cacheKey, toCache).catch(() => {}));
          } else {
            cacheApi.put(cacheKey, toCache).catch(() => {});
          }
        } catch {
          // Cache write is best-effort only.
        }
      }
    }

    return nextResponse;
  }

  return response;
}
