import test from 'node:test';
import assert from 'node:assert/strict';
import type { Offer } from '../../types/resource.ts';
import {
  PICKER_CARD,
  PICKER_COMMERCIAL,
  PICKER_FLAGS,
  buildPickerIndexPayload,
  buildPickerRowFromOffer,
  filterPickerRows,
  hasPickerFlag,
  type PickerIndexRow,
} from './pickerSchema.ts';
import {
  buildCompareSearch,
  extractCompareAttributes,
  findMatchingComparisonHub,
  formatCompareMarkdown,
  parseCompareParams,
} from './compareState.ts';

function makeOffer(overrides: {
  slug?: string;
  name?: string;
  provider?: string;
  category?: Offer['classification']['category'];
  resourceType?: Offer['classification']['resource_type'];
  pricingModel?: Offer['classification']['pricing_model'];
  tags?: string[];
  card?: Offer['access']['requirements']['card_required'];
  paymentNotes?: string | null;
  commercialUse?: Offer['access']['commercial_use'];
  quotas?: Offer['access']['quotas'];
  freeLimits?: Offer['access']['free_limits'];
  endDate?: string | null;
  validity?: Partial<Offer['access']['validity']>;
  phone?: Offer['access']['requirements']['phone_verification'];
  idKyc?: Offer['access']['requirements']['id_kyc'];
  waitlist?: Offer['access']['requirements']['waitlist'];
  studentAccess?: Offer['eligibility']['student_access'];
  regions?: string[];
  regionLimits?: string | null;
  restrictions?: string[];
  lastVerifiedAt?: string | null;
  pricingUrl?: string | null;
  docsUrl?: string | null;
}): Offer {
  const slug = overrides.slug ?? 'sample-tool';
  return {
    schema_version: '1.0.0',
    identity: {
      id: slug,
      name: overrides.name ?? 'Sample Tool',
      slug,
      provider: overrides.provider ?? 'SampleCo',
    },
    classification: {
      category: overrides.category ?? 'databases-backend',
      subcategory: 'PostgreSQL',
      resource_type: overrides.resourceType ?? 'cloud_service',
      pricing_model: overrides.pricingModel ?? 'free_tier',
      tags: overrides.tags ?? [],
    },
    description: 'Sample description.',
    access: {
      free_limits: overrides.freeLimits ?? [{ name: 'Storage', value: '500 MB', period: null }],
      ...(overrides.quotas !== undefined ? { quotas: overrides.quotas } : {}),
      ...(overrides.commercialUse !== undefined ? { commercial_use: overrides.commercialUse } : {}),
      ...(overrides.endDate !== undefined ? { end_date: overrides.endDate } : {}),
      requirements: {
        account_required: 'required',
        card_required: overrides.card ?? 'not_required',
        payment_method_notes: overrides.paymentNotes ?? null,
        ...(overrides.phone !== undefined ? { phone_verification: overrides.phone } : {}),
        ...(overrides.idKyc !== undefined ? { id_kyc: overrides.idKyc } : {}),
        ...(overrides.waitlist !== undefined ? { waitlist: overrides.waitlist } : {}),
      },
      validity: {
        type: 'ongoing',
        duration: null,
        auto_renewal: null,
        ...overrides.validity,
      },
      restrictions: overrides.restrictions ?? [],
    },
    eligibility: {
      student_access: overrides.studentAccess ?? 'eligible',
      regions: overrides.regions ?? ['Global'],
      region_limits: overrides.regionLimits ?? null,
      conditions: null,
    },
    links: {
      official: `https://example.com/${slug}`,
      pricing: overrides.pricingUrl ?? null,
      documentation: overrides.docsUrl ?? null,
    },
    evidence: { sources: [], claims: [] },
    verification: {
      status: 'verified',
      last_verified_at: overrides.lastVerifiedAt ?? '2026-12-20',
      notes: null,
    },
    metadata: {
      created_at: '2026-01-01',
      updated_at: '2026-12-20',
    },
  };
}

