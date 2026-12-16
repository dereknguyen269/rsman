#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use reqwest::{header::{HeaderMap, HeaderName, HeaderValue}, Client, Method, Url};
use serde::Deserialize;
use serde_json::Value;
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{Manager, State};
use tempfile::NamedTempFile;

const LIMIT: usize = 16 * 1024 * 1024;

struct Workspace {
    root: PathBuf,
    lock: Mutex<()>,
}

struct App {
    workspace: Workspace,
    client: Client,
}

#[derive(Deserialize)]
struct Request {
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn reject_link(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_symlink() => Err("Workspace contains a symbolic link".into()),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(message(error)),
    }
}

impl Workspace {
    fn access(&self, op: &str, body: Option<&str>) -> Result<String, String> {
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
            return match fs::File::open(path) {
                Ok(file) => {
                    if !file.metadata().map_err(message)?.is_file() {
                        return Err("Expected a workspace file".into());
                    }
                    let mut data = String::new();
                    file.take((LIMIT + 1) as u64).read_to_string(&mut data).map_err(message)?;
                    if data.len() > LIMIT { return Err("Workspace file exceeds 16 MiB".into()); }
                    Ok(data)
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(default.into()),
                Err(error) => Err(message(error)),
            };
        }
        let body = body.ok_or("Missing workspace data")?;
        if body.len() > LIMIT { return Err("Workspace data exceeds 16 MiB".into()); }
        let json: Value = serde_json::from_str(body).map_err(message)?;
        if (op == "save" && !json.is_array()) || (op == "prefs" && !json.is_object()) {
            return Err("Invalid workspace data shape".into());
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
        let mut temp = NamedTempFile::new_in(&self.root).map_err(message)?;
        temp.write_all(body.as_bytes()).map_err(message)?;
        temp.as_file().sync_all().map_err(message)?;
        temp.persist(&path).map_err(message)?;
        Ok("Saved".into())
    }
}

#[tauri::command]
async fn workspace(state: State<'_, App>, op: String, body: Option<String>) -> Result<String, String> {
    state.workspace.access(&op, body.as_deref())
}

#[tauri::command]
async fn send_request(state: State<'_, App>, request: Request) -> Result<String, String> {
    let url = Url::parse(&request.url).map_err(message)?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err("Enter an HTTP(S) URL".into());
    }
    let method = Method::from_bytes(request.method.as_bytes()).map_err(message)?;
    let mut headers = HeaderMap::new();
    let mut size = request.url.len() + request.body.as_ref().map_or(0, String::len);
    for (name, value) in request.headers {
        size += name.len() + value.len();
        if size > LIMIT { return Err("Request exceeds 16 MiB".into()); }
        headers.append(
            HeaderName::from_bytes(name.as_bytes()).map_err(message)?,
            HeaderValue::from_str(&value).map_err(message)?,
        );
    }
    if size > LIMIT { return Err("Request exceeds 16 MiB".into()); }
    let mut builder = state.client.request(method, url).headers(headers);
    if let Some(body) = request.body { builder = builder.body(body); }
    let mut response = builder.send().await.map_err(message)?;
    let status = response.status();
    let mut output = format!("{:?} {} {}\n", response.version(), status.as_u16(), status.canonical_reason().unwrap_or(""));
    for (name, value) in response.headers() {
        output.push_str(&format!("{}: {}\n", name, String::from_utf8_lossy(value.as_bytes())));
    }
    output.push('\n');
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(message)? {
        if output.len() + bytes.len() + chunk.len() > LIMIT {
            return Err("Response exceeds 16 MiB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    output.push_str(&String::from_utf8_lossy(&bytes));
    Ok(output)
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let workspace = match std::env::args_os().nth(1) {
                Some(directory) => fs::canonicalize(directory)?.join(".pmlite"),
                None => app.path().app_data_dir()?.join(".pmlite"),
            };
            let client = Client::builder()
                .timeout(Duration::from_secs(60))
                .redirect(reqwest::redirect::Policy::none())
                .build()?;
            app.manage(App { workspace: Workspace { root: workspace, lock: Mutex::new(()) }, client });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![workspace, send_request])
        .run(tauri::generate_context!())
        .expect("Failed to run RESTman");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn existing_workspace_can_be_read_and_updated() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join(".pmlite");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("collections.json"), "[1]").unwrap();
        let workspace = Workspace { root, lock: Mutex::new(()) };
        assert_eq!(workspace.access("load", None).unwrap(), "[1]");
        assert!(workspace.access("save", Some("{}")).is_err());
        assert_eq!(workspace.access("load", None).unwrap(), "[1]");
        workspace.access("save", Some("[2]")).unwrap();
        assert_eq!(workspace.access("load", None).unwrap(), "[2]");
    }

    #[test]
    fn environment_is_saved_separately_under_an_ignore_rule() {
        let dir = tempfile::tempdir().unwrap();
        let workspace = Workspace { root: dir.path().join(".pmlite"), lock: Mutex::new(()) };
        assert_eq!(workspace.access("load", None).unwrap(), "[]");
        workspace.access("prefs", Some(r#"{"Dev":{"key":"placeholder"}}"#)).unwrap();
        assert!(fs::read_to_string(workspace.root.join(".gitignore")).unwrap().lines().any(|rule| rule == "local.json"));
        assert_eq!(workspace.access("load", None).unwrap(), "[]");
        assert!(workspace.access("local", None).unwrap().contains("placeholder"));
    }
}
