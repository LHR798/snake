/* 贪吃蛇大作战 · Cloudflare Pages 版后端（Advanced Mode）
   把这个文件放在 Pages 项目输出目录的根，和 index.html 同级。
   它不是单独的 Worker 项目：Pages 会用 env.ASSETS 把静态请求交回页面，
   /api/* 才由本文件处理。全程浏览器部署，不用命令行、不用 Durable Object。

   需要在 Pages 项目 Settings → Functions → KV 命名空间绑定 里加一条：
     变量名 BOARD  →  任意 KV namespace
   排行榜整个数组存成 KV 里的一个键 'list'。 */

var TOP_N = 50;             // 榜内最多留 50 人
var MAX_NICK = 12;
var MAX_SCORE = 100000;
var THROTTLE_MS = 3000;     // 同一份成绩的最短重复提交间隔

function clamp(v,a,b){ return v<a?a:(v>b?b:v); }
function clean(s){
  s=String(s==null?'':s).replace(/[\x00-\x1f\x7f<>"'&]/g,'').replace(/\s+/g,' ').replace(/^\s+|\s+$/g,'');
  return s.slice(0,MAX_NICK);
}
function j(o,code,extra){
  var h={'content-type':'application/json; charset=utf-8'};
  if(extra) for(var k in extra) h[k]=extra[k];
  return new Response(JSON.stringify(o),{status:code||200,headers:h});
}
function cors(h,origin,allow){
  /* 同源请求不带 Origin 或带本站 Origin；ALLOW_ORIGIN 只用于跨源调试 */
  var ok=!origin||allow==='*'||allow.split(',').map(function(x){return x.replace(/\s/g,'');}).indexOf(origin)>=0;
  h['access-control-allow-origin']=ok?(origin||'*'):'null';
  h['access-control-allow-methods']='GET, POST, OPTIONS';
  h['access-control-allow-headers']='Content-Type';
  h['access-control-max-age']='86400';
  h['vary']='Origin';
  return ok;
}

export default {
  async fetch(request, env){
    var u=new URL(request.url);
    var origin=request.headers.get('Origin')||'';
    var allow=String(env.ALLOW_ORIGIN||'*');
    var ch={};
    var ok=cors(ch,origin,allow);
    if(request.method==='OPTIONS') return new Response(null,{status:ok?204:403,headers:ch});
    if(!ok) return j({ok:0,err:'origin not allowed'},403,ch);

    /* 静态资源交回 Pages，_worker.js 必须显式转发 */
    if(u.pathname.indexOf('/api/')!==0) return env.ASSETS.fetch(request);

    if(u.pathname==='/api/health')
      return j({ok:1,service:'snake-io-board',mode:'pages'},200,ch);

    if(!env.BOARD)
      return j({ok:0,err:'KV 绑定缺失：请在 Pages 项目 Settings → Functions 里绑定变量名 BOARD'},500,ch);

    if(u.pathname==='/api/board' && request.method==='GET'){
      var lim=clamp(parseInt(u.searchParams.get('limit'),10)||20,1,TOP_N);
      var arr=await env.BOARD.get('list',{type:'json'})||[];
      return j({ok:1,list:arr.slice(0,lim),ts:Date.now()},200,
               Object.assign({},ch,{'cache-control':'public, max-age=15'}));
    }

    if(u.pathname==='/api/score' && request.method==='POST'){
      var text;
      try{ text=await request.text(); }catch(e){ return j({ok:0,err:'bad body'},400,ch); }
      if(text.length>1024) return j({ok:0,err:'payload too large'},413,ch);
      var d;
      try{ d=JSON.parse(text); }catch(e){ return j({ok:0,err:'bad json'},400,ch); }
      var name=clean(d.name);
      var score=Math.floor(Number(d.score));
      var kills=clamp(Math.floor(Number(d.kills)||0),0,9999);
      var time=clamp(Math.floor(Number(d.time)||0),0,86400);
      if(!name) return j({ok:0,err:'昵称不能为空'},400,ch);
      if(!isFinite(score)||score<0||score>MAX_SCORE) return j({ok:0,err:'成绩无效'},400,ch);

      var list=await env.BOARD.get('list',{type:'json'})||[];
      var map={},i,r;
      for(i=0;i<list.length;i++){
        r=list[i];
        if(r&&r.n) map[String(r.n).toLowerCase()]=r;
      }
      var key=name.toLowerCase(), now=Date.now(), prev=map[key];
      /* 节流写进榜单记录里，跨实例也生效 */
      if(prev && prev.s===score && prev.k===kills && now-prev.ts<THROTTLE_MS)
        return j({ok:0,err:'提交太频繁，稍后再试'},429,ch);

      var rec=prev;
      if(!prev||score>prev.s){
        rec={n:name,s:score,k:kills,t:time,ts:now};
        map[key]=rec;
      }
      var out=[];
      for(var k in map) if(map.hasOwnProperty(k)) out.push(map[k]);
      out.sort(function(a,b){ return (b.s-a.s)||(a.ts-b.ts); });
      out=out.slice(0,TOP_N);
      await env.BOARD.put('list',JSON.stringify(out));
      var rank=0;
      for(i=0;i<out.length;i++) if(out[i]===rec){ rank=i+1; break; }
      return j({ok:1,rank:rank,list:out.slice(0,20)},200,
               Object.assign({},ch,{'cache-control':'no-store'}));
    }

    return j({ok:0,err:'not found'},404,ch);
  }
};
