use crate::models::{ExamBlueprint, HighlightRules, PackManifest, PackSummary, SourceEntry};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::path::BaseDirectory;
use tauri::Manager;
use tauri_plugin_fs::FsExt;

#[derive(Debug, Clone)]
pub struct LoadedPack {
    pub dir: PathBuf,
    pub summary: PackSummary,
}

/// Ensures built-in starter packs (`ja`, `en`) exist in a writable `packs` dir (crucial on Android
/// where APK assets aren't directly browsable via `std::fs::read_dir`).
pub fn ensure_builtin_packs_seeded(target_packs_dir: &Path) {
    let builtins: &[(&str, &str, &str, &str, &str, &str)] = &[
        (
            "ja",
            include_str!("../../packs/ja/manifest.json"),
            include_str!("../../packs/ja/exam_blueprint.json"),
            include_str!("../../packs/ja/highlight_rules.json"),
            include_str!("../../packs/ja/sources.json"),
            include_str!("../../packs/ja/sample_seed.json"),
        ),
        (
            "en",
            include_str!("../../packs/en/manifest.json"),
            include_str!("../../packs/en/exam_blueprint.json"),
            include_str!("../../packs/en/highlight_rules.json"),
            include_str!("../../packs/en/sources.json"),
            include_str!("../../packs/en/sample_seed.json"),
        ),
    ];

    let stamp = env!("CARGO_PKG_VERSION");
    for (id, manifest, blueprint, rules, sources, seed) in builtins {
        let dir = target_packs_dir.join(id);
        let stamp_file = dir.join("pack.version");
        let up_to_date = dir.join("manifest.json").is_file()
            && fs::read_to_string(&stamp_file)
                .map(|s| s.trim() == stamp)
                .unwrap_or(false);
        if up_to_date {
            continue;
        }
        if fs::create_dir_all(&dir).is_ok() {
            let _ = fs::write(dir.join("manifest.json"), manifest);
            let _ = fs::write(dir.join("exam_blueprint.json"), blueprint);
            let _ = fs::write(dir.join("highlight_rules.json"), rules);
            let _ = fs::write(dir.join("sources.json"), sources);
            let _ = fs::write(dir.join("sample_seed.json"), seed);
            let _ = fs::write(&stamp_file, stamp);
        }
    }
}

pub fn resolve_packs_root(resource_dir: Option<&Path>, app_data_dir: &Path) -> PathBuf {
    let cwd_packs = PathBuf::from("packs");
    if cwd_packs.join("ja").join("manifest.json").is_file() {
        return cwd_packs;
    }
    let parent_packs = PathBuf::from("../packs");
    if parent_packs.join("ja").join("manifest.json").is_file() {
        return parent_packs;
    }
    if let Some(res) = resource_dir {
        let res_packs = res.join("packs");
        if res_packs.join("ja").join("manifest.json").is_file() {
            return res_packs;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join("packs");
            if bundled.join("ja").join("manifest.json").is_file() {
                return bundled;
            }
            let res_bundled = dir.join("resources").join("packs");
            if res_bundled.join("ja").join("manifest.json").is_file() {
                return res_bundled;
            }
        }
    }
    let writable_packs = app_data_dir.join("packs");
    ensure_builtin_packs_seeded(&writable_packs);
    writable_packs
}

/// On Android (or any bundle where `content.sqlite` is packed inside `BaseDirectory::Resource`
/// rather than a directly readable folder), extract `packs/<id>/content.sqlite` into the writable
/// `packs_root` so `rusqlite` can open it as a real OS file.
pub fn extract_bundled_content_dbs(app: &tauri::AppHandle, packs_root: &Path, data_dir: &Path) {
    let stamp = env!("CARGO_PKG_VERSION");
    let is_writable_root = packs_root.starts_with(data_dir);
    for id in ["ja", "en"] {
        let pack_dir = packs_root.join(id);
        let target_db = pack_dir.join("content.sqlite");
        if target_db.is_file() && !is_writable_root {
            continue;
        }
        let stamp_file = pack_dir.join("content.version");
        let already_current = target_db.is_file()
            && fs::read_to_string(&stamp_file)
                .map(|s| s.trim() == stamp)
                .unwrap_or(false);
        if already_current {
            continue;
        }
        let rel = format!("packs/{}/content.sqlite", id);
        if let Ok(res_path) = app.path().resolve(&rel, BaseDirectory::Resource) {
            if let Ok(bytes) = app.fs().read(&res_path) {
                if !bytes.is_empty() && fs::create_dir_all(&pack_dir).is_ok() {
                    let pending = pack_dir.join("content.new.sqlite");
                    if fs::write(&pending, &bytes).is_ok() && fs::rename(&pending, &target_db).is_ok() {
                        let _ = fs::write(&stamp_file, stamp);
                    }
                }
            }
        }
    }
}

fn read_json_or_default<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
    serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON in {}: {}", path.display(), e))
}

pub fn discover_packs(packs_root: &Path) -> Result<Vec<LoadedPack>, String> {
    if !packs_root.is_dir() {
        return Ok(Vec::new());
    }

    let mut packs = Vec::new();
    let entries = fs::read_dir(packs_root)
        .map_err(|e| format!("Failed to scan {}: {}", packs_root.display(), e))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().to_string();
        if dir_name.starts_with('_') {
            continue;
        }

        let manifest_path = path.join("manifest.json");
        if !manifest_path.is_file() {
            continue;
        }

        let manifest: PackManifest = read_json_or_default(&manifest_path)?;
        let blueprint_path = path.join("exam_blueprint.json");
        let blueprint: ExamBlueprint = if blueprint_path.is_file() {
            read_json_or_default(&blueprint_path)?
        } else {
            ExamBlueprint {
                pack_id: manifest.id.clone(),
                levels: Default::default(),
            }
        };

        let rules_path = path.join("highlight_rules.json");
        let highlight_rules: HighlightRules = if rules_path.is_file() {
            read_json_or_default(&rules_path)?
        } else {
            HighlightRules {
                pack_id: manifest.id.clone(),
                groups: Vec::new(),
            }
        };

        let sources_path = path.join("sources.json");
        let sources: Vec<SourceEntry> = if sources_path.is_file() {
            read_json_or_default(&sources_path)?
        } else {
            Vec::new()
        };

        let has_content_db = path.join("content.sqlite").is_file();

        packs.push(LoadedPack {
            dir: path,
            summary: PackSummary {
                manifest,
                blueprint,
                highlight_rules,
                sources,
                has_content_db,
            },
        });
    }

    packs.sort_by(|a, b| {
        let a_ja = a.summary.manifest.id == "ja";
        let b_ja = b.summary.manifest.id == "ja";
        b_ja.cmp(&a_ja)
            .then_with(|| a.summary.manifest.id.cmp(&b.summary.manifest.id))
    });

    Ok(packs)
}
