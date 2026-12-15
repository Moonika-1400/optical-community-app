-- P1 Stage 1: message delivery and read receipts.
--
-- Additive only. Two watermarks per member replace one row per message per
-- recipient. Message ids increase in insert order, so "all messages in this
-- conversation with id <= watermark" is a correct and monotonic statement.
--
-- Backfill:
--   * Existing messages count as delivered, so old history never shows pending.
--   * Read state is derived from the existing last_read_at, and only for
--     messages strictly older than that time. Same-second messages stay
--     unread, because the evidence is not reliable. No read state is invented.
-- The UPDATE statements run once, because a migration runs only once.

ALTER TABLE conversation_members
  ADD COLUMN IF NOT EXISTS last_delivered_message_id INTEGER;

ALTER TABLE conversation_members
  ADD COLUMN IF NOT EXISTS last_read_message_id INTEGER;

-- All existing history is delivered. A NULL MAX (empty conversation) stays NULL.
UPDATE conversation_members cm
SET last_delivered_message_id = (
  SELECT MAX(m.id) FROM messages m WHERE m.conversation_id = cm.conversation_id
)
WHERE cm.last_delivered_message_id IS NULL;

-- Derive read state only from the existing last_read_at. created_at and
-- last_read_at may use either "YYYY-MM-DD HH24:MI:SS" or ISO-8601, so both are
-- normalised to a fixed 19-character UTC form before the text comparison.
UPDATE conversation_members cm
SET last_read_message_id = (
  SELECT MAX(m.id) FROM messages m
  WHERE m.conversation_id = cm.conversation_id
    AND m.user_id <> cm.user_id
    AND cm.last_read_at IS NOT NULL
    AND substr(replace(m.created_at, 'T', ' '), 1, 19)
      < substr(replace(cm.last_read_at, 'T', ' '), 1, 19)
)
WHERE cm.last_read_message_id IS NULL;
