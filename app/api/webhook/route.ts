import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getAdminSupabase, getCashfreeConfig } from '../_lib/services';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function verifyCashfreeSignature(
  timestamp: string,
  rawBody: string,
  receivedSignature: string,
  secretKey: string
): boolean {
  const expectedSignature = crypto
    .createHmac('sha256', secretKey)
    .update(timestamp + rawBody)
    .digest('base64');
  const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
  const receivedBuffer = Buffer.from(receivedSignature, 'utf8');

  return (
    expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
  );
}

export async function POST(req: NextRequest) {
  const cashfree = getCashfreeConfig();
  const supabase = getAdminSupabase();

  if (!cashfree) {
    return NextResponse.json({ error: 'Cashfree is not configured correctly' }, { status: 503 });
  }
  if (!supabase) {
    return NextResponse.json({ error: 'Supabase is not configured' }, { status: 503 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get('x-webhook-signature') ?? '';
  const timestamp = req.headers.get('x-webhook-timestamp') ?? '';

  if (!signature || !timestamp) {
    return NextResponse.json({ error: 'Missing webhook headers' }, { status: 400 });
  }
  if (!verifyCashfreeSignature(timestamp, rawBody, signature, cashfree.secretKey)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid webhook JSON' }, { status: 400 });
  }

  if (!isRecord(payload) || typeof payload.type !== 'string') {
    return NextResponse.json({ error: 'Invalid webhook payload' }, { status: 400 });
  }
  if (payload.type !== 'PAYMENT_SUCCESS_WEBHOOK' && payload.type !== 'PAYMENT_FAILED_WEBHOOK') {
    return NextResponse.json({ received: true }, { status: 200 });
  }

  const data = payload.data;
  const order = isRecord(data) ? data.order : undefined;
  const payment = isRecord(data) ? data.payment : undefined;
  const paymentId =
    isRecord(payment) &&
    (typeof payment.cf_payment_id === 'string' || typeof payment.cf_payment_id === 'number')
      ? String(payment.cf_payment_id)
      : null;

  if (
    !isRecord(order) ||
    typeof order.order_id !== 'string' ||
    !isRecord(payment) ||
    !paymentId ||
    typeof payment.payment_status !== 'string' ||
    typeof payment.payment_amount !== 'number' ||
    !Number.isFinite(payment.payment_amount) ||
    typeof payment.payment_currency !== 'string'
  ) {
    return NextResponse.json({ error: 'Invalid payment event data' }, { status: 400 });
  }

  const { error } = await supabase.rpc('record_support_payment_attempt', {
    p_order_id: order.order_id,
    p_cf_payment_id: paymentId,
    p_payment_status: payment.payment_status,
    p_payment_amount: payment.payment_amount,
    p_payment_currency: payment.payment_currency,
    p_payment_message:
      typeof payment.payment_message === 'string' ? payment.payment_message : null,
    p_event_type: payload.type,
  });

  if (error) {
    console.error('Could not record Cashfree payment event:', error);
    return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
  }

  return NextResponse.json({ received: true }, { status: 200 });
}
