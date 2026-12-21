export interface SpecIssue {
  /** JSON pointer into the document, e.g. `/paths/~1users/get`, or empty for document-level problems. */
  path: string;
  message: string;
  /** 1-based line, when the problem is a syntax error. */
  line?: number;
  column?: number;
}

/** Thrown when an uploaded document cannot be read or is not a valid OpenAPI/Swagger description. */
export class SpecError extends Error {
  constructor(
    message: string,
    public readonly issues: SpecIssue[] = [],
  ) {
    super(message);
    this.name = 'SpecError';
  }
}
