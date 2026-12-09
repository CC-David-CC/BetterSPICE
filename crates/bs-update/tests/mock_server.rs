//! U08: the update check and download against a mock GitHub on this PC (never the real one): the token's life (expired,
//! revoked, rate limited, no access), a server that is offline or answers garbage or errors, a signature that does not
//! match, a redirect to the storage host, a download cut off and resumed, a download that is not the release, a cancel.
//! The app shows the reason and never the token. Run: cargo test -p bs-update --features net --test mock_server
#![cfg(feature = "net")]
use bs_update::net::{self, Access, Package};
use bs_update::sign;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const TOKEN: &str = "ghp_TESTTOKEN_do_not_print_0123456789";

/// One request as the mock saw it.
#[derive(Clone, Debug)]
struct Req {
    path: String,
    headers: HashMap<String, String>,
}

struct Resp {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
    /// send only this many body bytes, then close (a dropped connection)
    cut_at: Option<usize>,
}

fn resp(status: u16, body: impl Into<Vec<u8>>) -> Resp {
    Resp { status, headers: vec![], body: body.into(), cut_at: None }
}

struct Mock {
    port: u16,
    seen: Arc<Mutex<Vec<Req>>>,
}

impl Mock {
    fn start(handler: impl Fn(&Req, usize) -> Resp + Send + Sync + 'static) -> Mock {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let seen: Arc<Mutex<Vec<Req>>> = Arc::default();
        let (s2, h) = (seen.clone(), Arc::new(handler));
        std::thread::spawn(move || {
            for c in l.incoming().flatten() {
                let (s3, h2) = (s2.clone(), h.clone());
                std::thread::spawn(move || serve(c, &s3, &*h2));
            }
        });
        Mock { port, seen }
    }
    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port)
    }
    fn count(&self, prefix: &str) -> usize {
        self.seen.lock().unwrap().iter().filter(|r| r.path.starts_with(prefix)).count()
    }
    fn requests(&self, prefix: &str) -> Vec<Req> {
        self.seen.lock().unwrap().iter().filter(|r| r.path.starts_with(prefix)).cloned().collect()
    }
}

fn serve(mut c: TcpStream, seen: &Arc<Mutex<Vec<Req>>>, h: &dyn Fn(&Req, usize) -> Resp) {
    c.set_read_timeout(Some(Duration::from_secs(10))).ok();
    let mut buf = vec![];
    let mut b = [0u8; 4096];
    while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
        match c.read(&mut b) {
            Ok(0) | Err(_) => return,
            Ok(n) => buf.extend_from_slice(&b[..n]),
        }
    }
    let text = String::from_utf8_lossy(&buf).to_string();
    let mut lines = text.lines();
    let first = lines.next().unwrap_or("");
    let path = first.split_whitespace().nth(1).unwrap_or("/").to_string();
    let headers = lines.take_while(|l| !l.is_empty()).filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string())).collect();
    let req = Req { path: path.clone(), headers };
    let n = {
        let mut g = seen.lock().unwrap();
        g.push(req.clone());
        g.iter().filter(|r| r.path == path).count()
    };
    let r = h(&req, n);
    let mut head = format!("HTTP/1.1 {} X\r\nConnection: close\r\nContent-Length: {}\r\n", r.status, r.body.len());
    for (k, v) in &r.headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = c.write_all(head.as_bytes());
    let body = match r.cut_at {
        Some(n) => &r.body[..n.min(r.body.len())],
        None => &r.body[..],
    };
    let _ = c.write_all(body);
    let _ = c.flush();
}

/// BS_UPDATE_API is process-wide: one test at a time.
static LOCK: Mutex<()> = Mutex::new(());

fn acc(token: &str) -> Access {
    Access { repo: "o/r".into(), token: token.into(), source: "test".into() }
}

