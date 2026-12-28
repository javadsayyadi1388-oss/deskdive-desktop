//! Finding the DeskDive engine executable.
//!
//! Search order:
//! 1. the engine bundled with this app (Tauri sidecar beside the app
//!    executable: `deskdive[.exe]`, `engine/deskdive[.exe]`, or on macOS
//!    `../Resources/engine/deskdive`) — preferred so GUI and engine
//!    versions always match,
//! 2. path configured by the user in Settings (fallback / override when no
//!    bundled engine is present, e.g. a dev build),
//! 3. `%LOCALAPPDATA%\DeskDiveDesktop\engine\deskdive.exe`,
//! 4. `PATH`.
//!
//! A candidate is only used when it is an existing executable file; nothing
//! is ever run from an unverified path. If the configured path is stale the
//! search falls through to the standard locations, and the probe result
//! reports the path that was actually used (`DeskDive at <path>`), so the UI
//! never silently claims the configured path worked.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// Engine binary file name on this platform.
pub fn engine_file_name() -> &'static str {
    if cfg!(windows) {
        "deskdive.exe"
    } else {
        "deskdive"
    }
}

/// Ordered candidate paths, deduplicated. Pure: all inputs are parameters so
/// the ordering can be unit-tested without touching the real filesystem.
pub fn candidate_paths(
    configured: Option<&str>,
    exe_dir: Option<&Path>,
    local_app_data: Option<&Path>,
    home: Option<&Path>,
) -> Vec<PathBuf> {
    let name = engine_file_name();
    let mut out: Vec<PathBuf> = Vec::new();
    let mut push = |path: PathBuf| {
        if !out.contains(&path) {
            out.push(path);
        }
    };

    if let Some(dir) = exe_dir {
        // Bundled sidecar first: beside the app binary on Windows/Linux and
        // in Contents/MacOS on macOS; resources layout as a second chance.
        push(dir.join(name));
        push(dir.join("engine").join(name));
        if let Some(parent) = dir.parent() {
            push(parent.join("Resources").join("engine").join(name));
            push(parent.join("Resources").join(name));
        }
    }
    if let Some(configured) = configured.map(str::trim).filter(|s| !s.is_empty()) {
        push(PathBuf::from(configured));
    }
    if let Some(local) = local_app_data {
        push(local.join("DeskDiveDesktop").join("engine").join(name));
    } else if let Some(home) = home {
        // Cross-platform fallbacks when LOCALAPPDATA is unavailable.
        push(
            home.join("AppData")
                .join("Local")
                .join("DeskDiveDesktop")
                .join("engine")
                .join(name),
        );
        push(
            home.join(".local")
                .join("share")
                .join("DeskDiveDesktop")
                .join("engine")
                .join(name),
        );
        push(home.join(".deskdive").join("bin").join(name));
    }
    out
}

/// True when `path` is a regular file that looks executable on this
/// platform (exec bit on Unix; `.exe`/`.com` extension on Windows — batch
/// shims are rejected so a configured `.bat`/`.cmd` can never smuggle a
/// shell into the runner).
pub fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        match std::fs::metadata(path) {
            Ok(meta) => meta.permissions().mode() & 0o111 != 0,
            Err(_) => false,
        }
    }
    #[cfg(windows)]
    {
        match path.extension().and_then(OsStr::to_str) {
            Some(ext) => ext.eq_ignore_ascii_case("exe") || ext.eq_ignore_ascii_case("com"),
            None => false,
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        true
    }
}

