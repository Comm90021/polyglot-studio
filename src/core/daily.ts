export type Level = 'N1' | 'N2';
export type Track = 'read' | 'listen' | 'talk' | 'words';
export type Minutes = 10 | 30 | 60;
export const tracks: Track[] = ['read', 'listen', 'talk', 'words'];
export const budgets: Record<Minutes, number[]> = {10:[5,2,2,1],30:[15,8,5,2],60:[28,17,10,5]};

export interface Unit { paper: string; group: number; no: string; ids: string[]; size?: number; seconds?: number }
export interface BookItem {
  id: string; title: string; chapter: string; page: number; body: string; solution: string;
}
export interface Reading extends BookItem { prompt: string; choices: string[]; answer: number; extra: string }
export interface Word { tu: string; doc: string; nghia: string }
export interface Dialogue {
  id: string; title: string; body: string;
  lines: { nguoi: string; ja: string; kana: string; vi: string; file: string }[];
  replies: { tinh_huong: string; loi_doi_phuong: string; goi_y: string; goi_y_vi: string }[];
  words: Word[];
}
export interface DailyData {
  n1: Reading[]; kaiwa: BookItem[]; talk: Dialogue[];
  exams: Record<Level, { read: Unit[]; listen: Unit[] }>; scripts: Record<string, number>;
}
export interface Answer {
  pick: number; correct: boolean; unsure: boolean; helped: boolean; ms: number; fixed?: boolean; reason?: string;
}
export interface Work {
  done?: boolean; answers?: Record<string, Answer>; helped?: boolean; ms?: number;
  spot?: number; marks?: number[]; line?: number; saved?: string[];
  role?: string; result?: string; speed?: number; evidence?: number[]; heard?: boolean;
}
export interface Journal {
  day: string; n: number; minutes: Minutes; tasks: Record<string, Work>;
  active?: Track; wordList?: Word[]; selected?: Partial<Record<Track,string>>;
}
export interface Lesson {
  id: string; title: string; info: string; kind: Track;
  unit?: Unit; book?: Reading; scene?: BookItem; dialogue?: Dialogue; article?: string;
}
export function localDay(d = new Date()) {
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
}
const topics = [
  ['Giờ mở cửa và hạn mượn sách', '2024-07', '65', '2024-12', 4, '2', '02.03', '35'],
  ['Tìm điều mà それ nhắc đến', '04.01', '', '2024-07', 4, '', '02.04', '03'],
  ['Góp ý cho đề tài nghiên cứu', 'N1-034', '', '2025-12', 4, '2', '37', '37'],
  ['Phân biệt ý kiến của tác giả', '18.02', '', '2017-07', 4, '', '12.01', '39'],
  ['Hai góc nhìn về cách ghi chép', '2023-07', '60', '2024-07', 1, '', '18.05', '26'],
  ['Ý nghĩa của đối thoại', '2023-07', '48', '2025-12', 4, '7', '07.06', '19'],
  ['Đọc điều kiện đăng ký lớp học', '2023-07', '65', '2023-07', 4, '', '17.07', '34'],
] as const;
export function unitTitle(unit: Unit) {
  const [lv,y,m] = unit.paper.split('-');
  return lv.toUpperCase()+' · '+m+'/'+y+' · 問題 '+unit.group+(unit.ids.length === 1 ? ' · Câu '+unit.no : ' · '+unit.ids.length+' câu');
}
export function bookLesson(item: Reading): Lesson {
  return {kind:'read', id:'n1/'+item.id, title:item.title, info:'Sách N1 · '+item.id+' · Trang '+item.page, book:item};
}
export function sceneLesson(item: BookItem): Lesson {
  return {kind:'talk', id:'scene/'+item.id, title:item.title, info:'Kaiwa · '+item.id+' · Trang '+item.page, scene:item};
}
export function dialogueLesson(item: Dialogue): Lesson {
  return {kind:'talk',id:'talk/'+item.id, title:item.title, info:'Hội thoại '+item.id+' · '+item.lines.length+' lượt',dialogue:item};
}
export function examLesson(unit: Unit, kind: 'read'|'listen', title?: string): Lesson {
  const names = ['','Nắm bắt nhiệm vụ','Tìm chi tiết chính','Hiểu ý chính','Phản xạ tức thì','Tổng hợp thông tin'];
  return {kind,id:kind+'/'+unit.ids[0],title:title || (kind==='listen'?names[unit.group]:'Đọc hiểu đề '+unit.paper.slice(0,2).toUpperCase()),info:unitTitle(unit),unit};
}
export function plan(data:DailyData, level:Level, n:number, minutes:Minutes): Lesson[] {
  const first = level==='N1' && n<7;
  const [label, source, no, date, group, q, scene, audio] = topics[n%7];
  const core = data.exams[level];
  const quick = minutes===10;
  const pick = <T>(pool:T[],i=n)=>pool[i%pool.length];
  let read: Lesson;
  const short = core.read.filter(u=>u.ids.length===1 && (u.size||0)<=410);
  if(minutes===60) {
    read=examLesson(pick(core.read.filter(u=>(u.size||0)>=1100)),'read','Đọc sâu và đối chiếu lập luận');
  } else if(quick && !(first && n===5)) {
    read=examLesson(pick(short),'read','Đọc nhanh một đoạn ngắn');
  } else if(first) {
    if(no) read=examLesson(core.read.find(u=>u.paper==='n1-'+source&&u.no===no)!,'read',label);
    else if(source.startsWith('N1-')) read={id:'article/'+source,article:source,title:label,kind:'read',info:'Bài luyện '+source+' · 3 câu'};
    else read=bookLesson(data.n1.find(t=>t.id===source)!);
  } else if(level==='N1' && n%2===1) {
    read=bookLesson(pick(data.n1,Math.floor((n-7)/2)));
  } else {
    const pool=core.read.filter(u=>(u.size||0)<=1200);
    read=examLesson(pick(pool,level==='N1'?Math.floor(n/2):n),'read');
  }
  const shortAudio = data.exams.N2.listen.filter(u=>u.group===4 && (u.seconds||0)<=45);
  let listen: Unit;
  if(minutes===60)listen=pick(core.listen.filter(u=>u.group===2||u.group===3));
  else if(first && (!quick || q)) {
    const lv = q ? 'N2' : 'N1';
    listen=data.exams[lv].listen.find(u=>u.paper===lv.toLowerCase()+'-'+date+'-listen' && u.group===group && (!q||u.no===q))!;
  } else if(quick) listen=pick(shortAudio);
  else {
    const pool = core.listen.filter(u=>level==='N2'||u.group===4||u.group===5);
    listen=pick(pool,n);
  }
  const talk = first && scene.length===2 ? dialogueLesson(data.talk.find(t=>t.id===scene)!)
    : first ? sceneLesson(data.kaiwa.find(t=>t.id===scene)!)
    : n%3===2 ? dialogueLesson(pick(data.talk,Math.floor(n/3))) : sceneLesson(pick(data.kaiwa,Math.floor(n*2/3)));
  const linked=first?data.talk.find(t=>t.id===audio)!:talk.dialogue||pick(data.talk);
  const hearing=examLesson(listen,'listen',minutes!==60&&first&&q?(['Dời giờ cuộc họp','','Nhờ xem bản đề xuất','','','Kịp hạn nộp luận văn',''][n]):undefined);
  return [read,hearing,talk,{kind:'words',id:'words/'+n,title:'Từ trong ngữ cảnh',info:'Thẻ ôn tập · Hội thoại '+linked.id,dialogue:linked}];
}
export function needsPractice(w:Work) {
  return w.result==='Cần tập lại'||!!w.marks?.length||
    Object.values(w.answers||{}).some(a=>!a.correct||a.unsure||a.helped);
}

