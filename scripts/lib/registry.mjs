import { readFile } from 'node:fs/promises';

// Slug grammar — used for both service names and help entry slugs.
// Path components land in the filesystem, so we hard-fail on anything
// outside this set to keep writes within the repo root.
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

// Strip // line comments and /* block */ comments from JSONC.
// Intentionally string-unaware: our registry never contains // or /* inside
// string values, and adding a full tokenizer for a ~100-line config would
// be overkill.
function stripJsoncComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

export async function loadRegistry(path) {
  const raw = await readFile(path, 'utf8');
  const parsed = JSON.parse(stripJsoncComments(raw));

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.services)) {
    throw new Error(`registry: expected { services: [...] } at ${path}`);
  }

  for (const svc of parsed.services) {
    validateService(svc);
  }

  return parsed;
}

function validateService(svc) {
  if (!svc || typeof svc !== 'object') {
    throw new Error('registry: each service entry must be an object');
  }
  if (!SLUG_RE.test(svc.name ?? '')) {
    throw new Error(`registry: invalid service name "${svc.name}" (must match ${SLUG_RE})`);
  }
  if (!Array.isArray(svc.help)) {
    throw new Error(`registry: service "${svc.name}" is missing help[]`);
  }
  const slugs = new Set();
  for (const h of svc.help) {
    if (!SLUG_RE.test(h.slug ?? '')) {
      throw new Error(`registry: invalid help slug "${h.slug}" on service "${svc.name}"`);
    }
    if (slugs.has(h.slug)) {
      throw new Error(`registry: duplicate help slug "${h.slug}" on service "${svc.name}"`);
    }
    slugs.add(h.slug);
    if (typeof h.url !== 'string' || h.url.length === 0) {
      throw new Error(`registry: help entry "${svc.name}/${h.slug}" is missing url`);
    }
    if (!['none', 'bearer'].includes(h.auth)) {
      throw new Error(`registry: help entry "${svc.name}/${h.slug}" has unknown auth "${h.auth}"`);
    }
  }
}

// Derive the env var name a bearer token should come from for a given
// service slug: "browser-service" → HELP_BEARER_BROWSER_SERVICE.
export function bearerEnvName(serviceName) {
  return 'HELP_BEARER_' + serviceName.toUpperCase().replace(/-/g, '_');
}