fn with_api<T>(m: &Mock, f: impl FnOnce() -> T) -> T {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    std::env::set_var("BS_UPDATE_API", m.url(""));
    // the signed latest.json comes from the same mock, under /site (never the real site)
    std::env::set_var("BS_UPDATE_SITE", m.url("/site"));
    std::env::remove_var("BS_UPDATE_PRERELEASE");
    let r = f();
    std::env::remove_var("BS_UPDATE_API");
    std::env::remove_var("BS_UPDATE_SITE");
    r
}

fn sha(b: &[u8]) -> String {
    sign::hex(&Sha256::digest(b))
}

/// A release list with one newer version, its signed manifest and a package; `m` is the mock's own address.
struct Rel {
    manifest: Vec<u8>,
    sig: String,
    pkg: Vec<u8>,
    public: String,
}

fn release(version: &str, good_signature: bool) -> Rel {
    let (private, public) = sign::generate().unwrap();
    let pkg: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
    let manifest = serde_json::json!({"format": 1, "app": "betterspice", "version": version, "commit": "abc", "date": "2026-11-15", "notes": "n",
        "packages": [{"asset": "BS-setup.exe", "platform": "windows-x64", "kind": "setup", "min_from": "", "size": pkg.len(), "sha256": sha(&pkg)}]});
    let manifest = serde_json::to_vec(&manifest).unwrap();
    let signer = if good_signature { private } else { sign::generate().unwrap().0 };
    let sig = sign::sign(&manifest, &signer).unwrap();
    Rel { manifest, sig, pkg, public }
}

fn list_for(port: u16, version: &str) -> String {
    let a = |n: &str| format!(r#"{{"name":"{n}","url":"http://127.0.0.1:{port}/asset/{n}","digest":null}}"#);
    format!(r#"[{{"tag_name":"betterspice-v{version}","draft":false,"prerelease":false,"assets":[{},{},{}]}}]"#, a("app.json"), a("app.json.sig"), a("BS-setup.exe"))
}

fn serving(r: &Rel, version: &str, extra: Vec<(String, String)>) -> impl Fn(&Req, usize) -> Resp + Send + Sync + 'static {
    let (man, sig, pkg, ver) = (r.manifest.clone(), r.sig.clone(), r.pkg.clone(), version.to_string());
    move |req: &Req, _n| {
        let port: u16 = req.headers.get("host").and_then(|h| h.rsplit(':').next()).and_then(|p| p.parse().ok()).unwrap_or(0);
        if req.path.starts_with("/repos/o/r/releases") {
            let mut r = resp(200, list_for(port, &ver));
            r.headers = extra.clone();
            r
        } else if req.path == "/asset/app.json" {
            resp(200, man.clone())
        } else if req.path == "/asset/app.json.sig" {
            resp(200, sig.clone())
        } else if req.path == "/asset/BS-setup.exe" {
            resp(200, pkg.clone())
        } else {
            resp(404, "{}")
        }
    }
}

#[test]
fn a_token_that_expired_or_was_revoked_is_named_and_never_printed() {
    let m = Mock::start(|_, _| resp(401, r#"{"message":"Bad credentials"}"#));
    let r = with_api(&m, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &sign::PUBLIC_KEY));
    assert!(!r.ok);
    assert!(r.error.contains("token expired or was deleted") && r.error.contains("Bad credentials"), "{}", r.error);
    let all = format!("{} {} {}", r.error, r.warning, serde_json::to_string(&r).unwrap());
    assert!(!all.contains(TOKEN), "the token is in the answer: {all}");
    let seen = m.requests("/repos");
    assert_eq!(seen[0].headers.get("authorization").map(String::as_str), Some(format!("Bearer {TOKEN}").as_str()));
}

#[test]
fn a_rate_limit_is_said_with_the_servers_words() {
    let m = Mock::start(|_, _| resp(403, r#"{"message":"API rate limit exceeded for 1.2.3.4"}"#));
    let r = with_api(&m, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &sign::PUBLIC_KEY));
    assert!(!r.ok);
    assert!(r.error.contains("rate limit") && r.error.contains("API rate limit exceeded"), "{}", r.error);
    assert!(!r.error.contains(TOKEN));
}

#[test]
fn no_token_and_a_404_says_where_the_access_file_goes() {
    let m = Mock::start(|_, _| resp(404, r#"{"message":"Not Found"}"#));
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &sign::PUBLIC_KEY));
    assert!(!r.ok && r.error.contains("update.json") && r.error.contains("patch file"), "{}", r.error);
    assert!(m.requests("/repos")[0].headers.get("authorization").is_none(), "no token, no Authorization header");
}

#[test]
fn an_answer_that_is_not_json_is_refused_with_a_reason() {
    let m = Mock::start(|_, _| resp(200, "<html>Welcome to the captive portal</html>"));
    let r = with_api(&m, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &sign::PUBLIC_KEY));
    assert!(!r.ok && r.error.contains("can't be read"), "{}", r.error);
    // an empty list is no error and no update
    let m = Mock::start(|_, _| resp(200, "[]"));
    let r = with_api(&m, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &sign::PUBLIC_KEY));
    assert!(r.ok && r.update.is_none() && r.latest.is_empty(), "{r:?}");
}

#[test]
fn a_server_that_errors_or_is_offline_is_tried_again_then_named() {
    let m = Mock::start(|_, _| resp(500, "boom"));
    let r = with_api(&m, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &sign::PUBLIC_KEY));
    assert!(!r.ok && r.error.contains("server not reachable") && r.error.contains("500"), "{}", r.error);
    assert_eq!(m.count("/repos"), 3, "three tries");
    // nothing listens: the port was taken and given back
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let off = Mock { port, seen: Arc::default() };
    let r = with_api(&off, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &sign::PUBLIC_KEY));
    assert!(!r.ok && r.error.contains("server not reachable"), "{}", r.error);
    assert!(!r.error.contains(TOKEN));
}

