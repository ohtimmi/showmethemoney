'use client'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const EMO = { food:'🍽', transport:'🚗', lodging:'🏠', activity:'🏄', other:'📦' }
const LBL = { food:'Food & drinks', transport:'Transport', lodging:'Lodging', activity:'Activities', other:'Other' }

export default function Home() {
  const [expenses, setExpenses] = useState([])
  const [desc, setDesc] = useState('')
  const [amount, setAmount] = useState('')
  const [paidBy, setPaidBy] = useState('Timmy')
  const [category, setCategory] = useState('food')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => { fetchExpenses() }, [])

  async function fetchExpenses() {
    setLoading(true)
    const { data } = await supabase
      .from('expenses')
      .select('*')
      .order('created_at', { ascending: false })
    setExpenses(data || [])
    setLoading(false)
  }

  async function addExpense() {
    if (!desc.trim() || !amount || isNaN(amount) || +amount <= 0) return
    setSaving(true)
    await supabase.from('expenses').insert({
      description: desc.trim(),
      amount: parseFloat(amount),
      paid_by: paidBy,
      category,
    })
    setDesc(''); setAmount('')
    await fetchExpenses()
    setSaving(false)
  }

  async function deleteExpense(id) {
    await supabase.from('expenses').delete().eq('id', id)
    setExpenses(prev => prev.filter(e => e.id !== id))
  }

  const timmyTotal = expenses.filter(e => e.paid_by === 'Timmy').reduce((s, e) => s + +e.amount, 0)
  const haoTotal   = expenses.filter(e => e.paid_by === 'Hao').reduce((s, e) => s + +e.amount, 0)
  const total      = timmyTotal + haoTotal
  const diff       = timmyTotal - total / 2

  return (
    <main className="min-h-screen bg-zinc-950 py-10 px-4">
      <div className="max-w-lg mx-auto">
        <h1 className="text-xl font-medium mb-1 text-zinc-100">Puerto Rico trip</h1>
        <p className="text-sm text-zinc-500 mb-6">Timmy & Hao · splitting evenly</p>
        <div className="grid grid-cols-3 gap-2 mb-6">
          {[['Total spent', `$${total.toFixed(2)}`], ['Timmy paid', `$${timmyTotal.toFixed(2)}`], ['Hao paid', `$${haoTotal.toFixed(2)}`]].map(([l, v]) => (
            <div key={l} className="bg-zinc-900 rounded-lg p-3 border border-zinc-800">
              <div className="text-xs text-zinc-500 uppercase tracking-wide mb-1">{l}</div>
              <div className="text-lg font-medium text-zinc-100">{v}</div>
            </div>
          ))}
        </div>
        {total > 0 && (
          <div className="rounded-lg px-4 py-3 mb-6 text-sm bg-emerald-950 border border-emerald-800 text-emerald-300">
            {Math.abs(diff) < 0.01
              ? "All settled up — you're even!"
              : diff > 0
              ? <><strong>Hao owes Timmy ${Math.abs(diff).toFixed(2)}</strong> — Timmy has covered more so far.</>
              : <><strong>Timmy owes Hao ${Math.abs(diff).toFixed(2)}</strong> — Hao has covered more so far.</>}
          </div>
        )}
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 mb-6">
          <div className="text-xs font-medium text-zinc-500 uppercase tracking-wide mb-3">Add expense</div>
          <div className="grid grid-cols-2 gap-2 mb-2">
            <div>
              <label className="text-xs text-zinc-500 block mb-1">Description</label>
              <input value={desc} onChange={e=>setDesc(e.target.value)}
                placeholder="e.g. Dinner at La Factoría"
                className="w-full h-9 px-3 text-sm border border-zinc-700 rounded-lg bg-zinc-800 text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-zinc-500" />
            </div>
            <div>
              <label className="text-xs text-zinc-500 block mb-1">Amount ($)</label>
              <input type="number" value={amount} onChange={e=>setAmount(e.target.value)}
                placeholder="0.00" min="0" step="0.01"
                className="w-full h-9 px-3 text-sm border border-zinc-700 rounded-lg bg-zinc-800 text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-zinc-500" />
            </div>
            <div>
              <label className="text-xs text-zinc-500 block mb-1">Paid by</label>
              <select value={paidBy} onChange={e=>setPaidBy(e.target.value)}
                className="w-full h-9 px-3 text-sm border border-zinc-700 rounded-lg bg-zinc-800 text-zinc-100 focus:outline-none focus:border-zinc-500">
                <option>Timmy</option><option>Hao</option>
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
          <button onClick={addExpense} disabled={saving}
            className="w-full mt-2 h-9 text-sm font-medium border border-zinc-700 rounded-lg text-zinc-300 hover:bg-zinc-800 disabled:opacity-50 transition-colors">
            {saving ? 'Adding…' : 'Add expense'}
          </button>
        </div>
        <div className="text-xs text-zinc-500 uppercase tracking-wide mb-2">Expenses</div>
        {loading ? (
          <div className="text-center py-10 text-zinc-500 text-sm">Loading…</div>
        ) : expenses.length === 0 ? (
          <div className="text-center py-10 text-zinc-500 text-sm">No expenses yet — add your first one above</div>
        ) : expenses.map(e => (
          <div key={e.id} className="group bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 mb-2 flex items-center gap-3 hover:border-zinc-700 transition-colors">
            <div className="w-9 h-9 rounded-full flex items-center justify-center text-base bg-zinc-800 shrink-0">{EMO[e.category]}</div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-zinc-100 truncate">{e.description}</div>
              <div className="text-xs text-zinc-500 mt-0.5">{e.paid_by} paid · {LBL[e.category]}</div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-sm font-medium text-zinc-100">${(+e.amount).toFixed(2)}</div>
              <div className="text-xs text-zinc-500">${(e.amount/2).toFixed(2)} each</div>
            </div>
            <button onClick={()=>deleteExpense(e.id)}
              className="text-zinc-600 hover:text-zinc-400 opacity-0 group-hover:opacity-100 transition-opacity text-sm ml-1">✕</button>
          </div>
        ))}
      </div>
    </main>
  )
}
