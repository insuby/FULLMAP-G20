// SPDX-License-Identifier: GPL-3.0-or-later
// USB folder or published catalog + upstream Store JS modules, no vehicle access.
// node tools/fullmap_store_compat.test.js <official-updater-js-dir> <catalog.json>
'use strict';
const assert = require('assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const {createHash}=require('crypto');
const upstream=path.resolve(process.argv[2]),catalogFile=path.resolve(process.argv[3]);
const catalog=require(path.join(upstream,'catalog.js'));
const sources=require(path.join(upstream,'sources.js'));
const bytes=fs.readFileSync(catalogFile);
const parsed=catalog.parse(bytes.toString('utf8'));
assert.deepStrictEqual(parsed.skipped||[],[]);
const ids=parsed.components.filter(c=>c.id!=='atlanteg_telebimmer').map(c=>c.id).sort();
assert.deepStrictEqual(ids,['atlanteg_fullmap','fullmap-map']);
const get=(id)=>parsed.components.find(c=>c.id===id);
const telebimmer=get('atlanteg_telebimmer');
if(telebimmer) {
 assert.equal(telebimmer.build,'unit');
 assert.deepStrictEqual(telebimmer.requires,{});
}
const version=get('atlanteg_fullmap').version;
assert.equal(get('atlanteg_fullmap').requires['fullmap-map'],version);
assert.equal(get('fullmap-map').requires['cluster-render'],'0.11.1');
assert(!get('cluster-render')); // Shared backend remains owned by its official source.
assert.equal(get('atlanteg_fullmap').build,'unit');
const usb=get('fullmap-map').artifact.url===get('fullmap-map').artifact.name;
const source=usb ? {id:'fullmap',type:'usb',root:path.dirname(catalogFile)} :
 sources.checkStored({id:'fullmap',type:'github',repo:'insuby/FULLMAP-G20',channel:'releases'});
const requested=[];
const reader=sources.reader(source,{
 githubApi:'https://api.github.com',version:'fullmap-compat-test',tokenFor:()=>'',
 net:{cached:(url,headers)=>{
  requested.push(url);assert(!headers.Authorization);
  assert.equal(url,'https://github.com/insuby/FULLMAP-G20/releases/download/catalog/catalog.json');
  return Promise.resolve(bytes);
 },get:()=>{throw Error('unexpected download during listing');}}
});
(async()=>{
 const listing=await reader.catalog();
 assert.equal(listing.mode,'catalog');
 assert.equal(listing.components.length,parsed.components.length);
 if(usb){
  assert.equal(reader.network,false);
  assert.equal(listing.components.length,2);
  for(const entry of listing.components){
   assert.equal(entry.artifact.url,entry.artifact.name);
   const data=await reader.artifact(entry);
   assert.equal(data.length,entry.artifact.size);
   assert.equal(createHash('sha256').update(data).digest('hex'),entry.artifact.sha256);
   if(entry.icon) await reader.icon(entry);
  }
  assert.equal(requested.length,0);
 }else{
  assert.equal(listing.channel,'releases');assert.equal(listing.public,true);assert.equal(requested.length,1);
 }
 if(!usb) {
  const base='https://github.com/insuby/FULLMAP-G20/releases/download/g20-'+version+'-rc1/';
  for(const entry of parsed.components) {
   assert.equal(entry.artifact.url,base+entry.artifact.name);
   if(entry.icon) assert.equal(entry.icon.ref,base+entry.id+'.png');
  }
 }
 const entries=parsed.components.map(entry=>({entry,source:'fullmap'}));
 assert(catalog.plan(entries,[]).every(r=>r.status==='available'));
 const installed=parsed.components.map(c=>({id:c.id,kind:c.kind,version:c.version}));
 // External backend has its own origin/version and is not a FULLMAP update.
 const backend={id:'cluster-render',kind:'tool',version:'0.11.1',title:'Cluster renderer',artifact:{size:1}};
 const shared=catalog.plan(entries.concat([{entry:backend,source:'idrive-apps'}]),installed.concat([{id:'cluster-render',kind:'tool',version:'0.11.1'}]));
 assert(shared.every(r=>r.status==='installed'));
 assert.equal(shared.find(r=>r.id==='cluster-render').source,'idrive-apps');
 assert(catalog.plan(entries,installed).every(r=>r.status==='installed'));
 // Hypothetical next version is a planner fixture only; it is never published.
 const next=version.split('.').map(Number);next[2]++;
 const future=JSON.parse(bytes.toString('utf8'));
 future.components.filter(c=>ids.includes(c.id)).forEach(c=>{c.version=next.join('.');c.artifact.name=c.id+'@'+c.version+'.tgz';
  c.artifact.url=usb ? c.artifact.name : 'https://github.com/insuby/FULLMAP-G20/releases/download/g20-'+c.version+'-rc1/'+c.artifact.name;
  Object.keys(c.requires).forEach(k=>{if(k==='fullmap-map')c.requires[k]=c.version;});});
 assert.equal(future.components.find(c=>c.id==='fullmap-map').requires['cluster-render'],'0.11.1');
 const futureEntries=catalog.parse(JSON.stringify(future)).components.map(entry=>({entry,source:'fullmap'}));
 const updates=catalog.plan(futureEntries,installed).filter(r=>r.status==='update');
 assert.deepStrictEqual(updates.map(r=>r.id).sort(),ids);
 assert(updates.every(r=>r.source==='fullmap'));
 if(process.argv[4]) {
  const ui=fs.readFileSync(path.resolve(process.argv[4]),'utf8');
  const start=ui.indexOf("case 'update-all': {");
  const end=ui.indexOf("case 'remove':",start);
  assert(start>=0&&end>start);
  const queued=[];
  const state={_connected:true,_st:{busy:null,components:updates.concat([
   {id:'another_app',source:'another_source',status:'update'},
   {id:'robertn_store',source:'builtin',status:'update'},
   {id:'already_current',status:'installed'},
   {id:'blocked_update',status:'update',blocked:'another origin'}
  ])},_install:id=>queued.push(id)};
  const run=vm.runInNewContext('(function(){switch("update-all"){'+ui.slice(start,end)+'}})',{
   APP_ID:'robertn_store',rowAction:row=>row.blocked?null:'install'
  });
  run.call(state);
  assert.deepStrictEqual(queued.slice().sort(),ids.concat(['another_app','robertn_store']).sort());
  assert.equal(queued[queued.length-1],'robertn_store');
  console.log('Official Store Update all handler: FULLMAP + other source updates queued together; Store last: PASS');
 }
 console.log(`Store: ${usb ? 'offline USB' : 'public Releases'} reader, ${parsed.components.length} components, shared renderer and FULLMAP updates: PASS`);
})().catch(e=>{console.error(e);process.exitCode=1;});
