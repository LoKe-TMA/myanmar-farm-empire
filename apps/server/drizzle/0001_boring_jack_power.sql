CREATE TABLE "processed_outbox_events" (
	"outbox_id" uuid PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"consumer_name" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processed_outbox_events_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "farm_tiles" DROP CONSTRAINT "farm_tiles_occupancy_consistency_chk";--> statement-breakpoint
DROP INDEX "transactional_outbox_unprocessed_idx";--> statement-breakpoint
ALTER TABLE "farm_tiles" ADD COLUMN "plot_id" uuid;--> statement-breakpoint
ALTER TABLE "farm_tiles" ADD COLUMN "building_id" uuid;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "status" text DEFAULT 'PENDING' NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "max_attempts" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "locked_by" text;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "failed_at" timestamp with time zone;--> statement-breakpoint
DO $$
DECLARE
	bad_type_count integer;
	bad_null_count integer;
	invalid_plot_count integer;
	duplicate_plot_count integer;
	invalid_building_count integer;
BEGIN
	SELECT COUNT(*) INTO bad_type_count
	FROM "farm_tiles"
	WHERE "occupancy_type" NOT IN ('EMPTY', 'PLOT', 'BUILDING', 'DECORATION');
	IF bad_type_count > 0 THEN
		RAISE EXCEPTION 'Migration 0001 aborted: % farm_tiles row(s) have unsupported occupancy_type values', bad_type_count;
	END IF;

	SELECT COUNT(*) INTO bad_null_count
	FROM "farm_tiles"
	WHERE ("occupancy_type" = 'EMPTY' AND "occupant_id" IS NOT NULL)
	   OR ("occupancy_type" <> 'EMPTY' AND "occupant_id" IS NULL);
	IF bad_null_count > 0 THEN
		RAISE EXCEPTION 'Migration 0001 aborted: % farm_tiles row(s) have inconsistent occupancy_type vs occupant_id', bad_null_count;
	END IF;

	SELECT COUNT(*) INTO invalid_plot_count
	FROM "farm_tiles" ft
	LEFT JOIN "farm_plots" fp
	  ON fp."id" = ft."occupant_id"
	 AND fp."player_id" = ft."player_id"
	 AND fp."player_region_id" = ft."player_region_id"
	WHERE ft."occupancy_type" = 'PLOT'
	  AND fp."id" IS NULL;
	IF invalid_plot_count > 0 THEN
		RAISE EXCEPTION 'Migration 0001 aborted: % PLOT farm_tiles row(s) reference missing or cross-owner/cross-region farm_plots', invalid_plot_count;
	END IF;

	SELECT COUNT(*) INTO duplicate_plot_count
	FROM (
		SELECT "occupant_id"
		FROM "farm_tiles"
		WHERE "occupancy_type" = 'PLOT'
		GROUP BY "occupant_id"
		HAVING COUNT(*) > 1
	) dup;
	IF duplicate_plot_count > 0 THEN
		RAISE EXCEPTION 'Migration 0001 aborted: % farm_plots entity/entities are referenced by multiple farm_tiles', duplicate_plot_count;
	END IF;

	SELECT COUNT(*) INTO invalid_building_count
	FROM "farm_tiles" ft
	LEFT JOIN "farm_buildings" fb
	  ON fb."id" = ft."occupant_id"
	 AND fb."player_id" = ft."player_id"
	 AND fb."player_region_id" = ft."player_region_id"
	WHERE ft."occupancy_type" IN ('BUILDING', 'DECORATION')
	  AND fb."id" IS NULL;
	IF invalid_building_count > 0 THEN
		RAISE EXCEPTION 'Migration 0001 aborted: % BUILDING/DECORATION farm_tiles row(s) reference missing or cross-owner/cross-region farm_buildings', invalid_building_count;
	END IF;
END $$;--> statement-breakpoint
UPDATE "farm_tiles"
SET "plot_id" = "occupant_id"
WHERE "occupancy_type" = 'PLOT';--> statement-breakpoint
UPDATE "farm_tiles"
SET "building_id" = "occupant_id"
WHERE "occupancy_type" IN ('BUILDING', 'DECORATION');--> statement-breakpoint
UPDATE "transactional_outbox"
SET "idempotency_key" = 'legacy:outbox:' || "id"::text
WHERE "idempotency_key" IS NULL;--> statement-breakpoint
UPDATE "transactional_outbox"
SET "status" = 'PROCESSED'
WHERE "processed_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ALTER COLUMN "idempotency_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "farm_buildings" ADD CONSTRAINT "farm_buildings_id_player_region_uq" UNIQUE("id","player_id","player_region_id");--> statement-breakpoint
ALTER TABLE "farm_plots" ADD CONSTRAINT "farm_plots_id_player_region_uq" UNIQUE("id","player_id","player_region_id");--> statement-breakpoint
ALTER TABLE "processed_outbox_events" ADD CONSTRAINT "processed_outbox_events_outbox_id_transactional_outbox_id_fk" FOREIGN KEY ("outbox_id") REFERENCES "public"."transactional_outbox"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_tiles" ADD CONSTRAINT "farm_tiles_plot_owner_region_fk" FOREIGN KEY ("plot_id","player_id","player_region_id") REFERENCES "public"."farm_plots"("id","player_id","player_region_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_tiles" ADD CONSTRAINT "farm_tiles_building_owner_region_fk" FOREIGN KEY ("building_id","player_id","player_region_id") REFERENCES "public"."farm_buildings"("id","player_id","player_region_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "farm_tiles_plot_single_tile_uidx" ON "farm_tiles" USING btree ("plot_id") WHERE "farm_tiles"."plot_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "transactional_outbox_idempotency_uidx" ON "transactional_outbox" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "transactional_outbox_pending_poll_idx" ON "transactional_outbox" USING btree ("next_attempt_at","created_at") WHERE "transactional_outbox"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "transactional_outbox_processing_lease_idx" ON "transactional_outbox" USING btree ("locked_at") WHERE "transactional_outbox"."status" = 'PROCESSING';--> statement-breakpoint
ALTER TABLE "farm_tiles" DROP COLUMN "occupant_id";--> statement-breakpoint
ALTER TABLE "farm_tiles" ADD CONSTRAINT "farm_tiles_occupancy_referential_chk" CHECK ((
        ("farm_tiles"."occupancy_type" = 'EMPTY' AND "farm_tiles"."plot_id" IS NULL AND "farm_tiles"."building_id" IS NULL)
        OR ("farm_tiles"."occupancy_type" = 'PLOT' AND "farm_tiles"."plot_id" IS NOT NULL AND "farm_tiles"."building_id" IS NULL)
        OR ("farm_tiles"."occupancy_type" IN ('BUILDING', 'DECORATION') AND "farm_tiles"."building_id" IS NOT NULL AND "farm_tiles"."plot_id" IS NULL)
      ));--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD CONSTRAINT "transactional_outbox_status_chk" CHECK ("transactional_outbox"."status" IN ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED'));--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD CONSTRAINT "transactional_outbox_attempts_chk" CHECK ("transactional_outbox"."attempts" >= 0 AND "transactional_outbox"."max_attempts" > 0);