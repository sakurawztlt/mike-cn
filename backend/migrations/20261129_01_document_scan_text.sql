-- Migration date: 2026-11-29
-- OCR is a search lead. It never enters the text channel used to verify quotations.
alter table public.document_version_texts
  add column if not exists ocr_content text,
  add column if not exists ocr_missing_pages integer;

create or replace function public.queue_document_text(p_version_id uuid, p_retry_failed boolean default false)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.document_versions%rowtype; t public.document_version_texts%rowtype;
begin
  select * into v from public.document_versions where id=p_version_id and deleted_at is null and storage_path is not null for update;
  if not found then return false; end if;
  select * into t from public.document_version_texts where version_id=v.id;
  if t.source_revision=v.text_revision and t.extractor_version=1 and
    (t.status='ready' or (t.status='failed' and not p_retry_failed)) then return false; end if;
  if exists(select 1 from public.db_jobs where dedupe_key='document.text:'||v.id||':'||v.text_revision
    and status in ('pending','running')) then return false; end if;
  insert into public.document_version_texts(version_id,source_revision)
    values(v.id,v.text_revision)
    on conflict(version_id) do update set source_revision=excluded.source_revision,
      extractor_version=1,status='pending',text_content=null,source_sha256=null,
      textless_page_count=null,ocr_content=null,ocr_missing_pages=null,error_code=null,updated_at=now();
  insert into public.db_jobs(kind,payload,dedupe_key,max_attempts,run_at)
    values('document.extract_text',jsonb_build_object('versionId',v.id,'revision',v.text_revision),
      'document.text:'||v.id||':'||v.text_revision,3,now()+interval '2 seconds')
    on conflict do nothing;
  return true;
end;
$$;

-- Use the same row lock and source-revision fence as native-text publishing.
create or replace function public.publish_document_scan_text(
  p_version_id uuid,p_revision uuid,p_text text,p_sha256 text,p_textless_pages integer,
  p_ocr_content text,p_ocr_missing_pages integer
) returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if not public.publish_document_text(p_version_id,p_revision,p_text,p_sha256,p_textless_pages) then
    return false;
  end if;
  update public.document_version_texts set ocr_content=p_ocr_content,ocr_missing_pages=p_ocr_missing_pages
    where version_id=p_version_id and source_revision=p_revision;
  return found;
end;
$$;

-- Existing scans stay ready and readable while their independent OCR pass runs.
create or replace function public.backfill_document_scan_text(p_limit integer default 100)
returns integer language sql security invoker set search_path=public,pg_temp as $$
  with candidates as (
    select v.id,v.text_revision from public.document_version_texts t
    join public.document_versions v on v.id=t.version_id and v.text_revision=t.source_revision
    join public.documents d on d.id=v.document_id
    where t.status='ready' and t.extractor_version=1 and t.textless_page_count>0 and t.ocr_missing_pages is null
      and lower(coalesce(v.file_type,''))='pdf' and v.deleted_at is null and v.storage_path is not null and d.archived_at is null
      and not exists(select 1 from public.db_jobs j where j.dedupe_key='document.text:'||v.id||':'||v.text_revision
        and j.status in ('pending','running'))
    order by (v.id=d.current_version_id) desc,v.id
    limit least(greatest(coalesce(p_limit,100),1),500)
    for update of v skip locked
  ), queued as (
    insert into public.db_jobs(kind,payload,dedupe_key,max_attempts)
      select 'document.extract_text',jsonb_build_object('versionId',id,'revision',text_revision,'ocrBackfill',true),
        'document.text:'||id||':'||text_revision,3 from candidates
      on conflict do nothing returning 1
  ) select count(*)::integer from queued;
$$;

revoke all on function public.publish_document_scan_text(uuid,uuid,text,text,integer,text,integer),
  public.backfill_document_scan_text(integer) from public,anon,authenticated;
grant execute on function public.publish_document_scan_text(uuid,uuid,text,text,integer,text,integer),
  public.backfill_document_scan_text(integer) to service_role;

