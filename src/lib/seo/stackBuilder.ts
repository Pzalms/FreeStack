import type { CategoryColorToken, Offer } from '../../types/resource.ts';
import type { PickerIndexRow } from '../compare/pickerSchema.ts';
import { PICKER_CARD, PICKER_COMMERCIAL } from '../compare/pickerSchema.ts';
import type { StackBlueprintDefinition } from './seoHubs.ts';

const ORIGIN = 'https://thefreestack.com';
const VALID_SLUG_RE = /^[a-z0-9-]{1,120}$/;

export type StackLayerKey =
  | 'frontend'
  | 'backend'
  | 'database'
  | 'auth'
  | 'email'
  | 'ai'
  | 'analytics'
  | 'storage';

export interface StackLayerMeta {
  key: StackLayerKey;
  label: string;
  shortLabel: string;
  categoryHints: readonly string[];
  defaultQuery: string;
  placeholder: string;
}

export const STACK_BUILDER_LAYERS: readonly StackLayerMeta[] = [
  {
    key: 'frontend',
    label: 'Frontend / Hosting',
    shortLabel: 'Frontend',
    categoryHints: ['cloud-hosting', 'design-creative'],
    defaultQuery: 'pages',
    placeholder: 'Search static hosting, edge, CDN...',
  },
  {
    key: 'backend',
    label: 'Backend / Runtime',
    shortLabel: 'Backend',
    categoryHints: ['cloud-hosting', 'developer-tools', 'databases-backend'],
    defaultQuery: 'render',
    placeholder: 'Search PaaS, containers, serverless...',
  },
  {
    key: 'database',
    label: 'Database',
    shortLabel: 'Database',
    categoryHints: ['databases-backend'],
    defaultQuery: 'postgres',
    placeholder: 'Search Postgres, MongoDB, SQLite, Redis...',
  },
  {
    key: 'auth',
    label: 'Auth',
    shortLabel: 'Auth',
    categoryHints: ['databases-backend', 'security-networking'],
    defaultQuery: 'auth',
    placeholder: 'Search Clerk, Auth0, Keycloak, OIDC...',
  },
  {
    key: 'email',
    label: 'Email',
    shortLabel: 'Email',
    categoryHints: ['apis-integrations', 'productivity-collaboration'],
    defaultQuery: 'email',
    placeholder: 'Search Resend, transactional email APIs...',
  },
  {
    key: 'ai',
    label: 'AI / LLM API',
    shortLabel: 'AI / LLM',
    categoryHints: ['ai-ml', 'mcp'],
    defaultQuery: 'api',
    placeholder: 'Search Gemini, Groq, OpenRouter, Ollama...',
  },
  {
    key: 'analytics',
    label: 'Analytics / Monitoring',
    shortLabel: 'Analytics',
    categoryHints: ['developer-tools', 'productivity-collaboration'],
    defaultQuery: 'monitoring',
    placeholder: 'Search PostHog, Sentry, Grafana, GlitchTip...',
  },
  {
    key: 'storage',
    label: 'Storage',
    shortLabel: 'Storage',
    categoryHints: ['databases-backend', 'cloud-hosting'],
    defaultQuery: 'storage',
    placeholder: 'Search Backblaze B2, MinIO, object storage...',
  },
];

export const STACK_LAYER_KEYS = new Set<string>(STACK_BUILDER_LAYERS.map((l) => l.key));

export type StackGoalPresetId =
  | 'saas-mvp'
  | 'ai-agent-rag'
  | 'mern'
  | 'fastapi'
  | 'mobile'
  | 'portfolio'
  | 'eu-gdpr'
  | 'blank';

export interface StackGoalPreset {
  id: StackGoalPresetId;
  label: string;
  description: string;
  accentColor: CategoryColorToken;
  isCommercial: boolean;
  slots: Partial<Record<StackLayerKey, string>>;
  note?: string;
}

/**
 * Every pre-populated slug below is verified in live `data/offers/**`.
 * `vercel-hobby` is intentionally excluded from all commercial presets due to ToS §4.
 */
