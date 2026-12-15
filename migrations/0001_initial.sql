PRAGMA foreign_keys = ON;
CREATE TABLE challenges (
 id TEXT PRIMARY KEY,
 tender_id TEXT NOT NULL,
 contract_id TEXT NOT NULL UNIQUE,
 title TEXT NOT NULL,
 description TEXT NOT NULL,
 buyer TEXT NOT NULL,
 buyer_context TEXT NOT NULL,
 category TEXT NOT NULL,
 actual_price_minor INTEGER NOT NULL CHECK(typeof(actual_price_minor)='integer' AND actual_price_minor BETWEEN 50000 AND 1000000000),
 currency TEXT NOT NULL CHECK(currency='UAH'),
 source_url TEXT NOT NULL CHECK(source_url LIKE 'https://prozorro.gov.ua/tender/UA-%'),
 signed_at TEXT NOT NULL,
 source_snapshot TEXT NOT NULL CHECK(json_valid(source_snapshot)),
 difficulty REAL NOT NULL,
 unusual INTEGER NOT NULL DEFAULT 0 CHECK(unusual IN (0,1)),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','rejected')),
 created_at TEXT NOT NULL
);
CREATE INDEX challenges_status ON challenges(status,created_at);
CREATE TABLE editions (
 id TEXT PRIMARY KEY,
 number INTEGER NOT NULL UNIQUE CHECK(number>0),
 release_date TEXT NOT NULL UNIQUE CHECK(length(release_date)=10 AND date(release_date)=release_date),
 published_at TEXT,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','published')),
 CHECK((status='published')=(published_at IS NOT NULL))
);
CREATE TABLE edition_challenges (
 edition_id TEXT NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
 challenge_id TEXT NOT NULL UNIQUE REFERENCES challenges(id),
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 5),
 PRIMARY KEY(edition_id,position)
);
CREATE TABLE game_sessions (
 id TEXT PRIMARY KEY,
 edition_id TEXT NOT NULL REFERENCES editions(id),
 player_id TEXT NOT NULL,
 created_at TEXT NOT NULL,
 completed_at TEXT,
 UNIQUE(edition_id,player_id)
);
CREATE INDEX sessions_edition_completion ON game_sessions(edition_id,completed_at);
CREATE TABLE guesses (
 session_id TEXT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 5),
 guessed_price_minor INTEGER NOT NULL CHECK(typeof(guessed_price_minor)='integer' AND guessed_price_minor > 0),
 score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100),
 created_at TEXT NOT NULL,
 PRIMARY KEY(session_id,position)
);
CREATE TABLE reports (
 id TEXT PRIMARY KEY,
 session_id TEXT NOT NULL REFERENCES game_sessions(id),
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 5),
 message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 1000),
 created_at TEXT NOT NULL
);
CREATE TABLE rate_limits (key TEXT NOT NULL, window INTEGER NOT NULL, count INTEGER NOT NULL CHECK(count>0), PRIMARY KEY(key,window));
CREATE INDEX rate_limits_window ON rate_limits(window);
CREATE TABLE ingest_cursors (feed TEXT PRIMARY KEY,cursor TEXT NOT NULL,updated_at TEXT NOT NULL);

CREATE TRIGGER edition_insert_as_draft BEFORE INSERT ON editions
WHEN NEW.status!='draft'
BEGIN SELECT RAISE(ABORT,'create an edition as draft'); END;

CREATE TRIGGER edition_ready_gate BEFORE UPDATE OF status ON editions
WHEN NEW.status IN ('scheduled','published')
BEGIN
 SELECT CASE WHEN
 (SELECT count(*) FROM edition_challenges ec JOIN challenges c ON c.id=ec.challenge_id WHERE ec.edition_id=NEW.id AND c.status='approved')!=5
 OR (SELECT count(DISTINCT c.category) FROM edition_challenges ec JOIN challenges c ON c.id=ec.challenge_id WHERE ec.edition_id=NEW.id)<3
 OR (SELECT sum(c.unusual) FROM edition_challenges ec JOIN challenges c ON c.id=ec.challenge_id WHERE ec.edition_id=NEW.id)<1
 THEN RAISE(ABORT,'needs five approved challenges, three categories, and an unusual challenge') END;
END;

CREATE TRIGGER edition_published_update BEFORE UPDATE ON editions WHEN OLD.status='published'
BEGIN SELECT RAISE(ABORT,'published edition is immutable'); END;
CREATE TRIGGER edition_published_delete BEFORE DELETE ON editions WHEN OLD.status='published'
BEGIN SELECT RAISE(ABORT,'published edition is immutable'); END;
CREATE TRIGGER edition_assignment_insert BEFORE INSERT ON edition_challenges
WHEN EXISTS (SELECT 1 FROM editions WHERE id=NEW.edition_id AND status!='draft')
BEGIN SELECT RAISE(ABORT,'edition is locked'); END;
CREATE TRIGGER edition_assignment_delete BEFORE DELETE ON edition_challenges
WHEN EXISTS (SELECT 1 FROM editions WHERE id=OLD.edition_id AND status!='draft')
BEGIN SELECT RAISE(ABORT,'edition is locked'); END;
CREATE TRIGGER edition_assignment_update BEFORE UPDATE ON edition_challenges
WHEN EXISTS (SELECT 1 FROM editions WHERE id IN (OLD.edition_id,NEW.edition_id) AND status!='draft')
BEGIN SELECT RAISE(ABORT,'edition is locked'); END;
CREATE TRIGGER challenge_locked_update BEFORE UPDATE ON challenges
WHEN EXISTS (SELECT 1 FROM editions e JOIN edition_challenges ec ON e.id=ec.edition_id WHERE ec.challenge_id=OLD.id AND e.status IN ('scheduled','published'))
BEGIN SELECT RAISE(ABORT,'challenge is used by a scheduled or published edition'); END;
CREATE TRIGGER challenge_locked_delete BEFORE DELETE ON challenges
WHEN EXISTS (SELECT 1 FROM editions e JOIN edition_challenges ec ON e.id=ec.edition_id WHERE ec.challenge_id=OLD.id AND e.status IN ('scheduled','published'))
BEGIN SELECT RAISE(ABORT,'challenge is used by a scheduled or published edition'); END;
