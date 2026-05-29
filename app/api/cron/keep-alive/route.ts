import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'

// Hit at request time on every invocation — never prerender or cache.
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  // When CRON_SECRET is set, Vercel sends it as a Bearer token on cron invocations.
  // Reject anything that doesn't match so the endpoint isn't publicly abusable.
  const secret = process.env.CRON_SECRET
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new NextResponse('Unauthorized', { status: 401 })
  }

  // Lightweight HEAD count against the public table — enough activity to stop
  // Supabase from pausing the project for inactivity.
  const { count, error } = await supabase
    .from('expenses')
    .select('*', { count: 'exact', head: true })

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true, count, ranAt: new Date().toISOString() })
}