#[test]
fn a_manifest_whose_signature_does_not_match_is_not_offered() {
    let rel = release("9.9.9", false);
    let m = Mock::start(serving(&rel, "9.9.9", vec![]));
    let r = with_api(&m, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &rel.public));
    assert!(r.ok && r.update.is_none(), "{r:?}");
    assert!(r.warning.contains("signature does not match"), "{}", r.warning);
}

#[test]
fn a_good_release_is_offered_and_a_token_about_to_run_out_is_warned_about() {
    let rel = release("9.9.9", true);
    // the token runs out in 10 days (GitHub's header, `2026-12-31 23:59:59 UTC` style)
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 10 * 86400;
    let d = civil(secs / 86400);
    let m = Mock::start(serving(&rel, "9.9.9", vec![("github-authentication-token-expiration".into(), format!("{d} 23:59:59 UTC"))]));
    let r = with_api(&m, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &rel.public));
    assert!(r.ok, "{}", r.error);
    let u = r.update.clone().expect("an update");
    assert_eq!(u.version, "9.9.9");
    assert_eq!(u.package.as_ref().unwrap().asset, "BS-setup.exe");
    assert!(r.warning.contains("runs out in") && r.warning.contains(&d), "{}", r.warning);
    assert!(!serde_json::to_string(&r).unwrap().contains(TOKEN));
    // the same release is not newer than itself
    let r = with_api(&m, || net::check(&acc(TOKEN), "9.9.9", "windows-x64", &rel.public));
    assert!(r.ok && r.update.is_none() && r.latest == "9.9.9");
}

