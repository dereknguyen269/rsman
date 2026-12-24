#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use reqwest::{header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, USER_AGENT}, Client, Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::Notify;
use tauri::{menu::{AboutMetadata, Menu, MenuItem, MenuItemKind, PredefinedMenuItem}, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

mod workspaces;
use workspaces::{Registry, Info};

const LIMIT: usize = 16 * 1024 * 1024;

struct Workspace {
    root: PathBuf,
    lock: Mutex<()>,
}

struct App {
    workspace: Mutex<Registry>,
    client: Client,
    inflight: Mutex<HashMap<String, Arc<Notify>>>,
}

#[derive(Deserialize)]
struct Request {
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    bytes: Option<Vec<u8>>,
}

/// `text` is the status line, headers and body. `base64` holds the exact body when it is not UTF-8,
/// because `text` then contains replacement characters. `size` is the body length in bytes.
#[derive(Serialize)]
struct Reply {
    text: String,
    base64: Option<String>,
    size: usize,
}

fn reply(mut head: String, body: &[u8]) -> Reply {
    let text = String::from_utf8_lossy(body);
    let base64 = matches!(text, std::borrow::Cow::Owned(_)).then(|| BASE64.encode(body));
    head.push_str(&text);
    Reply { text: head, base64, size: body.len() }
}

fn decode_body(data: &str, size: Option<usize>) -> Result<Vec<u8>, String> {
    // Check the encoded length first so an oversized value is never decoded.
    if data.len() > LIMIT.div_ceil(3) * 4 { return Err("Response exceeds 16 MiB".into()); }
    let bytes = BASE64.decode(data).map_err(message)?;
    if bytes.len() > LIMIT { return Err("Response exceeds 16 MiB".into()); }
    if size != Some(bytes.len()) { return Err("Response data does not match its original size".into()); }
    Ok(bytes)
}

/// The bytes to save, limited by the size of the data actually written: the original bytes when there
/// are any, otherwise the text. Lossy text can be three times larger than the binary body it came from.
fn save_data(content: Option<String>, bytes: Option<Vec<u8>>, base64: Option<String>, size: Option<usize>) -> Result<Vec<u8>, String> {
    let data = match (base64, bytes, content) {
        (Some(encoded), _, _) => decode_body(&encoded, size)?,
        (None, Some(bytes), _) => bytes,
        (None, None, Some(text)) => text.into_bytes(),
        (None, None, None) => return Err("There is no response data to save".into()),
    };
    if data.len() > LIMIT { return Err("Response exceeds 16 MiB".into()); }
    Ok(data)
}

fn default_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(concat!("rsman/", env!("CARGO_PKG_VERSION"))));
    headers.insert(ACCEPT, HeaderValue::from_static("*/*"));
    headers
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

// reqwest's own text stops at "error sending request"; the reason is in its sources.
fn reason(error: impl std::error::Error) -> String {
    let mut text = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        text = format!("{text}: {cause}");
        source = cause.source();
    }
    text
}

fn reject_link(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_symlink() => Err("Workspace contains a symbolic link".into()),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(message(error)),
    }
}

fn read_workspace_file(path: &Path) -> Result<Option<String>, String> {
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(message(error)),
    };
    if !file.metadata().map_err(message)?.is_file() {
        return Err("Expected a workspace file".into());
    }
    let mut data = String::new();
    file.take((LIMIT + 1) as u64).read_to_string(&mut data).map_err(message)?;
    if data.len() > LIMIT {
        return Err("Workspace file exceeds 16 MiB".into());
    }
    Ok(Some(data))
}

fn revision(content: Option<&str>) -> String {
    match content {
        Some(data) => format!("{:x}", Sha256::digest(data.as_bytes())),
        None => "missing".into(),
    }
}