export const STACK_GOAL_PRESETS: readonly StackGoalPreset[] = [
  {
    id: 'saas-mvp',
    label: 'SaaS MVP',
    description: 'Commercial-ready global edge frontend, backend API, Postgres, auth, email, analytics, and S3 storage.',
    accentColor: 'grass-green',
    isCommercial: true,
    slots: {
      frontend: 'cloudflare-pages-workers',
      backend: 'render-free-web-services-static',
      database: 'supabase-free-plan',
      auth: 'clerk-free-authentication-user-mgmt',
      email: 'resend-free-tier',
      analytics: 'posthog-free-analytics-feature-flags',
      storage: 'backblaze-b2-cloud-storage-free',
    },
    note: 'Render free web services spin down after inactivity; verify commercial terms on each provider before launch.',
  },
  {
    id: 'ai-agent-rag',
    label: 'AI Agent / RAG',
    description: 'Free multimodal LLM API, serverless Postgres (pgvector-ready), edge UI, analytics, and storage.',
    accentColor: 'bubblegum-pink',
    isCommercial: true,
    slots: {
      frontend: 'cloudflare-pages-workers',
      backend: 'render-free-web-services-static',
      database: 'neon-serverless-postgres',
      ai: 'google-ai-studio-gemini-free',
      analytics: 'posthog-free-analytics-feature-flags',
      storage: 'backblaze-b2-cloud-storage-free',
    },
    note: 'Enable pgvector on Neon for embeddings; check provider data-usage policies before sending customer prompts.',
  },
  {
    id: 'mern',
    label: 'MERN App',
    description: 'React SPA on Cloudflare Pages, Node/Express API on Render, MongoDB Atlas M0, Clerk auth, and Sentry.',
    accentColor: 'sunshine-yellow',
    isCommercial: true,
    slots: {
      frontend: 'cloudflare-pages-workers',
      backend: 'render-free-web-services-static',
      database: 'mongodb-atlas-free-forever-m0',
      auth: 'clerk-free-authentication-user-mgmt',
      analytics: 'sentry-developer-error-tracking',
    },
    note: 'MongoDB Atlas M0 stays free forever (512 MB). Render free web services sleep after idle periods.',
  },
  {
    id: 'fastapi',
    label: 'Python / FastAPI',
    description: 'Python cloud hosting, Neon Postgres, Auth0, ultra-fast Groq LLM inference, and Sentry tracking.',
    accentColor: 'sky-blue',
    isCommercial: true,
    slots: {
      frontend: 'cloudflare-pages-workers',
      backend: 'pythonanywhere-beginner-free-hosting',
      database: 'neon-serverless-postgres',
      auth: 'auth0-free-identity-platform',
      ai: 'groq-cloud-free-tier',
      analytics: 'sentry-developer-error-tracking',
    },
    note: 'PythonAnywhere free tier restricts outbound allowlisted hosts; switch backend to Render for arbitrary Docker/API calls.',
  },
  {
    id: 'mobile',
    label: 'Mobile App',
    description: 'Open-source Appwrite backend, Supabase Postgres, Clerk auth, Resend email, Sentry, and B2 storage.',
    accentColor: 'tangerine',
    isCommercial: true,
    slots: {
      backend: 'appwrite-cloud-open-source-baas',
      database: 'supabase-free-plan',
      auth: 'clerk-free-authentication-user-mgmt',
      email: 'resend-free-tier',
      analytics: 'sentry-developer-error-tracking',
      storage: 'backblaze-b2-cloud-storage-free',
    },
    note: 'Pair with Codemagic free mobile CI/CD minutes for Flutter, iOS, or Android builds.',
  },
  {
    id: 'portfolio',
    label: 'Portfolio Site',
    description: 'Minimal static hosting on GitHub Pages with PostHog analytics and Backblaze B2 asset storage.',
    accentColor: 'daylight',
    isCommercial: false,
    slots: {
      frontend: 'github-pages-static',
      analytics: 'posthog-free-analytics-feature-flags',
      storage: 'backblaze-b2-cloud-storage-free',
    },
    note: 'Static GitHub Pages sites work well for personal docs, resumes, and open-source project homes.',
  },
  {
    id: 'eu-gdpr',
    label: 'EU / GDPR-First',
    description: 'European cloud region and self-hosted open-source layers with full data residency control.',
    accentColor: 'grass-green',
    isCommercial: true,
    slots: {
      frontend: 'scaleway-stardust-free-cloud',
      backend: 'coolify-open-source-heroku-vercel',
      database: 'neon-serverless-postgres',
      auth: 'keycloak-open-source-iam-sso',
      analytics: 'glitchtip-open-source-error-tracking',
      storage: 'minio-open-source-s3-object-storage',
    },
    note: 'Scaleway requires a payment card for account verification. Self-hosted layers (Coolify, Keycloak, GlitchTip, MinIO) need an EU VPS.',
  },
  {
    id: 'blank',
    label: 'Start Blank',
    description: 'Pick only the layers you need from all 8,480 verified free developer tools.',
    accentColor: 'daylight',
    isCommercial: false,
    slots: {},
  },
];

