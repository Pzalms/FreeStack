import type { CommercialUseState, Offer, RequirementState } from '../../types/resource.ts';

export const PICKER_FLAGS = {
  NO_API_KEY: 1,
  CORS: 2,
  OFFICIAL: 4,
  MCP: 8,
  STUDENT: 16,
  EU: 32,
  OPEN_SOURCE: 64,
} as const;

export const PICKER_CARD = {
  UNKNOWN: 0,
  NOT_REQUIRED: 1,
  REQUIRED: 2,
} as const;

export const PICKER_COMMERCIAL = {
  UNKNOWN: 0,
  ALLOWED: 1,
  RESTRICTED: 2,
} as const;

export type PickerCardCode = 0 | 1 | 2;
export type PickerCommercialCode = 0 | 1 | 2;

export type PickerIndexRow = readonly [
  slug: string,
  name: string,
  provider: string,
  category: string,
  card: PickerCardCode,
  pricing: string,
  commercial: PickerCommercialCode,
  flags: number,
];

export interface PickerIndexPayload {
  version: 1;
  generatedAt: string;
  rows: PickerIndexRow[];
}

export interface FilterPickerOptions {
  category?: string;
  card?: PickerCardCode;
  pricing?: string;
  commercial?: PickerCommercialCode;
  requiredFlags?: number;
  excludeSlugs?: ReadonlySet<string> | readonly string[];
  limit?: number;
}

const EU_TAG_SET = new Set([
  'eu',
  'europe',
  'european',
  'european cloud',
  'gdpr',
  'gdpr privacy',
  'eu-nordic-open-data',
  'eu.org',
]);

const EU_REGION_PATTERN = /\b(?:eu|eea|europe|european)\b/i;

export function encodePickerCard(state: RequirementState | undefined): PickerCardCode {
  if (state === 'not_required') return PICKER_CARD.NOT_REQUIRED;
  if (state === 'required') return PICKER_CARD.REQUIRED;
  return PICKER_CARD.UNKNOWN;
}

export function decodePickerCard(code: PickerCardCode): RequirementState {
  if (code === PICKER_CARD.NOT_REQUIRED) return 'not_required';
  if (code === PICKER_CARD.REQUIRED) return 'required';
  return 'unknown';
}

/**
 * Strictly maps documented commercial_use values only.
 * Absent, undefined, or 'unknown' always encodes to 0 (unknown) — never guessed.
 */
export function encodePickerCommercial(
  state: CommercialUseState | undefined | null
): PickerCommercialCode {
  if (state === 'allowed') return PICKER_COMMERCIAL.ALLOWED;
  if (state === 'restricted' || state === 'not_allowed') return PICKER_COMMERCIAL.RESTRICTED;
  return PICKER_COMMERCIAL.UNKNOWN;
}

export function computeOfferFlags(offer: Offer): number {
  let flags = 0;
  const tagsLower = offer.classification.tags.map((t) => t.toLowerCase());

  if (tagsLower.some((t) => t === 'no-api-key' || t === 'no api key')) {
    flags |= PICKER_FLAGS.NO_API_KEY;
  }
  if (tagsLower.some((t) => t === 'cors-enabled' || t === 'cors')) {
    flags |= PICKER_FLAGS.CORS;
  }
  if (
    tagsLower.some((t) => t === 'official-implementation' || t === 'official-mcp')
  ) {
    flags |= PICKER_FLAGS.OFFICIAL;
  }
  if (
    offer.classification.category === 'mcp' ||
    offer.classification.resource_type === 'mcp_server'
  ) {
    flags |= PICKER_FLAGS.MCP;
  }
  if (
    offer.classification.category === 'student-benefits' ||
    offer.eligibility.student_access === 'exclusive' ||
    offer.classification.pricing_model === 'student_exclusive'
  ) {
    flags |= PICKER_FLAGS.STUDENT;
  }
  if (
    tagsLower.some((t) => EU_TAG_SET.has(t)) ||
    offer.eligibility.regions.some((r) => EU_REGION_PATTERN.test(r))
  ) {
    flags |= PICKER_FLAGS.EU;
  }
  if (
    offer.classification.pricing_model === 'open_source' ||
    tagsLower.some((t) => t === 'open-source' || t === 'open source')
  ) {
    flags |= PICKER_FLAGS.OPEN_SOURCE;
  }

  return flags;
}

export function hasPickerFlag(flags: number, flag: number): boolean {
  return (flags & flag) === flag;
}

