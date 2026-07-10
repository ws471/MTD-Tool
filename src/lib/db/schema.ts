import { randomUUID } from "node:crypto";
import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  jsonb,
  date,
  primaryKey,
  unique,
} from "drizzle-orm/pg-core";

/**
 * Schema per brief section 5.2 (Postgres) plus workbook_cache (v1.3).
 * Every table uses an app-generated UUID primary key rather than a
 * database extension (gen_random_uuid), so the schema applies on any
 * Postgres without pgcrypto, including pglite in tests.
 */
const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => randomUUID());

export const users = pgTable("users", {
  id: id(),
  googleSub: text("google_sub").notNull().unique(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  workbookId: text("workbook_id"), // set once the workbook is created (4.2)
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const searchAccounts = pgTable("search_accounts", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  encryptedAppPassword: text("encrypted_app_password").notNull(),
  status: text("status", { enum: ["active", "error", "disabled"] })
    .notNull()
    .default("active"),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
});

export const taxYears = pgTable(
  "tax_years",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    year: text("year").notNull(), // e.g. "2026-27"
    basis: text("basis", { enum: ["annual", "quarterly"] }).notNull(),
  },
  // A UNIQUE constraint, not a second primary key — `id` above is already
  // the primary key (see the module doc comment's app-generated-UUID
  // convention). This just stops a user getting two rows for one tax
  // year. Real Postgres rejects two primaryKey() calls on one table
  // (42P16); caught only once this schema was pushed to a real Postgres
  // engine (see DECISIONS.md "Environment" — the pglite offline test's
  // hand-written DDL had already (correctly) used UNIQUE here, but
  // schema.ts itself had drifted to primaryKey(), so the offline test
  // never caught the mismatch).
  (t) => [unique("tax_years_user_year_pk").on(t.userId, t.year)],
);

export const csvMappings = pgTable("csv_mappings", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  headerFingerprint: text("header_fingerprint").notNull(),
  columnMap: jsonb("column_map").notNull().$type<CsvColumnMap>(),
  signConvention: text("sign_convention", {
    enum: ["debits_positive", "debits_negative"],
  }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type CsvColumnMap = {
  date: number;
  description: number;
  amount: number;
  accountType: "current" | "credit_card";
  /**
   * transactionType + signConvention are cached alongside the column
   * indices so a saved mapping reconstructs the FULL ColumnMap
   * (src/lib/csv/types.ts) and a matching second file imports silently
   * without re-inferring (section 6.3). Without them, a reloaded mapping
   * couldn't drop internal transfers or apply the right debit sign.
   * (transactionType is absent for credit-card layouts that have no type
   * column.) jsonb shape only — no DDL migration.
   */
  transactionType?: number;
  signConvention: "debits_positive" | "debits_negative";
};

export const senderFingerprints = pgTable("sender_fingerprints", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  senderDomainOrAddress: text("sender_domain_or_address").notNull(),
  vendor: text("vendor"),
  isTransactional: text("is_transactional", {
    enum: ["transactional", "not_transactional", "unknown"],
  })
    .notNull()
    .default("unknown"),
  lastSeen: timestamp("last_seen", { withTimezone: true }).notNull().defaultNow(),
});

export const extractionTemplates = pgTable("extraction_templates", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  sender: text("sender").notNull(),
  template: jsonb("template").notNull().$type<ExtractionTemplateShape>(),
  successCount: integer("success_count").notNull().default(0),
  lastUsed: timestamp("last_used", { withTimezone: true }).notNull().defaultNow(),
});

export type ExtractionTemplateShape = {
  amountLocation: string;
  dateLocation: string;
  vendorLocation: string;
  /**
   * Cached from the sender's first successful AI parse (section 6.2 step
   * 4). vendor + direction are what let a repeat message from this sender
   * skip AI entirely on a later scan: vendor fills the transaction row
   * directly, and direction lets the pipeline filter a revenue-notice
   * sender (section 6.7) without re-consulting AI. Both must round-trip
   * through Postgres or that cross-run cost/behaviour saving is lost —
   * see src/lib/mail/pipeline.ts ExtractionTemplate.
   */
  vendor: string | null;
  direction: "expense" | "revenue";
  notes?: string;
};

export const classificationCache = pgTable("classification_cache", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  normalisedVendor: text("normalised_vendor").notNull(),
  decision: text("decision", { enum: ["business", "personal", "not_sure"] }).notNull(),
  sa103Box: integer("sa103_box"),
  source: text("source", { enum: ["rules", "ai", "manual"] }).notNull(),
});

export const scanCheckpoints = pgTable("scan_checkpoints", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  searchAccountId: text("search_account_id")
    .notNull()
    .references(() => searchAccounts.id, { onDelete: "cascade" }),
  month: text("month").notNull(), // "YYYY-MM"
  status: text("status", { enum: ["pending", "partial", "done"] })
    .notNull()
    .default("pending"),
  messagesRead: integer("messages_read").notNull().default(0),
  transactionalFound: integer("transactional_found").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["catch_up_import", "triage_stage1"] }).notNull(),
  label: text("label").notNull(),
  stateJson: jsonb("state_json").notNull().$type<Record<string, unknown>>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const scanLog = pgTable("scan_log", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  messageRef: text("message_ref").notNull(),
  sender: text("sender").notNull(),
  subjectHash: text("subject_hash").notNull(),
  action: text("action", { enum: ["kept", "discarded"] }).notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const questionnaire = pgTable("questionnaire", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  tradeStartDate: date("trade_start_date"),
  preTradingFlag: boolean("pre_trading_flag").notNull().default(false),
  worksFromHomeHoursBand: text("works_from_home_hours_band", {
    enum: ["none", "25-50", "51-100", "101+"],
  }),
  hasVehicle: boolean("has_vehicle"),
  accountingBasis: text("accounting_basis", { enum: ["cash"] }).notNull().default("cash"),
  studentLoanPlan: text("student_loan_plan", {
    enum: ["none", "1", "2", "4", "postgrad"],
  }),
  pensionContributionsPersonal: boolean("pension_contributions_personal"),
});

/** App's read cache of the workbook (5.2, added v1.1). */
export const workbookCache = pgTable(
  "workbook_cache",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tab: text("tab", {
      enum: ["transactions", "revenue", "vendor_rules", "sa103_boxes", "summary"],
    }).notNull(),
    rowsJson: jsonb("rows_json").notNull().$type<Record<string, string>[]>(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.tab], name: "workbook_cache_pk" })],
);
