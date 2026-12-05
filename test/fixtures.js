import { createServer } from 'node:http';
export const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
export const CODE='// ==UserScript==\n// @name Fixture\n// @namespace https://example.test\n// @version 1.0.0\n// @description Fixture\n// @license MIT\n// ==/UserScript==\nconsole.log("fixture");\n';
const token='<input type="hidden" name="authenticity_token" value="fixture-csrf">';
const field=(name,value,type='hidden')=>`<input type="${type}" name="${name}" value="${escape(String(value??''))}">`;
const form=(action,body)=>`<form method="post" action="${action}">${token}${body}</form>`;
export function versionForm(code=CODE,info='old info',warning='') {
  return form('/zh-TW/scripts/999-fixture/versions',`${warning?`<div class="validation-errors"><p>Fixture warning<input type="hidden" name="script_version[${warning}]" value="false"><input type="checkbox" name="script_version[${warning}]" value="true"></p></div>`:''}<textarea name="script_version[code]">\n${escape(code)}</textarea><textarea name="script_version[additional_info][0][attribute_value]">\n${escape(info)}</textarea>${field('script_version[additional_info][0][attribute_default]','true')}${field('script_version[additional_info][0][value_markup]','markdown')}${field('script_version[additional_info][1][attribute_default]','false')}${field('script_version[additional_info][1][attribute_value]','localized unchanged')}${field('script[script_type]',1)}${field('script_version[changelog]','')}${field('commit','Publish','submit')}${field('script_version[attachments][]','signed-fixture-a')}${field('script_version[attachments][]','signed-fixture-b')}`);
}
export async function fakeSite(t) {
  const state={code:CODE,info:'old info',deleted:false,mode:null,replacement:'',promoted:'',sync:'https://example.test/script.user.js',syncType:'automatic',infoSync:'https://example.test/info.md',secret:null,posts:[],requests:[],warning:null,partial:false,timeout:false};
  const syncBody=()=>`${field('_method','patch')}${field('script[sync_identifier]',state.sync,'url')}${field('script[sync_type]',state.syncType)}${field('additional_info_sync[0][attribute_default]','true')}${field('additional_info_sync[0][sync_identifier]',state.infoSync)}${field('additional_info_sync[0][value_markup]','markdown')}${field('update-only','Save','submit')}${field('update-and-sync','Sync','submit')}${field('stop-syncing','Stop','submit')}`;
  const deletion=()=>form('/zh-TW/scripts/999-fixture/'+(state.deleted?'undelete':'delete'),state.deleted?'':`${['keep','blanked','redirect'].map(v=>field('delete_type',v,'radio')).join('')}${field('replaced_by_script_id',state.replacement)}`)+form('/zh-TW/scripts/999-fixture/'+(state.permanent?'unrequest_permanent_deletion':'request_permanent_deletion'),'');
  const server=createServer(async(req,res)=>{
    state.requests.push({url:req.url,cookie:req.headers.cookie,method:req.method});
    const path=new URL(req.url,'http://localhost').pathname;
    const authenticated=req.headers.cookie==='_greasyfork_session=fixture-session';
    if(path==='/zh-TW/users/edit')return res.end(authenticated?'<div id="nav-user-info"><a href="/zh-TW/users/42-fixture">fixture</a></div><form><input name="user[name]" value="fixture"></form>':'<form action="/users/sign_in"><input name="email"></form>');
    if(path==='/zh-TW/users/42-fixture')return res.end('<title>fixture</title><ol id="user-script-list"><li data-script-id="999"><a class="script-link" href="/zh-TW/scripts/999-fixture">ANIHK fixture</a><span class="script-description">播放測試</span></li><li data-script-id="998"><a class="script-link" href="/zh-TW/scripts/998-other">Other</a></li></ol>');
    if(req.method==='POST') {
      if(!authenticated){res.statusCode=401;return res.end();}
      let body='';for await(const chunk of req)body+=chunk;
      const data=new URLSearchParams(body);state.posts.push({path,data});
      if(data.get('authenticity_token')!=='fixture-csrf'){res.statusCode=422;return res.end('<ul class="errors">CSRF</ul>');}
      if(path.endsWith('/versions')||path==='/zh-TW/script_versions') {
        if(state.warning && data.get(`script_version[${state.warning}]`)!=='true')return res.end(versionForm(data.get('script_version[code]'),data.get('script_version[additional_info][0][attribute_value]'),state.warning));
        state.code=data.get('script_version[code]');if(!state.partial)state.info=data.get('script_version[additional_info][0][attribute_value]');
      } else if(path.endsWith('/sync_update')) {
        state.sync=data.has('stop-syncing')?'':data.get('script[sync_identifier]');state.syncType=data.has('stop-syncing')?'':data.get('script[sync_type]');state.infoSync=data.get('additional_info_sync[0][sync_identifier]');
      }else if(path.endsWith('/update_promoted'))state.promoted=data.get('promoted_script_id');
      else if(path.endsWith('/request_permanent_deletion')){state.deleted=true;state.permanent=true;}
      else if(path.endsWith('/undelete')){state.deleted=false;state.permanent=false;}
      else if(path.endsWith('/delete')){state.deleted=true;state.mode=data.get('delete_type');state.replacement=data.get('replaced_by_script_id');}
      else if(path.endsWith('/webhook-info')){state.secret=(state.secret?'b':'a').repeat(128);}
      if(state.timeout){await new Promise(r=>setTimeout(r,150));res.destroy();return;}
      res.writeHead(302,{location:path.endsWith('/webhook-info')?'/zh-TW/users/webhook-info':'/zh-TW/scripts/999-fixture'});return res.end();
    }
    if(path==='/zh-TW/scripts/999/versions/new')return res.end(versionForm(state.code,state.info));
    if(path==='/zh-TW/script_versions/new')return res.end(versionForm('',state.info).replace('/scripts/999-fixture/versions','/script_versions'));
    if(path==='/zh-TW/scripts/999/admin')return res.end('<section id="source-syncing">'+form('/zh-TW/scripts/999-fixture/sync_update',syncBody())+'</section>'+form('/zh-TW/scripts/999-fixture/update_promoted',field('_method','patch')+field('promoted_script_id',state.promoted)));
    if(path==='/zh-TW/scripts/999/delete')return res.end(deletion());
    if(path==='/zh-TW/users/webhook-info')return res.end('<h3>GitHub</h3><dl><dt>Payload URL</dt><dd>https://api.greasyfork.org/zh-TW/users/42-fixture/webhook</dd><dt>Secret</dt><dd>'+form('/zh-TW/users/webhook-info',state.secret?`<textarea readonly>${state.secret}</textarea>`:'<input type="submit" value="Generate">')+'</dd></dl><h3>Bitbucket</h3>');
    if(path.endsWith('.json')){res.setHeader('Content-Type','application/json');return res.end(path.endsWith('versions.json')?'[{"version":"1.0.0"}]':JSON.stringify({id:999,name:'Fixture',version:state.code.match(/@version ([^\n]+)/)?.[1]}));}
    if(path.endsWith('.js'))return res.end(state.code);
    res.end(`<h1>Fixture</h1><div id="script-content">${escape(state.info)}</div>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
  return {state,origin:`http://127.0.0.1:${server.address().port}`};
}
