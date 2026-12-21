import type {
  NormalizedMediaType,
  NormalizedOperation,
  NormalizedParameter,
  NormalizedResponse,
  NormalizedSpec,
  SecurityRequirement,
} from '../types';
import { diffSchema, type SchemaEmit } from './schema';
import {
  formatLocation,
  same,
  sortedKeys,
  type DetectedChange,
  type OperationRef,
  type Side,
} from './types';

export { ENGINE_VERSION, type DetectedChange, type OperationRef } from './types';

type Extra = { before?: unknown; after?: unknown; details?: Record<string, unknown> };

/**
 * Compares two normalized specs and lists every difference as a DetectedChange.
 * Output order is deterministic: API-wide changes first, then operations by key.
 */
export function diffSpecs(base: NormalizedSpec, target: NormalizedSpec): DetectedChange[] {
  const changes: DetectedChange[] = [];
  const add = (
    operation: OperationRef | null,
    ruleId: string,
    loc: string[],
    message: string,
    extra: Extra = {},
  ) => {
    changes.push({ ruleId, operation, location: formatLocation(loc), message, ...extra });
  };

  diffDocument(base, target, (ruleId, loc, message, extra) =>
    add(null, ruleId, loc, message, extra),
  );

  for (const key of sortedKeys(base.operations, target.operations)) {
    const a = base.operations[key];
    const b = target.operations[key];
    const ref: OperationRef = { key, method: (b ?? a)!.method, path: (b ?? a)!.path };
    const emit = (ruleId: string, loc: string[], message: string, extra?: Extra) =>
      add(ref, ruleId, loc, message, extra);
    if (!a)
      emit('operation.added', [], `New endpoint ${ref.method} ${ref.path}`, {
        details: { deprecated: b!.deprecated },
      });
    else if (!b)
      emit('operation.removed', [], `Endpoint ${ref.method} ${ref.path} was removed`, {
        details: { wasDeprecated: a.deprecated },
      });
    else diffOperation(a, b, emit);
  }
  return changes;
}

type Emit = (ruleId: string, loc: string[], message: string, extra?: Extra) => void;

/** Schema emits come without a side; prefix it so `request.` and `response.` rules stay distinct. */
function sideEmit(emit: Emit, side: Side): SchemaEmit {
  return (id, loc, message, extra) => emit(`${side}.${id}`, loc, message, extra);
}

// --- document ------------------------------------------------------------------------------------

function diffDocument(a: NormalizedSpec, b: NormalizedSpec, emit: Emit) {
  if (a.title !== b.title)
    emit('api.title.changed', ['info', 'title'], `API title changed to "${b.title}"`, {
      before: a.title,
      after: b.title,
    });
  if ((a.description ?? '') !== (b.description ?? '')) {
    emit('api.description.changed', ['info', 'description'], 'API description changed', {
      before: a.description ?? null,
      after: b.description ?? null,
    });
  }

  const serversA = new Set(a.servers);
  const serversB = new Set(b.servers);
  for (const url of b.servers)
    if (!serversA.has(url))
      emit('server.added', ['servers'], `Server ${url} added`, { after: url });
  for (const url of a.servers)
    if (!serversB.has(url))
      emit('server.removed', ['servers'], `Server ${url} removed`, { before: url });

  for (const name of sortedKeys(a.securitySchemes, b.securitySchemes)) {
    const sa = a.securitySchemes[name];
    const sb = b.securitySchemes[name];
    const loc = ['components', 'securitySchemes', name];
    if (!sa) {
      emit('security.scheme.added', loc, `Security scheme "${name}" added`, { after: sb });
      continue;
    }
    if (!sb) {
      emit('security.scheme.removed', loc, `Security scheme "${name}" removed`, { before: sa });
      continue;
    }
    const { flows: fa, description: da, ...coreA } = sa;
    const { flows: fb, description: db, ...coreB } = sb;
    if (!same(coreA, coreB))
      emit(
        'security.scheme.changed',
        loc,
        `Security scheme "${name}" changed how credentials are sent`,
        { before: coreA, after: coreB },
      );
    if ((da ?? '') !== (db ?? ''))
      emit(
        'security.scheme.description.changed',
        loc,
        `Security scheme "${name}" description changed`,
        { before: da ?? null, after: db ?? null },
      );
    for (const flow of sortedKeys(fa, fb)) {
      const scopesA = fa?.[flow];
      const scopesB = fb?.[flow];
      const at = [...loc, 'flows', flow];
      if (!scopesA)
        emit('security.flow.added', at, `OAuth flow "${flow}" added to "${name}"`, {
          after: scopesB,
        });
      else if (!scopesB)
        emit('security.flow.removed', at, `OAuth flow "${flow}" removed from "${name}"`, {
          before: scopesA,
        });
      else {
        const removed = scopesA.filter((s) => !scopesB.includes(s));
        const added = scopesB.filter((s) => !scopesA.includes(s));
        if (removed.length)
          emit(
            'security.scope.removed',
            at,
            `Scope${removed.length > 1 ? 's' : ''} removed from "${name}": ${removed.join(', ')}`,
            { before: scopesA, after: scopesB, details: { scopes: removed } },
          );
        if (added.length)
          emit(
            'security.scope.added',
            at,
            `Scope${added.length > 1 ? 's' : ''} added to "${name}": ${added.join(', ')}`,
            { before: scopesA, after: scopesB, details: { scopes: added } },
          );
      }
    }
  }
}

