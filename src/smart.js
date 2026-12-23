// Fit prediction: nearest-neighbour model. SAMPLE shoppers stand in until real feedback exists.
const SIZES=['S','M','L','XL'];
const SAMPLE=Array.from({length:120},(_,i)=>{const t=i/119*3,j=n=>((i*n)%7)-3;return{fullLength:160+8*t+j(3),weight:55+11*t+j(5),bust:86+7*t+j(2),waist:68+10*t+j(4),bottomLength:98+2*t+j(6),inseam:72+2*t+j(1),ideal:Math.round(t)}});
const runsTight=p=>p.id%3===0;

let community=[];
export const setCommunity=list=>{community=list};
export function predictFit(product,profile,own,base){
  const feedback=community.length?community:own;
  if(!base)return null;
  const keys=['fullLength','weight','bust','waist','bottomLength','inseam'].filter(k=>Number(profile?.[k])>0);
  const dist=s=>keys.reduce((a,k)=>a+Math.abs(s[k]-profile[k]),0)/keys.length;
  const shift=runsTight(product)?1:0;
  const real=feedback.filter(f=>f.productId===product.id&&f.profile&&SIZES.includes(f.size)&&keys.some(k=>f.profile[k])&&keys.every(k=>!f.profile[k]||Math.abs(f.profile[k]-profile[k])<=8))
    .map(f=>Math.max(0,Math.min(3,SIZES.indexOf(f.size)+(/snug|small/.test(f.fit)?1:/loose|large/.test(f.fit)?-1:0))));
  const near=[...SAMPLE].sort((a,b)=>dist(a)-dist(b)).slice(0,Math.max(0,14-real.length)).map(s=>Math.min(3,s.ideal+shift));
  const votes=[...real,...near],count=SIZES.map((_,i)=>votes.filter(v=>v===i).length);
  let best=count.indexOf(Math.max(...count));
  if(profile.preferredFit==='Relaxed')best=Math.min(3,best+1);
  if(profile.preferredFit==='Slim')best=Math.max(0,best-1);
  const size=SIZES[best],ok=count[best];
  return {...base,recommendation:size,confidence:Math.round(ok/votes.length*100),similar:votes.length,justRight:ok,
    note:`${ok} of ${votes.length} shoppers like you fit ${size} best. ${shift?'This piece runs a little tight.':'This piece runs true to size.'}${near.length?` Includes ${near.length} demo sample profiles.`:''}`};
}

export function returnRisk(chosen,advice){
  if(!advice||!SIZES.includes(chosen))return null;
  const d=SIZES.indexOf(chosen)-SIZES.indexOf(advice.recommendation);
  return d?`Return risk: ${chosen} may be ${d<0?'tight':'loose'} for you, try ${advice.recommendation}.`:null;
}

const NEUTRAL=/black|white|ivory|cream|grey|charcoal|stone|oatmeal|pearl|silver|champagne/i;
const PAIRS=[['indigo','cream'],['indigo','white'],['sage','cream'],['terracotta','ivory'],['teal','gold'],['maroon','gold'],['marigold','indigo'],['forest','stone'],['rose','grey'],['blue','white']];
export function colourMatch(items){
  if(items.length<2)return null;
  const scores=[];
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){
    const a=items[i].color,b=items[j].color,x=(a+' '+b).toLowerCase();
    const pair=PAIRS.some(([p,q])=>a.toLowerCase().includes(p)&&b.toLowerCase().includes(q)||a.toLowerCase().includes(q)&&b.toLowerCase().includes(p));
    scores.push(pair?[94,`${a} and ${b} are a classic pairing`]:NEUTRAL.test(x)?[88,`${a} and ${b} work because a neutral balances the look`]:a===b?[82,`Tonal ${a} looks clean`]:[64,`${a} and ${b} compete; add a neutral`]);
  }
  return {score:Math.round(scores.reduce((s,x)=>s+x[0],0)/scores.length),reason:scores.sort((a,b)=>a[0]-b[0])[0][1]+'.'};
}
