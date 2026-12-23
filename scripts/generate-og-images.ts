import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import type { CategoryColorToken, Offer } from '../src/types/resource.ts';
import { loadOffersFromDisk } from '../src/lib/data/nodeLoader.ts';
import { compareOffersByPopularity } from '../src/lib/filters/popularityRankings.ts';
import { SEO_COLLECTIONS } from '../src/lib/seo/collections.ts';
import { ALTERNATIVE_HUBS, COMPARISON_HUBS, STACK_BLUEPRINTS } from '../src/lib/seo/seoHubs.ts';
import {
  CUSTOM_ALT_OG_SLUGS,
  CUSTOM_COLLECTION_OG_SLUGS,
  CUSTOM_COMPARE_OG_SLUGS,
  CUSTOM_OFFER_OG_SLUGS,
  CUSTOM_REPORT_OG_SLUGS,
  CUSTOM_STACK_OG_SLUGS,
} from '../src/lib/seo/customOgPaths.ts';
import {
  CATALOG_NO_CARD_OFFERS,
  CATALOG_TOTAL_OFFERS,
  CATALOG_VERIFIED_OFFERS,
  formatCatalogCount,
} from '../src/lib/seo/catalogStats.ts';

const execFileAsync = promisify(execFile);
const ROOT_DIR = process.cwd();
const PUBLIC_OG_DIR = path.join(ROOT_DIR, 'public', 'og');
const MANIFEST_PATH = path.join(ROOT_DIR, 'src', 'lib', 'seo', 'customOgPaths.ts');
const FINGERPRINT_PATH = path.join(ROOT_DIR, 'data', 'og-fingerprint.json');
const MAX_OG_BYTES = 300 * 1024;
const MAX_HUB_OG_BYTES = 100 * 1024;
const RENDER_CONCURRENCY = 6;
const WSL_DISTRO = 'Ubuntu-24.04';

function toConvertPath(filePath: string): string {
  if (process.platform !== 'win32') return filePath;
  const resolved = path.resolve(filePath).replace(/\\/g, '/');
  const match = resolved.match(/^([A-Za-z]):\/(.*)$/);
  return match ? `/mnt/${match[1].toLowerCase()}/${match[2]}` : resolved;
}

async function runConvert(args: string[]): Promise<void> {
  if (process.platform === 'win32') {
    await execFileAsync('wsl', ['-d', WSL_DISTRO, '--exec', '/usr/bin/convert', ...args]);
    return;
  }
  await execFileAsync('convert', args);
}

function escapeAnnotate(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const escaped = cleaned.replace(/\\/g, '\\\\').replace(/%/g, '%%');
  return escaped.startsWith('@') ? `\\${escaped}` : escaped;
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const clipped = clean.slice(0, Math.max(1, maxChars - 1)).replace(/\s+\S*$/, '').trim();
  return `${clipped || clean.slice(0, Math.max(1, maxChars - 1))}…`;
}

function shortOfferName(name: string, maxChars = 20): string {
  let stripped = name
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s*[—–-]\s*(free tier|free plan|free|open source).*$/i, '')
    .replace(/\s+(community edition|open source|starter plan|free plan|free tier|free forever.*|developer plan|beginner plan|cloud hosting|open design platform|open whiteboard|open-source.*|high-performance.*|free servers|personal free plan)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length > maxChars && stripped.includes(',')) {
    stripped = stripped.split(',')[0].trim();
  }
  if (stripped.length > maxChars && /\s&\s/.test(stripped)) {
    stripped = stripped.split(/\s&\s/)[0].trim();
  }
  if (stripped.length > maxChars && /\s\/\s/.test(stripped)) {
    stripped = stripped.split(/\s\/\s/)[0].trim();
  }
  if (stripped.length > maxChars) {
    stripped = stripped
      .replace(/\s+(cloud|hosting|platform|editor|web services|framework|database|serverless|api|gateway|client|chat|community|workspace|smart spreadsheet.*)$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return truncateText(stripped || name, maxChars);
}

function parseComparisonSides(heading: string, leftOffer?: Offer, rightOffer?: Offer): [string, string] {
  const head = heading.split(/\s*[—–]\s*/)[0] ?? heading;
  const parts = head.split(/\s+vs\.?\s+/i);
  if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
    return [truncateText(parts[0].trim(), 20), truncateText(parts[1].trim(), 20)];
  }
  return [
    leftOffer ? shortOfferName(leftOffer.identity.name, 20) : 'Tool A',
    rightOffer ? shortOfferName(rightOffer.identity.name, 20) : 'Tool B',
  ];
}