impl Workspace {
    fn access(&self, op: &str, body: Option<&str>, expected_revision: Option<&str>) -> Result<String, String> {
        let (name, default, write) = match op {
            "load" => ("collections.json", "[]", false),
            "save" => ("collections.json", "[]", true),
            "local" => ("local.json", "{}", false),
            "prefs" => ("local.json", "{}", true),
            _ => return Err("Unknown workspace operation".into()),
        };
        let _guard = self.lock.lock().map_err(message)?;
        reject_link(&self.root)?;
        let path = self.root.join(name);
        reject_link(&path)?;
        if !write {
            let data = read_workspace_file(&path)?;
            return if op == "load" {
                Ok(json!({"revision": revision(data.as_deref()), "content": data.as_deref().unwrap_or(default)}).to_string())
            } else {
                Ok(data.unwrap_or_else(|| default.into()))
            };
        }
        let body = body.ok_or("Missing workspace data")?;
        if body.len() > LIMIT { return Err("Workspace data exceeds 16 MiB".into()); }
        let json: Value = serde_json::from_str(body).map_err(message)?;
        if (op == "save" && !json.is_array()) || (op == "prefs" && !json.is_object()) {
            return Err("Invalid workspace data shape".into());
        }

        if op == "prefs" && (json["format"] != "rsman-vault-v1" || json.as_object().is_some_and(|obj| obj.len() != 4) ||
            ["salt", "iv", "ciphertext"].iter().any(|k| json[*k].as_str().is_none())) {
            return Err("Environment writes require an encrypted vault".into());
        }
        fs::create_dir_all(&self.root).map_err(message)?;
        if name == "local.json" {
            let ignore = self.root.join(".gitignore");
            reject_link(&ignore)?;
            match fs::OpenOptions::new().write(true).create_new(true).open(&ignore) {
                Ok(mut file) => file.write_all(b"local.json\n*.tmp\n").map_err(message)?,
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                    let rules = fs::read_to_string(&ignore).map_err(message)?;
                    if !rules.lines().any(|line| matches!(line, "local.json" | "/local.json")) {
                        return Err("Add local.json to .pmlite/.gitignore before saving environments".into());
                    }
                }
                Err(error) => return Err(message(error)),
            }
        }
        // Lock a stable sidecar because an atomic rename replaces the data file's inode.
        let collection_lock = if op == "save" {
            let lock_path = self.root.join("collections.lock.tmp");
            reject_link(&lock_path)?;
            let file = fs::OpenOptions::new().read(true).write(true).create(true)
                .truncate(false).open(lock_path).map_err(message)?;
            file.lock().map_err(message)?;
            Some(file)
        } else {
            None
        };
        let mut temp = NamedTempFile::new_in(&self.root).map_err(message)?;
        temp.write_all(body.as_bytes()).map_err(message)?;
        temp.as_file().sync_all().map_err(message)?;
        if collection_lock.is_some() {
            reject_link(&path)?;
            let current = read_workspace_file(&path)?;
            if Some(revision(current.as_deref()).as_str()) != expected_revision {
                return Err("COLLECTION_CONFLICT".into());
            }
        }
        temp.persist(&path).map_err(message)?;
        Ok(if op == "save" { revision(Some(body)) } else { "Saved".into() })
    }
}

#[tauri::command]
async fn workspace(
    state: State<'_, App>,
    op: String,
    workspace_id: String,
    body: Option<String>,
    expected_revision: Option<String>,
) -> Result<String, String> {
    state.workspace.lock().map_err(message)?.access(&workspace_id, &op, body.as_deref(), expected_revision.as_deref())
}


#[tauri::command]
fn workspace_info(state: State<'_, App>) -> Result<Info, String> {
    Ok(state.workspace.lock().map_err(message)?.info())
}

#[tauri::command]
async fn workspace_select(state: State<'_, App>, id: String) -> Result<Info, String> {
    if !state.inflight.lock().map_err(message)?.is_empty() {
        return Err("Wait for running requests or load tests before switching workspaces".into());
    }
    state.workspace.lock().map_err(message)?.select(&id)
}

#[tauri::command]
async fn workspace_pick(app: tauri::AppHandle, state: State<'_, App>) -> Result<Option<Info>, String> {
    if !state.inflight.lock().map_err(message)?.is_empty() {
        return Err("Wait for running requests or load tests before switching workspaces".into());
    }
    let Some(path) = app.dialog().file().blocking_pick_folder() else { return Ok(None) };
    let path = path.into_path().map_err(message)?;
    if !state.inflight.lock().map_err(message)?.is_empty() {
        return Err("Wait for running requests or load tests before switching workspaces".into());
    }
    state.workspace.lock().map_err(message)?.add(&path).map(Some)
}

