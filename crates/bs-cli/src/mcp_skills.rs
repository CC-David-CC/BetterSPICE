//! The skills `bspice mcp` serves through the MCP Skills extension (`io.modelcontextprotocol/skills`, SEP-2640,
//! https://modelcontextprotocol.io/extensions/skills/overview): a client that supports it (Claude Code 2.1.331 and later,
//! on MCP revision 2026-07-28) lists them with `skills/list`, looks one up with `skills/get` and reads its files with
//! `resources/read`. Clients without the extension see the same files as ordinary resources (`resources/list`).
//!
//! One skill, `betterspice`: how to build, simulate and measure a circuit with this server's tools, the rules for the
//! user's open window and headless runs, the .bsc model and pin order. The files live in `crates/bs-cli/skills/` and
//! are compiled in, so the manifest (SHA-256 and size of every file) is computed from exactly the bytes served.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// (path inside the skill folder, contents). SKILL.md first.
const BETTERSPICE: &[(&str, &str)] = &[
    ("SKILL.md", include_str!("../skills/betterspice/SKILL.md")),
    ("references/circuits.md", include_str!("../skills/betterspice/references/circuits.md")),
    ("references/analysis.md", include_str!("../skills/betterspice/references/analysis.md")),
    ("references/drawing.md", include_str!("../skills/betterspice/references/drawing.md")),
];

/// Every skill served: (name = its folder, files).
const SKILLS: &[(&str, &[(&str, &str)])] = &[("betterspice", BETTERSPICE)];

/// False when BSPICE_MCP_SKILLS=0: the server then serves no skill (no extension, no skill files, the instructions do not
/// name it). For comparisons of agents with and without the skill (tools/qa/v3-mcp-bench-score.py); default on.
pub fn enabled() -> bool {
    !OFF_HERE.with(|c| c.get()) && enabled_by(std::env::var("BSPICE_MCP_SKILLS").ok().as_deref())
}

/// The value of BSPICE_MCP_SKILLS: anything but "0" (or no value) keeps the skill on.
pub fn enabled_by(v: Option<&str>) -> bool {
    v.map(|v| v.trim() != "0").unwrap_or(true)
}

thread_local! {
    /// Tests switch the skill off for their own thread only (the environment is shared by parallel tests).
    pub static OFF_HERE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// How long a client may keep a list or a file (the files change only with a new bspice build).
pub const TTL_MS: u64 = 3_600_000;

fn uri(skill: &str, path: &str) -> String {
    format!("skill://{skill}/{path}")
}

/// The YAML frontmatter of a SKILL.md: every `key: value` line between the first two `---` lines, as written.
pub fn frontmatter(text: &str) -> Value {
    let mut out = serde_json::Map::new();
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return Value::Object(out);
    }
    for l in lines {
        if l.trim() == "---" {
            break;
        }
        if let Some((k, v)) = l.split_once(':') {
            let v = v.trim();
            let v = v.strip_prefix('"').and_then(|s| s.strip_suffix('"')).unwrap_or(v);
            out.insert(k.trim().to_string(), Value::String(v.to_string()));
        }
    }
    Value::Object(out)
}

