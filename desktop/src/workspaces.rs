// The registry is private app data. Only a native directory picker or the
// startup project argument may add a project; the webview switches by ID.
use super::{message, read_workspace_file, reject_link, Workspace};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::{Path, PathBuf}, sync::Mutex};
use tempfile::NamedTempFile;

#[derive(Clone, Deserialize, Serialize)]
pub struct Project {
    id: String,
    name: String,
    root: PathBuf,
}
impl Project {
    fn local(data: &Path) -> Self {
        Self { id: "default".into(), name: "Local workspace".into(), root: data.join(".pmlite") }
    }
    fn from_directory(directory: &Path) -> Result<Self, String> {
        let dir = fs::canonicalize(directory).map_err(message)?;
        if !dir.is_dir() { return Err("Choose a project directory".into()); }
        let root = dir.join(".pmlite");
        reject_link(&root)?;
        let id = format!("{:x}", Sha256::digest(dir.as_os_str().as_encoded_bytes()));
        let name = dir.file_name().unwrap_or(dir.as_os_str()).to_string_lossy().into_owned();
        Ok(Self { id, name, root })
    }
}

#[derive(Clone, Deserialize, Serialize)]
struct Saved {
    active: String,
    projects: Vec<Project>,
}

pub struct Registry {
    path: PathBuf,
    saved: Saved,
}

#[derive(Serialize)]
pub struct Info {
    active: String,
    projects: Vec<Project>,
}

impl Registry {
    pub fn open(data: &Path, initial: Option<PathBuf>) -> Result<Self, String> {
        let path = data.join("workspaces.json");
        reject_link(&path)?;
        let local = Project::local(data);
        let mut saved = match read_workspace_file(&path)? {
            Some(text) => serde_json::from_str::<Saved>(&text).map_err(message)?,
            None => Saved { active: local.id.clone(), projects: vec![] },
        };
        saved.projects.retain(|p| p.id != "default");
        saved.projects.insert(0, local);
        // Unavailable projects remain listed, but startup can always use local.
        if !saved.projects.iter().any(|p| p.id == saved.active && Self::usable(p)) {
            saved.active = "default".into();
        }
        let mut registry = Self { path, saved };
        if let Some(dir) = initial {
            registry.add(&dir)?;
        }
        Ok(registry)
    }

    fn usable(project: &Project) -> bool {
        if project.id == "default" { return true; }
        let Some(parent) = project.root.parent() else { return false; };
        Project::from_directory(parent).is_ok_and(|canonical| canonical.id == project.id && canonical.root == project.root)
    }

    fn persist(&self, saved: &Saved) -> Result<(), String> {
        let parent = self.path.parent().ok_or("Missing app data directory")?;
        fs::create_dir_all(parent).map_err(message)?;
        reject_link(&self.path)?;
        let mut tmp = NamedTempFile::new_in(parent).map_err(message)?;
        serde_json::to_writer(&mut tmp, saved).map_err(message)?;
        tmp.flush().map_err(message)?;
        tmp.as_file().sync_all().map_err(message)?;
        tmp.persist(&self.path).map_err(message)?;
        Ok(())
    }

    pub fn info(&self) -> Info {
        Info { active: self.saved.active.clone(), projects: self.saved.projects.clone() }
    }

    pub fn add(&mut self, directory: &Path) -> Result<Info, String> {
        let project = Project::from_directory(directory)?;
        // Avoid duplicating the built-in workspace if its app-data folder is selected.
        if self.saved.projects[0].root == project.root { return self.select("default"); }
        let mut next = self.saved.clone();
        next.active = project.id.clone();
        if !next.projects.iter().any(|p| p.id == project.id) { next.projects.push(project); }
        self.persist(&next)?;
        self.saved = next;
        Ok(self.info())
    }

    pub fn select(&mut self, id: &str) -> Result<Info, String> {
        let p = self.saved.projects.iter().find(|p| p.id == id).ok_or("Unknown workspace")?;
        if !Self::usable(p) { return Err("Workspace directory is unavailable".into()); }
        let mut next = self.saved.clone();
        next.active = id.into();
        self.persist(&next)?;
        self.saved = next;
        Ok(self.info())
    }

    pub fn access(&self, id: &str, op: &str, body: Option<&str>, revision: Option<&str>) -> Result<String, String> {
        if self.saved.active != id { return Err("Workspace changed; reload before writing or loading".into()); }
        let p = self.saved.projects.iter().find(|p| p.id == id).ok_or("Unknown workspace")?;
        if !Self::usable(p) { return Err("Workspace directory is unavailable".into()); }
        Workspace { root: p.root.clone(), lock: Mutex::new(()) }.access(op, body, revision)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolated_projects_and_persistent_selection() {
        let data = tempfile::tempdir().unwrap();
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let mut registry = Registry::open(data.path(), None).unwrap();
        let aid = registry.add(a.path()).unwrap().active;
        let snapshot = registry.access(&aid, "load", None, None).unwrap();
        let rev = serde_json::from_str::<serde_json::Value>(&snapshot).unwrap()["revision"].as_str().unwrap().to_owned();
        registry.access(&aid, "save", Some("[1]"), Some(&rev)).unwrap();
        let bid = registry.add(b.path()).unwrap().active;
        assert_ne!(aid, bid);
        assert!(registry.access(&aid, "save", Some("[2]"), Some(&rev)).is_err());
        assert_eq!(serde_json::from_str::<serde_json::Value>(&registry.access(&bid, "load", None, None).unwrap()).unwrap()["content"], "[]");
        let mut reopened = Registry::open(data.path(), None).unwrap();
        assert_eq!(reopened.info().active, bid);
        reopened.select(&aid).unwrap();
        assert_eq!(serde_json::from_str::<serde_json::Value>(&reopened.access(&aid, "load", None, None).unwrap()).unwrap()["content"], "[1]");
        assert!(reopened.select("not-registered").is_err());
    }
}
