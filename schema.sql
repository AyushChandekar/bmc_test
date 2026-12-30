CREATE TABLE IF NOT EXISTS public.supports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL UNIQUE,
  supporter_name TEXT NOT NULL DEFAULT 'Anonymous',
  message TEXT,
  is_private BOOLEAN NOT NULL DEFAULT false,
  coffees_count INTEGER NOT NULL,
  amount NUMERIC(10, 2) NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'PENDING',
  cashfree_payment_id TEXT,
  cashfree_order_created_at TIMESTAMPTZ,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ,
  CONSTRAINT supports_quantity_range CHECK (coffees_count BETWEEN 1 AND 100),
  CONSTRAINT supports_amount_positive CHECK (amount > 0),
  CONSTRAINT supports_currency_inr CHECK (currency = 'INR'),
  CONSTRAINT supports_status_valid CHECK (status IN ('PENDING', 'PAID', 'FAILED'))
);

ALTER TABLE public.supports
  ADD COLUMN IF NOT EXISTS cashfree_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS cashfree_order_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

ALTER TABLE public.supports
  DROP CONSTRAINT IF EXISTS supports_status_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.supports'::regclass
      AND conname = 'supports_quantity_range'
  ) THEN
    ALTER TABLE public.supports
      ADD CONSTRAINT supports_quantity_range CHECK (coffees_count BETWEEN 1 AND 100) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.supports'::regclass
      AND conname = 'supports_amount_positive'
  ) THEN
    ALTER TABLE public.supports
      ADD CONSTRAINT supports_amount_positive CHECK (amount > 0) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.supports'::regclass
      AND conname = 'supports_currency_inr'
  ) THEN
    ALTER TABLE public.supports
      ADD CONSTRAINT supports_currency_inr CHECK (currency = 'INR') NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.supports'::regclass
      AND conname = 'supports_status_valid'
  ) THEN
    ALTER TABLE public.supports
      ADD CONSTRAINT supports_status_valid
      CHECK (status IN ('PENDING', 'PAID', 'FAILED')) NOT VALID;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.support_payment_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  support_id UUID NOT NULL REFERENCES public.supports(id) ON DELETE CASCADE,
  cf_payment_id TEXT NOT NULL UNIQUE,
  payment_status TEXT NOT NULL CHECK (
    payment_status IN (
      'SUCCESS',
      'FAILED',
      'USER_DROPPED',
      'NOT_ATTEMPTED',
      'PENDING',
      'VOID',
      'CANCELLED'
    )
  ),
  payment_amount NUMERIC(10, 2) NOT NULL CHECK (payment_amount >= 0),
  payment_currency TEXT NOT NULL,
  payment_message TEXT,
  event_type TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supports_paid_feed
  ON public.supports (paid_at DESC)
  WHERE status = 'PAID';

CREATE UNIQUE INDEX IF NOT EXISTS idx_supports_cashfree_payment_id
  ON public.supports (cashfree_payment_id)
  WHERE cashfree_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_payment_attempts_support
  ON public.support_payment_attempts (support_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.set_support_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS supports_set_updated_at ON public.supports;
CREATE TRIGGER supports_set_updated_at
  BEFORE UPDATE ON public.supports
  FOR EACH ROW
  EXECUTE FUNCTION public.set_support_updated_at();

DROP TRIGGER IF EXISTS support_payment_attempts_set_updated_at
  ON public.support_payment_attempts;
CREATE TRIGGER support_payment_attempts_set_updated_at
  BEFORE UPDATE ON public.support_payment_attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_support_updated_at();

CREATE OR REPLACE FUNCTION public.record_support_payment_attempt(
  p_order_id TEXT,
  p_cf_payment_id TEXT,
  p_payment_status TEXT,
  p_payment_amount NUMERIC,
  p_payment_currency TEXT,
  p_payment_message TEXT,
  p_event_type TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_support public.supports%ROWTYPE;
  v_rows INTEGER;
BEGIN
  IF p_cf_payment_id IS NULL OR length(trim(p_cf_payment_id)) = 0 THEN
    RAISE EXCEPTION 'Cashfree payment ID is required';
  END IF;

  SELECT * INTO v_support
  FROM public.supports
  WHERE order_id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support order not found';
  END IF;

  IF p_payment_amount IS DISTINCT FROM v_support.amount
    OR p_payment_currency IS DISTINCT FROM v_support.currency THEN
    RAISE EXCEPTION 'Cashfree payment does not match support order';
  END IF;

  INSERT INTO public.support_payment_attempts (
    support_id,
    cf_payment_id,
    payment_status,
    payment_amount,
    payment_currency,
    payment_message,
    event_type
  )
  VALUES (
    v_support.id,
    p_cf_payment_id,
    p_payment_status,
    p_payment_amount,
    p_payment_currency,
    p_payment_message,
    p_event_type
  )
  ON CONFLICT (cf_payment_id) DO UPDATE SET
    payment_status = EXCLUDED.payment_status,
    payment_amount = EXCLUDED.payment_amount,
    payment_currency = EXCLUDED.payment_currency,
    payment_message = EXCLUDED.payment_message,
    event_type = EXCLUDED.event_type
  WHERE support_payment_attempts.support_id = EXCLUDED.support_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Cashfree payment ID belongs to another support order';
  END IF;

  IF p_payment_status = 'SUCCESS' THEN
    UPDATE public.supports
    SET
      status = 'PAID',
      cashfree_payment_id = COALESCE(cashfree_payment_id, p_cf_payment_id),
      paid_at = COALESCE(paid_at, NOW()),
      failure_reason = NULL
    WHERE id = v_support.id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.record_support_payment_attempt(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_support_payment_attempt(
  TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT
) TO service_role;

ALTER TABLE public.supports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_payment_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read of paid non-private supports"
  ON public.supports;
