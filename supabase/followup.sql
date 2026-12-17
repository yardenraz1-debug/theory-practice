CREATE OR REPLACE FUNCTION public.theory_push_claim_due_v2()
 RETURNS TABLE(endpoint text, p256dh text, auth text, kind text, done integer, goal integer, prior_day text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  v_local timestamp;
  v_date date;
  v_secs int;
  v_done int;
  v_goal int;
  v_kind text;
begin
  for r in
    select s.*, p.data as pdata
    from public.theory_push s
    left join public.theory_progress p on p.name = s.name
    where s.enabled
    for update of s
  loop
    v_local := now() at time zone r.tz;
    v_date := v_local::date;
    v_secs := extract(epoch from v_local::time)::int;
    v_kind := null;
    -- Treat two times less than half an hour apart as one reminder.
    if r.last_remind = v_date and abs(extract(epoch from (r.nudge_at - r.remind_at))) < 1800 then
      continue;
    end if;
    if r.last_nudge is distinct from v_date
       and ((v_secs - extract(epoch from r.nudge_at)::int)) between 0 and 1799 then
      v_kind := 'nudge';
    elsif r.last_remind is distinct from v_date
       and ((v_secs - extract(epoch from r.remind_at)::int)) between 0 and 1799 then
      v_kind := 'remind';
    end if;
    continue when v_kind is null;

    v_done := coalesce((r.pdata->'daily'->>to_char(v_date, 'YYYY-MM-DD'))::int, 0);
    v_goal := coalesce(nullif((r.pdata->'settings'->>'goal')::int, 0), 20);

    if v_kind = 'nudge' then
      update public.theory_push set last_nudge = v_date, last_remind = v_date
      where theory_push.endpoint = r.endpoint;
    else
      update public.theory_push set last_remind = v_date where theory_push.endpoint = r.endpoint;
    end if;

    continue when v_done >= v_goal;
    endpoint := r.endpoint; p256dh := r.p256dh; auth := r.auth;
    kind := v_kind; done := v_done; goal := v_goal;
    prior_day := case
      when r.pdata->'daily' ? to_char(v_date - 1,'YYYY-MM-DD') then
        case when (r.pdata->'daily'->>to_char(v_date - 1,'YYYY-MM-DD'))::int >= v_goal then 'met' else 'partial' end
      when not coalesce(r.pdata->'days' ? to_char(v_date - 1,'YYYY-MM-DD'),false)
        and exists (select 1 from jsonb_object_keys(r.pdata->'daily') as d(key) where d.key < to_char(v_date - 1,'YYYY-MM-DD')) then 'missed'
      else null end;
    return next;
  end loop;
end;
$function$
;
revoke all on function public.theory_push_claim_due_v2() from public, anon, authenticated;
grant execute on function public.theory_push_claim_due_v2() to service_role;
