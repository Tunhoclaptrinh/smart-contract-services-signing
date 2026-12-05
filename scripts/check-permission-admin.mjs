/**
 * Live check of the runtime permission administration through the gateway.
 *
 *   node scripts/check-permission-admin.mjs [http://127.0.0.1:3000/api/v1]
 *
 * Signs in with the demo accounts, revokes `contracts:read` from SUPPLIER, checks the version
 * conflict, the reason rule, the non-admin refusal, the last-administrator protection and the
 * history, waits for the contract service to follow, then resets the matrix to its defaults.
 * Prints one PASS or FAIL line per check and exits 1 when any fails.
 */
const B=process.argv[2]??"http://127.0.0.1:3000/api/v1";
let failed=0;
const login=async e=>{const r=await fetch(B+"/auth/demo-login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:e})});const d=(await r.json()).data;return d.accessToken??d.token};
const call=async(t,m,p,b)=>{const r=await fetch(B+p,{method:m,headers:{authorization:"Bearer "+t,"content-type":"application/json"},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch{}return{s:r.status,j}};
const row=(n,ok,x)=>{if(!ok)failed++;console.log((ok?"PASS":"FAIL"),n,x??"")};
const admin=await login("sysadmin@scw.vn"), owner=await login("owner@novaan.vn"), sup=await login("supplier@phuminh.vn");
let m=(await call(admin,"GET","/permissions/matrix")).j.data; const v0=m.version;
const perm=m.modules.flatMap(x=>x.permissions).find(p=>p.key==="contracts:read");
row("read matrix as admin",m.roles.length>0,`version ${v0}`);
row("owner cannot read admin matrix",[401,403].includes((await call(owner,"GET","/permissions/matrix")).s));
const noReason=await call(admin,"PUT","/permissions/matrix/SUPPLIER/contracts:read",{scope:"own",version:v0,reason:" "});
row("missing reason refused",noReason.s===400,noReason.j.code??noReason.j.detail);
const ownerWrite=await call(owner,"PUT","/permissions/matrix/SUPPLIER/contracts:read",{scope:"own",version:v0,reason:"x"});
row("non-admin write refused",[401,403].includes(ownerWrite.s),ownerWrite.s);
const before=(await call(sup,"GET","/permissions/effective")).j.data;
const had=before.modules.flatMap(x=>x.permissions).some(p=>p.key==="contracts:read"&&p.grants.SUPPLIER);
const w=await call(admin,"PUT","/permissions/matrix/SUPPLIER/contracts:read",{scope:"none",version:v0,reason:"P3 live check: revoke contracts:read from SUPPLIER"});
row("revoke SUPPLIER contracts:read",w.s===200&&w.j.data.version===v0+1,`status ${w.s} version ${w.j.data?.version}`);
const stale=await call(admin,"PUT","/permissions/matrix/SUPPLIER/contracts:read",{scope:"own",version:v0,reason:"stale"});
row("stale version → 409",stale.s===409,stale.j.code??stale.j.detail);
const h=(await call(admin,"GET","/permissions/matrix/history")).j.data;
row("history records the change",h.length>0&&h[0].reason.includes("P3 live"),`${h.length} revision(s), actor ${h[0]?.actorRole}`);
await new Promise(r=>setTimeout(r,3000));
const list=await call(sup,"GET","/contracts");
row("SUPPLIER now denied contracts list by contract service",[403].includes(list.s),`HTTP ${list.s} (before: had=${had})`);
const lastAdmin=await call(admin,"PUT","/permissions/matrix/SYSTEM_ADMIN/administration:update",{scope:"none",version:v0+1,reason:"try to lock everyone out"});
row("last-admin protection",lastAdmin.s===409,lastAdmin.j.code??lastAdmin.j.detail);
const rs=await call(admin,"POST","/permissions/matrix/reset",{version:v0+1,reason:"P3 live check: restore defaults"});
row("reset to defaults",rs.s===200||rs.s===201,`status ${rs.s} version ${rs.j.data?.version}`);
await new Promise(r=>setTimeout(r,3000));
const list2=await call(sup,"GET","/contracts");
row("SUPPLIER allowed again after reset",list2.s===200,`HTTP ${list2.s}`);
const aud=await call(await login("auditor@scw.vn"),"GET","/audit-entries?limit=50");
const hit=(aud.j.data?.items??[]).some(e=>/PERMISSION/i.test(JSON.stringify(e)));
row("audit has permission entries",hit,`${aud.s}`);
process.exitCode=failed?1:0;
