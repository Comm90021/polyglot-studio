use crate::models::{ExamBlueprint, HighlightRules, PackManifest, PackSummary, SourceEntry};
use std::fs;
use std::path::{Path, PathBuf};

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

    for (id, manifest, blueprint, rules, sources, seed) in builtins {
        let dir = target_packs_dir.join(id);
        if dir.join("manifest.json").is_file() {
            continue;
        }
        if fs::create_dir_all(&dir).is_ok() {
            let _ = fs::write(dir.join("manifest.json"), manifest);
            let _ = fs::write(dir.join("exam_blueprint.json"), blueprint);
            let _ = fs::write(dir.join("highlight_rules.json"), rules);
            let _ = fs::write(dir.join("sources.json"), sources);
            let _ = fs::write(dir.join("sample_seed.json"), seed);
        }
    }
}

pub fn resolve_packs_root(resource_dir: Option<&Path>, app_data_dir: &Path) -> PathBuf {
    let cwd_packs = PathBuf::from("packs");
    if cwd_packs.is_dir() {
        return cwd_packs;
    }
    let parent_packs = PathBuf::from("../packs");
    if parent_packs.is_dir() {
        return parent_packs;
    }
    if let Some(res) = resource_dir {
        let res_packs = res.join("packs");
        if res_packs.is_dir() {
            return res_packs;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join("packs");
            if bundled.is_dir() {
                return bundled;
            }
            let res_bundled = dir.join("resources").join("packs");
            if res_bundled.is_dir() {
                return res_bundled;
            }
        }
    }
    let writable_packs = app_data_dir.join("packs");
    ensure_builtin_packs_seeded(&writable_packs);
    writable_packs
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
