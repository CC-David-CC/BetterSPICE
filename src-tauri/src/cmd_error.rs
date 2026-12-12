//! The error of a desktop command: one plain message for the window. A small type (not a bare `String`), as `FmeaError`
//! in bs-cli: it serializes as the message itself, so the window gets the same text as before, and the lint ratchet stays
//! flat.

/// One plain message, shown by the window as it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CmdError(String);

impl std::fmt::Display for CmdError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for CmdError {}

/// The message as text (`e.contains(..)`, `&*e`), as the `String` error read before.
impl std::ops::Deref for CmdError {
    type Target = str;
    fn deref(&self) -> &str {
        &self.0
    }
}

impl From<String> for CmdError {
    fn from(message: String) -> CmdError {
        CmdError(message)
    }
}

impl From<&str> for CmdError {
    fn from(message: &str) -> CmdError {
        CmdError(message.to_string())
    }
}

/// Back to the plain message, for the commands that still answer with a `String` error.
impl From<CmdError> for String {
    fn from(e: CmdError) -> String {
        e.0
    }
}

impl serde::Serialize for CmdError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::CmdError;

    /// The window reads the same JSON as from a `String` error: the message as a JSON string.
    #[test]
    fn serializes_as_the_plain_message() {
        let e = CmdError::from(format!("Cannot make the folder {}: denied", "x"));
        assert_eq!(serde_json::to_string(&e).unwrap(), serde_json::to_string("Cannot make the folder x: denied").unwrap());
        assert_eq!(e.to_string(), "Cannot make the folder x: denied");
        assert_eq!(String::from(e), "Cannot make the folder x: denied");
    }
}
