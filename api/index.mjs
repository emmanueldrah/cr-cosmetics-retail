import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { neon } from '@neondatabase/serverless'

const scrypt = promisify(scryptCallback)
const SESSION_TTL_SECONDS = 60 * 60 * 12
const MAX_BODY_BYTES = 4_000_000
const STATE_VERSION = 4
const MAX_SALE_LINES = 500
const MAX_LINE_QUANTITY = 1_000_000
const MAX_MONEY = 9_999_999_999.99
const PUBLIC_PROFILE_KEYS = new Set(['avatar', 'avatarTone', 'jobTitle', 'phone', 'bio', 'defaultRoute', 'compactSidebar', 'notifyLowStock', 'notifySales'])
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const AVATAR_DATA_URL = /^data:image\/(?:jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/]+=*$/
const AVATAR_MAX_LENGTH = 900_000
const ADMIN_ROLES = new Set(['Owner', 'Super Admin', 'Administrator'])
const MANAGER_ROLES = new Set(['Owner', 'Super Admin', 'Administrator', 'Manager'])
const ROLES = new Set(['Owner', 'Super Admin', 'Administrator', 'Manager', 'Cashier', 'Beauty Consultant', 'Inventory Staff', 'Accountant'])
const FINANCIAL_ROLES = new Set([...MANAGER_ROLES, 'Accountant'])
const POS_ROLES = new Set([...MANAGER_ROLES, 'Cashier', 'Beauty Consultant'])
const STATE_ARRAY_FIELDS = ['cart', 'heldSales', 'products', 'customers', 'sales', 'purchaseOrders', 'suppliers', 'inventoryMovements', 'syncQueue', 'staff', 'auditLogs', 'notifications', 'shifts', 'promoCodes']
const FULL_STATE_FIELDS = new Set(STATE_ARRAY_FIELDS)
const STATE_READ_FIELDS = {
  Manager: new Set(STATE_ARRAY_FIELDS.filter((field) => field !== 'staff' && field !== 'auditLogs')),
  Cashier: new Set(['cart', 'heldSales', 'products']),
  'Beauty Consultant': new Set(['cart', 'heldSales', 'products', 'customers']),
  'Inventory Staff': new Set(['products', 'purchaseOrders', 'suppliers', 'inventoryMovements']),
  Accountant: new Set(['products', 'customers', 'sales', 'purchaseOrders', 'suppliers']),
}
const STATE_WRITE_FIELDS = {
  Manager: new Set(['cart', 'heldSales', 'products', 'customers', 'purchaseOrders', 'suppliers', 'inventoryMovements', 'notifications', 'shifts', 'promoCodes']),
  Cashier: new Set(['cart', 'heldSales']),
  'Beauty Consultant': new Set(['cart', 'heldSales', 'customers']),
  'Inventory Staff': new Set(['products', 'purchaseOrders', 'suppliers', 'inventoryMovements']),
  Accountant: new Set(),
}
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DUMMY_PASSWORD_HASH = `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`
let sqlClient
let schemaReady

function send(response, status, body, headers = {}) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-content-type-options', 'nosniff')
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value)
  response.end(JSON.stringify(body))
}

function database() {
  if (sqlClient) return sqlClient
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not configured.')
  sqlClient = neon(connectionString)
  return sqlClient
}

