// Mermaid renderers — both the system flowchart and per-service pages.
//
// Rendering rules from the plan:
//   - href_template URLs render with {param} highlighted; concrete href renders plain.
//   - help-as-action entries are suppressed (the diagram implicitly shows the sibling).
//   - Conformance badge per service node: ✅ / ❌ / ⚠️.
//   - System diagram edges come from services.jsonc consumers[] plus
//     any relations[].help returned by /help responses.
//   - Async endpoints with status variants get an additional state diagram.

const STATUS_ICON = { conforming: '✅', frontend: '—', drift: '⚠️', skipped: '⏭️' };

export function renderSystemDiagram(services) {
  const lines = [];
  lines.push('```mermaid');
  lines.push('flowchart LR');

  for (const svc of services) {
    const icon = STATUS_ICON[svc.status] ?? '❓';
    const label = `${icon} ${svc.name}<br/><small>${escapeMermaid(svc.runtime)}</small>`;
    lines.push(`  ${nodeId(svc.name)}["${label}"]`);
  }

  const drawn = new Set();
  for (const svc of services) {
    for (const consumer of svc.consumers ?? []) {
      const edge = `${nodeId(svc.name)} --> ${nodeId(consumer)}`;
      if (!drawn.has(edge)) {
        lines.push(`  ${edge}`);
        drawn.add(edge);
      }
    }
  }

  for (const svc of services) {
    for (const help of svc.parsedHelps ?? []) {
      for (const rel of help.relations ?? []) {
        const target = services.find((s) =>
          (s.parsedHelps ?? []).some((h) => h.links?.self && rel.help && h.links.self === rel.help),
        );
        if (target) {
          const edge = `${nodeId(svc.name)} -. ${escapeMermaid(rel.type || 'rel')} .-> ${nodeId(target.name)}`;
          if (!drawn.has(edge)) {
            lines.push(`  ${edge}`);
            drawn.add(edge);
          }
        }
      }
    }
  }

  lines.push('```');
  return lines.join('\n');
}

export function renderServicePage(svc) {
  const lines = [];
  lines.push(`# ${svc.name}`);
  lines.push('');
  lines.push(`**Runtime:** ${svc.runtime}  `);
  lines.push(`**Repo:** ${svc.repo}  `);
  lines.push(`**Status:** ${STATUS_ICON[svc.status] ?? '❓'} ${svc.status}`);
  lines.push('');
  if (svc.description) {
    lines.push(svc.description);
    lines.push('');
  }

  if (svc.status === 'frontend') {
    lines.push('Frontend service — no `/help` endpoints. This page is a placeholder so the system diagram still links here.');
    return lines.join('\n') + '\n';
  }

  if (svc.parsedHelps?.length === 0) {
    lines.push('_No `/help` endpoints fetched yet — fill in the registry URLs and re-run the script._');
    return lines.join('\n') + '\n';
  }

  for (const help of svc.parsedHelps ?? []) {
    lines.push(`## \`${help.endpoint}\``);
    lines.push('');
    if (help.description) {
      lines.push(help.description);
      lines.push('');
    }

    if (help.fields.length) {
      lines.push('### Request fields');
      lines.push('');
      lines.push('| Name | Type | Required | Description |');
      lines.push('| --- | --- | --- | --- |');
      for (const f of help.fields) {
        const desc = [f.description, f.validation].filter(Boolean).join(' — ');
        lines.push(`| \`${f.name}\` | \`${f.type}\` | ${f.required ? 'yes' : 'no'} | ${mdEscape(desc)} |`);
      }
      lines.push('');
    }

    if (help.actions.length) {
      const renderable = help.actions.filter((a) => a.action !== 'help');
      if (renderable.length) {
        lines.push('### Actions');
        lines.push('');
        lines.push('| Action | Method | URL |');
        lines.push('| --- | --- | --- |');
        for (const a of renderable) {
          const url = a.href
            ? `\`${a.href}\``
            : a.href_template
              ? `\`${highlightTemplate(a.href_template)}\` _(templated)_`
              : '';
          lines.push(`| \`${a.action}\` | \`${a.method}\` | ${url} |`);
        }
        lines.push('');
      }
    }

    const sequence = renderSequence(help);
    if (sequence) {
      lines.push('### Sequence');
      lines.push('');
      lines.push(sequence);
      lines.push('');
    }

    const state = renderStatusMachine(help);
    if (state) {
      lines.push('### Status machine');
      lines.push('');
      lines.push(state);
      lines.push('');
    }

    if (help.responses.length) {
      lines.push('### Response variants');
      lines.push('');
      for (const v of help.responses) {
        const statusPart = v.status != null ? ` (\`${v.status}\`)` : '';
        const codePart = v.code ? ` \`code: ${v.code}\`` : '';
        lines.push(`- **${v.label}**${statusPart}${codePart}${v.description ? ` — ${mdEscape(v.description)}` : ''}`);
      }
      lines.push('');
    }

    if (help.relations.length) {
      lines.push('### Relations');
      lines.push('');
      for (const r of help.relations) {
        lines.push(`- **${r.object}** (${r.type}) via \`${r.via}\` → \`${r.help}\``);
      }
      lines.push('');
    }
  }

  return lines.join('\n') + '\n';
}

function renderSequence(help) {
  const primary = help.actions.find((a) => a.href && a.action !== 'help') ?? help.actions[0];
  if (!primary) return null;
  const url = primary.href ?? primary.href_template ?? '';
  const hasAsync = help.responses.some((v) => v.kind === 'accepted');
  const lines = ['```mermaid', 'sequenceDiagram', '  autonumber', '  participant Client', '  participant Service'];
  lines.push(`  Client->>Service: ${primary.method} ${url}`);
  if (hasAsync) {
    lines.push('  Service-->>Client: 202 accepted + id');
    const polled = help.actions.find((a) => a.href_template);
    if (polled) {
      lines.push(`  Client->>Service: ${polled.method} ${highlightTemplate(polled.href_template)}`);
      lines.push('  Service-->>Client: pending | completed | failed');
    }
  } else {
    const successVariant = help.responses.find((v) => v.kind === 'success');
    const status = successVariant?.status ?? '2xx';
    lines.push(`  Service-->>Client: ${status} success`);
  }
  const errorVariants = help.responses.filter((v) => v.kind === 'error');
  if (errorVariants.length) {
    lines.push(`  note over Service: errors — ${errorVariants.map((e) => e.status).join(', ')}`);
  }
  lines.push('```');
  return lines.join('\n');
}

function renderStatusMachine(help) {
  const statusVariants = help.responses.filter((v) => v.kind === 'status');
  if (!statusVariants.length) return null;
  const lines = ['```mermaid', 'stateDiagram-v2'];
  lines.push('  [*] --> pending');
  for (const v of statusVariants) {
    if (v.label === 'pending') continue;
    lines.push(`  pending --> ${v.label}`);
    if (v.label === 'completed' || v.label === 'failed') {
      lines.push(`  ${v.label} --> [*]`);
    }
  }
  lines.push('```');
  return lines.join('\n');
}

function highlightTemplate(url) {
  return url.replace(/\{([^}]+)\}/g, '⟨$1⟩');
}

function nodeId(name) {
  return name.replace(/-/g, '_');
}

function escapeMermaid(text) {
  return String(text ?? '').replace(/"/g, '\\"');
}

function mdEscape(text) {
  return String(text ?? '').replace(/\|/g, '\\|');
}
