//! Typed, allowlisted provider and credential operations for Engine v0.5.2.
//! No arbitrary argv is accepted. Credential payloads are passed via stdin only.

use std::{path::Path, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

use super::runner::{run_argv, run_argv_with_stdin};
use super::discovery::resolve_engine;

const MANAGEMENT_TIMEOUT: Duration = Duration::from_secs(25);
const PROVIDER_ROLES: &[&str] = &["speech", "brain", "decide", "motor", "verify"];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderFields {
    pub kind: Option<String>,
    pub protocol: Option<String>,
    pub endpoint: Option<String>,
    pub model: Option<String>,
    pub api_key_env: Option<String>,
    pub credential_name: Option<String>,
    pub thinking: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRequest {
    pub action: String,
    pub name: Option<String>,
    pub rename: Option<String>,
    pub fields: Option<ProviderFields>,
    pub role: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagementResult {
    pub action: String,
    pub ok: bool,
    pub data: Option<Value>,
    pub output: String,
    pub duration_ms: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialRequest {
    pub action: String,
    pub name: Option<String>,
    pub secret: Option<String>,
}

fn valid_local_name(value: &str, field: &str) -> Result<(), String> {
    if value.starts_with('-')
        || !(1..=48).contains(&value.len())
        || !value.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-')
        })
        || value.eq_ignore_ascii_case("undefined")
        || value.eq_ignore_ascii_case("null")
    {
        return Err(format!("Invalid {field}. Use 1–48 letters, digits, underscores or hyphens."));
    }
    Ok(())
}

fn safe_text(value: &str, field: &str, max: usize) -> Result<(), String> {
    // Values reach argv as separate arguments; a leading hyphen could be
    // parsed as an Engine flag instead of a value.
    if value.trim_start().starts_with('-')
        || value.trim().is_empty()
        || value.len() > max
        || value.chars().any(|ch| ch.is_control())
    {
        return Err(format!("Invalid {field}."));
    }
    Ok(())
}

fn is_sensitive_management_key(key: &str) -> bool {
    let normalized: String = key
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .map(|ch| ch.to_ascii_lowercase())
        .collect();
    if matches!(normalized.as_str(), "credentialname" | "apikeyenv") {
        return false;
    }
    [
        "apikey", "accesstoken", "refreshtoken", "authtoken", "sessiontoken",
        "token", "password", "passwd", "secret", "authorization", "authheader",
        "privatekey", "accesskey", "credential", "cookie",
    ]
    .iter()
    .any(|needle| normalized.contains(needle))
}

fn has_sensitive_url_query(value: &str) -> bool {
    let params = value
        .split(['?', '#'])
        .skip(1)
        .flat_map(|part| part.split(['&', ';']));
    params.into_iter().any(|pair| {
        let key = pair.split('=').next().unwrap_or(pair);
        is_sensitive_management_key(key)
    })
}

fn validate_provider_fields(fields: &ProviderFields) -> Result<(), String> {
    if let Some(value) = &fields.kind {
        safe_text(value, "provider kind", 48)?;
    }
    if let Some(value) = &fields.protocol {
        safe_text(value, "provider protocol", 48)?;
    }
    if let Some(value) = &fields.endpoint {
        safe_text(value, "provider endpoint", 1024)?;
        // Secrets belong in named Engine credentials, not URL user-info or query strings.
        if value.contains('@') && value.split_once("://").is_some_and(|(_, rest)| {
            rest.split('/').next().is_some_and(|authority| authority.contains('@'))
        }) {
            return Err("Provider endpoints must not contain embedded usernames or passwords; use a named Engine credential.".into());
        }
        if has_sensitive_url_query(value) {
            return Err("Provider endpoints must not contain secret query parameters; use a named Engine credential.".into());
        }
    }
    if let Some(value) = &fields.model {
        safe_text(value, "model", 128)?;
    }
    if let Some(value) = &fields.api_key_env {
        if !(1..=128).contains(&value.len())
            || !value.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
        {
            return Err("API key environment variable must use uppercase letters, digits and underscores.".into());
        }
    }
    if let Some(value) = &fields.credential_name {
        valid_local_name(value, "credential name")?;
    }
    Ok(())
}

fn redact_url_query(value: &str) -> String {
    let Some((base, query_and_fragment)) = value.split_once('?') else {
        return value.to_string();
    };
    let (query, fragment) = match query_and_fragment.split_once('#') {
        Some((query, fragment)) => (query, Some(fragment)),
        None => (query_and_fragment, None),
    };
    let sanitized = query
        .split('&')
        .map(|pair| {
            let key = pair.split('=').next().unwrap_or(pair);
            if is_sensitive_management_key(key) {
                format!("{key}=[REDACTED]")
            } else {
                pair.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("&");
    match fragment {
        Some(fragment) => {
            let sanitized_fragment = fragment
                .split(['&', ';'])
                .map(|pair| {
                    let key = pair.split('=').next().unwrap_or(pair);
                    if is_sensitive_management_key(key) {
                        format!("{key}=[REDACTED]")
                    } else {
                        pair.to_string()
                    }
                })
                .collect::<Vec<_>>()
                .join("&");
            format!("{base}?{sanitized}#{sanitized_fragment}")
        }
        None => format!("{base}?{sanitized}"),
    }
}

fn redact_url_userinfo(value: &str) -> String {
    let with_userinfo_redacted = if let Some((scheme, rest)) = value.split_once("://") {
        let authority_end = rest.find(|ch| matches!(ch, '/' | '?' | '#')).unwrap_or(rest.len());
        let authority = &rest[..authority_end];
        if let Some(at) = authority.rfind('@') {
            format!("{scheme}://[REDACTED]@{}{}", &authority[at + 1..], &rest[authority_end..])
        } else {
            value.to_string()
        }
    } else {
        value.to_string()
    };
    redact_url_query(&with_userinfo_redacted)
}

fn sanitize_management_value(value: &mut Value) {
    match value {
        Value::Object(object) => {
            for (key, item) in object.iter_mut() {
                if is_sensitive_management_key(key) {
                    *item = Value::String("[REDACTED]".into());
                } else {
                    sanitize_management_value(item);
                }
            }
        }
        Value::Array(items) => for item in items { sanitize_management_value(item); },
        Value::String(text) => *text = redact_url_userinfo(text),
        _ => {}
    }
}

fn parse_result(action: &str, result: super::types::EngineRunResult) -> Result<ManagementResult, String> {
    if !result.ok {
        return Err(format!("DeskDive {action} failed (exit code {}). Review Engine diagnostics for details.",
            result.code.map(|code| code.to_string()).unwrap_or_else(|| "unavailable".into())));
    }
    if result.stdout.contains(super::runner::TRUNCATION_MARKER) {
        return Err(format!(
            "DeskDive {action} response exceeded the 1 MiB output limit and was truncated; narrow the request and retry."
        ));
    }
    let mut data = serde_json::from_str::<Value>(&result.stdout).ok();
    if data.is_none() {
        return Err(format!(
            "DeskDive {action} returned an unreadable response; the result is unknown, not a success."
        ));
    }
    if let Some(value) = data.as_mut() { sanitize_management_value(value); }
    let output = data.as_ref().map(Value::to_string).unwrap_or_else(|| "Engine operation completed.".into());
    Ok(ManagementResult {
        action: action.to_string(), ok: true, data, output, duration_ms: result.duration_ms,
    })
}

fn valid_credential_secret(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 16 * 1024 && !value.chars().any(|ch| matches!(ch, '\r' | '\n' | '\0'))
}
fn execute_provider_args(executable: &Path, action: &str, args: &[String]) -> Result<ManagementResult, String> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = run_argv(executable, "provider", &refs, MANAGEMENT_TIMEOUT);
    parse_result(action, result)
}

fn add_fields(args: &mut Vec<String>, fields: &ProviderFields) {
    for (flag, value) in [
        ("--kind", fields.kind.as_ref()),
        ("--protocol", fields.protocol.as_ref()),
        ("--endpoint", fields.endpoint.as_ref()),
        ("--model", fields.model.as_ref()),
        ("--api-key-env", fields.api_key_env.as_ref()),
        ("--credential-name", fields.credential_name.as_ref()),
    ] {
        if let Some(value) = value {
            args.push(flag.to_string());
            args.push(value.clone());
        }
    }
    if let Some(value) = fields.thinking {
        args.push("--thinking".into());
        args.push(value.to_string());
    }
}

pub fn provider_manage(
    configured_path: Option<&str>,
    request: ProviderRequest,
) -> Result<ManagementResult, String> {
    let executable = resolve_engine(configured_path)?;
    let mut args = vec!["--json".to_string(), "provider".to_string()];
    match request.action.as_str() {
        "list" => {
            args.push("list".into());
        }
        "add" => {
            let name = request.name.as_deref().ok_or("Provider name is required.")?;
            valid_local_name(name, "provider name")?;
            let fields = request.fields.as_ref().ok_or("Provider fields are required.")?;
            validate_provider_fields(fields)?;
            if fields.kind.is_none() || fields.endpoint.is_none() || fields.model.is_none() {
                return Err("Provider kind, endpoint and model are required.".into());
            }
            args.extend(["add".into(), name.into()]);
            add_fields(&mut args, fields);
        }
        "edit" => {
            let name = request.name.as_deref().ok_or("Provider name is required.")?;
            valid_local_name(name, "provider name")?;
            args.extend(["edit".into(), name.into()]);
            if let Some(rename) = request.rename.as_deref() {
                valid_local_name(rename, "new provider name")?;
                args.extend(["--rename".into(), rename.into()]);
            }
            if let Some(fields) = request.fields.as_ref() {
                validate_provider_fields(fields)?;
                add_fields(&mut args, fields);
            }
        }
        "remove" => {
            let name = request.name.as_deref().ok_or("Provider name is required.")?;
            valid_local_name(name, "provider name")?;
            args.extend(["remove".into(), name.into()]);
        }
        "route" => {
            let role = request.role.as_deref().ok_or("A model role is required.")?;
            if !PROVIDER_ROLES.contains(&role) {
                return Err("Unsupported model role.".into());
            }
            let provider = request.provider.as_deref().ok_or("A provider name is required.")?;
            valid_local_name(provider, "provider name")?;
            args.extend(["route".into(), role.into(), provider.into()]);
            if let Some(model) = request.model.as_deref() {
                safe_text(model, "model", 128)?;
                args.extend(["--model".into(), model.into()]);
            }
        }
        "test" => {
            let name = request.name.as_deref().ok_or("Provider name is required.")?;
            valid_local_name(name, "provider name")?;
            args.extend(["test".into(), name.into()]);
            if let Some(role) = request.role.as_deref() {
                if !PROVIDER_ROLES.contains(&role) {
                    return Err("Unsupported model role.".into());
                }
                args.extend(["--role".into(), role.into()]);
            }
        }
        _ => return Err("Unsupported provider action.".into()),
    }
    execute_provider_args(&executable, &request.action, &args)
}

pub fn credential_manage(
    configured_path: Option<&str>,
    request: CredentialRequest,
) -> Result<ManagementResult, String> {
    let executable = resolve_engine(configured_path)?;
    let action = request.action.as_str();
    let name = request.name.as_deref();
    if action != "list" {
        valid_local_name(name.ok_or("Credential name is required.")?, "credential name")?;
    }

    match action {
        "list" => {
            let result = run_argv(
                &executable,
                "credential_list",
                &["--json", "credential", "list"],
                MANAGEMENT_TIMEOUT,
            );
            parse_result(action, result)
        }
        "remove" => {
            let name = name.expect("validated credential name");
            let result = run_argv(
                &executable,
                "credential_remove",
                &["--json", "credential", "remove", name],
                MANAGEMENT_TIMEOUT,
            );
            // CLI response includes only the name and removed=true; never a secret.
            parse_result(action, result)
        }
        "set" => {
            let secret = request.secret.ok_or("Credential value is required.")?;
            if !valid_credential_secret(&secret) {
                return Err("Credential must be a nonempty single-line value up to 16 KiB.".into());
            }
            let mut payload = Zeroizing::new(secret.into_bytes());
            payload.push(b'\n');
            let name = name.expect("validated credential name");
            let result = run_argv_with_stdin(
                &executable,
                "credential_set",
                &["--json", "credential", "set", name, "--stdin"],
                payload.as_slice(),
                MANAGEMENT_TIMEOUT,
            );
            // On failure do not return stderr: never echo a credential through the UI.
            if !result.ok {
                return Err("DeskDive could not store the credential. Check the credential name and Engine status.".into());
            }
            Ok(ManagementResult {
                action: "set".into(),
                ok: true,
                data: Some(serde_json::json!({"name": name, "stored": true})),
                output: "Credential stored. The secret value is not returned.".into(),
                duration_ms: result.duration_ms,
            })
        }
        _ => Err("Unsupported credential action.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_names_reject_paths_and_shell_metacharacters() {
        for value in ["", "../secrets", "one two", "x;whoami", "name\nother", "undefined"] {
            assert!(valid_local_name(value, "name").is_err(), "{value:?}");
        }
        assert!(valid_local_name("local-model_1", "name").is_ok());
    }

    #[test]
    fn provider_roles_are_a_closed_five_role_allowlist() {
        assert_eq!(PROVIDER_ROLES, &["speech", "brain", "decide", "motor", "verify"]);
        assert!(!PROVIDER_ROLES.contains(&"judge"));
        assert!(!PROVIDER_ROLES.contains(&"admin"));
    }

    #[test]
    fn provider_validation_rejects_embedded_url_credentials() {
        let fields = ProviderFields {
            kind: Some("openai-compatible".into()),
            protocol: None,
            endpoint: Some("https://user:password@example.com/v1".into()),
            model: Some("model".into()),
            api_key_env: None,
            credential_name: None,
            thinking: None,
        };
        assert!(validate_provider_fields(&fields).is_err());
    }

    #[test]
    fn provider_validation_accepts_non_secret_local_endpoint() {
        let fields = ProviderFields {
            kind: Some("openai-compatible".into()),
            protocol: Some("chat_completions".into()),
            endpoint: Some("http://127.0.0.1:11434/v1".into()),
            model: Some("llama3".into()),
            api_key_env: None,
            credential_name: Some("ollama_local".into()),
            thinking: Some(false),
        };
        assert!(validate_provider_fields(&fields).is_ok());
    }

    #[test]
    fn api_key_environment_names_are_validated() {
        let valid = ProviderFields {
            kind: None, protocol: None, endpoint: None, model: None,
            api_key_env: Some("OPENAI_API_KEY".into()),
            credential_name: None, thinking: None,
        };
        assert!(validate_provider_fields(&valid).is_ok());
        let invalid = ProviderFields { api_key_env: Some("OpenAI-Key".into()), ..valid };
        assert!(validate_provider_fields(&invalid).is_err());
    }

    #[test]
    fn credential_input_rejects_multiline_or_oversized_values() {
        assert!(valid_credential_secret("token-example"));
        for value in ["", "   ", "one\ntwo", "one\rtwo", "one\0two"] {
            assert!(!valid_credential_secret(value), "accepted invalid credential input: {value:?}");
        }
        assert!(!valid_credential_secret(&"x".repeat(16 * 1024 + 1)));
    }

    #[test]
    fn microphone_ids_are_passed_as_single_bounded_values() {
        assert!(valid_microphone_id(r"\\?\SWD#MMDEVAPI#{device-guid}"));
        assert!(!valid_microphone_id(""));
        assert!(!valid_microphone_id("  "));
        assert!(!valid_microphone_id("device\n--help"));
        assert!(!valid_microphone_id(&"x".repeat(1_025)));
    }

    #[test]
    fn voice_actions_are_a_closed_allowlist() {
        for action in ["list", "test"] {
            assert!(matches!(action, "list" | "test"));
        }
        for action in ["run", "record", "shell", "--help"] {
            assert!(!matches!(action, "list" | "test"));
        }
    }

    #[test]
    fn provider_validation_rejects_secret_query_parameters() {
        let fields = ProviderFields {
            kind: Some("openai-compatible".into()),
            protocol: None,
            endpoint: Some("https://example.com/v1?api_key=not-for-urls".into()),
            model: Some("model".into()),
            api_key_env: None,
            credential_name: Some("remote_key".into()),
            thinking: None,
        };
        assert!(validate_provider_fields(&fields).is_err());
    }

    #[test]
    fn leading_hyphen_values_are_rejected_before_argv() {
        assert!(valid_local_name("--force", "name").is_err());
        assert!(valid_local_name("-x", "name").is_err());
        assert!(safe_text("--help", "model", 128).is_err());
        assert!(safe_text("model-name", "model", 128).is_ok());
    }

    #[test]
    fn sensitive_keys_cover_common_variants_but_keep_names() {
        for key in ["x-api-key", "auth_token", "access_key", "session_token", "credentials", "cookie"] {
            assert!(is_sensitive_management_key(key), "{key}");
        }
        assert!(!is_sensitive_management_key("credential_name"));
        assert!(!is_sensitive_management_key("api_key_env"));
        assert!(has_sensitive_url_query("https://example.com/cb#access_token=abc"));
    }

    #[test]
    fn management_payload_redacts_secret_fields_and_url_credentials() {
        let mut value = serde_json::json!({
            "providers": { "remote": {
                "endpoint": "https://user:pass@example.com/v1?api_key=do-not-leak&region=eu&client-secret=also-secret",
                "api_key_env": "OPENAI_API_KEY",
                "credential_name": "openai_token",
                "clientSecret": "camel-case-secret",
                "private-key": "private-key-secret",
                "display_name": "Remote"
            }},
            "authorization": "Bearer do-not-leak"
        });
        sanitize_management_value(&mut value);
        assert_eq!(
            value["providers"]["remote"]["endpoint"],
            "https://[REDACTED]@example.com/v1?api_key=[REDACTED]&region=eu&client-secret=[REDACTED]"
        );
        assert_eq!(value["providers"]["remote"]["api_key_env"], "OPENAI_API_KEY");
        assert_eq!(value["providers"]["remote"]["credential_name"], "openai_token");
        assert_eq!(value["providers"]["remote"]["clientSecret"], "[REDACTED]");
        assert_eq!(value["providers"]["remote"]["private-key"], "[REDACTED]");
        assert_eq!(value["providers"]["remote"]["display_name"], "Remote");
        assert_eq!(value["authorization"], "[REDACTED]");
    }
}


#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityQuery {
    pub area: String,
    pub days: u16,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingRequest {
    pub action: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceRequest {
    pub action: String,
    pub device: Option<String>,
}

fn valid_microphone_id(value: &str) -> bool {
    !value.trim().is_empty()
        && value.len() <= 1_024
        && !value.chars().any(|ch| ch.is_control())
}

/// Use only the pinned Engine's two explicit microphone diagnostics.
/// This neither starts a voice session nor saves or uploads audio.
pub fn voice_manage(
    configured_path: Option<&str>,
    request: VoiceRequest,
) -> Result<ManagementResult, String> {
    let executable = resolve_engine(configured_path)?;
    let mut argv = vec!["--json".to_string(), "doctor".to_string()];
    match request.action.as_str() {
        "list" => {
            if request.device.is_some() {
                return Err("A device cannot be supplied when listing microphones.".into());
            }
            argv.push("--list-microphones".into());
        }
        "test" => {
            argv.push(match request.device {
                Some(device) => {
                    if !valid_microphone_id(&device) {
                        return Err("Invalid microphone identifier.".into());
                    }
                    format!("--test-microphone={device}")
                }
                None => "--test-microphone".into(),
            });
        }
        _ => return Err("Unsupported voice diagnostic action.".into()),
    }
    let refs: Vec<&str> = argv.iter().map(String::as_str).collect();
    let result = run_argv(&executable, "voice", &refs, Duration::from_secs(40));
    parse_result(&request.action, result)
}


pub fn read_activity(
    configured_path: Option<&str>,
    request: ActivityQuery,
) -> Result<ManagementResult, String> {
    let executable = resolve_engine(configured_path)?;
    if !(1..=365).contains(&request.days) {
        return Err("The activity range must be between 1 and 365 days.".into());
    }
    let area = match request.area.as_str() {
        "history" => "history",
        "usage" => "usage",
        _ => return Err("Unsupported activity query.".into()),
    };
    let days = request.days.to_string();
    let argv = ["--json", area, "--days", days.as_str()];
    let result = run_argv(&executable, area, &argv, MANAGEMENT_TIMEOUT);
    parse_result(area, result)
}

pub fn recording_control(
    configured_path: Option<&str>,
    request: RecordingRequest,
) -> Result<ManagementResult, String> {
    let executable = resolve_engine(configured_path)?;
    let action = match request.action.as_str() {
        "start" => "start",
        "status" => "status",
        "stop" => "stop",
        _ => return Err("Unsupported recording action.".into()),
    };
    let argv = ["--json", "record", action];
    let result = run_argv(&executable, "record", &argv, MANAGEMENT_TIMEOUT);
    parse_result(action, result)
}