fn digest(text: &str) -> String {
    let h = Sha256::digest(text.as_bytes());
    format!("sha256:{}", h.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

fn entry(name: &str, files: &[(&str, &str)]) -> Value {
    json!({
        "uri": uri(name, "SKILL.md"),
        "frontmatter": frontmatter(files[0].1),
        "resources": files.iter().map(|(p, t)| json!({"uri": uri(name, p), "digest": digest(t), "size": t.len()})).collect::<Vec<_>>(),
    })
}

/// `skills/list`: every skill with its frontmatter and complete file manifest.
pub fn list() -> Value {
    if !enabled() {
        return json!({"skills": []});
    }
    json!({"skills": SKILLS.iter().map(|(n, f)| entry(n, f)).collect::<Vec<_>>()})
}

/// `skills/get {uri}`: the entry whose SKILL.md is `uri`, or None (Invalid params).
pub fn get(u: &str) -> Option<Value> {
    if !enabled() {
        return None;
    }
    SKILLS.iter().find(|(n, _)| uri(n, "SKILL.md") == u).map(|(n, f)| json!({"skill": entry(n, f)}))
}

/// `resources/read {uri}` of a skill file: its contents, or None (Invalid params).
pub fn read(u: &str) -> Option<Value> {
    if !enabled() {
        return None;
    }
    for (n, files) in SKILLS {
        for (p, t) in *files {
            if uri(n, p) == u {
                return Some(json!({"contents": [{"uri": u, "mimeType": "text/markdown", "text": t}]}));
            }
        }
    }
    None
}

/// `resources/list`: the skill files as plain resources, for clients without the Skills extension.
pub fn resources() -> Value {
    let mut out = vec![];
    if !enabled() {
        return json!({"resources": out});
    }
    for (n, files) in SKILLS {
        let desc = frontmatter(files[0].1).get("description").cloned().unwrap_or(Value::Null);
        for (p, t) in *files {
            let mut r = json!({"uri": uri(n, p), "name": format!("{n}/{p}"), "mimeType": "text/markdown", "size": t.len()});
            if *p == "SKILL.md" {
                r["title"] = json!("BetterSPICE skill: how to build, simulate and measure circuits with these tools");
                r["description"] = desc.clone();
            }
            out.push(r);
        }
    }
    json!({"resources": out})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_manifest_is_computed_from_the_bytes_served() {
        let l = list();
        let s = &l["skills"][0];
        assert_eq!(s["uri"], "skill://betterspice/SKILL.md");
        assert_eq!(s["frontmatter"]["name"], "betterspice", "the name matches the folder");
        assert!(s["frontmatter"]["description"].as_str().unwrap().len() > 100);
        let files = s["resources"].as_array().unwrap();
        assert_eq!(files.len(), 4);
        for f in files {
            let r = read(f["uri"].as_str().unwrap()).unwrap();
            let text = r["contents"][0]["text"].as_str().unwrap();
            assert_eq!(f["size"], text.len(), "{}", f["uri"]);
            assert_eq!(f["digest"].as_str().unwrap(), digest(text));
            assert_eq!(f["digest"].as_str().unwrap().len(), 7 + 64);
        }
        // the SHA-256 of "abc" (FIPS 180-2 example), so the digest is the standard one
        assert_eq!(digest("abc"), "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn get_and_read_answer_known_uris_only() {
        assert_eq!(get("skill://betterspice/SKILL.md").unwrap()["skill"], list()["skills"][0]);
        assert!(get("skill://betterspice/references/circuits.md").is_none(), "get takes a SKILL.md uri");
        assert!(get("skill://other/SKILL.md").is_none());
        assert!(read("skill://betterspice/../secret").is_none());
        assert!(read("file:///etc/passwd").is_none());
        assert_eq!(read("skill://betterspice/references/analysis.md").unwrap()["contents"][0]["mimeType"], "text/markdown");
    }

    #[test]
    fn the_skill_is_for_any_user_and_says_the_hard_rules() {
        for (p, t) in BETTERSPICE {
            for bad in ["C:\\Users", "C:/Users", "D:\\", "D:/", "\\.bspice", "agent-token", "owner"] {
                assert!(!t.contains(bad), "{p} holds {bad:?}");
            }
        }
        let s = BETTERSPICE[0].1;
        assert!(s.starts_with("---\nname: betterspice\ndescription: "), "frontmatter first");
        for must in ["BSPICE_PORT=1", "headless", "user's window", "new tab", "Connectivity is geometry", "pin", "get_diags", "simulate", "measure", "bw3db", "1.59 kHz", "check_drawing"] {
            assert!(s.contains(must), "SKILL.md says {must}");
        }
        for (_, t) in BETTERSPICE.iter().skip(1) {
            let rel = t.len();
            assert!(rel < 100_000, "every file stays inside Claude Code's 100 KB scan limit");
        }
        assert!(BETTERSPICE.iter().map(|(_, t)| t.len()).sum::<usize>() < 400_000, "the skill stays inside 400 KB");
    }

    #[test]
    fn frontmatter_keeps_every_field() {
        let f = frontmatter("---\nname: x\ndescription: \"a: b\"\nlicense: MIT\n---\nbody");
        assert_eq!(f, json!({"name": "x", "description": "a: b", "license": "MIT"}));
        assert_eq!(frontmatter("no frontmatter"), json!({}));
    }
}