async function migrate(sql) {
  await sql.transaction([
    // Serialize cold-start DDL across serverless instances.
    sql`SELECT pg_advisory_xact_lock(hashtext('cr_retail_schema_migration'))`,
    sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`,
    sql`CREATE TABLE IF NOT EXISTS retail_organizations (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_users (
      id UUID PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`ALTER TABLE retail_users ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES retail_organizations(id)`,
    sql`ALTER TABLE retail_users ADD COLUMN IF NOT EXISTS profile JSONB NOT NULL DEFAULT '{}'::jsonb`,
    sql`ALTER TABLE retail_users ADD COLUMN IF NOT EXISTS pin_hash TEXT`,
    sql`ALTER TABLE retail_users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`,
    sql`CREATE TABLE IF NOT EXISTS retail_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES retail_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_password_reset_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES retail_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_password_reset_user_idx ON retail_password_reset_tokens (user_id, expires_at)`,
    sql`CREATE TABLE IF NOT EXISTS retail_state (
      singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
      revision BIGINT NOT NULL DEFAULT 0,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_by UUID REFERENCES retail_users(id)
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_workspace_state (
      organization_id UUID PRIMARY KEY REFERENCES retail_organizations(id) ON DELETE CASCADE,
      revision BIGINT NOT NULL DEFAULT 0,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_by UUID REFERENCES retail_users(id)
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_sessions_expiry_idx ON retail_sessions (expires_at)`,
    sql`CREATE TABLE IF NOT EXISTS retail_rate_limits (
      bucket TEXT PRIMARY KEY,
      window_started_at TIMESTAMPTZ NOT NULL,
      request_count INTEGER NOT NULL CHECK (request_count > 0)
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_variants (
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      brand TEXT NOT NULL DEFAULT '',
      variant_name TEXT NOT NULL,
      sku TEXT NOT NULL DEFAULT '',
      barcode TEXT NOT NULL DEFAULT '',
      retail_price NUMERIC(12,2) NOT NULL CHECK (retail_price >= 0),
      active BOOLEAN NOT NULL DEFAULT true,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (organization_id, variant_id)
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_variants_lookup_idx ON retail_variants (organization_id, sku, barcode)`,
    sql`CREATE TABLE IF NOT EXISTS retail_inventory (
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL,
      stock_quantity INTEGER NOT NULL CHECK (stock_quantity >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (organization_id, variant_id),
      FOREIGN KEY (organization_id, variant_id) REFERENCES retail_variants(organization_id, variant_id) ON DELETE CASCADE
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_sales (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      receipt_number TEXT NOT NULL,
      cashier_id UUID NOT NULL REFERENCES retail_users(id),
      cashier_name TEXT NOT NULL,
      customer_name TEXT,
      subtotal NUMERIC(12,2) NOT NULL,
      discount NUMERIC(12,2) NOT NULL DEFAULT 0,
      tax NUMERIC(12,2) NOT NULL DEFAULT 0,
      total NUMERIC(12,2) NOT NULL,
      payment_method TEXT NOT NULL,
      payment_amount NUMERIC(12,2) NOT NULL,
      payment_reference TEXT,
      status TEXT NOT NULL DEFAULT 'Completed',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (organization_id, receipt_number)
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_sales_feed_idx ON retail_sales (organization_id, created_at DESC)`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(12,2)`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refund_reason TEXT`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refund_method TEXT`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS restocked BOOLEAN`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refunded_by UUID REFERENCES retail_users(id)`,
    sql`CREATE TABLE IF NOT EXISTS retail_sale_items (
      sale_id UUID NOT NULL REFERENCES retail_sales(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      brand TEXT NOT NULL,
      variant_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price NUMERIC(12,2) NOT NULL,
      line_total NUMERIC(12,2) NOT NULL,
      PRIMARY KEY (sale_id, variant_id)
    )`,
    sql`ALTER TABLE retail_sale_items ADD COLUMN IF NOT EXISTS refunded_quantity INTEGER NOT NULL DEFAULT 0`,
    sql`UPDATE retail_sale_items i SET refunded_quantity = i.quantity
      FROM retail_sales s WHERE s.id = i.sale_id AND s.status = 'Refunded' AND i.refunded_quantity = 0`,
    sql`CREATE TABLE IF NOT EXISTS retail_sale_refunds (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      sale_id UUID NOT NULL REFERENCES retail_sales(id) ON DELETE CASCADE,
      amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
      method TEXT NOT NULL,
      reason TEXT,
      restocked BOOLEAN NOT NULL DEFAULT false,
      actor_id UUID REFERENCES retail_users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_sale_refunds_period_idx ON retail_sale_refunds (organization_id, created_at DESC)`,
    sql`INSERT INTO retail_sale_refunds (id, organization_id, sale_id, amount, method, reason, restocked, actor_id, created_at)
      SELECT gen_random_uuid(), s.organization_id, s.id, s.refund_amount, COALESCE(NULLIF(s.refund_method, ''), 'Original payment'),
        s.refund_reason, COALESCE(s.restocked, false), s.refunded_by, COALESCE(s.refunded_at, now())
      FROM retail_sales s
      WHERE s.status = 'Refunded' AND s.refund_amount IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM retail_sale_refunds r WHERE r.sale_id = s.id)`,
    sql`CREATE TABLE IF NOT EXISTS retail_inventory_movements (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL,
      change_quantity INTEGER NOT NULL,
      before_quantity INTEGER NOT NULL,
      after_quantity INTEGER NOT NULL,
      movement_type TEXT NOT NULL,
      reference TEXT NOT NULL,
      actor_id UUID REFERENCES retail_users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_inventory_movements_feed_idx ON retail_inventory_movements (organization_id, created_at DESC)`,
    sql`DROP FUNCTION IF EXISTS retail_complete_sale(uuid,uuid,uuid,text,text,text,jsonb,jsonb,numeric,numeric)`,
    sql`CREATE OR REPLACE FUNCTION retail_complete_sale(
      p_organization_id UUID, p_sale_id UUID, p_cashier_id UUID, p_cashier_name TEXT,
      p_receipt_number TEXT, p_customer_name TEXT, p_items JSONB, p_payment JSONB,
      p_discount NUMERIC, p_tax NUMERIC
    ) RETURNS TABLE (sale_id UUID, receipt_number TEXT, created_at TIMESTAMPTZ, subtotal NUMERIC, total NUMERIC, revision BIGINT)
    LANGUAGE plpgsql AS $$
    DECLARE item RECORD; priced RECORD; calculated_subtotal NUMERIC := 0; sale_total NUMERIC; created TIMESTAMPTZ := now(); v_revision BIGINT := 0;
    BEGIN
      -- retail_complete_sale_v2: sale, inventory deduction and workspace stock snapshot commit together.
      IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'A sale must contain items'; END IF;
      -- Lock the workspace before inventory rows to match retail_save_workspace lock order.
      PERFORM 1 FROM retail_workspace_state WHERE organization_id = p_organization_id FOR UPDATE;
      FOR item IN SELECT variant_id, sum(quantity)::INTEGER AS quantity FROM jsonb_to_recordset(p_items) AS x(variant_id TEXT, quantity INTEGER) WHERE quantity > 0 GROUP BY variant_id ORDER BY variant_id LOOP
        SELECT v.*, i.stock_quantity INTO priced FROM retail_variants v JOIN retail_inventory i ON i.organization_id = v.organization_id AND i.variant_id = v.variant_id
        WHERE v.organization_id = p_organization_id AND v.variant_id = item.variant_id AND v.active FOR UPDATE OF i;
        IF NOT FOUND THEN RAISE EXCEPTION 'Product is unavailable'; END IF;
        IF priced.stock_quantity < item.quantity THEN RAISE EXCEPTION 'Insufficient stock for %', priced.product_name; END IF;
        UPDATE retail_inventory SET stock_quantity = stock_quantity - item.quantity, updated_at = created WHERE organization_id = p_organization_id AND variant_id = item.variant_id;
        INSERT INTO retail_inventory_movements (id, organization_id, variant_id, change_quantity, before_quantity, after_quantity, movement_type, reference, actor_id)
        VALUES (gen_random_uuid(), p_organization_id, item.variant_id, -item.quantity, priced.stock_quantity, priced.stock_quantity - item.quantity, 'Sale', p_receipt_number, p_cashier_id);
        calculated_subtotal := calculated_subtotal + priced.retail_price * item.quantity;
      END LOOP;
      sale_total := calculated_subtotal - greatest(coalesce(p_discount, 0), 0) + greatest(coalesce(p_tax, 0), 0);
      IF sale_total < 0 THEN RAISE EXCEPTION 'Invalid sale total'; END IF;
      INSERT INTO retail_sales (id, organization_id, receipt_number, cashier_id, cashier_name, customer_name, subtotal, discount, tax, total, payment_method, payment_amount, payment_reference, created_at)
      VALUES (p_sale_id, p_organization_id, p_receipt_number, p_cashier_id, p_cashier_name, nullif(p_customer_name, ''), calculated_subtotal, greatest(coalesce(p_discount, 0), 0), greatest(coalesce(p_tax, 0), 0), sale_total, p_payment->>'method', coalesce((p_payment->>'amount')::numeric, sale_total), nullif(p_payment->>'reference', ''), created);
      INSERT INTO retail_sale_items (sale_id, variant_id, product_id, product_name, brand, variant_name, quantity, unit_price, line_total)
      SELECT p_sale_id, r.variant_id, v.product_id, v.product_name, v.brand, v.variant_name, r.quantity, v.retail_price, v.retail_price * r.quantity
      FROM (SELECT variant_id, sum(quantity)::INTEGER AS quantity FROM jsonb_to_recordset(p_items) AS x(variant_id TEXT, quantity INTEGER) GROUP BY variant_id) r
      JOIN retail_variants v ON v.organization_id = p_organization_id AND v.variant_id = r.variant_id;
      UPDATE retail_workspace_state ws
      SET revision = ws.revision + 1,
          updated_at = created,
          updated_by = p_cashier_id,
          payload = jsonb_set(
            CASE WHEN ws.payload ? 'cart' THEN jsonb_set(ws.payload, '{cart}', '[]'::jsonb, false) ELSE ws.payload END,
            '{products}',
            COALESCE((
              SELECT jsonb_agg(
                CASE
                  WHEN jsonb_typeof(product->'variants') = 'array' THEN
                    jsonb_set(product, '{variants}', COALESCE((
                      SELECT jsonb_agg(
                        CASE
                          WHEN sold.quantity IS NOT NULL THEN
                            jsonb_set(
                              variant,
                              '{stock}',
                              to_jsonb(GREATEST(0, floor(COALESCE(CASE WHEN jsonb_typeof(variant->'stock') = 'number' THEN (variant->>'stock')::numeric ELSE 0 END, 0))::integer - sold.quantity)),
                              true
                            )
                          ELSE variant
                        END
                      )
                      FROM jsonb_array_elements(product->'variants') AS v(variant)
                      LEFT JOIN (
                        SELECT x.variant_id, SUM(x.quantity)::integer AS quantity
                        FROM jsonb_to_recordset(p_items) AS x(variant_id TEXT, quantity INTEGER)
                        WHERE x.quantity > 0
                        GROUP BY x.variant_id
                      ) sold ON sold.variant_id = variant->>'id'
                    ), '[]'::jsonb), false)
                  ELSE product
                END
              )
              FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ws.payload->'products') = 'array' THEN ws.payload->'products' ELSE '[]'::jsonb END) AS p(product)
            ), '[]'::jsonb),
            true
          )
      WHERE ws.organization_id = p_organization_id
      RETURNING ws.revision INTO v_revision;
      RETURN QUERY SELECT p_sale_id, p_receipt_number, created, calculated_subtotal, sale_total, COALESCE(v_revision, 0);
    END $$`,
    sql`DROP FUNCTION IF EXISTS retail_refund_sale(uuid,uuid,uuid,jsonb,boolean,text,text)`,
    sql`CREATE OR REPLACE FUNCTION retail_refund_sale(
      p_organization_id UUID, p_sale_id UUID, p_actor_id UUID, p_actor_name TEXT,
      p_items JSONB, p_restock BOOLEAN, p_reason TEXT, p_method TEXT
    ) RETURNS TABLE (sale_id UUID, receipt_number TEXT, refund_amount NUMERIC, units_returned INTEGER, sale_status TEXT, revision BIGINT)
    LANGUAGE plpgsql AS $$
    DECLARE
      v_sale RECORD; v_item RECORD; v_purchased RECORD; v_after INTEGER;
      v_units INTEGER := 0; v_refund NUMERIC := 0; v_total_refunded NUMERIC := 0;
      v_remaining NUMERIC := 0; v_returned JSONB := '[]'::jsonb; v_stock JSONB := '[]'::jsonb;
      v_all_refunded BOOLEAN := false; v_status TEXT := 'Refunded'; v_revision BIGINT := 0;
      v_now TIMESTAMPTZ := now();
      v_now_text TEXT := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    BEGIN
      -- retail_refund_sale_v3: refund, ledger, stock and workspace snapshot commit together.
      PERFORM 1 FROM retail_workspace_state WHERE organization_id = p_organization_id FOR UPDATE;
      SELECT * INTO v_sale FROM retail_sales WHERE id = p_sale_id AND organization_id = p_organization_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Sale not found.'; END IF;
      IF v_sale.status = 'Refunded' THEN RAISE EXCEPTION 'This sale has already been refunded.'; END IF;
      IF v_sale.status NOT IN ('Completed', 'Partially refunded') THEN RAISE EXCEPTION 'This sale cannot be refunded.'; END IF;
      v_remaining := GREATEST(0, v_sale.total - COALESCE(v_sale.refund_amount, 0));
      IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object('variantId', variant_id, 'quantity', quantity - refunded_quantity) ORDER BY variant_id), '[]'::jsonb)
        INTO v_returned
        FROM retail_sale_items
        WHERE retail_sale_items.sale_id = p_sale_id AND retail_sale_items.quantity > retail_sale_items.refunded_quantity;
        IF jsonb_array_length(v_returned) = 0 THEN RAISE EXCEPTION 'This sale has already been refunded.'; END IF;
        SELECT COALESCE(sum(retail_sale_items.quantity - retail_sale_items.refunded_quantity), 0)::INTEGER INTO v_units
        FROM retail_sale_items WHERE retail_sale_items.sale_id = p_sale_id AND retail_sale_items.quantity > retail_sale_items.refunded_quantity;
        v_refund := v_remaining;
        v_all_refunded := true;
      ELSE
        FOR v_item IN
          SELECT x->>'variantId' AS variant_id, sum((x->>'quantity')::INTEGER)::INTEGER AS quantity
          FROM jsonb_array_elements(p_items) x GROUP BY 1 ORDER BY 1
        LOOP
          IF v_item.variant_id IS NULL OR v_item.quantity IS NULL OR v_item.quantity <= 0 THEN RAISE EXCEPTION 'Invalid return quantity.'; END IF;
          SELECT quantity, unit_price, refunded_quantity INTO v_purchased
          FROM retail_sale_items WHERE retail_sale_items.sale_id = p_sale_id AND retail_sale_items.variant_id = v_item.variant_id;
          IF NOT FOUND THEN RAISE EXCEPTION 'A returned item is not part of this sale.'; END IF;
          IF v_item.quantity > (v_purchased.quantity - v_purchased.refunded_quantity) THEN RAISE EXCEPTION 'Return quantity exceeds the quantity sold.'; END IF;
          v_units := v_units + v_item.quantity;
          v_refund := v_refund + v_purchased.unit_price * v_item.quantity;
        END LOOP;
        SELECT COALESCE(jsonb_agg(jsonb_build_object('variantId', variant_id, 'quantity', quantity) ORDER BY variant_id), '[]'::jsonb)
        INTO v_returned
        FROM (
          SELECT x->>'variantId' AS variant_id, sum((x->>'quantity')::INTEGER)::INTEGER AS quantity
          FROM jsonb_array_elements(p_items) x GROUP BY 1
        ) requested;
        v_refund := LEAST(v_refund, v_remaining);
      END IF;
      UPDATE retail_sale_items i
      SET refunded_quantity = LEAST(i.quantity, i.refunded_quantity + r.qty)
      FROM (
        SELECT x."variantId" AS variant_id, SUM(x."quantity")::INTEGER AS qty
        FROM jsonb_to_recordset(v_returned) AS x("variantId" TEXT, "quantity" INTEGER)
        GROUP BY x."variantId"
      ) r
      WHERE i.sale_id = p_sale_id AND i.variant_id = r.variant_id;
      IF NOT v_all_refunded THEN
        SELECT NOT EXISTS (SELECT 1 FROM retail_sale_items WHERE retail_sale_items.sale_id = p_sale_id AND retail_sale_items.refunded_quantity < retail_sale_items.quantity)
        INTO v_all_refunded;
        IF v_all_refunded THEN v_refund := v_remaining; END IF;
      END IF;
      v_status := CASE WHEN v_all_refunded THEN 'Refunded' ELSE 'Partially refunded' END;
      v_total_refunded := LEAST(v_sale.total, COALESCE(v_sale.refund_amount, 0) + v_refund);
      v_stock := CASE WHEN COALESCE(p_restock, false) THEN v_returned ELSE '[]'::jsonb END;
      IF jsonb_array_length(v_stock) > 0 THEN
        FOR v_item IN
          SELECT x."variantId" AS variant_id, x."quantity"::INTEGER AS quantity
          FROM jsonb_to_recordset(v_stock) AS x("variantId" TEXT, "quantity" INTEGER)
          ORDER BY 1
        LOOP
          UPDATE retail_inventory SET stock_quantity = stock_quantity + v_item.quantity, updated_at = v_now
          WHERE organization_id = p_organization_id AND variant_id = v_item.variant_id
          RETURNING stock_quantity INTO v_after;
          IF NOT FOUND THEN RAISE EXCEPTION 'Inventory record missing for a returned item.'; END IF;
          INSERT INTO retail_inventory_movements (id, organization_id, variant_id, change_quantity, before_quantity, after_quantity, movement_type, reference, actor_id)
          VALUES (gen_random_uuid(), p_organization_id, v_item.variant_id, v_item.quantity, v_after - v_item.quantity, v_after, 'Return', v_sale.receipt_number, p_actor_id);
        END LOOP;
      END IF;
      UPDATE retail_sales SET status = v_status, refund_amount = v_total_refunded, refund_reason = nullif(p_reason, ''),
        refund_method = nullif(p_method, ''), restocked = COALESCE(p_restock, false), refunded_at = v_now, refunded_by = p_actor_id
      WHERE id = p_sale_id;
      INSERT INTO retail_sale_refunds (id, organization_id, sale_id, amount, method, reason, restocked, actor_id, created_at)
      VALUES (gen_random_uuid(), p_organization_id, p_sale_id, v_refund, COALESCE(NULLIF(p_method, ''), 'Original payment'), NULLIF(p_reason, ''), COALESCE(p_restock, false), p_actor_id, v_now);
      UPDATE retail_workspace_state ws
      SET revision = ws.revision + 1,
          updated_at = v_now,
          updated_by = p_actor_id,
          payload = ws.payload || jsonb_build_object(
            'products', COALESCE((
              SELECT jsonb_agg(
                CASE
                  WHEN jsonb_typeof(product->'variants') = 'array' THEN
                    jsonb_set(product, '{variants}', COALESCE((
                      SELECT jsonb_agg(
                        CASE
                          WHEN returned.quantity IS NOT NULL THEN
                            jsonb_set(variant, '{stock}', to_jsonb(GREATEST(0, floor(COALESCE(CASE WHEN jsonb_typeof(variant->'stock') = 'number' THEN (variant->>'stock')::numeric ELSE 0 END, 0))::integer + returned.quantity)), true)
                          ELSE variant
                        END
                      )
                      FROM jsonb_array_elements(product->'variants') AS v(variant)
                      LEFT JOIN (
                        SELECT x."variantId" AS variant_id, SUM(x."quantity")::integer AS quantity
                        FROM jsonb_to_recordset(v_stock) AS x("variantId" TEXT, "quantity" INTEGER)
                        GROUP BY x."variantId"
                      ) returned ON returned.variant_id = variant->>'id'
                    ), '[]'::jsonb), false)
                  ELSE product
                END
              )
              FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ws.payload->'products') = 'array' THEN ws.payload->'products' ELSE '[]'::jsonb END) AS p(product)
            ), '[]'::jsonb),
            'sales', COALESCE((
              SELECT jsonb_agg(
                CASE
                  WHEN sale->>'id' = p_sale_id::text OR sale->>'receiptNumber' = v_sale.receipt_number THEN
                    (sale || jsonb_build_object(
                      'status', v_status,
                      'refundAmount', v_total_refunded,
                      'refundReason', COALESCE(p_reason, ''),
                      'refundMethod', COALESCE(p_method, ''),
                      'refundedAt', v_now_text
                    )) || jsonb_build_object(
                      'items', COALESCE((
                        SELECT jsonb_agg(
                          CASE
                            WHEN returned.qty IS NOT NULL THEN
                              item || jsonb_build_object(
                                'refundedQuantity',
                                LEAST(
                                  COALESCE(CASE WHEN jsonb_typeof(item->'quantity') = 'number' THEN (item->>'quantity')::integer ELSE 0 END, 0),
                                  COALESCE(CASE WHEN jsonb_typeof(item->'refundedQuantity') = 'number' THEN (item->>'refundedQuantity')::integer ELSE 0 END, 0) + returned.qty
                                )
                              )
                            ELSE item
                          END
                        )
                        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(sale->'items') = 'array' THEN sale->'items' ELSE '[]'::jsonb END) AS it(item)
                        LEFT JOIN (
                          SELECT x."variantId" AS variant_id, SUM(x."quantity")::integer AS qty
                          FROM jsonb_to_recordset(v_returned) AS x("variantId" TEXT, "quantity" INTEGER)
                          GROUP BY x."variantId"
                        ) returned ON returned.variant_id = item->>'variantId'
                      ), '[]'::jsonb)
                    )
                  ELSE sale
                END
              )
              FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ws.payload->'sales') = 'array' THEN ws.payload->'sales' ELSE '[]'::jsonb END) AS s(sale)
            ), '[]'::jsonb),
            'inventoryMovements', COALESCE((
              SELECT jsonb_agg(m ORDER BY ord)
              FROM (
                SELECT m, ord
                FROM jsonb_array_elements(
                  COALESCE((
                    SELECT jsonb_agg(jsonb_build_object(
                      'id', 'mov-ret-' || gen_random_uuid()::text,
                      'createdAt', v_now_text,
                      'product', COALESCE(v.product_name, ''),
                      'variant', COALESCE(v.variant_name, ''),
                      'type', 'Return',
                      'before', GREATEST(0, i.stock_quantity - x."quantity"),
                      'changed', x."quantity",
                      'after', i.stock_quantity,
                      'user', COALESCE(p_actor_name, ''),
                      'reference', v_sale.receipt_number
                    ) ORDER BY x."variantId")
                    FROM jsonb_to_recordset(v_stock) AS x("variantId" TEXT, "quantity" INTEGER)
                    LEFT JOIN retail_inventory i ON i.organization_id = p_organization_id AND i.variant_id = x."variantId"
                    LEFT JOIN retail_variants v ON v.organization_id = p_organization_id AND v.variant_id = x."variantId"
                  ), '[]'::jsonb)
                  || CASE WHEN jsonb_typeof(ws.payload->'inventoryMovements') = 'array' THEN ws.payload->'inventoryMovements' ELSE '[]'::jsonb END
                ) WITH ORDINALITY AS t(m, ord)
                LIMIT 5000
              ) limited
            ), '[]'::jsonb),
            'auditLogs', COALESCE((
              SELECT jsonb_agg(m ORDER BY ord)
              FROM (
                SELECT m, ord
                FROM jsonb_array_elements(
                  jsonb_build_array(jsonb_build_object(
                    'id', gen_random_uuid()::text,
                    'createdAt', v_now_text,
                    'actor', COALESCE(p_actor_name, ''),
                    'action', 'Refund issued (' || v_units || ' unit' || CASE WHEN v_units = 1 THEN '' ELSE 's' END || ' · ' || COALESCE(NULLIF(p_reason, ''), 'Refund') || ')',
                    'module', 'Sales',
                    'entity', v_sale.receipt_number,
                    'device', 'Store terminal'
                  ))
                  || CASE WHEN jsonb_typeof(ws.payload->'auditLogs') = 'array' THEN ws.payload->'auditLogs' ELSE '[]'::jsonb END
                ) WITH ORDINALITY AS t(m, ord)
                LIMIT 500
              ) limited
            ), '[]'::jsonb)
          )
      WHERE ws.organization_id = p_organization_id
      RETURNING ws.revision INTO v_revision;
      RETURN QUERY SELECT v_sale.id, v_sale.receipt_number, v_refund, v_units, v_status, COALESCE(v_revision, 0);
    END $$`,
    sql`CREATE OR REPLACE FUNCTION retail_save_workspace(
      p_organization_id UUID, p_expected_revision BIGINT, p_payload JSONB,
      p_updated_by UUID, p_project_catalog BOOLEAN
    ) RETURNS TABLE (revision BIGINT, updated_at TIMESTAMPTZ)
    LANGUAGE plpgsql AS $$
    DECLARE
      v_revision BIGINT; v_updated_at TIMESTAMPTZ; v_products JSONB;
    BEGIN
      -- retail_save_workspace_v1: revision-guarded save plus catalogue projection in one transaction.
      IF p_expected_revision < 0 THEN RETURN; END IF;
      IF p_expected_revision = 0 THEN
        INSERT INTO retail_workspace_state AS ws (organization_id, revision, payload, updated_at, updated_by)
        VALUES (p_organization_id, 1, p_payload, now(), p_updated_by)
        ON CONFLICT (organization_id) DO NOTHING
        RETURNING ws.revision, ws.updated_at INTO v_revision, v_updated_at;
      END IF;
      IF v_revision IS NULL THEN
        UPDATE retail_workspace_state AS ws
        SET revision = ws.revision + 1, payload = p_payload, updated_at = now(), updated_by = p_updated_by
        WHERE ws.organization_id = p_organization_id AND ws.revision = p_expected_revision
        RETURNING ws.revision, ws.updated_at INTO v_revision, v_updated_at;
      END IF;
      IF v_revision IS NULL THEN RETURN; END IF;
      IF COALESCE(p_project_catalog, false) THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'variantId', variant->>'id',
          'productId', product->>'id',
          'productName', COALESCE(product->>'name', ''),
          'brand', COALESCE(product->>'brand', ''),
          'variantName', COALESCE(variant->>'name', ''),
          'sku', COALESCE(variant->>'sku', ''),
          'barcode', COALESCE(variant->>'barcode', ''),
          'retailPrice', LEAST(9999999999.99, GREATEST(0, CASE WHEN jsonb_typeof(variant->'retailPrice') = 'number' THEN (variant->>'retailPrice')::numeric ELSE 0 END)),
          'stock', LEAST(2147483647, GREATEST(0, CASE WHEN jsonb_typeof(variant->'stock') = 'number' THEN floor((variant->>'stock')::numeric) ELSE 0 END))::integer,
          'active', COALESCE(product->>'status', 'Active') <> 'Inactive'
        )), '[]'::jsonb)
        INTO v_products
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_payload->'products') = 'array' THEN p_payload->'products' ELSE '[]'::jsonb END) AS products(product)
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(product->'variants') = 'array' THEN product->'variants' ELSE '[]'::jsonb END) AS variants(variant)
        WHERE COALESCE(product->>'id', '') <> '' AND COALESCE(variant->>'id', '') <> '';
        INSERT INTO retail_variants (organization_id, variant_id, product_id, product_name, brand, variant_name, sku, barcode, retail_price, active, updated_at)
        SELECT p_organization_id, x."variantId", x."productId", x."productName", x.brand, x."variantName", x.sku, x.barcode, x."retailPrice", x.active, now()
        FROM jsonb_to_recordset(v_products) AS x("variantId" TEXT, "productId" TEXT, "productName" TEXT, brand TEXT, "variantName" TEXT, sku TEXT, barcode TEXT, "retailPrice" NUMERIC, stock INTEGER, active BOOLEAN)
        ON CONFLICT (organization_id, variant_id) DO UPDATE SET
          product_id = EXCLUDED.product_id, product_name = EXCLUDED.product_name, brand = EXCLUDED.brand,
          variant_name = EXCLUDED.variant_name, sku = EXCLUDED.sku, barcode = EXCLUDED.barcode,
          retail_price = EXCLUDED.retail_price, active = EXCLUDED.active, updated_at = now();
        INSERT INTO retail_inventory (organization_id, variant_id, stock_quantity, updated_at)
        SELECT p_organization_id, x."variantId", GREATEST(0, COALESCE(x.stock, 0)), now()
        FROM jsonb_to_recordset(v_products) AS x("variantId" TEXT, "productId" TEXT, stock INTEGER)
        ON CONFLICT (organization_id, variant_id) DO UPDATE SET stock_quantity = EXCLUDED.stock_quantity, updated_at = now();
        UPDATE retail_variants AS v
        SET active = false, updated_at = now()
        WHERE v.organization_id = p_organization_id AND v.active = true
          AND v.variant_id NOT IN (
            SELECT x."variantId" FROM jsonb_to_recordset(v_products) AS x("variantId" TEXT)
          );
      END IF;
      RETURN QUERY SELECT v_revision, v_updated_at;
    END $$`,
    sql`DELETE FROM retail_sessions WHERE expires_at <= now()`,
    sql`DELETE FROM retail_rate_limits WHERE window_started_at <= now() - interval '1 day'`,
  ])
}

let ready

function ensureSchema(sql) {
  if (!schemaReady) {
    schemaReady = (async () => {
      const rows = await sql`SELECT
        to_regclass('public.retail_workspace_state') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'retail_users' AND column_name = 'pin_hash')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'retail_users' AND column_name = 'is_active')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'retail_sales' AND column_name = 'refund_amount')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'retail_sale_items' AND column_name = 'refunded_quantity')
        AND to_regclass('public.retail_sale_refunds') IS NOT NULL
        AND to_regprocedure('public.retail_refund_sale(uuid,uuid,uuid,text,jsonb,boolean,text,text)') IS NOT NULL
        AND COALESCE(pg_get_functiondef(to_regprocedure('public.retail_refund_sale(uuid,uuid,uuid,text,jsonb,boolean,text,text)')), '') LIKE '%retail_refund_sale_v3%'
        AND to_regprocedure('public.retail_save_workspace(uuid,bigint,jsonb,uuid,boolean)') IS NOT NULL
        AND COALESCE(pg_get_functiondef(to_regprocedure('public.retail_save_workspace(uuid,bigint,jsonb,uuid,boolean)')), '') LIKE '%retail_save_workspace_v1%'
        AND to_regprocedure('public.retail_complete_sale(uuid,uuid,uuid,text,text,text,jsonb,jsonb,numeric,numeric)') IS NOT NULL
        AND COALESCE(pg_get_functiondef(to_regprocedure('public.retail_complete_sale(uuid,uuid,uuid,text,text,text,jsonb,jsonb,numeric,numeric)')), '') LIKE '%retail_complete_sale_v2%' AS ready`
      if (!rows[0]?.ready) await migrate(sql)
    })().catch((error) => {
      schemaReady = undefined
      throw error
    })
  }
  return schemaReady
}

function ensureReady(sql) {
  if (!ready) {
    ready = (async () => {
      await ensureSchema(sql)
      await ensureBootstrapUser(sql)
      await ensureOrganizations(sql)
    })().catch((error) => {
      ready = undefined
      throw error
    })
  }
  return ready
}

async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex')
  const derived = await scrypt(password, salt, 64)
  return `scrypt$${salt}$${Buffer.from(derived).toString('hex')}`
}

async function passwordMatches(password, encoded) {
  const [algorithm, salt, expected] = String(encoded).split('$')
  if (algorithm !== 'scrypt' || !salt || !expected) return false
  const actual = Buffer.from(await scrypt(password, salt, 64))
  const expectedBuffer = Buffer.from(expected, 'hex')
  return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer)
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}

function clientIp(request) {
  const forwarded = request.headers['x-vercel-forwarded-for'] || request.headers['x-forwarded-for'] || request.headers['x-real-ip'] || 'unknown'
  return String(Array.isArray(forwarded) ? forwarded[0] : forwarded).split(',')[0].trim() || 'unknown'
}

async function enforceRateLimit(sql, { scope, key, limit, windowSeconds }) {
  const bucket = `${scope}:${createHash('sha256').update(String(key)).digest('hex')}`
  const rows = await sql`INSERT INTO retail_rate_limits (bucket, window_started_at, request_count)
    VALUES (${bucket}, now(), 1)
    ON CONFLICT (bucket) DO UPDATE SET
      window_started_at = CASE
        WHEN retail_rate_limits.window_started_at <= now() - (${windowSeconds} * interval '1 second') THEN now()
        ELSE retail_rate_limits.window_started_at
      END,
      request_count = CASE
        WHEN retail_rate_limits.window_started_at <= now() - (${windowSeconds} * interval '1 second') THEN 1
        ELSE retail_rate_limits.request_count + 1
      END
    RETURNING request_count, window_started_at`
  const row = rows[0]
  if (Number(row.request_count) <= limit) return
  const retryAfter = Math.max(1, Math.ceil((new Date(row.window_started_at).getTime() + windowSeconds * 1000 - Date.now()) / 1000))
  throw Object.assign(new Error('Too many requests. Please try again later.'), { status: 429, retryAfter })
}

function parseCookies(request) {
  const cookies = {}
  for (const part of String(request.headers.cookie || '').split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const name = part.slice(0, index).trim()
    if (!name) continue
    try {
      cookies[name] = decodeURIComponent(part.slice(index + 1).trim())
    } catch {
      // Ignore malformed cookies instead of failing the whole request.
    }
  }
  return cookies
}

function sessionCookie(token, expires) {
  return `cr_session=${encodeURIComponent(token)}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}; Expires=${expires.toUTCString()}`
}

const clearSessionCookie = 'cr_session=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0'

async function readJson(request) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) throw Object.assign(new Error('Request body is too large.'), { status: 413 })
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 })
  }
}

function parseJsonValue(raw) {
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function parseProfile(raw) {
  const parsed = parseJsonValue(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => PUBLIC_PROFILE_KEYS.has(key)))
}

function boundedInt(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function parseOrigin(value) {
  try {
    const url = new URL(String(value).trim())
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    if (url.protocol !== 'https:' && !LOCAL_HOSTNAMES.has(url.hostname)) return null
    return url.origin
  } catch {
    return null
  }
}

function resolveAppOrigin(request) {
  for (const candidate of [process.env.APP_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL]) {
    const raw = String(candidate || '').trim()
    if (!raw) continue
    const origin = parseOrigin(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
    if (origin) return origin
  }
  // Local `vercel dev` convenience only; production must use configured or Vercel URLs.
  if (process.env.NODE_ENV !== 'production' && request?.headers) {
    const forwardedHost = request.headers['x-forwarded-host'] || request.headers.host
    const host = String(Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost || '').split(',')[0].trim()
    const forwardedProto = request.headers['x-forwarded-proto']
    const proto = String(Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto || 'https').split(',')[0].trim().toLowerCase()
    if (['http', 'https'].includes(proto) && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) return parseOrigin(`${proto}://${host}`)
  }
  return null
}