function formatQuotaCell(offer?: Offer): string {
  if (!offer) return 'See official docs';
  const lim = offer.access.free_limits[0];
  if (!lim) return 'Free tier (see docs)';
  const val = (lim.value === null || lim.value === undefined ? 'Included' : String(lim.value))
    .replace(/\s+Monthly Active Users\s*\(MAUs?\)/gi, ' MAUs')
    .replace(/\s+organizations\s+free/gi, ' orgs')
    .replace(/\s+managed cloud database/gi, ' cloud DB')
    .replace(/\s+connections/gi, ' conns')
    .replace(/\s+Open Source/gi, ' OSS')
    .replace(/BSD 3-Clause License/gi, 'BSD-3')
    .replace(/MIT License/gi, 'MIT')
    .replace(/\s*&\s*unlimited social connections/gi, '')
    .replace(/\s*\(no credit card\)/gi, '')
    .replace(/\s*\(model dependent\)/gi, '')
    .replace(/^Up to\s+/i, 'Up to ')
    .trim();
  const rawPeriod = (lim.period ?? '').trim().replace(/^per\s+/i, '');
  const unitAndPeriodMatch = rawPeriod.match(/^([A-Za-z%]+)\s+(?:per\s+)?(.+)$/);
  const isTimePeriod = /^(?:second|minute|hour|day|week|month|year|monthly|daily|yearly|annual|project|user|org|seat|account|lifetime|ongoing|forever|one[- ]time)s?$/i.test(rawPeriod);
  const formattedPeriod = !rawPeriod
    ? ''
    : unitAndPeriodMatch && !isTimePeriod
      ? ` ${unitAndPeriodMatch[1]} / ${unitAndPeriodMatch[2]}`
      : isTimePeriod
        ? rawPeriod.toLowerCase() === 'ongoing' || rawPeriod.toLowerCase() === 'forever' || rawPeriod.toLowerCase() === 'forever free'
          ? ''
          : ` / ${rawPeriod.replace(/ly$/i, '')}`
        : rawPeriod.toLowerCase() === 'tokens'
          ? ' tokens'
          : '';
  const nameClean = lim.name
    .replace(/\s*\([^)]*\)\s*/g, '')
    .replace(/^static site\s+/i, '')
    .replace(/^database\s+/i, 'DB ')
    .replace(/^monthly\s+/i, '')
    .replace(/^self-hosted\s+/i, 'Self-hosted ')
    .replace(/\s+size$/i, '')
    .replace(/^total\s+/i, '')
    .trim();
  if (/^(included|free|unlimited)$/i.test(val) || /^unlimited\b/i.test(val)) {
    const label = nameClean.length <= 18 ? nameClean : nameClean.split(/\s*[,&]\s*/)[0].trim();
    const out = `${label || 'Usage'}: ${val.startsWith('Unlimited') ? 'Unlimited' : val}`;
    const trimmed = truncateText(out, 36).replace(/[\s/:,&-]+…$/, '…');
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  const combined = val.includes('/') ? val : `${val}${formattedPeriod}`.trim();
  const withLabel =
    nameClean &&
    nameClean.length <= 12 &&
    !combined.toLowerCase().includes(nameClean.toLowerCase()) &&
    combined.length + nameClean.length + 2 <= 36
      ? `${nameClean}: ${combined}`
      : combined;
  const cleaned = truncateText(withLabel, 36).replace(/[\s/:,&(+-]+…$/, '…');
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function formatCardCell(offer?: Offer): { text: string; color: string } {
  const state = offer?.access.requirements.card_required;
  if (state === 'not_required') return { text: 'No card required', color: '#145c2f' };
  if (state === 'required') return { text: 'Card required', color: '#9a3412' };
  return { text: 'Check official docs', color: '#475569' };
}

function formatCommercialCell(offer?: Offer): { text: string; color: string } {
  const state = offer?.access.commercial_use;
  if (state === 'allowed') return { text: 'Allowed', color: '#145c2f' };
  if (state === 'not_allowed') return { text: 'Non-commercial only', color: '#9a3412' };
  if (state === 'restricted') return { text: 'Restricted (see docs)', color: '#854000' };
  const haystack = `${(offer?.access.restrictions ?? []).join(' ')} ${offer?.description ?? ''}`;
  if (/non-commercial|personal\s*(or|\/)\s*non-commercial|personal use only|no commercial/i.test(haystack)) {
    return { text: 'Non-commercial (ToS)', color: '#9a3412' };
  }
  if (/commercial.*restrict|attribution required|non-commercial license/i.test(haystack)) {
    return { text: 'Restricted (see docs)', color: '#854000' };
  }
  return { text: 'Check official docs', color: '#475569' };
}

const TOCA_ACCENT_HEX: Record<CategoryColorToken, { bg: string; pillBg: string; pillText: string; badge: string }> = {
  'sky-blue': { bg: '#59acff', pillBg: '#eaf4ff', pillText: '#0c4a80', badge: '#186ec4' },
  'bubblegum-pink': { bg: '#ff8cbc', pillBg: '#fff0f6', pillText: '#8b1c4f', badge: '#c92a70' },
  'grass-green': { bg: '#62d962', pillBg: '#ebfaeb', pillText: '#145c2f', badge: '#1c8535' },
  'sunshine-yellow': { bg: '#ffe359', pillBg: '#fffbe0', pillText: '#6d5200', badge: '#a87a00' },
  tangerine: { bg: '#ffa94d', pillBg: '#fff3e6', pillText: '#854000', badge: '#c25e00' },
  daylight: { bg: '#7aa7ff', pillBg: '#eef2ff', pillText: '#1e3a8a', badge: '#2c5ce0' },
};

function centerOffset(cx: number, cy: number): string {
  const dx = Math.round(cx - 600);
  const dy = Math.round(cy - 315);
  return `${dx >= 0 ? '+' : ''}${dx}${dy >= 0 ? '+' : ''}${dy}`;
}

const ACCENT_HEX: Record<CategoryColorToken, { bg: string; pillBg: string; pillText: string; badge: string }> = {
  'sky-blue': { bg: '#65b4ff', pillBg: '#e4f1ff', pillText: '#0b4f8c', badge: '#1a75d2' },
  'bubblegum-pink': { bg: '#ff96c5', pillBg: '#ffeaf3', pillText: '#8c1d52', badge: '#d63384' },
  'grass-green': { bg: '#63d68b', pillBg: '#e6f9ed', pillText: '#145c2f', badge: '#1b8a44' },
  'sunshine-yellow': { bg: '#ffd84d', pillBg: '#fff7d6', pillText: '#755300', badge: '#b88200' },
  tangerine: { bg: '#ffa15a', pillBg: '#fff0e4', pillText: '#8c3d00', badge: '#c95c06' },
  daylight: { bg: '#7aa7ff', pillBg: '#ebf1ff', pillText: '#1e3e8a', badge: '#2c5ce0' },
};

const CATEGORY_ACCENT: Record<string, CategoryColorToken> = {
  'ai-ml': 'sky-blue',
  mcp: 'sunshine-yellow',
  'apis-integrations': 'tangerine',
  'databases-backend': 'grass-green',
  'cloud-hosting': 'daylight',
  'developer-tools': 'bubblegum-pink',
  'security-networking': 'sky-blue',
  'productivity-collaboration': 'grass-green',
  'design-creative': 'bubblegum-pink',
  learning: 'sunshine-yellow',
  'student-benefits': 'tangerine',
};

const OFFER_QUOTAS: ReadonlyArray<{ category: string; limit: number }> = [
  { category: 'ai-ml', limit: 120 }, // includes all 107 verified ai-ml offers
  { category: 'databases-backend', limit: 40 },
  { category: 'cloud-hosting', limit: 35 },
  { category: 'developer-tools', limit: 18 },
  { category: 'security-networking', limit: 10 },
];

function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        break;
      }
    }
  }
  const usedWords = lines.join(' ').split(' ').filter(Boolean).length;
  const remaining = words.slice(usedWords).join(' ');
  if (remaining) {
    const clipped =
      remaining.length > maxChars
        ? `${remaining.slice(0, Math.max(1, maxChars - 1)).replace(/\s+\S*$/, '').trim()}…`
        : remaining;
    lines.push(clipped);
  }
  return lines.slice(0, maxLines);
}

