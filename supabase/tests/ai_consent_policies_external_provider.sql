-- Local rollback-only test for the external-AI consent policy notices.
-- Verifies policy hashes match their exact text, cross-border/AI disclosures
-- are present, and policy rows remain immutable.

begin;

do $$
declare
  v_policy public.consent_policies;
  v_purpose text;
  v_locale text;
  v_found boolean;
  v_immutable_blocked boolean := false;
begin
  foreach v_locale in array array['en', 'bn']
  loop
    foreach v_purpose in array array['ai_extraction', 'ai_form_filling', 'external_submission', 'document_storage']
    loop
      select * into v_policy
      from public.consent_policies
      where purpose = v_purpose
        and locale = v_locale
      order by effective_from desc
      limit 1;

      if v_policy.id is null then
        raise exception 'missing consent policy for %/%', v_purpose, v_locale;
      end if;

      if v_policy.text_hash <> encode(sha256(convert_to(v_policy.text_md, 'UTF8')), 'hex') then
        raise exception 'policy text hash mismatch for %/%', v_purpose, v_locale;
      end if;

      if v_purpose in ('ai_extraction', 'ai_form_filling') then
        if position('OpenRouter' in v_policy.text_md) = 0
           or position('zero-data-retention' in v_policy.text_md) = 0
           or position('deepseek/deepseek-v4.1-flash-1214' in v_policy.text_md) = 0 then
          raise exception 'AI policy %/% is missing required provider/transfer notice text', v_purpose, v_locale;
        end if;
      end if;

      if v_purpose = 'external_submission' then
        if position('CAPTCHA' in v_policy.text_md) = 0
           or position('30 days' in v_policy.text_md) = 0
           or (
             v_locale = 'en'
             and position('never bypassed' in v_policy.text_md) = 0
           )
           or (
             v_locale = 'bn'
             and position('বাইপাস করা হয় না' in v_policy.text_md) = 0
           ) then
          raise exception 'external_submission policy %/% is missing safety/retention notice text', v_purpose, v_locale;
        end if;
      end if;

      begin
        update public.consent_policies set title = title || ' changed' where id = v_policy.id;
      exception
        when others then
          if sqlerrm like '%consent_policy_immutable%' then
            v_immutable_blocked := true;
          else
            raise;
          end if;
      end;

      if not v_immutable_blocked then
        raise exception 'consent policy %/% was unexpectedly mutable', v_purpose, v_locale;
      end if;
      v_immutable_blocked := false;
    end loop;
  end loop;

  select exists (
    select 1 from public.consent_policies
    where purpose = 'ai_extraction'
      and version = '2026-12-20-external-ai-v1'
      and locale = 'en'
  ) into v_found;

  if not v_found then
    raise exception 'expected ai_extraction policy version missing';
  end if;
end
$$;

rollback;
