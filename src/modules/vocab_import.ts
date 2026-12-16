import { importBundle } from '../core/vocab_decks';
import { showToast } from '../core/ui';

export const importCard=`<section class="pg import-vocab card">
  <h2>Thêm bộ từ vựng tiếng Nhật</h2>
  <p>Chọn tệp <b>.vocab.json.gz</b> hoặc <b>.json</b> trên máy để mở lộ trình học ngoại tuyến.</p>
  <label class="cta">Nhập gói từ vựng<input hidden type="file" accept=".gz,.json,application/gzip,application/x-gzip,application/json,application/octet-stream"></label>
  <p role="status"></p></section>`;
export function bindImport(root:HTMLElement,done?:()=>void){
  const input=root.querySelector<HTMLInputElement>('.import-vocab input');
  if(!input)return;
  input.onchange=async()=>{
    const file=input.files?.[0];
    if(!file)return;
    input.disabled=true;
    const status=root.querySelector<HTMLElement>('.import-vocab [role=status]')!;
    status.textContent='Đang kiểm tra và lưu gói…';
    try{
      const count=await importBundle(file);
      status.textContent='Đã nhập '+count.toLocaleString('vi-VN')+' lượt từ.';
      showToast(status.textContent);
      if(root.isConnected)done?.();
    }catch{status.textContent='Không thể nhập. Hãy kiểm tra tệp từ vựng và dung lượng máy.';}
    finally{input.disabled=false;input.value='';}
  };
}
