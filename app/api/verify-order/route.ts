import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase, getCashfreeConfig } from '../_lib/services';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function cashfreeGet(url: string, appId: string, secretKey: string) {
  return fetch(url, {
    headers: {
      'x-api-version': '2023-08-01',
      'x-client-id': appId,
      'x-client-secret': secretKey,
    },
    cache: 'no-store',
  });
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  if (
    !isRecord(body) ||
    typeof body.orderId !== 'string' ||
    !/^cf_\d+_[0-9a-f]{8}$/.test(body.orderId)
  ) {
    return NextResponse.json({ error: 'Invalid order ID' }, { status: 400 });
  }

  const supabase = getAdminSupabase();
  const cashfree = getCashfreeConfig();
  if (!supabase) {
    return NextResponse.json({ error: 'Supabase is not configured' }, { status: 503 });
  }
  if (!cashfree) {
    return NextResponse.json({ error: 'Cashfree is not configured correctly' }, { status: 503 });
  }

  const { data: support, error: lookupError } = await supabase
    .from('supports')
    .select('order_id, amount, currency, status')
    .eq('order_id', body.orderId)
    .maybeSingle();

  if (lookupError) {
    console.error('Supabase order lookup error:', lookupError);
    return NextResponse.json({ error: 'Could not verify the payment' }, { status: 500 });
  }
  if (!support) {
    return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  }
  if (support.status === 'PAID') {
    return NextResponse.json({ confirmed: true });
  }

  let orderResponse: Response;
  try {
    orderResponse = await cashfreeGet(
      `${cashfree.apiUrl}/orders/${encodeURIComponent(body.orderId)}`,
      cashfree.appId,
      cashfree.secretKey
    );
  } catch (error) {
    console.error('Cashfree order verification request failed:', error);
    return NextResponse.json({ error: 'Could not reach Cashfree to verify the payment' }, { status: 502 });
  }

  let order: unknown;
  try {
    order = await orderResponse.json();
  } catch {
    return NextResponse.json({ error: 'Cashfree returned an invalid order response' }, { status: 502 });
  }
  if (!orderResponse.ok) {
    console.error('Cashfree order verification failed with status:', orderResponse.status);
    return NextResponse.json({ error: 'Could not verify the payment with Cashfree' }, { status: 502 });
  }
  if (!isRecord(order)) {
    return NextResponse.json({ error: 'Cashfree returned an invalid order response' }, { status: 502 });
  }
  if (
    order.order_id !== support.order_id ||
    order.order_currency !== support.currency ||
    Number(order.order_amount) !== Number(support.amount)
  ) {
    console.error('Cashfree order details did not match the stored support order');
    return NextResponse.json({ error: 'Payment details did not match the order' }, { status: 409 });
  }
  if (order.order_status !== 'PAID') {
    return NextResponse.json({ confirmed: false });
  }

  let paymentsResponse: Response;
  try {
    paymentsResponse = await cashfreeGet(
      `${cashfree.apiUrl}/orders/${encodeURIComponent(body.orderId)}/payments`,
      cashfree.appId,
      cashfree.secretKey
    );
  } catch (error) {
    console.error('Cashfree payment lookup failed:', error);
    return NextResponse.json({ error: 'Could not retrieve the successful payment' }, { status: 502 });
  }

  let payments: unknown;
  try {
    payments = await paymentsResponse.json();
  } catch {
    return NextResponse.json({ error: 'Cashfree returned invalid payment details' }, { status: 502 });
  }
  if (!paymentsResponse.ok || !Array.isArray(payments)) {
    console.error('Cashfree payment lookup returned an invalid response:', paymentsResponse.status);
    return NextResponse.json({ error: 'Could not retrieve the successful payment' }, { status: 502 });
  }

  const successfulPayment = payments.find((payment) => {
    if (!isRecord(payment)) return false;
    const method = payment.payment_method;
    const status = payment.payment_status ??
      (isRecord(method) ? method.payment_status : undefined);
    return status === 'SUCCESS';
  });

  if (!isRecord(successfulPayment)) {
    return NextResponse.json({ confirmed: false });
  }

  const paymentMethod = successfulPayment.payment_method;
  const paymentStatus = successfulPayment.payment_status ??
    (isRecord(paymentMethod) ? paymentMethod.payment_status : undefined);
  const paymentId = successfulPayment.cf_payment_id;
  const amount = successfulPayment.payment_amount ?? successfulPayment.order_amount;
  const currency = successfulPayment.payment_currency ?? successfulPayment.order_currency;

  if (
    typeof paymentId !== 'string' && typeof paymentId !== 'number' ||
    paymentStatus !== 'SUCCESS' ||
    successfulPayment.order_id !== support.order_id ||
    Number(amount) !== Number(support.amount) ||
    currency !== support.currency
  ) {
    console.error('Cashfree payment details did not match the stored support order');
    return NextResponse.json({ error: 'Payment details did not match the order' }, { status: 409 });
  }

  const { error: updateError } = await supabase.rpc('record_support_payment_attempt', {
    p_order_id: support.order_id,
    p_cf_payment_id: String(paymentId),
    p_payment_status: 'SUCCESS',
    p_payment_amount: Number(amount),
    p_payment_currency: currency,
    p_payment_message:
      typeof successfulPayment.payment_message === 'string'
        ? successfulPayment.payment_message
        : 'Payment confirmed by order verification',
    p_event_type: 'ORDER_STATUS_VERIFICATION',
  });

  if (updateError) {
    console.error('Supabase payment confirmation update error:', updateError);
    return NextResponse.json({ error: 'Payment succeeded, but supporter details could not be updated' }, { status: 500 });
  }

  return NextResponse.json({ confirmed: true });
}