#[tauri::command]
async fn cancel_request(state: State<'_, App>, request_id: String) -> Result<(), String> {
    let notify = state.inflight.lock().map_err(message)?.get(&request_id).cloned();
    if let Some(notify) = notify {
        notify.notify_one();
    }
    Ok(())
}

#[tauri::command]
async fn send_request(state: State<'_, App>, request: Request, request_id: String) -> Result<Reply, String> {
    let notify = Arc::new(Notify::new());
    state.inflight.lock().map_err(message)?.insert(request_id.clone(), notify.clone());
    let client = state.client.clone();
    let work = async move {
        let url = Url::parse(&request.url).map_err(message)?;
        if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
            return Err("Enter an HTTP(S) URL".into());
        }
        let method = Method::from_bytes(request.method.as_bytes()).map_err(message)?;
        let mut headers = HeaderMap::new();
        if request.body.is_some() && request.bytes.is_some() { return Err("Choose one request body".into()); }
        let mut size = request.url.len() + request.body.as_ref().map_or(0, String::len) + request.bytes.as_ref().map_or(0, Vec::len);
        for (name, value) in request.headers {
            size += name.len() + value.len();
            if size > LIMIT { return Err("Request exceeds 16 MiB".into()); }
            headers.append(
                HeaderName::from_bytes(name.as_bytes()).map_err(message)?,
                HeaderValue::from_str(&value).map_err(message)?,
            );
        }
        if size > LIMIT { return Err("Request exceeds 16 MiB".into()); }
        let mut builder = client.request(method, url).headers(headers);
        if let Some(body) = request.body { builder = builder.body(body); }
        if let Some(bytes) = request.bytes { builder = builder.body(bytes); }
        let mut response = builder.send().await.map_err(|e| reason(e.without_url()))?;
        let status = response.status();
        let mut output = format!("{:?} {} {}\n", response.version(), status.as_u16(), status.canonical_reason().unwrap_or(""));
        for (name, value) in response.headers() {
            output.push_str(&format!("{}: {}\n", name, String::from_utf8_lossy(value.as_bytes())));
        }
        output.push('\n');
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| reason(e.without_url()))? {
            if output.len() + bytes.len() + chunk.len() > LIMIT {
                return Err("Response exceeds 16 MiB".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(reply(output, &bytes))
    };
    let result = tokio::select! {
        biased;
        result = work => result,
        _ = notify.notified() => Err("CANCELLED".into()),
    };
    if let Ok(mut inflight) = state.inflight.lock() {
        inflight.remove(&request_id);
    }
    result
}

async fn tool(candidates: &[&str], args: &[&str]) -> Option<(PathBuf, String)> {
    for candidate in candidates {
        let mut command = tokio::process::Command::new(candidate);
        command.args(args).kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000);
        if let Ok(output) = command.output().await {
            if output.status.success() {
                return Some((PathBuf::from(candidate), String::from_utf8_lossy(&output.stdout).trim().to_string()));
            }
        }
    }
    None
}

// GUI apps do not inherit the shell PATH, so well-known install locations are tried too
const K6: [&str; 4] = ["k6", "/opt/homebrew/bin/k6", "/usr/local/bin/k6", "C:\\Program Files\\k6\\k6.exe"];

#[tauri::command]
fn install_cli(app: tauri::AppHandle) -> Result<String, String> {
    let root = app.path().resource_dir().map_err(message)?;
    let script = root.join("cli").join("rsman.mjs");
    if !script.exists() { return Err("CLI files are not bundled in this build (run from an installed app)".into()); }
    let script = script.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let home = |name: &str| std::env::var(name).map_err(|_| format!("{name} is not set"));
    let (file, body) = if cfg!(windows) {
        (PathBuf::from(home("LOCALAPPDATA")?).join("rsman").join("bin").join("rsman-run.cmd"), format!("@echo off\r\nnode \"{script}\" %*\r\n"))
    } else {
        (PathBuf::from(home("HOME")?).join(".local").join("bin").join("rsman-run"), format!("#!/bin/sh\nexec node '{}' \"$@\"\n", script.replace('\'', r"'\''")))
    };
    fs::create_dir_all(file.parent().unwrap()).map_err(message)?;
    fs::write(&file, body).map_err(message)?;
    #[cfg(unix)]
    { use std::os::unix::fs::PermissionsExt; fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).map_err(message)?; }
    Ok(file.to_string_lossy().into_owned())
}

