-- The runner remains the isolated data plane. The school owns admission, the request binding
-- and the last verified execution receipt. Never import an unrelated token's SQLite history.
CREATE TABLE teaching.school_execution_requests (
 iss text NOT NULL, actor text NOT NULL, role text NOT NULL, request_id uuid NOT NULL,
 retryable boolean NOT NULL DEFAULT false, worker_nonce uuid NOT NULL DEFAULT gen_random_uuid(), digest text NOT NULL, worker text NOT NULL, task_id uuid, receipt jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,actor,role,request_id), UNIQUE(iss,worker,task_id),
 FOREIGN KEY(iss,actor) REFERENCES teaching.accounts,
 CHECK ((task_id IS NULL)=(receipt IS NULL)), CHECK (receipt IS NULL OR jsonb_typeof(receipt)='object')
);
