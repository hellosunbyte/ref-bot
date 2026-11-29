-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('draft', 'scheduled', 'active', 'ended', 'finalized', 'cancelled');

-- CreateEnum
CREATE TYPE "ReferralStatus" AS ENUM ('pending_approval', 'pending_stay', 'verified', 'left', 'rejected');

-- CreateTable
CREATE TABLE "tg_user" (
    "id" BIGINT NOT NULL,
    "first_name" TEXT NOT NULL,
    "username" TEXT,
    "first_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tg_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat" (
    "id" BIGINT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "username" TEXT,
    "bot_status" TEXT NOT NULL,
    "can_invite" BOOLEAN NOT NULL DEFAULT false,
    "can_post" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_admin" (
    "chat_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "refreshed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_admin_pkey" PRIMARY KEY ("chat_id","user_id")
);

-- CreateTable
CREATE TABLE "event" (
    "id" UUID NOT NULL,
    "short_id" TEXT NOT NULL,
    "chat_id" BIGINT NOT NULL,
    "created_by_id" BIGINT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "EventStatus" NOT NULL DEFAULT 'draft',
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "cutoff_at" TIMESTAMPTZ NOT NULL,
    "min_stay_hours" INTEGER NOT NULL,
    "winner_count" INTEGER NOT NULL,
    "prize_text" TEXT NOT NULL DEFAULT '',
    "use_join_requests" BOOLEAN NOT NULL DEFAULT true,
    "announce_message_id" INTEGER,
    "finalized_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "user_id" BIGINT NOT NULL,
    "invite_link" TEXT NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "participant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "participant_id" UUID NOT NULL,
    "referred_user_id" BIGINT NOT NULL,
    "status" "ReferralStatus" NOT NULL,
    "reject_reason" TEXT,
    "requested_at" TIMESTAMPTZ,
    "joined_at" TIMESTAMPTZ,
    "eligible_at" TIMESTAMPTZ,
    "verified_at" TIMESTAMPTZ,
    "left_at" TIMESTAMPTZ,

    CONSTRAINT "referral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_member_seen" (
    "chat_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "first_seen_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "chat_member_seen_pkey" PRIMARY KEY ("chat_id","user_id")
);

-- CreateTable
CREATE TABLE "winner" (
    "event_id" UUID NOT NULL,
    "user_id" BIGINT NOT NULL,
    "rank" INTEGER NOT NULL,
    "verified_count" INTEGER NOT NULL,

    CONSTRAINT "winner_pkey" PRIMARY KEY ("event_id","user_id")
);

-- CreateTable
CREATE TABLE "telegram_update" (
    "id" BIGINT NOT NULL,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "telegram_update_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chat_admin_user_id_idx" ON "chat_admin"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "event_short_id_key" ON "event"("short_id");

-- CreateIndex
CREATE INDEX "event_status_starts_at_idx" ON "event"("status", "starts_at");

-- CreateIndex
CREATE INDEX "event_status_cutoff_at_idx" ON "event"("status", "cutoff_at");

-- CreateIndex
CREATE UNIQUE INDEX "participant_invite_link_key" ON "participant"("invite_link");

-- CreateIndex
CREATE UNIQUE INDEX "participant_event_id_user_id_key" ON "participant"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "referral_status_eligible_at_idx" ON "referral"("status", "eligible_at");

-- CreateIndex
CREATE INDEX "referral_participant_id_status_idx" ON "referral"("participant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "referral_event_id_referred_user_id_key" ON "referral"("event_id", "referred_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "winner_event_id_rank_key" ON "winner"("event_id", "rank");

-- CreateIndex
CREATE INDEX "telegram_update_processed_at_received_at_idx" ON "telegram_update"("processed_at", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_key_key" ON "outbox"("key");

-- CreateIndex
CREATE INDEX "outbox_completed_at_next_attempt_at_idx" ON "outbox"("completed_at", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "chat_admin" ADD CONSTRAINT "chat_admin_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event" ADD CONSTRAINT "event_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant" ADD CONSTRAINT "participant_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "participant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_member_seen" ADD CONSTRAINT "chat_member_seen_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "winner" ADD CONSTRAINT "winner_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
