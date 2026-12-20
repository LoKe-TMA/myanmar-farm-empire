-- Migration 0003: Legacy 0001 compatibility and unrecoverable historical-data guard.
-- If legacy column farm_tiles.occupant_id still exists, validates and backfills plot_id/building_id before dropping occupant_id.
-- If occupant_id was already dropped by historical 0001 without backfilling occupied rows, aborts atomically because
-- discarded UUIDs cannot be reconstructed automatically; operators must restore from a pre-migration backup or apply
-- an explicitly reviewed manual data-recovery mapping before re-running migrations.
CREATE TABLE IF NOT EXISTS "processed_outbox_events" (
	"outbox_id" uuid PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"consumer_name" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processed_outbox_events_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "farm_tiles" ADD COLUMN IF NOT EXISTS "plot_id" uuid;--> statement-breakpoint
ALTER TABLE "farm_tiles" ADD COLUMN IF NOT EXISTS "building_id" uuid;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN IF NOT EXISTS "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'PENDING' NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN IF NOT EXISTS "max_attempts" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN IF NOT EXISTS "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN IF NOT EXISTS "locked_by" text;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN IF NOT EXISTS "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN IF NOT EXISTS "lease_token" uuid;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN IF NOT EXISTS "failed_at" timestamp with time zone;--> statement-breakpoint
DO $$
DECLARE
	has_occupant_id boolean;
	bad_type_count integer;
	bad_null_count integer;
	unrecoverable_count integer;
	invalid_plot_count integer;
	duplicate_plot_count integer;
	invalid_building_count integer;
BEGIN
	SELECT EXISTS (
		SELECT 1
		FROM information_schema.columns
		WHERE table_schema = 'public'
		  AND table_name = 'farm_tiles'
		  AND column_name = 'occupant_id'
	) INTO has_occupant_id;

	IF has_occupant_id THEN
		EXECUTE '
			SELECT COUNT(*)
			FROM "farm_tiles"
			WHERE "occupancy_type" NOT IN (''EMPTY'', ''PLOT'', ''BUILDING'', ''DECORATION'')
		' INTO bad_type_count;
		IF bad_type_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % farm_tiles row(s) have unsupported occupancy_type values', bad_type_count;
		END IF;

		EXECUTE '
			SELECT COUNT(*)
			FROM "farm_tiles"
			WHERE ("occupancy_type" = ''EMPTY'' AND ("occupant_id" IS NOT NULL OR "plot_id" IS NOT NULL OR "building_id" IS NOT NULL))
			   OR ("occupancy_type" = ''PLOT'' AND COALESCE("plot_id", "occupant_id") IS NULL)
			   OR ("occupancy_type" IN (''BUILDING'', ''DECORATION'') AND COALESCE("building_id", "occupant_id") IS NULL)
		' INTO bad_null_count;
		IF bad_null_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % farm_tiles row(s) have inconsistent occupancy_type vs occupant references', bad_null_count;
		END IF;

		EXECUTE '
			SELECT COUNT(*)
			FROM "farm_tiles" ft
			LEFT JOIN "farm_plots" fp
			  ON fp."id" = COALESCE(ft."plot_id", ft."occupant_id")
			 AND fp."player_id" = ft."player_id"
			 AND fp."player_region_id" = ft."player_region_id"
			WHERE ft."occupancy_type" = ''PLOT''
			  AND fp."id" IS NULL
		' INTO invalid_plot_count;
		IF invalid_plot_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % PLOT farm_tiles row(s) reference missing or cross-owner/cross-region farm_plots', invalid_plot_count;
		END IF;

		EXECUTE '
			SELECT COUNT(*)
			FROM (
				SELECT COALESCE("plot_id", "occupant_id") AS resolved_plot_id
				FROM "farm_tiles"
				WHERE "occupancy_type" = ''PLOT''
				GROUP BY COALESCE("plot_id", "occupant_id")
				HAVING COUNT(*) > 1
			) dup
		' INTO duplicate_plot_count;
		IF duplicate_plot_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % farm_plots entity/entities are referenced by multiple farm_tiles', duplicate_plot_count;
		END IF;

		EXECUTE '
			SELECT COUNT(*)
			FROM "farm_tiles" ft
			LEFT JOIN "farm_buildings" fb
			  ON fb."id" = COALESCE(ft."building_id", ft."occupant_id")
			 AND fb."player_id" = ft."player_id"
			 AND fb."player_region_id" = ft."player_region_id"
			WHERE ft."occupancy_type" IN (''BUILDING'', ''DECORATION'')
			  AND fb."id" IS NULL
		' INTO invalid_building_count;
		IF invalid_building_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % BUILDING/DECORATION farm_tiles row(s) reference missing or cross-owner/cross-region farm_buildings', invalid_building_count;
		END IF;

		EXECUTE '
			UPDATE "farm_tiles"
			SET "plot_id" = "occupant_id"
			WHERE "occupancy_type" = ''PLOT'' AND "plot_id" IS NULL
		';
		EXECUTE '
			UPDATE "farm_tiles"
			SET "building_id" = "occupant_id"
			WHERE "occupancy_type" IN (''BUILDING'', ''DECORATION'') AND "building_id" IS NULL
		';
		EXECUTE 'ALTER TABLE "farm_tiles" DROP CONSTRAINT IF EXISTS "farm_tiles_occupancy_consistency_chk"';
		EXECUTE 'ALTER TABLE "farm_tiles" DROP COLUMN "occupant_id"';
	ELSE
		-- Legacy column occupant_id no longer exists. Explicitly detect occupied tiles whose
		-- plot_id/building_id references were discarded by historical migration 0001.
		SELECT COUNT(*)
		INTO unrecoverable_count
		FROM "farm_tiles"
		WHERE ("occupancy_type" = 'PLOT' AND "plot_id" IS NULL)
		   OR ("occupancy_type" IN ('BUILDING', 'DECORATION') AND "building_id" IS NULL);

		IF unrecoverable_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % occupied farm_tiles row(s) are missing plot_id/building_id while legacy column occupant_id no longer exists. Historical migration 0001 may have discarded occupant references and cannot be automatically reconstructed. Restore from a pre-migration backup or perform a reviewed manual data-recovery mapping before re-running migrations.', unrecoverable_count;
		END IF;

		SELECT COUNT(*)
		INTO bad_type_count
		FROM "farm_tiles"
		WHERE "occupancy_type" NOT IN ('EMPTY', 'PLOT', 'BUILDING', 'DECORATION');
		IF bad_type_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % farm_tiles row(s) have unsupported occupancy_type values', bad_type_count;
		END IF;

		SELECT COUNT(*)
		INTO bad_null_count
		FROM "farm_tiles"
		WHERE ("occupancy_type" = 'EMPTY' AND ("plot_id" IS NOT NULL OR "building_id" IS NOT NULL))
		   OR ("occupancy_type" = 'PLOT' AND "building_id" IS NOT NULL)
		   OR ("occupancy_type" IN ('BUILDING', 'DECORATION') AND "plot_id" IS NOT NULL);
		IF bad_null_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % farm_tiles row(s) have inconsistent occupancy_type vs plot_id/building_id columns', bad_null_count;
		END IF;

		SELECT COUNT(*)
		INTO invalid_plot_count
		FROM "farm_tiles" ft
		LEFT JOIN "farm_plots" fp
		  ON fp."id" = ft."plot_id"
		 AND fp."player_id" = ft."player_id"
		 AND fp."player_region_id" = ft."player_region_id"
		WHERE ft."occupancy_type" = 'PLOT'
		  AND fp."id" IS NULL;
		IF invalid_plot_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % PLOT farm_tiles row(s) reference missing or cross-owner/cross-region farm_plots', invalid_plot_count;
		END IF;

		SELECT COUNT(*)
		INTO duplicate_plot_count
		FROM (
			SELECT "plot_id"
			FROM "farm_tiles"
			WHERE "occupancy_type" = 'PLOT'
			GROUP BY "plot_id"
			HAVING COUNT(*) > 1
		) dup;
		IF duplicate_plot_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % farm_plots entity/entities are referenced by multiple farm_tiles', duplicate_plot_count;
		END IF;

		SELECT COUNT(*)
		INTO invalid_building_count
		FROM "farm_tiles" ft
		LEFT JOIN "farm_buildings" fb
		  ON fb."id" = ft."building_id"
		 AND fb."player_id" = ft."player_id"
		 AND fb."player_region_id" = ft."player_region_id"
		WHERE ft."occupancy_type" IN ('BUILDING', 'DECORATION')
		  AND fb."id" IS NULL;
		IF invalid_building_count > 0 THEN
			RAISE EXCEPTION 'Migration 0003 aborted: % BUILDING/DECORATION farm_tiles row(s) reference missing or cross-owner/cross-region farm_buildings', invalid_building_count;
		END IF;
	END IF;
END $$;--> statement-breakpoint
UPDATE "transactional_outbox"
SET "idempotency_key" = 'legacy:outbox:' || "id"::text
WHERE "idempotency_key" IS NULL;--> statement-breakpoint
UPDATE "transactional_outbox"
SET "status" = 'PROCESSED'
WHERE "processed_at" IS NOT NULL AND "status" = 'PENDING';--> statement-breakpoint
ALTER TABLE "transactional_outbox" ALTER COLUMN "idempotency_key" SET NOT NULL;--> statement-breakpoint
DROP INDEX IF EXISTS "transactional_outbox_unprocessed_idx";--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farm_buildings_id_player_region_uq') THEN
		ALTER TABLE "farm_buildings" ADD CONSTRAINT "farm_buildings_id_player_region_uq" UNIQUE("id","player_id","player_region_id");
	END IF;

	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farm_plots_id_player_region_uq') THEN
		ALTER TABLE "farm_plots" ADD CONSTRAINT "farm_plots_id_player_region_uq" UNIQUE("id","player_id","player_region_id");
	END IF;

	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'processed_outbox_events_outbox_id_transactional_outbox_id_fk') THEN
		ALTER TABLE "processed_outbox_events" ADD CONSTRAINT "processed_outbox_events_outbox_id_transactional_outbox_id_fk" FOREIGN KEY ("outbox_id") REFERENCES "public"."transactional_outbox"("id") ON DELETE cascade ON UPDATE no action;
	END IF;

	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farm_tiles_plot_owner_region_fk') THEN
		ALTER TABLE "farm_tiles" ADD CONSTRAINT "farm_tiles_plot_owner_region_fk" FOREIGN KEY ("plot_id","player_id","player_region_id") REFERENCES "public"."farm_plots"("id","player_id","player_region_id") ON DELETE restrict ON UPDATE no action;
	END IF;

	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farm_tiles_building_owner_region_fk') THEN
		ALTER TABLE "farm_tiles" ADD CONSTRAINT "farm_tiles_building_owner_region_fk" FOREIGN KEY ("building_id","player_id","player_region_id") REFERENCES "public"."farm_buildings"("id","player_id","player_region_id") ON DELETE restrict ON UPDATE no action;
	END IF;

	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farm_tiles_occupancy_referential_chk') THEN
		ALTER TABLE "farm_tiles" ADD CONSTRAINT "farm_tiles_occupancy_referential_chk" CHECK ((
			("farm_tiles"."occupancy_type" = 'EMPTY' AND "farm_tiles"."plot_id" IS NULL AND "farm_tiles"."building_id" IS NULL)
			OR ("farm_tiles"."occupancy_type" = 'PLOT' AND "farm_tiles"."plot_id" IS NOT NULL AND "farm_tiles"."building_id" IS NULL)
			OR ("farm_tiles"."occupancy_type" IN ('BUILDING', 'DECORATION') AND "farm_tiles"."building_id" IS NOT NULL AND "farm_tiles"."plot_id" IS NULL)
		));
	END IF;

	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactional_outbox_status_chk') THEN
		ALTER TABLE "transactional_outbox" ADD CONSTRAINT "transactional_outbox_status_chk" CHECK ("transactional_outbox"."status" IN ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED'));
	END IF;

	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactional_outbox_attempts_chk') THEN
		ALTER TABLE "transactional_outbox" ADD CONSTRAINT "transactional_outbox_attempts_chk" CHECK ("transactional_outbox"."attempts" >= 0 AND "transactional_outbox"."max_attempts" > 0);
	END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "farm_tiles_plot_single_tile_uidx" ON "farm_tiles" USING btree ("plot_id") WHERE "farm_tiles"."plot_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "transactional_outbox_idempotency_uidx" ON "transactional_outbox" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "transactional_outbox_pending_poll_idx" ON "transactional_outbox" USING btree ("next_attempt_at","created_at") WHERE "transactional_outbox"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "transactional_outbox_processing_lease_idx" ON "transactional_outbox" USING btree ("locked_at") WHERE "transactional_outbox"."status" = 'PROCESSING';
