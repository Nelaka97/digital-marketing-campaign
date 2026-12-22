CREATE TYPE "public"."site_status" AS ENUM('none', 'down', 'outdated', 'unchecked', 'ok');--> statement-breakpoint
CREATE TYPE "public"."stage" AS ENUM('new', 'reviewed', 'shortlisted', 'contacted', 'replied', 'won', 'lost');--> statement-breakpoint
CREATE TABLE "leads" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"source_id" text,
	"source_date" text,
	"name" text NOT NULL,
	"category" text,
	"city" text,
	"address" text,
	"lat" double precision,
	"lng" double precision,
	"phone" text,
	"email" text,
	"website" text,
	"facebook" text,
	"site_status" "site_status" DEFAULT 'unchecked' NOT NULL,
	"findings" text[] DEFAULT '{}'::text[] NOT NULL,
	"site_checked_at" timestamp with time zone,
	"stage" "stage" DEFAULT 'new' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leads_source_id_unique" UNIQUE("source_id")
);
--> statement-breakpoint
CREATE TABLE "site_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"status" "site_status" NOT NULL,
	"http_status" integer,
	"final_url" text,
	"findings" text[] NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stage_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"from_stage" "stage",
	"to_stage" "stage" NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_checks" ADD CONSTRAINT "site_checks_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_events" ADD CONSTRAINT "stage_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leads_stage_index" ON "leads" USING btree ("stage");--> statement-breakpoint
CREATE INDEX "leads_site_status_index" ON "leads" USING btree ("site_status");--> statement-breakpoint
CREATE INDEX "site_checks_lead_id_index" ON "site_checks" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "stage_events_lead_id_index" ON "stage_events" USING btree ("lead_id");