#!/usr/bin/env node
// Entry point for the architecture regeneration pipeline.
//
//   node scripts/regenerate.mjs            # live run: fetch, parse, write
//   node scripts/regenerate.mjs --dry-run  # parse + log but don't write
//
// Environment:
//   HELP_BEARER_<SERVICE_NAME_UPPERCASE>   # bearer token per service
//
// The script is dependency-free; everything uses Node 20+ built-ins.

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadRegistry, bearerEnvName } from './lib/registry.mjs';
import { checkConformance, parse } from './lib/parser.mjs';
import { renderSystemDiagram, renderServicePage } from './lib/mermaid.mjs';
import { renderPayloadFiles } from './lib/payloads.mjs';
import { updateReadme } from './lib/readme.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
const REGISTRY_PATH = resolve(REPO_ROOT, 'services.jsonc');
const FETCH_TIMEOUT_MS = 10_000;
const RETRIES = 2;
const USER_AGENT = 'ozzyr-architecture-regen/1.0';

const DRY_RUN = process.argv.includes('--dry-run');

// Load .env.local then .env from the repo root, mirroring the Next.js /
// dotenv precedence (.env.local overrides .env). Values already present
// in process.env always win — real shell env beats file values so CI
// secrets don't get shadowed by a stale local file. Never logged.
async function loadDotEnv() {
  for (const name of ['.env.local', '.env']) {
    const path = resolve(REPO_ROOT, name);
    let text;
    try {
      text = await readFile(path, 'utf8');
    } catch {
      continue;
    }
    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const stripped = line.startsWith('export ') ? line.slice(7) : line;
      const eq = stripped.indexOf('=');
      if (eq === -1) continue;
      const key = stripped.slice(0, eq).trim();
      if (!key || key in process.env) continue;
      let value = stripped.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}

async function main() {
  await loadDotEnv();
  const registry = await loadRegistry(REGISTRY_PATH);
  const generatedAt = new Date().toISOString();

  const results = [];
  let fetched = 0;
  let failed = 0;

  for (const svc of registry.services) {
    const parsedHelps = [];
    let status = svc.help.length === 0 ? 'frontend' : 'conforming';

    for (const help of svc.help) {
      if (help.url.startsWith('TODO://')) {
        console.warn(`[skip] ${svc.name}/${help.slug}: TODO:// URL not yet filled in`);
        status = status === 'conforming' ? 'skipped' : status;
        continue;
      }

      let bearer = null;
      if (help.auth === 'bearer') {
        bearer = process.env[bearerEnvName(svc.name)] ?? null;
        if (!bearer) {
          console.warn(`[skip] ${svc.name}/${help.slug}: missing env ${bearerEnvName(svc.name)}`);
          status = status === 'conforming' ? 'skipped' : status;
          continue;
        }
      }

      try {
        const body = await fetchHelp(help.url, bearer);
        fetched += 1;
        const conformance = checkConformance(body);
        if (conformance.warnings.length) {
          for (const w of conformance.warnings) {
            console.warn(`[warn] ${svc.name}/${help.slug}: ${w}`);
          }
        }
        if (!conformance.conforming) {
          console.error(`[drift] ${svc.name}/${help.slug}: missing ${conformance.missingKeys.join(', ')}`);
          status = 'drift';
          parsedHelps.push({ drift: true, slug: help.slug, raw: body, missing: conformance.missingKeys });
          continue;
        }
        const parsed = parse(body);
        parsed.slug = help.slug;
        parsed.sourceUrl = help.url;
        parsedHelps.push(parsed);
      } catch (err) {
        failed += 1;
        console.error(`[fail] ${svc.name}/${help.slug}: ${err.message}`);
      }
    }

    results.push({ ...svc, status, parsedHelps });
  }

  if (DRY_RUN) {
    console.log(`\n[dry-run] ${fetched} fetched, ${failed} failed — not writing files`);
    for (const svc of results) {
      console.log(`  ${svc.name}: ${svc.status} (${svc.parsedHelps.length} help entries)`);
    }
    return;
  }

  await writeOutputs(results, generatedAt);

  console.log(`\nRegenerated: ${fetched} fetched, ${failed} failed`);
  for (const svc of results) {
    console.log(`  ${svc.name}: ${svc.status}`);
  }

  if (failed > 0 && fetched === 0 && results.some((s) => s.help.length > 0 && !s.help.every((h) => h.url.startsWith('TODO://')))) {
    process.exit(1);
  }
}

async function fetchHelp(url, bearer) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`unsupported protocol: ${parsed.protocol}`);
  }

  const headers = {
    Accept: 'application/json',
    'User-Agent': USER_AGENT,
  };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;

  let lastErr;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers,
        signal: controller.signal,
        redirect: 'manual',
      });
      clearTimeout(timer);
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`unexpected redirect ${res.status}`);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const body = await res.json();
      const length = res.headers.get('content-length') ?? 'unknown';
      console.log(`[ok]   ${url} → ${res.status} (${length} bytes)`);
      return body;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      const isNetwork = err.name === 'AbortError' || err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED' || err.cause;
      if (!isNetwork || attempt === RETRIES) break;
      await sleep(200 * (attempt + 1));
    }
  }
  throw lastErr ?? new Error('fetch failed');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function writeOutputs(services, generatedAt) {
  const diagramsDir = resolve(REPO_ROOT, 'diagrams');
  const payloadsDir = resolve(REPO_ROOT, 'payloads');

  await mkdir(diagramsDir, { recursive: true });
  await mkdir(payloadsDir, { recursive: true });

  const systemDiagram = renderSystemDiagram(services);
  await writeFile(resolve(diagramsDir, 'system.md'), `# System overview\n\n${systemDiagram}\n`, 'utf8');

  for (const svc of services) {
    // Skipped services (missing bearer, all URLs TODO://) keep whatever
    // diagram + payloads already exist on disk. Rewriting them would
    // destroy hand-seeded or previously-fetched content just because
    // the current run couldn't reach the endpoint.
    if (svc.status === 'skipped') {
      console.log(`[keep] ${svc.name}: skipped, leaving existing files alone`);
      continue;
    }

    const page = renderServicePage(svc);
    await writeFile(resolve(diagramsDir, `${svc.name}.md`), page, 'utf8');

    const svcPayloadsDir = resolve(payloadsDir, svc.name);
    await rm(svcPayloadsDir, { recursive: true, force: true });
    if (svc.parsedHelps?.length) {
      await mkdir(svcPayloadsDir, { recursive: true });
      for (const help of svc.parsedHelps) {
        if (help.drift) continue;
        const files = renderPayloadFiles(svc.name, help, help.sourceUrl, generatedAt);
        for (const f of files) {
          await writeFile(resolve(svcPayloadsDir, f.name), f.content, 'utf8');
        }
      }
    }
  }

  await updateReadme(resolve(REPO_ROOT, 'README.md'), {
    services,
    systemDiagram,
    generatedAt,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