/// days since 1970-01-01 to `yyyy-mm-dd`
fn civil(z: u64) -> String {
    let z = z as i64 + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

#[test]
fn a_redirect_to_the_storage_host_goes_without_the_token() {
    let rel = release("9.9.9", true);
    let inner = serving(&rel, "9.9.9", vec![]);
    let m = Mock::start(move |req, n| {
        if req.path == "/asset/app.json" {
            let mut r = resp(302, "");
            r.headers = vec![("Location".into(), "/storage/app.json".into())];
            // the Location is relative to this host: absolute is what GitHub sends
            let port = req.headers.get("host").and_then(|h| h.rsplit(':').next()).unwrap_or("0").to_string();
            r.headers = vec![("Location".into(), format!("http://127.0.0.1:{port}/storage/app.json"))];
            r
        } else if req.path == "/storage/app.json" {
            inner(&Req { path: "/asset/app.json".into(), headers: req.headers.clone() }, n)
        } else {
            inner(req, n)
        }
    });
    let r = with_api(&m, || net::check(&acc(TOKEN), "0.7.0", "windows-x64", &rel.public));
    assert!(r.ok && r.update.is_some(), "{r:?}");
    let storage = m.requests("/storage/");
    assert_eq!(storage.len(), 1);
    assert!(storage[0].headers.get("authorization").is_none(), "the storage host got the token");
    assert!(m.requests("/asset/app.json")[0].headers.contains_key("authorization"));
}

fn pkg_for(m: &Mock, rel: &Rel, sha256: String) -> Package {
    Package { asset: "BS-setup.exe".into(), platform: "windows-x64".into(), kind: "setup".into(), size: rel.pkg.len() as u64, sha256, url: m.url("/asset/BS-setup.exe"), digest: String::new() }
}

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bs-mock-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

#[test]
fn a_download_cut_off_is_resumed_from_where_it_stopped() {
    let rel = release("9.9.9", true);
    let (pkg, total) = (rel.pkg.clone(), rel.pkg.len());
    let m = Mock::start(move |req, n| {
        // first answer: 100,000 bytes of the 300,000, then the connection closes
        if let Some(start) = req.headers.get("range").and_then(|r| r.strip_prefix("bytes=")).and_then(|r| r.trim_end_matches('-').parse::<usize>().ok()) {
            let mut r = resp(206, pkg[start..].to_vec());
            r.headers = vec![("Content-Range".into(), format!("bytes {start}-{}/{total}", total - 1))];
            return r;
        }
        let mut r = resp(200, pkg.clone());
        if n == 1 {
            r.cut_at = Some(100_000);
        }
        r
    });
    let d = scratch("resume");
    let p = pkg_for(&m, &rel, sha(&rel.pkg));
    let got = net::download(&acc(TOKEN), &p, &d, |_, _| {}, || false).unwrap();
    assert_eq!(std::fs::read(&got).unwrap(), rel.pkg);
    let reqs = m.requests("/asset/BS-setup.exe");
    assert_eq!(reqs.len(), 2, "one resume");
    assert!(reqs[1].headers.get("range").is_some_and(|r| r.starts_with("bytes=")), "{:?}", reqs[1].headers);
    assert!(!d.join("BS-setup.exe.part").exists());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_download_that_is_not_the_release_is_deleted_and_nothing_is_kept() {
    let rel = release("9.9.9", true);
    let mut other = rel.pkg.clone();
    other[1000] ^= 0xFF; // same size, one byte differs
    let m = Mock::start(move |_, _| resp(200, other.clone()));
    let d = scratch("changed");
    let p = pkg_for(&m, &rel, sha(&rel.pkg));
    let e = net::download(&acc(TOKEN), &p, &d, |_, _| {}, || false).unwrap_err();
    assert!(e.contains("not the release") && e.contains("SHA-256") && e.contains("deleted"), "{e}");
    assert_eq!(m.count("/"), 2, "fetched again once from the start, then refused");
    assert!(std::fs::read_dir(&d).map(|r| r.count()).unwrap_or(0) == 0, "no file is left");
    assert!(!e.contains(TOKEN));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_cancelled_download_leaves_no_part_file() {
    let rel = release("9.9.9", true);
    let pkg = rel.pkg.clone();
    let m = Mock::start(move |_, _| resp(200, pkg.clone()));
    let d = scratch("cancel");
    let p = pkg_for(&m, &rel, sha(&rel.pkg));
    let e = net::download(&acc(TOKEN), &p, &d, |_, _| {}, || true).unwrap_err();
    assert_eq!(e, "cancelled");
    assert!(!d.join("BS-setup.exe.part").exists() && !d.join("BS-setup.exe").exists());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_401_while_downloading_is_a_hard_error_with_the_reason() {
    let rel = release("9.9.9", true);
    let m = Mock::start(|_, _| resp(401, "{}"));
    let d = scratch("401");
    let p = pkg_for(&m, &rel, sha(&rel.pkg));
    let e = net::download(&acc(TOKEN), &p, &d, |_, _| {}, || false).unwrap_err();
    assert!(e.contains("download failed") && e.contains("token expired"), "{e}");
    assert_eq!(m.count("/"), 1, "no retry of a refusal");
    let _ = std::fs::remove_dir_all(&d);
}

/// HO3: with a proxy set in the environment (HTTP_PROXY, HTTPS_PROXY or ALL_PROXY, which ureq reads by itself) a
/// request to the local test server went through that proxy, the token in plain text in it. A local address is asked
/// directly.
#[test]
fn a_local_test_server_is_asked_directly_never_through_a_proxy() {
    let m = Mock::start(|_, _| resp(200, "[]"));
    let proxy = Mock::start(|_, _| resp(502, "{}"));
    let r = with_api(&m, || {
        let saved: Vec<(&str, Option<String>)> = ["ALL_PROXY", "all_proxy", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy"].iter().map(|k| (*k, std::env::var(k).ok())).collect();
        for (k, _) in &saved {
            std::env::remove_var(k);
        }
        std::env::set_var("HTTP_PROXY", proxy.url(""));
        let r = net::check(&acc(TOKEN), "0.7.0", "windows-x64", &sign::PUBLIC_KEY);
        for (k, v) in saved {
            match v {
                Some(v) => std::env::set_var(k, v),
                None => std::env::remove_var(k),
            }
        }
        r
    });
    let through: Vec<Req> = proxy.requests("");
    assert!(through.is_empty(), "the request went through the proxy, token included: {:?}", through.iter().map(|q| &q.path).collect::<Vec<_>>());
    assert!(r.ok, "{}", r.error);
    assert_eq!(m.count("/repos/o/r/releases"), 1);
}

// ---- M3: the signed latest.json on the site first, GitHub only as the fallback ----

/// A latest.json (signed by `private` unless `bad_sig`) naming a package under the mock's own /dl folder.
fn latest_for(port: u16, version: &str, base: &str, pkg: &[u8], private: &str, bad_sig: bool) -> (Vec<u8>, String) {
    let m = serde_json::json!({"format": 1, "app": "betterspice", "version": version, "commit": "abc", "date": "2026-12-01", "notes": "n",
        "download_base": base.replace("{port}", &port.to_string()),
        "packages": [{"asset": "BS-setup.exe", "platform": "windows-x64", "kind": "setup", "min_from": "", "size": pkg.len(), "sha256": sha(pkg)}]});
    let m = serde_json::to_vec(&m).unwrap();
    let signer = if bad_sig { sign::generate().unwrap().0 } else { private.to_string() };
    let sig = sign::sign(&m, &signer).unwrap();
    (m, sig)
}

#[test]
fn the_signed_latest_json_answers_without_asking_github() {
    let (private, public) = sign::generate().unwrap();
    let pkg: Vec<u8> = (0..50_000u32).map(|i| (i % 241) as u8).collect();
    let base = "http://127.0.0.1:{port}/dl";
    // the mock's port is needed inside the file: start it, then fill the file through a shared cell
    let cell: Arc<Mutex<Option<(Vec<u8>, String)>>> = Arc::default();
    let (c2, p2) = (cell.clone(), pkg.clone());
    let m = Mock::start(move |req: &Req, _| match req.path.as_str() {
        "/site/latest.json" => resp(200, c2.lock().unwrap().as_ref().unwrap().0.clone()),
        "/site/latest.json.sig" => resp(200, c2.lock().unwrap().as_ref().unwrap().1.clone()),
        "/dl/BS-setup.exe" => resp(200, p2.clone()),
        _ => resp(500, "github must not be asked"),
    });
    *cell.lock().unwrap() = Some(latest_for(m.port, "9.9.9", base, &pkg, &private, false));
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &public));
    assert!(r.ok && r.source == "site", "{r:?}");
    let u = r.update.clone().expect("an update");
    assert_eq!(u.version, "9.9.9");
    let p = u.package.unwrap();
    assert_eq!(p.asset, "BS-setup.exe");
    assert!(p.url.ends_with("/dl/BS-setup.exe"), "{}", p.url);
    assert_eq!(m.count("/repos"), 0, "GitHub was not asked");
    // no token ever goes to the site
    assert!(m.requests("/site").iter().all(|q| q.headers.get("authorization").is_none()));
    // the same version is no update, and still no GitHub request
    let r = with_api(&m, || net::check(&acc(TOKEN), "9.9.9", "windows-x64", &public));
    assert!(r.ok && r.update.is_none() && r.latest == "9.9.9" && m.count("/repos") == 0, "{r:?}");
    // the package downloads from the folder and checks
    let pk = Package { ..p };
    let dir = scratch("site-dl");
    let got = with_api(&m, || net::download(&acc(""), &pk, &dir, |_, _| {}, || false));
    assert!(got.is_ok(), "{got:?}");
}

#[test]
fn a_site_file_that_does_not_verify_or_is_missing_falls_back_to_github() {
    let rel = release("9.9.9", true);
    // 1: a latest.json signed by another key
    let (other_private, _) = sign::generate().unwrap();
    let (man, sig) = latest_for(0, "9.8.8", "http://127.0.0.1:1/dl", &rel.pkg, &other_private, false);
    let gh = serving(&rel, "9.9.9", vec![]);
    let m = Mock::start(move |req: &Req, n| match req.path.as_str() {
        "/site/latest.json" => resp(200, man.clone()),
        "/site/latest.json.sig" => resp(200, sig.clone()),
        _ => gh(req, n),
    });
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &rel.public));
    assert!(r.ok && r.source == "github" && r.update.as_ref().unwrap().version == "9.9.9", "{r:?}");
    assert_eq!(m.count("/repos"), 1);
    // 2: the site has no file at all
    let m = Mock::start(serving(&rel, "9.9.9", vec![]));
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &rel.public));
    assert!(r.ok && r.source == "github", "{r:?}");
    // 3: a download folder that is not this app's is not trusted
    let (private, public) = sign::generate().unwrap();
    let (man, sig) = latest_for(0, "9.9.9", "https://evil.example/dl", &rel.pkg, &private, false);
    let m = Mock::start(move |req: &Req, _| match req.path.as_str() {
        "/site/latest.json" => resp(200, man.clone()),
        "/site/latest.json.sig" => resp(200, sig.clone()),
        _ => resp(404, "{}"),
    });
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &public));
    assert!(!r.ok && r.error.contains("download folder"), "{}", r.error);
}