/// First executable `file_name` found on a `PATH`-style variable. Pure apart
/// from the existence checks.
pub fn find_in_path(path_var: Option<&OsStr>, file_name: &str) -> Option<PathBuf> {
    let path_var = path_var?;
    for dir in std::env::split_paths(path_var) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let candidate = dir.join(file_name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

/// Resolve a candidate that may point at a directory containing the engine.
fn resolve_candidate(path: &Path) -> Option<PathBuf> {
    if is_executable_file(path) {
        return Some(path.to_path_buf());
    }
    if path.is_dir() {
        let inside = path.join(engine_file_name());
        if is_executable_file(&inside) {
            return Some(inside);
        }
        let nested = path.join("engine").join(engine_file_name());
        if is_executable_file(&nested) {
            return Some(nested);
        }
    }
    None
}

/// Pick the first usable candidate, then fall back to `PATH`. Split from
/// [`resolve_engine`] so tests can drive it with fake directories.
pub fn resolve_from(
    candidates: &[PathBuf],
    path_var: Option<&OsStr>,
) -> Result<PathBuf, String> {
    for candidate in candidates {
        if let Some(found) = resolve_candidate(candidate) {
            return Ok(found);
        }
    }
    if let Some(found) = find_in_path(path_var, engine_file_name()) {
        return Ok(found);
    }
    Err(not_found_message())
}

/// Error text the frontend keys on: it must contain `ENGINE_NOT_FOUND`.
pub fn not_found_message() -> String {
    "ENGINE_NOT_FOUND: DeskDive engine executable was not found. Searched the bundled \
     engine beside the app, the configured path, %LOCALAPPDATA%\\DeskDiveDesktop\\engine, \
     and PATH. Reinstall DeskDive Desktop or set the engine path in Settings."
        .to_string()
}

/// Resolve the engine using the real environment.
pub fn resolve_engine(configured: Option<&str>) -> Result<PathBuf, String> {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from);
    let candidates = candidate_paths(
        configured,
        exe_dir.as_deref(),
        local_app_data.as_deref(),
        home.as_deref(),
    );
    let path_var = std::env::var_os("PATH");
    resolve_from(&candidates, path_var.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "deskdive-discovery-test-{}-{}",
            std::process::id(),
            tag
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_executable(path: &Path) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, b"fake engine").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    #[test]
    fn candidate_order_is_bundled_configured_localappdata() {
        let exe_dir = Path::new("/app");
        let local = Path::new("/local");
        let candidates = candidate_paths(
            Some("  /custom/deskdive  "),
            Some(exe_dir),
            Some(local),
            Some(Path::new("/home/u")),
        );
        let name = engine_file_name();
        // Bundled engine wins over the configured path.
        assert_eq!(candidates[0], exe_dir.join(name));
        assert_eq!(candidates[1], exe_dir.join("engine").join(name));
        assert!(candidates[2].ends_with("Resources/engine/deskdive")
            || candidates[2].ends_with("Resources\\engine\\deskdive.exe"));
        assert_eq!(candidates[4], PathBuf::from("/custom/deskdive"));
        assert_eq!(
            candidates[5],
            local.join("DeskDiveDesktop").join("engine").join(name)
        );
        // Home fallbacks are skipped when LOCALAPPDATA is known.
        assert_eq!(candidates.len(), 6);
    }

    #[test]
    fn blank_configured_path_is_ignored_and_duplicates_removed() {
        let exe_dir = Path::new("/app");
        let candidates = candidate_paths(Some("   "), Some(exe_dir), None, None);
        assert_eq!(candidates.len(), 4);

        let same = exe_dir.join(engine_file_name());
        let candidates = candidate_paths(
            Some(same.to_str().unwrap()),
            Some(exe_dir),
            None,
            None,
        );
        assert_eq!(candidates.iter().filter(|p| **p == same).count(), 1);
    }

    #[test]
    fn home_fallbacks_when_no_localappdata() {
        let candidates = candidate_paths(None, None, None, Some(Path::new("/home/u")));
        assert!(candidates.iter().any(|p| p
            .to_string_lossy()
            .contains("DeskDiveDesktop")));
        assert!(candidates.len() >= 3);
    }

    #[test]
    fn resolve_prefers_configured_then_falls_through() {
        let dir = temp_dir("fallthrough");
        let beside = dir.join(engine_file_name());
        make_executable(&beside);

        // Configured path does not exist: fall through to the next candidate.
        let candidates = vec![dir.join("missing"), beside.clone()];
        assert_eq!(resolve_from(&candidates, None).unwrap(), beside);

        // Configured directory containing the engine resolves inside it.
        let candidates = vec![dir.clone()];
        assert_eq!(resolve_from(&candidates, None).unwrap(), beside);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_finds_engine_on_path() {
        let dir = temp_dir("path");
        let engine = dir.join(engine_file_name());
        make_executable(&engine);
        let path_var = std::env::join_paths([&dir]).unwrap();
        assert_eq!(
            resolve_from(&[], Some(path_var.as_os_str())).unwrap(),
            engine
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_errors_with_engine_not_found_marker() {
        let err = resolve_from(&[PathBuf::from("/definitely/not/here")], None).unwrap_err();
        assert!(err.contains("ENGINE_NOT_FOUND"), "got: {err}");
    }

    #[cfg(unix)]
    #[test]
    fn non_executable_file_is_rejected() {
        let dir = temp_dir("nonexec");
        let file = dir.join(engine_file_name());
        fs::write(&file, b"not executable").unwrap();
        assert!(!is_executable_file(&file));
        assert!(resolve_from(&[file], None).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
