/**
 * @fileoverview Calculate complete quota totals in integer cents before slicing expense rows.
 * @module services/expenses/quota-ledger
 */
import { compareCode } from '../shared/parliament-wire.js';
import { brlCents, type ExpenseRow } from './expense-row.js';

interface AmountGroup {
  cents: bigint;
  count: number;
}

interface SupplierGroup extends AmountGroup {
  label: string | null;
  /** Members who paid this supplier, when entries name their member. */
  members: Set<string>;
  supplier_id?: string | undefined;
}

interface LedgerEntry {
  memberId?: string;
  row: ExpenseRow;
  supplierKey: string;
}

type Categories = Map<string | null, AmountGroup>;

function addAmount<K>(groups: Map<K, AmountGroup>, key: K, cents: bigint) {
  const group = groups.get(key) ?? { count: 0, cents: 0n };
  group.count++;
  group.cents += cents;
  groups.set(key, group);
}

function categoryTotals(categories: Categories) {
  return Array.from(categories, ([type, group]) => ({
    type,
    count: group.count,
    amount: decimal(group.cents),
  }));
}

/** Groups keep first-seen order, so totals follow the order of the entries. */
function tally(entries: ReadonlyArray<LedgerEntry>) {
  const types: Categories = new Map();
  const members = new Map<string, AmountGroup>();
  const suppliers = new Map<string, SupplierGroup>();
  let total = 0n;
  for (const { row, supplierKey, memberId } of entries) {
    const cents = brlCents(row.amount);
    total += cents;
    addAmount(types, row.type, cents);
    const group = suppliers.get(supplierKey) ?? {
      label: row.supplier,
      supplier_id: row.supplier_id,
      count: 0,
      cents: 0n,
      members: new Set<string>(),
    };
    group.count++;
    group.cents += cents;
    suppliers.set(supplierKey, group);
    if (memberId !== undefined) {
      group.members.add(memberId);
      addAmount(members, memberId, cents);
    }
  }
  return { total, types, members, suppliers };
}

function supplierTotal(group: SupplierGroup) {
  return {
    supplier: group.label,
    supplier_id: group.supplier_id,
    count: group.count,
    amount: decimal(group.cents),
  };
}

/** Group keys are transient. Output contains only the published or masked supplier identifier. */
export function quotaLedger(entries: ReadonlyArray<LedgerEntry>) {
  const { total, types, suppliers } = tally(entries);
  return {
    items: entries.map((entry) => ({ ...entry.row })),
    grand_total: decimal(total),
    totals_by_type: categoryTotals(types),
    totals_by_supplier: Array.from(suppliers.values(), supplierTotal),
  };
}

const descendingCents = (a: AmountGroup, b: AmountGroup) =>
  a.cents === b.cents ? 0 : a.cents > b.cents ? -1 : 1;
// Code-unit order keeps tie breaks identical across runtimes and locales.
const textOrder = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);

/**
 * Ledger across several members. Rows carry their member, members are ranked by amount
 * then code, and suppliers by the number of members who paid them, amount, name and identifier.
 * `names` maps a member code to its published name, or null when the source gives none or several.
 */
export function memberQuotaLedger(
  entries: ReadonlyArray<Required<LedgerEntry>>,
  names: ReadonlyMap<string, string | null>,
) {
  const { total, types, members, suppliers } = tally(entries);
  return {
    items: entries.map(({ row, memberId }) => ({ ...row, member_id: memberId })),
    grand_total: decimal(total),
    totals_by_type: categoryTotals(types),
    totals_by_member: Array.from(members, ([memberId, group]) => ({ memberId, group }))
      .sort((a, b) => descendingCents(a.group, b.group) || compareCode(a.memberId, b.memberId))
      .map(({ memberId, group }) => ({
        member_id: memberId,
        name: names.get(memberId) ?? null,
        count: group.count,
        amount: decimal(group.cents),
      })),
    totals_by_supplier: Array.from(suppliers.values())
      .sort(
        (a, b) =>
          b.members.size - a.members.size ||
          descendingCents(a, b) ||
          textOrder(a.label ?? '', b.label ?? '') ||
          textOrder(a.supplier_id ?? '', b.supplier_id ?? ''),
      )
      .map((group) => ({ ...supplierTotal(group), member_count: group.members.size })),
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
    addAmount(types, row.type, computedCents);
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