function publicUser(row) {
  const profile = parseProfile(row.profile)
  return {
    ...profile,
    id: row.id,
    organizationId: row.organization_id,
    email: row.email,
    name: row.name,
    role: row.role,
    pinEnabled: Boolean(row.pin_hash),
    isActive: row.is_active !== false,
  }
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function canAdministerUsers(user) {
  return ADMIN_ROLES.has(user.role)
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

function receiptEmailFrom() {
  return String(process.env.RECEIPT_FROM_EMAIL || process.env.EMAIL_FROM || '').trim()
}

function receiptEmailConfigured() {
  return Boolean(String(process.env.RESEND_API_KEY || '').trim() && receiptEmailFrom())
}

async function createSession(sql, userId) {
  const token = randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000)
  await sql`INSERT INTO retail_sessions (token_hash, user_id, expires_at) VALUES (${tokenHash(token)}, ${userId}, ${expires.toISOString()})`
  return { token, expires }
}

/**
 * Applies a payload mutation to the organization workspace snapshot using an
 * optimistic revision check so concurrent terminal writes are never lost.
 */
async function mutateWorkspace(sql, organizationId, userId, mutator, attempts = 5) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const rows = await sql`SELECT revision, payload FROM retail_workspace_state WHERE organization_id = ${organizationId}`
    const row = rows[0]
    if (!row) throw Object.assign(new Error('The workspace has not been initialised yet. Ask an administrator to sign in first.'), { status: 409 })
    const parsedPayload = parseJsonValue(row.payload)
    if (!parsedPayload || typeof parsedPayload !== 'object' || Array.isArray(parsedPayload)) {
      throw Object.assign(new Error('The stored workspace is invalid. Contact an administrator.'), { status: 500 })
    }
    const payload = structuredClone(parsedPayload)
    const result = (await mutator(payload)) || {}
    const updated = await sql`UPDATE retail_workspace_state
      SET revision = revision + 1, payload = ${JSON.stringify(payload)}::jsonb, updated_at = now(), updated_by = ${userId}
      WHERE organization_id = ${organizationId} AND revision = ${Number(row.revision)}
      RETURNING revision`
    if (updated[0]) return { ...result, revision: Number(updated[0].revision), payload }
  }
  throw Object.assign(new Error('This record changed elsewhere. Refresh and try again.'), { status: 409 })
}

