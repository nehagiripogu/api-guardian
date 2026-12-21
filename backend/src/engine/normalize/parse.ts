import yaml from 'js-yaml';
import { SpecError } from '../errors';
import { isObject } from '../util';

export type SpecFormat = 'JSON' | 'YAML';

export const MAX_SPEC_BYTES = 5 * 1024 * 1024;

/** Reads JSON or YAML text into a plain object. JSON is tried first; YAML is the fallback (it is a superset). */
export function parseSpecText(text: string): {
  document: Record<string, unknown>;
  format: SpecFormat;
} {
  if (Buffer.byteLength(text, 'utf8') > MAX_SPEC_BYTES) {
    throw new SpecError(`The document is larger than ${MAX_SPEC_BYTES / 1024 / 1024} MB`);
  }
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw new SpecError('The document is empty');

  let document: unknown;
  let format: SpecFormat;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    format = 'JSON';
    try {
      document = JSON.parse(trimmed);
    } catch (e) {
      throw new SpecError('The document is not valid JSON', [jsonIssue(trimmed, e as Error)]);
    }
  } else {
    format = 'YAML';
    try {
      // JSON_SCHEMA keeps values as plain JSON types (no dates, no custom tags).
      document = yaml.load(trimmed, { schema: yaml.JSON_SCHEMA, json: true });
    } catch (e) {
      const err = e as yaml.YAMLException;
      throw new SpecError('The document is not valid YAML', [
        {
          path: '',
          message: err.reason ?? err.message,
          ...(err.mark && { line: err.mark.line + 1, column: err.mark.column + 1 }),
        },
      ]);
    }
  }

  if (!isObject(document))
    throw new SpecError('The document must be an object with an "openapi" or "swagger" field');
  return { document, format };
}

/** Turns V8's "... at position 123" (or "line 4 column 2") into a line/column issue. */
function jsonIssue(text: string, err: Error) {
  const message = err.message;
  const lineCol = /line (\d+) column (\d+)/.exec(err.message);
  if (lineCol) return { path: '', message, line: Number(lineCol[1]), column: Number(lineCol[2]) };
  const pos = /position (\d+)/.exec(err.message);
  if (pos) {
    const before = text.slice(0, Number(pos[1]));
    const line = before.split('\n').length;
    const column = Number(pos[1]) - before.lastIndexOf('\n');
    return { path: '', message, line, column };
  }
  return { path: '', message };
}