export const STACK_GOAL_PRESET_MAP: ReadonlyMap<StackGoalPresetId, StackGoalPreset> = new Map(
  STACK_GOAL_PRESETS.map((p) => [p.id, p])
);

export const KNOWN_NON_COMMERCIAL_WARNINGS: Readonly<Record<string, string>> = {
  'vercel-hobby':
    'Vercel Hobby ToS §4 restricts free accounts strictly to personal or non-commercial use. Swap to Cloudflare Pages or Netlify for commercial projects.',
  'elevenlabs-free-voice-tts-api':
    'ElevenLabs free tier is restricted to non-commercial use and requires attribution. Confirm official terms before shipping commercially.',
};

export const KNOWN_TRIAL_WARNINGS: Readonly<Record<string, string>> = {
  'railway-backend-databases-trial':
    'Railway provides limited trial credits rather than an indefinite free tier — check current expiry rules before production use.',
};

export interface StackBuildState {
  presetId: StackGoalPresetId;
  noCardOnly: boolean;
  commercialMode: boolean;
  slots: Partial<Record<StackLayerKey, string>>;
}

export function createDefaultBuildState(presetId: StackGoalPresetId = 'saas-mvp'): StackBuildState {
  const preset = STACK_GOAL_PRESET_MAP.get(presetId) ?? STACK_GOAL_PRESETS[0];
  return {
    presetId: preset.id,
    noCardOnly: false,
    commercialMode: preset.isCommercial,
    slots: { ...preset.slots },
  };
}

function isValidSlug(value: string): boolean {
  return VALID_SLUG_RE.test(value);
}

/**
 * Parses Mode A slot swaps from URL hash (`#slots=slot:slug,slot2:slug2`).
 * Backward-compatible with hashes that also include `#layers=...` (`#layers=a,b&slots=s:x`).
 */
