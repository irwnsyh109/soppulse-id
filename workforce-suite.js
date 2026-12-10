/* SOPPulse Workforce Suite v1: shifts, notifications, announcements, reminders, reports */
(function(){
'use strict';
const PATH={EMP:'soppulse_v11/employees',MEM:'soppulse_members_v11',ADM:'soppulse_admins',SHIFT:'soppulse_shift_schedule_v1',NOTIF:'soppulse_notifications_v1',ANN:'soppulse_announcements_v1'};
const $=id=>document.getElementById(id);
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let panel=null, session=null, employees={}, schedules={}, announcements=[], notifications=[], timer=null;
const today=()=>new Date().toLocaleDateString('en-CA');
function app(){try{return window.firebase&&firebase.apps&&firebase.apps.length?firebase.app():null}catch(e){return null}}
function db(){const a=app();try{return a?firebase.database(a):null}catch(e){return null}}
function auth(){const a=app();try{return a?firebase.auth(a):null}catch(e){return null}}
function toast(msg){if(typeof window.showToast==='function')window.showToast(msg,'info');else alert(msg)}
async function identify(){
 const d=db(),a=auth(),u=a&&a.currentUser;if(!d||!u||u.isAnonymous)throw new Error('Login Firebase diperlukan.');
 const [ad,mem]=await Promise.all([d.ref(PATH.ADM+'/'+u.uid).get().catch(()=>null),d.ref(PATH.MEM+'/'+u.uid).get().catch(()=>null)]);
 const isAdmin=!!(ad&&ad.val()===true),m=mem&&mem.val();
 if(!isAdmin&&(!m||m.status!=='approved'||!m.empId))throw new Error('Akun belum disetujui atau tidak memiliki akses.');
 return {uid:u.uid,isAdmin,empId:isAdmin?'':m.empId,name:u.displayName||u.email||'Pengguna'};
}
function build(){
 if(panel)return panel;
 panel=document.createElement('section');panel.id='soppulse-workforce-panel';panel.className='hidden fixed inset-0 z-[120] overflow-y-auto bg-slate-100 p-3 sm:p-6';
 panel.innerHTML='<div class="max-w-5xl mx-auto space-y-4"><header class="rounded-2xl bg-slate-950 text-white p-4 sm:p-5 flex items-center justify-between gap-3"><div><p class="text-[10px] tracking-widest uppercase text-indigo-300 font-bold">SOPPulse • Workforce</p><h2 class="text-xl font-extrabold">Operasional & Pengumuman</h2><p class="text-xs text-slate-300">Jadwal, notifikasi, laporan, dan profil.</p></div><button id="ws-close" type="button" class="rounded-xl bg-white/10 px-4 py-2 text-sm font-bold">Tutup ✕</button></header><div id="ws-profile" class="rounded-2xl bg-white border p-4"></div><section id="ws-admin-schedule" class="hidden rounded-2xl bg-white border p-4 space-y-3"><div><h3 class="font-extrabold">🗓️ Jadwal Shift</h3><p class="text-xs text-slate-500">SPV dapat menetapkan shift per karyawan dan tanggal.</p></div><div class="grid grid-cols-1 sm:grid-cols-4 gap-2"><label class="text-xs font-bold">Tanggal<input id="ws-date" type="date" class="block w-full border p-2 mt-1"></label><label class="text-xs font-bold sm:col-span-1">Karyawan<select id="ws-emp" class="block w-full border p-2 mt-1"></select></label><label class="text-xs font-bold">Shift<select id="ws-shift" class="block w-full border p-2 mt-1"><option value="Pagi">Pagi</option><option value="Siang">Siang</option><option value="Malam">Malam</option><option value="Custom">Custom</option></select></label><div class="grid grid-cols-2 gap-2"><label class="text-xs font-bold">Mulai<input id="ws-start" type="time" value="07:00" class="block w-full border p-2 mt-1"></label><label class="text-xs font-bold">Selesai<input id="ws-end" type="time" value="15:00" class="block w-full border p-2 mt-1"></label></div></div><button id="ws-save-shift" type="button" class="rounded-xl bg-indigo-600 text-white px-4 py-3 text-sm font-bold">Simpan Jadwal</button><div id="ws-schedule-list" class="overflow-x-auto"></div></section><section id="ws-employee-schedule" class="rounded-2xl bg-white border p-4 space-y-2"><div class="flex justify-between gap-2"><h3 class="font-extrabold">🕒 Jadwal Saya</h3><button id="ws-reminder" type="button" class="rounded-lg border px-3 py-2 text-xs font-bold">Aktifkan pengingat</button></div><div id="ws-my-shift" class="text-sm text-slate-600">Memuat jadwal…</div><p class="text-[10px] text-slate-400">Pengingat berjalan saat SOPPulse terbuka di browser dan izin notifikasi diberikan.</p></section><section class="rounded-2xl bg-white border p-4 space-y-3"><div class="flex justify-between items-center gap-2"><h3 class="font-extrabold">🔔 Notifikasi</h3><span id="ws-unread" class="text-xs text-indigo-700 font-bold"></span></div><div id="ws-notifications" class="space-y-2 text-sm"></div></section><section class="rounded-2xl bg-white border p-4 space-y-3"><h3 class="font-extrabold">📣 Pusat Pengumuman</h3><div id="ws-announcement-compose" class="hidden space-y-2"><input id="ws-ann-title" maxlength="100" placeholder="Judul pengumuman" class="w-full border p-3 text-sm"><textarea id="ws-ann-body" maxlength="2000" rows="3" placeholder="Isi pengumuman untuk seluruh karyawan…" class="w-full border p-3 text-sm"></textarea><button id="ws-publish-ann" type="button" class="rounded-xl bg-slate-900 text-white px-4 py-3 text-sm font-bold">Terbitkan Pengumuman</button></div><div id="ws-announcements" class="space-y-2"></div></section><section class="rounded-2xl bg-white border p-4 space-y-2"><h3 class="font-extrabold">📊 Ekspor Laporan</h3><p class="text-xs text-slate-500">Ekspor jadwal tanggal terpilih ke CSV yang dapat dibuka di Excel, atau cetak/simpan sebagai PDF.</p><div class="flex flex-wrap gap-2"><button id="ws-export-csv" type="button" class="rounded-xl bg-emerald-700 text-white px-4 py-3 text-xs font-bold">Ekspor Excel (CSV)</button><button id="ws-export-pdf" type="button" class="rounded-xl border px-4 py-3 text-xs font-bold">Cetak / Simpan PDF</button></div></section><p id="ws-status" class="text-xs text-slate-500"></p></div>';
 document.body.appendChild(panel);
 if(!$('ws-print-style')){const st=document.createElement('style');st.id='ws-print-style';st.textContent='@media print{body>*:not(#soppulse-workforce-panel){display:none!important}#soppulse-workforce-panel{position:static!important;display:block!important;overflow:visible!important;background:#fff!important;padding:0!important}#soppulse-workforce-panel .max-w-5xl{max-width:none!important}}';document.head.appendChild(st)}
 $('ws-close').addEventListener('click',close);
 $('ws-date').value=today();
 $('ws-date').addEventListener('change',loadSchedules);
 $('ws-emp').addEventListener('change',loadSchedules);
 $('ws-shift').addEventListener('change',()=>{const v=$('ws-shift').value,defs={Pagi:['07:00','15:00'],Siang:['15:00','23:00'],Malam:['23:00','07:00']};if(defs[v]){$('ws-start').value=defs[v][0];$('ws-end').value=defs[v][1]}});
 $('ws-save-shift').addEventListener('click',saveShift);
 $('ws-publish-ann').addEventListener('click',publishAnnouncement);
 $('ws-reminder').addEventListener('click',enableReminder);
 $('ws-export-csv').addEventListener('click',exportCsv);
 $('ws-export-pdf').addEventListener('click',()=>window.print());
 return panel;
}
function addButtons(){
 const nav=$('spv-main-nav');
 if(nav&&!$('tab-workforce-suite')){const b=document.createElement('button');b.id='tab-workforce-suite';b.type='button';b.className='px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-sm font-semibold whitespace-nowrap text-slate-300 hover:bg-slate-700';b.textContent='📣 Operasional';b.addEventListener('click',open);nav.appendChild(b)}
 const emp=$('panel-employee-att');
 if(emp&&!$('emp-workforce-link')){const b=document.createElement('button');b.id='emp-workforce-link';b.type='button';b.className='w-full px-3 py-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm font-bold';b.textContent='📣 Jadwal, Notifikasi & Pengumuman';b.addEventListener('click',open);const a=emp.querySelector('.p-3.sm\\:p-5.space-y-3');if(a)a.insertBefore(b,a.children[2]||null)}
}
async function open(){
 build();panel.classList.remove('hidden');
 try{session=await identify();$('ws-status').textContent='Terhubung • akses '+(session.isAdmin?'SPV':'karyawan');$('ws-admin-schedule').classList.toggle('hidden',!session.isAdmin);$('ws-announcement-compose').classList.toggle('hidden',!session.isAdmin);
  const d=db();
  if(session.isAdmin){
   employees=(await d.ref(PATH.EMP).get()).val()||{};
   const opts=Object.values(employees).filter(e=>e&&e.id).sort((a,b)=>String(a.name).localeCompare(String(b.name),'id'));
   $('ws-emp').innerHTML=opts.map(e=>'<option value="'+esc(e.id)+'">'+esc(e.name)+' • '+esc(e.id)+'</option>').join('');
   $('ws-profile').innerHTML='<b class="text-sm">Mode SPV</b><p class="text-xs text-slate-500">Kelola jadwal, pantau pengumuman, dan ekspor data operasional.</p>';
  }else{
   const snap=await d.ref(PATH.EMP+'/'+session.empId).get(),e=snap.val()||{};
   employees={[session.empId]:{...e,id:session.empId}};
   $('ws-profile').innerHTML='<b class="text-sm">'+esc(e.name||session.name)+'</b><p class="text-xs text-slate-500">'+esc(session.empId)+' • '+esc(e.division||'')+' • Shift roster: '+esc(e.shift||'—')+'</p>';
  }
  await Promise.all([loadSchedules(),loadNotifications(),loadAnnouncements()]);
  startReminderLoop();
 }catch(e){$('ws-status').textContent='Tidak dapat membuka fitur: '+(e.message||e);$('ws-notifications').innerHTML='<p class="text-sm text-rose-600">'+esc(e.message||e)+'</p>'}
}
function close(){panel?.classList.add('hidden');if(timer){clearInterval(timer);timer=null}}
function reset(){
 if(timer){clearInterval(timer);timer=null}
 panel?.classList.add('hidden');session=null;employees={};schedules={};announcements=[];notifications=[];
}
async function loadSchedules(){
 if(!session)return;const d=db(),date=$('ws-date')?.value||today();
 try{
  if(session.isAdmin){
   const ids=Object.keys(employees||{});
   const entries=await Promise.all(ids.map(async id=>{const snap=await d.ref(PATH.SHIFT+'/'+date+'/'+id).get();return [id,snap.val()]}));
   schedules=Object.fromEntries(entries.filter(([,v])=>v&&typeof v==='object'));
  }else{
   const snap=await d.ref(PATH.SHIFT+'/'+date+'/'+session.empId).get();
   const mine=snap.val();schedules=mine?{[session.empId]:mine}:{};
  }
  const list=Object.values(schedules).sort((a,b)=>String(a.empId).localeCompare(String(b.empId)));
  if(session.isAdmin){$('ws-schedule-list').innerHTML=list.length?'<table class="w-full text-xs mt-3"><thead><tr class="text-left text-slate-500"><th class="p-2">Karyawan</th><th class="p-2">Shift</th><th class="p-2">Jam</th></tr></thead><tbody>'+list.map(x=>'<tr class="border-t"><td class="p-2">'+esc(employees[x.empId]?.name||x.empId)+' • '+esc(x.empId)+'</td><td class="p-2">'+esc(x.shift)+'</td><td class="p-2">'+esc(x.start)+'–'+esc(x.end)+'</td></tr>').join('')+'</tbody></table>':'<p class="text-xs text-slate-400 py-3">Belum ada jadwal pada tanggal ini.</p>';}
  const mine=session.isAdmin?(schedules[$('ws-emp')?.value]||null):(schedules[session.empId]||null);
  $('ws-my-shift').innerHTML=mine?'<b class="text-indigo-700">'+esc(mine.shift)+'</b><p>'+esc(mine.date)+' • '+esc(mine.start)+'–'+esc(mine.end)+'</p>':'Belum ada jadwal untuk '+esc(date)+'.';
 }catch(e){$('ws-status').textContent='Gagal memuat jadwal. Pastikan Firebase Rules terbaru sudah diterapkan: '+(e.message||e)}
}
async function saveShift(){
 if(!session?.isAdmin)return;const date=$('ws-date').value,empId=$('ws-emp').value,shift=$('ws-shift').value,start=$('ws-start').value,end=$('ws-end').value;
 if(!date||!empId||!start||!end){toast('Lengkapi tanggal, karyawan, dan jam shift.');return}
 const payload={date,empId,shift,start,end,updatedAt:Date.now(),updatedBy:session.uid};
 try{await db().ref(PATH.SHIFT+'/'+date+'/'+empId).set(payload);toast('Jadwal shift tersimpan.');await loadSchedules()}catch(e){toast('Gagal menyimpan jadwal: '+(e.message||e))}
}
async function loadNotifications(){
 if(!session)return;try{const raw=(await db().ref(PATH.NOTIF+'/'+session.uid).get()).val()||{};notifications=Object.values(raw).sort((a,b)=>(b.ts||0)-(a.ts||0));const unread=notifications.filter(x=>!x.read).length;$('ws-unread').textContent=unread?unread+' belum dibaca':'Semua sudah dibaca';$('ws-notifications').innerHTML=notifications.length?notifications.slice(0,30).map(x=>'<article class="rounded-xl border p-3 '+(x.read?'bg-white':'bg-indigo-50 border-indigo-200')+'"><div class="flex justify-between gap-2"><b class="text-xs">'+esc(x.title||'Notifikasi')+'</b><span class="text-[10px] text-slate-400">'+(x.ts?new Date(x.ts).toLocaleString('id-ID'):'')+'</span></div><p class="text-xs text-slate-600 mt-1">'+esc(x.body||'')+'</p>'+(x.read?'':'<button type="button" data-ws-read="'+esc(x.id)+'" class="mt-2 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-[10px] font-bold text-indigo-700">Tandai dibaca</button>')+'</article>').join(''):'<p class="text-xs text-slate-400">Belum ada notifikasi.</p>';document.querySelectorAll('[data-ws-read]').forEach(b=>b.addEventListener('click',()=>markNotificationRead(b.dataset.wsRead)))}catch(e){$('ws-notifications').innerHTML='<p class="text-xs text-amber-700">Notifikasi belum dapat dibaca. Periksa Rules Firebase.</p>'}
}
async function loadAnnouncements(){
 if(!session)return;try{const raw=(await db().ref(PATH.ANN).get()).val()||{};announcements=Object.values(raw).sort((a,b)=>(b.ts||0)-(a.ts||0));$('ws-announcements').innerHTML=announcements.length?announcements.slice(0,30).map(x=>'<article class="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3"><div class="flex justify-between gap-2"><b class="text-xs">'+esc(x.title)+'</b><span class="text-[10px] text-slate-400">'+(x.ts?new Date(x.ts).toLocaleDateString('id-ID'):'')+'</span></div><p class="text-xs text-slate-700 mt-1 whitespace-pre-wrap">'+esc(x.body)+'</p><p class="text-[10px] text-slate-400 mt-2">Oleh '+esc(x.by||'SPV')+'</p></article>').join(''):'<p class="text-xs text-slate-400">Belum ada pengumuman.</p>'}catch(e){$('ws-announcements').innerHTML='<p class="text-xs text-amber-700">Pengumuman belum dapat dimuat. Periksa Rules Firebase.</p>'}
}
async function publishAnnouncement(){
 if(!session?.isAdmin)return;const title=$('ws-ann-title').value.trim(),body=$('ws-ann-body').value.trim();if(!title||!body){toast('Judul dan isi pengumuman wajib diisi.');return}
 const id='ANN'+Date.now(),item={id,title:title.slice(0,100),body:body.slice(0,2000),ts:Date.now(),by:session.name};
 try{await db().ref(PATH.ANN+'/'+id).set(item);$('ws-ann-title').value='';$('ws-ann-body').value='';toast('Pengumuman diterbitkan.');await loadAnnouncements()}catch(e){toast('Gagal menerbitkan pengumuman: '+(e.message||e))}
}
async function enableReminder(){
 if(!('Notification'in window)){toast('Browser ini tidak mendukung notifikasi.');return}
 const p=await Notification.requestPermission();if(p!=='granted'){toast('Izin notifikasi belum diberikan.');return}
 localStorage.setItem('soppulse_shift_reminders','1');toast('Pengingat aktif selama SOPPulse terbuka.');checkReminder()
}
function checkReminder(){
 if(!session||session.isAdmin||localStorage.getItem('soppulse_shift_reminders')!=='1'||!('Notification'in window)||Notification.permission!=='granted')return;
 const s=schedules[session.empId];if(!s||s.date!==today())return;const now=new Date(),cur=now.getHours()*60+now.getMinutes(),toMin=v=>{const a=String(v||'').split(':');return a.length===2?Number(a[0])*60+Number(a[1]):-1};
 [{kind:'masuk',at:toMin(s.start),lead:15},{kind:'pulang',at:toMin(s.end),lead:10}].forEach(x=>{const key='soppulse_reminder_'+s.date+'_'+session.empId+'_'+x.kind;if(x.at>=0&&cur>=x.at-x.lead&&cur<=x.at-x.lead+1&&!localStorage.getItem(key)){new Notification('Pengingat absensi SOPPulse',{body:'Waktunya persiapan absen '+x.kind+' • '+s.start+'–'+s.end});localStorage.setItem(key,'1')}})
}
function startReminderLoop(){if(timer)clearInterval(timer);timer=setInterval(checkReminder,30000);checkReminder()}
async function markNotificationRead(id){
 if(!session||session.isAdmin||!id)return;
 const item=notifications.find(x=>x&&x.id===id);if(!item||item.read)return;
 try{await db().ref(PATH.NOTIF+'/'+session.uid+'/'+id+'/read').set(true);item.read=true;loadNotifications()}
 catch(e){toast('Gagal memperbarui notifikasi: '+(e.message||e))}
}
function exportCsv(){
 const date=$('ws-date')?.value||today(),list=Object.values(schedules).sort((a,b)=>String(a.empId).localeCompare(String(b.empId))),rows=[['Tanggal','ID Karyawan','Nama','Shift','Mulai','Selesai'],...list.map(x=>[date,x.empId,employees[x.empId]?.name||'',x.shift,x.start,x.end])];
 const csv='\ufeff'+rows.map(r=>r.map(v=>{const value=String(v==null?'':v),safe=/^[\s]*[=+\-@]/.test(value)&&!/^\s*-\d+(?:\.\d+)?$/.test(value)?"'"+value:value;return '"'+safe.replace(/"/g,'""')+'"'}).join(';')).join('\r\n'),blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='SOPPulse-Jadwal-'+date+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function init(){addButtons();const nav=$('spv-main-nav'),emp=$('panel-employee-att');if(!nav&&!emp)return;build()}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
window.SOPPulseWorkforce={open,close,reset,loadSchedules,loadNotifications};
})();