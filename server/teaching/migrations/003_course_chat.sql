-- The gateway's short-lived billing cache is not a learning history.
-- Store the original response separately from public learning projections.
CREATE TABLE teaching.chat_receipts (
  iss text NOT NULL,
  student_id text NOT NULL,
  request_id text NOT NULL,
  discussion_id uuid NOT NULL UNIQUE REFERENCES teaching.discussions,
  receipt text NOT NULL,
  PRIMARY KEY (iss,student_id,request_id),
  FOREIGN KEY (iss,student_id) REFERENCES teaching.accounts
);
