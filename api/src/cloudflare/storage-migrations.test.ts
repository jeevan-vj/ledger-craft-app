import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { executableMigrationSql } from './migration-sql';

describe('Durable Object migration SQL', () => {
 it('removes Drizzle breakpoint metadata including trailing comment-only segments without changing the immutable source', () => {
  const source='CREATE TABLE sample(id TEXT);--> statement-breakpoint\n\n';
  expect(executableMigrationSql(source)).toBe('CREATE TABLE sample(id TEXT);');
  expect(source).toContain('--> statement-breakpoint');
 });
 it('0045 keeps existing GST returns and audit events, and only widens the action list', () => {
  const db=new DatabaseSync(':memory:');
  try {
   db.exec('PRAGMA foreign_keys=ON');
   const directory=new URL('../../sqlite-migrations/',import.meta.url);
   const files=readdirSync(directory).filter(name=>name.endsWith('.sql')).sort();
   const target='0045_gst-review-and-reminders.sql';
   expect(files[files.indexOf(target)-1]).toBe('0044_azure-document-intelligence-provider.sql');
   const run=(name:string)=>db.exec(executableMigrationSql(readFileSync(new URL(name,directory),'utf8')));
   files.slice(0,files.indexOf(target)).forEach(run);
   db.exec("INSERT INTO organisations(id,name) VALUES ('org','Org'); INSERT INTO users(id,name,email) VALUES ('u','U','u@example.test')");
   db.exec("INSERT INTO tax_returns(id,organisation_id,user_id,period_start,period_end,return_type,status) VALUES ('r','org','u','2026-09-01','2026-10-31','GST','submitted')");
   db.exec("INSERT INTO gst_return_audit_events(id,organisation_id,tax_return_id,actor_id,action,reason,created_at) VALUES ('e1','org','r','u','reopen','First',1000),('e2','org','r','u','reopen','Second',2000)");
   const events=()=>db.prepare('SELECT * FROM gst_return_audit_events ORDER BY id').all();
   const before=events();
   expect(()=>db.exec("INSERT INTO gst_return_audit_events(id,organisation_id,tax_return_id,actor_id,action,reason) VALUES ('e3','org','r','u','approve','')")).toThrow(/CHECK/);
   run(target);
   expect(events()).toEqual(before);
   expect(db.prepare('SELECT status, review_status FROM tax_returns').get()).toEqual({status:'submitted',review_status:'prepared'});
   expect(db.prepare('SELECT count(*) AS n FROM gst_workflow_settings').get()).toEqual({n:0});
   db.exec("INSERT INTO gst_return_audit_events(id,organisation_id,tax_return_id,actor_id,action,reason) VALUES ('e3','org','r','u','approve','')");
   expect(()=>db.exec("INSERT INTO gst_return_audit_events(id,organisation_id,tax_return_id,actor_id,action,reason) VALUES ('e4','org','r','u','other','')")).toThrow(/CHECK/);
   expect(()=>db.exec("INSERT INTO gst_return_audit_events(id,organisation_id,tax_return_id,actor_id,action,reason) VALUES ('e5','org','missing','u','approve','')")).toThrow(/FOREIGN KEY/);
   expect(()=>db.exec("DELETE FROM tax_returns WHERE id='r'")).toThrow(/FOREIGN KEY/);
   expect(()=>db.exec("UPDATE tax_returns SET review_status='filed'")).toThrow(/CHECK/);
   expect(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='gst_return_audit_events' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>(row as {name:string}).name)).toEqual(['gst_return_audit_events_org_id_uidx','gst_return_audit_events_org_idx']);
   expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {db.close();}
 });
 it('0046 only adds: existing business profiles keep every value and get no entity type', () => {
  const db=new DatabaseSync(':memory:');
  try {
   db.exec('PRAGMA foreign_keys=ON');
   const directory=new URL('../../sqlite-migrations/',import.meta.url);
   const files=readdirSync(directory).filter(name=>name.endsWith('.sql')).sort();
   const target='0046_tax-set-aside.sql';
   expect(files[files.indexOf(target)-1]).toBe('0045_gst-review-and-reminders.sql');
   const run=(name:string)=>db.exec(executableMigrationSql(readFileSync(new URL(name,directory),'utf8')));
   files.slice(0,files.indexOf(target)).forEach(run);
   db.exec("INSERT INTO organisations(id,name) VALUES ('org','Org'); INSERT INTO users(id,name,email) VALUES ('u','U','u@example.test')");
   db.exec("INSERT INTO business_profiles(id,organisation_id,user_id,name,email,tax_id) VALUES ('p','org','u','Kauri','k@example.test','49091850')");
   const before=db.prepare('SELECT * FROM business_profiles').get() as Record<string,unknown>;
   run(target);
   expect(db.prepare('SELECT * FROM business_profiles').get()).toEqual({...before,entity_type:null});
   expect(()=>db.exec("UPDATE business_profiles SET entity_type='trust'")).toThrow(/CHECK/);
   db.exec("UPDATE business_profiles SET entity_type='company'");
   db.exec("INSERT INTO tax_estimate_inputs(id,organisation_id,tax_year,updated_by) VALUES ('a','org',2027,'u'),('b','org',2028,'u')");
   expect(()=>db.exec("INSERT INTO tax_estimate_inputs(id,organisation_id,tax_year,updated_by) VALUES ('c','org',2027,'u')")).toThrow(/UNIQUE/);
   expect(()=>db.exec("INSERT INTO tax_estimate_inputs(id,organisation_id,tax_year,updated_by) VALUES ('d','missing',2027,'u')")).toThrow(/FOREIGN KEY/);
   expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {db.close();}
 });
 it('0047 adds quote request tables that keep each request tied to its own company', () => {
  const db=new DatabaseSync(':memory:');
  try {
   db.exec('PRAGMA foreign_keys=ON');
   const directory=new URL('../../sqlite-migrations/',import.meta.url);
   const files=readdirSync(directory).filter(name=>name.endsWith('.sql')).sort();
   const target='0047_quote-requests.sql';
   expect(files[files.indexOf(target)-1]).toBe('0046_tax-set-aside.sql');
   const run=(name:string)=>db.exec(executableMigrationSql(readFileSync(new URL(name,directory),'utf8')));
   const schema=()=>db.prepare("SELECT name, sql FROM sqlite_master WHERE tbl_name NOT LIKE 'quote_request%' ORDER BY name").all();
   files.slice(0,files.indexOf(target)).forEach(run);
   const before=schema();
   run(target);
   expect(schema()).toEqual(before);
   db.exec("INSERT INTO organisations(id,name) VALUES ('org','Org'),('other','Other')");
   db.exec("INSERT INTO quote_request_sources(id,organisation_id,name,key_hash,key_hint,created_by) VALUES ('s','org','Site','h','abcd','u')");
   const insert=(id:string,org:string,external:string,status='new')=>db.exec(`INSERT INTO quote_requests(id,organisation_id,source_id,external_id,payload_hash,name,email,message,items,status) VALUES ('${id}','${org}','s','${external}','p','N','n@example.test','M','[]','${status}')`);
   insert('a','org','1');
   expect(()=>insert('b','org','1')).toThrow(/UNIQUE/);
   expect(()=>insert('c','other','2')).toThrow(/FOREIGN KEY/);
   expect(()=>insert('d','org','3','quoted')).toThrow(/CHECK/);
   expect(()=>insert('e','org','4','other')).toThrow(/CHECK/);
   expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {db.close();}
 });
 it('executes the complete generated migration sequence and preserves foreign-key integrity', () => {
  const db=new DatabaseSync(':memory:');
  try {
   db.exec('PRAGMA foreign_keys=ON');
   const directory=new URL('../../sqlite-migrations/',import.meta.url);
   for(const filename of readdirSync(directory).filter(name=>name.endsWith('.sql')).sort()) {
    const executable=executableMigrationSql(readFileSync(new URL(filename,directory),'utf8'));
    expect(executable).not.toContain('--> statement-breakpoint');
    db.exec(executable);
   }
   expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
   expect(db.prepare('PRAGMA foreign_key_list(accounting_period_events)').all()).toHaveLength(1);
   expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'assistant_turns'").all()).toHaveLength(1);
   db.exec('DROP TABLE assistant_turns');
   expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'assistant_turns'").all()).toEqual([]);
  } finally {db.close();}
 });
});
