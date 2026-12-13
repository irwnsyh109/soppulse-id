import assert from 'node:assert/strict';
import fs from 'node:fs';

const html=fs.readFileSync(new URL('../soppulse-v13.html',import.meta.url),'utf8');
assert.match(html,/<title>SOPPulse v13 — Retail Operations<\/title>/,'v13 entrypoint title must identify the new build');
assert.match(html,/2026-12-13-v13-mobile-rebuild/,'v13 build marker must be explicit');
assert.match(html,/<meta name="viewport"[^>]*width=device-width/,'mobile viewport must be configured');
assert.equal((html.match(/<style>/g)||[]).length,1,'v13 must use one consolidated stylesheet');
assert.match(html,/#soppulse-role-nav\s*\{/,'role navigation styles must exist');
assert.match(html,/bottom:\s*calc\(8px \+ env\(safe-area-inset-bottom\)\)/,'mobile navigation must respect device safe area');
assert.match(html,/width:\s*176px/,'desktop navigation must use a fixed side rail');
assert.match(html,/function buildRoleNav\s*\(/,'existing role navigation behavior must remain wired');
assert.match(html,/function applyLayoutMode\s*\(/,'existing panel routing must remain wired');
assert.match(html,/function runZeroScoreResetMigration\s*\(/,'admin reset workflow must remain present');
assert.match(html,/function closeMonth\s*\(/,'monthly close workflow must remain present');
const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(s=>s.trim());
assert.ok(scripts.length>=2,'v13 must retain its inline application scripts');
for(const src of [...html.matchAll(/<script[^>]+src="([^"]+)"/gi)].map(m=>m[1])){
  if(src.startsWith('./'))assert.ok(fs.existsSync(new URL('../'+src.slice(2),import.meta.url)),'local script must resolve: '+src);
}
assert.match(html,/on\\(P_MONTHS,/,'monthly UI must subscribe to server-projected archives');
const closeMonth=html.match(/async function closeMonth\\s*\\(\\)[\\s\\S]*?(?=function onLbFilter)/)?.[0]||'';
assert.match(closeMonth,/command:'close_month'/,'monthly close must use the lease-fenced server archive command');
assert.doesNotMatch(closeMonth,/saveMeta\\s*\\(/,'monthly close must not write metadata directly from the browser');
assert.doesNotMatch(html,/function saveEmp\\s*\\(/,'generic employee writer must remain retired');
console.log('SOPPulse v13 shell tests passed: build marker, consolidated responsive navigation, and core workflow wiring.');
