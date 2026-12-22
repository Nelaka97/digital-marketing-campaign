import { sql } from "drizzle-orm";
import { doublePrecision, index, integer, pgEnum, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { SITE_STATUSES, STAGES } from "../lib/constants";

export const stage = pgEnum("stage", STAGES);
export const siteStatus = pgEnum("site_status", SITE_STATUSES);
const at = (name: string) => timestamp(name, { withTimezone: true });

export const leads = pgTable("leads", {
  id: serial().primaryKey(),
  /** Where the record came from. sourceId stops an import from adding it twice. */
  source: text().notNull(),
  sourceId: text("source_id").unique(),
  sourceDate: text("source_date"),
  name: text().notNull(),
  category: text(),
  city: text(),
  address: text(),
  lat: doublePrecision(),
  lng: doublePrecision(),
  phone: text(),
  email: text(),
  website: text(),
  facebook: text(),
  siteStatus: siteStatus("site_status").notNull().default("unchecked"),
  findings: text().array().notNull().default(sql`'{}'::text[]`),
  siteCheckedAt: at("site_checked_at"),
  stage: stage().notNull().default("new"),
  notes: text(),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [index().on(t.stage), index().on(t.siteStatus)]);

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