test('buildPickerRowFromOffer: encodes card, commercial_use strictly, and bitmask flags', () => {
  const unknownComm = makeOffer({
    slug: 'supabase-free-plan',
    name: 'Supabase',
    provider: 'Supabase',
    category: 'databases-backend',
    pricingModel: 'open_source',
    card: 'not_required',
    tags: ['no-api-key', 'cors-enabled', 'EU'],
    regions: ['Global'],
  });
  const row = buildPickerRowFromOffer(unknownComm);
  assert.equal(row[0], 'supabase-free-plan');
  assert.equal(row[1], 'Supabase');
  assert.equal(row[2], 'Supabase');
  assert.equal(row[3], 'databases-backend');
  assert.equal(row[4], PICKER_CARD.NOT_REQUIRED);
  assert.equal(row[5], 'open_source');
  assert.equal(row[6], PICKER_COMMERCIAL.UNKNOWN, 'absent commercial_use must stay 0 (unknown)');
  assert.equal(hasPickerFlag(row[7], PICKER_FLAGS.NO_API_KEY), true);
  assert.equal(hasPickerFlag(row[7], PICKER_FLAGS.CORS), true);
  assert.equal(hasPickerFlag(row[7], PICKER_FLAGS.EU), true);
  assert.equal(hasPickerFlag(row[7], PICKER_FLAGS.OPEN_SOURCE), true);
  assert.equal(hasPickerFlag(row[7], PICKER_FLAGS.MCP), false);
  assert.equal(hasPickerFlag(row[7], PICKER_FLAGS.OFFICIAL), false);
  assert.equal(
    hasPickerFlag(row[7], PICKER_FLAGS.STUDENT),
    false,
    'general student_access=eligible must not set STUDENT flag'
  );

  const allowed = buildPickerRowFromOffer(
    makeOffer({
      category: 'mcp',
      resourceType: 'mcp_server',
      commercialUse: 'allowed',
      card: 'required',
      tags: ['official-implementation'],
    })
  );
  assert.equal(allowed[4], PICKER_CARD.REQUIRED);
  assert.equal(allowed[6], PICKER_COMMERCIAL.ALLOWED);
  assert.equal(hasPickerFlag(allowed[7], PICKER_FLAGS.MCP), true);
  assert.equal(hasPickerFlag(allowed[7], PICKER_FLAGS.OFFICIAL), true);

  const restricted = buildPickerRowFromOffer(
    makeOffer({
      commercialUse: 'not_allowed',
      card: 'unknown',
      studentAccess: 'exclusive',
      tags: ['official-mcp'],
    })
  );
  assert.equal(restricted[4], PICKER_CARD.UNKNOWN);
  assert.equal(restricted[6], PICKER_COMMERCIAL.RESTRICTED);
  assert.equal(hasPickerFlag(restricted[7], PICKER_FLAGS.STUDENT), true);
  assert.equal(hasPickerFlag(restricted[7], PICKER_FLAGS.OFFICIAL), true);

  const payload = buildPickerIndexPayload([unknownComm, makeOffer({ name: 'Alpha' })], '2026-12-23T00:00:00.000Z');
  assert.equal(payload.version, 1);
  assert.equal(payload.generatedAt, '2026-12-23T00:00:00.000Z');
  assert.equal(payload.rows[0][1], 'Alpha', 'rows should sort deterministically by name');
});

