import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey || url.includes('your-project') || serviceRoleKey.includes('your_supabase')) {
    return NextResponse.json({ error: 'Supporter feed is not configured' }, { status: 503 });
  }

  const supabase = createClient(url, serviceRoleKey);
  const { data, error } = await supabase
    .from('supports')
    .select('id, supporter_name, message, coffees_count, amount, paid_at')
    .eq('status', 'PAID')
    .eq('is_private', false)
    .order('paid_at', { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ error: 'Failed to load supporters' }, { status: 500 });
  }

  return NextResponse.json({ supporters: data });
}