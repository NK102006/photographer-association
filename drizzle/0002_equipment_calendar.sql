CREATE TYPE "public"."day_status" AS ENUM('available', 'booked');--> statement-breakpoint
CREATE TYPE "public"."equipment_kind" AS ENUM('camera', 'lens', 'drone', 'gimbal', 'light', 'audio', 'other');--> statement-breakpoint
CREATE TABLE "calendar_days" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"status" "day_status" NOT NULL,
	CONSTRAINT "calendar_days_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "equipment" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "equipment_kind" NOT NULL,
	"brand" varchar(40) NOT NULL,
	"model" varchar(80) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "detail" varchar(120);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "temporary_password_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "calendar_days" ADD CONSTRAINT "calendar_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_days_day_idx" ON "calendar_days" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_unique_item" ON "equipment" USING btree ("user_id","kind",lower("brand"),lower("model"));