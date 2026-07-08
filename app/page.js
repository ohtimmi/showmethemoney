'use client'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { settleUp } from '../lib/settle'

const EMO = { food:'🍽', transport:'🚗', lodging:'🏠', activity:'🏄', other:'📦' }
const LBL = { food:'Food & drinks', transport:'Transport', lodging:'Lodging', activity:'Activities', other:'Other' }

// Shared chip styles (People card + Split-with chips)
const CHIP_ON  = 'h-7 px-3 rounded-full text-xs font-medium bg-zinc-800 border border-zinc-600 text-zinc-100 transition-colors'
const CHIP_OFF = 'h-7 px-3 rounded-full text-xs bg-transparent border border-zinc-800 text-zinc-600 hover:border-zinc-700 hover:text-zinc-400 transition-colors'

const INPUT = 'h-9 px-3 text-sm border border-zinc-700 rounded-lg bg-zinc-800 text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-zinc-500'

// ["A"] -> "A"; ["A","B"] -> "A & B"; ["A","B","C"] -> "A, B & C"
const joinNames = (names) =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`

const byName = (a, b) => a.name.localeCompare(b.name)

export default function Home() {
  // Global data
  const [trips, setTrips] = useState([])
  const [roster, setRoster] = useState([])
  const [tripId, setTripId] = useState(null)
  // Active-trip data
  const [participants, setParticipants] = useState([])
  const [expenses, setExpenses] = useState([])
  // Trip management UI
  const [creatingTrip, setCreatingTrip] = useState(false)
  const [newTripName, setNewTripName] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  // People card
  const [newPerson, setNewPerson] = useState('')
  const [peopleOpen, setPeopleOpen] = useState(false)
  // Expense form
  const [desc, setDesc] = useState('')
  const [amount, setAmount] = useState('')
  const [paidBy, setPaidBy] = useState('')
  const [category, setCategory] = useState('food')
  const [splitIds, setSplitIds] = useState([])
  const [formPartKey, setFormPartKey] = useState('')
  // Loading flags
  const [booting, setBooting] = useState(true)
  const [tripLoading, setTripLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  const tripIdRef = useRef(null)

  async function init() {
    const [tripsRes, peopleRes] = await Promise.all([
      supabase.from('trips').select('*').order('created_at', { ascending: false }),
      supabase.from('people').select('*').order('name'),
    ])
    const t = tripsRes.data || []
    setTrips(t)
    setRoster(peopleRes.data || [])
    setTripId(t[0]?.id ?? null)
    setBooting(false)
  }

  async function loadTrip(id) {
    if (!id) { setParticipants([]); setExpenses([]); return }
    setTripLoading(true)
    const [partRes, expRes] = await Promise.all([
      supabase
        .from('trip_participants')
        .select('person_id, people(id, name)')
        .eq('trip_id', id),
      supabase
        .from('expenses')
        .select('*, expense_splits(person_id), paid_by_person:people!expenses_paid_by_id_fkey(id, name)')
        .eq('trip_id', id)
        .order('created_at', { ascending: false }),
    ])
    if (tripIdRef.current !== id) return // user switched trips mid-fetch
    setParticipants((partRes.data || []).map(r => r.people).filter(Boolean).sort(byName))
    setExpenses(expRes.data || [])
    setTripLoading(false)
  }

  // init() (on mount) and loadTrip() (on trip change) are legitimate
  // data-loading effects — the documented use of useEffect. Their setState is
  // intended, so the "no setState in effect" heuristic is suppressed at just
  // these two call sites rather than disabled project-wide.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { init() }, [])

  // Load participants + expenses whenever the active trip changes.
  useEffect(() => {
    tripIdRef.current = tripId
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadTrip(tripId)
  }, [tripId])

  // Reset the expense form whenever the participant set changes: split defaults
  // to everyone; paid-by must stay a current participant. React's "adjust state
  // while rendering" pattern — no effect, no cascading re-render.
  const partKey = participants.map(p => p.id).join(',')
  if (partKey !== formPartKey) {
    setFormPartKey(partKey)
    setSplitIds(participants.map(p => p.id))
    setPaidBy(participants.some(p => p.id === paidBy) ? paidBy : (participants[0]?.id ?? ''))
  }

  // ── Trips ──────────────────────────────────────────────────────────────

  async function createTrip() {
    const name = newTripName.trim()
    if (!name) return
    const { data: trip, error } = await supabase.from('trips')
      .insert({ name }).select().single()
    if (error || !trip) return
    setTrips(prev => [trip, ...prev])
    setNewTripName('')
    setCreatingTrip(false)
    setConfirmingDelete(false)
    setTripId(trip.id)
  }

  async function deleteTrip() {
    if (!tripId) return
    // DB cascade removes this trip's expenses, their splits, and its participants
    await supabase.from('trips').delete().eq('id', tripId)
    const remaining = trips.filter(t => t.id !== tripId)
    setTrips(remaining)
    setConfirmingDelete(false)
    setTripId(remaining[0]?.id ?? null)
  }

  // ── People / participants ──────────────────────────────────────────────

  async function addPerson() {
    const name = newPerson.trim()
    if (!name) return
    // Duplicate names rejected case-insensitively: silent no-op, input kept
    if (roster.some(p => p.name.toLowerCase() === name.toLowerCase())) return
    const { data: person, error } = await supabase.from('people')
      .insert({ name }).select().single()
    if (error || !person) return
    setRoster(prev => [...prev, person].sort(byName))
    setNewPerson('')
    // You add them because they're here: join them to the active trip too
    if (tripIdRef.current) {
      await supabase.from('trip_participants')
        .upsert({ trip_id: tripIdRef.current, person_id: person.id }, { onConflict: 'trip_id,person_id' })
      setParticipants(prev => [...prev, person].sort(byName))
    }
  }

  async function toggleParticipant(person) {
    if (!tripId) return
    const on = participants.some(p => p.id === person.id)
    if (on) {
      // Never touches their historical expense_splits — past splits stand
      setParticipants(prev => prev.filter(p => p.id !== person.id))
      await supabase.from('trip_participants')
        .delete().match({ trip_id: tripId, person_id: person.id })
    } else {
      setParticipants(prev => [...prev, person].sort(byName))
      await supabase.from('trip_participants')
        .upsert({ trip_id: tripId, person_id: person.id }, { onConflict: 'trip_id,person_id' })
    }
  }

  // ── Expenses ───────────────────────────────────────────────────────────

  function toggleSplit(id) {
    setSplitIds(prev => {
      if (prev.includes(id)) {
        if (prev.length === 1) return prev // never allow zero splits
        return prev.filter(x => x !== id)
      }
      return [...prev, id]
    })
  }

  async function addExpense() {
    if (!desc.trim() || !amount || isNaN(amount) || +amount <= 0) return
    if (!tripId || !paidBy || splitIds.length === 0 || participants.length === 0) return
    setSaving(true)
    // 1. The expense first (splits FK-require it). paid_by TEXT stays null.
    const { data: expense, error } = await supabase.from('expenses')
      .insert({
        trip_id: tripId,
        description: desc.trim(),
        amount: parseFloat(amount),
        category,
        paid_by_id: paidBy,
      })
      .select('id')
      .single()
    if (error || !expense) { setSaving(false); return }
    // 2. Its splits
    const rows = splitIds.map(person_id => ({ expense_id: expense.id, person_id }))
    const { error: splitErr } = await supabase.from('expense_splits').insert(rows)
    // 3. If splits failed, delete the expense so no orphan exists
    if (splitErr) {
      await supabase.from('expenses').delete().eq('id', expense.id)
      setSaving(false)
      return
    }
    setDesc(''); setAmount('')
    setSplitIds(participants.map(p => p.id))
    await loadTrip(tripId)
    setSaving(false)
  }

  async function deleteExpense(id) {
    await supabase.from('expenses').delete().eq('id', id) // splits cascade in the DB
    setExpenses(prev => prev.filter(e => e.id !== id))
  }

  // ── Derived state ──────────────────────────────────────────────────────

  const nameOf = (id) => roster.find(p => p.id === id)?.name ?? 'Someone'

  // Defensive: an expense with 0 split rows (interrupted insert cleanup) is
  // treated as split among all current participants so we never divide by 0.
  const splitIdsOf = (e) => {
    const ids = (e.expense_splits || []).map(s => s.person_id)
    if (ids.length > 0) return ids
    if (participants.length > 0) return participants.map(p => p.id)
    return e.paid_by_id ? [e.paid_by_id] : []
  }

  const total = expenses.reduce((s, e) => s + +e.amount, 0)

  // Settle-up math runs over the union of current participants and anyone
  // referenced by this trip's expenses (payer or split member), so removing
  // someone from the trip never breaks historical balances.
  const involvedIds = new Set(participants.map(p => p.id))
  for (const e of expenses) {
    if (e.paid_by_id) involvedIds.add(e.paid_by_id)
    for (const id of splitIdsOf(e)) involvedIds.add(id)
  }
  const involved = roster.filter(p => involvedIds.has(p.id))

  const { transactions: txns } = settleUp(
    involved,
    expenses.map(e => ({ id: e.id, amount: +e.amount, paid_by_id: e.paid_by_id, splits: splitIdsOf(e) }))
  )

  const paidTotals = new Map()
  for (const e of expenses) {
    if (!e.paid_by_id) continue
    paidTotals.set(e.paid_by_id, (paidTotals.get(e.paid_by_id) ?? 0) + +e.amount)
  }

  const trip = trips.find(t => t.id === tripId)
  const amountValid = amount && !isNaN(amount) && +amount > 0
  // People card collapses by default to save space; always expand when the trip
  // has no participants yet so a fresh trip is immediately usable.
  const showPeopleBody = peopleOpen || participants.length === 0

  const splitLabel = (e) => {
    const ids = splitIdsOf(e)
    // A 1-person split only means "not split" when the payer covered only
    // themselves; if it's split solely onto someone else, name who owes it.
    if (ids.length === 1) return ids[0] === e.paid_by_id ? 'not split' : `with ${nameOf(ids[0])}`
    const coversEveryone =
      participants.length > 0 &&
      ids.length === participants.length &&
      participants.every(p => ids.includes(p.id))
    if (coversEveryone) return `split ${ids.length} ways`
    return `with ${joinNames(ids.map(nameOf))}`
  }

  // ── Render ─────────────────────────────────────────────────────────────

  if (booting) {
    return (
      <main className="min-h-screen bg-zinc-950 py-10 px-4">
        <div className="max-w-lg mx-auto">
          <div className="text-center py-10 text-zinc-500 text-sm">Loading…</div>
        </div>
      </main>
    )
  }

  const newTripRow = (
    <div className="flex gap-2 mb-4">
      <input autoFocus value={newTripName} onChange={e => setNewTripName(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') createTrip()
          if (e.key === 'Escape') { setCreatingTrip(false); setNewTripName('') }
        }}
        placeholder="Trip name, e.g. Tokyo 2027"
        className={`flex-1 ${INPUT}`} />
      <button onClick={createTrip} disabled={!newTripName.trim()}
        className="h-9 px-4 text-sm font-medium border border-zinc-700 rounded-lg text-zinc-300 hover:bg-zinc-800 disabled:opacity-50 transition-colors shrink-0">
        Create
      </button>
      {trips.length > 0 && (
        <button onClick={() => { setCreatingTrip(false); setNewTripName('') }}
          className="h-9 px-3 text-sm border border-zinc-700 rounded-lg text-zinc-500 hover:bg-zinc-800 transition-colors shrink-0">
          Cancel
        </button>
      )}
    </div>
  )

  // Zero trips: single new-trip card
  if (!trip) {
    return (
      <main className="min-h-screen bg-zinc-950 py-10 px-4">
        <div className="max-w-lg mx-auto">
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5">
            <div className="text-xs font-medium text-zinc-500 uppercase tracking-wide mb-3">New trip</div>
            {newTripRow}
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-zinc-950 py-10 px-4">
      <div className="max-w-lg mx-auto">

        {/* Trip header: switcher + actions */}
        <div className="flex items-center justify-between mb-1">
          <div className="relative">
            <select value={tripId} onChange={e => { setConfirmingDelete(false); setTripId(e.target.value) }}
              className="appearance-none bg-transparent text-xl font-medium text-zinc-100 pr-5 cursor-pointer focus:outline-none [color-scheme:dark]">
              {trips.map(t => (
                <option key={t.id} value={t.id} className="bg-zinc-900 text-sm">{t.name}</option>
              ))}
            </select>
            <span className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-zinc-600 text-xs">▾</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button onClick={() => setCreatingTrip(true)}
              className="h-7 px-2 text-xs font-medium border border-zinc-700 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-300 transition-colors">
              + New trip
            </button>
            <button onClick={() => setConfirmingDelete(true)}
              className="h-7 px-2 text-xs border border-transparent rounded-lg text-zinc-600 hover:text-zinc-400 hover:bg-zinc-800 transition-colors">
              Delete
            </button>
          </div>
        </div>

        {creatingTrip && newTripRow}

        <p className="text-sm text-zinc-500 mb-6">
          {participants.length
            ? `${joinNames(participants.map(p => p.name))} · splitting evenly`
            : 'No one on this trip yet — add people below'}
        </p>

        {confirmingDelete && (
          <div className="rounded-lg px-4 py-3 mb-6 text-sm bg-red-950 border border-red-800 text-red-300 flex items-center justify-between gap-3">
            <span>Delete <strong>{trip.name}</strong> and its {expenses.length} expenses?</span>
            <span className="flex gap-2 shrink-0">
              <button onClick={deleteTrip}
                className="h-7 px-2 text-xs font-medium border border-red-800 rounded-lg text-red-300 hover:bg-red-900/50 transition-colors">
                Delete
              </button>
              <button onClick={() => setConfirmingDelete(false)}
                className="h-7 px-2 text-xs border border-zinc-700 rounded-lg text-zinc-400 hover:bg-zinc-800 transition-colors">
                Cancel
              </button>
            </span>
          </div>
        )}

        {/* Stat tiles */}
        <div className="grid grid-cols-3 gap-2 mb-6">
          {[
            ['Total spent', `$${total.toFixed(2)}`],
            ...involved.map(p => [`${p.name} paid`, `$${(paidTotals.get(p.id) ?? 0).toFixed(2)}`]),
          ].map(([l, v]) => (
            <div key={l} className="bg-zinc-900 rounded-lg p-3 border border-zinc-800">
              <div className="text-xs text-zinc-500 uppercase tracking-wide mb-1 truncate">{l}</div>
              <div className="text-lg font-medium text-zinc-100 truncate">{v}</div>
            </div>
          ))}
        </div>

        {/* Settle-up banner */}
        {total > 0 && (
          <div className="rounded-lg px-4 py-3 mb-6 text-sm bg-emerald-950 border border-emerald-800 text-emerald-300">
            {txns.length === 0
              ? "All settled up — you're even!"
              : txns.length === 1
              ? <><strong>{nameOf(txns[0].from)} owes {nameOf(txns[0].to)} ${txns[0].amount.toFixed(2)}</strong> — {nameOf(txns[0].to)} has covered more so far.</>
              : <div className="space-y-1">
                  {txns.map((t, i) => (
                    <div key={i}><strong>{nameOf(t.from)} owes {nameOf(t.to)} ${t.amount.toFixed(2)}</strong></div>
                  ))}
                </div>}
          </div>
        )}

        {/* People card (collapsible) */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 mb-6">
          <button onClick={() => setPeopleOpen(o => !o)}
            className="w-full flex items-center justify-between text-left group">
            <span className="text-xs font-medium text-zinc-500 uppercase tracking-wide group-hover:text-zinc-400 transition-colors">People</span>
            <span className="flex items-center gap-2 text-xs text-zinc-500">
              {!showPeopleBody && <span>{participants.length} on this trip</span>}
              <span className="text-zinc-600">{showPeopleBody ? '▾' : '▸'}</span>
            </span>
          </button>
          {showPeopleBody && (
            <div className="mt-3">
              {roster.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {roster.map(p => participants.some(x => x.id === p.id)
                    ? <button key={p.id} onClick={() => toggleParticipant(p)} className={CHIP_ON}>✓ {p.name}</button>
                    : <button key={p.id} onClick={() => toggleParticipant(p)} className={CHIP_OFF}>{p.name}</button>
                  )}
                </div>
              )}
              <p className="text-xs text-zinc-500 mt-2">Tap a name to add or remove them from this trip</p>
              <div className="flex gap-2 mt-3">
                <input value={newPerson} onChange={e => setNewPerson(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') addPerson() }}
                  placeholder="Add person…"
                  className={`flex-1 ${INPUT}`} />
                <button onClick={addPerson} disabled={!newPerson.trim()}
                  className="h-9 px-4 text-sm font-medium border border-zinc-700 rounded-lg text-zinc-300 hover:bg-zinc-800 disabled:opacity-50 transition-colors shrink-0">
                  Add
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Add expense */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 mb-6">
          <div className="text-xs font-medium text-zinc-500 uppercase tracking-wide mb-3">Add expense</div>
          <div className="grid grid-cols-2 gap-2 mb-2">
            <div>
              <label className="text-xs text-zinc-500 block mb-1">Description</label>
              <input value={desc} onChange={e=>setDesc(e.target.value)}
                placeholder="e.g. Dinner at La Factoría"
                className={`w-full ${INPUT}`} />
            </div>
            <div>
              <label className="text-xs text-zinc-500 block mb-1">Amount ($)</label>
              <input type="number" value={amount} onChange={e=>setAmount(e.target.value)}
                placeholder="0.00" min="0" step="0.01"
                className={`w-full ${INPUT}`} />
            </div>
            <div>
              <label className="text-xs text-zinc-500 block mb-1">Paid by</label>
              <select value={paidBy} onChange={e=>setPaidBy(e.target.value)}
                disabled={participants.length === 0}
                className="w-full h-9 px-3 text-sm border border-zinc-700 rounded-lg bg-zinc-800 text-zinc-100 focus:outline-none focus:border-zinc-500 disabled:opacity-50">
                {participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-zinc-500 block mb-1">Category</label>
              <select value={category} onChange={e=>setCategory(e.target.value)}
                className="w-full h-9 px-3 text-sm border border-zinc-700 rounded-lg bg-zinc-800 text-zinc-100 focus:outline-none focus:border-zinc-500">
                <option value="food">🍽 Food & drinks</option>
                <option value="transport">🚗 Transport</option>
                <option value="lodging">🏠 Lodging</option>
                <option value="activity">🏄 Activities</option>
                <option value="other">📦 Other</option>
              </select>
            </div>
          </div>
          {participants.length > 0 && (
            <div className="mt-2">
              <label className="text-xs text-zinc-500 block mb-1">
                Split with{amountValid && splitIds.length > 0 && (
                  <span className="text-zinc-600 normal-case"> · ${(+amount / splitIds.length).toFixed(2)} each</span>
                )}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {participants.map(p => splitIds.includes(p.id)
                  ? <button type="button" key={p.id} onClick={() => toggleSplit(p.id)} className={CHIP_ON}>✓ {p.name}</button>
                  : <button type="button" key={p.id} onClick={() => toggleSplit(p.id)} className={CHIP_OFF}>{p.name}</button>
                )}
              </div>
            </div>
          )}
          <button onClick={addExpense} disabled={saving || participants.length === 0}
            className="w-full mt-2 h-9 text-sm font-medium border border-zinc-700 rounded-lg text-zinc-300 hover:bg-zinc-800 disabled:opacity-50 transition-colors">
            {saving ? 'Adding…' : 'Add expense'}
          </button>
          {participants.length === 0 && (
            <p className="text-xs text-zinc-500 mt-2 text-center">Add people to this trip before logging expenses</p>
          )}
        </div>

        {/* Expenses */}
        <div className="text-xs text-zinc-500 uppercase tracking-wide mb-2">Expenses</div>
        {tripLoading ? (
          <div className="text-center py-10 text-zinc-500 text-sm">Loading…</div>
        ) : expenses.length === 0 ? (
          <div className="text-center py-10 text-zinc-500 text-sm">No expenses yet — add your first one above</div>
        ) : expenses.map(e => {
          const n = splitIdsOf(e).length
          return (
            <div key={e.id} className="group bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 mb-2 flex items-center gap-3 hover:border-zinc-700 transition-colors">
              <div className="w-9 h-9 rounded-full flex items-center justify-center text-base bg-zinc-800 shrink-0">{EMO[e.category]}</div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-zinc-100 truncate">{e.description}</div>
                <div className="text-xs text-zinc-500 mt-0.5 truncate">
                  {e.paid_by_person?.name ?? nameOf(e.paid_by_id)} paid · {LBL[e.category]} · {splitLabel(e)}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-sm font-medium text-zinc-100">${(+e.amount).toFixed(2)}</div>
                {n > 1 && <div className="text-xs text-zinc-500">${(e.amount / n).toFixed(2)} each</div>}
              </div>
              <button onClick={()=>deleteExpense(e.id)}
                className="text-zinc-600 hover:text-zinc-400 opacity-0 group-hover:opacity-100 transition-opacity text-sm ml-1">✕</button>
            </div>
          )
        })}
      </div>
    </main>
  )
}
