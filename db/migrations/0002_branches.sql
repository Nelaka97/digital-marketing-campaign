ALTER TABLE "leads" ADD COLUMN "site_of" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_site_of_leads_id_fk" FOREIGN KEY ("site_of") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leads_site_of_index" ON "leads" USING btree ("site_of");