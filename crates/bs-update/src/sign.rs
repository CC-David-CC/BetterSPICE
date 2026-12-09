//! Ed25519 signatures on what the app is told to install (a patch's `patch.json`, a release's `app.json`). They hold the
//! hashes of everything else, so one signature covers a whole patch. The private key stays on the build PC.
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};

/// The release key's public half. A build may trust more than one key: write them comma separated ("current,next"),
/// and `verify` accepts a signature from any of them. That is the second key slot (docs/RELEASING.md, "Key custody").
pub const PUBLIC_KEY: &str = "2d5c555b9621c2356f8dae599e7352f6910f362c4461820e9587f522375637d6";

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn unhex(s: &str) -> Result<Vec<u8>, String> {
    let s = s.trim();
    if s.len() % 2 != 0 || !s.is_ascii() {
        return Err("not hexadecimal".into());
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(|_| "not hexadecimal".to_string())).collect()
}

/// (private, public) as hex.
pub fn generate() -> Result<(String, String), String> {
    let mut seed = [0u8; 32];
    getrandom::getrandom(&mut seed).map_err(|e| format!("no random numbers from the system: {e}"))?;
    let k = SigningKey::from_bytes(&seed);
    Ok((hex(&seed), hex(k.verifying_key().as_bytes())))
}

pub fn public_of(private_hex: &str) -> Result<String, String> {
    Ok(hex(signing_key(private_hex)?.verifying_key().as_bytes()))
}

fn signing_key(private_hex: &str) -> Result<SigningKey, String> {
    let b: [u8; 32] = unhex(private_hex)?.try_into().map_err(|_| "a private key has 32 bytes".to_string())?;
    Ok(SigningKey::from_bytes(&b))
}

pub fn sign(data: &[u8], private_hex: &str) -> Result<String, String> {
    Ok(hex(&signing_key(private_hex)?.sign(data).to_bytes()))
}

/// True when `signature_hex` is a valid signature of `data` by any key of `public_hex` (one key, or several separated by commas).
pub fn verify(data: &[u8], signature_hex: &str, public_hex: &str) -> bool {
    public_hex.split(',').any(|k| verify_one(data, signature_hex, k))
}

fn verify_one(data: &[u8], signature_hex: &str, public_hex: &str) -> bool {
    let check = || -> Option<bool> {
        let k: [u8; 32] = unhex(public_hex).ok()?.try_into().ok()?;
        let s: [u8; 64] = unhex(signature_hex).ok()?.try_into().ok()?;
        Some(VerifyingKey::from_bytes(&k).ok()?.verify(data, &Signature::from_bytes(&s)).is_ok())
    };
    check().unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signature_covers_the_bytes() {
        let (private, public) = generate().unwrap();
        let s = sign(b"patch", &private).unwrap();
        assert!(verify(b"patch", &s, &public));
        assert!(!verify(b"patcH", &s, &public));
        let (_, other) = generate().unwrap();
        assert!(!verify(b"patch", &s, &other));
        assert!(!verify(b"patch", "zz", &public));
        assert_eq!(public_of(&private).unwrap(), public);
    }
    #[test]
    fn a_changed_signature_byte_and_wrong_lengths_are_refused() {
        let (private, public) = generate().unwrap();
        let s = sign(b"patch", &private).unwrap();
        let mut b = unhex(&s).unwrap();
        b[0] ^= 0xff;
        assert!(!verify(b"patch", &hex(&b), &public));
        assert!(!verify(b"patch", &s[..126], &public));
        assert!(!verify(b"patch", &s, &public[..62]));
        assert!(!verify(b"patch", &s, &format!("{public}00")));
    }
    #[test]
    fn the_release_key_is_a_valid_public_key() {
        let k: [u8; 32] = unhex(PUBLIC_KEY).unwrap().try_into().unwrap();
        assert!(VerifyingKey::from_bytes(&k).is_ok());
    }
    #[test]
    fn a_second_key_slot_accepts_either_key() {
        let (p1, k1) = generate().unwrap();
        let (p2, k2) = generate().unwrap();
        let (_, k3) = generate().unwrap();
        let slots = format!("{k1},{k2}");
        assert!(verify(b"x", &sign(b"x", &p1).unwrap(), &slots));
        assert!(verify(b"x", &sign(b"x", &p2).unwrap(), &slots));
        assert!(!verify(b"x", &sign(b"x", &p2).unwrap(), &format!("{k1},{k3}")));
        assert!(!verify(b"x", &sign(b"x", &p1).unwrap(), ""));
    }

    /// The signature text is checked before it is sliced: an odd number of characters or a byte of a character of
    /// several bytes is refused, not a panic.
    #[test]
    fn a_signature_text_that_is_not_hexadecimal_is_refused_not_a_panic() {
        let (private, public) = generate().unwrap();
        let s = sign(b"patch", &private).unwrap();
        assert!(!verify(b"patch", &s[..127], &public), "an odd length was accepted");
        assert!(!verify(b"patch", "0é0", &public), "a multi-byte character was accepted");
    }
}
