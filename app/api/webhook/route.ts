import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey || url.includes('your-project') || serviceRoleKey.includes('your_supabase')) {
    throw new Error('Supabase is not configured');
  }

  return createClient(url, serviceRoleKey);
}

function verifyCashfreeSignature(
  timestamp: string,
  rawBody: string,
  receivedSignature: string,
  secretKey: string
): boolean {
  const signedPayload = timestamp + rawBody;
  const expectedSignature = crypto
    .createHmac('sha256', secretKey)
    .update(signedPayload)
    .digest('base64');

  const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
  const receivedBuffer = Buffer.from(receivedSignature, 'utf8');

  if (expectedBuffer.length !== receivedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

export async function POST(req: NextRequest) {
  try {
    const secretKey = process.env.CASHFREE_SECRET_KEY;
    if (!secretKey) {
      return NextResponse.json({ error: 'Cashfree is not configured' }, { status: 503 });
    }

    const supabase = getSupabase();

    // 1. Read exact raw body text before JSON parsing
    const rawBody = await req.text();
    const signature = req.headers.get('x-webhook-signature') ?? '';
    const timestamp = req.headers.get('x-webhook-timestamp') ?? '';

    if (!signature || !timestamp) {
      return NextResponse.json({ error: 'Missing webhook headers' }, { status: 400 });
    }

    // 2. Verify HMAC-SHA256 signature
    const isValid = verifyCashfreeSignature(
      timestamp,
      rawBody,
      signature,
      secretKey
    );

    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    // 3. Parse event and update Supabase
    const payload = JSON.parse(rawBody);
    const eventType = payload.type;
    const orderId = payload?.data?.order?.order_id;
    const cfPaymentId = payload?.data?.payment?.cf_payment_id?.toString();

    if (!orderId) {
      return NextResponse.json({ status: 'ignored' }, { status: 200 });
    }

    if (eventType === 'PAYMENT_SUCCESS_WEBHOOK') {
      const { error } = await supabase
        .from('supports')
        .update({
          status: 'PAID',
          cashfree_payment_id: cfPaymentId ?? null,
          paid_at: new Date().toISOString(),
        })
        .eq('order_id', orderId);

      if (error) {
        console.error('Supabase update error:', error);
        return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
      }
    } else if (eventType === 'PAYMENT_FAILED_WEBHOOK') {
      await supabase
        .from('supports')
        .update({ status: 'FAILED' })
        .eq('order_id', orderId)
        .eq('status', 'PENDING');
    }

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (err) {
    console.error('Webhook processing error:', err);
    return NextResponse.json({ error: 'Webhook handler error' }, { status: 500 });
  }
}