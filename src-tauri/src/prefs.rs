//! UI preferences persisted as JSON (plan §6.6).
//!
//! On disk: `%APPDATA%\DeskDiveDesktop\prefs.json` on Windows
//! (`<config-dir>/DeskDiveDesktop/prefs.json` elsewhere), wrapped as
//! `{ "version": 1, "prefs": { ... } }`. Writes are atomic (temp file in
//! the same directory + rename). Secret-looking keys are stripped before
//! saving — API keys and tokens belong to the engine, never to UI prefs.

use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

pub const PREFS_VERSION: u64 = 1;
/// Refuse absurd preference blobs; real prefs are a few hundred bytes.
pub const MAX_PREFS_BYTES: usize = 256 * 1024;

const SECRET_KEY_PARTS: [&str; 8] = [
    "token",
    "secret",
    "password",
    "passwd",
    "api_key",
    "apikey",
    "api-key",
    "credential",
];

/// `<config_dir>/DeskDiveDesktop/prefs.json`. The caller supplies the OS
/// config dir (`%APPDATA%` on Windows) so this stays pure and testable.
pub fn prefs_path(config_dir: &Path) -> PathBuf {
    config_dir.join("DeskDiveDesktop").join("prefs.json")
}

fn is_secret_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    SECRET_KEY_PARTS.iter().any(|part| lower.contains(part))
}

/// Recursively drop secret-looking keys from a prefs value.
pub fn sanitize(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = Map::new();
            for (key, child) in map {
                if !is_secret_key(key) {
                    out.insert(key.clone(), sanitize(child));
                }
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(sanitize).collect()),
        other => other.clone(),
    }
}

/// Load prefs. Missing or corrupt files yield an empty object — the UI
/// falls back to its defaults instead of failing to start. Accepts both
/// the versioned wrapper and a bare prefs object.
pub fn load_prefs(path: &Path) -> Value {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Value::Object(Map::new());
    };
    let Ok(parsed) = serde_json::from_str::<Value>(&text) else {
        return Value::Object(Map::new());
    };
    match parsed {
        Value::Object(mut map) => {
            // Versioned wrapper written by save_prefs: unwrap it. Anything
            // else is treated as a bare prefs object and returned as-is.
            if map.contains_key("version") {
                if let Some(Value::Object(inner)) = map.remove("prefs") {
                    return Value::Object(inner);
                }
            }
            Value::Object(map)
        }
        _ => Value::Object(Map::new()),
    }
}

/// Save prefs atomically. Returns the sanitized value that was written.
pub fn save_prefs(path: &Path, prefs: &Value) -> Result<Value, String> {
    if !prefs.is_object() {
        return Err("prefs must be a JSON object".to_string());
    }
    let clean = sanitize(prefs);
    let wrapper = serde_json::json!({
        "version": PREFS_VERSION,
        "prefs": clean,
    });
    let text = serde_json::to_string_pretty(&wrapper)
        .map_err(|err| format!("could not serialize prefs: {err}"))?;
    if text.len() > MAX_PREFS_BYTES {
        return Err(format!(
            "prefs too large ({} bytes, limit {MAX_PREFS_BYTES})",
            text.len()
        ));
    }
    let dir = path
        .parent()
        .ok_or_else(|| "prefs path has no parent directory".to_string())?;
    std::fs::create_dir_all(dir)
        .map_err(|err| format!("could not create {}: {err}", dir.display()))?;
    let tmp = dir.join(format!(".prefs.json.tmp-{}", std::process::id()));
    std::fs::write(&tmp, text)
        .map_err(|err| format!("could not write {}: {err}", tmp.display()))?;
    // rename replaces the destination atomically on Windows and Unix.
    std::fs::rename(&tmp, path).map_err(|err| {
        let _ = std::fs::remove_file(&tmp);
        format!("could not replace {}: {err}", path.display())
    })?;
    Ok(clean)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_prefs(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "deskdive-prefs-test-{}-{}",
            std::process::id(),
            tag
        ));
        let _ = std::fs::remove_dir_all(&dir);
        prefs_path(&dir)
    }

    #[test]
    fn path_is_config_dir_deskdive_desktop_prefs_json() {
        assert_eq!(
            prefs_path(Path::new("/cfg")),
            PathBuf::from("/cfg/DeskDiveDesktop/prefs.json")
        );
    }

    #[test]
    fn round_trip_through_versioned_wrapper() {
        let path = temp_prefs("roundtrip");
        let prefs =
            serde_json::json!({"lang": "fa", "theme": "dark", "enginePath": "C:/x/deskdive.exe"});
        let saved = save_prefs(&path, &prefs).unwrap();
        assert_eq!(saved, prefs);
        assert_eq!(load_prefs(&path), prefs);

        let on_disk: Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(on_disk["version"], 1);
        assert_eq!(on_disk["prefs"]["lang"], "fa");
        // No temp file left behind.
        let leftovers: Vec<_> = std::fs::read_dir(path.parent().unwrap())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("tmp"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn secrets_are_stripped_before_saving() {
        let path = temp_prefs("secrets");
        let prefs = serde_json::json!({
            "lang": "en",
            "apiKey": "sk-live",
            "nested": {"access_token": "abc", "keep": true},
            "list": [{"password": "hunter2", "name": "x"}]
        });
        let saved = save_prefs(&path, &prefs).unwrap();
        let text = serde_json::to_string(&saved).unwrap();
        assert!(!text.contains("sk-live"));
        assert!(!text.contains("abc"));
        assert!(!text.contains("hunter2"));
        assert_eq!(saved["nested"]["keep"], true);
        assert_eq!(saved["list"][0]["name"], "x");
        // And what is on disk is equally clean.
        let disk = std::fs::read_to_string(&path).unwrap();
        assert!(!disk.contains("sk-live"));
    }

    #[test]
    fn missing_or_corrupt_file_loads_as_empty() {
        let path = temp_prefs("missing");
        assert_eq!(load_prefs(&path), serde_json::json!({}));

        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "{not json").unwrap();
        assert_eq!(load_prefs(&path), serde_json::json!({}));

        std::fs::write(&path, "[1,2,3]").unwrap();
        assert_eq!(load_prefs(&path), serde_json::json!({}));
    }

    #[test]
    fn bare_object_file_is_accepted() {
        let path = temp_prefs("bare");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "{\"lang\":\"fa\"}").unwrap();
        assert_eq!(load_prefs(&path), serde_json::json!({"lang": "fa"}));
    }

    #[test]
    fn non_object_prefs_are_rejected() {
        let path = temp_prefs("nonobject");
        assert!(save_prefs(&path, &serde_json::json!([1, 2])).is_err());
        assert!(save_prefs(&path, &serde_json::json!("x")).is_err());
    }
}
