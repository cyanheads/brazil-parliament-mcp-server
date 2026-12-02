/**
 * @fileoverview Public quota expense fields, supplier identifiers, and exact BRL amounts.
 * @module services/expenses/expense-row
 */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

export const expenseRow = z.object({
  chamber: z.enum(['camara', 'senado']).describe('Chamber publishing this expense.'),
  year: z.number().int().describe('Quota accounting year.'),
  month: z.number().int().describe('Quota accounting month, from 1 to 12.'),
  date: z.string().optional().describe('Document date as published.'),
  type: z.string().nullable().describe('Expense category, or null when unclassified.'),
  supplier: z.string().nullable().describe('Published supplier name.'),
  supplier_id: z.string().optional().describe('Company CNPJ or masked individual CPF.'),
  document_type: z.string().optional().describe('Receipt or document class.'),
  document_number: z.string().optional().describe('Number on the supporting document.'),
  document_url: z.string().optional().describe('Câmara supporting document URL.'),
  amount: z.string().describe('Net or reimbursed amount in BRL, with two decimal places.'),
  gross_amount: z.string().optional().describe('Gross Câmara document amount in BRL.'),
  disallowed_amount: z.string().optional().describe('Câmara disallowed amount in BRL.'),
  net_amount: z.string().optional().describe('Net Câmara reimbursement in BRL.'),
  details: z.string().optional().describe('Senado item description in Portuguese.'),
});

export type ExpenseRow = z.infer<typeof expenseRow>;

const companyIdPattern = /^\d{14}$|^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/;

/** Return the digits of a recognized numeric company identifier. */
export function companySupplierId(value: string | null | undefined): string | undefined {
  if (value && companyIdPattern.test(value)) return value.replace(/\D/g, '');
  return undefined;
}

/** The Senado mask reveals only the first three and last two digits. */
export function publicSupplierId(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (/^\d{3}\.\*{3}\.\*{3}-\d{2}$/.test(value)) return value;
  if (companyIdPattern.test(value)) return value;
  if (!/^\d{11}$|^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(value)) return undefined;
  const digits = value.replace(/\D/g, '');
  return `${digits.slice(0, 3)}.***.***-${digits.slice(-2)}`;
}

/** Convert an upstream number once, before any arithmetic. */
export function brl(value: number): string {
  const [whole, fraction = ''] = String(value).split('.');
  if (whole === undefined || !/^-?\d+$/.test(whole) || !/^\d{0,2}$/.test(fraction)) {
    throw serviceUnavailable(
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
