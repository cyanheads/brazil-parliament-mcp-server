/**
 * @fileoverview Public quota expense fields, supplier identifiers, and exact BRL amounts.
 * @module services/expenses/expense-row
 */
import { z } from '@cyanheads/mcp-ts-core';
import { fold, upstreamShapeError } from '../shared/parliament-wire.js';

export const expenseRow = z.object({
  chamber: z.enum(['camara', 'senado']).describe('Chamber publishing this expense.'),
  receipt_id: z
    .string()
    .optional()
    .describe('Senado CEAPS receipt identifier from the annual file; omitted for Câmara.'),
  member_id: z
    .string()
    .optional()
    .describe('Senator code from the CEAPS file, present when the search spans all senators.'),
  year: z.number().int().describe('Quota accounting year.'),
  month: z.number().int().describe('Quota accounting month, from 1 to 12.'),
  date: z.string().optional().describe('Document date as published.'),
  type: z.string().nullable().describe('Expense category, or null when unclassified.'),
  supplier: z.string().nullable().describe('Published supplier name, with CPF numbers masked.'),
  supplier_id: z.string().optional().describe('Company CNPJ or masked individual CPF.'),
  document_type: z.string().optional().describe('Receipt or document class.'),
  document_number: z
    .string()
    .optional()
    .describe('Number on the supporting document, with a formatted CPF masked.'),
  document_url: z.string().optional().describe('Câmara supporting document URL.'),
  amount: z
    .string()
    .describe(
      'Spending in BRL, with Câmara reimbursement signs adjusted and ticket credits preserved.',
    ),
  gross_amount: z.string().optional().describe('Gross Câmara document amount in BRL.'),
  disallowed_amount: z.string().optional().describe('Câmara disallowed amount in BRL.'),
  net_amount: z
    .string()
    .optional()
    .describe('Published Câmara valorLiquido in BRL, rounded to cents with its original sign.'),
  details: z
    .string()
    .optional()
    .describe('Senado item description in Portuguese, with CPF numbers masked.'),
});

export type ExpenseRow = z.infer<typeof expenseRow>;

const companyIdPattern = /^\d{14}$|^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/;

/** Return the digits of a recognized numeric company identifier. */
export function companySupplierId(value: string | null | undefined): string | undefined {
  if (value && companyIdPattern.test(value)) return value.replace(/\D/g, '');
  return undefined;
}

/** Normalize an optional expense_type filter for matching, returning undefined when empty. */
export function foldExpenseType(value: string | undefined): string | undefined {
  return value === undefined ? undefined : fold(value).trim() || undefined;
}

/** Match a published expense category against a folded, trimmed substring filter. */
export function matchesExpenseType(type: string | null, foldedExpenseType: string): boolean {
  return type !== null && fold(type).trim().includes(foldedExpenseType);
}

/** The Senado mask reveals only the first three and last two digits. */
function cpfMask(value: string): string {
  const digits = value.replace(/\D/g, '');
  return `${digits.slice(0, 3)}.***.***-${digits.slice(-2)}`;
}

/** Return a company identifier as published, or an individual's CPF in the Senado mask. */
export function publicSupplierId(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (/^\d{3}\.\*{3}\.\*{3}-\d{2}$/.test(value)) return value;
  if (companyIdPattern.test(value)) return value;
  if (!/^\d{11}$|^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(value)) return undefined;
  return cpfMask(value);
}

/** Whether 11 digits end in valid CPF check digits (mod 11). */
function hasCpfCheckDigits(digits: string): boolean {
  for (const length of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(digits[i]) * (length + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(digits[length])) return false;
  }
  return true;
}

const formattedCpf = /(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g;
const cpfLike = /(?<!\d)(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?!\d)/g;

/**
 * Mask CPF numbers in receipt text: every formatted CPF, and every standalone run of
 * 11 digits with valid CPF check digits. CNPJs and other digit runs stay as published.
 */
export function maskCpfs(text: string): string {
  return text.replace(cpfLike, (run) =>
    run.length === 11 && !hasCpfCheckDigits(run) ? run : cpfMask(run),
  );
}

/**
 * Mask formatted CPF numbers in a receipt number. Bare 11-digit receipt numbers stay:
 * invoice numbers of that length often pass the CPF check digits by chance.
 */
export function maskFormattedCpfs(value: string): string {
  return value.replace(formattedCpf, cpfMask);
}

/** Convert an upstream number once, before any arithmetic. */
export function brl(value: number): string {
  const [whole, fraction = ''] = String(value).split('.');
  if (whole === undefined || !/^-?\d+$/.test(whole) || !/^\d{0,2}$/.test(fraction)) {
    throw upstreamShapeError(
      'The source returned an amount that cannot be represented in BRL cents.',
    );
  }
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

/** Convert a validated BRL decimal string to integer cents. */
export function brlCents(value: string): bigint {
  return BigInt(value.replace('.', ''));
}

/** Receipts can identify payees in any component of the document URL. */
export function receiptUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const url = URL.parse(value);
  if (
    !url ||
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password
  )
    return undefined;
  try {
    if (/(?:^|\D)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/.test(decodeURIComponent(url.href)))
      return undefined;
  } catch (error) {
    if (error instanceof URIError) return undefined;
    throw error;
  }
  return value;
}