interface OgCardSpec {
  outPath: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  pills: string[];
  accentToken: CategoryColorToken;
  sideLabel: string;
  sideValue: string;
}

async function renderOgCardPng(options: OgCardSpec): Promise<number> {
  const accent = ACCENT_HEX[options.accentToken] ?? ACCENT_HEX['sky-blue'];
  fs.mkdirSync(path.dirname(options.outPath), { recursive: true });

  const titleLines = wrapText(options.title, 22, 2);
  const subLines = wrapText(options.subtitle, 45, 3);
  const titleFontSize = titleLines.length > 1 ? 48 : 54;
  const titleStartY = titleLines.length > 1 ? 268 : 292;
  const subStartY = titleStartY + titleLines.length * (titleFontSize + 10) + 20;

  const eyebrowText = options.eyebrow.toUpperCase().slice(0, 36);
  const eyebrowWidth = Math.min(620, Math.max(210, Math.round(eyebrowText.length * 12.2 + 54)));

  const drawCommands: string[] = [
    // Subtle soft background split
    `fill #eff5ff roundrectangle 0,0 1200,630 0,0`,
    `fill #f8fbff roundrectangle 0,0 1200,520 0,0`,
    // FreeStack 5-bar logo mark
    `fill #4ea8ff roundrectangle 64,54 126,64 5,5`,
    `fill #52d184 roundrectangle 64,68 102,78 5,5`,
    `fill #ffdb58 roundrectangle 64,82 118,92 5,5`,
    `fill #ff91c2 roundrectangle 64,96 106,106 5,5`,
    `fill #ff9955 roundrectangle 64,110 96,120 5,5`,
    // Domain pill top-right (generous padding around thefreestack.com)
    `fill #111827 roundrectangle 862,54 1140,108 27,27`,
    // Eyebrow pill
    `fill ${accent.pillBg} stroke ${accent.bg} stroke-width 2 roundrectangle 64,162 ${64 + eyebrowWidth},204 21,21`,
    // Right accent card
    `fill ${accent.bg} roundrectangle 862,162 1140,462 40,40`,
    `fill #ffffff roundrectangle 894,204 1108,366 28,28`,
    `fill #ffffff roundrectangle 894,388 1108,434 23,23`,
  ];

  // Bottom 3 metadata pills with generous centered boxes
  let pillX = 64;
  const pillBoxes: Array<{ x: number; w: number; text: string }> = [];
  for (const rawPill of options.pills.slice(0, 3)) {
    const label = rawPill.slice(0, 28);
    const width = Math.min(310, Math.max(168, Math.round(label.length * 11.4 + 46)));
    drawCommands.push(
      `fill #ffffff stroke #cbd5e1 stroke-width 2 roundrectangle ${pillX},526 ${pillX + width},574 24,24`
    );
    pillBoxes.push({ x: pillX, w: width, text: label });
    pillX += width + 18;
  }

  const centerOffset = (cx: number, cy: number): string => {
    const dx = Math.round(cx - 600);
    const dy = Math.round(cy - 315);
    return `${dx >= 0 ? '+' : ''}${dx}${dy >= 0 ? '+' : ''}${dy}`;
  };

  const args: string[] = [
    '-size',
    '1200x630',
    'xc:#f8fbff',
    '-draw',
    drawCommands.join(' '),
    // FreeStack wordmark
    '-gravity',
    'NorthWest',
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '36',
    '-fill',
    '#111827',
    '-annotate',
    '+144+67',
    'FreeStack',
    // Left-aligned title & subtitle
  ];

  titleLines.forEach((line, idx) => {
    args.push(
      '-font',
      'DejaVu-Sans-Bold',
      '-pointsize',
      String(titleFontSize),
      '-fill',
      '#0f172a',
      '-annotate',
      `+64+${titleStartY - 40 + idx * (titleFontSize + 10)}`,
      line
    );
  });

  subLines.forEach((line, idx) => {
    args.push(
      '-font',
      'DejaVu-Sans',
      '-pointsize',
      '23',
      '-fill',
      '#334155',
      '-annotate',
      `+64+${subStartY - 22 + idx * 33}`,
      line
    );
  });

  // Switch to full-canvas Center gravity for rock-solid pill centering in ImageMagick 6.9
  const sideVal = options.sideValue.slice(0, 10);
  const sideValFont = sideVal.length > 6 ? 34 : 44;
  args.push(
    '-gravity',
    'Center',
    // Domain pill top-right (box: x=862..1140, y=54..108 -> center 1001, 81)
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '21',
    '-fill',
    '#ffffff',
    '-annotate',
    centerOffset(1001, 81),
    'thefreestack.com',
    // Eyebrow pill (box: x=64..64+eyebrowWidth, y=162..204 -> cy=183)
    '-pointsize',
    '16',
    '-fill',
    accent.pillText,
    '-annotate',
    centerOffset(64 + eyebrowWidth / 2, 183),
    eyebrowText,
    // Right card big centered stat (box: x=894..1108, y=204..366 -> center 1001, 285)
    '-pointsize',
    String(sideValFont),
    '-fill',
    accent.badge,
    '-annotate',
    centerOffset(1001, 285),
    sideVal,
    // Right card centered label (box: x=894..1108, y=388..434 -> center 1001, 411)
    '-pointsize',
    '17',
    '-fill',
    '#111827',
    '-annotate',
    centerOffset(1001, 411),
    options.sideLabel.slice(0, 20)
  );

  // Centered bottom pill labels (box: y=526..574 -> cy=550)
  for (const p of pillBoxes) {
    args.push(
      '-font',
      'DejaVu-Sans-Bold',
      '-pointsize',
      '16',
      '-fill',
      '#0f172a',
      '-annotate',
      centerOffset(p.x + p.w / 2, 550),
      p.text
    );
  }

  args.push('-strip', '-colors', '64', `PNG8:${toConvertPath(options.outPath)}`);
  await runConvert(args);

  const stat = fs.statSync(options.outPath);
  if (stat.size >= MAX_OG_BYTES) {
    throw new Error(`OG image exceeded 300 KB: ${options.outPath} (${stat.size} bytes)`);
  }
  return stat.size;
}

