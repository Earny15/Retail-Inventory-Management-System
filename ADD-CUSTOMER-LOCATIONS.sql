-- Customer Ship-To Locations
-- A customer is the Bill To party. Each customer can now have any number of
-- sub-locations (sites, branches, warehouses) that act as Ship To addresses
-- on invoices, note keeping entries and sales quotations.
--
-- Run this in your Supabase SQL Editor BEFORE deploying the app version that
-- uses it. Safe to re-run (also if you ran an earlier version of this file):
-- every statement is idempotent.
--
-- Existing customers, invoices, note keeping and quotations are not changed.
-- Each customer gains a "Main Address" location (section 4); documents that
-- ship to it, or to no location, print exactly as before (customer's
-- shipping address, else billing).

BEGIN;

-- 1) Locations under a customer
CREATE TABLE IF NOT EXISTS customer_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  location_name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  address_line1 TEXT NOT NULL,
  address_line2 TEXT,
  city VARCHAR(100),
  state VARCHAR(100),
  pincode VARCHAR(10),
  gstin VARCHAR(20),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customer_locations_customer
  ON customer_locations (customer_id);

-- 2) RLS: same authenticated-only model as the rest of the app
ALTER TABLE customer_locations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated users can manage customer_locations"
  ON customer_locations;
CREATE POLICY "Authenticated users can manage customer_locations"
  ON customer_locations FOR ALL USING (auth.role() = 'authenticated');

-- 3) Ship-to location on each document type. NULL = no sub-location chosen
--    (ship to the customer's own address, i.e. the old behaviour).
ALTER TABLE customer_invoices
  ADD COLUMN IF NOT EXISTS ship_to_location_id UUID
  REFERENCES customer_locations(id) ON DELETE SET NULL;

ALTER TABLE note_keeping_invoices
  ADD COLUMN IF NOT EXISTS ship_to_location_id UUID
  REFERENCES customer_locations(id) ON DELETE SET NULL;

ALTER TABLE sales_quotations
  ADD COLUMN IF NOT EXISTS ship_to_location_id UUID
  REFERENCES customer_locations(id) ON DELETE SET NULL;

-- 4) Default location: every customer gets one "Main Address" location that
--    mirrors the customer's own address, so it can be picked as Ship To
--    without re-typing it. It is kept in sync automatically:
--      * created when a customer is created
--      * updated when the customer's address / contact / phone changes
--      * backfilled below for every existing customer
--    It mirrors the address documents already ship to: the customer's
--    shipping address if one is filled in, otherwise the billing address.
--    GSTIN is left empty so it always follows the customer's GSTIN.
ALTER TABLE customer_locations
  ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_locations_one_default
  ON customer_locations (customer_id) WHERE is_default;

CREATE OR REPLACE FUNCTION upsert_default_customer_location(c customers)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  use_shipping BOOLEAN := COALESCE(c.shipping_address_line1, '') <> ''
                       OR COALESCE(c.shipping_city, '') <> '';
BEGIN
  UPDATE customer_locations SET
    contact_person = c.contact_person,
    phone          = c.phone,
    address_line1  = COALESCE(CASE WHEN use_shipping THEN c.shipping_address_line1 ELSE c.billing_address_line1 END, ''),
    address_line2  = CASE WHEN use_shipping THEN c.shipping_address_line2 ELSE c.billing_address_line2 END,
    city           = CASE WHEN use_shipping THEN c.shipping_city ELSE c.billing_city END,
    state          = CASE WHEN use_shipping THEN c.shipping_state ELSE c.billing_state END,
    pincode        = CASE WHEN use_shipping THEN c.shipping_pincode ELSE c.billing_pincode END,
    is_active      = TRUE,
    updated_at     = NOW()
  WHERE customer_id = c.id AND is_default;

  IF NOT FOUND THEN
    INSERT INTO customer_locations (
      customer_id, location_name, contact_person, phone,
      address_line1, address_line2, city, state, pincode,
      is_default, is_active, created_by
    ) VALUES (
      c.id, 'Main Address', c.contact_person, c.phone,
      COALESCE(CASE WHEN use_shipping THEN c.shipping_address_line1 ELSE c.billing_address_line1 END, ''),
      CASE WHEN use_shipping THEN c.shipping_address_line2 ELSE c.billing_address_line2 END,
      CASE WHEN use_shipping THEN c.shipping_city ELSE c.billing_city END,
      CASE WHEN use_shipping THEN c.shipping_state ELSE c.billing_state END,
      CASE WHEN use_shipping THEN c.shipping_pincode ELSE c.billing_pincode END,
      TRUE, TRUE, c.created_by
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION customers_sync_default_location()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM upsert_default_customer_location(NEW);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customers_default_location_ins ON customers;
CREATE TRIGGER customers_default_location_ins
  AFTER INSERT ON customers
  FOR EACH ROW
  EXECUTE FUNCTION customers_sync_default_location();

DROP TRIGGER IF EXISTS customers_default_location_upd ON customers;
CREATE TRIGGER customers_default_location_upd
  AFTER UPDATE ON customers
  FOR EACH ROW
  WHEN ((OLD.billing_address_line1, OLD.billing_address_line2, OLD.billing_city, OLD.billing_state, OLD.billing_pincode,
         OLD.shipping_address_line1, OLD.shipping_address_line2, OLD.shipping_city, OLD.shipping_state, OLD.shipping_pincode,
         OLD.contact_person, OLD.phone)
        IS DISTINCT FROM
        (NEW.billing_address_line1, NEW.billing_address_line2, NEW.billing_city, NEW.billing_state, NEW.billing_pincode,
         NEW.shipping_address_line1, NEW.shipping_address_line2, NEW.shipping_city, NEW.shipping_state, NEW.shipping_pincode,
         NEW.contact_person, NEW.phone))
  EXECUTE FUNCTION customers_sync_default_location();

-- Backfill: a Main Address location for every existing customer that lacks one
SELECT upsert_default_customer_location(c)
FROM customers c
WHERE NOT EXISTS (
  SELECT 1 FROM customer_locations l WHERE l.customer_id = c.id AND l.is_default
);

COMMIT;

-- Make PostgREST pick up the new table and columns immediately
NOTIFY pgrst, 'reload schema';

-- Rollback (only if you need to undo; documents lose their ship-to link):
--   DROP TRIGGER IF EXISTS customers_default_location_ins ON customers;
--   DROP TRIGGER IF EXISTS customers_default_location_upd ON customers;
--   DROP FUNCTION IF EXISTS customers_sync_default_location();
--   DROP FUNCTION IF EXISTS upsert_default_customer_location(customers);
--   ALTER TABLE customer_invoices     DROP COLUMN IF EXISTS ship_to_location_id;
--   ALTER TABLE note_keeping_invoices DROP COLUMN IF EXISTS ship_to_location_id;
--   ALTER TABLE sales_quotations      DROP COLUMN IF EXISTS ship_to_location_id;
--   DROP TABLE IF EXISTS customer_locations;
