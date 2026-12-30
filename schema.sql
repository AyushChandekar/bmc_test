-- Create the supports table
CREATE TABLE public.supports (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  order_id TEXT UNIQUE NOT NULL,
  supporter_name TEXT NOT NULL DEFAULT 'Anonymous',
  message TEXT,
  is_private BOOLEAN NOT NULL DEFAULT false,
  coffees_count INTEGER NOT NULL CHECK (coffees_count > 0),
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'FAILED')),
  cashfree_payment_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

-- Index for fast public feed queries
CREATE INDEX idx_supports_public_feed
  ON public.supports (created_at DESC)
  WHERE status = 'PAID' AND is_private = false;

-- Enable Row Level Security (RLS)
ALTER TABLE public.supports ENABLE ROW LEVEL SECURITY;

-- Public read policy: anyone can view PAID, non-private supports
CREATE POLICY "Allow public read of paid non-private supports"
  ON public.supports
  FOR SELECT
  USING (status = 'PAID' AND is_private = false);