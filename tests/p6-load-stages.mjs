import assert from 'node:assert/strict';
import {createHistogram} from 'node:perf_hooks';

// The production outbox has a lease, not a persistent first claim time.
// On this disposable cluster only, record committed transitions using the
// same database clock. The timestamp is taken at the row change, before
// commit, and no identifiers or prompt contents enter the printed report.
export async function stageRecorder(pool){
 await pool.query(`CREATE UNLOGGED TABLE public.p6_outbox_clock(
   id uuid NOT NULL,phase text NOT NULL,at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  CREATE FUNCTION public.p6_outbox_sample() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
   IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.p6_outbox_clock(id,phase) VALUES(NEW.id,NEW.status);
   END IF;
   IF NEW.dispatched_at IS NOT NULL AND OLD.dispatched_at IS NULL THEN
    INSERT INTO public.p6_outbox_clock(id,phase) VALUES(NEW.id,'dispatch');
   END IF;
   RETURN NULL;
  END $$;
  CREATE TRIGGER p6_outbox_timestamp AFTER INSERT OR UPDATE OF status,dispatched_at
   ON teaching.conversation_tasks FOR EACH ROW EXECUTE FUNCTION public.p6_outbox_sample()`);
}

export function distribution(ms){
 const histogram=createHistogram();
 for(const value of ms){
  assert.ok(Number.isFinite(value)&&value>=0,'Missing or invalid duration');
  histogram.record(Math.max(1,Math.round(value*1e6)));
 }
 return {p50Ms:Math.round(histogram.percentile(50)/1e4)/100,p95Ms:Math.round(histogram.percentile(95)/1e4)/100};
}

export async function postgresStages(pool,taskIds){
 assert.ok(taskIds.length);
 assert.equal(new Set(taskIds).size,taskIds.length);
 const {rows}=await pool.query(`WITH clock AS (
  SELECT id,count(*) AS events,
   min(at) FILTER(WHERE phase='queued') AS submitted,
   min(at) FILTER(WHERE phase='running') AS claimed,
   min(at) FILTER(WHERE phase='dispatch') AS dispatched,
   min(at) FILTER(WHERE phase='completed') AS finished
   FROM public.p6_outbox_clock WHERE id=ANY($1::uuid[]) GROUP BY id)
 SELECT EXTRACT(epoch FROM claimed-submitted)::float8*1000 AS queue,
  EXTRACT(epoch FROM dispatched-claimed)::float8*1000 AS prepare,
  EXTRACT(epoch FROM finished-dispatched)::float8*1000 AS deliver
 FROM clock WHERE events=4`,[taskIds]);
 assert.equal(rows.length,taskIds.length,'Expect a single claim, dispatch and completion per measured turn');
 return {queuedToClaim:distribution(rows.map(r=>r.queue)),claimToDispatch:distribution(rows.map(r=>r.prepare)),
   dispatchToCompleted:distribution(rows.map(r=>r.deliver))};
}

export async function stages(pool,turns,streamMs){
 assert.equal(streamMs.length,turns.length);
 // Durations from these three clocks overlap. Never subtract a client
 // timestamp from a database timestamp or sum independent percentiles.
 return {postgres:await postgresStages(pool,turns.map(t=>t.id)),
  simulatedStream:distribution(streamMs),
  client:Object.fromEntries(['submitMs','waitAnswerMs','resumeMs','replayMs']
   .map(name=>[name,distribution(turns.map(r=>r[name]))]))};
}