export function buildPickerRowFromOffer(offer: Offer): PickerIndexRow {
  return [
    offer.identity.slug,
    offer.identity.name,
    offer.identity.provider,
    offer.classification.category,
    encodePickerCard(offer.access.requirements.card_required),
    offer.classification.pricing_model,
    encodePickerCommercial(offer.access.commercial_use),
    computeOfferFlags(offer),
  ];
}

export function buildPickerIndexPayload(
  offers: readonly Offer[],
  generatedAt?: string
): PickerIndexPayload {
  const rows = offers
    .map(buildPickerRowFromOffer)
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));

  return {
    version: 1,
    generatedAt: generatedAt ?? new Date().toISOString(),
    rows,
  };
}

function isWordBoundaryMatch(haystack: string, needle: string): boolean {
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    if (idx === 0) return true;
    const prev = haystack.charCodeAt(idx - 1);
    const isSeparator =
      prev === 32 || prev === 45 || prev === 95 || prev === 47 || prev === 46 || prev === 40;
    if (isSeparator) return true;
    idx = haystack.indexOf(needle, idx + 1);
  }
  return false;
}

function scorePickerRow(
  row: PickerIndexRow,
  queryLower: string,
  tokens: readonly string[]
): number {
  const slug = row[0].toLowerCase();
  const name = row[1].toLowerCase();
  const provider = row[2].toLowerCase();
  const category = row[3].toLowerCase();

  // Every token must match at least one searchable field
  for (const token of tokens) {
    if (
      !slug.includes(token) &&
      !name.includes(token) &&
      !provider.includes(token) &&
      !category.includes(token)
    ) {
      return 0;
    }
  }

  let score = 0;

  if (slug === queryLower) score += 1000;
  else if (name === queryLower) score += 950;
  else if (name.startsWith(queryLower)) score += 700;
  else if (slug.startsWith(queryLower)) score += 650;
  else if (isWordBoundaryMatch(name, queryLower)) score += 500;
  else if (isWordBoundaryMatch(slug, queryLower)) score += 450;
  else if (name.includes(queryLower)) score += 380;
  else if (slug.includes(queryLower)) score += 340;
  else if (provider === queryLower) score += 300;
  else if (provider.startsWith(queryLower)) score += 240;
  else if (isWordBoundaryMatch(provider, queryLower)) score += 210;
  else if (provider.includes(queryLower)) score += 180;

  for (const token of tokens) {
    if (slug === token) score += 120;
    if (name === token) score += 110;
    if (isWordBoundaryMatch(name, token)) score += 80;
    else if (name.includes(token)) score += 45;
    if (isWordBoundaryMatch(slug, token)) score += 65;
    else if (slug.includes(token)) score += 35;
    if (isWordBoundaryMatch(provider, token)) score += 40;
    else if (provider.includes(token)) score += 25;
    if (category.includes(token)) score += 15;
  }

  return score;
}

export function filterPickerRows(
  rows: readonly PickerIndexRow[],
  query: string,
  opts: FilterPickerOptions = {}
): PickerIndexRow[] {
  const limit = opts.limit === undefined ? 20 : Math.max(0, Math.floor(opts.limit));
  if (limit === 0) return [];

  const excludeSet = opts.excludeSlugs
    ? opts.excludeSlugs instanceof Set
      ? opts.excludeSlugs
      : new Set(opts.excludeSlugs)
    : null;

  const requiredFlags = opts.requiredFlags ?? 0;
  const queryLower = query.trim().toLowerCase();
  const tokens = queryLower ? Array.from(new Set(queryLower.split(/\s+/).filter(Boolean))) : [];

  const candidates: PickerIndexRow[] = [];
  for (const row of rows) {
    if (excludeSet && excludeSet.has(row[0])) continue;
    if (opts.category && opts.category !== 'all' && row[3] !== opts.category) continue;
    if (opts.card !== undefined && row[4] !== opts.card) continue;
    if (opts.pricing && opts.pricing !== 'all' && row[5] !== opts.pricing) continue;
    if (opts.commercial !== undefined && row[6] !== opts.commercial) continue;
    if (requiredFlags !== 0 && (row[7] & requiredFlags) !== requiredFlags) continue;
    candidates.push(row);
    if (tokens.length === 0 && candidates.length >= limit) {
      return candidates;
    }
  }

  if (tokens.length === 0) {
    return candidates;
  }

  const scored: Array<{ row: PickerIndexRow; score: number }> = [];
  for (const row of candidates) {
    const score = scorePickerRow(row, queryLower, tokens);
    if (score > 0) {
      scored.push({ row, score });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.row[1].length - b.row[1].length ||
      a.row[1].localeCompare(b.row[1]) ||
      a.row[0].localeCompare(b.row[0])
  );

  return scored.slice(0, limit).map((entry) => entry.row);
}
