-- Migration date: 2026-11-29
create table if not exists public.project_evidence (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  number integer not null check(number > 0),
  source_version_id uuid not null,
  document_id uuid references public.documents(id) on delete set null,
  version_id uuid references public.document_versions(id) on delete set null,
  version_number integer, filename text not null, file_type text, filed_sha256 text,
  purpose text not null default '', locator text not null default '', missing text not null default '',
  updated_at timestamptz not null default now(), removed_at timestamptz,
  unique(project_id, number),
  check (length(purpose)<=3000 and length(locator)<=200 and length(missing)<=3000)
);
create unique index if not exists project_evidence_source on public.project_evidence(project_id,source_version_id) where removed_at is null;
alter table public.project_evidence enable row level security;
revoke all on public.project_evidence from public,anon,authenticated;
grant select,insert,update,delete on public.project_evidence to service_role;

-- Source ownership/workspace, destination permissions and the exact version are rechecked at commit.
create or replace function public.file_project_evidence(p_project uuid,p_actor uuid,p_email text,p_document uuid,
  p_version uuid,p_revision uuid,p_copy uuid,p_paths jsonb,p_notes jsonb)
returns public.project_evidence language plpgsql security definer set search_path = '' as $$
declare
  project public.projects%rowtype;
  source_doc public.documents%rowtype;
  source_v public.document_versions%rowtype;
  entry public.project_evidence%rowtype;
  pinned_id uuid;
  pinned_version uuid;
  source_org uuid;
begin
  select * into project from public.projects where id=p_project and archived_at is null for update;
  if not found or coalesce(public.project_access_role(project.id,project.user_id,project.org_id,p_actor::text,p_email),'') not in ('editor','owner') then
    raise exception 'evidence_access_denied' using errcode='42501'; end if;
  select * into source_doc from public.documents where id=p_document and archived_at is null for share;
  if not found or not public.document_text_access(p_document,p_actor::text,p_email) then
    raise exception 'source_unavailable' using errcode='P0002'; end if;
  if source_doc.project_id is distinct from p_project then
    if source_doc.user_id is distinct from p_actor then raise exception 'evidence_access_denied' using errcode='42501'; end if;
    select coalesce((select p.org_id from public.projects p where p.id=source_doc.project_id),
      (select w.org_id from public.workflows w where w.id=source_doc.workflow_id),source_doc.org_id) into source_org;
    if source_org is distinct from project.org_id then raise exception 'evidence_workspace_mismatch' using errcode='42501'; end if;
  end if;
  select * into source_v from public.document_versions where id=p_version and document_id=p_document and deleted_at is null for share;
  if not found or source_v.storage_path is null then raise exception 'source_unavailable' using errcode='P0002'; end if;
  select * into entry from public.project_evidence where project_id=p_project and removed_at is null
    and (source_version_id=p_version or version_id=p_version);
  if found then return entry; end if;
  if source_v.text_revision is distinct from p_revision then raise exception 'source_changed' using errcode='40001'; end if;
  if source_doc.project_id=p_project then
    pinned_id:=p_document; pinned_version:=p_version;
  else
    if p_copy is null or coalesce(p_paths->>'storage_path','')='' then raise exception 'missing_copy'; end if;
    pinned_id:=p_copy;
    insert into public.documents(id,project_id,org_id,user_id,status) values (p_copy,p_project,project.org_id,p_actor,source_doc.status);
    pinned_version:=(public.create_document_version(p_copy,jsonb_build_object(
      'storage_path',p_paths->>'storage_path','pdf_storage_path',p_paths->>'pdf_storage_path',
      'source','upload','version_number',coalesce(source_v.version_number,1),'filename',source_v.filename,
      'file_type',source_v.file_type,'size_bytes',source_v.size_bytes,'page_count',source_v.page_count,
      'textless_page_count',source_v.textless_page_count,'content_sha256',p_paths->>'content_sha256'),true)->>'id')::uuid;
  end if;
  insert into public.project_evidence(id,project_id,number,source_version_id,document_id,version_id,version_number,filename,file_type,filed_sha256,purpose,locator,missing)
    values(coalesce((p_notes->>'filing_id')::uuid,gen_random_uuid()),p_project,(select coalesce(max(number),0)+1 from public.project_evidence where project_id=p_project),p_version,pinned_id,pinned_version,
      source_v.version_number,coalesce(source_v.filename,'Document'),source_v.file_type,coalesce(p_paths->>'content_sha256',source_v.content_sha256),
      coalesce(p_notes->>'purpose',''),coalesce(p_notes->>'locator',''),coalesce(p_notes->>'missing','')) returning * into entry;
  return entry;
end; $$;
revoke all on function public.file_project_evidence(uuid,uuid,text,uuid,uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.file_project_evidence(uuid,uuid,text,uuid,uuid,uuid,uuid,jsonb,jsonb) to service_role;