async function ensureBootstrapUser(sql) {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase()
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD
  if (!email || !password) return
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM retail_users`
  if (count > 0) return
  if (!validEmail(email)) throw new Error('BOOTSTRAP_ADMIN_EMAIL must be a valid email address.')
  if (password.length < 14) throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be at least 14 characters.')
  const hash = await passwordHash(password)
  const organizationId = randomUUID()
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtext('cr_retail_bootstrap'))`,
    sql`INSERT INTO retail_organizations (id, name)
      SELECT ${organizationId}, ${process.env.BOOTSTRAP_ORGANIZATION_NAME?.trim() || 'CR Cosmetics'}
      WHERE NOT EXISTS (SELECT 1 FROM retail_users)
        AND NOT EXISTS (SELECT 1 FROM retail_organizations)`,
    sql`INSERT INTO retail_users (id, organization_id, email, name, role, password_hash)
      SELECT ${randomUUID()}, o.id, ${email}, ${process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Store Owner'}, 'Super Admin', ${hash}
      FROM (SELECT id FROM retail_organizations ORDER BY created_at ASC LIMIT 1) AS o
      WHERE NOT EXISTS (SELECT 1 FROM retail_users)
      ON CONFLICT (email) DO NOTHING`,
  ])
}

async function ensureOrganizations(sql) {
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtext('cr_retail_bootstrap'))`,
    sql`INSERT INTO retail_organizations (id, name)
      SELECT ${randomUUID()}, 'CR Cosmetics'
      WHERE NOT EXISTS (SELECT 1 FROM retail_organizations)`,
    sql`UPDATE retail_users
      SET organization_id = (SELECT id FROM retail_organizations ORDER BY created_at ASC LIMIT 1)
      WHERE organization_id IS NULL`,
    sql`INSERT INTO retail_workspace_state (organization_id, revision, payload, updated_at, updated_by)
      SELECT o.id, r.revision, r.payload, r.updated_at, r.updated_by
      FROM retail_state AS r
      CROSS JOIN LATERAL (SELECT id FROM retail_organizations ORDER BY created_at ASC LIMIT 1) AS o
      WHERE r.singleton = true
      ON CONFLICT (organization_id) DO NOTHING`,
  ])
}

/** Applies a staff update iff the row still matches the state the caller saw
 * and the organization keeps at least one active administrator. */
export async function updateStaffAccountRecord(sql, { organizationId, target, nextName, nextEmail, nextRole, nextActive }) {
  const lockKey = `admin-users:${organizationId}`
  const [, updatedRows] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`,
    sql`WITH updated AS (
      UPDATE retail_users u
      SET name = ${nextName}, email = ${nextEmail}, role = ${nextRole}, is_active = ${nextActive}, updated_at = now()
      WHERE u.id = ${target.id} AND u.organization_id = ${organizationId}
        AND u.name = ${target.name} AND u.email = ${target.email}
        AND u.role = ${target.role} AND u.is_active IS NOT DISTINCT FROM ${target.is_active}
        AND (
          NOT (
            u.is_active = true AND u.role IN ('Owner', 'Super Admin', 'Administrator')
            AND (${!nextActive} OR ${!ADMIN_ROLES.has(nextRole)})
          )
          OR EXISTS (
            SELECT 1 FROM retail_users other
            WHERE other.organization_id = ${organizationId}
              AND other.id <> u.id AND other.is_active = true
              AND other.role IN ('Owner', 'Super Admin', 'Administrator')
          )
        )
      RETURNING u.id, u.organization_id, u.email, u.name, u.role, u.profile, u.pin_hash, u.is_active
    ), sessions_removed AS (
      DELETE FROM retail_sessions WHERE user_id IN (SELECT id FROM updated) AND ${!nextActive}
    )
    SELECT * FROM updated`,
  ])
  if (updatedRows[0]) return { ok: true, user: updatedRows[0] }
  const [diagnostics] = await sql`SELECT
    (SELECT count(*)::int FROM retail_users WHERE organization_id = ${organizationId} AND id <> ${target.id} AND is_active = true AND role IN ('Owner', 'Super Admin', 'Administrator')) AS other_admins,
    (SELECT role FROM retail_users WHERE id = ${target.id} AND organization_id = ${organizationId}) AS actual_role,
    (SELECT is_active FROM retail_users WHERE id = ${target.id} AND organization_id = ${organizationId}) AS actual_active,
    (SELECT name FROM retail_users WHERE id = ${target.id} AND organization_id = ${organizationId}) AS actual_name,
    (SELECT email FROM retail_users WHERE id = ${target.id} AND organization_id = ${organizationId}) AS actual_email`
  if (
    !diagnostics
    || diagnostics.actual_role !== target.role
    || diagnostics.actual_active !== target.is_active
    || diagnostics.actual_name !== target.name
    || diagnostics.actual_email !== target.email
  ) {
    return { ok: false, status: 409, error: 'This staff account changed elsewhere. Refresh and try again.' }
  }
  if (ADMIN_ROLES.has(target.role) && target.is_active !== false && (!nextActive || !ADMIN_ROLES.has(nextRole)) && !diagnostics.other_admins) {
    return { ok: false, status: 400, error: 'At least one active administrator account is required.' }
  }
  return { ok: false, status: 409, error: 'This staff account could not be updated. Refresh and try again.' }
}

