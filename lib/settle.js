/**
 * lib/settle.js — pure, dependency-free settle-up math for showmethemoney.
 *
 * All arithmetic is done in INTEGER CENTS internally to avoid float drift.
 * Dollars only appear at the API boundary (inputs and outputs).
 *
 * Data shapes (as fetched by the UI):
 *   people:   [{ id, name }]
 *   expenses: [{ id, amount (number, dollars), paid_by_id,
 *                splits: [personId, ...] }]   // who the expense is divided among
 */

/** Dollars -> integer cents. Assumes amounts have at most 2 decimals (DB money). */
const toCents = (amount) => Math.round(Number(amount) * 100)

/**
 * computeBalances(people, expenses) -> Map<personId, netBalanceInDollars>
 *
 * Net balance = (total paid as paid_by_id) - (total of own shares).
 *   > 0  => person is owed money
 *   < 0  => person owes money
 *
 * Share math per expense (in cents):
 *   base     = floor(amountCents / splits.length)
 *   leftover = amountCents - base * splits.length   // 0..(n-1) cents
 * The first `leftover` members — in a DETERMINISTIC order (splits sorted by
 * id) — pay one extra cent, so the shares always sum back to the exact
 * expense amount. Because credits and debits per expense cancel exactly,
 * the sum of ALL balances is exactly 0 cents — guaranteed, not approximate.
 */
export function computeBalances(people, expenses) {
  const cents = new Map()
  for (const p of people) cents.set(p.id, 0)
  // Defensive: also track ids that appear only in expenses (e.g. a payer who
  // was later removed from the roster) so the books still balance to zero.
  const add = (id, delta) => cents.set(id, (cents.get(id) ?? 0) + delta)

  for (const expense of expenses) {
    const amountCents = toCents(expense.amount)
    if (!Number.isFinite(amountCents) || amountCents === 0) continue
    // A payer-less expense (legacy row whose paid_by text didn't map, or an
    // old-frontend row) has no one to credit — skip it so we never emit a
    // phantom "X owes Someone" debt to a nonexistent person.
    if (expense.paid_by_id == null) continue

    // splits should never be empty (default = all trip participants), but if
    // bad data sneaks in, treat it as "payer covers themselves": the expense
    // nets to zero instead of corrupting the zero-sum invariant.
    const splits =
      Array.isArray(expense.splits) && expense.splits.length > 0
        ? [...expense.splits].sort() // deterministic leftover-cent assignment
        : [expense.paid_by_id]

    // Credit the payer with the full amount. The payer does NOT need to be
    // in the split set — if they aren't, they simply owe no share of it.
    add(expense.paid_by_id, amountCents)

    // Debit each split member their equal share, distributing leftover cents
    // one-per-person to the first members of the sorted split list.
    const n = splits.length
    const base = Math.floor(amountCents / n)
    let leftover = amountCents - base * n
    for (const memberId of splits) {
      const share = base + (leftover > 0 ? 1 : 0)
      if (leftover > 0) leftover -= 1
      add(memberId, -share)
    }
  }

  const balances = new Map()
  for (const [id, c] of cents) balances.set(id, c / 100)
  return balances
}

/**
 * simplifyDebts(balances) -> [{ from, to, amount }]
 *
 * Accepts a Map or a plain object of personId -> net balance (dollars).
 * Greedy settlement: repeatedly match the current LARGEST debtor with the
 * current LARGEST creditor and transfer min(debt, credit). Each transaction
 * fully zeroes out at least one person, so the result has at most
 * (participants with nonzero balance - 1) transactions.
 *
 * Amounts are positive dollars with at most 2 decimals (exact cents).
 * When balances come from computeBalances they sum to exactly 0 cents and
 * everyone is settled EXACTLY; with foreign input, any residual within a
 * 1-cent rounding tolerance is dropped rather than emitted as noise.
 * Ties are broken by id so output is deterministic.
 */
export function simplifyDebts(balances) {
  const entries =
    balances instanceof Map ? [...balances.entries()] : Object.entries(balances)

  const creditors = [] // { id, cents } — are owed money
  const debtors = []   // { id, cents } — owe money (cents = positive magnitude)
  for (const [id, dollars] of entries) {
    const c = Math.round(Number(dollars) * 100)
    if (c > 0) creditors.push({ id, cents: c })
    else if (c < 0) debtors.push({ id, cents: -c })
  }

  const pickMax = (list) => {
    let best = null
    for (const x of list) {
      if (x.cents <= 0) continue
      if (!best || x.cents > best.cents ||
          (x.cents === best.cents && String(x.id) < String(best.id))) best = x
    }
    return best
  }

  const transactions = []
  while (true) {
    const debtor = pickMax(debtors)
    const creditor = pickMax(creditors)
    if (!debtor || !creditor) break // one side exhausted => settled (any
                                    // residual is within rounding tolerance)
    const transfer = Math.min(debtor.cents, creditor.cents) // always >= 1 cent
    debtor.cents -= transfer
    creditor.cents -= transfer
    transactions.push({ from: debtor.id, to: creditor.id, amount: transfer / 100 })
  }
  return transactions
}

/** Convenience: one call for the UI. */
export function settleUp(people, expenses) {
  const balances = computeBalances(people, expenses)
  return { balances, transactions: simplifyDebts(balances) }
}