#[tauri::command]
async fn k6_status() -> Option<String> {
    tool(&K6, &["version"]).await.map(|(_, version)| version)
}

#[tauri::command]
async fn k6_install() -> Result<String, String> {
    let (program, args): (&[&str], &[&str]) = if cfg!(target_os = "macos") {
        (&["brew", "/opt/homebrew/bin/brew", "/usr/local/bin/brew"], &["install", "k6"])
    } else if cfg!(windows) {
        (&["winget"], &["install", "k6", "--source", "winget", "--accept-source-agreements", "--accept-package-agreements"])
    } else {
        return Err("Install k6 from https://grafana.com/docs/k6/latest/set-up/install-k6/ and reopen this dialog".into());
    };
    let (path, _) = tool(program, &["--version"]).await.ok_or("Package manager not found (Homebrew or winget). Install k6 manually.")?;
    let mut command = tokio::process::Command::new(path);
    command.args(args).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let output = command.output().await.map_err(message)?;
    if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).trim().to_string()); }
    k6_status().await.ok_or_else(|| "k6 installed but not found; restart rsman".into())
}

#[tauri::command]
async fn k6_run(state: State<'_, App>, script: String, request_id: String) -> Result<String, String> {
    if script.len() > LIMIT { return Err("Script exceeds 16 MiB".into()); }
    let (path, _) = tool(&K6, &["version"]).await.ok_or("k6 is not installed")?;
    let mut file = tempfile::Builder::new().suffix(".js").tempfile().map_err(message)?;
    file.write_all(script.as_bytes()).map_err(message)?;
    let summary = tempfile::Builder::new().suffix(".json").tempfile().map_err(message)?;
    let notify = Arc::new(Notify::new());
    state.inflight.lock().map_err(message)?.insert(request_id.clone(), notify.clone());
    let mut command = tokio::process::Command::new(path);
    command.args(["run", "--quiet", "--no-color", "--summary-export"]).arg(summary.path()).arg(file.path()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    // dropping the pending future on cancel kills k6 (kill_on_drop)
    let result = tokio::select! {
        biased;
        // k6 exit 99 means the run completed but thresholds failed; other failures are not results.
        output = command.output() => output.map_err(message).and_then(|o| {
            if !o.status.success() && o.status.code() != Some(99) {
                return Err(format!("k6 execution failed (exit {:?})", o.status.code()));
            }
            let data = read_workspace_file(summary.path())?.ok_or("Missing k6 summary")?;
            let mut value: Value = serde_json::from_str(&data).map_err(message)?;
            if !value["metrics"].is_object() { return Err("Invalid k6 summary".into()); }
            value["thresholdFailed"] = json!(o.status.code() == Some(99));
            Ok(value.to_string())
        }),
        _ = notify.notified() => Err("CANCELLED".into()),
    };
    if let Ok(mut inflight) = state.inflight.lock() { inflight.remove(&request_id); }
    result
}

fn response_filename(filename: &str) -> String {
    let base = filename.rsplit(['/', '\\']).next().unwrap_or("");
    let mut sanitized: String = base.chars().map(|c| {
        if c.is_control() || matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|') { '-' } else { c }
    }).collect();
    sanitized = sanitized.trim().trim_start_matches('.').trim_end_matches(['.', ' ']).to_string();
    if sanitized.is_empty() { sanitized = "response".into(); }
    let lower = sanitized.to_ascii_lowercase();
    const EXTENSIONS: [&str; 10] = [".json", ".txt", ".png", ".jpg", ".gif", ".webp", ".pdf", ".zip", ".gz", ".bin"];
    if !EXTENSIONS.iter().any(|extension| lower.ends_with(extension)) { sanitized.push_str(".txt"); }
    sanitized
}

#[tauri::command]
async fn save_response(app: tauri::AppHandle, filename: String, content: Option<String>, bytes: Option<Vec<u8>>, base64: Option<String>, size: Option<usize>) -> Result<String, String> {
    let data = save_data(content, bytes, base64, size)?;
    let mut dialog = app.dialog().file().set_file_name(response_filename(&filename));
    if let Ok(downloads) = app.path().download_dir() { dialog = dialog.set_directory(downloads); }
    // Empty string means the user cancelled the dialog.
    let Some(path) = dialog.blocking_save_file() else { return Ok(String::new()) };
    let path = path.into_path().map_err(message)?;
    fs::write(&path, data).map_err(message)?;
    Ok(path.to_string_lossy().into_owned())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .menu(|app| {
            let menu = Menu::default(app)?;
            // macOS keeps Settings in the app menu, right after About
            #[cfg(target_os = "macos")]
            if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
                let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
                app_menu.insert_items(&[&PredefinedMenuItem::separator(app)?, &settings], 1)?;
                let about = PredefinedMenuItem::about(app, Some("About rsman"), Some(AboutMetadata {
                    name: Some("rsman".into()),
                    version: Some(env!("CARGO_PKG_VERSION").into()),
                    comments: Some("A fast, local-first REST client. Requests, environments and history stay on this Mac.".into()),
                    copyright: Some("© 2026 rsman".into()),
                    credits: Some("Built with Tauri, Rust, CodeMirror and QuickJS.".into()),
                    icon: app.default_window_icon().cloned(),
                    ..Default::default()
                }))?;
                if let Some(old) = app_menu.items()?.into_iter().next() {
                    app_menu.remove(&old)?;
                }
                app_menu.insert(&about, 0)?;
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == "settings" {
                let _ = app.emit("open-settings", ());
            }
        })
        .setup(|app| {
            let workspace = Registry::open(&app.path().app_data_dir()?, std::env::args_os().nth(1).map(PathBuf::from))
                .map_err(io::Error::other)?;
            let client = Client::builder()
                .default_headers(default_headers())
                .timeout(Duration::from_secs(60))
                .redirect(reqwest::redirect::Policy::none())
                .build()?;
            app.manage(App { workspace: Mutex::new(workspace), client, inflight: Mutex::new(HashMap::new()) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![workspace, workspace_info, workspace_select, workspace_pick, send_request, cancel_request, save_response, k6_status, k6_install, k6_run, install_cli])
        .run(tauri::generate_context!())
        .expect("Failed to run rsman");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_name_their_cause() {
        #[derive(Debug)]
        struct Outer(std::io::Error);
        impl std::fmt::Display for Outer {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.write_str("error sending request") }
        }
        impl std::error::Error for Outer {
            fn source(&self) -> Option<&(dyn std::error::Error + 'static)> { Some(&self.0) }
        }
        assert_eq!(reason(Outer(std::io::Error::other("connection refused"))), "error sending request: connection refused");
    }

    fn snapshot(workspace: &Workspace) -> Value {
        serde_json::from_str(&workspace.access("load", None, None).unwrap()).unwrap()
    }

    #[test]
    fn rejects_stale_saves_and_preserves_external_edits() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join(".pmlite");
        fs::create_dir(&root).unwrap();
        let file = root.join("collections.json");
        fs::write(&file, "[1]").unwrap();
        let workspace = Workspace { root: root.clone(), lock: Mutex::new(()) };
        let other = Workspace { root, lock: Mutex::new(()) };
        let loaded = snapshot(&workspace);
        let expected = loaded["revision"].as_str();
        assert_eq!(loaded["content"], "[1]");
        assert!(workspace.access("save", Some("{}"), expected).is_err());
        let next = other.access("save", Some("[2]"), expected).unwrap();
        assert_eq!(snapshot(&workspace)["revision"], next.as_str());
        assert_eq!(workspace.access("save", Some("[3]"), expected), Err("COLLECTION_CONFLICT".into()));
        fs::write(&file, "[4]").unwrap();
        assert_eq!(workspace.access("save", Some("[5]"), Some(&next)), Err("COLLECTION_CONFLICT".into()));
        assert_eq!(fs::read_to_string(file).unwrap(), "[4]");
    }

    #[test]
    fn only_one_concurrent_save_can_use_the_same_revision() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join(".pmlite");
        let first = Workspace { root: root.clone(), lock: Mutex::new(()) };
        let second = Workspace { root, lock: Mutex::new(()) };
        let barrier = std::sync::Barrier::new(2);
        let results = std::thread::scope(|scope| {
            let a = scope.spawn(|| {
                barrier.wait();
                first.access("save", Some("[1]"), Some("missing"))
            });
            let b = scope.spawn(|| {
                barrier.wait();
                second.access("save", Some("[2]"), Some("missing"))
            });
            [a.join().unwrap(), b.join().unwrap()]
        });
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        assert_eq!(results.into_iter().filter(|result| result.as_ref().err().is_some_and(|e| e == "COLLECTION_CONFLICT")).count(), 1);
    }

    #[test]
    fn environment_is_saved_separately_under_an_ignore_rule() {
        let dir = tempfile::tempdir().unwrap();
        let workspace = Workspace { root: dir.path().join(".pmlite"), lock: Mutex::new(()) };
        assert_eq!(snapshot(&workspace)["content"], "[]");
        assert!(workspace.access("prefs", Some(r#"{"Dev":{"key":"placeholder"}}"#), None).is_err());
        workspace.access("prefs", Some(r#"{"format":"rsman-vault-v1","salt":"example","iv":"example","ciphertext":"example"}"#), None).unwrap();
        assert!(fs::read_to_string(workspace.root.join(".gitignore")).unwrap().lines().any(|rule| rule == "local.json"));
        assert_eq!(snapshot(&workspace)["content"], "[]");
        assert!(workspace.access("local", None, None).unwrap().contains("ciphertext"));
    }

    #[test]
    fn reply_keeps_exact_bytes_only_when_the_body_is_not_utf8() {
        let text = reply("HTTP/1.1 200 OK\n\n".into(), "Cấm".as_bytes());
        assert_eq!(text.text, "HTTP/1.1 200 OK\n\nCấm");
        assert!(text.base64.is_none());
        let png = [0x89, b'P', b'N', b'G', 0xff, 0x00];
        let binary = reply(String::new(), &png);
        assert_eq!(binary.size, png.len());
        let encoded = binary.base64.unwrap();
        assert_eq!(decode_body(&encoded, Some(png.len())).unwrap(), png);
        assert!(decode_body(&encoded, Some(png.len() + 1)).is_err());
        assert!(decode_body(&encoded, None).is_err());
        assert!(decode_body("not base64!", Some(1)).is_err());
        assert!(decode_body(&BASE64.encode(vec![0; LIMIT + 1]), Some(LIMIT + 1)).is_err());
        assert_eq!(decode_body(&BASE64.encode(vec![0; LIMIT]), Some(LIMIT)).unwrap().len(), LIMIT);
    }

    #[test]
    fn save_limit_applies_to_the_data_that_is_written() {
        // 6 MiB of 0xff becomes 18 MiB of replacement characters as text.
        let original = vec![0xff; 6 * 1024 * 1024];
        let Reply { text, base64, size } = reply(String::new(), &original);
        assert!(text.len() > LIMIT);
        assert_eq!(save_data(None, None, base64.clone(), Some(size)).unwrap(), original);
        assert_eq!(save_data(Some(text.clone()), None, base64, Some(size)).unwrap(), original);
        assert_eq!(save_data(Some(text.clone()), Some(original.clone()), None, None).unwrap(), original);

        assert!(save_data(Some(text), None, None, None).is_err());
        assert_eq!(save_data(Some("x".repeat(LIMIT)), None, None, None).unwrap().len(), LIMIT);
        assert!(save_data(Some("x".repeat(LIMIT + 1)), None, None, None).is_err());
        assert!(save_data(None, Some(vec![0; LIMIT + 1]), None, None).is_err());
        assert!(save_data(None, None, None, None).is_err());
    }

    #[test]
    fn default_headers_identify_the_client() {
        let headers = default_headers();
        assert_eq!(headers.get(USER_AGENT).unwrap(), concat!("rsman/", env!("CARGO_PKG_VERSION")));
        assert_eq!(headers.get(ACCEPT).unwrap(), "*/*");
    }

    #[test]
    fn response_filename_is_sanitized() {
        assert_eq!(response_filename("api-example-users.json"), "api-example-users.json");
        assert_eq!(response_filename("report.pdf"), "report.pdf");
        assert_eq!(response_filename("run.exe"), "run.exe.txt");
        assert_eq!(response_filename("../../etc/passwd"), "passwd.txt");
        assert_eq!(response_filename("a:b*c?.txt"), "a-b-c-.txt");
        assert_eq!(response_filename("..hidden"), "hidden.txt");
        assert_eq!(response_filename(""), "response.txt");
        assert_eq!(response_filename("  name.JSON  "), "name.JSON");
    }
}
