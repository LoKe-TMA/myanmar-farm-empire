-- Exact historical SQL of 0001_boring_jack_power.sql from commit 3fda9ee (before backfill fix)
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
ALTER TABLE "transactional_outbox" ADD COLUMN "idempotency_key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "status" text DEFAULT 'PENDING' NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "max_attempts" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "locked_by" text;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactional_outbox" ADD COLUMN "failed_at" timestamp with time zone;--> statement-breakpoint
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
