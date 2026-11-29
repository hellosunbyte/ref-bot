-- Two admins can publish at the same time. A database index, rather than a
-- check in JavaScript, makes the one-open-event rule safe under that race.
CREATE UNIQUE INDEX event_one_open_per_chat
  ON event (chat_id) WHERE status IN ('scheduled', 'active');

ALTER TABLE event ADD CONSTRAINT event_dates_valid
  CHECK (ends_at > starts_at AND cutoff_at <= ends_at);
ALTER TABLE event ADD CONSTRAINT event_settings_valid
  CHECK (min_stay_hours BETWEEN 1 AND 720 AND winner_count BETWEEN 1 AND 100);

-- Prevent a referral from accidentally crediting a participant in another event.
ALTER TABLE participant ADD CONSTRAINT participant_id_event_unique UNIQUE (id, event_id);
ALTER TABLE referral ADD CONSTRAINT referral_participant_same_event
  FOREIGN KEY (participant_id, event_id) REFERENCES participant(id, event_id);
