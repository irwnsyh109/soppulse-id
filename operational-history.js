/* SOPPulse v18: Operational History (read-only, role-scoped) */
(function(){
'use strict';
const ROOT='soppulse_v11', ATT='soppulse_attendance_v11', MEMBERS='soppulse_members_v11', REQUESTS='soppulse_employee_requests_v11', EMP='soppulse_v11/employees';
const $=id=>document.getElementById(id);
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateKey=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateKeyFromTs=ts=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Number(ts)||0));
let panel, rows=[], active=false, activeEmpId='', auditRows=[], calendarMonth=new Date(dateKey().slice(0,7)+'-01T00:00:00+07:00');
function addEntryPoints(){
 const nav=$('spv-main-nav');
 if(nav&&!$('tab-v18-history')){const b=document.createElement('button');b.id='tab-v18-history';b.type='button';b.className='px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-sm font-semibold whitespace-nowrap text-slate-300 hover:bg-slate-700';b.textContent='🗂️ Riwayat';b.addEventListener('click',open);nav.appendChild(b);}
 const emp=$('panel-employee-att');
 if(emp&&!$('emp-history-link')){const b=document.createElement('button');b.id='emp-history-link';b.type='button';b.className='w-full px-3 py-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm font-bold';b.textContent='🗂️ Riwayat Absensi & Pengajuan';b.addEventListener('click',open);const anchor=emp.querySelector('.p-3.sm\\:p-5.space-y-3');if(anchor)anchor.insertBefore(b,anchor.children[1]||null);}
}
function ensurePanel(){
 if(panel)return panel;
 panel=document.createElement('section');panel.id='v18-history-panel';panel.className='hidden bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden';
 panel.innerHTML='<div class="p-4 sm:p-5 bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 text-white"><div class="flex flex-wrap justify-between gap-3 items-center"><div><p class="text-[10px] uppercase tracking-widest text-indigo-300 font-bold">SOPPulse v18 • P1</p><h2 class="text-xl font-extrabold mt-1">🗂️ Riwayat & Audit Trail</h2><p class="text-xs text-slate-300 mt-1">Riwayat absensi dan pengajuan berdasarkan catatan Firebase.</p></div><button id="v18-history-refresh" class="px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs font-bold">↻ Muat ulang</button></div></div><div class="p-3 sm:p-5 space-y-4"><div id="v18-employee-pick-wrap" class="hidden"><label class="block text-[11px] font-bold text-slate-500 mb-1">KARYAWAN</label><select id="v18-employee-pick" class="w-full sm:max-w-sm px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm"></select></div><div class="rounded-2xl border border-slate-200 overflow-hidden"><div class="p-3 bg-slate-50 border-b flex items-center justify-between gap-2"><button id="v18-cal-prev" type="button" class="px-3 py-2 rounded-lg border bg-white text-xs font-bold">‹</button><b id="v18-cal-title" class="text-sm">Kalender aktivitas</b><button id="v18-cal-next" type="button" class="px-3 py-2 rounded-lg border bg-white text-xs font-bold">›</button></div><div class="grid grid-cols-7 text-center text-[10px] font-bold text-slate-500 bg-slate-50"><span class="p-2">Min</span><span class="p-2">Sen</span><span class="p-2">Sel</span><span class="p-2">Rab</span><span class="p-2">Kam</span><span class="p-2">Jum</span><span class="p-2">Sab</span></div><div id="v18-calendar-grid" class="grid grid-cols-7 gap-px bg-slate-200"></div><div class="p-2 text-[10px] text-slate-500">Titik menandakan ada catatan absensi atau pengajuan pada tanggal tersebut.</div></div><div class="grid grid-cols-1 sm:grid-cols-2 gap-3"><label class="text-[11px] font-bold text-slate-600">DARI TANGGAL<input id="v18-from" type="date" class="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl"></label><label class="text-[11px] font-bold text-slate-600">SAMPAI TANGGAL<input id="v18-to" type="date" class="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl"></label></div><div id="v18-summary" class="grid grid-cols-2 sm:grid-cols-4 gap-2"></div><div class="flex flex-wrap gap-2"><button id="v18-export-csv" type="button" class="px-3 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold">Ekspor Excel (CSV)</button><button id="v18-export-pdf" type="button" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold">Cetak / Simpan PDF</button></div><div class="rounded-2xl border border-slate-200 overflow-hidden"><div class="p-3 bg-slate-50 border-b border-slate-200 flex justify-between"><b class="text-sm">📅 Riwayat Absensi</b><span id="v18-count" class="text-[10px] text-slate-500"></span></div><div class="overflow-x-auto"><table class="w-full min-w-[520px] text-left text-xs"><thead class="bg-slate-50 text-slate-500"><tr><th class="p-3">Tanggal</th><th class="p-3">Status</th><th class="p-3">Check-in</th><th class="p-3">Update</th></tr></thead><tbody id="v18-att-rows" class="divide-y divide-slate-100"></tbody></table></div></div><div class="rounded-2xl border border-indigo-200 overflow-hidden"><div class="p-3 bg-indigo-50 border-b border-indigo-100"><b class="text-sm text-indigo-950">🧾 Riwayat Pengajuan & Audit</b><p class="text-[10px] text-indigo-700 mt-1">Catatan yang benar-benar tersedia di database; tidak merekonstruksi data yang tidak pernah tersimpan.</p></div><div id="v18-event-rows" class="p-3 space-y-2"></div></div><div id="v18-audit-wrap" class="hidden rounded-2xl border border-amber-200 overflow-hidden"><div class="p-3 bg-amber-50 border-b border-amber-100"><b class="text-sm text-amber-950">🛡️ Audit Trail SPV</b><p class="text-[10px] text-amber-700 mt-1">Aktivitas operasional yang tersimpan di log Firebase.</p></div><div id="v18-audit-rows" class="p-3 space-y-2"></div></div><p id="v18-note" class="text-[10px] text-slate-500"></p><button id="v18-back" class="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold">← Kembali</button></div>';
 const main=document.querySelector('main');(main||document.body).appendChild(panel);
 $('v18-history-refresh').addEventListener('click',load);
 $('v18-from').addEventListener('change',render);$('v18-to').addEventListener('change',render);$('v18-cal-prev').addEventListener('click',()=>{calendarMonth.setMonth(calendarMonth.getMonth()-1);renderCalendar()});$('v18-cal-next').addEventListener('click',()=>{calendarMonth.setMonth(calendarMonth.getMonth()+1);renderCalendar()});
 $('v18-employee-pick').addEventListener('change',load);
 $('v18-back').addEventListener('click',close);$('v18-export-csv').addEventListener('click',exportCsv);$('v18-export-pdf').addEventListener('click',()=>window.print());if(!$('v18-print-style')){const st=document.createElement('style');st.id='v18-print-style';st.textContent='@media print{body>*:not(main){display:none!important}main>*:not(#v18-history-panel){display:none!important}#v18-history-panel{display:block!important;position:static!important;box-shadow:none!important;border:0!important}#v18-history-panel button{display:none!important}}';document.head.appendChild(st)}
 return panel;
}
function app(){try{return window.firebase&&firebase.apps&&firebase.apps.length?firebase.app():null}catch(e){return null}}
function auth(){const a=app();try{return a?firebase.auth(a):null}catch(e){return null}}
function db(){const a=app();try{return a?firebase.database(a):null}catch(e){return null}}
function role(){const u=auth()?.currentUser;return u&&u.email&&u.email.endsWith('@karyawan.soppulse.app')?'employee':'spv'}
async function open(){
 addEntryPoints();ensurePanel();active=true;
 const w=$('workspace-grid');if(w)w.classList.add('hidden');
 document.querySelectorAll('main > section:not(#v18-history-panel)').forEach(x=>{if(x.id!=='toast-container')x.classList.add('hidden')});
 panel.classList.remove('hidden');
 $('v18-from').value=$('v18-from').value||dateKey().slice(0,7)+'-01';
 $('v18-to').value=$('v18-to').value||dateKey();
 const isEmp=role()==='employee';$('v18-employee-pick-wrap').classList.toggle('hidden',isEmp);
 await load();
}
function close(){
 active=false;panel?.classList.add('hidden');
 const w=$('workspace-grid');w?.classList.remove('hidden');
 if(typeof window.renderApp==='function')window.renderApp();
 else { const grid=$('workspace-grid'); if(grid)grid.classList.remove('hidden'); }
}
async function load(){
 const body=$('v18-att-rows');if(!body)return;
 body.innerHTML='<tr><td colspan="4" class="p-4 text-center text-slate-400">Memuat data…</td></tr>';
 const a=auth(),d=db(),u=a?.currentUser;
 if(!d||!u){$('v18-note').textContent='Firebase belum tersambung atau sesi login belum aktif. Riwayat online memerlukan sesi yang sah.';body.innerHTML='<tr><td colspan="4" class="p-4 text-center text-amber-700">Hubungkan Firebase dan login terlebih dahulu.</td></tr>';return}
 try{
  const member=(await d.ref(MEMBERS+'/'+u.uid).get()).val();
  const isEmployee=member&&member.status==='approved';
  let empId=isEmployee?member.empId:'';
  const adminSnap=await d.ref('soppulse_admins/'+u.uid).get().catch(()=>null);
  const isAdmin=!!(adminSnap&&adminSnap.val()===true);
  if(!isEmployee&&!isAdmin)throw new Error('Akun tidak memiliki akses riwayat.');
  $('v18-employee-pick-wrap').classList.toggle('hidden',!isAdmin);
  if(isAdmin){
   const emps=(await d.ref(EMP).get()).val()||{},sel=$('v18-employee-pick'),prev=sel.value;
   sel.innerHTML=Object.values(emps).filter(e=>e&&e.id).sort((x,y)=>String(x.name).localeCompare(String(y.name),'id')).map(e=>'<option value="'+esc(e.id)+'">'+esc(e.name)+' • '+esc(e.id)+'</option>').join('');
   if(prev&&sel.querySelector('option[value="'+CSS.escape(prev)+'"]'))sel.value=prev;
   empId=sel.value;
  }
  if(!empId)throw new Error('ID karyawan tidak ditemukan.');activeEmpId=empId;auditRows=[];
  let raw={};
  if(isAdmin){const all=(await d.ref(ATT).get()).val()||{};Object.values(all).forEach(days=>Object.entries(days||{}).forEach(([day,v])=>{if(v&&v.empId===empId)raw[day]=v}))}
  else raw=(await d.ref(ATT+'/'+u.uid).get()).val()||{};
  rows=Object.entries(raw).map(([day,v])=>({...v,date:v.date||day})).sort((x,y)=>String(y.date).localeCompare(String(x.date)));
  let reqs={};
  if(isAdmin){const all=(await d.ref(REQUESTS).get()).val()||{};Object.values(all).forEach(items=>Object.values(items||{}).forEach(v=>{if(v&&v.empId===empId)reqs[v.id||String(v.ts)]=v}))}
  else reqs=(await d.ref(REQUESTS+'/'+u.uid).get()).val()||{};
  window.__soppulseV18Requests=Object.values(reqs||{});if(isAdmin){const allLogs=(await d.ref(ROOT+'/logs').get()).val()||{};auditRows=Object.entries(allLogs).flatMap(([day,items])=>(Array.isArray(items)?items:Object.values(items||{})).map(v=>({...v,date:v.date||day}))).filter(v=>String(v.target||'')===String(empId)).sort((x,y)=>(y.ts||0)-(x.ts||0)).slice(0,150);$('v18-audit-wrap').classList.remove('hidden')}else $('v18-audit-wrap').classList.add('hidden');
  $('v18-note').textContent='Terhubung ke Firebase. Akses '+(isAdmin?'SPV admin':'akun karyawan')+'. Data ditampilkan sesuai hak akses database.';
  render();
 }catch(e){$('v18-note').textContent='Tidak dapat memuat riwayat: '+(e.message||e)+' • Periksa Firebase Rules dan hak akses.';body.innerHTML='<tr><td colspan="4" class="p-4 text-center text-rose-600">'+esc(e.message||e)+'</td></tr>'}
}
function exportCsv(){const from=$('v18-from').value||'0000-00-00',to=$('v18-to').value||'9999-99-99',data=rows.filter(x=>x.date>=from&&x.date<=to),req=(window.__soppulseV18Requests||[]).filter(x=>{const t=Number(x.ts||0),day=x.date||(t?dateKeyFromTs(t):'');return day>=from&&day<=to});const out=[['Jenis','Tanggal','Status/Tipe','Check-in','Keterangan','Waktu'],...data.map(x=>['Absensi',x.date,x.status||'',x.checkIn||'','',x.updatedAt?new Date(x.updatedAt).toLocaleString('id-ID'):'']),...req.map(x=>['Pengajuan',x.date||(x.ts?dateKeyFromTs(x.ts):''),x.type||'', '', '',x.note||'',x.ts?new Date(x.ts).toLocaleString('id-ID'):''])];const csv='\ufeff'+out.map(r=>r.map(v=>'\"'+String(v==null?'':v).replace(/\"/g,'\"\"')+'\"').join(';')).join('\r\n'),blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='SOPPulse-Riwayat-'+from+'-sd-'+to+'.csv';document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url)}
function renderCalendar(){const grid=$('v18-calendar-grid');if(!grid)return;const y=calendarMonth.getFullYear(),m=calendarMonth.getMonth(),first=new Date(y,m,1).getDay(),days=new Date(y,m+1,0).getDate();$('v18-cal-title').textContent=calendarMonth.toLocaleDateString('id-ID',{month:'long',year:'numeric'});const att=new Set(rows.map(x=>String(x.date||'')));const req=new Set((window.__soppulseV18Requests||[]).map(x=>{const t=Number(x.ts||0);return x.date|| (t?dateKeyFromTs(t):'' )}));let html='';for(let i=0;i<first;i++)html+='<div class="min-h-12 bg-white"></div>';for(let d=1;d<=days;d++){const key=y+'-'+String(m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0'),has=att.has(key)||req.has(key);html+='<div class="min-h-12 bg-white p-1 text-center"><span class="inline-flex items-center justify-center w-7 h-7 rounded-full text-xs '+(has?'bg-indigo-100 text-indigo-800 font-extrabold':'text-slate-600')+'">'+d+'</span>'+(has?'<span class="block mx-auto mt-0.5 w-1.5 h-1.5 rounded-full bg-indigo-500"></span>':'')+'</div>';}grid.innerHTML=html;}
function render(){
 renderCalendar();
 const from=$('v18-from').value||'0000-00-00',to=$('v18-to').value||'9999-99-99';
 const data=rows.filter(x=>x.date>=from&&x.date<=to);
 $('v18-att-rows').innerHTML=data.length?data.map(x=>'<tr><td class="p-3 font-semibold">'+esc(x.date)+'</td><td class="p-3">'+esc(x.status||'—')+'</td><td class="p-3">'+esc(x.checkIn||'—')+'</td><td class="p-3">'+(x.updatedAt?new Date(x.updatedAt).toLocaleString('id-ID'):'—')+'</td></tr>').join(''):'<tr><td colspan="4" class="p-4 text-center text-slate-400">Belum ada data pada rentang tanggal ini.</td></tr>';
 const present=data.filter(x=>x.status==='present').length,leave=data.filter(x=>['permit','sick','leave'].includes(x.status)).length,absent=data.filter(x=>x.status==='absent').length;
 $('v18-summary').innerHTML=[['Catatan',data.length],['Hadir',present],['Izin/Sakit/Cuti',leave],['Alpa',absent]].map(x=>'<div class="p-3 rounded-xl bg-slate-50 border border-slate-200"><p class="text-[10px] text-slate-500">'+x[0]+'</p><b class="text-xl">'+x[1]+'</b></div>').join('');
 $('v18-count').textContent=data.length+' catatan';
 const req=(window.__soppulseV18Requests||[]).sort((a,b)=>(b.ts||0)-(a.ts||0));
 $('v18-event-rows').innerHTML=req.length?req.map(x=>'<div class="p-2 rounded-xl border border-slate-200"><div class="flex justify-between gap-2"><b class="text-xs">'+esc(x.type||'Pengajuan')+'</b><span class="text-[10px]">'+esc(x.status||'pending')+'</span></div><p class="text-[11px] text-slate-600 mt-1">'+esc(x.note||'')+'</p><p class="text-[10px] text-slate-400 mt-1">'+(x.ts?new Date(x.ts).toLocaleString('id-ID'):'')+'</p></div>').join(''):'<p class="text-xs text-slate-400">Belum ada pengajuan yang tercatat.</p>';const audit=$('v18-audit-rows');if(audit)audit.innerHTML=auditRows.length?auditRows.map(x=>'<div class="p-2 rounded-xl border border-slate-200"><div class="flex justify-between gap-2"><b class="text-xs">'+esc(x.action||'Aktivitas')+'</b><span class="text-[10px] text-slate-400">'+esc(x.date||'')+' '+esc(x.time||'')+'</span></div><p class="text-[11px] text-slate-600">'+esc(x.detail||'')+'</p><p class="text-[10px] text-slate-400">Oleh '+esc(x.actor||'—')+'</p></div>').join(''):'<p class="text-xs text-slate-400">Belum ada log untuk karyawan ini.</p>';
}
function init(){
 addEntryPoints();
 const old=window.setMode;
 if(typeof old==='function'&&!old.__v18wrapped){const wrapped=function(mode){if(mode==='history'){open();return}close();return old.apply(this,arguments)};wrapped.__v18wrapped=true;window.setMode=wrapped}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
window.SOPPulseHistory={open,close,load};
})();