/** Deletes a staff account atomically, preserving sales/movement history and the last administrator. */
export async function deleteStaffAccountRecord(sql, { organizationId, target }) {
  const lockKey = `admin-users:${organizationId}`
  const [, deletedRows] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`,
    sql`WITH removable AS (
        SELECT u.id FROM retail_users u
        WHERE u.id = ${target.id} AND u.organization_id = ${organizationId}
          AND u.role = ${target.role} AND u.is_active IS NOT DISTINCT FROM ${target.is_active}
          AND (
            NOT (u.is_active = true AND u.role IN ('Owner', 'Super Admin', 'Administrator'))
            OR EXISTS (
              SELECT 1 FROM retail_users other
              WHERE other.organization_id = ${organizationId}
                AND other.id <> u.id AND other.is_active = true
                AND other.role IN ('Owner', 'Super Admin', 'Administrator')
            )
          )
          AND NOT EXISTS (SELECT 1 FROM retail_sales s WHERE s.cashier_id = u.id OR s.refunded_by = u.id)
          AND NOT EXISTS (SELECT 1 FROM retail_inventory_movements m WHERE m.actor_id = u.id)
      ), cleared_workspace AS (
        UPDATE retail_workspace_state SET updated_by = NULL
        WHERE updated_by IN (SELECT id FROM removable)
      ), cleared_legacy AS (
        UPDATE retail_state SET updated_by = NULL
        WHERE updated_by IN (SELECT id FROM removable)
      )
      DELETE FROM retail_users u WHERE u.id IN (SELECT id FROM removable) RETURNING u.id`,
  ])
  if (deletedRows[0]) return { ok: true }
  const [diagnostics] = await sql`SELECT
    (SELECT count(*)::int FROM retail_users WHERE organization_id = ${organizationId} AND id <> ${target.id} AND is_active = true AND role IN ('Owner', 'Super Admin', 'Administrator')) AS other_admins,
    (SELECT role FROM retail_users WHERE id = ${target.id} AND organization_id = ${organizationId}) AS actual_role,
    (SELECT is_active FROM retail_users WHERE id = ${target.id} AND organization_id = ${organizationId}) AS actual_active,
    EXISTS (SELECT 1 FROM retail_sales WHERE cashier_id = ${target.id} OR refunded_by = ${target.id}) AS sale_refs,
    EXISTS (SELECT 1 FROM retail_inventory_movements WHERE actor_id = ${target.id}) AS movement_refs`
  if (!diagnostics || diagnostics.actual_role === null || diagnostics.actual_role === undefined) {
    return { ok: false, status: 409, error: 'This staff account changed elsewhere. Refresh and try again.' }
  }
  if (diagnostics.actual_role !== target.role || diagnostics.actual_active !== target.is_active) {
    return { ok: false, status: 409, error: 'This staff account changed elsewhere. Refresh and try again.' }
  }
  if (diagnostics.sale_refs || diagnostics.movement_refs) {
    return { ok: false, status: 409, error: 'This staff member has recorded sales or inventory activity. Deactivate the account instead of deleting it.' }
  }
  if (ADMIN_ROLES.has(target.role) && target.is_active !== false && !diagnostics.other_admins) {
    return { ok: false, status: 400, error: 'At least one active administrator account is required.' }
  }
  return { ok: false, status: 409, error: 'This staff account could not be deleted. Refresh and try again.' }
}

async function currentUser(request, sql) {
  const token = parseCookies(request).cr_session
  if (!token) return null
  const rows = await sql`SELECT u.id, u.organization_id, u.email, u.name, u.role, u.profile, u.pin_hash, u.is_active
    FROM retail_sessions s JOIN retail_users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash(token)} AND s.expires_at > now() AND u.is_active = true`
  return rows[0] || null
}

function stateForUser(payload, user) {
  const parsed = parseJsonValue(payload)
  const state = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? structuredClone(parsed) : null
  if (!state) return null
  const readable = ADMIN_ROLES.has(user.role) ? FULL_STATE_FIELDS : STATE_READ_FIELDS[user.role] || new Set()
  for (const field of STATE_ARRAY_FIELDS) {
    if (!readable.has(field)) state[field] = []
  }
  if (user.role === 'Cashier' || user.role === 'Beauty Consultant') {
    state.heldSales = state.heldSales.filter((sale) => sale && sale.cashier === user.name)
  }
  state.user = publicUser(user)
  return state
}

function validateState(state) {
  return Boolean(state && typeof state === 'object' && state.version === STATE_VERSION && state.store && typeof state.store === 'object' && STATE_ARRAY_FIELDS.every((key) => Array.isArray(state[key])))
}

function sanitizeState(state, user) {
  const clean = structuredClone(state)
  clean.user = publicUser(user)
  return clean
}

function mergePermittedState(currentPayload, requestedState, user) {
  const current = currentPayload && typeof currentPayload === 'object' ? structuredClone(currentPayload) : null
  const writable = ADMIN_ROLES.has(user.role) ? FULL_STATE_FIELDS : STATE_WRITE_FIELDS[user.role] || new Set()
  if (!writable.size) return null
  if (ADMIN_ROLES.has(user.role)) return sanitizeState(requestedState, user)
  if (!current) return null
  for (const field of writable) {
    if (field === 'heldSales' && (user.role === 'Cashier' || user.role === 'Beauty Consultant')) {
      const others = (Array.isArray(current.heldSales) ? current.heldSales : []).filter((sale) => sale?.cashier !== user.name)
      const own = (Array.isArray(requestedState.heldSales) ? requestedState.heldSales : [])
        .filter((sale) => sale && typeof sale === 'object')
        .map((sale) => ({ ...sale, cashier: user.name }))
      current.heldSales = [...others, ...own]
      continue
    }
    current[field] = structuredClone(requestedState[field])
  }
  current.user = publicUser(user)
  return current
}

async function handle(request, response) {
  const sql = database()
  await ensureReady(sql)
  const url = new URL(request.url || '/', 'https://retail.local')
  const path = url.pathname.replace(/^\/api/, '') || '/'

  if (request.method === 'GET' && path === '/health') {
    await sql`SELECT 1`
    return send(response, 200, { status: 'ok', database: 'neon' })
  }

  if (request.method === 'POST' && path === '/auth/login') {
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    const password = String(body?.password || '')
    if (!email || !password) return send(response, 400, { error: 'Email and password are required.' })
    await enforceRateLimit(sql, { scope: 'login-ip', key: clientIp(request), limit: 10, windowSeconds: 15 * 60 })
    await enforceRateLimit(sql, { scope: 'login-email', key: email, limit: 5, windowSeconds: 15 * 60 })
    const rows = await sql`SELECT id, organization_id, email, name, role, profile, password_hash, pin_hash, is_active FROM retail_users WHERE email = ${email}`
    const user = rows[0]
    const passwordValid = await passwordMatches(password, user?.password_hash || DUMMY_PASSWORD_HASH)
    if (!user || !passwordValid) return send(response, 401, { error: 'Invalid email or password.' })
    if (user.is_active === false) return send(response, 401, { error: 'This account has been deactivated. Contact your store administrator.' })
    const session = await createSession(sql, user.id)
    return send(response, 200, { user: publicUser(user) }, { 'set-cookie': sessionCookie(session.token, session.expires) })
  }

  if (request.method === 'POST' && path === '/auth/pin-login') {
    const body = await readJson(request)
    const pin = String(body?.pin || '').trim()
    const email = String(body?.email || '').trim().toLowerCase()
    if (!/^\d{6}$/.test(pin)) return send(response, 400, { error: 'Enter your six-digit PIN.' })
    await enforceRateLimit(sql, { scope: 'pin-login-ip', key: clientIp(request), limit: 12, windowSeconds: 15 * 60 })
    if (email) await enforceRateLimit(sql, { scope: 'pin-login-email', key: email, limit: 6, windowSeconds: 15 * 60 })
    const rows = email
      ? await sql`SELECT id, organization_id, email, name, role, profile, pin_hash, is_active FROM retail_users WHERE email = ${email} AND is_active = true`
      : await sql`SELECT id, organization_id, email, name, role, profile, pin_hash, is_active FROM retail_users WHERE pin_hash IS NOT NULL AND is_active = true ORDER BY created_at ASC LIMIT 200`
    let user = null
    if (email) {
      const row = rows[0]
      if (row?.pin_hash && (await passwordMatches(pin, row.pin_hash))) user = row
    } else {
      const matched = []
      for (const row of rows) {
        if (row.pin_hash && (await passwordMatches(pin, row.pin_hash))) matched.push(row)
      }
      if (matched.length > 1) return send(response, 409, { error: 'This PIN matches more than one account. Sign in with your email and PIN instead.' })
      user = matched[0] || null
    }
    if (!user) return send(response, 401, { error: 'Incorrect PIN.' })
    const session = await createSession(sql, user.id)
    return send(response, 200, { user: publicUser(user) }, { 'set-cookie': sessionCookie(session.token, session.expires) })
  }

  if (request.method === 'POST' && path === '/auth/forgot-password') {
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    await enforceRateLimit(sql, { scope: 'forgot-password-ip', key: clientIp(request), limit: 5, windowSeconds: 15 * 60 })
    if (email) await enforceRateLimit(sql, { scope: 'forgot-password-email', key: email, limit: 3, windowSeconds: 15 * 60 })

    const appOrigin = resolveAppOrigin(request)
    if (email && receiptEmailConfigured() && appOrigin) {
      const rows = await sql`SELECT id, name, is_active FROM retail_users WHERE email = ${email} LIMIT 1`
      const account = rows[0]
      if (account && account.is_active !== false) {
        const token = randomBytes(32).toString('base64url')
        const hashedToken = tokenHash(token)
        const expires = new Date(Date.now() + 30 * 60 * 1000)
        await sql.transaction([
          sql`DELETE FROM retail_password_reset_tokens WHERE user_id = ${account.id} OR expires_at <= now()`,
          sql`INSERT INTO retail_password_reset_tokens (token_hash, user_id, expires_at) VALUES (${hashedToken}, ${account.id}, ${expires.toISOString()})`,
        ])
        const resetUrl = `${appOrigin}/reset-password?token=${encodeURIComponent(token)}`
        let delivered = false
        try {
          const providerResponse = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { authorization: `Bearer ${String(process.env.RESEND_API_KEY || '').trim()}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              from: receiptEmailFrom(),
              to: [email],
              subject: 'Reset your CR Cosmetics password',
              html: `<div style="font-family:Arial,sans-serif"><h2>Password reset</h2><p>Reset the password for ${escapeHtml(account.name || 'your CR Cosmetics account')}.</p><p><a href="${escapeHtml(resetUrl)}">Reset password</a></p><p>This link expires in 30 minutes.</p></div>`,
            }),
            signal: AbortSignal.timeout(12000),
          })
          delivered = providerResponse.ok
          if (!delivered) console.error('Password reset email provider error', providerResponse.status)
        } catch (error) {
          console.error('Password reset email provider error', error instanceof Error ? error.message : 'network failure')
        }
        if (!delivered) await sql`DELETE FROM retail_password_reset_tokens WHERE token_hash = ${hashedToken}`
      }
    } else if (email && receiptEmailConfigured() && !appOrigin) {
      console.error('Password reset email skipped: configure APP_URL for this deployment.')
    }
    return send(response, 200, { ok: true, message: 'If that account exists and can receive email, a password reset link has been sent.' })
  }

  if (request.method === 'POST' && path === '/auth/reset-password') {
    const body = await readJson(request)
    const token = String(body?.token || '').trim()
    const password = String(body?.password || '')
    if (!token) return send(response, 400, { error: 'This password reset link is invalid.' })
    if (password.length < 14) return send(response, 400, { error: 'Passwords must contain at least 14 characters.' })
    await enforceRateLimit(sql, { scope: 'reset-password-ip', key: clientIp(request), limit: 8, windowSeconds: 15 * 60 })
    const hashedToken = tokenHash(token)
    const hash = await passwordHash(password)
    const rows = await sql`
      WITH claimed AS (
        UPDATE retail_password_reset_tokens
        SET used_at = now()
        WHERE token_hash = ${hashedToken} AND used_at IS NULL AND expires_at > now()
        RETURNING user_id
      ), updated AS (
        UPDATE retail_users u
        SET password_hash = ${hash}, updated_at = now()
        FROM claimed c
        WHERE u.id = c.user_id
        RETURNING u.id
      ), sessions_removed AS (
        DELETE FROM retail_sessions WHERE user_id IN (SELECT id FROM updated)
      ), tokens_removed AS (
        DELETE FROM retail_password_reset_tokens
        WHERE user_id IN (SELECT user_id FROM claimed) AND token_hash <> ${hashedToken}
      )
      SELECT claimed.user_id FROM claimed JOIN updated ON updated.id = claimed.user_id`
    if (!rows[0]) return send(response, 400, { error: 'This password reset link is invalid or has expired.' })
    return send(response, 200, { ok: true })
  }

  if (request.method === 'POST' && path === '/auth/logout') {
    const token = parseCookies(request).cr_session
    if (token) await sql`DELETE FROM retail_sessions WHERE token_hash = ${tokenHash(token)}`
    return send(response, 200, { ok: true }, { 'set-cookie': clearSessionCookie })
  }

  const user = await currentUser(request, sql)
  if (!user) return send(response, 401, { error: 'Authentication required.' })

  if (request.method === 'GET' && path === '/auth/session') return send(response, 200, { user: publicUser(user) })

  if (request.method === 'PATCH' && path === '/profile') {
    const body = await readJson(request)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(response, 400, { error: 'Profile details are invalid.' })
    const nextProfile = parseProfile(user.profile)
    let name = user.name
    let email = user.email
    if ('name' in body) {
      name = String(body.name ?? '').trim()
      if (name.length < 2 || name.length > 120) return send(response, 400, { error: 'Enter a full name between 2 and 120 characters.' })
    }
    if ('email' in body) {
      email = String(body.email ?? '').trim().toLowerCase()
      if (!validEmail(email)) return send(response, 400, { error: 'Enter a valid email address.' })
    }
    for (const [field, maxLength] of [['jobTitle', 80], ['phone', 40], ['bio', 300]]) {
      if (!(field in body)) continue
      const value = body[field]
      if (value === null || value === undefined || String(value).trim() === '') {
        delete nextProfile[field]
        continue
      }
      const text = String(value).trim()
      if (text.length > maxLength) return send(response, 400, { error: `The ${field} value is too long.` })
      nextProfile[field] = text
    }
    if ('defaultRoute' in body) {
      if (!['/app/overview', '/pos'].includes(body.defaultRoute)) return send(response, 400, { error: 'Choose a valid default landing page.' })
      nextProfile.defaultRoute = body.defaultRoute
    }
    for (const field of ['compactSidebar', 'notifyLowStock', 'notifySales']) {
      if (!(field in body)) continue
      if (typeof body[field] !== 'boolean') return send(response, 400, { error: `${field} must be true or false.` })
      nextProfile[field] = body[field]
    }
    try {
      const [updated] = await sql`UPDATE retail_users
        SET name = ${name}, email = ${email}, profile = ${JSON.stringify(nextProfile)}::jsonb, updated_at = now()
        WHERE id = ${user.id}
        RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
      return send(response, 200, { user: publicUser(updated) })
    } catch (error) {
      if (error?.code === '23505') return send(response, 409, { error: 'Another account already uses that email address.' })
      throw error
    }
  }

  if (request.method === 'POST' && path === '/profile/password') {
    await enforceRateLimit(sql, { scope: 'password-change', key: user.id, limit: 10, windowSeconds: 15 * 60 })
    const body = await readJson(request)
    const currentPassword = String(body?.currentPassword || '')
    const newPassword = String(body?.newPassword || '')
    if (newPassword.length < 14) return send(response, 400, { error: 'New passwords must contain at least 14 characters.' })
    if (newPassword === currentPassword) return send(response, 400, { error: 'Choose a password different from your current one.' })
    const [row] = await sql`SELECT password_hash FROM retail_users WHERE id = ${user.id}`
    if (!row || !(await passwordMatches(currentPassword, row.password_hash))) {
      return send(response, 400, { error: 'Current password is incorrect.' })
    }
    const hash = await passwordHash(newPassword)
    const token = parseCookies(request).cr_session || ''
    await sql.transaction([
      sql`UPDATE retail_users SET password_hash = ${hash}, updated_at = now() WHERE id = ${user.id}`,
      sql`DELETE FROM retail_sessions WHERE user_id = ${user.id} AND token_hash <> ${tokenHash(token)}`,
    ])
    return send(response, 200, { ok: true })
  }

  if (request.method === 'POST' && path === '/profile/pin') {
    await enforceRateLimit(sql, { scope: 'pin-change', key: user.id, limit: 12, windowSeconds: 15 * 60 })
    const body = await readJson(request)
    const currentPassword = String(body?.currentPassword || '')
    const pin = String(body?.pin || '').trim()
    if (!/^\d{6}$/.test(pin)) return send(response, 400, { error: 'Enter a six-digit PIN using numbers only.' })
    if (/^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
      return send(response, 400, { error: 'Choose a less predictable six-digit PIN.' })
    }
    const [row] = await sql`SELECT password_hash FROM retail_users WHERE id = ${user.id}`
    if (!row || !(await passwordMatches(currentPassword, row.password_hash))) {
      return send(response, 400, { error: 'Current password is incorrect.' })
    }
    const peers = await sql`SELECT id, pin_hash FROM retail_users WHERE organization_id = ${user.organization_id} AND pin_hash IS NOT NULL AND id <> ${user.id}`
    for (const peer of peers) {
      if (peer.pin_hash && (await passwordMatches(pin, peer.pin_hash))) {
        return send(response, 409, { error: 'That PIN is already used by another team member. Choose a different PIN.' })
      }
    }
    const hash = await passwordHash(pin)
    const [updated] = await sql`UPDATE retail_users SET pin_hash = ${hash}, updated_at = now() WHERE id = ${user.id}
      RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
    return send(response, 200, { user: publicUser(updated) })
  }

  if (request.method === 'DELETE' && path === '/profile/pin') {
    await enforceRateLimit(sql, { scope: 'pin-change', key: user.id, limit: 12, windowSeconds: 15 * 60 })
    const body = await readJson(request)
    const currentPassword = String(body?.currentPassword || '')
    const [row] = await sql`SELECT password_hash FROM retail_users WHERE id = ${user.id}`
    if (!row || !(await passwordMatches(currentPassword, row.password_hash))) {
      return send(response, 400, { error: 'Current password is incorrect.' })
    }
    const [updated] = await sql`UPDATE retail_users SET pin_hash = NULL, updated_at = now() WHERE id = ${user.id}
      RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
    return send(response, 200, { user: publicUser(updated) })
  }

  if (request.method === 'POST' && path === '/profile/avatar') {
    await enforceRateLimit(sql, { scope: 'avatar-change', key: user.id, limit: 30, windowSeconds: 15 * 60 })
    const body = await readJson(request)
    const dataUrl = String(body?.dataUrl || '')
    if (!AVATAR_DATA_URL.test(dataUrl)) return send(response, 400, { error: 'Choose a valid image file in JPG, PNG, WebP, GIF, or AVIF format.' })
    if (dataUrl.length > AVATAR_MAX_LENGTH) return send(response, 400, { error: 'That profile photo is too large. Choose a smaller image.' })
    const nextProfile = { ...parseProfile(user.profile), avatar: dataUrl }
    const [updated] = await sql`UPDATE retail_users SET profile = ${JSON.stringify(nextProfile)}::jsonb, updated_at = now() WHERE id = ${user.id}
      RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
    return send(response, 200, { user: publicUser(updated) })
  }

  if (request.method === 'DELETE' && path === '/profile/avatar') {
    await enforceRateLimit(sql, { scope: 'avatar-change', key: user.id, limit: 30, windowSeconds: 15 * 60 })
    const nextProfile = parseProfile(user.profile)
    delete nextProfile.avatar
    const [updated] = await sql`UPDATE retail_users SET profile = ${JSON.stringify(nextProfile)}::jsonb, updated_at = now() WHERE id = ${user.id}
      RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
    return send(response, 200, { user: publicUser(updated) })
  }

  if (request.method === 'GET' && path === '/capabilities') {
    return send(response, 200, { emailReceipts: receiptEmailConfigured(), emailReceiptsFrom: receiptEmailConfigured() ? receiptEmailFrom() : undefined })
  }

  if (request.method === 'POST' && path === '/receipts/email') {
    if (!POS_ROLES.has(user.role) && !FINANCIAL_ROLES.has(user.role)) return send(response, 403, { error: 'Your role cannot email sale receipts.' })
    if (!receiptEmailConfigured()) {
      return send(response, 503, { error: 'Email receipts are not configured yet. Add RESEND_API_KEY and RECEIPT_FROM_EMAIL to the server environment.', code: 'EMAIL_NOT_CONFIGURED' })
    }
    await enforceRateLimit(sql, { scope: 'receipt-email', key: user.id, limit: 25, windowSeconds: 60 * 60 })
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    const saleId = String(body?.saleId || '').trim()
    const receiptNumber = String(body?.receiptNumber || '').trim()
    if (!validEmail(email)) return send(response, 400, { error: 'Enter a valid customer email address.' })
    if (!saleId && !receiptNumber) return send(response, 400, { error: 'Choose a receipt to email.' })
    const [sale] = await sql`SELECT s.id, s.receipt_number, s.cashier_name, s.customer_name, s.subtotal, s.discount, s.tax, s.total,
        s.payment_method, s.payment_amount, s.payment_reference, s.status, s.created_at,
        (SELECT COALESCE(json_agg(json_build_object('name', i.product_name, 'variant', i.variant_name, 'quantity', i.quantity, 'unitPrice', i.unit_price, 'lineTotal', i.line_total) ORDER BY i.product_name), '[]'::json)
         FROM retail_sale_items i WHERE i.sale_id = s.id) AS items
      FROM retail_sales s
      WHERE s.organization_id = ${user.organization_id}
        AND (${FINANCIAL_ROLES.has(user.role)} OR s.cashier_id = ${user.id})
        AND ((${saleId} <> '' AND s.id::text = ${saleId}) OR (${receiptNumber} <> '' AND s.receipt_number = ${receiptNumber}))
      LIMIT 1`
    if (!sale) return send(response, 404, { error: 'That sale receipt could not be found.' })
    const [stateRow] = await sql`SELECT payload->'store' AS store FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    const rawStore = stateRow?.store
    const store = rawStore && typeof rawStore === 'object' ? rawStore : {}
    const storeName = String(store.name || 'CR Cosmetics and Essentials').replace(/[\r\n]+/g, ' ').trim().slice(0, 160) || 'CR Cosmetics and Essentials'
    const currencyCode = String(store.currency || 'GHS').trim().slice(0, 12) || 'GHS'
    const currencyLabel = ({ GHS: 'GH₵', USD: '$', EUR: '€', NGN: '₦' })[currencyCode] || currencyCode
    const currency = escapeHtml(currencyLabel)
    const items = Array.isArray(sale.items) ? sale.items : []
    const itemRows = items.map((item) => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #eee;">${escapeHtml(item.name)}<br><span style="color:#777;font-size:12px;">${escapeHtml(item.variant)}</span></td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:center;">${Number(item.quantity)}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;">${currency} ${Number(item.unitPrice).toFixed(2)}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;">${currency} ${Number(item.lineTotal).toFixed(2)}</td>
      </tr>`).join('')
    const subject = `Receipt ${sale.receipt_number} from ${storeName}`
    const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f1f8;font-family:Arial,Helvetica,sans-serif;color:#2e2738;">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px;">
        <h1 style="margin:0 0 4px;font-size:20px;">${escapeHtml(storeName)}</h1>
        <p style="margin:0 0 16px;color:#6b6178;font-size:13px;">Receipt ${escapeHtml(sale.receipt_number)} · ${escapeHtml(new Date(sale.created_at).toLocaleString('en-GH'))}</p>
        <p style="margin:0 0 18px;font-size:13px;">Thank you for shopping with us${sale.customer_name ? `, ${escapeHtml(sale.customer_name)}` : ''}.</p>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr><th align="left" style="padding:0 0 6px;border-bottom:2px solid #62485e;">Item</th><th align="center" style="padding:0 0 6px;border-bottom:2px solid #62485e;">Qty</th><th align="right" style="padding:0 0 6px;border-bottom:2px solid #62485e;">Price</th><th align="right" style="padding:0 0 6px;border-bottom:2px solid #62485e;">Total</th></tr></thead>
          <tbody>${itemRows}</tbody>
        </table>
        <table style="width:100%;margin-top:12px;font-size:13px;">
          <tr><td>Subtotal</td><td align="right">${currency} ${Number(sale.subtotal).toFixed(2)}</td></tr>
          ${Number(sale.discount) ? `<tr><td>Discount</td><td align="right">-${currency} ${Number(sale.discount).toFixed(2)}</td></tr>` : ''}
          ${Number(sale.tax) ? `<tr><td>Tax</td><td align="right">${currency} ${Number(sale.tax).toFixed(2)}</td></tr>` : ''}
          <tr><td style="padding-top:8px;font-weight:bold;font-size:15px;">Total</td><td align="right" style="padding-top:8px;font-weight:bold;font-size:15px;">${currency} ${Number(sale.total).toFixed(2)}</td></tr>
          <tr><td>Payment</td><td align="right">${escapeHtml(sale.payment_method)}${sale.payment_reference ? ` · ${escapeHtml(sale.payment_reference)}` : ''}</td></tr>
        </table>
        <p style="margin:18px 0 0;color:#6b6178;font-size:12px;">${escapeHtml(store.address || '')}${store.phone ? ` · ${escapeHtml(store.phone)}` : ''}${store.email ? ` · ${escapeHtml(store.email)}` : ''}</p>
        ${store.receiptFooter ? `<p style="margin:8px 0 0;color:#6b6178;font-size:12px;">${escapeHtml(store.receiptFooter)}</p>` : ''}
      </div></body></html>`
    const text = [
      storeName,
      `Receipt ${sale.receipt_number}`,
      new Date(sale.created_at).toLocaleString('en-GH'),
      '',
      ...items.map((item) => `${Number(item.quantity)} x ${item.name} (${item.variant}) — ${currencyLabel} ${Number(item.lineTotal).toFixed(2)}`),
      '',
      `Subtotal: ${currencyLabel} ${Number(sale.subtotal).toFixed(2)}`,
      ...(Number(sale.discount) ? [`Discount: -${currencyLabel} ${Number(sale.discount).toFixed(2)}`] : []),
      ...(Number(sale.tax) ? [`Tax: ${currencyLabel} ${Number(sale.tax).toFixed(2)}`] : []),
      `Total: ${currencyLabel} ${Number(sale.total).toFixed(2)}`,
      `Payment: ${sale.payment_method}${sale.payment_reference ? ` (${sale.payment_reference})` : ''}`,
      '',
      [store.address, store.phone, store.email].filter(Boolean).join(' · '),
      store.receiptFooter || '',
    ].join('\n')
    let providerResponse
    try {
      providerResponse = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${String(process.env.RESEND_API_KEY || '').trim()}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: receiptEmailFrom(),
          to: [email],
          subject,
          html,
          text,
          ...(process.env.RECEIPT_REPLY_TO_EMAIL?.trim() ? { reply_to: process.env.RECEIPT_REPLY_TO_EMAIL.trim() } : {}),
        }),
        signal: AbortSignal.timeout(12000),
      })
    } catch {
      return send(response, 502, { error: 'The email provider could not be reached. Please try again.' })
    }
    if (!providerResponse.ok) {
      console.error('Receipt email provider error', providerResponse.status)
      return send(response, 502, { error: 'The email provider could not send the receipt. Please try again.' })
    }
    const delivery = await providerResponse.json().catch(() => ({}))
    return send(response, 200, { ok: true, id: delivery?.id || null })
  }

  if (request.method === 'GET' && path === '/catalog') {
    const limit = boundedInt(url.searchParams.get('limit'), 100, 1, 250)
    const rawCursor = url.searchParams.get('cursor') || ''
    if (rawCursor.length > 500) return send(response, 400, { error: 'The catalogue cursor is invalid.' })
    const cursor = rawCursor
    const rows = await sql`SELECT v.variant_id, v.product_id, v.product_name, v.brand, v.variant_name, v.sku, v.barcode, v.retail_price, v.active, i.stock_quantity
      FROM retail_variants v JOIN retail_inventory i ON i.organization_id = v.organization_id AND i.variant_id = v.variant_id
      WHERE v.organization_id = ${user.organization_id} AND v.variant_id > ${cursor}
      ORDER BY v.variant_id ASC LIMIT ${limit}`
    return send(response, 200, { items: rows.map((row) => ({ variantId: row.variant_id, productId: row.product_id, productName: row.product_name, brand: row.brand, variantName: row.variant_name, sku: row.sku, barcode: row.barcode, retailPrice: Number(row.retail_price), active: row.active, stock: Number(row.stock_quantity) })), nextCursor: rows.length === limit ? rows.at(-1).variant_id : null })
  }

  if (request.method === 'GET' && path === '/sales') {
    if (!FINANCIAL_ROLES.has(user.role)) return send(response, 403, { error: 'Your role cannot view store sales records.' })
    const limit = boundedInt(url.searchParams.get('limit'), 50, 1, 100)
    const rawCursor = url.searchParams.get('cursor') || ''
    let cursor = null
    if (rawCursor) {
      if (rawCursor.length > 80) return send(response, 400, { error: 'The sales cursor is invalid.' })
      const parsedCursor = new Date(rawCursor)
      if (Number.isNaN(parsedCursor.getTime())) return send(response, 400, { error: 'The sales cursor is invalid.' })
      cursor = parsedCursor.toISOString()
    }
    const rows = await sql`
      SELECT s.id, s.receipt_number, s.cashier_name, s.customer_name, s.subtotal, s.discount, s.tax, s.total,
             s.payment_method, s.payment_amount, s.payment_reference, s.status, s.created_at,
             s.refund_amount, s.refund_reason, s.refund_method, s.refunded_at,
             COALESCE((
               SELECT json_agg(json_build_object(
                 'productId', i.product_id,
                 'variantId', i.variant_id,
                 'name', i.product_name,
                 'brand', i.brand,
                 'variant', i.variant_name,
                 'price', i.unit_price,
                 'quantity', i.quantity,
                 'lineTotal', i.line_total,
                 'refundedQuantity', i.refunded_quantity
               ) ORDER BY i.product_id, i.variant_id)
               FROM retail_sale_items i
               WHERE i.sale_id = s.id
             ), '[]'::json) AS items
      FROM retail_sales s
      WHERE s.organization_id = ${user.organization_id}
        AND (${cursor}::timestamptz IS NULL OR s.created_at < ${cursor}::timestamptz)
      ORDER BY s.created_at DESC
      LIMIT ${limit}`
    const itemsFor = (raw) => {
      const list = parseJsonValue(raw)
      if (!Array.isArray(list)) return []
      return list.filter((item) => item && typeof item === 'object').map((item) => ({
        productId: item.productId, variantId: item.variantId, name: item.name, brand: item.brand,
        variant: item.variant, price: Number(item.price), quantity: Number(item.quantity), lineTotal: Number(item.lineTotal),
        refundedQuantity: Number(item.refundedQuantity) || 0,
      }))
    }
    return send(response, 200, {
      items: rows.map((row) => ({
        id: row.id,
        receiptNumber: row.receipt_number,
        cashier: row.cashier_name,
        customerName: row.customer_name || undefined,
        items: itemsFor(row.items),
        subtotal: Number(row.subtotal),
        discount: Number(row.discount),
        tax: Number(row.tax),
        total: Number(row.total),
        payment: { method: row.payment_method, amount: Number(row.payment_amount), reference: row.payment_reference || undefined },
        status: row.status,
        syncStatus: 'Synced',
        createdAt: row.created_at,
        ...(row.refund_amount !== null && row.refund_amount !== undefined ? {
          refundAmount: Number(row.refund_amount),
          refundReason: row.refund_reason || undefined,
          refundMethod: row.refund_method || undefined,
          refundedAt: row.refunded_at || undefined,
        } : {}),
      })),
      nextCursor: rows.length === limit ? rows.at(-1).created_at : null,
    })
  }

  if (request.method === 'POST' && path === '/sales') {
    if (!POS_ROLES.has(user.role)) return send(response, 403, { error: 'Your role cannot create POS sales.' })
    await enforceRateLimit(sql, { scope: 'sale-create', key: user.id, limit: 60, windowSeconds: 60 })
    const body = await readJson(request)
    const rawItems = Array.isArray(body?.items) ? body.items : []
    if (rawItems.length > MAX_SALE_LINES) return send(response, 400, { error: 'A sale cannot contain more than 500 lines.' })
    const items = []
    for (const item of rawItems) {
      const variantId = String(item?.variantId || '').trim()
      const quantity = Number(item?.quantity)
      if (!variantId || variantId.length > 200) return send(response, 400, { error: 'Each sale line needs a valid product variant.' })
      if (!Number.isSafeInteger(quantity) || quantity <= 0) return send(response, 400, { error: 'Sale quantities must be positive whole numbers.' })
      if (quantity > MAX_LINE_QUANTITY) return send(response, 400, { error: 'Sale quantities are too large.' })
      items.push({ variant_id: variantId, quantity })
    }
    const payment = body?.payment && typeof body.payment === 'object' ? body.payment : null
    const method = String(payment?.method || '')
    if (!items.length || !['Cash', 'Mobile Money', 'Card', 'Bank Transfer'].includes(method)) return send(response, 400, { error: 'A valid payment and at least one item are required.' })
    const discount = Number(body?.discount ?? 0)
    const tax = Number(body?.tax ?? 0)
    const rawAmount = payment?.amount
    const paymentAmount = rawAmount === undefined || rawAmount === null || rawAmount === '' ? 0 : Number(rawAmount)
    if (!Number.isFinite(discount) || discount < 0 || discount > MAX_MONEY) return send(response, 400, { error: 'Enter a valid discount amount.' })
    if (!Number.isFinite(tax) || tax < 0 || tax > MAX_MONEY) return send(response, 400, { error: 'Enter a valid tax amount.' })
    if (!Number.isFinite(paymentAmount) || paymentAmount < 0 || paymentAmount > MAX_MONEY) return send(response, 400, { error: 'Enter a valid payment amount.' })
    const customerName = String(body?.customerName || '').trim().slice(0, 200)
    const paymentReference = String(payment?.reference || '').trim().slice(0, 120)
    const createdAt = new Date()
    const receiptNumber = `CR-${String(createdAt.getUTCFullYear()).slice(-2)}${String(createdAt.getUTCMonth() + 1).padStart(2, '0')}${String(createdAt.getUTCDate()).padStart(2, '0')}-${randomBytes(3).toString('hex').toUpperCase()}`
    const saleId = randomUUID()
    let sale
    try {
      ;[sale] = await sql`SELECT * FROM retail_complete_sale(${user.organization_id}, ${saleId}, ${user.id}, ${user.name}, ${receiptNumber}, ${customerName}, ${JSON.stringify(items)}::jsonb, ${JSON.stringify({ method, amount: paymentAmount, reference: paymentReference })}::jsonb, ${discount}, ${tax})`
    } catch (error) {
      const message = String(error?.message || '')
      if (/Product is unavailable|Insufficient stock|Invalid sale total|A sale must contain items/.test(message)) {
        return send(response, 409, { error: message })
      }
      throw error
    }
    const variantIds = items.map((item) => item.variant_id)
    const [stock] = await sql.transaction([
      sql`SELECT variant_id, stock_quantity FROM retail_inventory WHERE organization_id = ${user.organization_id} AND variant_id = ANY(${variantIds}::text[])`,
    ])
    const revision = sale.revision
    return send(response, 201, {
      sale: {
        id: sale.sale_id,
        receiptNumber: sale.receipt_number,
        cashier: user.name,
        customerName: customerName || undefined,
        subtotal: Number(sale.subtotal),
        discount,
        tax,
        total: Number(sale.total),
        payment: { method, amount: paymentAmount || Number(sale.total), reference: paymentReference || undefined },
        status: 'Completed',
        syncStatus: 'Synced',
        createdAt: sale.created_at,
      },
      stock: stock.map((entry) => ({ variantId: entry.variant_id, stock: Number(entry.stock_quantity) })),
      ...(revision !== undefined && revision !== null ? { revision: Number(revision) } : {}),
    })
  }

  if (request.method === 'POST' && path === '/sales/refund') {
    if (!MANAGER_ROLES.has(user.role)) {
      return send(response, 403, { error: 'A manager or administrator must process refunds.' })
    }
    await enforceRateLimit(sql, { scope: 'sale-refund', key: user.id, limit: 60, windowSeconds: 60 })
    const body = await readJson(request)
    const saleIdInput = String(body?.saleId || '').trim()
    const receiptInput = String(body?.receiptNumber || '').trim()
    if (!saleIdInput && !receiptInput) return send(response, 400, { error: 'Choose the sale to refund.' })
    if (saleIdInput.length > 80 || receiptInput.length > 80) return send(response, 400, { error: 'The sale reference is invalid.' })
    const restock = body?.restock !== false
    const reason = String(body?.reason || '').trim().slice(0, 200)
    const refundMethod = ['Original payment', 'Cash', 'Store credit'].includes(String(body?.refundMethod || '')) ? String(body.refundMethod) : 'Original payment'
    let requestedItems = []
    if (Array.isArray(body?.items) && body.items.length) {
      if (body.items.length > 500) return send(response, 400, { error: 'Too many return lines were supplied.' })
      const quantities = new Map()
      for (const raw of body.items) {
        const variantId = String(raw?.variantId || '').trim()
        const qty = Number(raw?.quantity)
        if (!variantId || variantId.length > 200) return send(response, 400, { error: 'A returned item is invalid.' })
        if (!Number.isSafeInteger(qty) || qty <= 0) return send(response, 400, { error: 'Return quantities must be positive whole numbers.' })
        if (qty > MAX_LINE_QUANTITY) return send(response, 400, { error: 'Return quantities are too large.' })
        const nextQty = (quantities.get(variantId) || 0) + qty
        if (nextQty > MAX_LINE_QUANTITY) return send(response, 400, { error: 'Return quantities are too large.' })
        quantities.set(variantId, nextQty)
      }
      requestedItems = Array.from(quantities, ([variantId, quantity]) => ({ variantId, quantity }))
    }

    const [dbSale] = await sql`SELECT s.id, s.receipt_number, s.cashier_name, s.customer_name, s.subtotal, s.discount, s.tax, s.total,
        s.payment_method, s.status, s.created_at,
        (SELECT COALESCE(json_agg(json_build_object(
          'variantId', i.variant_id, 'productId', i.product_id, 'name', i.product_name, 'brand', i.brand,
          'variant', i.variant_name, 'price', i.unit_price, 'quantity', i.quantity, 'lineTotal', i.line_total
        ) ORDER BY i.product_id, i.variant_id), '[]'::json)
         FROM retail_sale_items i WHERE i.sale_id = s.id) AS items
      FROM retail_sales s
      WHERE s.organization_id = ${user.organization_id}
        AND ((${saleIdInput} <> '' AND s.id::text = ${saleIdInput}) OR (${receiptInput} <> '' AND s.receipt_number = ${receiptInput}))
      LIMIT 1`

    if (dbSale) {
      const parsedItems = parseJsonValue(dbSale.items)
      const items = Array.isArray(parsedItems) ? parsedItems.filter((item) => item && typeof item === 'object') : []
      const returned = requestedItems.length ? requestedItems : items.map((item) => ({ variantId: item.variantId, quantity: Number(item.quantity) }))
      let result
      try {
        ;[result] = await sql`SELECT * FROM retail_refund_sale(${user.organization_id}, ${dbSale.id}::uuid, ${user.id}, ${user.name}, ${JSON.stringify(requestedItems)}::jsonb, ${restock}, ${reason}, ${refundMethod})`
      } catch (error) {
        const message = String(error?.message || '')
        if (/Sale not found/.test(message)) return send(response, 404, { error: 'That sale receipt could not be found.' })
        if (/already been refunded|cannot be refunded|Invalid return quantity|not part of this sale|exceeds the quantity sold|Inventory record missing/.test(message)) {
          return send(response, 409, { error: message })
        }
        throw error
      }
      const variantIds = returned.map((item) => item.variantId)
      const stockRows = variantIds.length
        ? await sql`SELECT variant_id, stock_quantity FROM retail_inventory WHERE organization_id = ${user.organization_id} AND variant_id = ANY(${variantIds}::text[])`
        : []
      const stockMap = new Map(stockRows.map((row) => [row.variant_id, Number(row.stock_quantity)]))
      const refundAmount = roundMoney(result.refund_amount)
      const unitsReturned = Number(result.units_returned) || 0
      return send(response, 200, {
        saleId: dbSale.id,
        receiptNumber: dbSale.receipt_number,
        refundAmount,
        unitsReturned,
        status: result.sale_status,
        stock: Array.from(stockMap, ([variantId, stock]) => ({ variantId, stock })),
        ...(result.revision !== undefined && result.revision !== null ? { revision: Number(result.revision) } : {}),
      })
    }

    // Historical live-export sales can exist only inside the workspace snapshot.
    const [stateRows] = await sql`SELECT payload FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    if (!stateRows[0]) return send(response, 404, { error: 'That sale receipt could not be found.' })
    const snapshot = parseJsonValue(stateRows[0].payload)
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      return send(response, 500, { error: 'The workspace snapshot is invalid.' })
    }
    const wsSale = (Array.isArray(snapshot.sales) ? snapshot.sales : []).find((entry) => (
      entry && ((saleIdInput && entry.id === saleIdInput) || (receiptInput && entry.receiptNumber === receiptInput))
    ))
    if (!wsSale) return send(response, 404, { error: 'That sale receipt could not be found.' })
    if (wsSale.status === 'Refunded') return send(response, 409, { error: 'This sale has already been refunded.' })
    if (wsSale.status !== 'Completed' && wsSale.status !== 'Partially refunded') return send(response, 409, { error: 'This sale cannot be refunded.' })
    const wsItems = Array.isArray(wsSale.items) ? wsSale.items : []
    const purchasedById = new Map(wsItems.map((item) => [item.variantId, item]))
    const remainingById = new Map(wsItems.map((item) => [
      item.variantId,
      Math.max(0, Number(item.quantity) - (Number(item.refundedQuantity) || 0)),
    ]))
    const returnMap = new Map()
    if (!requestedItems.length) {
      for (const item of wsItems) {
        const remaining = remainingById.get(item.variantId) || 0
        if (remaining > 0) returnMap.set(item.variantId, remaining)
      }
      if (!returnMap.size) return send(response, 409, { error: 'This sale has already been refunded.' })
    } else {
      for (const item of requestedItems) {
        const purchased = purchasedById.get(item.variantId)
        if (!purchased) return send(response, 409, { error: 'A returned item is not part of this sale.' })
        if (item.quantity > (remainingById.get(item.variantId) || 0)) {
          return send(response, 409, { error: 'Return quantity exceeds the quantity sold.' })
        }
        returnMap.set(item.variantId, item.quantity)
      }
    }
    const unitsReturned = Array.from(returnMap.values()).reduce((sum, quantity) => sum + quantity, 0)
    const remainingTotal = roundMoney(Math.max(0, Number(wsSale.total || 0) - Number(wsSale.refundAmount || 0)))
    const allRefundedAfter = wsItems.every((item) => (
      (Number(item.refundedQuantity) || 0) + (returnMap.get(item.variantId) || 0) >= Number(item.quantity)
    ))
    let refundAmount = Array.from(returnMap).reduce((sum, [variantId, quantity]) => sum + Number(purchasedById.get(variantId)?.price || 0) * quantity, 0)
    refundAmount = roundMoney(allRefundedAfter ? remainingTotal : Math.min(refundAmount, remainingTotal))
    const now = new Date().toISOString()
    const stockMap = new Map()
    const insertedMovementIds = []
    let stockUpdated = false
    if (restock && returnMap.size) {
      const updates = await sql.transaction(Array.from(returnMap, ([variantId, quantity]) => (
        sql`UPDATE retail_inventory SET stock_quantity = stock_quantity + ${quantity}, updated_at = now()
          WHERE organization_id = ${user.organization_id} AND variant_id = ${variantId}
          RETURNING variant_id, stock_quantity`
      )))
      const movementQueries = []
      for (const rows of updates) {
        const row = rows[0]
        if (!row) continue
        const after = Number(row.stock_quantity)
        const quantity = returnMap.get(row.variant_id)
        const movementId = randomUUID()
        insertedMovementIds.push(movementId)
        stockMap.set(row.variant_id, after)
        movementQueries.push(sql`INSERT INTO retail_inventory_movements (id, organization_id, variant_id, change_quantity, before_quantity, after_quantity, movement_type, reference, actor_id)
          VALUES (${movementId}, ${user.organization_id}, ${row.variant_id}, ${quantity}, ${after - quantity}, ${after}, 'Return', ${wsSale.receiptNumber}, ${user.id})`)
      }
      if (movementQueries.length) await sql.transaction(movementQueries)
      stockUpdated = stockMap.size > 0
    }
    let revision
    let finalStatus = allRefundedAfter ? 'Refunded' : 'Partially refunded'
    let finalRefundAmount = refundAmount
    try {
      const mutation = await mutateWorkspace(sql, user.organization_id, user.id, (payload) => {
        const target = (Array.isArray(payload.sales) ? payload.sales : []).find((entry) => entry && (entry.id === wsSale.id || entry.receiptNumber === wsSale.receiptNumber))
        if (!target || target.status === 'Refunded' || (target.status !== 'Completed' && target.status !== 'Partially refunded')) {
          throw Object.assign(new Error('This sale has already been refunded.'), { status: 409 })
        }
        const targetItems = Array.isArray(target.items) ? target.items : []
        for (const [variantId, quantity] of returnMap) {
          const item = targetItems.find((entry) => entry && entry.variantId === variantId)
          const remaining = item ? Math.max(0, Number(item.quantity) - (Number(item.refundedQuantity) || 0)) : 0
          if (!item || quantity > remaining) throw Object.assign(new Error('This sale changed while refunding. Refresh and try again.'), { status: 409 })
        }
        const updatedItems = targetItems.map((item) => {
          const quantity = returnMap.get(item?.variantId)
          if (!quantity) return item
          return {
            ...item,
            refundedQuantity: Math.min(Number(item.quantity), (Number(item.refundedQuantity) || 0) + quantity),
          }
        })
        const targetAllRefunded = updatedItems.every((item) => (Number(item.refundedQuantity) || 0) >= Number(item.quantity))
        const targetRemaining = roundMoney(Math.max(0, Number(target.total || 0) - Number(target.refundAmount || 0)))
        const targetRefund = roundMoney(targetAllRefunded
          ? targetRemaining
          : Math.min(targetRemaining, Array.from(returnMap).reduce((sum, [variantId, quantity]) => (
              sum + Number(targetItems.find((entry) => entry?.variantId === variantId)?.price || 0) * quantity
            ), 0)))
        finalStatus = targetAllRefunded ? 'Refunded' : 'Partially refunded'
        finalRefundAmount = targetRefund
        const movements = Array.isArray(payload.inventoryMovements) ? payload.inventoryMovements : []
        const newMovements = restock ? Array.from(returnMap, ([variantId, quantity], index) => {
          let productName = ''
          let variantName = ''
          for (const product of Array.isArray(payload.products) ? payload.products : []) {
            const variant = Array.isArray(product.variants) ? product.variants.find((entry) => entry.id === variantId) : null
            if (variant) { productName = product.name; variantName = variant.name; break }
          }
          const after = stockMap.get(variantId)
          return {
            id: `mov-ret-${Date.now()}-${index}-${variantId}`,
            createdAt: now,
            product: productName,
            variant: variantName,
            type: 'Return',
            before: typeof after === 'number' ? after - quantity : 0,
            changed: quantity,
            after: typeof after === 'number' ? after : quantity,
            user: user.name,
            reference: wsSale.receiptNumber,
          }
        }) : []
        target.items = updatedItems
        target.status = finalStatus
        target.refundAmount = roundMoney(Math.min(Number(target.total || 0), Number(target.refundAmount || 0) + targetRefund))
        target.refundReason = reason
        target.refundMethod = refundMethod
        target.refundedAt = now
        payload.products = (Array.isArray(payload.products) ? payload.products : []).map((product) => ({
          ...product,
          variants: (Array.isArray(product.variants) ? product.variants : []).map((variant) => (
            stockMap.has(variant.id) ? { ...variant, stock: stockMap.get(variant.id) } : variant
          )),
        }))
        payload.inventoryMovements = [...newMovements, ...movements].slice(0, 5000)
        payload.auditLogs = [{
          id: randomUUID(),
          createdAt: now,
          actor: user.name,
          action: `Refund issued (${unitsReturned} unit${unitsReturned === 1 ? '' : 's'} · ${reason || 'Refund'})`,
          module: 'Sales',
          entity: wsSale.receiptNumber,
          device: 'Store terminal',
        }, ...(Array.isArray(payload.auditLogs) ? payload.auditLogs : [])].slice(0, 500)
        return {}
      })
      revision = mutation.revision
    } catch (error) {
      if (stockUpdated) {
        const rollback = Array.from(returnMap, ([variantId, quantity]) => (
          sql`UPDATE retail_inventory SET stock_quantity = GREATEST(0, stock_quantity - ${quantity}), updated_at = now()
            WHERE organization_id = ${user.organization_id} AND variant_id = ${variantId}`
        ))
        if (insertedMovementIds.length) {
          rollback.push(sql`DELETE FROM retail_inventory_movements
            WHERE organization_id = ${user.organization_id} AND id = ANY(${insertedMovementIds}::uuid[])`)
        }
        await sql.transaction(rollback)
      }
      if (error?.status === 409) return send(response, 409, { error: error.message || 'This sale changed while refunding.' })
      throw error
    }
    return send(response, 200, {
      saleId: wsSale.id,
      receiptNumber: wsSale.receiptNumber,
      refundAmount: finalRefundAmount,
      unitsReturned,
      status: finalStatus,
      stock: Array.from(stockMap, ([variantId, stock]) => ({ variantId, stock })),
      revision,
    })
  }

  if (request.method === 'POST' && path === '/shifts/close') {
    if (!MANAGER_ROLES.has(user.role)) {
      return send(response, 403, { error: 'A manager or administrator must close the register shift.' })
    }
    await enforceRateLimit(sql, { scope: 'shift-close', key: user.id, limit: 30, windowSeconds: 60 * 60 })
    const body = await readJson(request)
    const countedCash = Number(body?.countedCash)
    if (!Number.isFinite(countedCash) || countedCash < 0) return send(response, 400, { error: 'Enter the physical cash counted in the drawer.' })
    const notes = String(body?.notes || '').trim()
    if (notes.length > 240) return send(response, 400, { error: 'Shift notes must be 240 characters or fewer.' })
    let payloadShift = null
    let reportNumber = ''
    const closedAt = new Date().toISOString()
    const outcome = await mutateWorkspace(sql, user.organization_id, user.id, async (payload) => {
      const shifts = Array.isArray(payload.shifts) ? payload.shifts : []
      const openShift = shifts.find((entry) => entry && entry.status === 'OPEN')
      const now = new Date()
      let periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
      const openedAt = openShift?.openedAt ? new Date(openShift.openedAt) : null
      if (openedAt && !Number.isNaN(openedAt.getTime()) && openedAt.getTime() <= now.getTime()) {
        periodStart = openedAt
      } else if (!openShift) {
        const lastClosed = shifts
          .filter((entry) => entry && entry.closedAt && entry.status !== 'OPEN')
          .map((entry) => new Date(entry.closedAt))
          .filter((date) => !Number.isNaN(date.getTime()) && date.getTime() <= now.getTime())
          .sort((a, b) => b.getTime() - a.getTime())[0]
        if (lastClosed && lastClosed.getTime() > periodStart.getTime()) periodStart = lastClosed
      }
      const periodSales = await sql`SELECT payment_method, total, status FROM retail_sales
        WHERE organization_id = ${user.organization_id} AND created_at >= ${periodStart.toISOString()}::timestamptz`
      const periodRefunds = await sql`SELECT r.amount, r.method AS refund_method, s.payment_method AS original_method
        FROM retail_sale_refunds r JOIN retail_sales s ON s.id = r.sale_id
        WHERE r.organization_id = ${user.organization_id} AND r.created_at >= ${periodStart.toISOString()}::timestamptz`
      const byMethod = { Cash: 0, 'Mobile Money': 0, Card: 0, 'Bank Transfer': 0 }
      for (const sale of periodSales) {
        if (sale.payment_method in byMethod) byMethod[sale.payment_method] += Number(sale.total)
      }
      let refundsTotal = 0
      for (const refund of periodRefunds) {
        const amount = Number(refund.amount) || 0
        refundsTotal += amount
        const effectiveMethod = refund.refund_method === 'Original payment' ? refund.original_method : refund.refund_method
        if (effectiveMethod in byMethod) byMethod[effectiveMethod] -= amount
      }
      const grossSales = roundMoney(periodSales.reduce((sum, sale) => sum + Number(sale.total), 0) - refundsTotal)
      const openingCash = openShift ? Number(openShift.openingCash) || 0 : 0
      const expectedCash = roundMoney(openingCash + byMethod.Cash)
      const actualCash = roundMoney(countedCash)
      const difference = roundMoney(actualCash - expectedCash)
      reportNumber = `ZR-${closedAt.slice(2, 10).replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`
      payloadShift = {
        id: openShift?.id || randomUUID(),
        deviceId: openShift?.deviceId || 'store-terminal',
        cashier: openShift?.cashier || user.name,
        status: 'CLOSED',
        openingCash: roundMoney(openingCash),
        expectedCash,
        actualCash,
        difference,
        openedAt: openShift?.openedAt || periodStart.toISOString(),
        closedAt,
        ...(notes ? { notes } : {}),
        reportNumber,
        completedSales: periodSales.filter((sale) => sale.status !== 'Refunded').length,
        grossSales,
        cashSales: roundMoney(byMethod.Cash),
        mobileMoneySales: roundMoney(byMethod['Mobile Money']),
        cardSales: roundMoney(byMethod.Card),
        bankTransferSales: roundMoney(byMethod['Bank Transfer']),
      }
      payload.shifts = openShift
        ? shifts.map((entry) => (entry?.id === openShift.id ? payloadShift : entry)).slice(0, 100)
        : [payloadShift, ...shifts].slice(0, 100)
      const currencyCode = String(payload.store?.currency || 'GHS').trim().slice(0, 12) || 'GHS'
      const currencyLabel = ({ GHS: 'GH₵', USD: '$', EUR: '€', NGN: '₦' })[currencyCode] || currencyCode
      const audit = {
        id: randomUUID(),
        createdAt: closedAt,
        actor: user.name,
        action: `Shift closed · ${reportNumber}`,
        module: 'Sales',
        entity: reportNumber,
        device: 'Store terminal',
        detail: `Expected ${currencyLabel} ${expectedCash.toFixed(2)}, counted ${currencyLabel} ${actualCash.toFixed(2)}, variance ${currencyLabel} ${difference.toFixed(2)}`,
      }
      payload.auditLogs = [audit, ...(Array.isArray(payload.auditLogs) ? payload.auditLogs : [])].slice(0, 500)
      return { audit }
    })
    return send(response, 200, {
      shift: payloadShift,
      reportNumber,
      auditLog: outcome.audit,
      revision: outcome.revision,
    })
  }

  if (request.method === 'GET' && path === '/admin/users') {
    if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
    const users = await sql`SELECT id, organization_id, email, name, role, profile, pin_hash, is_active, created_at, updated_at FROM retail_users WHERE organization_id = ${user.organization_id} ORDER BY name ASC`
    return send(response, 200, { users: users.map((entry) => ({ ...publicUser(entry), createdAt: entry.created_at, updatedAt: entry.updated_at })) })
  }

  if (request.method === 'POST' && path === '/admin/users') {
    if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
    await enforceRateLimit(sql, { scope: 'admin-create-user', key: user.id, limit: 20, windowSeconds: 60 * 60 })
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    const name = String(body?.name || '').trim()
    const role = String(body?.role || '')
    const password = String(body?.password || '')
    if (!validEmail(email) || name.length < 2 || name.length > 120) return send(response, 400, { error: 'Provide a valid name and email address.' })
    if (!ROLES.has(role)) return send(response, 400, { error: 'The selected role is not valid.' })
    if (password.length < 14) return send(response, 400, { error: 'New passwords must contain at least 14 characters.' })
    const account = { id: randomUUID(), organizationId: user.organization_id, email, name, role, passwordHash: await passwordHash(password) }
    try {
      await sql`INSERT INTO retail_users (id, organization_id, email, name, role, password_hash) VALUES (${account.id}, ${account.organizationId}, ${account.email}, ${account.name}, ${account.role}, ${account.passwordHash})`
    } catch (error) {
      if (error?.code === '23505') return send(response, 409, { error: 'An account already uses that email address.' })
      throw error
    }
    return send(response, 201, { user: publicUser(account) })
  }

  const adminUserIdMatch = path.match(/^\/admin\/users\/([^/]+)$/)
  if (adminUserIdMatch) {
    const targetId = adminUserIdMatch[1]
    if (!UUID_PATTERN.test(targetId)) return send(response, 404, { error: 'Staff account not found.' })
    if (request.method === 'PATCH') {
      if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
      await enforceRateLimit(sql, { scope: 'admin-update-user', key: user.id, limit: 120, windowSeconds: 60 * 60 })
      const [target] = await sql`SELECT id, organization_id, email, name, role, profile, pin_hash, is_active
        FROM retail_users WHERE id = ${targetId} AND organization_id = ${user.organization_id}`
      if (!target) return send(response, 404, { error: 'Staff account not found.' })
      const body = await readJson(request)
      if (!body || typeof body !== 'object' || Array.isArray(body)) return send(response, 400, { error: 'The account update is invalid.' })
      let nextName = target.name
      let nextEmail = target.email
      let nextRole = target.role
      let nextActive = target.is_active !== false
      if ('name' in body) {
        nextName = String(body.name ?? '').trim()
        if (nextName.length < 2 || nextName.length > 120) return send(response, 400, { error: 'Enter a full name between 2 and 120 characters.' })
      }
      if ('email' in body) {
        nextEmail = String(body.email ?? '').trim().toLowerCase()
        if (!validEmail(nextEmail)) return send(response, 400, { error: 'Enter a valid email address.' })
      }
      if ('role' in body) {
        nextRole = String(body.role ?? '')
        if (!ROLES.has(nextRole)) return send(response, 400, { error: 'The selected role is not valid.' })
      }
      if ('isActive' in body) {
        if (typeof body.isActive !== 'boolean') return send(response, 400, { error: 'Account status must be active or inactive.' })
        nextActive = body.isActive
      }
      if (target.id === user.id && (!nextActive || !ADMIN_ROLES.has(nextRole))) {
        return send(response, 400, { error: 'You cannot deactivate or remove administrator access from your own account.' })
      }
      try {
        const outcome = await updateStaffAccountRecord(sql, {
          organizationId: user.organization_id,
          target,
          nextName,
          nextEmail,
          nextRole,
          nextActive,
        })
        if (!outcome.ok) return send(response, outcome.status, { error: outcome.error })
        return send(response, 200, { user: publicUser(outcome.user) })
      } catch (error) {
        if (error?.code === '23505') return send(response, 409, { error: 'Another account already uses that email address.' })
        throw error
      }
    }
    if (request.method === 'DELETE') {
      if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
      await enforceRateLimit(sql, { scope: 'admin-delete-user', key: user.id, limit: 60, windowSeconds: 60 * 60 })
      const [target] = await sql`SELECT id, organization_id, role, is_active FROM retail_users WHERE id = ${targetId} AND organization_id = ${user.organization_id}`
      if (!target) return send(response, 404, { error: 'Staff account not found.' })
      if (target.id === user.id) return send(response, 400, { error: 'You cannot delete the account you are signed in with.' })
      const outcome = await deleteStaffAccountRecord(sql, {
        organizationId: user.organization_id,
        target,
      })
      if (!outcome.ok) return send(response, outcome.status, { error: outcome.error })
      return send(response, 200, { ok: true })
    }
  }

  if (request.method === 'GET' && path === '/state') {
    const [row] = await sql`SELECT revision, payload, updated_at FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    const state = stateForUser(row?.payload, user)
    if (state && canAdministerUsers(user)) {
      const staffRows = await sql`SELECT u.id, u.name, u.email, u.role, u.is_active,
          (SELECT count(*)::int FROM retail_sales s
            WHERE s.organization_id = u.organization_id AND s.cashier_id = u.id AND s.status = 'Completed') AS sales
        FROM retail_users u
        WHERE u.organization_id = ${user.organization_id}
        ORDER BY u.name ASC`
      state.staff = staffRows.map((member) => ({
        id: member.id,
        name: member.name,
        email: member.email,
        role: member.role,
        store: state.store?.name || 'CR Cosmetics',
        status: member.is_active === false ? 'Inactive' : 'Active',
        sales: Number(member.sales) || 0,
      }))
    }
    return send(response, 200, { state, revision: Number(row?.revision || 0), updatedAt: row?.updated_at || null, user: publicUser(user) })
  }

  if (request.method === 'PUT' && path === '/state') {
    const writable = ADMIN_ROLES.has(user.role) ? FULL_STATE_FIELDS : STATE_WRITE_FIELDS[user.role] || new Set()
    if (!writable.size) return send(response, 403, { error: 'Your role cannot modify this workspace state.' })
    await enforceRateLimit(sql, { scope: 'state-write', key: user.id, limit: 180, windowSeconds: 60 })
    const body = await readJson(request)
    if (!validateState(body?.state)) return send(response, 400, { error: 'The state payload is invalid.' })
    const expectedRevision = Number(request.headers['if-match'])
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return send(response, 428, { error: 'An If-Match revision is required.' })
    const existing = await sql`SELECT payload FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    const current = parseJsonValue(existing[0]?.payload)
    const payload = mergePermittedState(current, body.state, user)
    if (!payload) return send(response, 409, { error: 'The workspace has not been initialised yet. Ask an administrator to sign in first.' })
    // Saving state and projecting the sellable catalogue happen in one database
    // transaction, so a failed projection can never leave POS stock or variants stale.
    const [saved] = await sql`SELECT * FROM retail_save_workspace(
      ${user.organization_id}::uuid,
      ${expectedRevision}::bigint,
      ${JSON.stringify(payload)}::jsonb,
      ${user.id}::uuid,
      ${writable.has('products')}
    )`
    if (!saved) return send(response, 409, { error: 'This record changed elsewhere. Refresh and try again.' })
    return send(response, 200, { revision: Number(saved.revision), updatedAt: saved.updated_at })
  }

  return send(response, 404, { error: 'Not found.' })
}

export default async function handler(request, response) {
  try {
    await handle(request, response)
  } catch (error) {
    console.error(error)
    if (response.headersSent || response.writableEnded) return
    const headers = error?.retryAfter ? { 'retry-after': String(error.retryAfter) } : undefined
    send(response, error?.status || 500, { error: error?.status ? error.message : 'The server could not complete the request.' }, headers)
  }
}

export {
  boundedInt,
  ensureBootstrapUser,
  ensureOrganizations,
  mergePermittedState,
  migrate,
  parseCookies,
  parseOrigin,
  parseProfile,
  publicUser,
  resolveAppOrigin,
  stateForUser,
  validateState,
}
