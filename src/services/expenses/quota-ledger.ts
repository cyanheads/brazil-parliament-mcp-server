/**
 * @fileoverview Calculate complete quota totals in integer cents before slicing expense rows.
 * @module services/expenses/quota-ledger
 */
import { brlCents, type ExpenseRow } from './expense-row.js';

interface AmountGroup {
  cents: bigint;
  count: number;
}

interface SupplierGroup extends AmountGroup {
  label: string | null;
  supplier_id?: string | undefined;
}

type Categories = Map<string | null, AmountGroup>;

function addCategory(categories: Categories, type: string | null, cents: bigint) {
  const category = categories.get(type) ?? { count: 0, cents: 0n };
  category.count++;
  category.cents += cents;
  categories.set(type, category);
}

function categoryTotals(categories: Categories) {
  return Array.from(categories, ([type, group]) => ({
    type,
    count: group.count,
    amount: decimal(group.cents),
  }));
}

/** Group keys are transient. Output contains only the published or masked supplier identifier. */
export function quotaLedger(entries: ReadonlyArray<{ row: ExpenseRow; supplierKey: string }>) {
  const types: Categories = new Map();
  const suppliers = new Map<string, SupplierGroup>();
  let total = 0n;
  for (const { row, supplierKey } of entries) {
    const cents = brlCents(row.amount);
    total += cents;
    addCategory(types, row.type, cents);
    const group = suppliers.get(supplierKey) ?? {
      label: row.supplier,
      supplier_id: row.supplier_id,
      count: 0,
      cents: 0n,
    };
    group.count++;
    group.cents += cents;
    suppliers.set(supplierKey, group);
  }
  return {
    items: entries.map((entry) => entry.row),
    grand_total: decimal(total),
    totals_by_type: categoryTotals(types),
    totals_by_supplier: Array.from(suppliers.values(), (group) => ({
      supplier: group.label,
      supplier_id: group.supplier_id,
      count: group.count,
      amount: decimal(group.cents),
    })),
  };
}

/** Total the Câmara face values less disallowed amounts, including credits. */
export function computedQuotaTotals(
  entries: ReadonlyArray<{ row: Pick<ExpenseRow, 'type'>; computedCents: bigint }>,
) {
  const types: Categories = new Map();
  let total = 0n;
  for (const { row, computedCents } of entries) {
    total += computedCents;
    addCategory(types, row.type, computedCents);
  }
  return {
    basis: 'gross_minus_disallowed' as const,
    grand_total: decimal(total),
    totals_by_type: categoryTotals(types),
  };
}

function decimal(cents: bigint): string {
  const absolute = cents < 0n ? -cents : cents;
  return `${(cents < 0n ? '-' : '') + String(absolute / 100n)}.${String(absolute % 100n).padStart(2, '0')}`;
}
