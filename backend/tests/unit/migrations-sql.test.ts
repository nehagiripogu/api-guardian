import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * MySQL on Windows ignores the case of table names (lower_case_table_names=1), so `prisma migrate dev`
 * here can generate `ALTER TABLE \`change\`` for the `Change` model. That runs locally but fails on
 * Linux (CI, Docker, hosted MySQL). Every table a migration names must match a model exactly.
 */
const prismaDir = join(__dirname, '../../prisma');

function modelTables(): Set<string> {
  const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');
  const tables = new Set<string>();
  for (const block of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    tables.add(/@@map\("([^"]+)"\)/.exec(block[2] ?? '')?.[1] ?? block[1] ?? '');
  }
  return tables;
}

describe('migration SQL', () => {
  const tables = modelTables();
  const dirs = readdirSync(join(prismaDir, 'migrations'), { withFileTypes: true }).filter((d) =>
    d.isDirectory(),
  );

  it('finds the models and migrations', () => {
    expect(tables.has('Change')).toBe(true);
    expect(dirs.length).toBeGreaterThan(0);
  });

  it.each(dirs.map((d) => d.name))('%s names tables with the exact model case', (name) => {
    const sql = readFileSync(join(prismaDir, 'migrations', name, 'migration.sql'), 'utf8');
    const named = [
      ...sql.matchAll(/(?:CREATE TABLE|ALTER TABLE|DROP TABLE|REFERENCES|ON)\s+`(\w+)`/g),
    ].map((m) => m[1] ?? '');
    const wrong = named.filter((t) => !tables.has(t));
    expect(wrong).toEqual([]);
  });
});
