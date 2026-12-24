import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, pgEnum, pgTable, real, serial, text, timestamp, type AnyPgColumn } from "drizzle-orm/pg-core";
import { SITE_STATUSES, STAGES } from "../lib/constants";

export const stage = pgEnum("stage", STAGES);
export const siteStatus = pgEnum("site_status", SITE_STATUSES);
const at = (name: string) => timestamp(name, { withTimezone: true });

export const leads = pgTable("leads", {
  id: serial().primaryKey(),
  /** Where the record came from. sourceId stops an import from adding it twice. */
  source: text().notNull(),
  sourceId: text("source_id").unique(),
  /** Other source records of the same business, so that none of them is imported as a second lead. */
  aliases: text().array().notNull().default(sql`'{}'::text[]`),
  sourceDate: text("source_date"),
  /** How sure the source is that the business is still open, from 0 to 1. */
  confidence: real(),
  name: text().notNull(),
  /** A key from config/categories.json. "category" is the finer type inside it, such as "Pizza restaurant". */
  sector: text(),
  category: text(),
  city: text(),
  address: text(),
  lat: doublePrecision(),
  lng: doublePrecision(),
  phone: text(),
  email: text(),
  website: text(),
  /** The address is only a guess, taken from the domain of the email. The next check confirms or removes it. */
  websiteGuessed: boolean("website_guessed").notNull().default(false),
  /** A branch without its own website listing points to the lead whose website covers it, and takes over that verdict. */
  siteOf: integer("site_of").references((): AnyPgColumn => leads.id, { onDelete: "set null" }),
  facebook: text(),
  /** Number of addresses the business is listed at. */
  branches: integer().notNull().default(1),
  siteStatus: siteStatus("site_status").notNull().default("unchecked"),
  findings: text().array().notNull().default(sql`'{}'::text[]`),
  siteCheckedAt: at("site_checked_at"),
  /** A person set the verdict, so automatic checks leave it alone. */
  siteByHand: boolean("site_by_hand").notNull().default(false),
  /** Did a person see signs that the business is running? Null means that nobody has looked. It never changes the website verdict. */
  active: boolean(),
  /** What showed it, such as "last post Dec 2026". */
  activity: text(),
  stage: stage().notNull().default("new"),
  notes: text(),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [index().on(t.stage), index().on(t.siteStatus), index().on(t.city, t.sector), index().on(t.siteOf)]);

export const siteChecks = pgTable("site_checks", {
  id: serial().primaryKey(),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  status: siteStatus().notNull(),
  httpStatus: integer("http_status"),
  finalUrl: text("final_url"),
  findings: text().array().notNull(),
  checkedAt: at("checked_at").notNull().defaultNow(),
}, (t) => [index().on(t.leadId)]);

export const stageEvents = pgTable("stage_events", {
  id: serial().primaryKey(),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  from: stage("from_stage"),
  to: stage("to_stage").notNull(),
  at: at("at").notNull().defaultNow(),
}, (t) => [index().on(t.leadId)]);

export type Lead = typeof leads.$inferSelect;
export type StageEvent = typeof stageEvents.$inferSelect;
