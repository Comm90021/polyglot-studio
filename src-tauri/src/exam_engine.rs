use crate::models::{LevelBlueprint, PassPrediction, SectionPrediction};
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct EvidencePoint {
    pub section_key: String,
    pub correct: i32,
    pub total: i32,
    pub days_ago: f64,
    pub is_mock: bool,
}

const SIMS: usize = 4000;
const MIN_MEASURED: f64 = 8.0;
const MOCK_WEIGHT: f64 = 1.0;
const ATTEMPT_WEIGHT: f64 = 0.35;
const MOCK_HALF_LIFE: f64 = 30.0;
const ATTEMPT_HALF_LIFE: f64 = 14.0;

fn decay(days_ago: f64, half_life: f64) -> f64 {
    0.5_f64.powf(days_ago.max(0.0) / half_life)
}

fn gamma(rng: &mut StdRng, shape: f64) -> f64 {
    if shape < 1.0 {
        return gamma(rng, shape + 1.0) * rng.gen::<f64>().max(1e-12).powf(1.0 / shape);
    }
    let d = shape - 1.0 / 3.0;
    let c = 1.0 / (9.0 * d).sqrt();
    loop {
        let (x, v) = loop {
            let u1: f64 = rng.gen::<f64>().max(1e-12);
            let u2: f64 = rng.gen::<f64>();
            let z = (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos();
            let v = 1.0 + c * z;
            if v > 0.0 {
                break (z, v * v * v);
            }
        };
        let u = 1.0 - rng.gen::<f64>();
        if u.ln() < 0.5 * x * x + d - d * v + d * v.ln() {
            return d * v;
        }
    }
}

fn beta(rng: &mut StdRng, a: f64, b: f64) -> f64 {
    let x = gamma(rng, a);
    let y = gamma(rng, b);
    x / (x + y)
}

/// Generalized Monte Carlo Beta-Binomial pass predictor driven purely by `LevelBlueprint`.
/// Works identically for JLPT N2/N1, IELTS, TOEIC, HSK, TOPIK, etc.
pub fn predict_pass(blueprint: &LevelBlueprint, evidence: &[EvidencePoint]) -> PassPrediction {
    let mut rng = StdRng::seed_from_u64(20261201);
    let mut ab_map: HashMap<String, (f64, f64, f64)> = HashMap::new();

    for sec in &blueprint.sections {
        ab_map.insert(sec.key.clone(), (1.0, 1.0, 0.0));
    }

    for ev in evidence {
        let target_key = blueprint
            .sections
            .iter()
            .find(|s| s.key == ev.section_key || s.source_keys.contains(&ev.section_key))
            .map(|s| s.key.clone());

        if let Some(key) = target_key {
            let w = if ev.is_mock {
                MOCK_WEIGHT * decay(ev.days_ago, MOCK_HALF_LIFE)
            } else {
                ATTEMPT_WEIGHT * decay(ev.days_ago, ATTEMPT_HALF_LIFE)
            };
            let entry = ab_map.entry(key).or_insert((1.0, 1.0, 0.0));
            entry.0 += w * ev.correct as f64;
            entry.1 += w * (ev.total - ev.correct) as f64;
            entry.2 += w * ev.total as f64;
        }
    }

    let mut sections_out = Vec::new();
    let mut missing = Vec::new();

    for sec in &blueprint.sections {
        let &(a, b, eff) = ab_map.get(&sec.key).unwrap_or(&(1.0, 1.0, 0.0));
        let measured = eff >= MIN_MEASURED;
        if !measured {
            missing.push(sec.key.clone());
        }
        let acc = a / (a + b);
        let mut ps: Vec<f64> = (0..300).map(|_| beta(&mut rng, a, b)).collect();
        ps.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
        let max_s = sec.max_score as f64;
        sections_out.push(SectionPrediction {
            key: sec.key.clone(),
            label: if sec.label_vi.is_empty() {
                sec.label.clone()
            } else {
                sec.label_vi.clone()
            },
            accuracy: acc,
            expected_score: (max_s * acc).round() as i32,
            low_score: max_s * ps[30],
            high_score: max_s * ps[270],
            effective_n: eff,
            measured,
        });
    }

    let probability = if missing.is_empty() && !blueprint.sections.is_empty() {
        let mut pass_count = 0usize;
        for _ in 0..SIMS {
            let mut total = 0;
            let mut all_above_floor = true;
            for sec in &blueprint.sections {
                let &(a, b, _) = ab_map.get(&sec.key).unwrap();
                let p = beta(&mut rng, a, b);
                let n = sec.default_question_count.max(1);
                let mut correct = 0usize;
                for _ in 0..n {
                    if rng.gen::<f64>() < p {
                        correct += 1;
                    }
                }
                let scaled = ((sec.max_score as f64) * (correct as f64) / (n as f64)).round() as i32;
                if scaled < sec.floor {
                    all_above_floor = false;
                }
                total += scaled;
            }
            if all_above_floor && total >= blueprint.pass_mark {
                pass_count += 1;
            }
        }
        Some(pass_count as f64 / SIMS as f64)
    } else {
        None
    };

    let eff_total: f64 = sections_out.iter().map(|s| s.effective_n).sum();
    let confidence = if eff_total < 40.0 {
        "ít dữ liệu"
    } else if eff_total < 150.0 {
        "vừa"
    } else {
        "khá"
    }
    .to_string();

    let weakest = sections_out
        .iter()
        .filter(|s| s.measured)
        .min_by_key(|s| s.expected_score)
        .map(|s| s.key.clone())
        .unwrap_or_default();

    PassPrediction {
        probability,
        sections: sections_out,
        missing,
        confidence,
        weakest,
        pass_mark: blueprint.pass_mark,
        max_score: blueprint.max_score,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::SectionBlueprint;

    #[test]
    fn predicts_pass_when_all_sections_measured() {
        let bp = LevelBlueprint {
            label: "JLPT N2".into(),
            pass_mark: 90,
            max_score: 180,
            section_floor: 19,
            sections: vec![
                SectionBlueprint {
                    key: "lang".into(),
                    label: "言語知識".into(),
                    label_vi: "Từ vựng & Ngữ pháp".into(),
                    max_score: 60,
                    floor: 19,
                    default_question_count: 54,
                    duration_sec: 3600,
                    source_keys: vec!["moji".into(), "bunpou".into()],
                },
                SectionBlueprint {
                    key: "read".into(),
                    label: "読解".into(),
                    label_vi: "Đọc hiểu".into(),
                    max_score: 60,
                    floor: 19,
                    default_question_count: 22,
                    duration_sec: 2700,
                    source_keys: vec!["dokkai".into()],
                },
            ],
        };
        let ev = vec![
            EvidencePoint { section_key: "moji".into(), correct: 18, total: 20, days_ago: 1.0, is_mock: true },
            EvidencePoint { section_key: "read".into(), correct: 15, total: 20, days_ago: 1.0, is_mock: true },
        ];
        let pred = predict_pass(&bp, &ev);
        assert!(pred.missing.is_empty());
        assert!(pred.probability.unwrap() > 0.5);
    }
}
