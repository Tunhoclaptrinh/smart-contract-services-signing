// A private offline copy worksheet. No server, analytics, third-party scripts or credential requests.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
const names = [
  "identity",
  "contract",
  "signing",
  "execution",
  "decision",
  "payment",
  "audit",
];
async function envFile(path) {
  try {
    return parseEnv(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}
export async function copySheet(directory = ".hosting") {
  const dir = resolve(directory);
  const input = await envFile(resolve(dir, "render-inputs.env"));
  const databases = await envFile(resolve(dir, "neon-services.env"));
  const rows = [];
  for (const name of names)
    rows.push({
      service: name,
      key: "DATABASE_URL",
      value: databases[`${name.toUpperCase()}_DATABASE_URL`] ?? "",
      secret: true,
    });
  for (const key of [
    "BUS_URL",
    "WEB_ORIGIN",
    "JWT_PRIVATE_KEY",
    "JWT_PUBLIC_KEY",
    "SEED_PASSWORD",
  ])
    rows.push({
      service: "identity",
      key,
      value: input[key]?.replace(/\\n/g, "\n") ?? "",
      secret: key !== "WEB_ORIGIN",
    });
  for (const key of [
    "SIGNING_LOCAL_MASTER_KEY",
    "AUDIT_ATTESTATION_PRIVATE_KEY",
  ])
    rows.push({
      service: "signing",
      key,
      value: input[key]?.replace(/\\n/g, "\n") ?? "",
      secret: true,
    });
  rows.push({
    service: "audit",
    key: "AUDIT_RABBITMQ_MANAGEMENT_URL",
    value: input.AUDIT_RABBITMQ_MANAGEMENT_URL ?? "",
    secret: false,
  });
  const data = JSON.stringify(rows)
    .replaceAll("<", "\\u003c")
    .replaceAll("&", "\\u0026");
  const html = `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>SCW — Giá trị để dán vào Render</title>
<style>body{font:16px/1.5 system-ui;max-width:1000px;margin:28px auto;padding:16px;background:#f6f8fc;color:#17253b}h1{font-size:26px}section{background:white;border:1px solid #dae1ed;border-radius:12px;padding:18px;margin:16px 0}.row{display:grid;grid-template-columns:1fr auto;gap:10px;margin:12px 0;padding:12px;border:1px solid #e2e8f0;border-radius:8px}code{font-weight:600}textarea{width:100%;box-sizing:border-box;font:13px monospace;min-height:44px;margin-top:8px}button{padding:8px 14px;cursor:pointer}small{color:#53657b}.missing{color:#a33}a{color:#075db8}</style>
<h1>SCW — Copy theo đúng ô Render</h1><p>File riêng trên máy bạn. Giữ file trong .hosting và đóng sau khi dùng. Các nút Copy chỉ ghi clipboard; không gửi dữ liệu đến nền tảng.</p>
<p>Điền Neon/broker/Web origin trong các file riêng, chạy provisioning, rồi chạy lại <code>node scripts/hosting-copy-sheet.mjs</code> để cập nhật bảng.</p>
<p><a href="https://dashboard.render.com/" target="_blank" rel="noreferrer">Mở Render</a> · <a href="https://console.neon.tech/" target="_blank" rel="noreferrer">Mở Neon</a> · <a href="https://customer.cloudamqp.com/" target="_blank" rel="noreferrer">Mở CloudAMQP</a></p><main id="cards"></main>
<script type="application/json" id="data">${data}</script>
<script>
const rows=JSON.parse(document.getElementById('data').textContent), root=document.getElementById('cards');
for(const name of [...new Set(rows.map(row=>row.service))]){
 const section=document.createElement('section'),title=document.createElement('h2');title.textContent='Render service: '+name;section.append(title);root.append(section);
 for(const row of rows.filter(item=>item.service===name)){
  const item=document.createElement('div');item.className='row';const content=document.createElement('div'),label=document.createElement('code');label.textContent=row.key;content.append(label);const state=document.createElement('small');const ready=Boolean(row.value)&&!/YOUR-|USER:PASSWORD/i.test(row.value);state.textContent=ready?' — sẵn sàng copy':' — chưa có: chạy provisioning hoặc điền file';if(!ready)state.className='missing';content.append(state);
  const field=document.createElement('textarea');field.readOnly=true;field.value=row.secret?'[đã ẩn]':row.value;field.setAttribute('aria-label',name+' '+row.key);content.append(field);
  const actions=document.createElement('div'),copy=document.createElement('button');copy.textContent='Copy';copy.disabled=!ready;copy.onclick=async()=>{let copied=false;try{await navigator.clipboard.writeText(row.value);copied=true;}catch{field.value=row.value;field.select();copied=document.execCommand('copy');if(row.secret)field.value='[đã ẩn]';}copy.textContent=copied?'Đã copy':'Chưa copy được';setTimeout(()=>copy.textContent='Copy',1500);};actions.append(copy);
  if(row.secret){const show=document.createElement('button');show.textContent='Hiện/ẩn';show.onclick=()=>{field.value=field.value==='[đã ẩn]'?row.value:'[đã ẩn]';};actions.append(show);} item.append(content,actions);section.append(item);
 }
}
</script></html>`;
  const destination = resolve(dir, "render-copy.html");
  await writeFile(destination, html, { mode: 0o600 });
  return destination;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  console.log(
    `Private worksheet: ${await copySheet(process.argv[2] ?? ".hosting")}`,
  );
