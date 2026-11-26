-- server/db/migrations/0001_init.sql
-- Initial schema for P17 — Live Auctions with Proxy Bidding & Anti-Sniping
-- (D-002, D-004, D-006–D-010)
--
-- Apply with: npm run db:migrate
-- Idempotent: wrapped in a _migrations tracking table.

-- ---------------------------------------------------------------------------
-- Custom enum types
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE lot_status AS ENUM ('upcoming', 'live', 'closed', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE settlement_status AS ENUM ('pending', 'paid', 'handed_over', 'unsold');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE increment_mode AS ENUM ('fixed', 'tiered');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE photo_source_type AS ENUM ('upload', 'url');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_type AS ENUM ('outbid', 'ending_soon_10m', 'won');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- 1. rooms
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rooms (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                        TEXT NOT NULL,
  title                       TEXT NOT NULL,
  admin_pin_hash              TEXT NOT NULL,
  default_anti_sniping_minutes INTEGER NOT NULL DEFAULT 2
                                CHECK (default_anti_sniping_minutes >= 0),
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT rooms_code_ux UNIQUE (code)
);

-- ---------------------------------------------------------------------------
-- 2. participants
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS participants (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id             UUID NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
  nickname            TEXT NOT NULL,
  anon_label          TEXT NOT NULL,
  session_token_hash  TEXT NOT NULL,
  recovery_code       TEXT NOT NULL,
  is_admin            BOOLEAN NOT NULL DEFAULT false,
  is_banned           BOOLEAN NOT NULL DEFAULT false,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT participants_session_token_ux UNIQUE (session_token_hash),
  CONSTRAINT participants_room_nickname_ux UNIQUE (room_id, nickname),
  CONSTRAINT participants_room_anon_label_ux UNIQUE (room_id, anon_label),
  CONSTRAINT participants_room_recovery_code_ux UNIQUE (room_id, recovery_code)
);

-- ---------------------------------------------------------------------------
-- 3. lots
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lots (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id             UUID NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
  seller_id           UUID NOT NULL REFERENCES participants (id),
  title               TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  starting_price      INTEGER NOT NULL CHECK (starting_price >= 1),
  current_price       INTEGER NOT NULL CHECK (current_price >= 1),
  winning_bidder_id   UUID REFERENCES participants (id),
  increment_mode      increment_mode NOT NULL DEFAULT 'fixed',
  fixed_increment     INTEGER NOT NULL DEFAULT 1 CHECK (fixed_increment >= 1),
  anti_sniping_minutes INTEGER NOT NULL DEFAULT 2 CHECK (anti_sniping_minutes >= 0),
  starts_at           TIMESTAMPTZ NOT NULL,
  ends_at             TIMESTAMPTZ NOT NULL,
  status              lot_status NOT NULL DEFAULT 'upcoming',
  settlement_status   settlement_status NOT NULL DEFAULT 'unsold',
  paid_at             TIMESTAMPTZ,
  handed_over_at      TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT lots_ends_after_starts CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS lots_room_status_ends_idx
  ON lots (room_id, status, ends_at);

-- ---------------------------------------------------------------------------
-- 4. lot_photos
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lot_photos (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lot_id        UUID NOT NULL REFERENCES lots (id) ON DELETE CASCADE,
  source_type   photo_source_type NOT NULL,
  external_url  TEXT,
  mime_type     TEXT,
  -- Max 5 MB per upload (D-006)
  byte_size     INTEGER CHECK (byte_size IS NULL OR byte_size <= 5242880),
  data          BYTEA,
  -- 0–4 (max 5 photos per lot, D-006)
  sort_order    INTEGER NOT NULL CHECK (sort_order BETWEEN 0 AND 4),

  CONSTRAINT lot_photos_lot_sort_ux UNIQUE (lot_id, sort_order),
  CONSTRAINT lot_photos_upload_requires_data
    CHECK (source_type <> 'upload' OR data IS NOT NULL),
  CONSTRAINT lot_photos_url_requires_external_url
    CHECK (source_type <> 'url' OR external_url IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- 5. bids
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bids (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lot_id                UUID NOT NULL REFERENCES lots (id) ON DELETE CASCADE,
  bidder_id             UUID NOT NULL REFERENCES participants (id),
  amount                INTEGER NOT NULL CHECK (amount >= 1),
  -- Nullable: set on initiating/challenging bids for D-009 ban replay (approved 2026-11-26)
  submitted_max_amount  INTEGER,
  is_auto_proxy         BOOLEAN NOT NULL DEFAULT false,
  is_voided             BOOLEAN NOT NULL DEFAULT false,
  sequence_no           INTEGER NOT NULL CHECK (sequence_no >= 1),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT bids_lot_seq_ux UNIQUE (lot_id, sequence_no)
);

CREATE INDEX IF NOT EXISTS bids_lot_voided_seq_idx
  ON bids (lot_id, is_voided, sequence_no);

-- ---------------------------------------------------------------------------
-- 6. proxy_bids
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS proxy_bids (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lot_id      UUID NOT NULL REFERENCES lots (id) ON DELETE CASCADE,
  bidder_id   UUID NOT NULL REFERENCES participants (id),
  max_amount  INTEGER NOT NULL CHECK (max_amount >= 1),
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT proxy_bids_lot_bidder_ux UNIQUE (lot_id, bidder_id)
);

-- ---------------------------------------------------------------------------
-- 7. watchlist
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS watchlist (
  participant_id        UUID NOT NULL REFERENCES participants (id) ON DELETE CASCADE,
  lot_id                UUID NOT NULL REFERENCES lots (id) ON DELETE CASCADE,
  ending_soon_notified  BOOLEAN NOT NULL DEFAULT false,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (participant_id, lot_id)
);

-- ---------------------------------------------------------------------------
-- 8. notifications
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id  UUID NOT NULL REFERENCES participants (id) ON DELETE CASCADE,
  lot_id          UUID NOT NULL REFERENCES lots (id) ON DELETE CASCADE,
  type            notification_type NOT NULL,
  message         TEXT NOT NULL,
  read_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_participant_read_created_idx
  ON notifications (participant_id, read_at, created_at DESC);
