-- Poll option images (#220): optional image per option, same pattern as
-- Reward.image_url. Existing rows get NULL (no image), which the client
-- renders as today.
ALTER TABLE "PollOption" ADD COLUMN "image_url" TEXT;
