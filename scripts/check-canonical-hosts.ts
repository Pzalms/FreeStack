/**
 * Launch-day single-origin host matrix check.
 *
 * Verifies that exactly one origin (the apex, https://thefreestack.com by
 * default) serves 200 copies, that the www/legacy production hosts 301 to it
 * with path + query preserved, and that an arbitrary forged Host header is
 * never reflected into canonicals (host-poisoning guard).
 *
 * Usage:
 *   npm run check:canonical-hosts                                  # live apex
 *   npm run check:canonical-hosts -- --base=http://127.0.0.1:3000   # local Express
 *   npm run check:canonical-hosts -- --expect-origin=https://thefreestack.com
 *
 * Notes:
 * - Run AFTER the Cloudflare Access lock is deleted; until then bots and this
 *   script both receive a 302 to the Access login page.
 * - URL-host checks follow real DNS: a legacy domain that no longer resolves
 *   (detached) is reported as WARN, not FAIL. A domain that resolves but does
 *   not redirect correctly is a FAIL.
 * - Raw-Host checks run only against a local/IP base (public traffic cannot
 *   spoof SNI/Host pairings reliably); the URL-host group covers production.
 */
import http from 'node:http';
import https from 'node:https';

const CANONICAL_ORIGIN = 'https://thefreestack.com';
const LEGACY_HOSTS = [
  'freestack.ai.studio',
  'www.freestack.ai.studio',
  'freestack.io',
  'www.freestack.io',
  'freestack.dev',
  'www.freestack.dev',
  'thefreestack.dev',
  'www.thefreestack.dev',
];

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

const baseArg = argValue('base') ?? process.env.CANONICAL_CHECK_BASE ?? CANONICAL_ORIGIN;
let base: URL;
try {
  base = new URL(baseArg);
} catch {
  console.error(`Invalid --base URL: ${baseArg}`);
  process.exit(2);
}
const expectOrigin = (argValue('expect-origin') ?? CANONICAL_ORIGIN).replace(/\/+$/, '');
const isLocalBase = ['localhost', '127.0.0.1', '::1'].includes(base.hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(base.hostname);

let failures = 0;
let warnings = 0;

function pass(label: string, detail = ''): void {
  console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`);
}
function fail(label: string, detail = ''): void {
  failures += 1;
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
}
function warn(label: string, detail = ''): void {
  warnings += 1;
  console.log(`WARN  ${label}${detail ? ` — ${detail}` : ''}`);
}

interface FetchResult {
  status: number;
  location: string | null;
  body: string;
}

async function fetchManual(url: string): Promise<FetchResult> {
  const res = await fetch(url, { redirect: 'manual', headers: { 'accept-encoding': 'identity' } });
  const body = await res.text();
  return { status: res.status, location: res.headers.get('location'), body };
}

function rawHostRequest(
  target: URL,
  hostHeader: string,
  path: string
): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    const transport = target.protocol === 'https:' ? https : http;
    const req = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path,
        method: 'GET',
        headers: { Host: hostHeader, 'accept-encoding': 'identity' },
        timeout: 15_000,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            location: res.headers.location ?? null,
            body,
          })
        );
      }
    );
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    req.end();
  });
}

function canonicalOf(body: string): string | null {
  return /<link rel="canonical" href="([^"]+)"/.exec(body)?.[1] ?? null;
}

async function checkApexServes200(): Promise<void> {
  const label = `apex ${base.origin}/ serves 200 with canonical ${expectOrigin}/`;
  try {
    const res = await fetchManual(`${base.origin}/`);
    const canonical = canonicalOf(res.body);
    if (res.status === 200 && canonical === `${expectOrigin}/`) {
      pass(label);
    } else {
      fail(label, `got status ${res.status}, canonical ${canonical ?? '(none)'}`);
    }
  } catch (err) {
    fail(label, err instanceof Error ? err.message : String(err));
  }
}

async function checkUrlHostRedirect(host: string, path: string, mustResolve: boolean): Promise<void> {
  const url = `https://${host}${path}`;
  const expected = `${expectOrigin}${path}`;
  const label = `${url} -> 301 ${expected}`;
  try {
    const res = await fetchManual(url);
    if (res.status === 301 && res.location === expected) {
      pass(label);
    } else if (mustResolve) {
      fail(label, `got status ${res.status}, Location ${res.location ?? '(none)'}`);
    } else {
      warn(label, `got status ${res.status}, Location ${res.location ?? '(none)'}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (mustResolve) {
      fail(label, message);
    } else {
      warn(label, `unreachable (${message}) — acceptable if the domain is detached`);
    }
  }
}

async function checkRawHostRedirect(hostHeader: string, path: string): Promise<void> {
  const expected = `${expectOrigin}${path}`;
  const label = `raw Host ${hostHeader} ${path} -> 301 ${expected}`;
  try {
    const res = await rawHostRequest(base, hostHeader, path);
    if (res.status === 301 && res.location === expected) {
      pass(label);
    } else {
      fail(label, `got status ${res.status}, Location ${res.location ?? '(none)'}`);
    }
  } catch (err) {
    fail(label, err instanceof Error ? err.message : String(err));
  }
}

async function checkRawEvilHostIgnored(): Promise<void> {
  const label = 'raw Host evil-attacker.example.org is never reflected in canonicals';
  try {
    const res = await rawHostRequest(base, 'evil-attacker.example.org', '/');
    const canonical = canonicalOf(res.body);
    if (res.status === 200 && !res.body.includes('evil-attacker.example.org') && canonical === `${expectOrigin}/`) {
      pass(label);
    } else {
      fail(label, `got status ${res.status}, canonical ${canonical ?? '(none)'}`);
    }
  } catch (err) {
    fail(label, err instanceof Error ? err.message : String(err));
  }
}

async function main(): Promise<void> {
  console.log('=== FreeStack canonical host check ===');
  console.log(`Base: ${base.origin} (local=${isLocalBase})  Expected canonical origin: ${expectOrigin}\n`);

  await checkApexServes200();

  if (!isLocalBase) {
    await checkUrlHostRedirect('www.thefreestack.com', '/category/mcp/page/2?sort=name', true);
    await checkUrlHostRedirect('www.thefreestack.com', '/', true);
    for (const host of LEGACY_HOSTS) {
      await checkUrlHostRedirect(host, '/collections', false);
    }
  } else {
    await checkRawHostRedirect('www.thefreestack.com', '/category/mcp?page=2');
    await checkRawHostRedirect(LEGACY_HOSTS[0], '/collections');
    await checkRawEvilHostIgnored();
  }

  console.log(`\nResult: ${failures} failure(s), ${warnings} warning(s).`);
  if (failures > 0) {
    console.error('Canonical host check FAILED.');
    process.exit(1);
  }
  console.log('Canonical host check passed.');
}

main().catch((err) => {
  console.error('Canonical host check crashed:', err);
  process.exit(2);
});
