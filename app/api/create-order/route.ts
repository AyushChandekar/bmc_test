import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { COFFEE_PRICE_INR, MAX_COFFEE_QUANTITY } from '../../support-config';
import { getAdminSupabase, getCashfreeConfig } from '../_lib/services';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getConfiguredSiteUrl(): string | null {
  const configuredUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!configuredUrl || configuredUrl.includes('yourdomain.com')) return null;

  try {
    const url = new URL(configuredUrl);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    if (!isRecord(body)) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const {
      supporterName = 'Anonymous',
      message = '',
      isPrivate = false,
      coffeesCount = 1,
      customerEmail,
      customerPhone,
    } = body;

    const qty = Math.floor(Number(coffeesCount));
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_COFFEE_QUANTITY) {
      return NextResponse.json(
        { error: `Please choose between 1 and ${MAX_COFFEE_QUANTITY} coffees` },
        { status: 400 }
      );
    }
    if (
      typeof supporterName !== 'string' ||
      supporterName.length > 80 ||
      typeof message !== 'string' ||
      message.length > 280 ||
      typeof isPrivate !== 'boolean'
    ) {
      return NextResponse.json({ error: 'Invalid supporter details' }, { status: 400 });
    }
    if (typeof customerEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      return NextResponse.json({ error: 'Enter a valid email address' }, { status: 400 });
    }
    if (typeof customerPhone !== 'string' || !/^\d{10}$/.test(customerPhone)) {
      return NextResponse.json({ error: 'Enter a valid 10-digit phone number' }, { status: 400 });
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      return NextResponse.json({ error: 'Supabase is not configured' }, { status: 503 });
    }

    const siteUrl = getConfiguredSiteUrl();
    if (!siteUrl) {
      return NextResponse.json({ error: 'Site URL is not configured' }, { status: 503 });
    }

    const cashfree = getCashfreeConfig();
    if (!cashfree) {
      return NextResponse.json({ error: 'Cashfree is not configured correctly' }, { status: 503 });
    }

    const amount = qty * COFFEE_PRICE_INR;
    const orderId = `cf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const { error: dbError } = await supabase.from('supports').insert({
      order_id: orderId,
      supporter_name: supporterName.trim() || 'Anonymous',
      message: message.trim() || null,
      is_private: isPrivate,
      coffees_count: qty,
      amount,
      currency: 'INR',
      status: 'PENDING',
    });

    if (dbError) {
      console.error('Supabase insert error:', dbError);
      return NextResponse.json({ error: 'Database error' }, { status: 500 });
    }

    let response: Response;
    try {
      response = await fetch(`${cashfree.apiUrl}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-version': '2023-08-01',
          'x-client-id': cashfree.appId,
          'x-client-secret': cashfree.secretKey,
        },
        body: JSON.stringify({
          order_id: orderId,
          order_amount: amount,
          order_currency: 'INR',
          customer_details: {
            customer_id: `cust_${crypto.randomBytes(6).toString('hex')}`,
            customer_name: supporterName.trim() || 'Anonymous',
            customer_email: customerEmail,
            customer_phone: customerPhone,
          },
          order_meta: {
            return_url: `${siteUrl}/?order_id={order_id}`,
            notify_url: `${siteUrl}/api/webhook`,
          },
          order_note: `${qty}x Coffee support`,
        }),
      });
    } catch (error) {
      console.error('Cashfree order request failed:', error);
      const { error: updateError } = await supabase
        .from('supports')
        .update({ status: 'FAILED', failure_reason: 'Could not reach Cashfree' })
        .eq('order_id', orderId)
        .eq('status', 'PENDING');

      if (updateError) {
        console.error('Could not mark failed order in Supabase:', updateError);
        return NextResponse.json({ error: 'Could not update order status' }, { status: 500 });
      }

      return NextResponse.json({ error: 'Could not reach Cashfree' }, { status: 502 });
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      console.error('Cashfree API error:', data);
      const { error: updateError } = await supabase
        .from('supports')
        .update({ status: 'FAILED', failure_reason: `Cashfree rejected order (${response.status})` })
        .eq('order_id', orderId)
        .eq('status', 'PENDING');

      if (updateError) {
        console.error('Could not mark failed order in Supabase:', updateError);
        return NextResponse.json({ error: 'Could not update order status' }, { status: 500 });
      }

      return NextResponse.json(
        {
          error:
            isRecord(data) && typeof data.message === 'string'
              ? data.message
              : 'Failed to create Cashfree order',
        },
        { status: response.status }
      );
    }

    if (!isRecord(data) || typeof data.payment_session_id !== 'string') {
      console.error('Cashfree returned an invalid order response:', data);
      const { error: updateError } = await supabase
        .from('supports')
        .update({ status: 'FAILED', failure_reason: 'Cashfree returned an invalid order response' })
        .eq('order_id', orderId)
        .eq('status', 'PENDING');

      if (updateError) {
        console.error('Could not mark failed order in Supabase:', updateError);
      }

      return NextResponse.json(
        { error: 'Cashfree returned an invalid order response' },
        { status: 502 }
      );
    }

    const { error: updateError } = await supabase
      .from('supports')
      .update({ cashfree_order_created_at: new Date().toISOString() })
      .eq('order_id', orderId);

    if (updateError) {
      console.error('Could not record Cashfree order creation in Supabase:', updateError);
      return NextResponse.json({ error: 'Could not save order status' }, { status: 500 });
    }

    return NextResponse.json({
      orderId,
      paymentSessionId: data.payment_session_id,
      environment: cashfree.environment,
    });
  } catch (err) {
    console.error('Create order error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}