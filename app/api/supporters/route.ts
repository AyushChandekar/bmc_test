import { NextResponse } from 'next/server';
import { getAdminSupabase } from '../_lib/services';

export async function GET() {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json({ error: 'Supporter feed is not configured' }, { status: 503 });
  }

  const { data, error } = await supabase
    .from('supports')
    .select('id, supporter_name, message, is_private, coffees_count, paid_at')
    .eq('status', 'PAID')
    .order('paid_at', { ascending: false })
    .limit(50);

  if (error) {
    console.error('Supabase supporters query error:', error);
    return NextResponse.json({ error: 'Failed to load supporters' }, { status: 500 });
  }

  const supporters = data.map(({ is_private, ...supporter }) => ({
    ...supporter,
    supporter_name: is_private ? 'Anonymous' : supporter.supporter_name,
  }));

  return NextResponse.json({ supporters });
}