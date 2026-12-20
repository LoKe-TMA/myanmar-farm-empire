CREATE TABLE "admin_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_type" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'SCHEDULED' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"config_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"budget_cap" numeric(18, 6) DEFAULT '0' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_events_type_chk" CHECK ("admin_events"."event_type" IN ('MARKET_PRICE_EVENT', 'UC_COMPETITION_EVENT')),
	CONSTRAINT "admin_events_window_chk" CHECK ("admin_events"."ends_at" > "admin_events"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "animals" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"barn_category" text NOT NULL,
	"unlock_level" integer DEFAULT 1 NOT NULL,
	"unlock_gold" bigint DEFAULT 0 NOT NULL,
	"feed_item_code" text NOT NULL,
	"product_item_code" text NOT NULL,
	"cycle_seconds" integer NOT NULL,
	"max_offline_seconds" integer DEFAULT 28800 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crops" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"region_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"unlock_level" integer DEFAULT 1 NOT NULL,
	"unlock_gold" bigint DEFAULT 0 NOT NULL,
	"seed_price_gold" bigint NOT NULL,
	"base_sell_price_gold" bigint NOT NULL,
	"growth_seconds" integer NOT NULL,
	"base_yield" integer DEFAULT 1 NOT NULL,
	"water_need" integer DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crops_growth_positive_chk" CHECK ("crops"."growth_seconds" > 0),
	CONSTRAINT "crops_prices_non_negative_chk" CHECK ("crops"."seed_price_gold" >= 0 AND "crops"."base_sell_price_gold" >= 0)
);
--> statement-breakpoint
CREATE TABLE "farm_buildings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"player_region_id" uuid NOT NULL,
	"building_code" text NOT NULL,
	"category" text NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"capacity" integer DEFAULT 0 NOT NULL,
	"rotation" integer DEFAULT 0 NOT NULL,
	"anchor_x" integer NOT NULL,
	"anchor_y" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "farm_buildings_id_player_uq" UNIQUE("id","player_id"),
	CONSTRAINT "farm_buildings_rotation_chk" CHECK ("farm_buildings"."rotation" IN (0, 90, 180, 270))
);
--> statement-breakpoint
CREATE TABLE "farm_plots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"player_region_id" uuid NOT NULL,
	"crop_code" text,
	"state" text DEFAULT 'EMPTY' NOT NULL,
	"soil_fertility" integer DEFAULT 100 NOT NULL,
	"water_level" integer DEFAULT 0 NOT NULL,
	"fertilizer_code" text,
	"irrigated" boolean DEFAULT false NOT NULL,
	"planted_at" timestamp with time zone,
	"ready_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "farm_plots_fertility_range_chk" CHECK ("farm_plots"."soil_fertility" BETWEEN 0 AND 100),
	CONSTRAINT "farm_plots_water_range_chk" CHECK ("farm_plots"."water_level" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "farm_tiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_region_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"terrain_type" text DEFAULT 'SOIL' NOT NULL,
	"occupancy_type" text DEFAULT 'EMPTY' NOT NULL,
	"occupant_id" uuid,
	"unlocked" boolean DEFAULT true NOT NULL,
	CONSTRAINT "farm_tiles_occupancy_consistency_chk" CHECK (("farm_tiles"."occupancy_type" = 'EMPTY' AND "farm_tiles"."occupant_id" IS NULL) OR ("farm_tiles"."occupancy_type" <> 'EMPTY' AND "farm_tiles"."occupant_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "financial_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"action" text NOT NULL,
	"target_table" text NOT NULL,
	"target_id" text NOT NULL,
	"before_json" jsonb,
	"after_json" jsonb,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gold_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"entry_type" text NOT NULL,
	"amount" bigint NOT NULL,
	"balance_after" bigint NOT NULL,
	"reference_type" text NOT NULL,
	"reference_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gold_ledger_balance_non_negative_chk" CHECK ("gold_ledger"."balance_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"item_code" text NOT NULL,
	"item_category" text NOT NULL,
	"quantity" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_items_qty_non_negative_chk" CHECK ("inventory_items"."quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "leaderboard_scores" (
	"season_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"normalized_score" numeric(18, 6) DEFAULT '0' NOT NULL,
	"metrics_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leaderboard_scores_season_id_player_id_pk" PRIMARY KEY("season_id","player_id")
);
--> statement-breakpoint
CREATE TABLE "market_configurations" (
	"item_code" text PRIMARY KEY NOT NULL,
	"item_category" text NOT NULL,
	"base_price_gold" bigint NOT NULL,
	"daily_player_cap" bigint NOT NULL,
	"global_period_cap" bigint NOT NULL,
	"period_budget_gold" bigint NOT NULL,
	"period_spent_gold" bigint DEFAULT 0 NOT NULL,
	"eligible_for_player_sale" boolean DEFAULT false NOT NULL,
	"eligible_for_market_supply" boolean DEFAULT false NOT NULL,
	"updated_by" text DEFAULT 'system' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_cfg_budget_chk" CHECK ("market_configurations"."period_spent_gold" >= 0 AND "market_configurations"."period_spent_gold" <= "market_configurations"."period_budget_gold"),
	CONSTRAINT "market_cfg_no_harvest_resale_chk" CHECK (NOT ("market_configurations"."item_category" IN ('CROP', 'ANIMAL_PRODUCT') AND "market_configurations"."eligible_for_market_supply" = true))
);
--> statement-breakpoint
CREATE TABLE "market_transaction_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"market_transaction_id" uuid NOT NULL,
	"production_batch_id" uuid NOT NULL,
	"production_season_id" uuid,
	"sale_season_id" uuid,
	"quantity_consumed" bigint NOT NULL,
	"is_same_season_eligible" boolean GENERATED ALWAYS AS (("production_season_id" IS NOT NULL AND "sale_season_id" IS NOT NULL AND "production_season_id" = "sale_season_id")) STORED NOT NULL,
	CONSTRAINT "market_tx_batches_qty_chk" CHECK ("market_transaction_batches"."quantity_consumed" > 0)
);
--> statement-breakpoint
CREATE TABLE "market_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"sale_season_id" uuid,
	"tx_type" text NOT NULL,
	"item_code" text NOT NULL,
	"quantity" bigint NOT NULL,
	"unit_price_gold" bigint NOT NULL,
	"total_gold" bigint NOT NULL,
	"price_event_id" uuid,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_tx_type_chk" CHECK ("market_transactions"."tx_type" IN ('SELL_PRODUCT', 'BUY_SUPPLY')),
	CONSTRAINT "market_tx_amounts_chk" CHECK ("market_transactions"."quantity" > 0 AND "market_transactions"."unit_price_gold" >= 0 AND "market_transactions"."total_gold" = "market_transactions"."quantity" * "market_transactions"."unit_price_gold")
);
--> statement-breakpoint
CREATE TABLE "player_animals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"building_id" uuid NOT NULL,
	"animal_code" text NOT NULL,
	"health" integer DEFAULT 100 NOT NULL,
	"hunger" integer DEFAULT 100 NOT NULL,
	"hydration" integer DEFAULT 100 NOT NULL,
	"cleanliness" integer DEFAULT 100 NOT NULL,
	"last_collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_animals_stats_range_chk" CHECK ("player_animals"."health" BETWEEN 0 AND 100 AND "player_animals"."hunger" BETWEEN 0 AND 100 AND "player_animals"."hydration" BETWEEN 0 AND 100 AND "player_animals"."cleanliness" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "player_regions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"region_code" text NOT NULL,
	"grid_width" integer DEFAULT 16 NOT NULL,
	"grid_height" integer DEFAULT 16 NOT NULL,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_regions_id_player_uq" UNIQUE("id","player_id")
);
--> statement-breakpoint
CREATE TABLE "player_workers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"player_region_id" uuid NOT NULL,
	"worker_tier" text NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"stamina" integer DEFAULT 100 NOT NULL,
	"hired_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_workers_id_player_uq" UNIQUE("id","player_id")
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_provider" text DEFAULT 'dev' NOT NULL,
	"external_id" text NOT NULL,
	"username" text NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"xp" bigint DEFAULT 0 NOT NULL,
	"gold_balance" bigint DEFAULT 500 NOT NULL,
	"uc_available" numeric(18, 6) DEFAULT '0' NOT NULL,
	"uc_locked" numeric(18, 6) DEFAULT '0' NOT NULL,
	"tutorial_step" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "players_gold_non_negative_chk" CHECK ("players"."gold_balance" >= 0),
	CONSTRAINT "players_uc_available_non_negative_chk" CHECK ("players"."uc_available" >= 0),
	CONSTRAINT "players_uc_locked_non_negative_chk" CHECK ("players"."uc_locked" >= 0)
);
--> statement-breakpoint
CREATE TABLE "production_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"player_region_id" uuid NOT NULL,
	"production_season_id" uuid,
	"item_code" text NOT NULL,
	"source_type" text NOT NULL,
	"source_entity_id" uuid,
	"produced_qty" bigint NOT NULL,
	"remaining_qty" bigint NOT NULL,
	"produced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_batches_qty_chk" CHECK ("production_batches"."produced_qty" > 0 AND "production_batches"."remaining_qty" >= 0 AND "production_batches"."remaining_qty" <= "production_batches"."produced_qty")
);
--> statement-breakpoint
CREATE TABLE "risk_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"signal_type" text NOT NULL,
	"severity" text NOT NULL,
	"score_delta" integer DEFAULT 0 NOT NULL,
	"evidence_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "season_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	"farm_value_score" numeric(18, 6) DEFAULT '0' NOT NULL,
	"crop_score" numeric(18, 6) DEFAULT '0' NOT NULL,
	"livestock_score" numeric(18, 6) DEFAULT '0' NOT NULL,
	"verified_sales_score" numeric(18, 6) DEFAULT '0' NOT NULL,
	"total_score" numeric(18, 6) DEFAULT '0' NOT NULL,
	"proposed_uc_reward" numeric(18, 6) DEFAULT '0' NOT NULL,
	"approved_by" text,
	"issued_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_number" integer NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'UPCOMING' NOT NULL,
	"uc_budget_cap" numeric(18, 6) DEFAULT '0' NOT NULL,
	"scoring_weights_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seasons_season_number_unique" UNIQUE("season_number"),
	CONSTRAINT "seasons_window_chk" CHECK ("seasons"."ends_at" > "seasons"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "transactional_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"event_name" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "uc_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"entry_type" text NOT NULL,
	"amount" numeric(18, 6) NOT NULL,
	"available_after" numeric(18, 6) NOT NULL,
	"locked_after" numeric(18, 6) NOT NULL,
	"reference_type" text NOT NULL,
	"reference_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uc_ledger_entry_type_chk" CHECK ("uc_ledger"."entry_type" IN ('SEASON_REWARD', 'EVENT_REWARD', 'WITHDRAWAL_LOCK', 'WITHDRAWAL_RELEASE', 'WITHDRAWAL_COMPLETE', 'ADMIN_ADJUST')),
	CONSTRAINT "uc_ledger_balances_non_negative_chk" CHECK ("uc_ledger"."available_after" >= 0 AND "uc_ledger"."locked_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "withdrawal_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"amount_uc" numeric(18, 6) NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"destination_meta" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"locked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"reviewed_by" text,
	"review_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "withdrawal_amount_positive_chk" CHECK ("withdrawal_requests"."amount_uc" > 0),
	CONSTRAINT "withdrawal_status_chk" CHECK ("withdrawal_requests"."status" IN ('REQUESTED', 'VALIDATED', 'PENDING', 'APPROVED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED')),
	CONSTRAINT "withdrawal_terminal_exclusivity_chk" CHECK (NOT ("withdrawal_requests"."released_at" IS NOT NULL AND "withdrawal_requests"."completed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "worker_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"worker_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"player_region_id" uuid NOT NULL,
	"role" text NOT NULL,
	"area_bounds_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"priority" integer DEFAULT 5 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "worker_assignments_priority_chk" CHECK ("worker_assignments"."priority" BETWEEN 1 AND 10),
	CONSTRAINT "worker_assignments_role_chk" CHECK ("worker_assignments"."role" IN ('CROP_CARE', 'ANIMAL_CARE', 'HARVEST'))
);
--> statement-breakpoint
CREATE TABLE "worker_job_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"worker_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"job_type" text NOT NULL,
	"target_entity_id" uuid,
	"status" text NOT NULL,
	"result_summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workers" (
	"tier_code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"hire_gold_cost" bigint NOT NULL,
	"base_speed_multiplier" numeric(6, 3) DEFAULT '1.000' NOT NULL,
	"max_level" integer DEFAULT 10 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "farm_buildings" ADD CONSTRAINT "farm_buildings_region_player_fk" FOREIGN KEY ("player_region_id","player_id") REFERENCES "public"."player_regions"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_plots" ADD CONSTRAINT "farm_plots_crop_code_crops_code_fk" FOREIGN KEY ("crop_code") REFERENCES "public"."crops"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_plots" ADD CONSTRAINT "farm_plots_region_player_fk" FOREIGN KEY ("player_region_id","player_id") REFERENCES "public"."player_regions"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_tiles" ADD CONSTRAINT "farm_tiles_region_player_fk" FOREIGN KEY ("player_region_id","player_id") REFERENCES "public"."player_regions"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gold_ledger" ADD CONSTRAINT "gold_ledger_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leaderboard_scores" ADD CONSTRAINT "leaderboard_scores_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leaderboard_scores" ADD CONSTRAINT "leaderboard_scores_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_transaction_batches" ADD CONSTRAINT "market_transaction_batches_market_transaction_id_market_transactions_id_fk" FOREIGN KEY ("market_transaction_id") REFERENCES "public"."market_transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_transaction_batches" ADD CONSTRAINT "market_transaction_batches_production_batch_id_production_batches_id_fk" FOREIGN KEY ("production_batch_id") REFERENCES "public"."production_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_transaction_batches" ADD CONSTRAINT "market_transaction_batches_production_season_id_seasons_id_fk" FOREIGN KEY ("production_season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_transaction_batches" ADD CONSTRAINT "market_transaction_batches_sale_season_id_seasons_id_fk" FOREIGN KEY ("sale_season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_transactions" ADD CONSTRAINT "market_transactions_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_transactions" ADD CONSTRAINT "market_transactions_sale_season_id_seasons_id_fk" FOREIGN KEY ("sale_season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_transactions" ADD CONSTRAINT "market_transactions_price_event_id_admin_events_id_fk" FOREIGN KEY ("price_event_id") REFERENCES "public"."admin_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_animals" ADD CONSTRAINT "player_animals_animal_code_animals_code_fk" FOREIGN KEY ("animal_code") REFERENCES "public"."animals"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_animals" ADD CONSTRAINT "player_animals_building_player_fk" FOREIGN KEY ("building_id","player_id") REFERENCES "public"."farm_buildings"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_regions" ADD CONSTRAINT "player_regions_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_workers" ADD CONSTRAINT "player_workers_worker_tier_workers_tier_code_fk" FOREIGN KEY ("worker_tier") REFERENCES "public"."workers"("tier_code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_workers" ADD CONSTRAINT "player_workers_region_player_fk" FOREIGN KEY ("player_region_id","player_id") REFERENCES "public"."player_regions"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_batches" ADD CONSTRAINT "production_batches_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_batches" ADD CONSTRAINT "production_batches_production_season_id_seasons_id_fk" FOREIGN KEY ("production_season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_batches" ADD CONSTRAINT "production_batches_region_player_fk" FOREIGN KEY ("player_region_id","player_id") REFERENCES "public"."player_regions"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_signals" ADD CONSTRAINT "risk_signals_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_snapshots" ADD CONSTRAINT "season_snapshots_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_snapshots" ADD CONSTRAINT "season_snapshots_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uc_ledger" ADD CONSTRAINT "uc_ledger_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withdrawal_requests" ADD CONSTRAINT "withdrawal_requests_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_assignments" ADD CONSTRAINT "worker_assignments_worker_player_fk" FOREIGN KEY ("worker_id","player_id") REFERENCES "public"."player_workers"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_assignments" ADD CONSTRAINT "worker_assignments_region_player_fk" FOREIGN KEY ("player_region_id","player_id") REFERENCES "public"."player_regions"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_job_history" ADD CONSTRAINT "worker_job_history_worker_player_fk" FOREIGN KEY ("worker_id","player_id") REFERENCES "public"."player_workers"("id","player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "farm_tiles_region_xy_uidx" ON "farm_tiles" USING btree ("player_region_id","x","y");--> statement-breakpoint
CREATE INDEX "financial_audit_target_idx" ON "financial_audit_logs" USING btree ("target_table","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gold_ledger_idempotency_uidx" ON "gold_ledger" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_items_player_item_uidx" ON "inventory_items" USING btree ("player_id","item_code");--> statement-breakpoint
CREATE INDEX "leaderboard_scores_rank_idx" ON "leaderboard_scores" USING btree ("season_id","normalized_score");--> statement-breakpoint
CREATE INDEX "market_tx_batches_sale_season_eligible_idx" ON "market_transaction_batches" USING btree ("sale_season_id","is_same_season_eligible");--> statement-breakpoint
CREATE UNIQUE INDEX "market_tx_player_idempotency_uidx" ON "market_transactions" USING btree ("player_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "player_regions_player_region_uidx" ON "player_regions" USING btree ("player_id","region_code");--> statement-breakpoint
CREATE UNIQUE INDEX "players_provider_external_uidx" ON "players" USING btree ("auth_provider","external_id");--> statement-breakpoint
CREATE INDEX "production_batches_player_item_season_idx" ON "production_batches" USING btree ("player_id","item_code","production_season_id");--> statement-breakpoint
CREATE INDEX "risk_signals_status_severity_idx" ON "risk_signals" USING btree ("status","severity","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "season_snapshots_season_player_uidx" ON "season_snapshots" USING btree ("season_id","player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "season_snapshots_season_rank_uidx" ON "season_snapshots" USING btree ("season_id","rank");--> statement-breakpoint
CREATE INDEX "transactional_outbox_unprocessed_idx" ON "transactional_outbox" USING btree ("created_at") WHERE "transactional_outbox"."processed_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uc_ledger_idempotency_uidx" ON "uc_ledger" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "withdrawal_requests_player_idempotency_uidx" ON "withdrawal_requests" USING btree ("player_id","idempotency_key");