export function tally(tasks:Work[]) {
  const all=tasks.flatMap(t=>Object.values(t.answers||{}));
  return {total:all.length, first:all.filter(a=>a.correct&&!a.helped&&!a.unsure).length,
    fixed:all.filter(a=>a.fixed).length, assisted:all.filter(a=>a.helped||a.unsure).length};
}
export function record(work:Work, key:string, pick:number, answer:number, unsure:boolean, elapsed:number) {
  const answers=work.answers??={};
  const original=answers[key];
  if(original) {
    if(!original.correct && pick===answer) original.fixed=true;
  } else answers[key]={pick, correct:pick===answer, unsure, helped:!!work.helped, ms:Math.round(elapsed)};
}


// Same-day imports keep both sets of exercises. Importing the same snapshot twice
// must not count an attempt twice or clear a finished activity.
export function mergeJournals(local:Journal, incoming:Journal):Journal {
  if(local.day!==incoming.day)throw Error('Ngày học không trùng khớp');
  const combined:Journal={...incoming,...local,
    selected:{...incoming.selected,...local.selected},tasks:{...incoming.tasks,...local.tasks}};
  for(const [id,remote] of Object.entries(incoming.tasks)){
    const here=local.tasks[id];
    if(!here)continue;
    const [older,newer]=(remote.ms||0)>(here.ms||0)?[here,remote]:[remote,here];
    const answers={...remote.answers,...here.answers};
    for(const [key,a] of Object.entries(answers)){
      const other=remote.answers?.[key];
      if(other && !a.correct && (other.correct||other.fixed))answers[key]={...a,fixed:true};
    }
    combined.tasks[id]={...older,...newer,answers,done:!!(here.done||remote.done),
      heard:!!(here.heard||remote.heard),helped:!!(here.helped||remote.helped),
      saved:[...new Set([...(here.saved||[]),...(remote.saved||[])])],
      evidence:[...new Set([...(here.evidence||[]),...(remote.evidence||[])])],
      marks:[...new Set([...(here.marks||[]),...(remote.marks||[])])].sort((a,b)=>a-b)};
  }
  return combined;
}
