/** Public pagination contract and lossless text formatting for parliament tools. */
import { z } from '@cyanheads/mcp-ts-core';

/** Lower and upper houses of the National Congress. */
export type Chamber = 'camara' | 'senado';

/** Chamber-specific totals and applied source scope. */
export interface Coverage {
  applied_scope?: Record<string, string | number | boolean>;
  chamber: Chamber;
  status: 'ok' | 'unavailable' | 'unsupported_filter';
  total: number | null;
}

/** Results and global or chamber-local continuation coordinates. */
export interface Page<T> {
  continuation?: { chamber: Chamber; offset: number };
  coverage: Coverage[];
  items: T[];
  limit: number;
  next_offset: number | null;
  notice?: string;
  offset: number;
  offset_basis?: Chamber;
  sources: string[];
  total: number | null;
}

const chamberSchema = z.enum(['camara', 'senado']);
const offsetSchema = z.int().nonnegative();
const limitSchema = z.int().positive();
const totalSchema = z.int().nonnegative().nullable();

/** Page the selected detail lists separately from history and top-level search results. */
export function listInputs(lists: string) {
  return {
    list_limit: limitSchema
      .optional()
      .describe(`Maximum rows per list for ${lists}. Defaults to 25 and caps at 100.`),
    list_offset: offsetSchema
      .optional()
      .describe(
        'Zero-based offset applied independently to each list. Defaults to 0. Follow the next list_offset in the notice.',
      ),
  };
}

/** Return consistent slice bounds and a named cap notice for detail lists. */
export function listPage(input: {
  list_limit?: number | undefined;
  list_offset?: number | undefined;
}) {
  const { limit, notice } = clampLimit(input.list_limit, 25, 100);
  const start = input.list_offset ?? 0;
  return {
    start,
    end: start + limit,
    notice: notice && `list_limit: ${notice}`,
  };
}

/** Search coordinates accepted by every offset-paged tool. */
export const pageInputs = {
  offset: offsetSchema.default(0).describe('Zero-based result offset.'),
  limit: limitSchema.optional().describe('Results per page. Defaults to 25 and caps at 100.'),
};

/** Runtime schema for a page's chamber-specific coverage row. */
export const coverageSchema = z.object({
  chamber: chamberSchema.describe('Chamber covered by this row.'),
  status: z
    .enum(['ok', 'unavailable', 'unsupported_filter'])
    .describe('Whether and how the chamber returned records.'),
  total: totalSchema.describe('Known matching record count, or null when unknown.'),
  applied_scope: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe('Filters and defaults applied to this chamber.'),
});

/** Builds the shared output schema with the tool's projected row shape. */
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z
      .array(item.describe(item.description ?? 'Record matching the search.'))
      .describe('Records in the requested result page.'),
    offset: offsetSchema.describe('Zero-based offset applied to the page.'),
    limit: limitSchema.describe('Applied page size.'),
    next_offset: offsetSchema
      .nullable()
      .describe('Next combined offset, or null when unavailable or exhausted.'),
    total: totalSchema.describe('Combined matching record count, or null when unknown.'),
    coverage: z
      .array(coverageSchema.describe('Result coverage for one chamber.'))
      .describe('Counts and availability by chamber.'),
    sources: z.array(z.string()).describe('Official sources credited for this result.'),
    offset_basis: chamberSchema
      .optional()
      .describe('Chamber whose offsets apply when global alignment is unavailable.'),
    continuation: z
      .object({
        chamber: chamberSchema.describe('Chamber to select for the next call.'),
        offset: offsetSchema.describe('Zero-based offset within the selected chamber.'),
      })
      .optional()
      .describe('Chamber-specific continuation when a combined offset is unavailable.'),
    notice: z
      .string()
      .optional()
      .describe('Applicable limits, query guidance, or coverage caveats.'),
  });
}

/** Applies a tool's default and cap, preserving the requested value in any clamp notice. */
export function clampLimit(
  requested: number | undefined,
  defaultLimit: number,
  maxLimit: number,
): { limit: number; notice?: string } {
  if (requested === undefined) return { limit: defaultLimit };
  if (requested <= maxLimit) return { limit: requested };
  return { limit: maxLimit, notice: `Requested limit ${requested} was capped at ${maxLimit}.` };
}

function codeFence(value: string) {
  let maxRun = 0;
  for (const match of value.matchAll(/`+/g)) maxRun = Math.max(maxRun, match[0].length);
  return '`'.repeat(maxRun + 1);
}

function literal(value: string) {
  const fence = codeFence(value);
  return `${fence} ${value} ${fence}`;
}

function render(value: unknown, indent: string, key: string, lines: string[]) {
  if (Array.isArray(value) && value.length > 0) {
    lines.push('');
    for (let index = 0; index < value.length; index++) {
      lines.push(`${indent}- **[${index}]**`);
      render(value[index], `${indent}  `, key, lines);
    }
    return;
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    Object.values(value).some((entry) => entry !== undefined)
  ) {
    lines.push('');
    for (const [field, entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      lines.push(`${indent}- ${literal(JSON.stringify(field))}`);
      render(entry, `${indent}  `, field, lines);
    }
    return;
  }
  if (typeof value === 'string' && /^https?:\/\/[^<>\\\s]+$/u.test(value)) {
    const url = URL.parse(value);
    if (
      url &&
      !url.username &&
      !url.password &&
      !/&(?:#\d+|#x[\da-f]+|[a-z][a-z0-9]+);/iu.test(value)
    ) {
      const image = key === 'photo_url';
      lines[lines.length - 1] += ` ${image ? '![Photo]' : '[Open source]'}(<${value}>)`;
      return;
    }
  }
  const encoded = JSON.stringify(value) ?? 'null';
  if (typeof value === 'string' && /[\r\n\t]/u.test(value)) {
    const fence = codeFence(encoded).padEnd(3, '`');
    lines.push('', `${indent}${fence}json`, `${indent}${encoded}`, `${indent}${fence}`);
  } else {
    lines[lines.length - 1] += ` ${literal(encoded)}`;
  }
}

/** Renders all fields as data, with JSON scalars preserving exact whitespace and nulls. */
export function formatResult(data: object): string {
  const lines = [''];
  render(data, '', '', lines);
  return lines.join('\n').trimStart();
}