interface CompareOgSpec {
  kind: 'compare';
  outPath: string;
  leftName: string;
  rightName: string;
  accentToken: CategoryColorToken;
  quotaLeft: string;
  quotaRight: string;
  cardLeft: { text: string; color: string };
  cardRight: { text: string; color: string };
  commLeft: { text: string; color: string };
  commRight: { text: string; color: string };
}

interface AltHubOgSpec {
  kind: 'alt';
  outPath: string;
  targetName: string;
  optionCount: number;
  replacements: string[];
  accentToken: CategoryColorToken;
}

type AnyOgJob = (OgCardSpec & { kind?: 'default' }) | CompareOgSpec | AltHubOgSpec;

async function renderCompareOgPng(spec: CompareOgSpec): Promise<number> {
  const accent = TOCA_ACCENT_HEX[spec.accentToken] ?? TOCA_ACCENT_HEX['sky-blue'];
  fs.mkdirSync(path.dirname(spec.outPath), { recursive: true });

  const leftTitle = spec.leftName;
  const rightTitle = spec.rightName;
  const maxSideLen = Math.max(leftTitle.length, rightTitle.length);
  const headlineSize = maxSideLen > 16 ? 34 : maxSideLen > 12 ? 40 : 46;
  const vsWidth = 76;
  const vsX1 = 600 - vsWidth / 2;
  const vsX2 = 600 + vsWidth / 2;
  const headlineY = 236;

  const drawCommands: string[] = [
    // Toca light canvas (#f2f2ff daylight + subtle crisp #ffffff top surface)
    `fill #f2f2ff rectangle 0,0 1200,630`,
    `fill ${accent.bg} rectangle 0,0 1200,10`,
    // FreeStack 5-bar logo mark
    `fill #59acff roundrectangle 64,46 126,56 5,5`,
    `fill #62d962 roundrectangle 64,60 102,70 5,5`,
    `fill #ffe359 roundrectangle 64,74 118,84 5,5`,
    `fill #ff8cbc roundrectangle 64,88 106,98 5,5`,
    `fill #ffa94d roundrectangle 64,102 96,112 5,5`,
    // Domain pill top-right
    `fill #101014 roundrectangle 862,48 1136,102 27,27`,
    // Eyebrow pill
    `fill ${accent.pillBg} stroke ${accent.bg} stroke-width 2 roundrectangle 64,138 338,176 19,19`,
    // Headline VS badge
    `stroke none fill #101014 roundrectangle ${vsX1},${headlineY - 30} ${vsX2},${headlineY + 30} 30,30`,
    `stroke none fill ${accent.bg} roundrectangle ${vsX1 + 4},${headlineY - 26} ${vsX2 - 4},${headlineY + 26} 26,26`,
    // Main comparison table container
    `fill #ffffff stroke #cbd5e1 stroke-width 2 roundrectangle 64,296 1136,544 24,24`,
    // Table header bar (top rounded strip)
    `stroke none fill #101014 roundrectangle 64,296 1136,356 24,24`,
    `fill #101014 rectangle 64,332 1136,356`,
    // Subtle zebra row tint on middle row
    `fill #f7f8ff rectangle 66,419 1134,481`,
    // Column & row dividers
    `fill #e2e8f0 rectangle 66,418 1134,420`,
    `fill #e2e8f0 rectangle 66,480 1134,482`,
    `fill #e2e8f0 rectangle 340,356 342,542`,
    `fill #e2e8f0 rectangle 738,356 740,542`,
    // Subtle left accent pip indicators in row labels
    `fill ${accent.bg} roundrectangle 88,382 96,392 4,4`,
    `fill ${accent.bg} roundrectangle 88,444 96,454 4,4`,
    `fill ${accent.bg} roundrectangle 88,507 96,517 4,4`,
  ];

  const args: string[] = [
    '-size',
    '1200x630',
    'xc:#f2f2ff',
    '-draw',
    drawCommands.join(' '),
    // Wordmark
    '-gravity',
    'NorthWest',
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '34',
    '-fill',
    '#101014',
    '-annotate',
    '+144+59',
    'FreeStack',
    // Row labels
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '20',
    '-fill',
    '#101014',
    '-annotate',
    '+112+376',
    'Free Quota',
    '-annotate',
    '+112+438',
    'Credit Card',
    '-annotate',
    '+112+501',
    'Commercial Use',
    // Table header label
    '-pointsize',
    '16',
    '-fill',
    '#c7d2fe',
    '-annotate',
    '+88+317',
    'CRITERIA',
    // Footer left note
    '-font',
    'DejaVu-Sans',
    '-pointsize',
    '17',
    '-fill',
    '#475569',
    '-annotate',
    '+64+572',
    'Verified free tiers · Official pricing & ToS cited · No trial bait',
    // Footer right CTA
    '-gravity',
    'NorthEast',
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '17',
    '-fill',
    '#101014',
    '-annotate',
    '+64+572',
    'thefreestack.com/compare',
    // Centered elements
    '-gravity',
    'Center',
    // Domain pill
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '20',
    '-fill',
    '#ffffff',
    '-annotate',
    centerOffset(1000, 75),
    'thefreestack.com',
    // Eyebrow pill
    '-pointsize',
    '15',
    '-fill',
    accent.pillText,
    '-annotate',
    centerOffset(201, 157),
    'FREE TIER COMPARISON',
    // VS badge
    '-pointsize',
    '22',
    '-fill',
    '#101014',
    '-annotate',
    centerOffset(600, headlineY),
    'VS',
    // Headline left & right tool names centered in their halves
    '-pointsize',
    String(headlineSize),
    '-fill',
    '#101014',
    '-annotate',
    centerOffset(308, headlineY),
    escapeAnnotate(leftTitle),
    '-annotate',
    centerOffset(892, headlineY),
    escapeAnnotate(rightTitle),
    // Table header tool columns
    '-pointsize',
    '19',
    '-fill',
    '#ffffff',
    '-annotate',
    centerOffset(540, 326),
    escapeAnnotate(truncateText(leftTitle, 22)),
    '-annotate',
    centerOffset(938, 326),
    escapeAnnotate(truncateText(rightTitle, 22)),
    // Row 1: Free Quota
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '17',
    '-fill',
    '#101014',
    '-annotate',
    centerOffset(540, 387),
    escapeAnnotate(spec.quotaLeft),
    '-annotate',
    centerOffset(938, 387),
    escapeAnnotate(spec.quotaRight),
    // Row 2: Credit Card
    '-pointsize',
    '19',
    '-fill',
    spec.cardLeft.color,
    '-annotate',
    centerOffset(540, 449),
    escapeAnnotate(spec.cardLeft.text),
    '-fill',
    spec.cardRight.color,
    '-annotate',
    centerOffset(938, 449),
    escapeAnnotate(spec.cardRight.text),
    // Row 3: Commercial Use
    '-fill',
    spec.commLeft.color,
    '-annotate',
    centerOffset(540, 512),
    escapeAnnotate(spec.commLeft.text),
    '-fill',
    spec.commRight.color,
    '-annotate',
    centerOffset(938, 512),
    escapeAnnotate(spec.commRight.text),
  ];

  args.push('-strip', '-colors', '64', `PNG8:${toConvertPath(spec.outPath)}`);
  await runConvert(args);

  const stat = fs.statSync(spec.outPath);
  if (stat.size > MAX_HUB_OG_BYTES) {
    throw new Error(`Compare OG image exceeded 100 KB: ${spec.outPath} (${stat.size} bytes)`);
  }
  return stat.size;
}

