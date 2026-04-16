// Strict parser for the canonical /help envelope defined by the
// help-endpoint skill (level-3 adoption). See:
//   ~/.claude/skills/help-endpoint/skill.md
//
// Responsibilities:
//   checkConformance(body) — shallow structural check, returns warnings.
//   parse(body)            — normalize into ParsedHelp for the renderers.
//
// There is intentionally no legacy fallback. Both registered services
// emit the canonical envelope today. When a future service drifts, the
// orchestrator catches the non-conforming result and emits a drift page
// instead of trying to rescue a broken shape.

const REQUIRED_KEYS = ['endpoint', 'description', 'fields', 'actions', 'response', '_links'];

export function checkConformance(body) {
  const warnings = [];
  const missing = [];

  if (!body || typeof body !== 'object') {
    return {
      conforming: false,
      missingKeys: REQUIRED_KEYS.slice(),
      warnings: ['body is not an object'],
    };
  }

  for (const key of REQUIRED_KEYS) {
    if (!(key in body)) missing.push(key);
  }

  if (!('relations' in body)) {
    warnings.push('relations is missing; canonical envelope requires an empty array [] rather than omission');
  } else if (!Array.isArray(body.relations)) {
    warnings.push('relations must be an array of objects, never a map');
  }

  if (Array.isArray(body.actions)) {
    if (body.actions.length === 0) {
      warnings.push('actions[] is empty');
    } else {
      const first = body.actions[0];
      if (first && !first.href) {
        warnings.push('actions[0] uses href_template instead of a concrete href — _links derivation will be broken');
      }
      body.actions.forEach((a, i) => {
        if (a && a.href && a.href_template) {
          warnings.push(`actions[${i}] declares both href and href_template; exactly one is allowed`);
        }
      });
    }
  }

  if (body.response && Array.isArray(body.response.errors)) {
    body.response.errors.forEach((e, i) => {
      if (e && !e.code) {
        warnings.push(`response.errors[${i}] is missing optional "code" enum`);
      }
    });
  }

  return {
    conforming: missing.length === 0,
    missingKeys: missing,
    warnings,
  };
}

export function parse(body) {
  return {
    endpoint: String(body.endpoint ?? ''),
    description: String(body.description ?? ''),
    fields: Array.isArray(body.fields) ? body.fields.map(normalizeField) : [],
    actions: Array.isArray(body.actions) ? body.actions.map(normalizeAction) : [],
    responses: flattenResponses(body.response ?? {}),
    relations: Array.isArray(body.relations) ? body.relations.map(normalizeRelation) : [],
    links: body._links && typeof body._links === 'object' ? { ...body._links } : {},
    raw: body,
  };
}

function normalizeField(f) {
  const out = {
    name: String(f?.name ?? ''),
    type: String(f?.type ?? 'string'),
  };
  if ('required' in (f ?? {})) out.required = Boolean(f.required);
  if (f?.validation != null) out.validation = String(f.validation);
  if (f?.description != null) out.description = String(f.description);
  if ('example' in (f ?? {})) out.example = f.example;
  if (Array.isArray(f?.values)) out.values = f.values.slice();
  if (Array.isArray(f?.items)) out.items = f.items.map(normalizeField);
  if (Array.isArray(f?.fields)) out.fields = f.fields.map(normalizeField);
  return out;
}

function normalizeAction(a) {
  const out = {
    action: String(a?.action ?? ''),
    method: String(a?.method ?? 'GET').toUpperCase(),
  };
  if (typeof a?.href === 'string') out.href = a.href;
  if (typeof a?.href_template === 'string') out.href_template = a.href_template;
  if (a?.example_body !== undefined) out.example_body = a.example_body;
  return out;
}

function normalizeRelation(r) {
  return {
    object: String(r?.object ?? ''),
    type: String(r?.type ?? ''),
    via: String(r?.via ?? ''),
    help: String(r?.help ?? ''),
  };
}

// Flatten response.{success|accepted|result.statuses[]|errors[]} into a
// single array the renderers can iterate without re-implementing the
// skill's variant taxonomy.
function flattenResponses(response) {
  const variants = [];

  if (response.success && typeof response.success === 'object') {
    variants.push({
      label: 'success',
      kind: 'success',
      status: response.success.status,
      description: response.success.description,
      fields: Array.isArray(response.success.fields) ? response.success.fields.map(normalizeField) : [],
    });
  }

  if (response.accepted && typeof response.accepted === 'object') {
    variants.push({
      label: 'accepted',
      kind: 'accepted',
      status: response.accepted.status,
      description: response.accepted.description,
      fields: Array.isArray(response.accepted.fields) ? response.accepted.fields.map(normalizeField) : [],
    });
  }

  if (response.result && Array.isArray(response.result.statuses)) {
    for (const s of response.result.statuses) {
      variants.push({
        label: String(s?.status ?? 'unknown'),
        kind: 'status',
        status: s?.status,
        description: s?.description ?? response.result.description,
        fields: Array.isArray(s?.fields) ? s.fields.map(normalizeField) : [],
      });
    }
  }

  if (Array.isArray(response.errors)) {
    for (const e of response.errors) {
      variants.push({
        label: `error-${e?.status ?? 'unknown'}`,
        kind: 'error',
        status: e?.status,
        description: e?.description,
        code: e?.code,
      });
    }
  }

  return variants;
}