/// A signed latest.json with the fields a site file needs; `{port}` in `base` is filled by the caller.
fn signed_latest(app: &str, version: &str, format: u32, base: &str, asset: &str, private: &str) -> (Vec<u8>, String) {
    let m = serde_json::json!({
        "format": format, "app": app, "version": version, "commit": "abc", "date": "2026-12-01", "notes": "n",
        "download_base": base,
        "packages": [{"asset": asset, "platform": "windows-x64", "kind": "setup", "min_from": "", "size": 300_000, "sha256": "00"}]
    });
    let m = serde_json::to_vec(&m).unwrap();
    let sig = sign::sign(&m, private).unwrap();
    (m, sig)
}

/// The site's signed file is used only when it is this app's manifest and names this app's release folder and a plain
/// asset: anything else is not offered (GitHub is asked, or the version has no package).
#[test]
fn a_site_file_is_used_only_for_this_apps_own_plain_package() {
    let (private, public) = sign::generate().unwrap();
    let served: Arc<Mutex<Option<(Vec<u8>, String)>>> = Arc::default();
    let (s2, private2) = (served.clone(), private.clone());
    let m = Mock::start(move |req: &Req, _| match req.path.as_str() {
        "/site/latest.json" => resp(200, s2.lock().unwrap().as_ref().unwrap().0.clone()),
        "/site/latest.json.sig" => resp(200, s2.lock().unwrap().as_ref().unwrap().1.clone()),
        _ => resp(404, "{}"),
    });
    let port = m.port;
    let base = format!("http://127.0.0.1:{port}/dl");
    let put = |man: (Vec<u8>, String)| *served.lock().unwrap() = Some(man);

    // another app
    put(signed_latest("another-app", "9.9.9", 1, &base, "BS-setup.exe", &private2));
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &public));
    assert!(!r.ok && r.update.is_none(), "another app's file was used: {r:?}");
    assert!(r.error.contains("not this app's manifest"), "{}", r.error);
    // a newer format
    put(signed_latest("betterspice", "9.9.9", 2, &base, "BS-setup.exe", &private2));
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &public));
    assert!(!r.ok && r.update.is_none(), "a format 2 file was used: {r:?}");
    assert!(r.error.contains("not this app's manifest"), "{}", r.error);
    // a download folder that can climb out of the release folder
    put(signed_latest("betterspice", "9.9.9", 1, &format!("http://127.0.0.1:{port}/dl/../x"), "BS-setup.exe", &private2));
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &public));
    assert!(!r.ok && r.update.is_none(), "a climbing download folder was used: {r:?}");
    assert!(r.error.contains("download folder"), "{}", r.error);
    // a package name that is not a plain file name: the version is known, no package is offered
    put(signed_latest("betterspice", "9.9.9", 1, &base, "sub/BS-setup.exe", &private2));
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &public));
    assert!(r.ok && r.source == "site", "{r:?}");
    let u = r.update.expect("the version");
    assert!(u.package.is_none(), "a package with a path was offered: {u:?}");
}

