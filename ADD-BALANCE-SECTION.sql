-- Balance section (Current Bill Value + Old Balance = Total Balance)
-- Optional per invoice / note keeping entry. When show_balance is TRUE the
-- three values are printed at the end of the generated PDF.
--
-- Run this in your Supabase SQL Editor.

BEGIN;

ALTER TABLE customer_invoices
  ADD COLUMN IF NOT EXISTS show_balance BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS balance_current_bill NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS balance_old NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS balance_total NUMERIC(14,2);

ALTER TABLE note_keeping_invoices
  ADD COLUMN IF NOT EXISTS show_balance BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS balance_current_bill NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS balance_old NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS balance_total NUMERIC(14,2);

COMMIT;

-- Make PostgREST pick up the new columns immediately
NOTIFY pgrst, 'reload schema';
