import { localDay } from '../daily.ts';
import { shiftDay } from '../vocab_srs.ts';

export type Activity = Partial<Record<'fresh'|'review'|'due'|'self'|'helped'|'wrong'|'lessons'|'cups'|
  'grammar'|'exam'|'read'|'listen'|'talk'|'words'|'minutes'|'spin'|'hints'|'practice'|'practiceCorrect'|'practiceHelped'|'mockScore'|'oddScores'|'passed',number>>;
export type History = Record<string, Activity>;
export type Dates = Record<string,string>;

export function hash(text:string) {
  let h = 0x811c9dc5;
  for (let i=0;i<text.length;i++) h = Math.imul(h ^ text.charCodeAt(i),0x01000193) >>> 0;
  return h;
}
const groups:Record<string,[keyof Activity,number,string][]> = {
  hoc:[['lessons',1,'Học 1 bài từ mới'],['minutes',25,'Học 25 phút']],
  luyen:[['exam',10,'Làm 10 câu đề'],['due',15,'Ôn 15 từ đến hạn'],['self',5,'Tự làm đúng 5 câu']],
  them:[['grammar',5,'Ôn 5 thẻ ngữ pháp'],['read',1,'Xong 1 bài đọc'],['listen',1,'Xong 1 bài nghe']]
};
export function missions(day:string, a:Activity={}) {
  return Object.entries(groups).map(([group,list])=>{
    const [key,target,label] = list[hash(day+'|'+group)%list.length];
    const count = a[key] || 0;
    return {key,label,target,count,done:count>=target};
  });
}

// Translation of Denken's sources. Fresh/review/exam counts measure volume,
// their graded answers already carry XP. Grammar replaces self-check cards.
export function dayXP(day:string,a:Activity={},badges=0) {
  const {self=0,helped=0,wrong=0,lessons=0,cups=0,grammar=0,minutes=0,read=0,listen=0,talk=0,words=0,
    practice=0,practiceCorrect=0,practiceHelped=0,mockScore=0,oddScores=0,passed=0}=a;
  return self*10 + helped*6 + wrong*4 + (lessons+cups)*60 + grammar*5 + Math.min(minutes,240)
    + Math.min(read+listen+talk+words,10)*2 + practice*3 + practiceCorrect*9 + practiceHelped*4
    + (mockScore+oddScores)/2 + passed*40 + badges*30 + (missions(day,a).every(m=>m.done) ? 40 : 0);
}
// Store raw totals. Each odd integer contributes one extra half when each
// section is rounded individually, as in Denken's sum(round(score / 2)).
export function mockActivity(scores:(number|null)[],passed=false):Activity {
  const values=scores.map(n=>n??0);
  return {mockScore:values.reduce((a,b)=>a+b,0),oddScores:values.filter(n=>n%2===1).length,passed:Number(passed)};
}
export function levelXP(total:number) {
  let level=1, rest=Math.max(0,Math.floor(total)), needed=120;
  while(rest>=needed) {rest-=needed;level++;needed+=40;}
  return {total,level,rest,needed};
}
export function streak(days:Record<string,number>,today:string,goal:number) {
  const met = Object.keys(days).filter(k=>days[k]>=Math.max(1,goal)&&k<=today).sort();
  let longest=0,current=0,previous='';
  for(const d of met) {
    current=previous===shiftDay(d,-1)?current+1:1;
    longest=Math.max(longest,current);
    previous=d;
  }
  if(previous!==today && previous!==shiftDay(today,-1))current=0;
  return {current,longest,atRisk:current>0&&previous!==today};
}
export function overview(history:History,badges:Dates,today:string,goal:number) {
  const days:Record<string,number>={};
  for(const [d,a] of Object.entries(history)) days[d]=dayXP(d,a);
  for(const d of Object.values(badges)) days[d]=(days[d]||0)+30;
  return {...levelXP(Object.values(days).reduce((s,v)=>s+v,0)), ...streak(days,today,goal),
    today:days[today]||0, tasks:missions(today,history[today])};
}
export function nextJLPT(today:string) {
  const date=new Date(today+'T00:00:00');
  for(const month of [6,11,18]) {
    const d=new Date(date.getFullYear(),month,1);
    d.setDate(1+(7-d.getDay())%7);
    if(d>=date)return {date:localDay(d),days:Math.round((+d-+date)/86400000)};
  }
  throw Error('Ngày không hợp lệ');
}
export const badgeTitles:Dates={
  start:'🌱 Khởi hành',goal:'🎯 Đúng hẹn',unit:'🏆 Trọn chủ điểm',clear:'🧹 Ôn hết thẻ đến hạn',
  ...Object.fromEntries([100,500,1000,5000].map(n=>['words'+n,'📚 '+n+' từ'])),
  ...Object.fromEntries([3,7,30,100].map(n=>['streak'+n,'🔥 '+n+' ngày liền'])),
  ...Object.fromEntries([1,2,3,4,5].map(n=>['egg-N'+n,'🌸 Hoàn thành N'+n])),
  ...Object.fromEntries([200,800].map(n=>['long'+n,'🎓 Nhớ lâu '+n+' từ'])),
};
export function earned(view:ReturnType<typeof overview>,goal:number,count:number,long:number,clear:boolean,unit:boolean,part?:string) {
  return Object.keys(badgeTitles).filter(id=>{
    if(id==='start')return count>0;
    if(id==='goal')return view.today>=goal;
    if(id==='unit')return unit;
    if(id==='clear')return count>=20&&clear;
    if(id.startsWith('egg-'))return id===part;
    const n=Number(id.match(/\d+/)?.[0]);
    return id.startsWith('words')?count>=n:id.startsWith('long')?long>=n:view.longest>=n;
  });
}
