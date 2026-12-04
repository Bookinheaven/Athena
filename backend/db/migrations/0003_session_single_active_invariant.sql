WITH ranked_active AS (
	SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS rn
	FROM sessions
	WHERE status = 'active'
)
UPDATE sessions
SET status = 'completed',
	completion_type = 'abandoned',
	ended_at = COALESCE(ended_at, NOW()),
	updated_at = NOW()
WHERE id IN (SELECT id FROM ranked_active WHERE rn > 1);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sessions_one_active_per_user" ON "sessions" USING btree ("user_id") WHERE status = 'active';