// --- operation -----------------------------------------------------------------------------------

function diffOperation(a: NormalizedOperation, b: NormalizedOperation, emit: Emit) {
  if (!a.deprecated && b.deprecated)
    emit('operation.deprecated', [], 'Endpoint marked as deprecated');
  if (a.deprecated && !b.deprecated)
    emit('operation.undeprecated', [], 'Endpoint is no longer deprecated');
  if ((a.operationId ?? null) !== (b.operationId ?? null)) {
    emit(
      'operation.id.changed',
      ['operationId'],
      `operationId changed from ${a.operationId ?? 'none'} to ${b.operationId ?? 'none'}`,
      {
        before: a.operationId ?? null,
        after: b.operationId ?? null,
      },
    );
  }
  if ((a.summary ?? '') !== (b.summary ?? ''))
    emit('operation.summary.changed', ['summary'], 'Summary changed', {
      before: a.summary ?? null,
      after: b.summary ?? null,
    });
  if ((a.description ?? '') !== (b.description ?? '')) {
    emit('operation.description.changed', ['description'], 'Description changed', {
      before: a.description ?? null,
      after: b.description ?? null,
    });
  }
  if (!same([...a.tags].sort(), [...b.tags].sort()))
    emit('operation.tags.changed', ['tags'], 'Tags changed', { before: a.tags, after: b.tags });

  diffSecurity(a.security, b.security, emit);
  diffParameters(a.parameters, b.parameters, emit);
  diffRequestBody(a, b, emit);
  diffResponses(a.responses, b.responses, emit);
}

const describeRequirement = (r: SecurityRequirement) =>
  Object.keys(r)
    .sort()
    .map((name) => (r[name]!.length ? `${name} (${[...r[name]!].sort().join(', ')})` : name))
    .join(' + ') || 'none';

/**
 * Security requirements are alternatives (OR) of scheme sets (AND).
 * Tightened = some way of calling the endpoint that used to work no longer satisfies any alternative.
 */
function diffSecurity(a: SecurityRequirement[], b: SecurityRequirement[], emit: Emit) {
  const isPublic = (reqs: SecurityRequirement[]) =>
    reqs.length === 0 || reqs.some((r) => Object.keys(r).length === 0);
  const before = a.map(describeRequirement);
  const after = b.map(describeRequirement);
  if (same([...before].sort(), [...after].sort())) return;

  const pubA = isPublic(a);
  const pubB = isPublic(b);
  if (pubA && !pubB)
    return emit(
      'operation.security.added',
      ['security'],
      `Authentication is now required: ${after.join(' or ')}`,
      { before, after },
    );
  if (!pubA && pubB)
    return emit(
      'operation.security.removed',
      ['security'],
      'Authentication is no longer required',
      { before, after },
    );

  // An old credential set still works if some new alternative needs no more schemes or scopes than it.
  const satisfies = (have: SecurityRequirement, need: SecurityRequirement) =>
    Object.keys(need).every(
      (scheme) => scheme in have && need[scheme]!.every((scope) => have[scheme]!.includes(scope)),
    );
  const stranded = a.filter((old) => !b.some((alt) => satisfies(old, alt)));
  if (stranded.length) {
    emit(
      'operation.security.tightened',
      ['security'],
      `Authentication requirements tightened: ${after.join(' or ')}`,
      {
        before,
        after,
        details: { noLongerAccepted: stranded.map(describeRequirement) },
      },
    );
  } else {
    emit(
      'operation.security.loosened',
      ['security'],
      `More ways to authenticate are accepted: ${after.join(' or ')}`,
      { before, after },
    );
  }
}

const IN_LABEL: Record<NormalizedParameter['in'], string> = {
  path: 'path',
  query: 'query',
  header: 'header',
  cookie: 'cookie',
};

