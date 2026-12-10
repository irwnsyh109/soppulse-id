/* SOPPulse P1 — Shift Management System
 * Uses Firebase Realtime Database. Drafts are admin-only; published roster is employee-scoped.
 */
(function(){
'use strict';
const ROOT='soppulse_shift_management_p1';
const EMP='soppulse_v11/employees', MEM='soppulse_members_v11', ADM='soppulse_admins';
const $=id=>document.getElementById(id);
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>new Date().toLocaleDateString('en-CA');
const monthOf=d=>String(d||today()).slice(0,7);
let panel=null, session=null, employees={}, members={}, rules=[], rows=[], month='', state='draft', validationOk=true, picMonths=[];
const defaults=[
 {code:'PAGI',name:'Pagi',start:'',end:''},
 {code:'MIDDLE',name:'Middle',start:'',end:''},
 {code:'SIANG',name:'Siang',start:'',end:''},
 {code:'LEMBUR',name:'Lembur',start:'',end:''},
 {code:'PH',name:'Public Holiday',start:'',end:''}
];
function app(){try{return window.firebase&&firebase.apps&&firebase.apps.length?firebase.app():null}catch(e){return null}}
function db(){const a=app();try{return a?firebase.database(a):null}catch(e){return null}}
function toast(s){if(typeof window.showToast==='function')window.showToast(s,'info');else alert(s)}
async function identify(){
 const d=db(),firebaseApp=app(),au=firebaseApp?firebase.auth(firebaseApp):null,u=au&&au.currentUser;
 if(!d||!u||u.isAnonymous)throw Error('Login Firebase diperlukan.');
 const [a,m]=await Promise.all([d.ref(ADM+'/'+u.uid).get().catch(()=>null),d.ref(MEM+'/'+u.uid).get().catch(()=>null)]);
 const admin=!!(a&&a.val()===true), member=m&&m.val();
 if(!admin&&(!member||member.status!=='approved'||!member.empId))throw Error('Akun belum disetujui atau tidak memiliki akses.');
 const mine=await d.ref(ROOT+'/picAssignmentsByUid/'+u.uid).get().catch(()=>null);
 const assigned=mine&&mine.val()||{};
 return {uid:u.uid,admin,empId:admin?'':member.empId,name:u.displayName||u.email||'Pengguna',picMonths:Object.keys(assigned).filter(k=>assigned[k]===true),isPIC:Object.keys(assigned).some(k=>assigned[k]===true)};
}
function build(){
 if(panel)return panel;
 panel=document.createElement('section');panel.id='soppulse-p1-panel';panel.className='hidden fixed inset-0 z-[125] overflow-y-auto bg-slate-100 p-3 sm:p-6';
 panel.innerHTML='<div class="max-w-6xl mx-auto space-y-4"><header class="rounded-2xl bg-slate-950 text-white p-4 flex justify-between gap-3 items-center"><div><p class="text-[10px] uppercase tracking-widest text-indigo-300 font-bold">SOPPulse • P1</p><h2 class="text-xl font-extrabold">Shift Management System</h2><p class="text-xs text-slate-300">Aturan shift, import jadwal, review, publish, dan lock.</p></div><button id="p1-close" class="rounded-xl bg-white/10 px-4 py-2 text-sm font-bold">Tutup ✕</button></header><div id="p1-status" class="text-xs text-slate-600"></div><section id="p1-admin" class="hidden space-y-4"><article id="p1-pic-card" class="hidden bg-white border rounded-2xl p-4 space-y-3"><div><h3 class="font-extrabold">👤 Penunjukan PIC Jadwal</h3><p class="text-xs text-slate-500">SPV/Admin menunjuk karyawan yang boleh mengelola draft untuk bulan tertentu. PIC tidak dapat menerbitkan jadwal.</p></div><label class="block text-xs font-bold">Bulan penugasan<input id="p1-pic-month" type="month" class="mt-1 block w-full sm:max-w-xs border rounded-xl p-2"></label><div class="flex flex-col sm:flex-row gap-2"><select id="p1-pic-employee" class="min-w-0 flex-1 border rounded-xl p-2 text-sm"></select><button id="p1-assign-pic" class="rounded-xl bg-indigo-700 text-white px-4 py-3 text-sm font-bold">Tetapkan PIC</button></div><div id="p1-pic-list" class="space-y-2 text-xs"></div></article><article id="p1-rules-card" class="bg-white border rounded-2xl p-4 space-y-3"><div><h3 class="font-extrabold">1. Aturan Shift</h3><p class="text-xs text-slate-500">Jam kerja dapat diubah SPV/Admin. Perubahan berlaku mulai tanggal efektif.</p></div><label class="block text-xs font-bold">Berlaku mulai tanggal<input id="p1-effective" type="date" class="mt-1 block w-full sm:max-w-xs border rounded-xl p-2"></label><div id="p1-rules" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"></div><button id="p1-save-rules" class="rounded-xl bg-indigo-700 text-white px-4 py-3 text-sm font-bold">Simpan Aturan Shift</button></article><article class="bg-white border rounded-2xl p-4 space-y-3"><div><h3 class="font-extrabold">2. Import Jadwal Bulanan</h3><p class="text-xs text-slate-500">Unduh template CSV yang kompatibel dengan Excel, isi satu bulan, lalu unggah kembali.</p></div><div class="flex flex-wrap gap-2"><label class="text-xs font-bold">Bulan jadwal<input id="p1-month" type="month" class="mt-1 block border rounded-xl p-2"></label><button id="p1-template" class="self-end rounded-xl border px-4 py-3 text-xs font-bold">Unduh Template</button></div><input id="p1-file" type="file" accept=".csv,text/csv" class="block w-full text-sm"><p class="text-[11px] text-slate-500">Kolom: date, employee_id, shift_code, start, end, note. Tanggal wajib format YYYY-MM-DD.</p><button id="p1-import" class="rounded-xl bg-slate-900 text-white px-4 py-3 text-sm font-bold">Validasi & Muat Jadwal</button><div id="p1-validation" class="text-xs"></div></article><article class="bg-white border rounded-2xl p-4 space-y-3"><div class="flex flex-wrap justify-between gap-2"><div><h3 class="font-extrabold">3. Review, Publish & Lock</h3><p class="text-xs text-slate-500">Periksa seluruh baris sebelum jadwal diterbitkan.</p></div><span id="p1-state" class="text-xs font-bold text-amber-700">Draft</span></div><div id="p1-review" class="overflow-x-auto"></div><div class="flex flex-wrap gap-2"><button id="p1-save-draft" class="rounded-xl border px-4 py-3 text-sm font-bold">Simpan Draft</button><button id="p1-publish" class="rounded-xl bg-emerald-700 text-white px-4 py-3 text-sm font-bold">Publish & Lock Jadwal</button></div></article><article id="p1-history-card" class="hidden bg-white border rounded-2xl p-4 space-y-3"><div class="flex justify-between items-center gap-2"><div><h3 class="font-extrabold">4. Riwayat Revisi</h3><p class="text-xs text-slate-500">Riwayat perubahan draft dan publikasi.</p></div><button id="p1-history-refresh" type="button" class="rounded-lg border px-3 py-2 text-xs font-bold">Muat ulang</button></div><div id="p1-history-list" class="space-y-2 text-xs"></div></article></section><section id="p1-employee" class="hidden bg-white border rounded-2xl p-4 space-y-2"><h3 class="font-extrabold">Jadwal Saya</h3><label class="block text-xs font-bold">Bulan<input id="p1-emp-month" type="month" class="mt-1 block border rounded-xl p-2"></label><div id="p1-my-roster" class="text-sm"></div></section></div>';
 document.body.appendChild(panel);
 $('p1-close').addEventListener('click',close);
 $('p1-save-rules').addEventListener('click',saveRules);
 $('p1-pic-month').addEventListener('change',loadPicAssignments);
 $('p1-assign-pic').addEventListener('click',assignPIC);
 $('p1-effective').addEventListener('change',loadRules);
 $('p1-template').addEventListener('click',downloadTemplate);
 $('p1-import').addEventListener('click',importFile);
 $('p1-save-draft').addEventListener('click',saveDraft);
 $('p1-publish').addEventListener('click',publish);
 $('p1-month').addEventListener('change',()=>{const m=$('p1-month').value;if(!session?.admin&&!picMonths.includes(m)){toast('PIC tidak ditugaskan untuk bulan tersebut.');$('p1-month').value=month;return}loadDraft()});
 $('p1-emp-month').addEventListener('change',loadEmployeeRoster);
 $('p1-pic-employee').addEventListener('change',()=>{if(session?.admin)loadPicAssignments()});
 $('p1-review').addEventListener('change',onReviewEdit);
 $('p1-month').addEventListener('change',loadRevisionHistory);
 $('p1-history-refresh').addEventListener('click',loadRevisionHistory);
 return panel;
}
function addEntry(){
 const nav=$('spv-main-nav');
 if(nav&&!$('tab-p1-shifts')){const b=document.createElement('button');b.id='tab-p1-shifts';b.type='button';b.className='px-2 sm:px-3 py-2 rounded-lg text-xs font-bold text-slate-200';b.textContent='🗓️ Shift';b.addEventListener('click',open);nav.appendChild(b)}
 const emp=$('panel-employee-att');
 if(emp&&!$('emp-p1-shifts')){const b=document.createElement('button');b.id='emp-p1-shifts';b.type='button';b.className='w-full px-3 py-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm font-bold';b.textContent='🗓️ Jadwal Shift Saya';b.addEventListener('click',open);const anchor=emp.querySelector('.p-3.sm\\:p-5.space-y-3');(anchor||emp).appendChild(b)}
}
async function open(){
 build();panel.classList.remove('hidden');
 try{
  session=await identify();$('p1-status').textContent='Login aktif • '+(session.admin?'SPV/Admin':session.isPIC?'PIC jadwal':'Karyawan');
  session.canManage=!!(session.admin||session.isPIC);picMonths=session.picMonths||[];
  $('p1-admin').classList.toggle('hidden',!session.canManage);$('p1-employee').classList.toggle('hidden',session.canManage);
  $('p1-pic-card').classList.toggle('hidden',!session.admin);$('p1-rules-card').classList.toggle('hidden',!session.admin);$('p1-history-card').classList.toggle('hidden',!session.admin);
  if(session.canManage){
   employees=session.admin?(await db().ref(EMP).get()).val()||{}:(await db().ref(ROOT+'/employeeDirectory').get()).val()||{};
   if(session.admin){
    const directory=Object.fromEntries(Object.values(employees).filter(e=>e&&e.id).map(e=>[e.id,{id:e.id,name:String(e.name||'').slice(0,60),division:String(e.division||'').slice(0,40)}]));
    if(Object.keys(directory).length)await db().ref(ROOT+'/employeeDirectory').update(directory);
    members=(await db().ref(MEM).get()).val()||{};$('p1-pic-month').value=monthOf(today());renderPICEmployees();await loadPicAssignments();$('p1-effective').value=today()
   }
   $('p1-month').value=session.admin?monthOf(today()):(picMonths.sort().slice(-1)[0]||monthOf(today()));
   if(session.admin||picMonths.includes($('p1-month').value)){await loadRules();await loadDraft();if(session.admin)await loadRevisionHistory()}
   $('p1-save-rules').disabled=!session.admin;
   $('p1-publish').classList.toggle('hidden',!session.admin);
  }else{$('p1-emp-month').value=monthOf(today());await loadEmployeeRoster()}
 }catch(e){$('p1-status').textContent='Tidak dapat membuka modul: '+(e.message||e)}
}
function close(){panel?.classList.add('hidden')}
function renderRules(){
 $('p1-rules').innerHTML=rules.map((r,i)=>'<div class="rounded-xl border p-3 space-y-2"><b class="text-sm">'+esc(r.name)+'</b><label class="block text-[11px] font-semibold">Nama shift<input data-rname="'+i+'" value="'+esc(r.name)+'" class="mt-1 w-full border rounded-lg p-2"></label><div class="grid grid-cols-2 gap-2"><label class="text-[11px] font-semibold">Mulai<input type="time" data-rstart="'+i+'" value="'+esc(r.start)+'" class="mt-1 w-full border rounded-lg p-2"></label><label class="text-[11px] font-semibold">Selesai<input type="time" data-rend="'+i+'" value="'+esc(r.end)+'" class="mt-1 w-full border rounded-lg p-2"></label></div><span class="text-[10px] text-slate-400">'+esc(r.code)+'</span></div>').join('');
}
async function loadRules(){
 const snap=await db().ref(ROOT+'/rules').get(),raw=snap.val()||{};
 const effective=$('p1-effective').value||today();
 const versions=Object.values(raw).filter(v=>v&&v.effectiveDate&&v.effectiveDate<=effective).sort((a,b)=>String(b.effectiveDate).localeCompare(String(a.effectiveDate)));
 rules=versions[0]?.items?.length?versions[0].items:defaults.map(x=>({...x}));
 renderRules();
}
async function saveRules(){
 if(!session?.admin)return;
 try{
  const effective=$('p1-effective').value;if(!effective)throw Error('Tanggal efektif wajib diisi.');
  rules=rules.map((r,i)=>({...r,name:$('[data-rname="'+i+'"]').value.trim(),start:$('[data-rstart="'+i+'"]').value,end:$('[data-rend="'+i+'"]').value}));
  if(rules.some(r=>!r.name||!r.start||!r.end||r.start===r.end))throw Error('Nama dan jam setiap shift wajib valid.');
  const key=effective.replaceAll('-','');
  await db().ref(ROOT+'/rules/'+key).set({effectiveDate:effective,items:rules,updatedAt:Date.now(),updatedBy:session.uid});
  toast('Aturan shift tersimpan.');await loadRules();
 }catch(e){toast('Gagal menyimpan aturan: '+(e.message||e))}
}
function downloadTemplate(){
 const m=$('p1-month').value||monthOf(today()),days=new Date(Number(m.slice(0,4)),Number(m.slice(5,7)),0).getDate();
 const list=Object.values(employees).filter(e=>e&&e.id),out=[['date','employee_id','shift_code','start','end','note']];
 for(let d=1;d<=days;d++)for(const e of list)out.push([m+'-'+String(d).padStart(2,'0'),e.id,'','','','']);
 const csv='\ufeff'+out.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\r\n');
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.href=url;a.download='SOPPulse-Template-Jadwal-'+m+'.csv';a.click();URL.revokeObjectURL(url);
}
function parseCsv(s){
 const lines=s.replace(/^\uFEFF/,'').split(/\r?\n/).filter(x=>x.trim());
 return lines.map(line=>{const out=[];let v='',q=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'&&q&&line[i+1]==='"'){v+='"';i++}else if(c==='"')q=!q;else if((c===';'||c===',')&&!q){out.push(v.trim());v=''}else v+=c}out.push(v.trim());return out});
}
async function importFile(){
 if(!session?.canManage)return;
 validationOk=false;
 const f=$('p1-file').files[0];if(!f){toast('Pilih file template CSV terlebih dahulu.');return}
 try{
  const matrix=parseCsv(await f.text()),head=matrix.shift().map(x=>x.toLowerCase());
  const required=['date','employee_id','shift_code','start','end','note'];if(!required.every(x=>head.includes(x)))throw Error('Header tidak sesuai template. Unduh template resmi SOPPulse.');
  const idx=Object.fromEntries(required.map(x=>[x,head.indexOf(x)])),known=new Set(Object.values(employees).map(e=>String(e.id))),issues=[],parsed=[];
  matrix.forEach((r,n)=>{
   const x=Object.fromEntries(required.map(k=>[k,r[idx[k]]||'']));if(!x.date&&!x.employee_id&&!x.shift_code)return;
   const configured=rules.find(a=>a.code===x.shift_code);if(configured){if(!x.start)x.start=configured.start;if(!x.end)x.end=configured.end;if(x.start!==configured.start||x.end!==configured.end)issues.push('Baris '+(n+2)+': jam tidak sesuai aturan shift '+x.shift_code+'. Gunakan '+configured.start+'–'+configured.end+'.');}
   if(!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||monthOf(x.date)!==($('p1-month').value||monthOf(today()))||new Date(x.date+'T00:00:00Z').toISOString().slice(0,10)!==x.date)issues.push('Baris '+(n+2)+': tanggal tidak valid/di luar bulan.');
   if(!known.has(String(x.employee_id)))issues.push('Baris '+(n+2)+': ID karyawan tidak ditemukan.');
   if(!rules.some(a=>a.code===x.shift_code))issues.push('Baris '+(n+2)+': kode shift tidak dikenal.');
   if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.end)||x.start===x.end)issues.push('Baris '+(n+2)+': jam mulai/selesai tidak valid.');
   parsed.push(x);
  });
  const seen=new Set();parsed.forEach((x,n)=>{const k=x.date+'|'+x.employee_id;if(seen.has(k))issues.push('Duplikat jadwal: '+k);seen.add(k)});
  rows=parsed.map(x=>({...x,empName:Object.values(employees).find(e=>String(e.id)===String(x.employee_id))?.name||x.employee_id}));
  validationOk=issues.length===0&&rows.length>0;
  $('p1-validation').innerHTML=issues.length?'<p class="text-rose-700 font-bold">'+issues.length+' masalah ditemukan:</p><ul class="list-disc pl-5 text-rose-700">'+issues.slice(0,30).map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'<p class="text-emerald-700 font-bold">Validasi berhasil: '+rows.length+' baris siap direview.</p>';
  state='draft';renderReview();
 }catch(e){$('p1-validation').textContent='Import gagal: '+(e.message||e)}
}
function renderReview(){
 $('p1-state').textContent=state==='locked'?'Published • Locked':'Draft';
 const editable=!!session?.admin&&state!=='locked',opts=rules.map(r=>'<option value="'+esc(r.code)+'">'+esc(r.code)+' • '+esc(r.name)+'</option>').join('');
 $('p1-review').innerHTML=rows.length?'<table class="w-full text-xs min-w-[900px]"><thead class="bg-slate-50"><tr><th class="p-2 text-left">Tanggal</th><th class="p-2 text-left">ID / Nama</th><th class="p-2 text-left">Shift</th><th class="p-2 text-left">Mulai</th><th class="p-2 text-left">Selesai</th><th class="p-2 text-left">Catatan</th></tr></thead><tbody>'+rows.map((x,i)=>'<tr class="border-t"><td class="p-2">'+(editable?'<input type="date" data-edit="date" data-i="'+i+'" value="'+esc(x.date)+'" class="border rounded p-1">':esc(x.date))+'</td><td class="p-2">'+esc(x.employee_id)+' • '+esc(x.empName)+'</td><td class="p-2">'+(editable?'<select data-edit="shift_code" data-i="'+i+'" class="border rounded p-1">'+opts+'</select>':esc(x.shift_code))+'</td><td class="p-2">'+(editable?'<input type="time" data-edit="start" data-i="'+i+'" value="'+esc(x.start)+'" class="border rounded p-1">':esc(x.start))+'</td><td class="p-2">'+(editable?'<input type="time" data-edit="end" data-i="'+i+'" value="'+esc(x.end)+'" class="border rounded p-1">':esc(x.end))+'</td><td class="p-2">'+(editable?'<input data-edit="note" data-i="'+i+'" value="'+esc(x.note)+'" class="border rounded p-1">':esc(x.note))+'</td></tr>').join('')+'</tbody></table>':'<p class="text-xs text-slate-400 py-3">Belum ada jadwal untuk direview.</p>';
 if(editable)rows.forEach((x,i)=>{const el=$('p1-review').querySelector('[data-edit="shift_code"][data-i="'+i+'"]');if(el)el.value=x.shift_code});
 $('p1-save-draft').disabled=state==='locked'||!session?.canManage;$('p1-publish').disabled=state==='locked'||!rows.length||!validationOk||!session?.admin;
}
function onReviewEdit(ev){const el=ev.target,field=el?.dataset?.edit,i=Number(el?.dataset?.i);if(!field||!Number.isInteger(i)||!rows[i]||!session?.admin||state==='locked')return;rows[i][field]=el.value;if(field==='shift_code'){const r=rules.find(x=>x.code===el.value);if(r){rows[i].start=r.start;rows[i].end=r.end}}const errs=validateRows();validationOk=rows.length>0&&!errs.length;$('p1-validation').innerHTML=errs.length?'<p class="text-rose-700 font-bold">'+errs.length+' masalah: '+esc(errs.slice(0,8).join(' • '))+'</p>':'<p class="text-emerald-700 font-bold">Koreksi valid. Tekan Simpan Draft untuk menyimpan.</p>';renderReview()}
function validateRows(){const errs=[],known=new Set(Object.values(employees).map(e=>String(e.id))),seen=new Set(),m=$('p1-month')?.value||monthOf(today());rows.forEach((x,i)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(x.date||''))||monthOf(x.date)!==m)errs.push('Baris '+(i+1)+': tanggal tidak valid/di luar bulan.');if(!known.has(String(x.employee_id||'')))errs.push('Baris '+(i+1)+': ID karyawan tidak ditemukan.');const r=rules.find(y=>y.code===x.shift_code);if(!r)errs.push('Baris '+(i+1)+': kode shift tidak dikenal.');else if(x.start!==r.start||x.end!==r.end)errs.push('Baris '+(i+1)+': jam tidak sesuai aturan '+r.code+'.');if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x.start||''))||!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x.end||''))||x.start===x.end)errs.push('Baris '+(i+1)+': jam tidak valid.');const k=x.date+'|'+x.employee_id;if(seen.has(k))errs.push('Jadwal bentrok/duplikat: '+k);seen.add(k)});return errs}
async function loadDraft(){
 if(!session?.canManage)return;month=$('p1-month').value||monthOf(today());
 if(!session.admin&&!picMonths.includes(month)){ $('p1-validation').textContent='Anda tidak ditugaskan sebagai PIC untuk bulan ini.';return; }
 try{const snap=await db().ref(ROOT+'/drafts/'+month).get(),v=snap.val();rows=v?.rows||[];state=v?.status==='locked'?'locked':'draft';const errs=validateRows();validationOk=rows.length>0&&!errs.length;$('p1-validation').textContent=errs.slice(0,10).join(' • ');renderReview()}catch(e){$('p1-validation').textContent='Gagal membaca draft: '+e.message}
}
async function saveDraft(){
 if(!session?.canManage||state==='locked')return;
 month=$('p1-month').value||monthOf(today());if(!session.admin&&!picMonths.includes(month)){toast('Anda bukan PIC untuk bulan ini.');return}
 try{const errs=validateRows();validationOk=rows.length>0&&!errs.length;if(!validationOk)throw Error(errs[0]||'Jadwal kosong.');month=$('p1-month').value||monthOf(today());const stamp=Date.now(),ref=db().ref(ROOT),prior=await ref.child('drafts/'+month).get(),updates={};if(prior.exists())updates['revisions/'+month+'/'+stamp]={...prior.val(),revisionAt:stamp,revisionBy:session.uid,revisionReason:'Sebelum simpan draft'};updates['drafts/'+month]={month,status:'draft',rows,updatedAt:stamp,updatedBy:session.uid};await ref.update(updates);toast('Draft jadwal tersimpan.');if(session.admin)await loadRevisionHistory()}catch(e){toast('Gagal menyimpan draft: '+e.message)}
}
async function publish(){
 if(!session?.admin||state==='locked')return;
 const errs=validateRows();validationOk=rows.length>0&&!errs.length;if(!validationOk){toast('Publish ditolak: '+(errs[0]||'jadwal kosong'));return}if(!confirm('Publish jadwal bulan '+($('p1-month').value||monthOf(today()))+' dan kunci agar tidak dapat diubah?'))return;
 try{
  month=$('p1-month').value||monthOf(today());const updates={},stamp=Date.now(),prior=await db().ref(ROOT+'/drafts/'+month).get();if(prior.exists())updates['revisions/'+month+'/'+stamp]={...prior.val(),revisionAt:stamp,revisionBy:session.uid,revisionReason:'Sebelum publish'};
  rows.forEach(x=>{updates['published/'+month+'/'+x.employee_id+'/'+x.date]={...x,month,status:'published',publishedAt:Date.now(),publishedBy:session.uid}});
  updates['drafts/'+month+'/month']=month;updates['drafts/'+month+'/rows']=rows;updates['drafts/'+month+'/status']='locked';updates['drafts/'+month+'/lockedAt']=Date.now();updates['drafts/'+month+'/lockedBy']=session.uid;updates['drafts/'+month+'/publishedAt']=stamp;
  await db().ref(ROOT).update(updates);state='locked';renderReview();await loadRevisionHistory();toast('Jadwal berhasil dipublish dan dikunci.'); 
 }catch(e){toast('Publish gagal: '+(e.message||e))}
}
async function loadRevisionHistory(){if(!session?.admin)return;const m=$('p1-month')?.value||monthOf(today()),box=$('p1-history-list');if(!box)return;box.textContent='Memuat riwayat…';try{const snap=await db().ref(ROOT+'/revisions/'+m).get(),items=Object.values(snap.val()||{}).sort((a,b)=>(b.revisionAt||0)-(a.revisionAt||0));box.innerHTML=items.length?items.map((x,i)=>'<div class="rounded-xl border p-3"><b>Revisi '+(items.length-i)+'</b><p class="text-slate-500">'+new Date(x.revisionAt||0).toLocaleString('id-ID')+' • '+esc(x.revisionReason||'Perubahan draft')+'</p><p class="text-slate-500">'+(x.rows?.length||0)+' baris • '+esc(x.status||'draft')+'</p></div>').join(''):'<p class="text-slate-400">Belum ada revisi tersimpan.</p>'}catch(e){box.textContent='Riwayat tidak dapat dimuat: '+e.message}}
async function loadEmployeeRoster(){
 if(!session||session.admin)return;const m=$('p1-emp-month').value||monthOf(today());
 try{const snap=await db().ref(ROOT+'/published/'+m+'/'+session.empId).get(),v=snap.val()||{},list=Object.values(v).sort((a,b)=>a.date.localeCompare(b.date));
 $('p1-my-roster').innerHTML=list.length?'<div class="overflow-x-auto"><table class="w-full text-xs"><thead><tr class="border-b text-left"><th class="p-2">Tanggal</th><th class="p-2">Shift</th><th class="p-2">Jam</th><th class="p-2">Catatan</th></tr></thead><tbody>'+list.map(x=>'<tr class="border-b"><td class="p-2">'+esc(x.date)+'</td><td class="p-2">'+esc(x.shift_code)+'</td><td class="p-2">'+esc(x.start)+'–'+esc(x.end)+'</td><td class="p-2">'+esc(x.note)+'</td></tr>').join('')+'</tbody></table></div>':'<p class="text-slate-500">Belum ada jadwal yang dipublish untuk bulan ini.</p>';
 }catch(e){$('p1-my-roster').textContent='Jadwal tidak dapat dimuat: '+e.message}
}
function renderPICEmployees(){
 const select=$('p1-pic-employee');if(!select)return;
 const approved=Object.entries(members||{}).filter(([uid,m])=>m&&m.status==='approved'&&m.empId&&employees[m.empId]);
 select.innerHTML=approved.map(([uid,m])=>'<option value="'+esc(uid)+'">'+esc(employees[m.empId].name||m.empId)+' • '+esc(m.empId)+'</option>').join('')||'<option value="">Tidak ada akun karyawan approved</option>';
}
async function loadPicAssignments(){
 if(!session?.admin)return;const m=$('p1-pic-month').value||monthOf(today());
 try{const snap=await db().ref(ROOT+'/picAssignments/'+m).get(),items=snap.val()||{};const list=Object.values(items).filter(x=>x&&x.active!==false);
 $('p1-pic-list').innerHTML=list.length?list.map(x=>'<div class="flex items-center justify-between gap-2 rounded-lg border p-2"><span><b>'+esc(x.name||x.empId)+'</b> • '+esc(x.empId)+'</span><button type="button" data-revoke-pic="'+esc(x.uid)+'" class="rounded-lg border border-rose-200 px-3 py-2 text-rose-700 font-bold">Cabut</button></div>').join(''):'<p class="text-slate-400">Belum ada PIC untuk bulan ini.</p>';
 $('p1-pic-list').querySelectorAll('[data-revoke-pic]').forEach(b=>b.addEventListener('click',()=>revokePIC(b.dataset.revokePic,m)));
 }catch(e){$('p1-pic-list').textContent='Gagal memuat PIC: '+e.message}
}
async function assignPIC(){
 if(!session?.admin)return;const m=$('p1-pic-month').value,uid=$('p1-pic-employee').value,member=members[uid];if(!m||!uid||!member?.empId){toast('Pilih bulan dan karyawan yang valid.');return}
 const emp=employees[member.empId],item={uid,empId:member.empId,name:emp?.name||member.empId,active:true,assignedAt:Date.now(),assignedBy:session.uid};
 try{const updates={};updates['picAssignments/'+m+'/'+uid]=item;updates['picAssignmentsByUid/'+uid+'/'+m]=true;await db().ref(ROOT).update(updates);toast('PIC berhasil ditetapkan untuk '+m+'.');await loadPicAssignments()}catch(e){toast('Gagal menetapkan PIC: '+e.message)}
}
async function revokePIC(uid,m){
 if(!session?.admin||!uid)return;try{const updates={};updates['picAssignments/'+m+'/'+uid]=null;updates['picAssignmentsByUid/'+uid+'/'+m]=null;await db().ref(ROOT).update(updates);toast('Akses PIC dicabut.');await loadPicAssignments()}catch(e){toast('Gagal mencabut PIC: '+e.message)}
}
function init(){addEntry();if(!window.__soppulseP1Observer){window.__soppulseP1Observer=new MutationObserver(addEntry);window.__soppulseP1Observer.observe(document.body,{childList:true,subtree:true})}}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
window.SOPPulseShiftManagement={open,close};
})();