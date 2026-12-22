//! Rust serde types round-trip every valid schema example, and reject schema-invalid shapes.

use project_model::ProjectDocument;
use serde_json::Value;
use std::fs;
use std::path::PathBuf;

fn examples(sub: &str) -> Vec<(String, String)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/schema/examples")
        .join(sub);
    let mut out: Vec<_> = fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .map(|e| {
            (
                e.file_name().to_string_lossy().into_owned(),
                fs::read_to_string(e.path()).unwrap(),
            )
        })
        .collect();
    out.sort();
    assert!(!out.is_empty(), "no examples in {}", dir.display());
    out
}

/// Normalise numbers so 0 and 0.0 compare equal (JSON does not distinguish them).
fn normalise(v: Value) -> Value {
    match v {
        Value::Number(n) => n.as_f64().map(|f| serde_json::json!(f)).unwrap_or(Value::Number(n)),
        Value::Array(a) => Value::Array(a.into_iter().map(normalise).collect()),
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, normalise(v))).collect()),
        other => other,
    }
}

#[test]
fn valid_examples_round_trip_exactly() {
    for (name, text) in examples("valid") {
        let doc = ProjectDocument::from_json(&text).unwrap_or_else(|e| panic!("{name}: {e}"));
        let original: Value = serde_json::from_str(&text).unwrap();
        let back = serde_json::to_value(&doc).unwrap();
        assert_eq!(normalise(back), normalise(original), "{name} did not round-trip");
    }
}

/// Invalid examples whose defect is in the *shape* must be rejected by serde too.
/// (Integrity defects such as unknown ids are checked by validateDocument in TS, not here.)
#[test]
fn shape_invalid_examples_are_rejected() {
    // Defects serde cannot see without schema keywords (pattern, minimum, const values):
    // these are covered by the JSON Schema validator.
    let schema_only = [
        "bad-ulid.json",
        "negative-radius.json",
        "belt-negative-radius.json",
        "note-empty-text.json",
        "schema-version-2.json",
        "calibrated-without-calibration.json",
    ];
    for (name, text) in examples("invalid") {
        let case: Value = serde_json::from_str(&text).unwrap();
        if case["expect"] != "schema" || schema_only.contains(&name.as_str()) {
            continue;
        }
        let doc = serde_json::to_string(&case["document"]).unwrap();
        assert!(
            ProjectDocument::from_json(&doc).is_err(),
            "{name} should be rejected by serde"
        );
    }
}

/// Every object of a document refuses a field no type knows: none is dropped quietly.
#[test]
fn an_unknown_field_is_rejected_in_every_object() {
    fn objects(v: &Value, at: String, out: &mut Vec<String>) {
        match v {
            Value::Object(o) => {
                out.push(at.clone());
                for (k, v) in o {
                    objects(v, format!("{at}/{k}"), out);
                }
            }
            Value::Array(a) => {
                for (i, v) in a.iter().enumerate() {
                    objects(v, format!("{at}/{i}"), out);
                }
            }
            _ => {}
        }
    }
    for (name, text) in examples("valid") {
        let doc: Value = serde_json::from_str(&text).unwrap();
        let mut paths = Vec::new();
        objects(&doc, String::new(), &mut paths);
        for path in paths {
            let mut bad = doc.clone();
            bad.pointer_mut(&path).unwrap()["bogus"] = serde_json::json!(1);
            assert!(
                ProjectDocument::from_json(&bad.to_string()).is_err(),
                "{name}: unknown field at {path} was accepted"
            );
        }
    }
    // Where serde itself lets it through, the message says where it is.
    let (_, text) = &examples("valid")[0];
    let mut doc: Value = serde_json::from_str(text).unwrap();
    let mut joint = None;
    for (_, text) in examples("valid") {
        let v: Value = serde_json::from_str(&text).unwrap();
        joint = joint.or_else(|| {
            let mut all = v["model"]["joints"].as_array()?.iter();
            all.find(|j| j["kind"] == "revolute").cloned()
        });
    }
    let mut joint = joint.expect("an example with a revolute joint");
    joint["bogus"] = serde_json::json!(1);
    doc["model"]["joints"] = serde_json::json!([joint]);
    let err = ProjectDocument::from_json(&doc.to_string()).unwrap_err().to_string();
    assert!(err.contains("model.joints[0].bogus"), "{err}");
}
