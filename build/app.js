(function(){
'use strict';

/* O documento inteiro vive codificado no bloco #tpl. Publicar = pegar esse
   molde, encaixar o estado novo e devolver o documento completo. Assim a
   pagina nunca serializa o DOM vivo e nao cresce a cada gravacao. */
function utf8FromB64(b){
  var bin=atob(b), arr=new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(arr);
}
var TPL_B64 = (document.getElementById('tpl')||{textContent:''}).textContent.trim();
var TPL = TPL_B64 ? utf8FromB64(TPL_B64) : '';

var CATS = {
  audiencia:['Audiência','#4C6377'], pessoal:['Pessoal','#6E7568'], execucao:['Execução','#8A6A3C'],
  imob:['Imobiliário','#2F6259'], suc:['Sucessório','#6C4A61'], emp:['Empresarial','#9C6B49'],
  fin:['Financeiro','#7C7250'], geral:['Geral','#7C7250']
};
var K_MIRROR='agenda-lp-espelho-v2';

function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function slug(t){ return String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60); }
function iso(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function parse(s){ var p=String(s).split('-'); return new Date(+p[0],+p[1]-1,+p[2]); }
function fmtDay(s){ var n=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'],d=parse(s); return n[d.getDay()]+' · '+String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0'); }
function fmtBr(s){ var d=parse(s); return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0'); }
function toMin(t){ var p=String(t).split(':'); return +p[0]*60+ +p[1]; }
function cat(k){ return CATS[k]||CATS.geral; }
function readJson(id,f){ try{ return JSON.parse(document.getElementById(id).textContent); }catch(e){ return f; } }

var D = readJson('dados-do-dia',{});
D.dia = D.dia || iso(new Date());
D.tag = D.tag || 'NORMAL';
D.eventos = D.eventos || []; D.carro = D.carro || {}; D.prazos = D.prazos || [];
D.minhas = D.minhas || []; D.acomp = D.acomp || []; D.esperando = D.esperando || [];

var E = readJson('estado',{});
E.marks = E.marks || {};
E.prazos = E.prazos || {};
E.extra  = E.extra  || [];
E.esp    = E.esp    || {};   /* {slug:{m:'nota',feito:bool,d:''}} */
E.espExtra = E.espExtra || [];
E.foco = E.foco || {};
E.radar = E.radar || {};   /* {slug:true} tarefa que ele subiu para o bloco No radar */
E.evt    = E.evt    || {};   /* {chave-do-evento:{s:'feito',d:''}} compromisso que ele ja fez */
E.notes  = E.notes  || [];
E.ts     = E.ts     || 0;

/* Se o aparelho tem um espelho mais novo que o documento (ficou offline e
   as alteracoes nao subiram), ele vence e sobe na proxima gravacao. */
try {
  var mir = JSON.parse(localStorage.getItem(K_MIRROR)||'null');
  if(mir && mir.ts > E.ts && mir.dia === D.dia) E = mir;
} catch(e){}

var S = { tab:'hoje', pushing:null, pushPrazo:null, tratPrazo:null, anding:null, espando:null, esperandoT:null, open:null, dResto:false, dFora:false, dRot:false, dEvF:false, dFup:false, status:'boot' };
var BASE = D.dia, BD = parse(BASE);

/* ---------- gravacao ---------- */
var api = null, timer = null;

function docWith(state){
  if(!TPL) return null;
  var json = JSON.stringify(state).replace(/</g,'\\u003c');
  return TPL
    .replace('__ESTADO'+'_JSON__', function(){ return json; })
    .replace('__TPL'+'_B64__', function(){ return TPL_B64; });
}

function setStatus(s){ S.status = s; paintStatus(); }

function paintStatus(){
  var el = document.getElementById('savechip');
  if(!el) return;
  var map = {
    boot:['Conectando…','#8B8879'],
    ok:['Salvo','#6E7568'],
    saving:['Salvando…','#A9853F'],
    local:['Só neste aparelho','#9A3A31'],
    err:['Não gravou','#9A3A31'],
    conflict:['Recarregando…','#A9853F']
  };
  var v = map[S.status] || map.ok;
  el.textContent = v[0];
  el.style.color = v[1];
  el.style.borderColor = v[1];
}

function persist(){
  E.ts = Date.now();
  E.dia = D.dia;
  try { localStorage.setItem(K_MIRROR, JSON.stringify(E)); } catch(e){}
  if(!api){ setStatus('local'); return; }
  clearTimeout(timer);
  setStatus('saving');
  timer = setTimeout(function(){
    var html = docWith(E);
    if(!html){ setStatus('err'); return; }
    api.publish(html).then(function(){ setStatus('ok'); }).catch(function(err){
      setStatus(err && err.code === 'conflict' ? 'conflict' : 'err');
    });
  }, 800);
}

if(window.claude && typeof window.claude.use === 'function'){
  window.claude.use('artifact').then(function(a){
    api = a || null;
    setStatus(api ? 'ok' : 'local');
    if(api && E.ts && E.ts > (readJson('estado',{}).ts||0)) persist();
  }).catch(function(){ setStatus('local'); });
} else { setStatus('local'); }

/* ---------- estado das tarefas ---------- */
function markOf(t){ return E.marks[slug(t)]||null; }
function parado(m){ return !!(m && (m.s==='andamento' || m.s==='esperando')); }
function stateOf(t){ var m=markOf(t); return m?m.s:'aberto'; }
function setMark(t,st,mot,quando){
  var k=slug(t);
  if(st==='aberto') delete E.marks[k];
  else E.marks[k]={s:st,m:mot||'',ate:quando||'',d:iso(new Date())};
  /* mandar para "em andamento" tira do foco e do radar, senao o item nao desce */
  if(st==='andamento' || st==='esperando'){ delete E.foco[k]; delete E.radar[k]; }
  S.pushing=null; S.anding=null; persist(); render();
}
function myList(){ return D.minhas.concat(E.extra); }

/* ---------- esperando alguem ---------- */
function espList(){
  return D.esperando.concat(E.espExtra.map(function(x){ x.__meu=true; return x; }));
}
function espOf(t){ return E.esp[slug(t)]||{}; }
function setEsp(t,obj){
  var k=slug(t);
  if(!obj) delete E.esp[k]; else E.esp[k]=obj;
  S.espando=null; persist(); render();
}
function espRow(x){
  var sl=slug(x.titulo), st=espOf(x.titulo), feito=!!st.feito, open=(S.open==='esp-'+sl);
  var prazoIgual=null;
  D.prazos.forEach(function(p){ if(slug(p.titulo)===sl) prazoIgual=p; });
  var head='<div class="crow'+(open?' open':'')+'">'+
    '<span class="cbox'+(feito?' feito':' and')+'" data-expand="esp-'+sl+'">'+(feito?'✓':'◐')+'</span>'+
    '<div class="cmain" data-expand="esp-'+sl+'">'+
      '<div class="ctitle'+(feito?' done':'')+'">'+esc(x.titulo)+(x.__meu?' <span class="mine">sua</span>':'')+'</div>'+
      '<div class="cbadges"><span class="cbadge green">'+(feito?'voltou':'esperando'+(x.quem?' · '+esc(x.quem):''))+'</span></div>'+
    '</div><span class="cchev'+(open?' open':'')+'" data-expand="esp-'+sl+'">\u203a</span></div>';
  if(!open) return '<div class="ci">'+head+'</div>';
  var det='<div class="cdetail">'+
    (st.m?'<div class="tmot">Sua anotação · '+esc(st.m)+'</div>':'')+
    (x.detalhe?'<div class="tsub">'+esc(x.detalhe)+'</div>':'')+
    (prazoIgual?'<div class="tmot">Também está em Prazos, vencendo '+esc(fmtBr(prazoIgual.vence))+'</div>':'')+
    '<div class="tmeta">'+
      '<button class="ghost" data-espnote="'+sl+'">'+(st.m?'mudar anotação':'anotar')+'</button>'+
      '<button class="ghost" data-espok="'+sl+'">'+(feito?'ainda estou esperando':'voltou, pode fechar')+'</button>'+
      (x.__meu?'<button class="ghost" data-espdel="'+esc(x.titulo)+'">apagar</button>':'')+
    '</div>'+
    (S.espando===sl?'<div class="inline"><input class="field" id="espfield" placeholder="Em que pé está? De quem você está esperando?" value="'+esc(st.m||'')+'">'+
      '<button class="gold" data-espsave="'+sl+'">Ok</button></div>':'')+
    '</div>';
  return '<div class="ci open">'+head+det+'</div>';
}

function paradaRow(t){
  var sl=slug(t.titulo), m=markOf(t.titulo)||{}, c=cat(t.categoria), extra=!!t.__extra, open=(S.open===sl);
  /* o circulo aqui e SO sinal de estado, nao botao. Concluir fica no detalhe, escrito. */
  var tags='<span class="cbadge green">em andamento</span>'+
    (t.critico?'<span class="cbadge red">'+esc(t.selo||'TRAVA UM PRAZO')+'</span>':'');
  var head='<div class="crow'+(open?' open':'')+'">'+
    '<span class="cbox and" data-expand="'+sl+'" title="em andamento">◐</span>'+
    '<div class="cmain" data-expand="'+sl+'">'+
      '<div class="ctitle"><span class="cdot" style="background:'+c[1]+'"></span>'+
      esc(t.titulo)+(extra?' <span class="mine">sua</span>':'')+'</div>'+
      '<div class="cbadges">'+tags+'</div>'+
    '</div><span class="cchev'+(open?' open':'')+'" data-expand="'+sl+'">\u203a</span></div>';
  if(!open) return '<div class="ci">'+head+'</div>';
  var det='<div class="cdetail">'+
    '<div class="tmot">'+esc(m.m||'não depende de você agora')+'</div>'+
    (t.detalhe?'<div class="tsub">'+esc(t.detalhe)+'</div>':'')+
    '<div class="tmeta"><div class="catline" style="margin-top:0"><span class="dot" style="background:'+c[1]+'"></span>'+
    '<span class="catlabel" style="color:'+c[1]+'">'+c[0]+'</span></div>'+
    '<button class="ghost" data-esp="'+sl+'">mudar anotação</button>'+
    '<button class="ghost" data-foco="'+sl+'">'+(E.foco[sl]===true?'tirar do foco':'pôr no foco')+'</button>'+
    '<button class="ghost" data-radar="'+sl+'">'+(E.radar[sl]===true?'tirar do radar':'pôr no radar')+'</button>'+
    '<button class="ghost" data-espoff="'+sl+'">voltar para as tarefas</button>'+
    '<button class="ghost" data-toggle="'+sl+'">concluir e tirar do dia</button>'+
    '</div>'+
    (S.esperandoT===sl?'<div class="inline"><input class="field" id="espTfield" placeholder="Em que pé está? Depende de quem?" value="'+esc(m.m||'')+'">'+
      '<button class="gold" data-esptsave="'+sl+'">Ok</button></div>':'')+
    '</div>';
  return '<div class="ci open">'+head+det+'</div>';
}

/* ---------- prazos ---------- */
function pzOf(t){ return E.prazos[slug(t)]||null; }
function setPrazo(t,obj){
  var k=slug(t);
  if(!obj) delete E.prazos[k]; else E.prazos[k]=obj;
  S.pushPrazo=null; S.tratPrazo=null; persist(); render();
}

function deadlines(incluirResolvidos){
  var out=[];
  D.prazos.forEach(function(d){
    var st=pzOf(d.titulo)||{};
    var resolvido = st.s==='resolvido';
    if(resolvido && !incluirResolvidos) return;
    var tratando = st.s==='tratando';
    var aud = !!d.aud || /^Audi[êe]ncia/i.test(d.titulo);
    var vence = st.vence || d.vence;
    var n=Math.round((parse(vence)-BD)/86400000), over=n<0, urg=n<=1;
    out.push({
      titulo:d.titulo, sub:d.detalhe, meta:d.processo, sort:n, resolvido:resolvido, fatal:!!d.fatal,
      conteudo: d.tipo==='conteudo',
      aud:aud, tratando:tratando, tratmot: st.ag||'',
      vence:vence, movido: !!st.vence, motivo: st.m||'', original:d.vence,
      days: over?Math.abs(n):(n===0?'hoje':n),
      unit: over?(Math.abs(n)===1?'dia atrás':'dias atrás'):(n===0?'vence':(n===1?'dia':'dias')),
      badge: tratando?('EM TRATAMENTO · '+(over?'VENCEU ':'VENCE ')+fmtBr(vence)):(over?'ATRASADO':(n===0?'VENCE HOJE':(n===1?'PRAZO · AMANHÃ':(aud?'AUDIÊNCIA EM '+n+' DIAS':'EM '+n+' DIAS')))),
      color: tratando?'#42506A':((urg||over)?'#9A3A31':'#A9853F'),
      tcolor: tratando?'#16140E':((urg||over)?'#9A3A31':'#16140E')
    });
  });
  out.sort(function(a,b){return a.sort-b.sort;});
  return out.map(function(d,i){ d.num=String(i+1).padStart(2,'0'); return d; });
}

/* ---------- cabecalho ---------- */
function header(){
  var dn=['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado'];
  var mo=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
  var s=dn[BD.getDay()];
  document.getElementById('topdate').textContent = s.charAt(0).toUpperCase()+s.slice(1)+' · '+BD.getDate()+' de '+mo[BD.getMonth()]+' de '+BD.getFullYear();
  var defs=[['hoje','Hoje'],['semana','Semana'],['prazos','Prazos'],['acomp','Assist.'],['notas','Notas']];
  document.getElementById('tabs').innerHTML = defs.map(function(t){
    return '<button class="tab'+(S.tab===t[0]?' on':'')+'" data-tab="'+t[0]+'">'+t[1]+'</button>';
  }).join('');
  paintStatus();
}

function evKey(e){ return 'ev-'+slug(e.data+'-'+e.titulo); }
function evFeito(e){ var x=E.evt[evKey(e)]; return !!(x && x.s==='feito'); }
function evOf(i){ return D.eventos.filter(function(e){return e.data===i;}).sort(function(a,b){return String(a.hora).localeCompare(String(b.hora));}); }

/* ---------- aba hoje ---------- */
function taskRow(t, amanha, ctx){
  var st=stateOf(t.titulo), m=markOf(t.titulo), c=cat(t.categoria), sl=slug(t.titulo);
  var extra=!!t.__extra;
  var box = st==='feito'?'<span class="box feito" data-toggle="'+sl+'">✓</span>'
    : st==='empurrado'?'<span class="box push" data-toggle="'+sl+'">→</span>'
    : parado(m)?'<span class="box and" data-toggle="'+sl+'">◐</span>'
    : '<span class="box" data-toggle="'+sl+'"></span>';
  var selo='';
  if(parado(m)) selo='<span class="badge" style="border-color:#2F6259;color:#2F6259">EM ANDAMENTO</span>';
  else if(t.prio===1) selo='<span class="badge" style="border-color:#9A3A31;color:#9A3A31">PRIORIDADE</span>';
  if(ctx==='critica') selo+='<span class="badge" style="border-color:#9A3A31;color:#9A3A31">'+esc(t.selo||'TRAVA UM PRAZO')+'</span>';
  return '<div class="trow"><div class="tinner">'+box+'<div style="flex:1">'+
    '<div class="ttitle'+(st==='feito'?' done':'')+'">'+esc(t.titulo)+(extra?' <span class="mine">sua</span>':'')+'</div>'+
    (t.detalhe?'<div class="tsub">'+esc(t.detalhe)+'</div>':'')+
    (st==='empurrado'?'<div class="tmot">Empurrada'+(m&&m.ate?' para '+esc(fmtBr(m.ate)):'')+' · '+esc((m&&m.m)||'sem motivo anotado')+'</div>':'')+
    (parado(m)?'<div class="tmot">Em andamento'+((m&&m.m)?' · '+esc(m.m):' · não depende de você agora')+'</div>':'')+
    '<div class="tmeta"><div class="catline" style="margin-top:0"><span class="dot" style="background:'+c[1]+'"></span>'+
    '<span class="catlabel" style="color:'+c[1]+'">'+c[0]+'</span></div>'+selo+
    '<button class="ghost" data-push="'+sl+'">'+(st==='empurrado'?'reabrir':'empurrar')+'</button>'+
    (parado(m)?'<button class="ghost" data-esp="'+sl+'">mudar anotação</button>'+
       '<button class="ghost" data-espoff="'+sl+'">trazer para as tarefas</button>'
      :'<button class="ghost" data-esp="'+sl+'">não depende de mim agora</button>')+
    '<button class="ghost" data-foco="'+sl+'">'+(E.foco[sl]===true?'tirar do foco':'pôr no foco')+'</button>'+
    '<button class="ghost" data-radar="'+sl+'">'+(E.radar[sl]===true?'tirar do radar':'pôr no radar')+'</button>'+
    (extra?'<button class="ghost" data-del="'+esc(t.titulo)+'">apagar</button>':'')+
    '</div>'+
    (S.pushing===sl?'<div class="inline"><input class="field" id="pushfield" placeholder="Por que ficou para depois?">'+
      '<input class="field date" type="date" id="pushdate" value="'+esc(iso(amanha))+'">'+
      '<button class="gold" data-pushsave="'+sl+'">Ok</button></div>':'')+
    (S.esperandoT===sl?'<div class="inline"><input class="field" id="espTfield" placeholder="Em que pé está? Depende de quem?">'+
      '<button class="gold" data-esptsave="'+sl+'">Ok</button></div>':'')+
    '</div></div></div>';
}

function taskRowC(t, amanha, ctx){
  var st=stateOf(t.titulo), m=markOf(t.titulo), c=cat(t.categoria), sl=slug(t.titulo);
  var extra=!!t.__extra, open=(S.open===sl);
  var mark = st==='feito'?'<span class="cbox feito" data-toggle="'+sl+'">✓</span>'
    : st==='empurrado'?'<span class="cbox push" data-toggle="'+sl+'">→</span>'
    : parado(m)?'<span class="cbox and" data-toggle="'+sl+'">◐</span>'
    : '<span class="cbox" data-toggle="'+sl+'"></span>';
  var tags='';
  if(ctx==='critica') tags+='<span class="cbadge red">'+esc(t.selo||'TRAVA UM PRAZO')+'</span>';
  if(ctx==='radar') tags+='<span class="cbadge">no radar</span>';
  if(parado(m)) tags+='<span class="cbadge green">andamento</span>';
  else if(t.prio===1) tags+='<span class="cbadge red">alta</span>';
  /* follow up mostra a data colada no nome, vermelha se passou, dourada se e hoje */
  var dtf='';
  if(t.tipo==='followup'){
    var dq=t.__espera||t.quando||'';
    if(dq){
      var nd=Math.round((parse(dq)-BD)/86400000);
      dtf='<span style="font:700 10.5px/1 var(--sans);letter-spacing:.06em;white-space:nowrap;margin-left:8px;color:'+
        (nd<0?'#9A3A31':(nd===0?'#A9853F':'#8B8879'))+'">'+fmtBr(dq)+'</span>';
    }
  }
  var head='<div class="crow'+(open?' open':'')+'">'+mark+
    '<div class="cmain" data-expand="'+sl+'">'+
      '<div class="ctitle'+(st==='feito'?' done':'')+'"><span class="cdot" style="background:'+c[1]+'"></span>'+
      esc(t.titulo)+dtf+(extra?' <span class="mine">sua</span>':'')+'</div>'+
      (tags?'<div class="cbadges">'+tags+'</div>':'')+
    '</div><span class="cchev'+(open?' open':'')+'" data-expand="'+sl+'">›</span></div>';
  if(!open) return '<div class="ci">'+head+'</div>';
  var det='<div class="cdetail">'+
    (t.detalhe?'<div class="tsub">'+esc(t.detalhe)+'</div>':'')+
    (st==='empurrado'?'<div class="tmot">Empurrada'+(m&&m.ate?' para '+esc(fmtBr(m.ate)):'')+' · '+esc((m&&m.m)||'sem motivo anotado')+'</div>':'')+
    (parado(m)?'<div class="tmot">Em andamento'+((m&&m.m)?' · '+esc(m.m):' · não depende de você agora')+'</div>':'')+
    '<div class="tmeta"><div class="catline" style="margin-top:0"><span class="dot" style="background:'+c[1]+'"></span>'+
    '<span class="catlabel" style="color:'+c[1]+'">'+c[0]+'</span></div>'+
    '<button class="ghost" data-push="'+sl+'">'+(st==='empurrado'?'reabrir':'empurrar')+'</button>'+
    (parado(m)?'<button class="ghost" data-esp="'+sl+'">mudar anotação</button>'+
       '<button class="ghost" data-espoff="'+sl+'">trazer para as tarefas</button>'
      :'<button class="ghost" data-esp="'+sl+'">não depende de mim agora</button>')+
    '<button class="ghost" data-foco="'+sl+'">'+(E.foco[sl]===true?'tirar do foco':'pôr no foco')+'</button>'+
    '<button class="ghost" data-radar="'+sl+'">'+(E.radar[sl]===true?'tirar do radar':'pôr no radar')+'</button>'+
    (extra?'<button class="ghost" data-del="'+esc(t.titulo)+'">apagar</button>':'')+
    '</div>'+
    (S.pushing===sl?'<div class="inline"><input class="field" id="pushfield" placeholder="Por que ficou para depois?">'+
      '<input class="field date" type="date" id="pushdate" value="'+esc(iso(amanha))+'">'+
      '<button class="gold" data-pushsave="'+sl+'">Ok</button></div>':'')+
    (S.esperandoT===sl?'<div class="inline"><input class="field" id="espTfield" placeholder="Em que pé está? Depende de quem?">'+
      '<button class="gold" data-esptsave="'+sl+'">Ok</button></div>':'')+
    '</div>';
  return '<div class="ci open">'+head+det+'</div>';
}

function linhaFora(lista, tipo){
  return lista.map(function(t){
    var sl=slug(t.titulo), m=markOf(t.titulo);
    var quando = t.__espera?fmtBr(t.__espera):'';
    var extra = tipo==='adiada' ? (m&&m.m?' · '+esc(m.m):'') : '';
    return '<div class="foraline"><span class="foradia">'+esc(quando)+'</span>'+
      '<span class="foratit">'+esc(t.titulo)+extra+'</span>'+
      (tipo==='adiada'?'<button class="ghost" data-push="'+sl+'">trazer p/ hoje</button>':'')+'</div>';
  }).join('');
}

function viewHoje(){
  var now=new Date(), today=iso(now), mn=now.getHours()*60+now.getMinutes();
  var evs=evOf(BASE), dl=deadlines(false), myAll=myList();
  var evsFeitos=evs.filter(function(e){return evFeito(e);});
  var evsAbertos=evs.filter(function(e){return !evFeito(e);});
  myAll.forEach(function(t,i){ t.__extra = i >= D.minhas.length; });
  var adiadas=[], agendadas=[], fupsDepois=[], andamento=[], fups=[], my=[], rotinas=[];
  myAll.forEach(function(t){
    var m=markOf(t.titulo);
    /* acompanhamento perpetuo dele: gaveta propria no fim, fora de tudo */
    if(t.tipo==='rotina'){ rotinas.push(t); return; }
    /* critica fica sempre em "Precisa de voce", mesmo parada ou empurrada */
    /* parado = em andamento / nao depende de voce agora: bloco unico.
       Vem ANTES do teste de critico, de proposito: ele quer poder jogar qualquer
       item do foco ou do radar para "Em andamento", inclusive os criticos. O selo
       TRAVA UM PRAZO viaja junto, entao o alarme nao se perde. */
    if(parado(m)){ andamento.push(t); return; }
    if(t.critico){ my.push(t); return; }
    var volta=(m && m.s==='empurrado' && m.ate)?m.ate:'';
    var quando=t.quando||'';
    var espera = volta>quando ? volta : quando;
    if(espera && espera>BASE){
      t.__espera=espera; t.__agendada=!volta;
      if(t.tipo==='followup') fupsDepois.push(t);
      else if(volta) adiadas.push(t);
      else agendadas.push(t);
      return;
    }
    if(t.tipo==='followup') fups.push(t); else my.push(t);
  });
  /* tarefa critica sobe para "Precisa de voce" e NAO se repete em "Minhas tarefas" */
  var criticas=my.filter(function(t){ return t.critico; });
  my=my.filter(function(t){ return !t.critico; });

  function porPrio(a,b){ return (a.prio||2)-(b.prio||2); }
  my=my.slice().sort(porPrio); fups=fups.slice().sort(porPrio);
  function porEspera(a,b){ return String(a.__espera).localeCompare(String(b.__espera)); }
  adiadas.sort(porEspera); agendadas.sort(porEspera); fupsDepois.sort(porEspera);
  function linhaDepois(lista){
    return '<div class="empty" style="padding-top:2px">'+lista.map(function(t){
      return esc(t.titulo)+' · '+esc(fmtBr(t.__espera));
    }).join('  ·  ')+'</div>';
  }

  var feitas=0, empurradas=[], abertas=0;
  var contaveis=criticas.concat(my);
  contaveis.forEach(function(t){ var st=stateOf(t.titulo); if(st==='feito')feitas++; else if(st==='empurrado')empurradas.push(t); else if(!parado(markOf(t.titulo)))abertas++; });
  var fupAbertos=fups.filter(function(t){return stateOf(t.titulo)!=='feito';}).length;
  var acompAbertos=D.acomp.filter(function(t){return stateOf(t.titulo)!=='feito';}).length;

  var next=evsAbertos.filter(function(e){return BASE!==today||toMin(e.hora)>=mn;})[0], nlabel='Próximo', ncount='';
  if(!next){
    var later=D.eventos.filter(function(e){return e.data>BASE && !evFeito(e);}).sort(function(a,b){return (a.data+a.hora).localeCompare(b.data+b.hora);});
    next=later[0]; if(next) nlabel='Próximo · '+fmtDay(next.data);
  }
  if(next && next.data===today){
    var diff=toMin(next.hora)-mn;
    ncount = diff<=0?'agora':(diff<60?'em '+diff+' min':'em '+Math.floor(diff/60)+'h'+(diff%60?' '+(diff%60)+'min':''));
  } else if(next){ ncount=fmtDay(next.data); }

  var carro=D.carro[BASE]||{texto:'',bruna:false};
  var pct=Math.round((feitas/Math.max(criticas.length+my.length,1))*100);
  var amanha=new Date(BD.getFullYear(),BD.getMonth(),BD.getDate()+1);
  var counts=[[abertas,'tarefas abertas',''],[fupAbertos,'follow ups',''],
    [acompAbertos,'a acompanhar',''],
    [dl.filter(function(d){return !d.tratando && !d.conteudo && (d.sort<=7 || (d.aud && d.sort<=30));}).length,'prazo','#D98C82']];

  var h='<div class="view"><div class="hero">'+
    '<div class="daytag">'+esc(dl.some(function(d){return d.sort<0 && !d.tratando && !d.conteudo;})?'ATENÇÃO':D.tag)+'</div>'+
    '<div class="counts">'+
    counts.map(function(c){return '<div><div class="cnum"'+(c[2]?' style="color:'+c[2]+'"':'')+'>'+c[0]+'</div><div class="clabel">'+c[1]+'</div></div>';}).join('')+
    '</div>'+
    '<div class="herofoot"><div class="chip">Carro · '+(carro.bruna?'Bruna hoje':'com você hoje')+'</div>'+
    '<div class="prog">Tarefas '+feitas+'/'+my.length+'</div></div>'+
    '<div class="track"><div class="fill" style="width:'+pct+'%"></div></div></div>';

  h+='<div class="block"><div class="shead"><h2>Agenda de hoje</h2></div>';
  if(!evsAbertos.length){
    var prox=D.eventos.filter(function(e){return e.data>BASE && !evFeito(e);}).sort(function(a,b){return (a.data+a.hora).localeCompare(b.data+b.hora);})[0];
    h+='<div class="empty">'+(evsFeitos.length?'Nada mais marcado para hoje, você já fez '+(evsFeitos.length===1?'o compromisso do dia':'os '+evsFeitos.length+' compromissos do dia')+'.':'Nada marcado para hoje.')+
      (prox?' Próximo compromisso: '+esc(prox.titulo)+' · '+esc(fmtDay(prox.data))+(prox.hora?' '+esc(prox.hora):''):'')+'</div>';
  }
  function linhaEvento(e, feito){
    var c=cat(e.categoria), past=(BASE===today&&toMin(e.hora)<mn);
    var esl=evKey(e), eopen=(S.open===esl);
    return '<div class="row"><div class="rtime"'+(past||feito?' style="color:var(--faint)"':'')+'>'+esc(e.hora||'—')+'</div><div>'+
      '<div class="rhead" data-expand="'+esl+'">'+
        '<div class="rtitle"'+(feito?' style="text-decoration:line-through;color:var(--faint)"':'')+'>'+esc(e.titulo)+'</div>'+
        '<span class="cchev'+(eopen?' open':'')+'">›</span></div>'+
      (eopen?(e.detalhe?'<div class="rsub">'+esc(e.detalhe)+'</div>':'')+
        '<div class="tmeta"><button class="ghost" data-evok="'+esl+'">'+(feito?'não fiz, devolver para o dia':'já fiz, pode sumir')+'</button></div>':'')+
      '<div class="catline"><span class="dot" style="background:'+c[1]+'"></span><span class="catlabel" style="color:'+c[1]+'">'+c[0]+'</span></div></div></div>';
  }
  evsAbertos.forEach(function(e){ h+=linhaEvento(e,false); });
  if(evsFeitos.length){
    h+='<button class="drawerhead" data-drawer="evf">'+(S.dEvF?'▾  Esconder '+(evsFeitos.length===1?'o compromisso já feito':'os '+evsFeitos.length+' já feitos'):'▸  '+(evsFeitos.length===1?'1 compromisso já feito':evsFeitos.length+' compromissos já feitos'))+'</button>';
    if(S.dEvF) evsFeitos.forEach(function(e){ h+=linhaEvento(e,true); });
  }
  h+='</div>';

  var pzTrat=dl.filter(function(d){return d.tratando;});
  var urg=dl.filter(function(d){return !d.tratando && !d.conteudo && (d.sort<=7 || (d.aud && d.sort<=30));});
  var conteudoDl=dl.filter(function(d){return !d.tratando && d.conteudo && d.sort<=7;});
  /* prazo que ele subiu para o foco sai dos outros blocos, para nao aparecer duas vezes */
  var focoPz=dl.filter(function(d){return E.foco['pz-'+slug(d.titulo)]===true;});
  var pzNoFoco={}; focoPz.forEach(function(d){ pzNoFoco[slug(d.titulo)]=1; });
  var pzTratTotal=pzTrat.length;
  pzTrat=pzTrat.filter(function(d){return !pzNoFoco[slug(d.titulo)];});
  urg=urg.filter(function(d){return !pzNoFoco[slug(d.titulo)];});
  criticas=criticas.filter(function(t){ return stateOf(t.titulo)!=='feito'; });
  /* FOCO DO DIA + resto recolhido.
     Se ELE marcou foco, a lista e dele e eu NAO acrescento nada, nem quando ele conclui tudo:
     concluir item do foco nao abre vaga. So completo ate 6 quando nao ha marcacao nenhuma dele. */
  /* O FOCO E SO DELE. Eu nunca acrescento nada, nem quando ele conclui tudo,
     nem quando a lista esta vazia. O que sobe aqui e so o que ele marcou com
     "por no foco", venha de onde vier: minhas tarefas, Precisa de voce,
     follow ups ou acompanhamentos meus. */
  /* o que esta em andamento tambem pode subir, se ELE mandar. Descer continua
     automatico: marcar "nao depende de mim agora" limpa o foco e o radar. */
  var andTotal=andamento.length;
  var focoPool=my.concat(criticas).concat(fups).concat(rotinas).concat(andamento);
  var focoList=focoPool.filter(function(t){return E.foco[slug(t.titulo)]===true;});
  var noFoco={};
  focoList.forEach(function(t){ noFoco[slug(t.titulo)]=1; });
  function foraDoFoco(t){ return !noFoco[slug(t.titulo)]; }
  criticas=criticas.filter(foraDoFoco);
  fups=fups.filter(foraDoFoco);
  rotinas=rotinas.filter(foraDoFoco);
  andamento=andamento.filter(foraDoFoco);
  /* RADAR DELE: tarefa que ele quer a vista sem ser foco do dia. Sobe para "No radar"
     sem selo de atraso e sai da lista de origem, para nao aparecer duas vezes. */
  var radarList=my.concat(fups).concat(rotinas).concat(andamento).filter(function(t){
    return E.radar[slug(t.titulo)]===true && focoList.indexOf(t)<0;
  });
  var noRadar={}; radarList.forEach(function(t){ noRadar[slug(t.titulo)]=1; });
  function foraDoRadar(t){ return !noRadar[slug(t.titulo)]; }
  fups=fups.filter(foraDoRadar);
  rotinas=rotinas.filter(foraDoRadar);
  andamento=andamento.filter(foraDoRadar);
  /* concluidas dele descem para o fim do bloco, sem sair dele */
  focoList=focoList.slice().sort(function(a,b){
    return (stateOf(a.titulo)==='feito'?1:0)-(stateOf(b.titulo)==='feito'?1:0);
  });
  var focoAbertas=focoList.filter(function(t){return stateOf(t.titulo)!=='feito';}).length;
  var restoList=my.filter(function(t){return focoList.indexOf(t)<0 && radarList.indexOf(t)<0;});

  h+='<div class="block foco"><div class="shead"><span class="tick"></span><h2>Foco do dia</h2></div>'+
    '<div class="empty" style="padding-bottom:4px">A única coisa. A lista é sua, eu não ponho nada aqui. Use o botão “pôr no foco” em qualquer tarefa, prazo ou follow up, de qualquer bloco da tela.</div>';
  if(!focoList.length && !focoPz.length) h+='<div class="empty">Foco vazio. Suba para cá o que você quer fazer hoje.</div>';
  focoPz.forEach(function(d){ h+=prazoRow(d,true); });
  focoList.forEach(function(t){ h+=taskRowC(t,amanha,t.critico?'critica':null); });
  if(focoList.length && !focoAbertas && !focoPz.length) h+='<div class="empty" style="padding-top:6px">Foco de hoje fechado. O que sobrou está nas outras tarefas, e eu não subo nada para cá sozinho.</div>';
  h+='<div class="addrow"><input class="addfield" id="newtask" placeholder="Nova tarefa e Enter"><button class="dark" id="addtask">Add</button></div>';
  if(restoList.length){
    h+='<button class="drawerhead" data-drawer="resto">'+(S.dResto?'▾  Esconder as outras '+restoList.length:'▸  Ver as outras '+restoList.length+' tarefas')+'</button>';
    if(S.dResto) restoList.forEach(function(t){ h+=taskRowC(t,amanha); });
  }

  /* o antigo "Precisa de voce" virou DOIS blocos: o que aperta agora e o que esta chegando */
  var urgAgora=urg.filter(function(d){return d.sort<=2;});
  var urgDepois=urg.filter(function(d){return d.sort>2;});
  if(urgAgora.length||criticas.length||radarList.length){
    h+='<div class="block needyou"><div class="shead"><span class="tick red"></span><h2>No radar</h2></div>'+
      '<div class="empty" style="padding-bottom:4px">Atrasado, vence hoje ou amanhã, as peças suas que travam um prazo e o que você subiu para cá.</div>';
    criticas.forEach(function(t){ h+=taskRowC(t,amanha,'critica'); });
    radarList.forEach(function(t){ h+=taskRowC(t,amanha,'radar'); });
    urgAgora.forEach(function(d){ h+=prazoRow(d,true); });
    h+='</div>';
  }
  if(urgDepois.length){
    h+='<div class="block"><div class="shead"><span class="tick"></span><h2>O que vem aí</h2></div>'+
      '<div class="empty" style="padding-bottom:4px">Prazos de até uma semana e audiências já marcadas, para você ver chegando.</div>';
    urgDepois.forEach(function(d){ h+=prazoRow(d,true); });
    h+='</div>';
  }

  h+='</div>';

  var fupAbertosL=fups.filter(function(t){return stateOf(t.titulo)!=='feito';});
  if(fups.length||fupsDepois.length){
    var rotuloFup=fupAbertosL.length+' follow up'+(fupAbertosL.length===1?'':'s')+' pendente'+(fupAbertosL.length===1?'':'s')+
      (fupsDepois.length?' · '+fupsDepois.length+' a caminho':'');
    h+='<div class="block"><button class="drawerhead big" data-drawer="fup">'+
      (S.dFup?'▾  ':'▸  ')+rotuloFup+'</button>';
    if(S.dFup){
      h+='<div class="empty" style="padding-bottom:4px">A data ao lado do nome é a do retorno. Vermelha já passou, dourada é hoje.</div>';
      fups.forEach(function(t){ h+=taskRowC(t,amanha,'fup'); });
      if(fupsDepois.length){
        h+='<div class="subhead">Ainda vão chegar</div>';
        fupsDepois.forEach(function(t){ h+=taskRowC(t,amanha,'fup'); });
      }
    }
    h+='</div>';
  }

  var esp=espList(), jaMostrado={};
  pzTrat.forEach(function(d){ jaMostrado[slug(d.titulo)]=1; });
  andamento.forEach(function(t){ jaMostrado[slug(t.titulo)]=1; });
  var espAbertos=esp.filter(function(x){return !espOf(x.titulo).feito && !jaMostrado[slug(x.titulo)];});
  var totalPar=pzTrat.length+andamento.length+espAbertos.length;
  h+='<div class="block"><div class="shead"><span class="tick"></span><h2>Em andamento</h2></div>'+
    '<div class="empty" style="padding-bottom:4px">Não pede nada de você agora. Está tudo correndo, só que na mão de outra pessoa. Não contam como tarefa aberta. Toque para abrir e ler sua anotação, e use "voltar para as tarefas" quando houver passo seu de novo.</div>';
  if(!totalPar) h+='<div class="empty">Nada parado no momento.</div>';
  if(andamento.length){
    h+='<div class="subhead" style="color:#2F6259">Saíram da sua mão</div>';
    andamento.forEach(function(t){ h+=paradaRow(t); });
  }
  if(pzTrat.length){
    h+='<div class="subhead" style="color:#42506A">Prazos que você está tratando</div>';
    pzTrat.forEach(function(d){ h+=prazoRow(d,true); });
  }
  if(espAbertos.length){
    h+='<div class="subhead" style="color:#8B8879">Esperando alguém</div>';
    espAbertos.forEach(function(x){ h+=espRow(x); });
  }
  var espFeitos=esp.filter(function(x){return espOf(x.titulo).feito;});
  if(espFeitos.length){
    h+='<div class="empty" style="padding-top:10px;padding-bottom:2px">Voltaram</div>';
    espFeitos.forEach(function(x){ h+=espRow(x); });
  }
  h+='<div class="addrow"><input class="addfield" id="newesp" placeholder="Novo assunto em andamento e Enter"><button class="dark" id="addesp">Add</button></div></div>';

  if(conteudoDl.length){
    h+='<div class="block"><div class="shead"><span class="tick"></span><h2>Conteúdo da semana</h2></div>'+
      '<div class="empty" style="padding-bottom:4px">Gravar, postar, foto, carrossel. Ficam fora do radar e fora da contagem de prazos — é rotina de marketing, não peça com prazo.</div>';
    conteudoDl.forEach(function(d){ h+=prazoRow(d,true); });
    h+='</div>';
  }

  /* GAVETA: fora do radar de hoje */
  var totalFora=adiadas.length+agendadas.length;
  if(totalFora){
    h+='<div class="block"><button class="drawerhead big" data-drawer="fora">'+
      (S.dFora?'▾  Fora do radar de hoje ('+totalFora+')':'▸  Fora do radar de hoje ('+totalFora+')')+'</button>';
    if(S.dFora){
      h+='<div class="empty" style="padding-bottom:4px">Empurradas e presas a uma data. Voltam sozinhas no dia. Os follow ups guardados ficam na gaveta de follow ups.</div>';
      if(adiadas.length){ h+='<div class="subhead">Voltam depois</div>'+linhaFora(adiadas,'adiada'); }
      if(agendadas.length){ h+='<div class="subhead">Presas a uma data</div>'+linhaFora(agendadas,'agendada'); }
    }
    h+='</div>';
  }

  /* GAVETA: acompanhamentos perpetuos dele */
  var rotAbertas=rotinas.filter(function(t){return stateOf(t.titulo)!=='feito';});
  if(rotAbertas.length){
    h+='<div class="block"><button class="drawerhead big" data-drawer="rot">'+
      (S.dRot?'▾  Acompanhamentos meus ('+rotAbertas.length+')':'▸  Acompanhamentos meus ('+rotAbertas.length+')')+'</button>';
    if(S.dRot){
      h+='<div class="empty" style="padding-bottom:4px">Frentes que você acompanha sem fim — não são tarefas para concluir nem são da assistente. Ficam aqui, fora da contagem do dia.</div>';
      rotAbertas.forEach(function(t){ h+=taskRowC(t,amanha); });
    }
    h+='</div>';
  }

  h+='<div class="card"><div class="shead" style="margin-bottom:12px"><span class="tick ink"></span><h2>Fechamento do dia</h2></div><div class="closing">'+
    '<div><div class="cbig" style="color:#A9853F">'+feitas+'</div><div class="csml">feitas</div></div>'+
    '<div><div class="cbig" style="color:#9A3A31">'+(empurradas.length+adiadas.length+fupsDepois.filter(function(t){return !t.__agendada;}).length)+'</div><div class="csml">empurradas</div></div>'+
    '<div><div class="cbig" style="color:#2F6259">'+andTotal+'</div><div class="csml">em andamento</div></div>'+
    '<div><div class="cbig" style="color:#42506A">'+pzTratTotal+'</div><div class="csml">esperando</div></div>'+
    '<div><div class="cbig" style="color:#16140E">'+abertas+'</div><div class="csml">abertas</div></div></div>';
  var todasEmpurradas=empurradas.concat(adiadas, fupsDepois.filter(function(t){return !t.__agendada;}));
  if(todasEmpurradas.length||andamento.length){
    h+='<div class="pushed"><h3>Eu leio isto amanhã de manhã</h3>'+
      todasEmpurradas.map(function(t){
        var m=markOf(t.titulo);
        return '<div class="pline">'+esc(t.titulo)+' <span style="color:#A9853F">· '+esc((m&&m.m)||'sem motivo anotado')+
          (m&&m.ate?' · para '+esc(fmtBr(m.ate)):'')+'</span></div>';
      }).join('')+
      andamento.map(function(t){
        var m=markOf(t.titulo);
        return '<div class="pline">'+esc(t.titulo)+' <span style="color:#2F6259">· em andamento'+((m&&m.m)?' · '+esc(m.m):'')+'</span></div>';
      }).join('')+
      ''+'</div>';
  }
  h+='</div></div>';
  return h;
}

function prazoRow(d,compacto){
  var sl=slug(d.titulo);
  var psl='pz-'+sl, pop=(S.open===psl||S.pushPrazo===sl||S.tratPrazo===sl);
  var h='<div class="nrow"><div class="nnum">'+d.num+'</div><div style="flex:1"><div class="ntl" data-expand="'+psl+'">'+
    '<span class="nt">'+esc(d.titulo)+'</span>'+
    '<span class="badge" style="border-color:'+d.color+';color:'+d.color+'">'+esc(d.badge)+'</span>'+
    (d.movido?'<span class="badge" style="border-color:#8B8879;color:#8B8879">VOCÊ MOVEU</span>':'')+
    '<span class="cchev'+(pop?' open':'')+'">\u203a</span></div>'+
    (pop?'<div class="ntx">'+esc(d.sub)+'</div>':'')+
    (pop&&d.motivo?'<div class="tmot">'+esc(d.motivo)+'</div>':'')+
    (pop?'<div class="tmeta">':'<div style="display:none">')+
      '<button class="ghost" data-pzok="'+sl+'">resolvido</button>'+
      '<button class="ghost" data-pzmove="'+sl+'">mudar data</button>'+
      '<button class="ghost" data-pztrat="'+sl+'">'+(d.tratando?'voltar a cobrar':'em tratamento')+'</button>'+
      '<button class="ghost" data-foco="pz-'+sl+'">'+(E.foco['pz-'+sl]===true?'tirar do foco':'pôr no foco')+'</button>'+
    '</div>'+
    (pop&&d.tratando&&d.tratmot?'<div class="tmot">Em tratamento · '+esc(d.tratmot)+'</div>':'')+
    (S.pushPrazo===sl?'<div class="inline"><input class="field" id="pzmot" placeholder="O que aconteceu?">'+
      '<input class="field date" type="date" id="pzdate" value="'+esc(d.vence)+'">'+
      '<button class="gold" data-pzsave="'+sl+'">Ok</button></div>':'')+
    (S.tratPrazo===sl?'<div class="inline"><input class="field" id="pztratmot" placeholder="Em que pé está? De quem você está em cima?">'+
      '<button class="gold" data-pztratsave="'+sl+'">Ok</button></div>':'')+
    '</div></div>';
  return h;
}

/* ---------- aba semana ---------- */
function viewSemana(){
  var mon=parse(BASE); mon.setDate(mon.getDate()-((mon.getDay()+6)%7));
  var h='<div class="view" style="margin-top:22px">';
  for(var i=0;i<7;i++){
    var d=new Date(mon); d.setDate(mon.getDate()+i);
    var i2=iso(d), evs=evOf(i2), c=D.carro[i2]||{texto:'',bruna:false};
    h+='<div class="wday"><div class="whead"><div class="wlabel" style="color:'+(i2===BASE?'#A9853F':'#16140E')+'">'+
      fmtDay(i2)+(i2===BASE?' · hoje':'')+'</div><div class="wcarro" style="color:'+(c.bruna?'#9A3A31':'#8B8879')+'">'+esc(c.texto)+'</div></div>';
    evs.forEach(function(e){
      var ct=cat(e.categoria);
      h+='<div class="wev"><div class="wtime">'+esc(e.hora)+'</div><div><div class="wt">'+esc(e.titulo)+'</div>'+
        '<div class="catline" style="margin-top:5px"><span class="dot" style="width:6px;height:6px;background:'+ct[1]+'"></span>'+
        '<span class="catlabel" style="font-size:9.5px;color:'+ct[1]+'">'+ct[0]+'</span></div></div></div>';
    });
    if(!evs.length) h+='<div class="free">Livre</div>';
    h+='</div>';
  }
  return h+'</div>';
}

/* ---------- aba prazos ---------- */
function viewPrazos(){
  var abertos=deadlines(false);
  var todos=deadlines(true);
  var resolvidos=todos.filter(function(d){return d.resolvido;});
  var h='<div class="view" style="margin-top:22px">';
  if(!abertos.length) h+='<div class="hint">Nenhum prazo em aberto.</div>';
  abertos.forEach(function(d){
    var sl=slug(d.titulo);
    h+='<div class="pcard"><div style="flex:1"><div class="pt">'+esc(d.titulo)+'</div>'+
      '<div class="psub">'+esc(d.sub)+'</div>'+
      (d.motivo?'<div class="tmot">'+esc(d.motivo)+'</div>':'')+
      '<div class="pmeta">'+esc(d.meta)+'</div>'+
      '<div class="pmeta">Vence '+esc(fmtBr(d.vence))+(d.movido?' · você mudou (a Astrea trazia '+esc(fmtBr(d.original))+')':'')+'</div>'+
      '<div class="tmeta">'+
        '<button class="ghost" data-pzok="'+sl+'">resolvido</button>'+
        '<button class="ghost" data-pzmove="'+sl+'">mudar data</button>'+
        '<button class="ghost" data-pztrat="'+sl+'">'+(d.tratando?'voltar a cobrar':'em tratamento')+'</button>'+
      '</div>'+
      (d.tratando&&d.tratmot?'<div class="tmot">Em tratamento · '+esc(d.tratmot)+'</div>':'')+
      (S.pushPrazo===sl?'<div class="inline"><input class="field" id="pzmot" placeholder="O que aconteceu?">'+
        '<input class="field date" type="date" id="pzdate" value="'+esc(d.vence)+'">'+
        '<button class="gold" data-pzsave="'+sl+'">Ok</button></div>':'')+
      (S.tratPrazo===sl?'<div class="inline"><input class="field" id="pztratmot" placeholder="Em que pé está? De quem você está em cima?">'+
        '<button class="gold" data-pztratsave="'+sl+'">Ok</button></div>':'')+
      '</div>'+
      '<div class="pdays"><div class="pnum" style="color:'+d.color+'">'+d.days+'</div><div class="punit">'+d.unit+'</div></div></div>';
  });
  if(resolvidos.length){
    h+='<div class="block"><div class="shead"><span class="tick ink"></span><h2>Resolvidos</h2></div>';
    resolvidos.forEach(function(d){
      h+='<div class="nitem"><div style="flex:1"><div class="ttitle done" style="font-size:13px">'+esc(d.titulo)+'</div>'+
        (d.motivo?'<div class="tsub">'+esc(d.motivo)+'</div>':'')+'</div>'+
        '<button class="ghost" data-pzundo="'+slug(d.titulo)+'">reabrir</button></div>';
    });
    h+='<div class="hint" style="margin-top:12px">Amanhã de manhã eu leio isto e tiro da lista.</div></div>';
  }
  return h+'</div>';
}

/* ---------- aba assistente ---------- */
function viewAcomp(){
  var h='<div class="view" style="margin-top:22px"><div class="hint" style="margin-bottom:6px">Delegado à assistente. Marque o que já voltou com resposta.</div>';
  D.acomp.forEach(function(t){
    var done=stateOf(t.titulo)==='feito', sl=slug(t.titulo);
    h+='<div class="nitem" style="align-items:flex-start"><span class="box sm'+(done?' feito':'')+'" data-toggle="'+sl+'">'+(done?'✓':'')+'</span>'+
      '<div style="flex:1"><div class="ttitle'+(done?' done':'')+'" style="font-size:12.5px">'+esc(t.titulo)+'</div>'+
      '<div class="tsub" style="font-size:11px">'+esc(t.detalhe)+'</div></div></div>';
  });
  return h+'</div>';
}

/* ---------- aba notas ---------- */
function viewNotas(){
  var today=iso(new Date()), groups=[];
  E.notes.forEach(function(n){
    var i2=iso(new Date(n.at)), g=null;
    groups.forEach(function(x){ if(x.iso===i2) g=x; });
    if(!g){ g={iso:i2,items:[]}; groups.push(g); }
    g.items.push(n);
  });
  var h='<div class="view" style="margin-top:22px"><div class="hint" style="margin-bottom:12px">Bloco de notas. Fica gravado na agenda, aparece em qualquer aparelho, e eu leio de manhã.</div>'+
    '<div class="notecard"><textarea class="notearea" id="notearea" rows="4" placeholder="Anote aqui. Cmd+Enter salva."></textarea>'+
    '<div class="notefoot"><div class="notecount">'+(E.notes.length===1?'1 nota guardada':E.notes.length+' notas guardadas')+
    '</div><button class="dark" id="savenote" style="padding:9px 18px">Salvar nota</button></div></div>';
  if(!groups.length) h+='<div class="hint" style="color:#B0AC9C;margin-top:22px">Nenhuma nota ainda.</div>';
  groups.forEach(function(g){
    h+='<div class="ngroup"><div class="ngday">'+fmtDay(g.iso)+(g.iso===today?' · hoje':'')+'</div>';
    g.items.forEach(function(n){
      var d=new Date(n.at), t=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
      h+='<div class="nitem"><div class="nitime">'+t+'</div><div class="nitext">'+esc(n.text)+'</div>'+
        '<button class="nidel" data-delnote="'+esc(n.id)+'">×</button></div>';
    });
    h+='</div>';
  });
  return h+'</div>';
}

function render(){
  header();
  var v=document.getElementById('view');
  v.innerHTML = S.tab==='hoje'?viewHoje():S.tab==='semana'?viewSemana():S.tab==='prazos'?viewPrazos():S.tab==='acomp'?viewAcomp():viewNotas();
  var pf=document.getElementById('pushfield')||document.getElementById('pzmot'); if(pf) pf.focus();
}

function titleFromSlug(sl){
  var all=myList().concat(D.acomp), found=null;
  all.forEach(function(t){ if(slug(t.titulo)===sl) found=t.titulo; });
  return found;
}
function prazoFromSlug(sl){
  var found=null;
  D.prazos.forEach(function(p){ if(slug(p.titulo)===sl) found=p; });
  return found;
}

document.addEventListener('click', function(ev){
  var el=ev.target.closest('[data-tab],[data-expand],[data-drawer],[data-toggle],[data-push],[data-pushsave],[data-and],[data-andsave],[data-del],[data-pzok],[data-pzmove],[data-pzsave],[data-pztrat],[data-pztratsave],[data-pzundo],[data-evok],[data-espok],[data-espnote],[data-espsave],[data-espdel],[data-esp],[data-esptsave],[data-espoff],[data-foco],[data-radar],[data-delnote],#addtask,#addesp,#savenote');
  if(!el) return;
  var t;
  if(el.dataset.tab){ S.tab=el.dataset.tab; render(); return; }
  if(el.dataset.expand){ S.open = (S.open===el.dataset.expand)?null:el.dataset.expand; S.pushing=null; S.anding=null; render(); return; }
  if(el.dataset.drawer){ if(el.dataset.drawer==='resto') S.dResto=!S.dResto; else if(el.dataset.drawer==='rot') S.dRot=!S.dRot; else if(el.dataset.drawer==='evf') S.dEvF=!S.dEvF; else if(el.dataset.drawer==='fup') S.dFup=!S.dFup; else S.dFora=!S.dFora; render(); return; }
  if(el.dataset.evok){
    var ek=el.dataset.evok;
    if(E.evt[ek] && E.evt[ek].s==='feito') delete E.evt[ek];
    else E.evt[ek]={s:'feito', d:iso(new Date())};
    S.open=null; persist(); render(); return;
  }
  if(el.dataset.toggle){
    t=titleFromSlug(el.dataset.toggle); if(!t) return;
    setMark(t, stateOf(t)==='feito'?'aberto':'feito'); return;
  }
  if(el.dataset.push){
    t=titleFromSlug(el.dataset.push); if(!t) return;
    if(stateOf(t)==='empurrado') setMark(t,'aberto');
    else { S.pushing=el.dataset.push; S.pushPrazo=null; render(); }
    return;
  }
  if(el.dataset.pushsave){
    t=titleFromSlug(el.dataset.pushsave); if(!t) return;
    var f=document.getElementById('pushfield'), dt=document.getElementById('pushdate');
    setMark(t,'empurrado', f?f.value.trim():'', dt?dt.value:''); return;
  }
  if(el.dataset.and){
    t=titleFromSlug(el.dataset.and); if(!t) return;
    if(stateOf(t)==='andamento') setMark(t,'aberto');
    else { S.anding=el.dataset.and; S.pushing=null; S.pushPrazo=null; render(); }
    return;
  }
  if(el.dataset.andsave){
    t=titleFromSlug(el.dataset.andsave); if(!t) return;
    var af=document.getElementById('andfield');
    setMark(t,'andamento', af?af.value.trim():'', ''); return;
  }
  if(el.dataset.esp){
    t=titleFromSlug(el.dataset.esp); if(!t) return;
    S.esperandoT=el.dataset.esp; S.pushing=null; S.anding=null; S.pushPrazo=null; render(); return;
  }
  if(el.dataset.esptsave){
    t=titleFromSlug(el.dataset.esptsave); if(!t) return;
    var ef=document.getElementById('espTfield');
    S.esperandoT=null;
    setMark(t,'andamento', ef?ef.value.trim():'', ''); return;
  }
  if(el.dataset.foco){
    var fk=el.dataset.foco;
    if(E.foco[fk]===true) E.foco[fk]=false; else E.foco[fk]=true;
    persist(); render(); return;
  }
  if(el.dataset.radar){
    var rk=el.dataset.radar;
    if(E.radar[rk]===true) E.radar[rk]=false; else E.radar[rk]=true;
    persist(); render(); return;
  }
  if(el.dataset.espoff){
    t=titleFromSlug(el.dataset.espoff); if(!t) return;
    setMark(t,'aberto'); return;
  }
  if(el.dataset.del){
    var alvo=el.dataset.del;
    E.extra=E.extra.filter(function(x){return x.titulo!==alvo;});
    delete E.marks[slug(alvo)];
    persist(); render(); return;
  }
  if(el.dataset.espok){
    var ek=el.dataset.espok, et=null;
    espList().forEach(function(x){ if(slug(x.titulo)===ek) et=x.titulo; });
    if(!et) return;
    var ec=espOf(et); ec.feito=!ec.feito; ec.d=iso(new Date()); setEsp(et,ec); return;
  }
  if(el.dataset.espnote){ S.espando=el.dataset.espnote; S.pushing=null; S.anding=null; render(); return; }
  if(el.dataset.espsave){
    var sk=el.dataset.espsave, stt=null;
    espList().forEach(function(x){ if(slug(x.titulo)===sk) stt=x.titulo; });
    if(!stt) return;
    var f2=document.getElementById('espfield'), sc=espOf(stt);
    sc.m=f2?f2.value.trim():''; sc.d=iso(new Date()); setEsp(stt,sc); return;
  }
  if(el.dataset.espdel){
    var al=el.dataset.espdel;
    E.espExtra=E.espExtra.filter(function(x){return x.titulo!==al;});
    delete E.esp[slug(al)]; persist(); render(); return;
  }
  if(el.id==='addesp'){
    var ni=document.getElementById('newesp'), v=ni?ni.value.trim():'';
    if(v){ E.espExtra.push({titulo:v}); persist(); render(); }
    return;
  }
  if(el.dataset.pzok){
    var p=prazoFromSlug(el.dataset.pzok); if(!p) return;
    var cur=pzOf(p.titulo)||{};
    cur.s='resolvido'; cur.d=iso(new Date());
    setPrazo(p.titulo,cur); return;
  }
  if(el.dataset.pzmove){ S.pushPrazo=el.dataset.pzmove; S.tratPrazo=null; S.pushing=null; render(); return; }
  if(el.dataset.pztrat){
    var pt=prazoFromSlug(el.dataset.pztrat); if(!pt) return;
    var ct=pzOf(pt.titulo)||{};
    if(ct.s==='tratando'){ delete ct.s; delete ct.ag; setPrazo(pt.titulo, Object.keys(ct).length?ct:null); return; }
    S.tratPrazo=el.dataset.pztrat; S.pushPrazo=null; render(); return;
  }
  if(el.dataset.pztratsave){
    var pt2=prazoFromSlug(el.dataset.pztratsave); if(!pt2) return;
    var ct2=pzOf(pt2.titulo)||{}, ftm=document.getElementById('pztratmot');
    ct2.s='tratando'; ct2.ag=ftm?ftm.value.trim():''; ct2.d=iso(new Date());
    delete E.foco['pz-'+slug(pt2.titulo)];
    setPrazo(pt2.titulo,ct2); return;
  }
  if(el.dataset.pzsave){
    var p2=prazoFromSlug(el.dataset.pzsave); if(!p2) return;
    var mot=document.getElementById('pzmot'), dd=document.getElementById('pzdate');
    var cur2=pzOf(p2.titulo)||{};
    if(dd && dd.value) cur2.vence=dd.value;
    if(mot) cur2.m=mot.value.trim();
    cur2.d=iso(new Date());
    setPrazo(p2.titulo,cur2); return;
  }
  if(el.dataset.pzundo){
    var p3=prazoFromSlug(el.dataset.pzundo); if(!p3) return;
    var cur3=pzOf(p3.titulo)||{};
    delete cur3.s;
    setPrazo(p3.titulo, Object.keys(cur3).length?cur3:null); return;
  }
  if(el.dataset.delnote){
    E.notes=E.notes.filter(function(n){return n.id!==el.dataset.delnote;});
    persist(); render(); return;
  }
  if(el.id==='addtask'){ addTask(); return; }
  if(el.id==='savenote'){ addNote(); return; }
});

document.addEventListener('keydown', function(ev){
  if(ev.target.id==='newtask' && ev.key==='Enter'){ addTask(); }
  else if((ev.target.id==='pushfield'||ev.target.id==='pushdate') && ev.key==='Enter'){
    var b=document.querySelector('[data-pushsave]'); if(b) b.click();
  }
  else if(ev.target.id==='espTfield' && ev.key==='Enter'){
    var ba=document.querySelector('[data-esptsave]'); if(ba) ba.click();
  }
  else if((ev.target.id==='pzmot'||ev.target.id==='pzdate') && ev.key==='Enter'){
    var b2=document.querySelector('[data-pzsave]'); if(b2) b2.click();
    var b5=document.querySelector('[data-pztratsave]'); if(b5) b5.click();
  }
  else if(ev.target.id==='espfield' && ev.key==='Enter'){
    var b4=document.querySelector('[data-espsave]'); if(b4) b4.click();
  }
  else if(ev.target.id==='newesp' && ev.key==='Enter'){
    var ba2=document.getElementById('addesp'); if(ba2) ba2.click();
  }
  else if(ev.target.id==='notearea' && ev.key==='Enter' && (ev.metaKey||ev.ctrlKey)){ addNote(); }
});

function addTask(){
  var f=document.getElementById('newtask'); if(!f) return;
  var v=f.value.trim(); if(!v) return;
  E.extra.push({titulo:v,detalhe:'',categoria:'geral',prio:2});
  persist(); render();
}

function addNote(){
  var f=document.getElementById('notearea'); if(!f) return;
  var v=f.value.trim(); if(!v) return;
  E.notes.unshift({id:'n'+Date.now()+'-'+E.notes.length,text:v,at:Date.now()});
  persist(); render();
}

render();
setInterval(function(){ if(S.tab==='hoje') render(); }, 60000);
})();
