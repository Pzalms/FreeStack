import type { Offer } from '../../types/resource.ts';
import type { StackBlueprintDefinition } from './seoHubs.ts';
import { formatCatalogCount } from './catalogStats.ts';
import { escapeHtmlText } from '../server/securityUtils.ts';

const ORIGIN = 'https://thefreestack.com';

export interface StackLayerCopy {
  role: string;
  name: string;
  provider: string;
  slug: string;
  offerUrl: string;
  badgeUrl: string;
  why: string;
}

export function buildStackLayerCopy(
  stack: StackBlueprintDefinition,
  offersBySlug: Record<string, Offer>,
  selectedSlugs?: ReadonlySet<string>,
): StackLayerCopy[] {
  const layers =
    selectedSlugs !== undefined
      ? stack.layers.filter((layer) => selectedSlugs.has(layer.slug))
      : stack.layers;
  return layers.map((layer) => {
    const offer = offersBySlug[layer.slug];
    const name = offer ? offer.identity.name : layer.slug.replace(/-/g, ' ');
    const provider = offer ? offer.identity.provider : 'FreeStack';
    const offerUrl = `${ORIGIN}/offer/${encodeURIComponent(layer.slug)}`;
    const badgeUrl = `${ORIGIN}/badge/${encodeURIComponent(layer.slug)}.svg`;
    return { role: layer.role, name, provider, slug: layer.slug, offerUrl, badgeUrl, why: layer.why };
  });
}

/**
 * Markdown for copying a whole stack: attribution header, one line per layer
 * with role, name, provider, link and badge, then a citation footer.
 * Caps at all layers (stacks are small by design); follows blueprint layer order.
 */
export function buildStackCopyMarkdown(
  stack: StackBlueprintDefinition,
  offersBySlug: Record<string, Offer>,
  selectedSlugs?: ReadonlySet<string>,
): string {
  const layers = buildStackLayerCopy(stack, offersBySlug, selectedSlugs);
  const lines: string[] = [
    `# ${stack.heading}`,
    '',
    stack.summary,
    '',
    `Source: [The FreeStack](${ORIGIN}/stacks/${encodeURIComponent(stack.slug)})`,
    '',
    '## Architecture layers',
    '',
  ];

  for (const [idx, layer] of layers.entries()) {
    lines.push(
      `${idx + 1}. **${layer.role}** — [${layer.name}](${layer.offerUrl}) by ${layer.provider}`,
    );
    lines.push(`   ${layer.why}`);
    lines.push(`   ![${layer.name} — FreeStack status](${layer.badgeUrl})`);
    lines.push('');
  }

  lines.push('---');
  lines.push(
    `Built with ${formatCatalogCount(layers.length)} verified free layers. Explore more $0 starter stacks at [The FreeStack](${ORIGIN}/stacks).`,
  );
  return lines.join('\n');
}

/**
 * JSON-LD HowTo node mirroring the visible stack steps, one step per layer.
 */
export function buildStackHowToJsonLd(
  stack: StackBlueprintDefinition,
  offersBySlug: Record<string, Offer>,
): Record<string, unknown> | null {
  const layers = buildStackLayerCopy(stack, offersBySlug);
  if (layers.length === 0) return null;

  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: stack.heading,
    description: stack.description,
    url: `${ORIGIN}/stacks/${encodeURIComponent(stack.slug)}`,
    publisher: { '@id': `${ORIGIN}/#organization` },
    step: layers.map((layer, idx) => ({
      '@type': 'HowToStep',
      position: idx + 1,
      name: layer.role,
      text: layer.why,
      url: layer.offerUrl,
      image: layer.badgeUrl,
    })),
    tool: layers.map((layer) => ({
      '@type': 'SoftwareApplication',
      name: layer.name,
      applicationCategory: 'DeveloperTool',
      url: layer.offerUrl,
    })),
  };
}

/**
 * Hash-based customizer state parsed from the URL hash.
 * Layers selected via `#layers=slug-a,slug-b`; empty/all means every layer.
 */
export interface StackCustomizer {
  selected: Set<string>;
  all: readonly string[];
  isCustom: boolean;
}

export function parseStackCustomizer(
  hash: string,
  stack: StackBlueprintDefinition,
): StackCustomizer {
  const all = stack.layers.map((l) => l.slug);
  const selected = new Set<string>(all);
  let isCustom = false;

  const match = hash.match(/[#&]layers=([^&]*)/);
  if (match) {
    const picked = match[1]
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (picked.length > 0 && picked.length < all.length) {
      picked.forEach((s) => selected.add(s));
      // Drop anything not picked.
      for (const s of all) if (!picked.includes(s)) selected.delete(s);
      isCustom = true;
    }
  }

  return { selected, all, isCustom };
}

/**
 * Builds a customizer link hash for a given set of layer slugs.
 */
export function buildCustomizerHash(selectedSlugs: readonly string[]): string {
  return `#layers=${selectedSlugs.map((s) => encodeURIComponent(s)).join(',')}`;
}

export function escapeForJsonLd(value: string): string {
  return escapeHtmlText(value);
}