create or replace function public.find_document_text(
  p_user_id text,p_user_email text,p_workspace text,p_scope text,p_query text,
  p_project_id uuid default null,p_document_id uuid default null,p_version_id uuid default null,
  p_limit integer default 10,p_offset integer default 0
) returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb; project_allowed boolean; page_limit integer:=least(greatest(coalesce(p_limit,10),1),20);
begin
  if p_scope is null or p_scope not in ('project','library','templates','document') or p_query is null
    or char_length(trim(p_query))<2 or char_length(p_query)>500
    or p_offset is null or p_offset<0 or p_offset>100000
    or (p_scope='project' and p_project_id is null)
    or (p_scope='document' and p_document_id is null)
    or (p_version_id is not null and p_scope<>'document') then
    raise exception 'Invalid document search' using errcode='22023';
  end if;
  if p_scope='project' then
    select public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) is not null
      into project_allowed from public.projects p where p.id=p_project_id;
  end if;
  with eligible as materialized (
    select d.id document_id,d.library_kind,v.id version_id,v.version_number,v.filename,v.file_type,
      v.storage_path,v.text_revision
    from public.documents d join public.document_versions v on v.document_id=d.id
    where d.archived_at is null and v.deleted_at is null
      and (case when p_version_id is null then v.id=d.current_version_id else v.id=p_version_id end)
      and (case when coalesce(p_workspace,'personal')='personal' then d.org_id is null else d.org_id=p_workspace::uuid end)
      and case p_scope
        when 'project' then d.project_id=p_project_id
        when 'library' then d.project_id is null and d.workflow_id is null and d.library_kind='file' and d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        when 'templates' then d.project_id is null and d.workflow_id is null and d.library_kind='template' and d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        when 'document' then d.id=p_document_id
        else false end
      and case when p_scope='project' then coalesce(project_allowed,false) and public.org_is_active(d.org_id)
        else public.document_text_access(d.id,p_user_id,p_user_email) end
  ), coverage as (
    select count(*) total_versions,
      count(*) filter(where t.status='ready') indexed_versions,
      count(*) filter(where t.status='failed') failed_versions,
      count(*) filter(where t.status is null or t.status in ('pending','processing')) pending_versions,
      count(*) filter(where t.status='ready' and coalesce(t.ocr_missing_pages,t.textless_page_count)>0) versions_needing_ocr
    -- Each eligible version's text is one primary-key probe (OFFSET 0 keeps
    -- the subquery from being flattened). Joined freely, a reused generic
    -- plan scanned the text table, or its trigram index, across all tenants.
    from eligible e left join lateral (
      select item.status,item.textless_page_count,item.ocr_missing_pages from public.document_version_texts item
      where item.version_id=e.version_id and item.source_revision=e.text_revision and item.extractor_version=1
      offset 0
    ) t on true
  ), hits as (
    select e.*,t.search_text,t.is_ocr,strpos(lower(t.search_text),lower(p_query)) pos
    from eligible e cross join lateral (
      select candidate.search_text,candidate.is_ocr
      from public.document_version_texts item
      cross join lateral (values (item.text_content,false),(item.ocr_content,true)) candidate(search_text,is_ocr)
      where item.version_id=e.version_id and item.source_revision=e.text_revision
        and item.status='ready' and item.extractor_version=1 and lower(candidate.search_text) like
          '%'||replace(replace(replace(lower(p_query),'\','\\'),'%','\%'),'_','\_')||'%' escape '\'
      order by candidate.is_ocr limit 1
    ) t
    order by e.document_id,e.version_id limit page_limit+1 offset p_offset
  ), page as (
    select * from hits order by document_id,version_id limit page_limit
  )
  select jsonb_build_object('coverage',(select to_jsonb(coverage) from coverage),
    'next_offset',case when (select count(*) from hits)>page_limit then p_offset+page_limit else null end,
    'matches',coalesce((select jsonb_agg(jsonb_build_object(
      'document_id',document_id,'version_id',version_id,'version_number',version_number,
      'revision',text_revision,'filename',filename,'file_type',file_type,'storage_path',storage_path,
      'library_kind',library_kind,'start_char',pos-1,'end_char',pos-1+char_length(p_query),
      'excerpt_start_char',greatest(pos-161,0),
      'is_ocr',is_ocr,'excerpt',substring(search_text from greatest(pos-160,1) for char_length(p_query)+320)
    ) order by document_id,version_id) from page),'[]'::jsonb)) into result;
  return result;
end;
$$;

select public.backfill_document_scan_text(100);