test('filterPickerRows: prioritizes exact slug/name prefix > word match > provider match and caps results', () => {
  const rows: PickerIndexRow[] = [
    ['database-tool', 'Database Tool', 'Neon', 'databases-backend', 1, 'free_tier', 0, 0],
    ['my-neon-wrapper', 'My Neon Wrapper', 'Community', 'developer-tools', 1, 'open_source', 0, 64],
    ['neon-serverless', 'Neon Serverless Postgres', 'Neon', 'databases-backend', 1, 'free_tier', 1, 32],
    ['neon', 'Neon', 'Neon Inc', 'databases-backend', 1, 'free_tier', 1, 0],
    ['superneon-db', 'Superneon DB', 'OtherCo', 'databases-backend', 2, 'free_tier', 0, 0],
  ];

  const ranked = filterPickerRows(rows, 'neon');
  assert.deepEqual(
    ranked.map((r) => r[0]),
    ['neon', 'neon-serverless', 'my-neon-wrapper', 'superneon-db', 'database-tool']
  );

  // Slug prefix match should outrank word match and provider-only match
  const slugPrefixRows: PickerIndexRow[] = [
    ['database-tool', 'Database Tool', 'Neon', 'databases-backend', 1, 'free_tier', 0, 0],
    ['my-neon-wrapper', 'My Neon Wrapper', 'Community', 'developer-tools', 1, 'open_source', 0, 64],
    ['neon-cli-helper', 'CLI Helper', 'Community', 'developer-tools', 1, 'open_source', 0, 64],
  ];
  assert.deepEqual(
    filterPickerRows(slugPrefixRows, 'neon').map((r) => r[0]),
    ['neon-cli-helper', 'my-neon-wrapper', 'database-tool']
  );

  const euFiltered = filterPickerRows(rows, 'neon', { requiredFlags: PICKER_FLAGS.EU });
  assert.deepEqual(
    euFiltered.map((r) => r[0]),
    ['neon-serverless']
  );

  const excluded = filterPickerRows(rows, 'neon', { excludeSlugs: ['neon', 'neon-serverless'] });
  assert.equal(excluded.some((r) => r[0] === 'neon'), false);
  assert.equal(excluded.some((r) => r[0] === 'neon-serverless'), false);

  const manyRows: PickerIndexRow[] = Array.from({ length: 40 }, (_, i) => [
    `tool-${i}`,
    `Tool ${i}`,
    'Provider',
    'developer-tools',
    1,
    'free_tier',
    0,
    0,
  ]);
  assert.equal(filterPickerRows(manyRows, 'tool').length, 20, 'default cap must be 20');
  assert.equal(filterPickerRows(manyRows, '', { limit: 5 }).length, 5);
});

test('parseCompareParams & buildCompareSearch: round-trips, dedups, and caps at 3 unique slugs', () => {
  const parsed = parseCompareParams('?a=Supabase&b=neon&c=supabase&q=%20postgres%20');
  assert.deepEqual(parsed, { slugs: ['supabase', 'neon'], q: 'postgres' });

  const invalid = parseCompareParams('?a=BAD SLUG!&b=neon&c=turso');
  assert.deepEqual(invalid, { slugs: ['neon', 'turso'], q: '' });

  assert.equal(
    buildCompareSearch(['supabase', 'neon', 'supabase', 'turso', 'extra'], '  db  '),
    '?a=supabase&b=neon&c=turso&q=db'
  );
  assert.equal(buildCompareSearch(['', 'invalid!'], '   '), '');

  const roundTrip = parseCompareParams(buildCompareSearch(['alpha', 'beta', 'gamma'], 'sql'));
  assert.deepEqual(roundTrip, { slugs: ['alpha', 'beta', 'gamma'], q: 'sql' });
});

test('findMatchingComparisonHub: matches {a, b} order-independently even when c is selected', () => {
  const hubs = [
    { slug: 'supabase-vs-neon', leftSlug: 'supabase-free-plan', rightSlug: 'neon-serverless-postgres', title: 'Supabase vs Neon' },
    { slug: 'groq-vs-cerebras', leftSlug: 'groq-cloud-free-tier', rightSlug: 'cerebras-inference-free-api', title: 'Groq vs Cerebras' },
  ];

  assert.equal(
    findMatchingComparisonHub(['supabase-free-plan', 'neon-serverless-postgres'], hubs)?.slug,
    'supabase-vs-neon'
  );
  assert.equal(
    findMatchingComparisonHub(['neon-serverless-postgres', 'supabase-free-plan'], hubs)?.slug,
    'supabase-vs-neon'
  );
  assert.equal(
    findMatchingComparisonHub(
      ['neon-serverless-postgres', 'supabase-free-plan', 'turso-starter-libsql'],
      hubs
    )?.slug,
    'supabase-vs-neon'
  );
  assert.equal(
    findMatchingComparisonHub(
      ['turso-starter-libsql', 'supabase-free-plan', 'neon-serverless-postgres'],
      hubs
    ),
    undefined,
    'must match specifically {a, b}, not {b, c}'
  );
  assert.equal(findMatchingComparisonHub(['supabase-free-plan'], hubs), undefined);
});

