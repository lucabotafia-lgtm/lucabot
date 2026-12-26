// Página del simulador: un solo archivo HTML sin framework
export const SIM_HTML = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LucaBot · Simulador</title>
<style>
:root{--bg:#0b141a;--panel:#111b21;--in:#202c33;--out:#005c4b;--txt:#e9edef;--muted:#8696a0;--accent:#00a884}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:15px/1.4 system-ui,Segoe UI,Roboto,sans-serif;height:100vh;display:flex;justify-content:center}
.app{width:min(520px,100vw);height:100vh;display:flex;flex-direction:column;background:var(--panel)}
header{display:flex;gap:8px;align-items:center;padding:10px 12px;background:var(--in);border-bottom:1px solid #2a3942}
header .av{width:38px;height:38px;border-radius:50%;background:var(--accent);display:grid;place-items:center;font-weight:700}
header select{background:#2a3942;color:var(--txt);border:0;border-radius:8px;padding:6px 8px}
header .mode{margin-left:auto;display:flex;gap:4px;font-size:12px}
header .mode button{background:#2a3942;color:var(--muted);border:0;border-radius:6px;padding:5px 8px;cursor:pointer}
header .mode button.on{background:var(--accent);color:#fff}
#chat{flex:1;overflow-y:auto;padding:14px 10px;background:#0b141a url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="1" fill="%23182229"/></svg>')}
.msg{max-width:84%;margin:4px 0;padding:7px 10px;border-radius:10px;white-space:pre-wrap;word-wrap:break-word;position:relative;font-size:14.5px}
.msg.in{background:var(--in);margin-right:auto;border-top-left-radius:2px}
.msg.out{background:var(--out);margin-left:auto;border-top-right-radius:2px}
.msg .t{display:block;text-align:right;font-size:11px;color:var(--muted);margin-top:3px}
.btns{display:flex;flex-direction:column;gap:4px;margin:4px 0 6px auto;max-width:84%}
.btns button,.rows button{background:var(--in);color:#53bdeb;border:0;border-radius:8px;padding:8px;cursor:pointer;font-size:14px}
.rows{display:flex;flex-direction:column;gap:3px;margin:2px 0 6px auto;max-width:84%}
.rows button{text-align:left;color:var(--txt)}
.num{color:var(--muted);font-size:12px}
footer{display:flex;gap:6px;padding:8px;background:var(--in);align-items:center}
footer input[type=text]{flex:1;background:#2a3942;color:var(--txt);border:0;border-radius:20px;padding:10px 14px;font-size:15px}
footer button{background:var(--accent);color:#fff;border:0;border-radius:50%;width:42px;height:42px;cursor:pointer;font-size:18px}
footer label{cursor:pointer;color:var(--muted);font-size:20px;padding:0 4px}
.sys{text-align:center;color:var(--muted);font-size:12px;margin:8px 0}
.err{color:#f15c6d}
img.ph{max-width:200px;border-radius:8px;display:block}
.chips{display:flex;flex-wrap:wrap;gap:6px;padding:6px 10px;background:var(--panel)}
.chips button{background:#2a3942;color:var(--txt);border:0;border-radius:14px;padding:4px 10px;font-size:12px;cursor:pointer}
</style></head><body>
<div class="app">
<header><div class="av">L</div><div><div><b>LucaBot</b></div><div class="num" id="status">simulador local</div></div>
<select id="user"></select>
<div class="mode"><button id="mMeta" class="on" title="Botones interactivos (Meta)">Meta</button><button id="mTw" title="Opciones numeradas (Twilio Sandbox)">Twilio</button></div></header>
<div class="chips">
<button data-q="café 12 con yape">café 12 con yape</button><button data-q="café 12, taxi 18 y almuerzo 25 con la tarjeta">3 gastos</button>
<button data-q="no, eran 30">no, eran 30</button><button data-q="era de ayer">era de ayer</button><button data-q="deshacer">deshacer</button>
<button data-q="/saldo">/saldo</button><button data-q="/dia">/dia</button><button data-q="/mes">/mes</button><button data-q="/7dias">/7dias</button><button data-q="/pendientes">/pendientes</button><button data-q="/compromisos">/compromisos</button><button data-q="/web">/web</button><button data-q="/menu">/menu</button>
</div>
<div id="chat"></div>
<footer><label title="Enviar foto">📎<input id="file" type="file" accept="image/*" hidden></label>
<label title="Simular audio" id="audio">🎙️</label>
<input id="text" type="text" placeholder="Escribe un mensaje" autocomplete="off"><button id="send">➤</button></footer>
</div>
<script>
const $=s=>document.querySelector(s);const chat=$('#chat');let mode='meta';let phone='';let busy=false;
function esc(s){return (s||'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}
function fmt(s){return esc(s).replace(/\\*([^*\\n]+)\\*/g,'<b>$1</b>').replace(/(https?:\\/\\/\\S+)/g,'<a href="$1" target="_blank" style="color:#53bdeb">$1</a>')}
function time(iso){const d=new Date(iso);return d.toLocaleTimeString('es-PE',{hour:'2-digit',minute:'2-digit'})}
function render(items){chat.innerHTML='';for(const m of items){const div=document.createElement('div');
 if(m.direction==='in'){div.className='msg out';let body=m.body||'';if(m.kind==='image')body='📷 Foto'+(body?' · '+body:'');if(m.kind==='audio')body='🎙️ Audio';if(m.kind==='interactive')body='↪ '+(body||'');div.innerHTML=fmt(body)+'<span class="t">'+time(m.created_at)+' ✓✓</span>';chat.appendChild(div);continue}
 const p=m.payload||{};const opts=p.options||[];
 div.className='msg in';let text=p.text||m.body||'';
 if(mode==='twilio'&&opts.length)text+='\\n\\n'+opts.map((o,i)=>(i+1)+') '+o.title).join('\\n');
 div.innerHTML=fmt(text)+(p.error?'<div class="err">error de envío: '+esc(p.error)+'</div>':'')+'<span class="t">'+time(m.created_at)+'</span>';chat.appendChild(div);
 if(opts.length){const wrap=document.createElement('div');wrap.className=p.list?'rows':'btns';
  opts.forEach((o,i)=>{const b=document.createElement('button');b.textContent=(mode==='twilio'?(i+1)+') ':'')+o.title;
   b.onclick=()=>mode==='twilio'?send({text:String(i+1)}):send({button_id:o.id,button_title:o.title});wrap.appendChild(b)});
  chat.appendChild(wrap)}
 }
 chat.scrollTop=chat.scrollHeight}
async function load(){if(!phone)return;const r=await fetch('/sim/messages?phone='+phone);const j=await r.json();render(j.items)}
async function send(body){if(busy||!phone)return;busy=true;$('#status').textContent='LucaBot está escribiendo…';
 try{const r=await fetch('/sim/send',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({phone,...body})});const j=await r.json();if(j.items)render(j.items);else alert(JSON.stringify(j))}
 catch(e){alert(e)}finally{busy=false;$('#status').textContent='simulador local · '+(mode==='meta'?'botones Meta':'numerado Twilio')}}
$('#send').onclick=()=>{const t=$('#text').value.trim();if(!t)return;$('#text').value='';send({text:t})};
$('#text').addEventListener('keydown',e=>{if(e.key==='Enter')$('#send').click()});
$('#file').onchange=async e=>{const f=e.target.files[0];if(!f)return;const b64=await new Promise(res=>{const fr=new FileReader();fr.onload=()=>res(fr.result);fr.readAsDataURL(f)});send({image_base64:b64,mime:f.type,text:$('#text').value.trim()||undefined});$('#text').value='';e.target.value=''};
$('#audio').onclick=()=>send({audio:true});
document.querySelectorAll('.chips button').forEach(b=>b.onclick=()=>send({text:b.dataset.q}));
$('#mMeta').onclick=()=>{mode='meta';$('#mMeta').classList.add('on');$('#mTw').classList.remove('on');load()};
$('#mTw').onclick=()=>{mode='twilio';$('#mTw').classList.add('on');$('#mMeta').classList.remove('on');load()};
$('#user').onchange=e=>{phone=e.target.value;load()};
(async()=>{const r=await fetch('/sim/users');const j=await r.json();const sel=$('#user');
 for(const u of j.items){const o=document.createElement('option');o.value=u.phone;o.textContent=u.name+' · '+u.phone;sel.appendChild(o)}
 const o=document.createElement('option');o.value='51900000999';o.textContent='Número desconocido · 51900000999';sel.appendChild(o);
 phone=j.items[0]?.phone||'51900000999';sel.value=phone;load()})();
</script></body></html>`;