async function renderAltHubOgPng(spec: AltHubOgSpec): Promise<number> {
  const accent = TOCA_ACCENT_HEX[spec.accentToken] ?? TOCA_ACCENT_HEX['sky-blue'];
  fs.mkdirSync(path.dirname(spec.outPath), { recursive: true });

  const displayTarget = truncateText(
    spec.targetName.replace(/\s*\([^)]*\)\s*/g, '').trim() || spec.targetName,
    24
  );
  const fullHeadline = `Free ${displayTarget} Alternatives`;
  const titleLines = wrapText(fullHeadline, 23, 2);
  const titleFontSize = titleLines.length > 1 ? 48 : 52;
  const titleStartY = titleLines.length > 1 ? 228 : 254;
  const subtitleY = titleStartY + titleLines.length * (titleFontSize + 10) + 18;

  // Build replacement names strip fitting within x=64..1136
  const maxStripRight = 1136;
  const pillGap = 14;
  const pillBoxes: Array<{ x: number; w: number; text: string; isMore?: boolean }> = [];
  let px = 64;
  const maxVisible = 4;
  const visibleNames = spec.replacements.slice(0, maxVisible);
  const hiddenCount = Math.max(0, spec.optionCount - visibleNames.length);

  for (const rawName of visibleNames) {
    const label = truncateText(rawName, 22);
    const width = Math.min(276, Math.max(122, Math.round(label.length * 10.6 + 44)));
    const reserveForMore = hiddenCount > 0 ? 116 : 0;
    if (px + width + reserveForMore > maxStripRight) break;
    pillBoxes.push({ x: px, w: width, text: label });
    px += width + pillGap;
  }
  const actualHidden = Math.max(0, spec.optionCount - pillBoxes.length);
  if (actualHidden > 0 && px + 112 <= maxStripRight) {
    const moreLabel = `+${actualHidden} more`;
    const w = Math.max(112, Math.round(moreLabel.length * 10.6 + 38));
    pillBoxes.push({ x: px, w, text: moreLabel, isMore: true });
  }

  const drawCommands: string[] = [
    // Toca light canvas
    `fill #f2f2ff rectangle 0,0 1200,630`,
    `fill ${accent.bg} rectangle 0,0 1200,10`,
    // FreeStack 5-bar logo mark
    `fill #59acff roundrectangle 64,50 126,60 5,5`,
    `fill #62d962 roundrectangle 64,64 102,74 5,5`,
    `fill #ffe359 roundrectangle 64,78 118,88 5,5`,
    `fill #ff8cbc roundrectangle 64,92 106,102 5,5`,
    `fill #ffa94d roundrectangle 64,106 96,116 5,5`,
    // Domain pill top-right
    `fill #101014 roundrectangle 862,50 1136,104 27,27`,
    // Eyebrow pill
    `fill ${accent.pillBg} stroke ${accent.bg} stroke-width 2 roundrectangle 64,154 316,194 20,20`,
    // Right pastel accent stat card
    `stroke none fill ${accent.bg} roundrectangle 862,154 1136,422 36,36`,
    `fill #ffffff roundrectangle 890,188 1108,334 26,26`,
    `fill #ffffff roundrectangle 890,352 1108,396 22,22`,
    // Subtle divider above replacement strip
    `fill #dce0f0 rectangle 64,450 1136,452`,
  ];

  for (const p of pillBoxes) {
    if (p.isMore) {
      drawCommands.push(
        `stroke none fill #101014 roundrectangle ${p.x},494 ${p.x + p.w},544 25,25`
      );
    } else {
      drawCommands.push(
        `fill #ffffff stroke #cbd5e1 stroke-width 2 roundrectangle ${p.x},494 ${p.x + p.w},544 25,25`
      );
    }
  }

  const args: string[] = [
    '-size',
    '1200x630',
    'xc:#f2f2ff',
    '-draw',
    drawCommands.join(' '),
    // Wordmark
    '-gravity',
    'NorthWest',
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '35',
    '-fill',
    '#101014',
    '-annotate',
    '+144+62',
    'FreeStack',
  ];

  titleLines.forEach((line, idx) => {
    args.push(
      '-font',
      'DejaVu-Sans-Bold',
      '-pointsize',
      String(titleFontSize),
      '-fill',
      '#101014',
      '-annotate',
      `+64+${titleStartY + idx * (titleFontSize + 10)}`,
      escapeAnnotate(line)
    );
  });

  const optWord = spec.optionCount === 1 ? 'option' : 'options';
  args.push(
    '-font',
    'DejaVu-Sans',
    '-pointsize',
    '24',
    '-fill',
    '#334155',
    '-annotate',
    `+64+${subtitleY}`,
    escapeAnnotate(`${spec.optionCount} verified free & OSS ${optWord}`),
    '-pointsize',
    '18',
    '-fill',
    '#475569',
    '-annotate',
    `+64+${subtitleY + 38}`,
    'Zero trial bait · Official docs & card rules cited',
    // Strip label
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '14',
    '-fill',
    '#475569',
    '-annotate',
    '+64+466',
    'VERIFIED REPLACEMENTS',
    // Footer left
    '-font',
    'DejaVu-Sans',
    '-pointsize',
    '17',
    '-fill',
    '#475569',
    '-annotate',
    '+64+574',
    'Compare quotas, card rules & open-source self-hosting options',
    // Footer right
    '-gravity',
    'NorthEast',
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '17',
    '-fill',
    '#101014',
    '-annotate',
    '+64+574',
    'thefreestack.com/alternatives',
    // Centered elements
    '-gravity',
    'Center',
    // Domain pill
    '-font',
    'DejaVu-Sans-Bold',
    '-pointsize',
    '20',
    '-fill',
    '#ffffff',
    '-annotate',
    centerOffset(999, 77),
    'thefreestack.com',
    // Eyebrow pill
    '-pointsize',
    '15',
    '-fill',
    accent.pillText,
    '-annotate',
    centerOffset(190, 174),
    'FREE ALTERNATIVES',
    // Right card big number
    '-pointsize',
    '64',
    '-fill',
    accent.badge,
    '-annotate',
    centerOffset(999, 261),
    String(spec.optionCount),
    // Right card sub-label
    '-pointsize',
    '16',
    '-fill',
    '#101014',
    '-annotate',
    centerOffset(999, 374),
    'Free & OSS Picks',
  );

  for (const p of pillBoxes) {
    args.push(
      '-font',
      'DejaVu-Sans-Bold',
      '-pointsize',
      '17',
      '-fill',
      p.isMore ? '#ffffff' : '#101014',
      '-annotate',
      centerOffset(p.x + p.w / 2, 519),
      escapeAnnotate(p.text)
    );
  }

  args.push('-strip', '-colors', '64', `PNG8:${toConvertPath(spec.outPath)}`);
  await runConvert(args);

  const stat = fs.statSync(spec.outPath);
  if (stat.size > MAX_HUB_OG_BYTES) {
    throw new Error(`Alt OG image exceeded 100 KB: ${spec.outPath} (${stat.size} bytes)`);
  }
  return stat.size;
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await fn(current);
    }
  });
  await Promise.all(workers);
}