test('extractCompareAttributes: strictly preserves real fields and marks absent commercial_use unknown', () => {
  const offer = makeOffer({
    slug: 'groq-cloud-free-tier',
    name: 'GroqCloud',
    provider: 'Groq',
    category: 'ai-ml',
    resourceType: 'api',
    quotas: { rpm: 30, rpd: 14400, tpm: 6000, context: 131072 },
    freeLimits: [{ name: 'Requests', value: 30, period: 'per minute' }],
    paymentNotes: 'No card needed for API keys.',
    restrictions: ['Rate limits vary by model'],
    phone: 'not_required',
    idKyc: 'unknown',
    waitlist: 'not_required',
    regions: ['Global'],
    regionLimits: 'Restricted in sanctioned regions',
    pricingUrl: 'https://groq.com/pricing',
    docsUrl: 'https://console.groq.com/docs',
    lastVerifiedAt: '2026-12-22',
  });

  const attrs = extractCompareAttributes(offer);
  assert.equal(attrs.commercialUse, 'unknown');
  assert.equal(attrs.commercialUseLabel, 'Unknown — check docs');
  assert.equal(attrs.cardLabel, 'No card required');
  assert.deepEqual(attrs.quotas, {
    rpm: 30,
    rpd: 14400,
    tpm: 6000,
    tpd: null,
    context: 131072,
  });
  assert.equal(attrs.phoneVerification, 'not_required');
  assert.equal(attrs.idKyc, 'unknown');
  assert.equal(attrs.waitlist, 'not_required');
  assert.equal(attrs.paymentMethodNotes, 'No card needed for API keys.');
  assert.deepEqual(attrs.restrictions, ['Rate limits vary by model']);
  assert.equal(attrs.regionLimits, 'Restricted in sanctioned regions');
  assert.equal(attrs.lastVerifiedAt, '2026-12-22');
  assert.equal(attrs.links.pricing, 'https://groq.com/pricing');
  assert.equal(attrs.links.documentation, 'https://console.groq.com/docs');
});

test('formatCompareMarkdown: escapes pipes/newlines, includes unknown label and attribution', () => {
  assert.equal(formatCompareMarkdown([]), '');

  const left = makeOffer({
    slug: 'alpha-db',
    name: 'Alpha | DB',
    provider: 'Alpha\nCorp',
    freeLimits: [{ name: 'Rows | Storage', value: '500 MB', period: 'month' }],
    restrictions: ['Pauses after 7 days | idle'],
    pricingUrl: 'https://example.com/alpha/pricing',
    docsUrl: 'https://example.com/alpha/docs',
  });
  const right = makeOffer({
    slug: 'beta-db',
    name: 'Beta DB',
    provider: 'Beta Inc',
    commercialUse: 'restricted',
    card: 'required',
    paymentNotes: 'Verification hold',
  });

  const md = formatCompareMarkdown([left, right], 'https://thefreestack.com/');
  assert.ok(md.includes('[Alpha \\| DB](https://thefreestack.com/offer/alpha-db)'));
  assert.ok(md.includes('Alpha Corp'), 'newlines must collapse to single space');
  assert.ok(md.includes('Rows \\| Storage: 500 MB (month)'));
  assert.ok(md.includes('Pauses after 7 days \\| idle'));
  assert.ok(md.includes('Unknown — check docs'));
  assert.ok(md.includes('Restricted — check docs'));
  assert.ok(md.includes('Payment notes'));
  assert.ok(md.includes('https://thefreestack.com/compare?a=alpha-db&b=beta-db'));
  assert.ok(md.includes('[Pricing](https://example.com/alpha/pricing)'));
  assert.ok(md.includes('[Docs](https://example.com/alpha/docs)'));
});
