/**
 * @fileoverview Calculate complete quota totals in integer cents before slicing expense rows.
 * @module services/expenses/quota-ledger
 */
import type { ExpenseRow } from './expense-row.js';

interface Group {
  cents: bigint;
  count: number;
  label: string | null;
  supplier_id?: string | undefined;
}

/** Group keys are transient. Output contains only the published or masked supplier identifier. */
export function quotaLedger(entries: ReadonlyArray<{ row: ExpenseRow; supplierKey: string }>) {
  const types = new Map<string | null, Group>();
  const suppliers = new Map<string, Group>();
  let total = 0n;
  for (const { row, supplierKey } of entries) {
    const cents = BigInt(row.amount.replace('.', ''));
    total += cents;
    const category = types.get(row.type) ?? { label: row.type, count: 0, cents: 0n };
    category.count++;
    category.cents += cents;
    types.set(row.type, category);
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
    totals_by_type: Array.from(types.values(), (group) => ({
      type: group.label,
      count: group.count,
      amount: decimal(group.cents),
    })),
    totals_by_supplier: Array.from(suppliers.values(), (group) => ({
      supplier: group.label,
      supplier_id: group.supplier_id,
      count: group.count,
      amount: decimal(group.cents),
    })),
  };
}

function decimal(cents: bigint): string {
  const absolute = cents < 0n ? -cents : cents;
  return `${(cents < 0n ? '-' : '') + String(absolute / 100n)}.${String(absolute % 100n).padStart(2, '0')}`;
}