function selectTopOffers(offers: Offer[]): Offer[] {
  const verified = offers.filter((o) => o.verification.status === 'verified');
  const selected: Offer[] = [];
  const seen = new Set<string>();

  for (const quota of OFFER_QUOTAS) {
    const bucket = verified
      .filter((o) => o.classification.category === quota.category)
      .sort(compareOffersByPopularity)
      .slice(0, quota.limit);
    for (const offer of bucket) {
      if (!seen.has(offer.identity.slug)) {
        seen.add(offer.identity.slug);
        selected.push(offer);
      }
    }
  }
  return selected;
}

async function main() {
  const offers = loadOffersFromDisk(ROOT_DIR);
  const offersBySlug = new Map(offers.map((o) => [o.identity.slug, o]));
  const STACKS_ONLY = process.argv.includes('--stacks-only');
  const COMPARE_ONLY = process.argv.includes('--compare-only');
  const HUBS_ONLY = process.argv.includes('--hubs-only');
  const PARTIAL_MODE = STACKS_ONLY || COMPARE_ONLY || HUBS_ONLY;

  const runCore = !PARTIAL_MODE;
  const runStacks = !PARTIAL_MODE || STACKS_ONLY;
  const runCompare = !PARTIAL_MODE || COMPARE_ONLY;
  const runHubs = !PARTIAL_MODE || HUBS_ONLY;

  // Never delete existing PNGs in partial modes; only clean generated
  // subdirectories during a full run or --stacks-only (for stack/ only).
  if (runCore) {
    for (const sub of ['report', 'collection', 'offer', 'stack']) {
      fs.rmSync(path.join(PUBLIC_OG_DIR, sub), { recursive: true, force: true });
      fs.mkdirSync(path.join(PUBLIC_OG_DIR, sub), { recursive: true });
    }
  } else if (STACKS_ONLY) {
    fs.rmSync(path.join(PUBLIC_OG_DIR, 'stack'), { recursive: true, force: true });
    fs.mkdirSync(path.join(PUBLIC_OG_DIR, 'stack'), { recursive: true });
  } else {
    fs.mkdirSync(PUBLIC_OG_DIR, { recursive: true });
  }

  const jobs: AnyOgJob[] = [];

  // 1. Annual Report OG image
  if (runCore)
  jobs.push({
    outPath: path.join(PUBLIC_OG_DIR, 'report', 'free-tier-state-2026.png'),
    eyebrow: '2026 Open Data Report',
    title: 'State of Developer Free Tiers',
    subtitle: `Audited across ${formatCatalogCount(CATALOG_TOTAL_OFFERS)} tools: verification ratios, card rules & category breakdowns.`,
    pills: [
      `${formatCatalogCount(CATALOG_VERIFIED_OFFERS)} Verified`,
      `${formatCatalogCount(CATALOG_NO_CARD_OFFERS)} No Card`,
      'Official Sources',
    ],
    accentToken: 'grass-green',
    sideValue: '2026',
    sideLabel: 'Catalog Audit',
  });

  // 2. All curated Collection OG images
  const collectionSlugs: string[] = [];
  if (runCore) {
    for (const col of SEO_COLLECTIONS) {
      const count = offers.filter((o) => col.matchesOffer(o)).length;
      jobs.push({
        outPath: path.join(PUBLIC_OG_DIR, 'collection', `${col.slug}.png`),
        eyebrow: col.heroEyebrow,
        title: col.heroHeading,
        subtitle: col.description,
        pills: ['Zero Trial Bait', 'Official Docs Cited', `${formatCatalogCount(count)} Listings`],
        accentToken: col.accentColor,
        sideValue: formatCatalogCount(count),
        sideLabel: col.shortLabel,
      });
      collectionSlugs.push(col.slug);
    }
  }

  // 2b. All starter stack OG images
  const stackSlugs: string[] = [];
  if (runStacks) {
    for (const stack of STACK_BLUEPRINTS) {
      jobs.push({
        outPath: path.join(PUBLIC_OG_DIR, 'stack', `${stack.slug}.png`),
        eyebrow: 'Starter Stack',
        title: stack.heading,
        subtitle: stack.summary,
        pills: ['$0 / month', `${stack.layers.length} layers`, 'Official Docs Cited'],
        accentToken: stack.accentColor,
        sideValue: '$0',
        sideLabel: 'Verified Stack',
      });
      stackSlugs.push(stack.slug);
    }
  }

  // 2c. Comparison guide OG images (public/og/compare-<slug>.png)
  const compareSlugs: string[] = [];
  if (runCompare) {
    for (const cmp of COMPARISON_HUBS) {
      const leftOffer = offersBySlug.get(cmp.leftSlug);
      const rightOffer = offersBySlug.get(cmp.rightSlug);
      const [leftName, rightName] = parseComparisonSides(cmp.heading, leftOffer, rightOffer);
      jobs.push({
        kind: 'compare',
        outPath: path.join(PUBLIC_OG_DIR, `compare-${cmp.slug}.png`),
        leftName,
        rightName,
        accentToken: cmp.accentColor,
        quotaLeft: formatQuotaCell(leftOffer),
        quotaRight: formatQuotaCell(rightOffer),
        cardLeft: formatCardCell(leftOffer),
        cardRight: formatCardCell(rightOffer),
        commLeft: formatCommercialCell(leftOffer),
        commRight: formatCommercialCell(rightOffer),
      });
      compareSlugs.push(cmp.slug);
    }
  }

  // 2d. Alternative hub OG images (public/og/alt-<slug>.png)
  const altSlugs: string[] = [];
  if (runHubs) {
    for (const hub of ALTERNATIVE_HUBS) {
      const replacements = hub.offerSlugs
        .map((s) => offersBySlug.get(s))
        .filter((o): o is Offer => Boolean(o))
        .map((o) => shortOfferName(o.identity.name, 22));
      jobs.push({
        kind: 'alt',
        outPath: path.join(PUBLIC_OG_DIR, `alt-${hub.slug}.png`),
        targetName: hub.targetName,
        optionCount: hub.offerSlugs.length,
        replacements,
        accentToken: hub.accentColor,
      });
      altSlugs.push(hub.slug);
    }
  }

  // 3. Top highest-value verified Offer OG images
  const offerSlugs: string[] = [];
  if (runCore) {
    const topOffers = selectTopOffers(offers);
    for (const offer of topOffers) {
    const cardLabel =
      offer.access.requirements.card_required === 'not_required'
        ? 'No Credit Card'
        : offer.access.requirements.card_required === 'required'
          ? 'Card Required'
          : 'Card: Unknown';
    const pricingLabel = offer.classification.pricing_model
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const eyebrow = `${offer.identity.provider} · ${offer.classification.subcategory}`;
    const firstLimit = offer.access.free_limits[0];
    const sideVal =
      offer.access.requirements.card_required === 'not_required' ? '$0' : 'FREE';
    const sideLabel =
      offer.access.requirements.card_required === 'not_required'
        ? 'No Card Needed'
        : 'Verified Listing';

    jobs.push({
      outPath: path.join(PUBLIC_OG_DIR, 'offer', `${offer.identity.slug}.png`),
      eyebrow,
      title: offer.identity.name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim(),
      subtitle: firstLimit
        ? `${firstLimit.name}: ${firstLimit.value === null ? 'Free' : String(firstLimit.value)}`
        : offer.description,
      pills: [cardLabel, pricingLabel, 'Official Docs Cited'],
      accentToken: CATEGORY_ACCENT[offer.classification.category] ?? 'sky-blue',
      sideValue: sideVal,
      sideLabel,
    });
    offerSlugs.push(offer.identity.slug);
  }
  }

  let totalFiles = 0;
  let maxSize = 0;
  let sumSize = 0;
  await runPool(jobs, RENDER_CONCURRENCY, async (spec) => {
    const size =
      spec.kind === 'compare'
        ? await renderCompareOgPng(spec)
        : spec.kind === 'alt'
          ? await renderAltHubOgPng(spec)
          : await renderOgCardPng(spec);
    totalFiles += 1;
    sumSize += size;
    if (size > maxSize) maxSize = size;
  });

  // Merge-safe manifest/fingerprint: preserve any manifest sets whose mode was skipped.
  const effectiveCollectionSlugs = runCore
    ? collectionSlugs
    : [...CUSTOM_COLLECTION_OG_SLUGS];
  const effectiveStackSlugs = runStacks ? stackSlugs : [...CUSTOM_STACK_OG_SLUGS];
  const effectiveOfferSlugs = runCore ? offerSlugs : [...CUSTOM_OFFER_OG_SLUGS];
  const effectiveAltSlugs = runHubs
    ? [...new Set([...CUSTOM_ALT_OG_SLUGS, ...altSlugs])]
    : [...CUSTOM_ALT_OG_SLUGS];
  const effectiveCompareSlugs = runCompare
    ? [...new Set([...CUSTOM_COMPARE_OG_SLUGS, ...compareSlugs])]
    : [...CUSTOM_COMPARE_OG_SLUGS];

  // Record the catalog counts baked into the cards so `check:og` can detect a
  // catalog refresh that left the committed PNGs stale.
  const fingerprint: {
    catalog: { total: number; verified: number; noCard: number };
    report: string[];
    collections: string[];
    stacks: string[];
    offers: string[];
    alternatives: string[];
    comparisons: string[];
  } = {
    catalog: {
      total: CATALOG_TOTAL_OFFERS,
      verified: CATALOG_VERIFIED_OFFERS,
      noCard: CATALOG_NO_CARD_OFFERS,
    },
    report: [...CUSTOM_REPORT_OG_SLUGS].sort(),
    collections: effectiveCollectionSlugs.slice().sort(),
    stacks: effectiveStackSlugs.slice().sort(),
    offers: effectiveOfferSlugs.slice().sort(),
    alternatives: effectiveAltSlugs.slice().sort(),
    comparisons: effectiveCompareSlugs.slice().sort(),
  };
  fs.writeFileSync(FINGERPRINT_PATH, `${JSON.stringify(fingerprint, null, 2)}\n`, 'utf-8');

  // Emit lightweight lookup manifest so htmlMeta.ts never emits a 404 OG URL.
  effectiveCollectionSlugs.sort();
  effectiveStackSlugs.sort();
  effectiveOfferSlugs.sort();
  effectiveAltSlugs.sort();
  effectiveCompareSlugs.sort();
  const manifestSource = `/**
 * Auto-generated by scripts/generate-og-images.ts — do not edit manually.
 * Lists slugs that have dedicated static 1200x630 PNG OG images under /og/.
 */
export const CUSTOM_REPORT_OG_SLUGS: ReadonlySet<string> = new Set([
  'free-tier-state-2026',
]);

export const CUSTOM_COLLECTION_OG_SLUGS: ReadonlySet<string> = new Set([
${effectiveCollectionSlugs.map((s) => `  '${s}',`).join('\n')}
]);

export const CUSTOM_STACK_OG_SLUGS: ReadonlySet<string> = new Set([
${effectiveStackSlugs.map((s) => `  '${s}',`).join('\n')}
]);

export const CUSTOM_ALT_OG_SLUGS: ReadonlySet<string> = new Set([
${effectiveAltSlugs.map((s) => `  '${s}',`).join('\n')}
]);

export const CUSTOM_COMPARE_OG_SLUGS: ReadonlySet<string> = new Set([
${effectiveCompareSlugs.map((s) => `  '${s}',`).join('\n')}
]);

export const CUSTOM_OFFER_OG_SLUGS: ReadonlySet<string> = new Set([
${effectiveOfferSlugs.map((s) => `  '${s}',`).join('\n')}
]);
`;
  fs.writeFileSync(MANIFEST_PATH, manifestSource, 'utf-8');

  console.log(
    `[og] Generated ${totalFiles} PNGs (${runCore ? 1 : 0} report, ${collectionSlugs.length} collections, ${stackSlugs.length} stacks, ${altSlugs.length} alternatives, ${compareSlugs.length} comparisons, ${offerSlugs.length} offers). Max=${(maxSize / 1024).toFixed(1)} KB, Avg=${(sumSize / totalFiles / 1024).toFixed(1)} KB, Total=${(sumSize / 1048576).toFixed(2)} MB.`
  );
}

main().catch((err) => {
  console.error('[og] Failed:', err);
  process.exit(1);
});
