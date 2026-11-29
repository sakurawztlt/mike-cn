-- Transactional regression on a disposable Mike database.
begin;
do $$
declare
  owner_id uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); project_id uuid:=gen_random_uuid();
  source_id uuid:=gen_random_uuid(); first_id uuid; second_id uuid; dest_id uuid:=gen_random_uuid(); rev uuid;
  first_entry public.project_evidence; again public.project_evidence;
begin
  insert into auth.users(id,email) values(owner_id,owner_id||'@example.test'),(outsider,outsider||'@example.test');
  insert into public.projects(id,user_id,name) values(project_id,owner_id,'Synthetic evidence test');
  insert into public.documents(id,user_id,status) values(source_id,owner_id,'ready');
  first_id:=(public.create_document_version(source_id,'{"storage_path":"qa/one.pdf","filename":"Contract.pdf","file_type":"pdf","version_number":1,"source":"upload"}',true)->>'id')::uuid;
  second_id:=(public.create_document_version(source_id,'{"storage_path":"qa/two.pdf","filename":"Contract.pdf","file_type":"pdf","version_number":2,"source":"upload"}',true)->>'id')::uuid;
  select text_revision into rev from public.document_versions where id=first_id;
  begin
    perform public.file_project_evidence(project_id,outsider,'',source_id,first_id,rev,dest_id,'{"storage_path":"qa/copy.pdf"}','{}');
    raise exception 'another account unexpectedly filed this attachment';
  exception when insufficient_privilege then null; end;
  first_entry:=public.file_project_evidence(project_id,owner_id,'',source_id,first_id,rev,dest_id,'{"storage_path":"qa/copy.pdf"}','{"purpose":"test","locator":"p.2"}');
  again:=public.file_project_evidence(project_id,owner_id,'',source_id,first_id,rev,gen_random_uuid(),'{"storage_path":"qa/unused.pdf"}','{}');
  if first_entry.id<>again.id or first_entry.number<>1 or first_entry.version_number<>1 or first_entry.document_id<>dest_id then raise exception 'The selected edition or receipt was lost'; end if;
  if (select current_version_id from public.documents where id=source_id)<>second_id or (select d.project_id from public.documents d where d.id=source_id) is not null then raise exception 'private source was moved'; end if;
  if (select filename from public.document_versions where id=first_entry.version_id)<>'Contract.pdf' then raise exception 'copy was not activated'; end if;
  select text_revision into rev from public.document_versions where id=second_id;
  again:=public.file_project_evidence(project_id,owner_id,'',source_id,second_id,rev,gen_random_uuid(),'{"storage_path":"qa/copy2.pdf"}','{}');
  if again.id=first_entry.id or again.number<>2 or again.version_number<>2 then raise exception 'two editions merged';end if;
  begin
    perform public.file_project_evidence(project_id,owner_id,'',dest_id,second_id,rev,null,'{}','{}');
    raise exception 'version from a different document accepted';
  exception when no_data_found then null; end;
end; $$;
rollback;
