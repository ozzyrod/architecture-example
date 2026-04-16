// Rewrite README.md between generated markers without touching the intro.
// The intro (everything before <!-- GENERATED:START -->) is hand-written
// and preserved verbatim. Anything below the end marker is discarded.

import { readFile, writeFile } from 'node:fs/promises';

const START = '<!-- GENERATED:START -->';
const END = '<!-- GENERATED:END -->';

export async function updateReadme(path, { services, systemDiagram, generatedAt }) {
  let existing = '';
  try {
    existing = await readFile(path, 'utf8');
  } catch {
    existing = defaultIntro();
  }

  const intro = existing.includes(START) ? existing.split(START)[0] : existing + '\n';
  const generated = buildGeneratedBlock({ services, systemDiagram, generatedAt });

  const next = `${intro.trimEnd()}\n\n${START}\n${generated}\n${END}\n`;
  await writeFile(path, next, 'utf8');
}

function buildGeneratedBlock({ services, systemDiagram, generatedAt }) {
  const lines = [];
  lines.push(`_Regenerated: ${generatedAt}_`);
  lines.push('');
  lines.push('## System overview');
  lines.push('');
  lines.push(systemDiagram);
  lines.push('');
  lines.push('## Services');
  lines.push('');
  lines.push('| Service | Runtime | Status | `/help` endpoints | Diagram |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const svc of services) {
    const icon = iconFor(svc.status);
    const helpCount = (svc.parsedHelps ?? []).length;
    const helpCell =
      svc.status === 'frontend'
        ? 'N/A'
        : helpCount === 0
          ? '_pending_'
          : `${helpCount}`;
    lines.push(
      `| [${svc.name}](diagrams/${svc.name}.md) | ${svc.runtime} | ${icon} ${svc.status} | ${helpCell} | [diagram](diagrams/${svc.name}.md) |`,
    );
  }
  lines.push('');
  lines.push(`See [\`services.jsonc\`](services.jsonc) to add or edit the registry, and [\`scripts/regenerate.mjs\`](scripts/regenerate.mjs) for the rebuild entry point.`);
  return lines.join('\n');
}

function iconFor(status) {
  switch (status) {
    case 'conforming':
      return '✅';
    case 'frontend':
      return '—';
    case 'drift':
      return '⚠️';
    case 'skipped':
      return '⏭️';
    default:
      return '❓';
  }
}

function defaultIntro() {
  return `# ozzyr-architecture

Living architectural record for the ozzyr service ecosystem. Each registered service exposes a canonical \`/help\` endpoint (see the [\`help-endpoint\` skill](https://ckluis.com/stop-teaching-llms-your-api-let-your-api-teach-itself-385f7e598232)); this repo's GitHub Action fetches every \`/help\`, validates against the canonical envelope, and regenerates the diagrams and payload samples below.

**Do not hand-edit anything between the \`GENERATED\` markers** — it will be overwritten on the next run. Everything else (including this intro) is fair game.

The registry lives in [\`services.jsonc\`](services.jsonc). Adding a service is two steps: append an entry there, then push — the Action takes it from there.
`;
}
