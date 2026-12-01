//! System credential store adapter. Password never appears in profile.toml or UI reads.

use agenttools_core::CredentialStore;
use keyring::Entry;

const SERVICE: &str = "AgentTools-WebDAV";

pub struct SystemCredentials;

impl SystemCredentials {
    pub fn new() -> Self {
        Self
    }
}

impl Default for SystemCredentials {
    fn default() -> Self {
        Self::new()
    }
}

impl CredentialStore for SystemCredentials {
    fn get_password(&self, account_key: &str) -> Result<Option<String>, String> {
        let entry = Entry::new(SERVICE, account_key).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(p) => Ok(Some(p)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn set_password(&mut self, account_key: &str, password: &str) -> Result<(), String> {
        let entry = Entry::new(SERVICE, account_key).map_err(|e| e.to_string())?;
        entry.set_password(password).map_err(|e| e.to_string())
    }

    fn delete_password(&mut self, account_key: &str) -> Result<(), String> {
        let entry = Entry::new(SERVICE, account_key).map_err(|e| e.to_string())?;
        match entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}
