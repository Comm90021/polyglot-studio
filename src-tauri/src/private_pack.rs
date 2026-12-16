//! Local, explicitly selected content. Progress is always stored separately.
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs, io::{Read, Write}, path::Path};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};

type ResultOf<T> = Result<T, Box<dyn std::error::Error>>;

fn permitted(name: &str) -> bool {
    if matches!(name, "content.sqlite" | "web/daily.json" | "web/grammar.json" | "web/book-kaiwa.pdf" |
        "web/book-n1.pdf" | "web/scripts-n1.pdf") { return true; }
    if let Some(stem) = name.strip_prefix("web/vocab/").and_then(|s| s.strip_suffix(".json")) {
        return name.len() <= 80 && !stem.is_empty()
            && stem.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-');
    }
    name.starts_with("audio/") && !name.contains("..") && name.len() <= 180
        && name.split('/').all(|part| !part.is_empty() && !part.starts_with('.')
            && !part.ends_with('.') && part.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c)))
        && [".mp3",".m4a",".wav",".png",".jpg",".webp"].iter().any(|ext| name.ends_with(ext))
}

fn extract(reader: impl Read, dest: &Path) -> ResultOf<usize> {
    let mut tar = tar::Archive::new(reader);
    let mut hashes = HashMap::<String,String>::new();
    let mut expected = None;
    let mut total: u64 = 0;
    let mut buf = vec![0; 128*1024];
    for entry in tar.entries()? {
        let mut entry = entry?;
        let name = String::from_utf8(entry.path_bytes().into_owned())?;
        if !entry.header().entry_type().is_file() || entry.size()>128*1024*1024 ||
            total + entry.size() > 3*1024*1024*1024 || hashes.len()>15000 || expected.is_some() {
            return Err("Gói vượt giới hạn hoặc sai cấu trúc.".into());
        }
        total += entry.size();
        if name == "checksums.json" && entry.size()<4*1024*1024 {
            expected = Some(serde_json::from_reader::<_,HashMap<String,String>>(entry)?);
            continue;
        }
        if !permitted(&name) {return Err("Tệp không thuộc gói tiếng Nhật.".into());}
        let path = dest.join(&name);
        fs::create_dir_all(path.parent().unwrap())?;
        let mut file=fs::OpenOptions::new().write(true).create_new(true).open(path)?;
        let mut hash=Sha256::new();
        loop {
            let n = entry.read(&mut buf)?;
            if n==0 { break; }
            hash.update(&buf[..n]);
            file.write_all(&buf[..n])?;
        }
        hashes.insert(name, format!("{:x}",hash.finalize()));
    }
    if expected.as_ref()!=Some(&hashes) || !hashes.contains_key("content.sqlite") ||
        !hashes.contains_key("web/daily.json") {
        return Err("Gói không đầy đủ hoặc dữ liệu bị hỏng.".into());
    }
    let index: serde_json::Value = serde_json::from_reader(fs::File::open(dest.join("web/daily.json"))?)?;
    for key in ["n1","kaiwa","talk"] {
        if index[key].as_array().map_or(true, |items| items.is_empty()) {return Err("Thiếu mục lục.".into());}
    }
    let db=rusqlite::Connection::open_with_flags(dest.join("content.sqlite"),rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let ok:String=db.query_row("PRAGMA quick_check",[],|r|r.get(0))?;
    if ok!="ok" {return Err("Lỗi cơ sở dữ liệu bài học.".into());}
    let mut query=db.prepare("SELECT 1 FROM exam_questions WHERE id=?1")?;
    for level in ["N1","N2"] {
        for skill in ["read","listen"] {
            let units=index["exams"][level][skill].as_array().ok_or("Thiếu bộ đề.")?;
            if units.is_empty(){return Err("Bộ đề trống.".into());}
            for unit in units {
                for q in unit["ids"].as_array().ok_or("Thiếu câu hỏi.")? {
                    if !query.exists([q.as_str().ok_or("Mã câu hỏi lỗi.")?])? {return Err("Mục lục không khớp bộ đề.".into());}
                }
            }
        }
    }
    Ok(hashes.len())
}

fn install(source: impl Read, root: &Path) -> ResultOf<usize> {
    fs::create_dir_all(root)?;
    let stage=root.join(format!("import-{:016x}",rand::random::<u64>()));
    fs::create_dir(&stage)?;
    let live=root.join("ja");
    let previous=root.join("ja-old");
    let result=(|| -> ResultOf<usize> {
        let count=extract(std::io::BufReader::new(source),&stage)?;
        if previous.exists() && live.exists() {fs::remove_dir_all(&previous)?;}
        if live.exists() {fs::rename(&live,&previous)?;}
        if let Err(err)=fs::rename(&stage,&live) {
            if previous.exists(){let _=fs::rename(&previous,&live);}
            return Err(err.into());
        }
        if previous.exists(){let _=fs::remove_dir_all(&previous);}
        Ok(count)
    })();
    if result.is_err(){let _=fs::remove_dir_all(stage);}
    result
}

#[tauri::command]
pub async fn import_private_pack(app: tauri::AppHandle) -> Result<usize,String> {
    let Some(path)=app.dialog().file().blocking_pick_file() else {return Ok(0);};
    let mut options=OpenOptions::new();
    options.read(true);
    let source=app.fs().open(path,options).map_err(|e| e.to_string())?;
    let root=app.path().app_data_dir().map_err(|e|e.to_string())?.join("private-library");
    install(source,&root).map_err(|e|e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_content_paths() {
        for s in ["web/vocab/index.json","web/vocab/egg-n1.json","audio/n1/2024-07/audio/mondai_1.mp3","web/daily.json","content.sqlite"]{assert!(permitted(s));}
        for s in ["web/vocab/.json","web/vocab/../a.json","web/vocab/A.json","../progress.sqlite","audio/../p.mp3","audio//a.png","audio/C:\\x.mp3","web/a.html","progress.sqlite"]{assert!(!permitted(s));}
    }
}


#[tauri::command]
pub async fn pick_progress_file(app: tauri::AppHandle) -> Result<Option<String>,String> {
    let Some(path)=app.dialog().file().blocking_pick_file() else {return Ok(None);};
    let mut options=OpenOptions::new();
    options.read(true);
    let file=app.fs().open(path,options).map_err(|e|e.to_string())?;
    let mut text=String::new();
    file.take(64*1024*1024+1).read_to_string(&mut text).map_err(|e|e.to_string())?;
    if text.len()>64*1024*1024 {return Err("File sao lưu quá lớn.".into());}
    Ok(Some(text))
}

#[tauri::command]
pub async fn save_progress_file(app: tauri::AppHandle, json: String) -> Result<bool,String> {
    let name=format!("Polyglot-{}.json",chrono::Local::now().format("%Y-%m-%d-%H%M%S"));
    let Some(path)=app.dialog().file().set_file_name(name).blocking_save_file() else {return Ok(false);};
    let mut options=OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut file=app.fs().open(path,options).map_err(|e|e.to_string())?;
    file.write_all(json.as_bytes()).map_err(|e|e.to_string())?;
    file.flush().map_err(|e|e.to_string())?;
    Ok(true)
}
