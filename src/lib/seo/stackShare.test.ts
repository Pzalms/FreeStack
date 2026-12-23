import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStackLayerCopy,
  buildStackCopyMarkdown,
  buildStackHowToJsonLd,
  parseStackCustomizer,
  buildCustomizerHash,
} from './stackShare.ts';
import type { StackBlueprintDefinition } from './seoHubs.ts';

const stack: StackBlueprintDefinition = {
  slug: 'test-stack',
  title: 'Test Stack | FreeStack',
  description: 'A test stack.',
  heading: 'Test Stack',
  summary: 'A test summary.',
  audience: 'testers',
  accentColor: 'grass-green',
  layers: [
    { role: 'Database', slug: 'supabase-free-plan', why: 'Managed Postgres.', slot: 'database' },
    { role: 'Email', slug: 'resend-free-tier', why: 'Transactional email.', slot: 'email' },
  ],
  faqs: [],
};

const offers: Record<string, any> = {
  'supabase-free-plan': {
    identity: { slug: 'supabase-free-plan', name: 'Supabase', provider: 'Supabase' },
  },
  'resend-free-tier': {
    identity: { slug: 'resend-free-tier', name: 'Resend', provider: 'Resend' },
  },
};

test('buildStackLayerCopy maps layers with offer fields', () => {
  const layers = buildStackLayerCopy(stack, offers);
  assert.equal(layers.length, 2);
  assert.equal(layers[0].role, 'Database');
  assert.equal(layers[0].name, 'Supabase');
  assert.equal(layers[0].offerUrl, 'https://thefreestack.com/offer/supabase-free-plan');
  assert.equal(layers[0].badgeUrl, 'https://thefreestack.com/badge/supabase-free-plan.svg');
});

test('buildStackCopyMarkdown includes attribution footer and layer list', () => {
  const md = buildStackCopyMarkdown(stack, offers);
  assert.ok(md.includes('# Test Stack'));
  assert.ok(md.includes('Supabase'));
  assert.ok(md.includes('Resend'));
  assert.ok(md.includes('![Supabase — FreeStack status]'));
  assert.ok(!md.includes('?"'));
  assert.ok(md.includes('Source: [The FreeStack]'));
  assert.ok(md.includes('Built with 2 verified free layers'));
});

test('buildStackCopyMarkdown filters layers when selectedSlugs is provided', () => {
  const md = buildStackCopyMarkdown(stack, offers, new Set(['supabase-free-plan']));
  assert.ok(md.includes('Supabase'));
  assert.ok(!md.includes('Resend'));
  assert.ok(md.includes('Built with 1 verified free layers'));
});

test('buildStackHowToJsonLd yields one HowToStep per layer', () => {
  const json = buildStackHowToJsonLd(stack, offers);
  assert.ok(json);
  const graph = json as Record<string, unknown>;
  assert.equal(graph['@type'], 'HowTo');
  const steps = graph['step'] as Array<Record<string, unknown>>;
  assert.equal(steps.length, 2);
  assert.equal(steps[0]['name'], 'Database');
  const tools = graph['tool'] as Array<Record<string, unknown>>;
  assert.equal(tools.length, 2);
});

test('parseStackCustomizer default selects all layers', () => {
  const c = parseStackCustomizer('', stack);
  assert.equal(c.isCustom, false);
  assert.equal(c.selected.size, 2);
  assert.ok(c.selected.has('supabase-free-plan'));
});

test('parseStackCustomizer honors hash layers param', () => {
  const c = parseStackCustomizer('#layers=supabase-free-plan', stack);
  assert.equal(c.isCustom, true);
  assert.equal(c.selected.size, 1);
  assert.ok(c.selected.has('supabase-free-plan'));
  assert.ok(!c.selected.has('resend-free-tier'));
});

test('buildCustomizerHash encodes slugs', () => {
  const h = buildCustomizerHash(['supabase-free-plan', 'resend-free-tier']);
  assert.equal(h, '#layers=supabase-free-plan,resend-free-tier');
});
