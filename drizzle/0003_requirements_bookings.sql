CREATE TYPE "public"."booking_status" AS ENUM('interested', 'selected', 'confirmed', 'declined', 'not_selected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."requirement_status" AS ENUM('open', 'cancelled', 'removed');--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requirement_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"day" date NOT NULL,
	"status" "booking_status" NOT NULL,
	"by_poster" boolean NOT NULL,
	"seen" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"poster_id" uuid NOT NULL,
	"day" date NOT NULL,
	"category_id" integer NOT NULL,
	"city_id" integer NOT NULL,
	"area" varchar(80),
	"people_needed" integer NOT NULL,
	"note" varchar(600),
	"status" "requirement_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "notifications_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_requirement_id_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."requirements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_poster_id_users_id_fk" FOREIGN KEY ("poster_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_once_per_requirement" ON "bookings" USING btree ("requirement_id","member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_one_confirmed_per_day" ON "bookings" USING btree ("member_id","day") WHERE "bookings"."status" = 'confirmed';--> statement-breakpoint
CREATE INDEX "requirements_day_idx" ON "requirements" USING btree ("day");--> statement-breakpoint
CREATE INDEX "requirements_poster_idx" ON "requirements" USING btree ("poster_id");