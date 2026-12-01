ALTER TABLE public.orders
ADD COLUMN IF NOT EXISTS agent_fee bigint;
