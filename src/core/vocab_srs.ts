import { localDay } from './daily.ts';

export const intervals = [1, 3, 7, 14, 30, 90];
export const WRONG = 1, HELPED = 2, SELF = 3, REPEAT = 4;
export type Card = [level:number, due:string, correct:number, wrong:number, flags:number, partId:string, last:number];
export type Cards = Record<string, Card>;

export function shiftDay(day:string, offset:number) {
  const date = new Date(day+'T12:00:00');
  date.setDate(date.getDate()+offset);
  return localDay(date);
}

export function grade(prev:Card|undefined, partId:string, correct:boolean, helped:boolean, now:number) {
  const day = localDay(new Date(now));
  const repeat = !!prev && localDay(new Date(prev[6])) === day;
  const old = prev?.[0] ?? 0;
  const level = !correct ? 0 : helped || repeat ? old : Math.min(old+1, intervals.length);
  const due = !correct || helped ? shiftDay(day,1) : repeat ? prev[1] : shiftDay(day,intervals[level-1]);
  // A correction never turns the original mistake into an independent success.
  const result = !correct ? WRONG : helped ? HELPED : SELF;
  const flags = repeat ? REPEAT | Math.min(prev[4]&3,result) : result;
  const card:Card = [level,due,(prev?.[2]??0)+Number(correct),(prev?.[3]??0)+Number(!correct),flags,partId,now];
  return {card,repeat};
}

export function dueCards(cards:Cards, day:string) {
  return Object.keys(cards).filter(id=>cards[id][1]<=day)
    .sort((a,b)=>cards[a][1].localeCompare(cards[b][1]) || cards[a][0]-cards[b][0]);
}
