// Render request/response/error .jsonc files per action + variant.
// JSONC here is literally JSON with a leading block comment — the file is
// still valid JSON5 / VS Code JSONC, and GitHub renders it as JSON.

export function renderPayloadFiles(service, help, sourceUrl, fetchedAt) {
  const files = [];

  const actions = help.actions.filter((a) => a.action !== 'help');
  for (const action of actions) {
    const needsRequestBody = action.method !== 'GET' && action.method !== 'HEAD' && action.method !== 'DELETE';
    if (needsRequestBody) {
      const body = action.example_body ?? synthesizeFromFields(help.fields);
      files.push({
        name: `${action.action}.request.jsonc`,
        content: buildFile({
          header: [
            `${action.method} ${action.href ?? action.href_template ?? ''}`,
            `service: ${service}`,
            `source: ${sourceUrl}`,
            `fetched: ${fetchedAt}`,
            `kind: request example`,
          ],
          body,
        }),
      });
    }
  }

  const primaryActionSlug = actions[0]?.action ?? 'action';

  for (const variant of help.responses) {
    if (variant.kind === 'error') continue;
    const body = buildResponseSample(variant);
    files.push({
      name: `${primaryActionSlug}.response.${variant.label}.jsonc`,
      content: buildFile({
        header: [
          `service: ${service}`,
          `source: ${sourceUrl}`,
          `fetched: ${fetchedAt}`,
          `kind: response variant "${variant.label}"`,
          variant.status != null ? `status: ${variant.status}` : null,
          variant.description ? `description: ${variant.description}` : null,
        ].filter(Boolean),
        body,
      }),
    });
  }

  for (const variant of help.responses) {
    if (variant.kind !== 'error') continue;
    const errorBody = {
      error: variant.description ?? 'Error description',
      ...(variant.code ? { code: variant.code } : {}),
      _hint: 'TODO: hint is set at the call site, not in /help. Copy from an actual error response.',
      _links: { help: help.links?.self ?? '' },
    };
    files.push({
      name: `${primaryActionSlug}.error.${variant.status ?? 'unknown'}.jsonc`,
      content: buildFile({
        header: [
          `service: ${service}`,
          `source: ${sourceUrl}`,
          `fetched: ${fetchedAt}`,
          `kind: error envelope (status ${variant.status ?? '?'})`,
        ],
        body: errorBody,
      }),
    });
  }

  return files;
}

function buildFile({ header, body }) {
  const commentLines = ['/*', ...header.map((line) => ` * ${line}`), ' */'];
  return commentLines.join('\n') + '\n' + JSON.stringify(body, null, 2) + '\n';
}

// Turn a flattened variant's field list into a concrete JSON example.
// Prefers any field-level example, then a type-based placeholder.
function buildResponseSample(variant) {
  if (!Array.isArray(variant.fields) || variant.fields.length === 0) {
    return { _note: `no fields declared for "${variant.label}" variant` };
  }
  const obj = {};
  for (const f of variant.fields) {
    obj[f.name] = sampleForField(f);
  }
  return obj;
}

function synthesizeFromFields(fields) {
  const obj = {};
  for (const f of fields ?? []) {
    obj[f.name] = sampleForField(f);
  }
  return obj;
}

function sampleForField(f) {
  if (f.example !== undefined) return f.example;
  if (Array.isArray(f.values) && f.values.length) return f.values[0];

  const t = (f.type ?? 'string').toLowerCase();
  if (t.includes('null')) return null;
  if (t.startsWith('string|')) return '';
  if (t === 'string' || t === 'email' || t === 'date') return '';
  if (t === 'url') return 'https://example.com';
  if (t === 'integer') return 0;
  if (t === 'float' || t === 'number') return 0.0;
  if (t === 'boolean') return false;
  if (t === 'select') return '';
  if (t === 'array') {
    if (Array.isArray(f.items) && f.items.length) {
      return [Object.fromEntries(f.items.map((i) => [i.name, sampleForField(i)]))];
    }
    return [];
  }
  if (t === 'object') {
    if (Array.isArray(f.fields) && f.fields.length) {
      return Object.fromEntries(f.fields.map((n) => [n.name, sampleForField(n)]));
    }
    return {};
  }
  return null;
}