function diffParameters(
  pa: Record<string, NormalizedParameter>,
  pb: Record<string, NormalizedParameter>,
  emit: Emit,
) {
  for (const key of sortedKeys(pa, pb)) {
    const a = pa[key];
    const b = pb[key];
    const loc = ['parameters', key];
    if (!a) {
      const p = b!;
      emit(
        `parameter.added.${p.required ? 'required' : 'optional'}`,
        loc,
        `New ${p.required ? 'required' : 'optional'} ${IN_LABEL[p.in]} parameter "${p.name}"`,
        {
          details: { in: p.in, name: p.name, required: p.required },
        },
      );
      continue;
    }
    if (!b) {
      emit(
        'parameter.removed',
        loc,
        `${capitalize(IN_LABEL[a.in])} parameter "${a.name}" removed`,
        { details: { in: a.in, name: a.name, required: a.required } },
      );
      continue;
    }
    const label = `${IN_LABEL[b.in]} parameter "${b.name}"`;
    if (a.name !== b.name)
      emit('parameter.renamed', loc, `Path parameter renamed from "${a.name}" to "${b.name}"`, {
        before: a.name,
        after: b.name,
      });
    if (a.required !== b.required) {
      emit(
        b.required ? 'parameter.required.added' : 'parameter.required.removed',
        loc,
        `${capitalize(label)} is ${b.required ? 'now required' : 'now optional'}`,
        {
          before: a.required,
          after: b.required,
          details: { in: b.in, name: b.name },
        },
      );
    }
    if (!a.deprecated && b.deprecated)
      emit('parameter.deprecated', loc, `${capitalize(label)} marked as deprecated`, {
        details: { in: b.in, name: b.name },
      });
    if ((a.style ?? null) !== (b.style ?? null) || (a.explode ?? null) !== (b.explode ?? null)) {
      emit('parameter.style.changed', loc, `Serialization of ${label} changed`, {
        before: { style: a.style ?? null, explode: a.explode ?? null },
        after: { style: b.style ?? null, explode: b.explode ?? null },
      });
    }
    if ((a.description ?? '') !== (b.description ?? '')) {
      emit('parameter.description.changed', loc, `Description of ${label} changed`, {
        before: a.description ?? null,
        after: b.description ?? null,
      });
    }
    diffSchema(a.schema, b.schema, 'request', [...loc, 'schema'], sideEmit(emit, 'request'));
  }
}

function diffContent(
  ca: Record<string, NormalizedMediaType>,
  cb: Record<string, NormalizedMediaType>,
  side: Side,
  loc: string[],
  emit: Emit,
) {
  for (const type of sortedKeys(ca, cb)) {
    const at = [...loc, 'content', type];
    if (!ca[type])
      emit(`${side}.mediaType.added`, at, `Media type ${type} added`, {
        details: { mediaType: type },
      });
    else if (!cb[type])
      emit(`${side}.mediaType.removed`, at, `Media type ${type} removed`, {
        details: { mediaType: type },
      });
    else
      diffSchema(ca[type]!.schema, cb[type]!.schema, side, [...at, 'schema'], sideEmit(emit, side));
  }
}

function diffRequestBody(a: NormalizedOperation, b: NormalizedOperation, emit: Emit) {
  const ra = a.requestBody;
  const rb = b.requestBody;
  const loc = ['requestBody'];
  if (!ra && !rb) return;
  if (!ra) {
    emit(
      'request.body.added',
      loc,
      `A ${rb!.required ? 'required' : 'optional'} request body was added`,
      { details: { required: rb!.required, mediaTypes: Object.keys(rb!.content).sort() } },
    );
    return;
  }
  if (!rb) {
    emit('request.body.removed', loc, 'The request body was removed', {
      details: { required: ra.required },
    });
    return;
  }
  if (ra.required !== rb.required) {
    emit(
      rb.required ? 'request.body.required.added' : 'request.body.required.removed',
      loc,
      rb.required ? 'The request body is now required' : 'The request body is now optional',
      {
        before: ra.required,
        after: rb.required,
      },
    );
  }
  if ((ra.description ?? '') !== (rb.description ?? '')) {
    emit('request.body.description.changed', loc, 'Request body description changed', {
      before: ra.description ?? null,
      after: rb.description ?? null,
    });
  }
  diffContent(ra.content, rb.content, 'request', loc, emit);
}

function diffResponses(
  ra: Record<string, NormalizedResponse>,
  rb: Record<string, NormalizedResponse>,
  emit: Emit,
) {
  for (const status of sortedKeys(ra, rb)) {
    const a = ra[status];
    const b = rb[status];
    const loc = ['responses', status];
    if (!a) {
      emit('response.status.added', loc, `New ${status} response`, { details: { status } });
      continue;
    }
    if (!b) {
      emit('response.status.removed', loc, `The ${status} response was removed`, {
        details: { status },
      });
      continue;
    }
    if (a.description !== b.description) {
      emit('response.description.changed', loc, `Description of the ${status} response changed`, {
        before: a.description,
        after: b.description,
      });
    }
    diffContent(a.content, b.content, 'response', loc, emit);

    for (const name of sortedKeys(a.headers, b.headers)) {
      const ha = a.headers[name];
      const hb = b.headers[name];
      const at = [...loc, 'headers', name];
      if (!ha)
        emit('response.header.added', at, `Response header ${name} added`, {
          details: { header: name, required: hb!.required, status },
        });
      else if (!hb)
        emit('response.header.removed', at, `Response header ${name} removed`, {
          details: { header: name, required: ha.required, status },
        });
      else {
        if (ha.required !== hb.required) {
          emit(
            hb.required ? 'response.header.required.added' : 'response.header.required.removed',
            at,
            `Response header ${name} is ${hb.required ? 'now always sent' : 'no longer guaranteed'}`,
            {
              before: ha.required,
              after: hb.required,
            },
          );
        }
        diffSchema(ha.schema, hb.schema, 'response', [...at, 'schema'], sideEmit(emit, 'response'));
      }
    }
  }
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