export function parseSlotOverrides(hash: string): Record<string, string> {
  const out: Record<string, string> = {};
  const match = hash.match(/[#&]slots=([^&]*)/);
  if (!match || !match[1]) return out;
  for (const part of match[1].split(',')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const rawSlot = decodeURIComponentSafe(part.slice(0, colon)).trim().toLowerCase();
    const rawSlug = decodeURIComponentSafe(part.slice(colon + 1)).trim().toLowerCase();
    if (rawSlot && isValidSlug(rawSlot) && isValidSlug(rawSlug)) {
      out[rawSlot] = rawSlug;
    }
  }
  return out;
}

export function serializeSlotOverrides(
  overrides: Readonly<Record<string, string>>
): string {
  const entries = Object.entries(overrides)
    .filter(([slot, slug]) => isValidSlug(slot) && isValidSlug(slug))
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return '';
  return `slots=${entries.map(([slot, slug]) => `${encodeURIComponent(slot)}:${encodeURIComponent(slug)}`).join(',')}`;
}

/**
 * Merges Mode A `#slots=...` updates cleanly while preserving existing `#layers=...` if present.
 */
export function buildModeAHash(
  selectedLayers: readonly string[] | null,
  overrides: Readonly<Record<string, string>>
): string {
  const parts: string[] = [];
  if (selectedLayers && selectedLayers.length > 0) {
    parts.push(`layers=${selectedLayers.map((s) => encodeURIComponent(s)).join(',')}`);
  }
  const slotPart = serializeSlotOverrides(overrides);
  if (slotPart) parts.push(slotPart);
  return parts.length > 0 ? `#${parts.join('&')}` : '';
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function isBuildHash(hash: string): boolean {
  return /[#&]build=/.test(hash);
}

/**
 * Parses Mode B custom stack state from `#build=p:saas-mvp;nc:1;cm:1;frontend:slug,database:slug`.
 * Returns `null` when no `#build=` segment is present.
 */
export function parseStackBuildHash(hash: string): StackBuildState | null {
  const match = hash.match(/[#&]build=([^&]*)/);
  if (!match) return null;

  const raw = decodeURIComponentSafe(match[1]);
  const segments = raw.split(';').filter(Boolean);
  let presetId: StackGoalPresetId = 'blank';
  let noCardOnly = false;
  let commercialMode = false;
  const slots: Partial<Record<StackLayerKey, string>> = {};
  let hasExplicitSlotsSegment = false;

  for (const seg of segments) {
    if (seg.startsWith('p:')) {
      const candidate = seg.slice(2).trim().toLowerCase() as StackGoalPresetId;
      if (STACK_GOAL_PRESET_MAP.has(candidate)) presetId = candidate;
    } else if (seg === 'nc:1') {
      noCardOnly = true;
    } else if (seg === 'nc:0') {
      noCardOnly = false;
    } else if (seg === 'cm:1') {
      commercialMode = true;
    } else if (seg === 'cm:0') {
      commercialMode = false;
    } else if (seg.startsWith('s:')) {
      hasExplicitSlotsSegment = true;
      const pairs = seg.slice(2).split(',').filter(Boolean);
      for (const pair of pairs) {
        const colon = pair.indexOf(':');
        if (colon <= 0) continue;
        const key = pair.slice(0, colon).trim().toLowerCase();
        const slug = pair.slice(colon + 1).trim().toLowerCase();
        if (STACK_LAYER_KEYS.has(key) && isValidSlug(slug)) {
          slots[key as StackLayerKey] = slug;
        }
      }
    }
  }

  if (!hasExplicitSlotsSegment && presetId !== 'blank') {
    const preset = STACK_GOAL_PRESET_MAP.get(presetId);
    if (preset) {
      return {
        presetId,
        noCardOnly,
        commercialMode,
        slots: { ...preset.slots },
      };
    }
  }

  return {
    presetId,
    noCardOnly,
    commercialMode,
    slots,
  };
}

export function serializeStackBuildHash(state: StackBuildState): string {
  const slotEntries = STACK_BUILDER_LAYERS.map((layer) => {
    const slug = state.slots[layer.key];
    return slug && isValidSlug(slug) ? `${layer.key}:${slug}` : null;
  }).filter((v): v is string => v !== null);

  const parts: string[] = [
    `p:${state.presetId}`,
    `nc:${state.noCardOnly ? '1' : '0'}`,
    `cm:${state.commercialMode ? '1' : '0'}`,
    `s:${slotEntries.join(',')}`,
  ];
  return `#build=${parts.join(';')}`;
}

export interface StackEntryRef {
  slot: string;
  label: string;
  slug: string;
}

export interface StackGuardrailWarning {
  slug: string;
  reason: string;
}

export interface StackGuardrailSummary {
  totalCount: number;
  knownCount: number;
  noCardCount: number;
  cardRequiredSlugs: string[];
  unknownCardSlugs: string[];
  nonCommercialSlugs: StackGuardrailWarning[];
  trialWarningSlugs: StackGuardrailWarning[];
  commercialMode: boolean;
  badgeText: string;
}

export function getNonCommercialWarning(
  slug: string,
  offer?: Offer,
  pickerRow?: PickerIndexRow
): string | null {
  if (KNOWN_NON_COMMERCIAL_WARNINGS[slug]) {
    return KNOWN_NON_COMMERCIAL_WARNINGS[slug];
  }
  if (offer) {
    if (offer.access.commercial_use === 'not_allowed') {
      return `${offer.identity.name} is marked non-commercial in FreeStack — confirm official terms before commercial deployment.`;
    }
    if (offer.access.commercial_use === 'restricted') {
      return `${offer.identity.name} has commercial-use restrictions — review official terms before launching.`;
    }
  } else if (pickerRow && pickerRow[6] === PICKER_COMMERCIAL.RESTRICTED) {
    return `${pickerRow[1]} has documented commercial-use restrictions — review official terms.`;
  }
  return null;
}

export function getTrialWarning(
  slug: string,
  offer?: Offer,
  pickerRow?: PickerIndexRow
): string | null {
  if (KNOWN_TRIAL_WARNINGS[slug]) {
    return KNOWN_TRIAL_WARNINGS[slug];
  }
  if (/^n8n.*cloud/i.test(slug) || (pickerRow && /\bn8n\b/i.test(pickerRow[1]) && /\bcloud\b/i.test(pickerRow[1]))) {
    return 'n8n Cloud offers a time-limited trial rather than a permanent free tier; self-host Community Edition for ongoing free use.';
  }
  if (offer) {
    if (offer.access.validity.type === 'trial_period') {
      return `${offer.identity.name} is a time-limited trial period${offer.access.validity.duration ? ` (${offer.access.validity.duration})` : ''}.`;
    }
    if (offer.access.validity.type === 'credit_based') {
      return `${offer.identity.name} uses metered free credits — monitor balance before production use.`;
    }
    if (offer.access.validity.type === 'fixed_period' && offer.access.end_date) {
      return `${offer.identity.name} free access ends on ${offer.access.end_date}.`;
    }
  }
  return null;
}

export function evaluateStackGuardrails(
  entries: readonly StackEntryRef[],
  offersBySlug: Readonly<Record<string, Offer>>,
  pickerRowsBySlug?: ReadonlyMap<string, PickerIndexRow>,
  options: { commercialMode?: boolean } = {}
): StackGuardrailSummary {
  const commercialMode = Boolean(options.commercialMode);
  const seen = new Set<string>();
  let knownCount = 0;
  let noCardCount = 0;
  const cardRequiredSlugs: string[] = [];
  const unknownCardSlugs: string[] = [];
  const nonCommercialSlugs: StackGuardrailWarning[] = [];
  const trialWarningSlugs: StackGuardrailWarning[] = [];

  for (const entry of entries) {
    if (!entry.slug || seen.has(entry.slug)) continue;
    seen.add(entry.slug);
    const offer = offersBySlug[entry.slug];
    const row = pickerRowsBySlug?.get(entry.slug);

    if (offer) {
      knownCount += 1;
      const card = offer.access.requirements.card_required;
      if (card === 'not_required') noCardCount += 1;
      else if (card === 'required') cardRequiredSlugs.push(entry.slug);
      else unknownCardSlugs.push(entry.slug);
    } else if (row) {
      knownCount += 1;
      if (row[4] === PICKER_CARD.NOT_REQUIRED) noCardCount += 1;
      else if (row[4] === PICKER_CARD.REQUIRED) cardRequiredSlugs.push(entry.slug);
      else unknownCardSlugs.push(entry.slug);
    } else {
      unknownCardSlugs.push(entry.slug);
    }

    const nonCommercial = getNonCommercialWarning(entry.slug, offer, row);
    if (nonCommercial) {
      nonCommercialSlugs.push({ slug: entry.slug, reason: nonCommercial });
    }

    const trial = getTrialWarning(entry.slug, offer, row);
    if (trial) {
      trialWarningSlugs.push({ slug: entry.slug, reason: trial });
    }
  }

  const totalCount = seen.size;
  let badgeText = '0 layers selected';
  if (totalCount > 0) {
    if (knownCount === 0) {
      badgeText = `${totalCount} ${totalCount === 1 ? 'layer' : 'layers'} · Checking card rules`;
    } else if (cardRequiredSlugs.length > 0) {
      badgeText = `${noCardCount}/${totalCount} No-Card · Card required on ${cardRequiredSlugs.length}`;
    } else if (noCardCount === totalCount) {
      badgeText = `${noCardCount}/${totalCount} No-Card`;
    } else {
      badgeText = `${noCardCount}/${totalCount} No-Card`;
    }
  }

  return {
    totalCount,
    knownCount,
    noCardCount,
    cardRequiredSlugs,
    unknownCardSlugs,
    nonCommercialSlugs,
    trialWarningSlugs,
    commercialMode,
    badgeText,
  };
}

function escapeMdInline(text: string): string {
  return text.replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').trim();
}

function formatCardText(slug: string, offer?: Offer, row?: PickerIndexRow): string {
  if (offer) {
    const c = offer.access.requirements.card_required;
    if (c === 'not_required') return 'No card';
    if (c === 'required') return 'Card required';
    return 'Card unconfirmed';
  }
  if (row) {
    if (row[4] === PICKER_CARD.NOT_REQUIRED) return 'No card';
    if (row[4] === PICKER_CARD.REQUIRED) return 'Card required';
  }
  return 'Card unconfirmed';
}

function formatLimitsSummary(offer?: Offer): string {
  if (!offer || offer.access.free_limits.length === 0) return 'See official docs';
  return offer.access.free_limits
    .slice(0, 3)
    .map(
      (l) =>
        `${l.name}: ${l.value === null ? 'See docs' : String(l.value)}${l.period ? ` (${l.period})` : ''}`
    )
    .join('; ');
}

export function formatCustomStackMarkdown(
  state: StackBuildState,
  offersBySlug: Readonly<Record<string, Offer>>,
  pickerRowsBySlug: ReadonlyMap<string, PickerIndexRow> | undefined,
  guardrails: StackGuardrailSummary,
  origin = ORIGIN
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const preset = STACK_GOAL_PRESET_MAP.get(state.presetId);
  const title = preset && preset.id !== 'blank' ? `Custom $0 ${preset.label} Stack` : 'Custom $0 Developer Stack';
  const shareUrl = `${cleanOrigin}/stacks${serializeStackBuildHash(state)}`;

  const activeLayers = STACK_BUILDER_LAYERS.map((layer) => ({
    layer,
    slug: state.slots[layer.key],
  })).filter((item): item is { layer: StackLayerMeta; slug: string } => Boolean(item.slug));

  const lines: string[] = [
    `# ${title}`,
    '',
    `Built with [FreeStack](${shareUrl}) · ${guardrails.badgeText}${state.commercialMode ? ' · Commercial use check enabled' : ''}`,
    '',
    '| Layer | Tool | Card Rule | Free Tier Summary | Links |',
    '| --- | --- | --- | --- | --- |',
  ];

  for (const { layer, slug } of activeLayers) {
    const offer = offersBySlug[slug];
    const row = pickerRowsBySlug?.get(slug);
    const name = offer?.identity.name ?? row?.[1] ?? slug;
    const offerUrl = `${cleanOrigin}/offer/${encodeURIComponent(slug)}`;
    const docsUrl = offer?.links.documentation ?? offer?.links.official;
    const linksCell = docsUrl
      ? `[FreeStack](${offerUrl}) · [Docs](${docsUrl})`
      : `[FreeStack](${offerUrl})`;

    lines.push(
      `| ${escapeMdInline(layer.label)} | [${escapeMdInline(name)}](${offerUrl}) | ${formatCardText(slug, offer, row)} | ${escapeMdInline(formatLimitsSummary(offer))} | ${linksCell} |`
    );
  }

  const warnings: string[] = [];
  if (guardrails.cardRequiredSlugs.length > 0) {
    warnings.push(`Card required: ${guardrails.cardRequiredSlugs.join(', ')}`);
  }
  for (const w of guardrails.nonCommercialSlugs) {
    if (state.commercialMode) warnings.push(`Commercial warning (${w.slug}): ${w.reason}`);
  }
  for (const w of guardrails.trialWarningSlugs) {
    warnings.push(`Trial/credit note (${w.slug}): ${w.reason}`);
  }
  if (warnings.length > 0) {
    lines.push('', '## Warnings', '');
    for (const w of warnings) lines.push(`- ${w}`);
  }

  lines.push(
    '',
    '---',
    `Verify live pricing and terms before deploying. Shareable link: ${shareUrl}`
  );
  return lines.join('\n');
}

export function formatSetupChecklistMarkdown(
  state: StackBuildState,
  offersBySlug: Readonly<Record<string, Offer>>,
  pickerRowsBySlug: ReadonlyMap<string, PickerIndexRow> | undefined,
  guardrails: StackGuardrailSummary,
  origin = ORIGIN
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const preset = STACK_GOAL_PRESET_MAP.get(state.presetId);
  const title = preset && preset.id !== 'blank' ? `${preset.label} Setup Checklist` : 'Custom $0 Stack Setup Checklist';
  const shareUrl = `${cleanOrigin}/stacks${serializeStackBuildHash(state)}`;

  const activeLayers = STACK_BUILDER_LAYERS.map((layer) => ({
    layer,
    slug: state.slots[layer.key],
  })).filter((item): item is { layer: StackLayerMeta; slug: string } => Boolean(item.slug));

  const lines: string[] = [
    `# ${title}`,
    '',
    `Source: [FreeStack Stack Builder](${shareUrl}) (${guardrails.badgeText})`,
    '',
    '## Provisioning steps',
    '',
  ];

  activeLayers.forEach(({ layer, slug }, idx) => {
    const offer = offersBySlug[slug];
    const row = pickerRowsBySlug?.get(slug);
    const name = offer?.identity.name ?? row?.[1] ?? slug;
    const targetUrl = offer?.links.signup ?? offer?.links.official ?? `${cleanOrigin}/offer/${encodeURIComponent(slug)}`;
    const card = formatCardText(slug, offer, row);
    lines.push(
      `- [ ] ${idx + 1}. **${layer.label}** — Sign up / set up [${escapeMdInline(name)}](${targetUrl}) (${card})`
    );
    const nc = getNonCommercialWarning(slug, offer, row);
    if (nc && state.commercialMode) {
      lines.push(`  - [ ] Confirm commercial-use license/terms: ${nc}`);
    }
    const tr = getTrialWarning(slug, offer, row);
    if (tr) {
      lines.push(`  - [ ] Note credit/trial rule: ${tr}`);
    }
  });

  lines.push(
    '- [ ] Store API keys and secrets in `.env.local` (never commit secrets to Git).',
    '- [ ] Confirm billing alerts or usage caps on every provider before launching.'
  );
  return lines.join('\n');
}

export function formatSwappedBlueprintMarkdown(
  stack: StackBlueprintDefinition,
  visibleLayers: StackBlueprintDefinition['layers'],
  effectiveSlugBySlot: Readonly<Record<string, string>>,
  offersBySlug: Readonly<Record<string, Offer>>,
  pickerRowsBySlug: ReadonlyMap<string, PickerIndexRow> | undefined,
  guardrails: StackGuardrailSummary,
  hash: string,
  origin = ORIGIN
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const shareUrl = `${cleanOrigin}/stacks/${encodeURIComponent(stack.slug)}${hash}`;
  const lines: string[] = [
    `# ${stack.heading} (Customized)`,
    '',
    stack.summary,
    '',
    `Source: [The FreeStack](${shareUrl}) · ${guardrails.badgeText}`,
    '',
    '## Architecture layers',
    '',
  ];

  visibleLayers.forEach((layer, idx) => {
    const activeSlug = effectiveSlugBySlot[layer.slot] ?? layer.slug;
    const swapped = activeSlug !== layer.slug;
    const offer = offersBySlug[activeSlug];
    const row = pickerRowsBySlug?.get(activeSlug);
    const name = offer?.identity.name ?? row?.[1] ?? activeSlug.replace(/-/g, ' ');
    const provider = offer?.identity.provider ?? row?.[2] ?? 'FreeStack';
    const offerUrl = `${cleanOrigin}/offer/${encodeURIComponent(activeSlug)}`;
    const badgeUrl = `${cleanOrigin}/badge/${encodeURIComponent(activeSlug)}.svg`;

    lines.push(
      `${idx + 1}. **${layer.role}** — [${escapeMdInline(name)}](${offerUrl}) by ${escapeMdInline(provider)} (${formatCardText(activeSlug, offer, row)})${swapped ? ` *(swapped from ${layer.slug})*` : ''}`
    );
    lines.push(`   ${swapped ? 'Custom replacement selected in FreeStack.' : layer.why}`);
    lines.push(`   ![${escapeMdInline(name)} — FreeStack status](${badgeUrl})`);
    lines.push('');
  });

  if (guardrails.nonCommercialSlugs.length > 0 || guardrails.cardRequiredSlugs.length > 0 || guardrails.trialWarningSlugs.length > 0) {
    lines.push('## Guardrail notes', '');
    for (const w of guardrails.nonCommercialSlugs) lines.push(`- Non-commercial warning (${w.slug}): ${w.reason}`);
    if (guardrails.cardRequiredSlugs.length > 0) {
      lines.push(`- Credit card required: ${guardrails.cardRequiredSlugs.join(', ')}`);
    }
    for (const w of guardrails.trialWarningSlugs) lines.push(`- Trial/credit note (${w.slug}): ${w.reason}`);
    lines.push('');
  }

  lines.push('---');
  lines.push(`Built with ${guardrails.totalCount} verified free layers. Explore more $0 starter stacks at [The FreeStack](${cleanOrigin}/stacks).`);
  return lines.join('\n');
}
