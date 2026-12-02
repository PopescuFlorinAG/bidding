-- 0002_indexes.sql — Performance indexes for scheduler sweeps, profile, ban replay, and notifications.

CREATE INDEX IF NOT EXISTS lots_status_starts_idx
  ON lots (status, starts_at);

CREATE INDEX IF NOT EXISTS lots_status_ends_idx
  ON lots (status, ends_at);

CREATE INDEX IF NOT EXISTS lots_winning_bidder_idx
  ON lots (winning_bidder_id);

CREATE INDEX IF NOT EXISTS lots_seller_idx
  ON lots (seller_id);

CREATE INDEX IF NOT EXISTS watchlist_lot_notify_idx
  ON watchlist (lot_id, ending_soon_notified);

CREATE INDEX IF NOT EXISTS bids_bidder_idx
  ON bids (bidder_id);

CREATE INDEX IF NOT EXISTS notifications_participant_created_idx
  ON notifications (participant_id, created_at);
