(()=>{const R={};const add=(k,v,n)=>{R[k]=R[k]||{};R[k][v]=(R[k][v]||0)+n};
const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let t,tiny=[];const seen=new Set();
while(t=w.nextNode()){const s=t.textContent.trim();if(!s)continue;const el=t.parentElement;if(!el)continue;
const r=el.getBoundingClientRect();if(r.width===0||r.height===0)continue;const cs=getComputedStyle(el);
if(cs.visibility==='hidden'||cs.display==='none')continue;if(el.closest('svg,script,style,noscript'))continue;
const n=s.length;const fs=parseFloat(cs.fontSize);add('size',fs+'px',n);add('family',cs.fontFamily.split(',')[0].replace(/"/g,'').trim(),n);
add('weight',cs.fontWeight,n);add('lh',(cs.lineHeight==='normal'?'normal':(parseFloat(cs.lineHeight)/fs).toFixed(2)),n);
add('ls',cs.letterSpacing,n);add('color',cs.color,n);add('combo',fs+'/'+cs.fontWeight+'/'+cs.fontFamily.split(',')[0].replace(/"/g,'').trim().replace('Noto ','').replace(' JP',''),n);
if(fs<12&&!seen.has(el)){seen.add(el);tiny.push(fs+'px:'+s.slice(0,20))}}
const fonts=[...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family).filter((v,i,a)=>a.indexOf(v)===i);
return JSON.stringify({url:location.pathname,w:innerWidth,R,tiny:tiny.slice(0,8),fonts})})()