/// The release list offers only this app's stable releases whose tag carries the app's prefix and whose signed
/// manifest names the same version and this app: a draft, a pre-release, a tag of another shape, a manifest of
/// another version and one of another app are all passed over.
#[test]
fn a_release_list_offers_only_this_apps_stable_tagged_releases() {
    let (private, public) = sign::generate().unwrap();
    let list: Arc<Mutex<Option<String>>> = Arc::default();
    let files: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::default();
    let (l2, f2, private2) = (list.clone(), files.clone(), private.clone());
    let m = Mock::start(move |req: &Req, _| {
        if req.path.starts_with("/repos/o/r/releases") {
            return resp(200, l2.lock().unwrap().clone().unwrap());
        }
        match f2.lock().unwrap().get(&req.path) {
            Some(b) => resp(200, b.clone()),
            None => resp(404, "{}"),
        }
    });
    let port = m.port;
    let mut entries = vec![];
    let mut contents = HashMap::new();
    // (tag in the list, app in its manifest, version in its manifest, draft, prerelease)
    let releases = [
        ("betterspice-v9.9.7", "betterspice", "9.9.7", true, false),
        ("betterspice-v9.9.6", "betterspice", "9.9.6", false, true),
        ("9.9.5", "betterspice", "9.9.5", false, false),
        ("betterspice-v9.9.4", "betterspice", "9.9.3", false, false),
        ("betterspice-v9.9.3", "another-app", "9.9.3", false, false),
    ];
    for (tag, app, version, draft, prerel) in releases {
        let dir = tag.trim_start_matches("betterspice-v");
        let (man, sig) = signed_latest(app, version, 1, "", "BS-setup.exe", &private2);
        let (json_url, sig_url) = (format!("http://127.0.0.1:{port}/asset/{dir}/app.json"), format!("http://127.0.0.1:{port}/asset/{dir}/app.json.sig"));
        contents.insert(format!("/asset/{dir}/app.json"), man);
        contents.insert(format!("/asset/{dir}/app.json.sig"), sig.into_bytes());
        entries.push(format!(
            r#"{{"tag_name":"{tag}","draft":{draft},"prerelease":{prerel},"assets":[{{"name":"app.json","url":"{json_url}","digest":null}},{{"name":"app.json.sig","url":"{sig_url}","digest":null}},{{"name":"BS-setup.exe","url":"http://127.0.0.1:{port}/asset/{dir}/pkg","digest":null}}]}}"#
        ));
    }
    *files.lock().unwrap() = contents;
    *list.lock().unwrap() = Some(format!("[{}]", entries.join(",")));
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &public));
    assert!(r.ok, "{}", r.error);
    assert!(r.update.is_none(), "a release that is not this app's stable one was offered: {r:?}");
}

