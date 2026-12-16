import { datAmThanh, phatAm } from '../core/hoc/am-thanh';
import { taoPhaoGiay } from '../core/hoc/phao-giay';
import { preferences, study, flush, type Joy } from '../core/hoc/progress';
import { badgeTitles } from '../core/hoc/rules';
import { showToast } from '../core/ui';

export const mochi=`<svg class="mochi" viewBox="0 0 150 136" aria-hidden="true">
  <ellipse cx="74" cy="121" rx="54" ry="8" fill="#4e253c" opacity=".12"/>
  <path d="M67 45Q35 16 58 10Q78 7 75 44Q89 3 108 20Q112 39 73 45" fill="#43bb86" stroke="#175856" stroke-width="4"/>
  <path d="M17 94C7 60 41 31 72 31S133 53 133 91Q134 122 77 122T17 94" fill="#ffded5" stroke="#612e3e" stroke-width="4"/>
  <path d="M20 91C18 51 49 33 74 33Q122 34 126 80Q123 109 74 108T20 91" fill="#fff9ed"/>
  <g fill="#512837"><ellipse cx="51" cy="73" rx="5" ry="7"/><ellipse cx="96" cy="73" rx="5" ry="7"/></g>
  <path d="M64 80Q74 94 84 80" fill="none" stroke="#512837" stroke-width="4" stroke-linecap="round"/>
  <g fill="#ff9b94"><ellipse cx="38" cy="86" rx="9" ry="5"/><ellipse cx="108" cy="86" rx="9" ry="5"/></g>
  <path d="M124 30l4-12 4 12 11 4-11 4-4 12-4-12-11-4zM19 44l3-9 3 9 8 3-8 3-3 9-3-9-8-3z" fill="#ffbb31"/>
</svg>`;
export function popup(content:string) {
  const dialog=document.createElement('dialog');
  dialog.className='pg pop';
  dialog.innerHTML=content;
  document.body.append(dialog);
  dialog.onclick=e=>{if(e.target===dialog|| (e.target as Element).closest('[data-close]'))dialog.close();};
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  return dialog;
}
export const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
let confetti:ReturnType<typeof taoPhaoGiay>|undefined;
// Create the full-screen canvas on the first celebration, not at startup,
// so an idle app never keeps an extra composited layer.
function phao(){
  if(!confetti){
    const canvas=document.createElement('canvas');
    canvas.className='confetti';
    document.body.append(canvas);
    confetti=taoPhaoGiay(canvas);
  }
  return confetti;
}
export function celebrate(big=false){
  if(!reduced())phao().ban(big?'cap':'lon');
  phatAm(big?'fanfare':'hopAm');
}
export function initJoy(){
  window.addEventListener('pg-invalid',e=>showToast('Không đọc được tiến độ '+(e as CustomEvent).detail+'. Hãy nhập bản sao lưu.'));
  datAmThanh(!study().prefs.muted);
  window.addEventListener('pagehide',flush);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();});
  window.addEventListener('pg-full',()=>showToast('Chưa lưu được tiến độ. Hãy giải phóng dung lượng máy.'));
  window.addEventListener('pg-joy',event=>{
    const j=(event as CustomEvent<Joy>).detail;
    if(j.level||j.badges.length){
      popup(`<section>${mochi}<h2>${j.level?'Lên cấp '+j.level+'!':'Huy hiệu mới!'}</h2>
        ${j.badges.length?'<p>Mở khóa huy hiệu</p>':''}
        ${j.badges.map(id=>`<h3>${badgeTitles[id]}</h3>`).join('')}
        <button class="cta" data-close>Tuyệt quá!　+${j.xp} XP</button></section>`);
      celebrate(true);
    }else if(j.task||j.finish)celebrate();
    const toast=document.createElement('div');
    toast.className='xp-toast';
    toast.role='status';
    toast.textContent=(j.task===3?'Đủ 3 nhiệm vụ! ':j.task?'Xong một nhiệm vụ! ':'')+(j.xp?'+'+j.xp+' XP':'');
    document.querySelector('.xp-toast')?.remove();
    document.body.append(toast);
    setTimeout(()=>toast.remove(),3600);
  });
}
export function soundButton(button:HTMLButtonElement){
  function paint(){
    button.textContent=study().prefs.muted?'🔇':'🔊';
    button.title=study().prefs.muted?'Bật âm hiệu':'Tắt âm hiệu';
    button.setAttribute('aria-label',button.title);
  }
  paint();
  button.onclick=()=>{
    preferences({muted:!study().prefs.muted});
    datAmThanh(!study().prefs.muted);
    paint();
    phatAm('ting');
  };
}
