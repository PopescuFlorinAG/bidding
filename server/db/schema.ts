// server/db/schema.ts
// Drizzle ORM table definitions for all 8 normalized tables (D-002, D-004, D-006–D-010).
// Constraints enforced both here (Drizzle checks/unique) and in the SQL migration.
import {
  boolean,
  customType,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------------------
// Custom bytea type (Drizzle doesn't ship one yet)
// ---------------------------------------------------------------------------
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------
export const lotStatusEnum = pgEnum('lot_status', [
  'upcoming',
  'live',
  'closed',
  'cancelled',
]);

export const settlementStatusEnum = pgEnum('settlement_status', [
  'pending',
  'paid',
  'handed_over',
  'unsold',
]);

export const incrementModeEnum = pgEnum('increment_mode', ['fixed', 'tiered']);

export const photoSourceTypeEnum = pgEnum('photo_source_type', ['upload', 'url']);

export const notificationTypeEnum = pgEnum('notification_type', [
  'outbid',
  'ending_soon_10m',
  'won',
]);

// ---------------------------------------------------------------------------
// 1. rooms
// ---------------------------------------------------------------------------
export const rooms = pgTable('rooms', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  adminPinHash: text('admin_pin_hash').notNull(),
  defaultAntiSnipingMinutes: integer('default_anti_sniping_minutes')
    .notNull()
    .default(2),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// 2. participants
// ---------------------------------------------------------------------------
export const participants = pgTable(
  'participants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    nickname: text('nickname').notNull(),
    anonLabel: text('anon_label').notNull(),
    sessionTokenHash: text('session_token_hash').notNull().unique(),
    recoveryCode: text('recovery_code').notNull(),
    isAdmin: boolean('is_admin').notNull().default(false),
    isBanned: boolean('is_banned').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('participants_room_nickname_ux').on(t.roomId, t.nickname),
    uniqueIndex('participants_room_anon_label_ux').on(t.roomId, t.anonLabel),
    uniqueIndex('participants_room_recovery_code_ux').on(t.roomId, t.recoveryCode),
  ],
);

// ---------------------------------------------------------------------------
// 3. lots
// ---------------------------------------------------------------------------
export const lots = pgTable(
  'lots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => participants.id),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    startingPrice: integer('starting_price').notNull(),
    currentPrice: integer('current_price').notNull(),
    winningBidderId: uuid('winning_bidder_id').references(() => participants.id),
    incrementMode: incrementModeEnum('increment_mode').notNull().default('fixed'),
    fixedIncrement: integer('fixed_increment').notNull().default(1),
    antiSnipingMinutes: integer('anti_sniping_minutes').notNull().default(2),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    status: lotStatusEnum('status').notNull().default('upcoming'),
    settlementStatus: settlementStatusEnum('settlement_status')
      .notNull()
      .default('unsold'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    handedOverAt: timestamp('handed_over_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('lots_room_status_ends_idx').on(t.roomId, t.status, t.endsAt),
    index('lots_status_starts_idx').on(t.status, t.startsAt),
    index('lots_status_ends_idx').on(t.status, t.endsAt),
    index('lots_winning_bidder_idx').on(t.winningBidderId),
    index('lots_seller_idx').on(t.sellerId),
  ],
);

// ---------------------------------------------------------------------------
// 4. lot_photos
// ---------------------------------------------------------------------------
export const lotPhotos = pgTable(
  'lot_photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => lots.id, { onDelete: 'cascade' }),
    sourceType: photoSourceTypeEnum('source_type').notNull(),
    externalUrl: text('external_url'),
    mimeType: text('mime_type'),
    byteSize: integer('byte_size'),
    data: bytea('data'),
    sortOrder: integer('sort_order').notNull(),
  },
  (t) => [
    uniqueIndex('lot_photos_lot_sort_ux').on(t.lotId, t.sortOrder),
  ],
);

// ---------------------------------------------------------------------------
// 5. bids
// ---------------------------------------------------------------------------
export const bids = pgTable(
  'bids',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => lots.id, { onDelete: 'cascade' }),
    bidderId: uuid('bidder_id')
      .notNull()
      .references(() => participants.id),
    amount: integer('amount').notNull(),
    // Nullable: set on initiating/challenging bid rows so D-009 ban replay can
    // reconstruct proxy state without schema migration later.
    submittedMaxAmount: integer('submitted_max_amount'),
    isAutoProxy: boolean('is_auto_proxy').notNull().default(false),
    isVoided: boolean('is_voided').notNull().default(false),
    sequenceNo: integer('sequence_no').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bids_lot_seq_ux').on(t.lotId, t.sequenceNo),
    index('bids_lot_voided_seq_idx').on(t.lotId, t.isVoided, t.sequenceNo),
    index('bids_bidder_idx').on(t.bidderId),
  ],
);

// ---------------------------------------------------------------------------
// 6. proxy_bids
// ---------------------------------------------------------------------------
export const proxyBids = pgTable(
  'proxy_bids',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => lots.id, { onDelete: 'cascade' }),
    bidderId: uuid('bidder_id')
      .notNull()
      .references(() => participants.id),
    maxAmount: integer('max_amount').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('proxy_bids_lot_bidder_ux').on(t.lotId, t.bidderId),
  ],
);

// ---------------------------------------------------------------------------
// 7. watchlist
// ---------------------------------------------------------------------------
export const watchlist = pgTable(
  'watchlist',
  {
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participants.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => lots.id, { onDelete: 'cascade' }),
    endingSoonNotified: boolean('ending_soon_notified').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.participantId, t.lotId] }),
    index('watchlist_lot_notify_idx').on(t.lotId, t.endingSoonNotified),
  ],
);

// ---------------------------------------------------------------------------
// 8. notifications
// ---------------------------------------------------------------------------
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participants.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => lots.id, { onDelete: 'cascade' }),
    type: notificationTypeEnum('type').notNull(),
    message: text('message').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('notifications_participant_read_created_idx').on(
      t.participantId,
      t.readAt,
      t.createdAt,
    ),
    index('notifications_participant_created_idx').on(
      t.participantId,
      t.createdAt,
    ),
  ],
);
