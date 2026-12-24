ALTER TYPE "public"."site_status" ADD VALUE 'unlisted' BEFORE 'unchecked';--> statement-breakpoint
ALTER TYPE "public"."site_status" ADD VALUE 'closed' BEFORE 'ok';--> statement-breakpoint
ALTER TYPE "public"."site_status" ADD VALUE 'unclear' BEFORE 'ok';--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "confidence" real;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "sector" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "website_guessed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "branches" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "site_by_hand" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "leads_city_sector_index" ON "leads" USING btree ("city","sector");--> statement-breakpoint
-- Everything collected before this point was a Riga restaurant.
UPDATE "leads" SET "sector" = 'restaurants' WHERE "source" LIKE 'Overture%';--> statement-breakpoint
-- Verdicts that a person set are the ones with wording the checker never writes, or that a second check replaced.
UPDATE "leads" l SET "site_by_hand" = true WHERE EXISTS (
	SELECT 1 FROM unnest(l."findings") f WHERE f !~ '^(No secure connection, so|Not set up for phone|Uses Flash|Built with HTML tags|Copyright line still says \d{4}$|Runs on old software \(|Uses a JavaScript library|The home page (is almost empty|returns error)|No description for Google|The address only forwards|The domain is for sale|The address shows a parked, suspended|Browsers block it|The server refuses connections|The server did not answer within|The domain does not lead anywhere|The site blocks automatic checks|Could not be checked|The check )'
) OR (SELECT count(DISTINCT c."status") FROM "site_checks" c WHERE c."lead_id" = l."id") > 1;
