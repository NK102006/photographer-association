CREATE TYPE "public"."portfolio_kind" AS ENUM('photo', 'video');--> statement-breakpoint
CREATE TABLE "portfolio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "portfolio_kind" NOT NULL,
	"width" integer,
	"height" integer,
	"title" varchar(80),
	"link" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unused_files" (
	"photo_id" uuid PRIMARY KEY NOT NULL,
	"due_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portfolio" ADD CONSTRAINT "portfolio_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portfolio_user_idx" ON "portfolio" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "portfolio_unique_link" ON "portfolio" USING btree ("user_id","link");