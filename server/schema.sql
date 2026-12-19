CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 handle TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '',
 password TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT '',
 avatar TEXT NOT NULL DEFAULT '', favorite_artists TEXT NOT NULL DEFAULT '[]', onboarding_complete INTEGER NOT NULL DEFAULT 0,
 email_verified INTEGER NOT NULL DEFAULT 0, push_enabled INTEGER NOT NULL DEFAULT 0, allow_messages INTEGER NOT NULL DEFAULT 1,
 invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
 is_bot INTEGER NOT NULL DEFAULT 0, show_bots INTEGER NOT NULL DEFAULT 1,
 -- Set by moderators. A suspended account can't sign in, and its posts, comments and profile are hidden.
 suspended INTEGER NOT NULL DEFAULT 0
);
-- What each house bot has already done, so actions are idempotent and daily limits can be enforced.
CREATE TABLE IF NOT EXISTS bot_actions (
 bot_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, target TEXT NOT NULL, kind TEXT NOT NULL,
 recipient TEXT, created_at TEXT NOT NULL, PRIMARY KEY (bot_id, target, kind)
);
CREATE INDEX IF NOT EXISTS bot_actions_recipient ON bot_actions(recipient, kind, created_at);
CREATE INDEX IF NOT EXISTS bot_actions_target ON bot_actions(target, kind);
CREATE INDEX IF NOT EXISTS users_invited_by ON users(invited_by);
CREATE INDEX IF NOT EXISTS users_created ON users(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS users_is_bot ON users(is_bot) WHERE is_bot=1;
-- One row per person per day they used the app: enough for active-user and retention counts, nothing more.
CREATE TABLE IF NOT EXISTS active_days (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL,
 PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS active_days_day ON active_days(day);
CREATE TABLE IF NOT EXISTS feedback (
 id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, text TEXT NOT NULL,
 context TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT 'unknown', version TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS email_otps (
 challenge_hash TEXT PRIMARY KEY, email TEXT NOT NULL,
 user_id TEXT REFERENCES users(id) ON DELETE CASCADE, code_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0, consumed INTEGER NOT NULL DEFAULT 0, purpose TEXT NOT NULL DEFAULT 'signin'
);
CREATE INDEX IF NOT EXISTS email_otps_email_date ON email_otps(email, created_at);
CREATE INDEX IF NOT EXISTS email_otps_created ON email_otps(created_at);
CREATE TABLE IF NOT EXISTS posts (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('ranking','moodboard','review','pod','take')), title TEXT NOT NULL,
 subtitle TEXT NOT NULL DEFAULT '', items TEXT NOT NULL, tiles TEXT NOT NULL DEFAULT '[]',
 theme TEXT NOT NULL DEFAULT 'night', visibility TEXT NOT NULL CHECK(visibility IN ('public','followers','private')),
 origin_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS posts_author_date ON posts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS artist_room_date ON posts(json_extract(items,'$[0].id'),created_at DESC)
 WHERE visibility='public' AND kind='take';
CREATE INDEX IF NOT EXISTS posts_visibility_date ON posts(visibility, created_at DESC);
CREATE INDEX IF NOT EXISTS posts_created_id ON posts(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS posts_pods_updated ON posts(kind, updated_at DESC) WHERE kind='pod';
CREATE INDEX IF NOT EXISTS posts_kind_vis_date ON posts(kind, visibility, created_at DESC);
-- One row per rated item. Tier is the gut reaction (2 loved, 1 fine, 0 not for me). Position orders
-- items within a tier (0 is best) and the score is derived from both. The review lives on the linked post.
CREATE TABLE IF NOT EXISTS ratings (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id TEXT NOT NULL, category TEXT NOT NULL, item TEXT NOT NULL,
 tier INTEGER NOT NULL CHECK(tier IN (0,1,2)), position INTEGER NOT NULL, score REAL NOT NULL,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS ratings_order ON ratings(user_id, category, tier, position);
CREATE INDEX IF NOT EXISTS ratings_item ON ratings(item_id);
CREATE INDEX IF NOT EXISTS ratings_item_user ON ratings(item_id, user_id);
CREATE INDEX IF NOT EXISTS ratings_user_updated ON ratings(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS ratings_user_tier ON ratings(user_id, tier, category);
CREATE INDEX IF NOT EXISTS ratings_post ON ratings(post_id);
-- One vote per person per poll. A take is a poll when its meta says so and it holds exactly two items.
CREATE TABLE IF NOT EXISTS poll_votes (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 choice INTEGER NOT NULL CHECK(choice IN (0,1)), created_at TEXT NOT NULL,
 PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS poll_votes_post ON poll_votes(post_id);
CREATE INDEX IF NOT EXISTS poll_votes_user_date ON poll_votes(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS follows (
 follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY (follower_id, followed_id), CHECK(follower_id <> followed_id)
);
CREATE INDEX IF NOT EXISTS follows_target ON follows(followed_id);
CREATE TABLE IF NOT EXISTS reactions (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS reactions_post ON reactions(post_id);
-- Light implicit feedback for taste: when someone last opened or liked a post.
CREATE TABLE IF NOT EXISTS challenge_scores (
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 edition TEXT NOT NULL, score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 5), played_at TEXT NOT NULL,
 PRIMARY KEY(post_id,user_id)
);
CREATE INDEX IF NOT EXISTS challenge_board ON challenge_scores(post_id,score DESC,played_at);
CREATE TABLE IF NOT EXISTS daily_drops (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day INTEGER NOT NULL, picks TEXT NOT NULL, PRIMARY KEY(user_id,day)
);
CREATE TABLE IF NOT EXISTS drop_choices (
 user_id TEXT NOT NULL, day INTEGER NOT NULL, track_id TEXT NOT NULL, choice TEXT NOT NULL CHECK(choice IN ('save','pass')),
 PRIMARY KEY(user_id,day,track_id), FOREIGN KEY(user_id,day) REFERENCES daily_drops(user_id,day) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS feed_feedback (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 choice TEXT NOT NULL CHECK(choice IN ('more','less')), created_at TEXT NOT NULL,
 PRIMARY KEY(user_id,post_id)
);
CREATE INDEX IF NOT EXISTS feed_feedback_user ON feed_feedback(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS feed_feedback_post ON feed_feedback(post_id);
CREATE TABLE IF NOT EXISTS post_engagements (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('open','like')), created_at TEXT NOT NULL,
 PRIMARY KEY (user_id, post_id, kind)
);
CREATE INDEX IF NOT EXISTS post_engagements_user ON post_engagements(user_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS post_engagements_post ON post_engagements(post_id);
CREATE TABLE IF NOT EXISTS comments (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE, text TEXT NOT NULL,
 item_id TEXT, created_at TEXT NOT NULL, parent_id TEXT REFERENCES comments(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS comments_user_date ON comments(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS comments_post_date ON comments(post_id, created_at);
CREATE INDEX IF NOT EXISTS comments_parent ON comments(parent_id);
CREATE TABLE IF NOT EXISTS saved_items (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id TEXT NOT NULL, item TEXT NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(user_id,item_id)
);
CREATE INDEX IF NOT EXISTS saved_items_user_date ON saved_items(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS saved_posts (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE, created_at TEXT NOT NULL,
 PRIMARY KEY(user_id,post_id)
);
CREATE INDEX IF NOT EXISTS saved_posts_user_date ON saved_posts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS saved_posts_post ON saved_posts(post_id);
CREATE TABLE IF NOT EXISTS clubs (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS clubs_owner ON clubs(owner_id);
CREATE INDEX IF NOT EXISTS clubs_created ON clubs(created_at DESC);
CREATE TABLE IF NOT EXISTS club_members (
 club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, joined_at TEXT NOT NULL,
 PRIMARY KEY(club_id,user_id)
);
CREATE INDEX IF NOT EXISTS club_members_user ON club_members(user_id);
CREATE TABLE IF NOT EXISTS club_weeks (
 club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
 week TEXT NOT NULL, post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 PRIMARY KEY(club_id,week)
);
CREATE INDEX IF NOT EXISTS club_weeks_post ON club_weeks(post_id);
CREATE TABLE IF NOT EXISTS blocks (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY (user_id, blocked_id), CHECK(user_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS blocks_target ON blocks(blocked_id);
CREATE TABLE IF NOT EXISTS reports (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 reason TEXT NOT NULL, created_at TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS reports_post ON reports(post_id);
CREATE TABLE IF NOT EXISTS comment_reports (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
 reason TEXT NOT NULL, created_at TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS comment_reports_comment ON comment_reports(comment_id);
CREATE TABLE IF NOT EXISTS user_reports (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 target_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 reason TEXT NOT NULL, created_at TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS notifications (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, post_id TEXT REFERENCES posts(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notifications_user_date ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_user_seen ON notifications(user_id, seen);
CREATE INDEX IF NOT EXISTS notifications_post ON notifications(post_id);
CREATE INDEX IF NOT EXISTS notifications_actor ON notifications(actor_id);
CREATE TABLE IF NOT EXISTS conversations (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('direct','group')), name TEXT NOT NULL DEFAULT '',
 owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, direct_key TEXT UNIQUE, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conversation_members (
 conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, last_read INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(conversation_id,user_id)
);
CREATE INDEX IF NOT EXISTS conversation_members_user ON conversation_members(user_id,conversation_id);
CREATE TABLE IF NOT EXISTS messages (
 id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, sequence INTEGER NOT NULL,
 client_id TEXT NOT NULL, text TEXT NOT NULL, item TEXT, post_id TEXT REFERENCES posts(id) ON DELETE SET NULL,
 created_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, reply_to TEXT,
 UNIQUE(conversation_id,sequence), UNIQUE(conversation_id,sender_id,client_id)
);
DROP INDEX IF EXISTS messages_thread;
CREATE INDEX IF NOT EXISTS messages_conv_created ON messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS messages_sender ON messages(sender_id);
CREATE INDEX IF NOT EXISTS messages_sender_items ON messages(sender_id, created_at DESC) WHERE item IS NOT NULL AND deleted=0;
CREATE INDEX IF NOT EXISTS messages_post ON messages(post_id);
CREATE TABLE IF NOT EXISTS message_reactions (
 message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, emoji TEXT NOT NULL,
 PRIMARY KEY(message_id,user_id)
);
CREATE TABLE IF NOT EXISTS message_reports (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, reason TEXT NOT NULL,
 created_at TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS vinyl_walls (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, items TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS playing (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, item TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS playing_expiry ON playing(expires);
CREATE TABLE IF NOT EXISTS listening_history (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, item_id TEXT NOT NULL, played_at TEXT NOT NULL,
 item TEXT NOT NULL, PRIMARY KEY(user_id,item_id,played_at)
);
CREATE INDEX IF NOT EXISTS history_user_date ON listening_history(user_id,played_at DESC);
CREATE TABLE IF NOT EXISTS push_tokens (
 token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS push_tokens_user ON push_tokens(user_id);
CREATE INDEX IF NOT EXISTS push_tokens_session ON push_tokens(session_hash);
CREATE TABLE IF NOT EXISTS push_jobs (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, post_id TEXT REFERENCES posts(id) ON DELETE CASCADE,
 conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE, token TEXT NOT NULL REFERENCES push_tokens(token) ON DELETE CASCADE,
 kind TEXT NOT NULL, ticket TEXT, attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS push_jobs_due ON push_jobs(due_at);
CREATE INDEX IF NOT EXISTS push_jobs_user ON push_jobs(user_id);
CREATE INDEX IF NOT EXISTS push_jobs_token ON push_jobs(token);
CREATE INDEX IF NOT EXISTS push_jobs_post ON push_jobs(post_id);
CREATE INDEX IF NOT EXISTS push_jobs_conv ON push_jobs(conversation_id);
CREATE TABLE IF NOT EXISTS spotify (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 credentials TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_states (
 state_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 verifier TEXT NOT NULL, return_uri TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_states_expires ON oauth_states(expires_at);
CREATE INDEX IF NOT EXISTS oauth_states_user ON oauth_states(user_id);
CREATE TABLE IF NOT EXISTS password_resets (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS password_resets_user ON password_resets(user_id);

CREATE TABLE IF NOT EXISTS duel_votes (
 day INTEGER NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 album_id TEXT NOT NULL,
 PRIMARY KEY(day, user_id)
);
CREATE INDEX IF NOT EXISTS duel_history ON duel_votes(user_id, day DESC);

CREATE TABLE IF NOT EXISTS trivia_scores (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day INTEGER NOT NULL,
 picks TEXT NOT NULL,
 score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 5),
 PRIMARY KEY(user_id, day)
);
CREATE TABLE IF NOT EXISTS profile_pins (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS profile_pins_post ON profile_pins(post_id);