/// A download of the right bytes at the wrong length, or with a server digest that does not match, is refused.
#[test]
fn a_download_of_the_wrong_length_or_server_digest_is_refused() {
    let rel = release("9.9.9", true);
    let m = Mock::start(|_, _| resp(404, "{}"));
    let d = scratch("verify");
    std::fs::create_dir_all(&d).unwrap();
    let f = d.join("BS-setup.exe");
    std::fs::write(&f, &rel.pkg).unwrap();
    let mut p = pkg_for(&m, &rel, sha(&rel.pkg));
    p.size += 1;
    assert_eq!(net::verified(&f, &p), vec!["size"], "a wrong length was accepted");
    let mut p = pkg_for(&m, &rel, sha(&rel.pkg));
    p.digest = format!("sha256:{}", "0".repeat(64));
    assert_eq!(net::verified(&f, &p), vec!["server digest"], "a wrong server digest was accepted");
    assert!(net::verified(&f, &pkg_for(&m, &rel, sha(&rel.pkg))).is_empty(), "the real file does not verify");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_anonymous_rate_limit_is_a_quiet_clear_message_with_the_time() {
    let reset = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 1800;
    let m = Mock::start(move |req: &Req, _| {
        if req.path.starts_with("/repos") {
            let mut r = resp(403, r#"{"message":"API rate limit exceeded for 203.0.113.9. (But here's the good news)"}"#);
            r.headers = vec![("x-ratelimit-remaining".into(), "0".into()), ("x-ratelimit-reset".into(), reset.to_string())];
            r
        } else {
            resp(404, "")
        }
    });
    let r = with_api(&m, || net::check(&acc(""), "0.7.0", "windows-x64", &sign::PUBLIC_KEY));
    assert!(!r.ok && r.rate_limited, "{r:?}");
    assert!(r.error.contains("60 checks an hour") && r.error.contains("UTC") && r.error.contains("Nothing is wrong"), "{}", r.error);
    assert_eq!(m.count("/repos"), 1, "a rate limit is not retried");
    // the quiet path keeps the answer for an hour, so the next start asks nobody
    let f = scratch("ratefile").join("update-check.json");
    let n = std::cell::Cell::new(0);
    let ask = || { n.set(n.get() + 1); r.clone() };
    bs_update::schedule::quiet(&f, "0.7.0", 10_000, ask);
    let again = bs_update::schedule::quiet(&f, "0.7.0", 10_000 + 600, ask);
    assert!(again.rate_limited && n.get() == 1);
}
