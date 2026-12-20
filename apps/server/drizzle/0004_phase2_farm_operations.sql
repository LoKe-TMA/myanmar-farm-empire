-- Migration 0004: Phase 2 farm layout operation idempotency ledger
CREATE TABLE IF NOT EXISTS "farm_layout_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"player_region_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"operation_type" text NOT NULL,
	"target_building_id" uuid,
	"response_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farm_layout_operations_region_player_fk') THEN
		ALTER TABLE "farm_layout_operations"
			ADD CONSTRAINT "farm_layout_operations_region_player_fk"
			FOREIGN KEY ("player_region_id","player_id")
			REFERENCES "public"."player_regions"("id","player_id")
			ON DELETE cascade ON UPDATE no action;
	END IF;

	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farm_layout_operations_type_chk') THEN
		ALTER TABLE "farm_layout_operations"
			ADD CONSTRAINT "farm_layout_operations_type_chk"
			CHECK ("farm_layout_operations"."operation_type" IN ('PLACE', 'MOVE', 'ROTATE', 'REMOVE'));
	END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "farm_layout_operations_player_idempotency_uidx"
	ON "farm_layout_operations" USING btree ("player_id","idempotency_key");
