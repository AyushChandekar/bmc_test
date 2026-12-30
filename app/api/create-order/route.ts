import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { COFFEE_PRICE_INR, MAX_COFFEE_QUANTITY } from '../../support-config';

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

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (
      !supabaseUrl ||
      !serviceRoleKey ||
      supabaseUrl.includes('your-project') ||
      serviceRoleKey.includes('your_supabase')
    ) {
      return NextResponse.json({ error: 'Supabase is not configured' }, { status: 503 });
    }

    const appId = process.env.CASHFREE_APP_ID;
    const secretKey = process.env.CASHFREE_SECRET_KEY;
    if (!appId || !secretKey) {
      return NextResponse.json({ error: 'Cashfree is not configured' }, { status: 503 });
    }

    const siteUrl = getConfiguredSiteUrl();
    if (!siteUrl) {
      return NextResponse.json({ error: 'Site URL is not configured' }, { status: 503 });
    }

    const cashfreeEnv = process.env.CASHFREE_ENV || 'sandbox';
    if (cashfreeEnv !== 'sandbox' && cashfreeEnv !== 'production') {
      return NextResponse.json({ error: 'Invalid Cashfree environment setting' }, { status: 503 });
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const amount = qty * COFFEE_PRICE_INR;
    const orderId = `cf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const isProd = cashfreeEnv === 'production';
    const baseUrl = isProd
      ? 'https://api.cashfree.com/pg/orders'
      : 'https://sandbox.cashfree.com/pg/orders';

    // 1. Insert PENDING record into Supabase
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

    // 2. Create Order in Cashfree
    const response = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': '2023-08-01',
        'x-client-id': appId,
        'x-client-secret': secretKey,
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

    const data: unknown = await response.json();

    if (!response.ok) {
      console.error('Cashfree API error:', data);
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
      return NextResponse.json(
        { error: 'Cashfree returned an invalid order response' },
        { status: 502 }
      );
    }

    return NextResponse.json({
      orderId,
      paymentSessionId: data.payment_session_id,
      environment: isProd ? 'production' : 'sandbox',
    });
  } catch (err) {
    console.error('Create order error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}