//! The user's secrets, where the system keeps them: the login keychain on macOS, the Credential Manager on Windows.
//! Elsewhere there is none yet, and `Keychain.available()` says so.

use nsh_core::prelude::*;

/// What the nshm exports to TSX, imported from `keychain`.
#[native_module("keychain")]
fn native(registry: &mut Registry) {
    registry.module::<Keychain>();
}

/// The system's keychain. A secret is the app's (`service`) and is named by its `account`.
#[module]
pub struct Keychain;

#[module]
impl Keychain {
    /// Whether there is one here.
    pub fn available() -> bool {
        cfg!(any(target_os = "macos", windows))
    }

    /// The secret of `account`; none kept: `null`. Rejects when the user or the system refuses it.
    pub async fn get(service: String, account: String) -> Result<Option<String>, String> {
        blocking(move || system::get(&service, &account)).await.map_err(|error| error.to_string())?
    }

    /// Keeps the secret of `account`, in place of the one there.
    pub async fn set(service: String, account: String, secret: String) -> Result<(), String> {
        blocking(move || system::set(&service, &account, &secret)).await.map_err(|error| error.to_string())?
    }

    /// Forgets the secret of `account`, if there is one.
    pub async fn remove(service: String, account: String) -> Result<(), String> {
        blocking(move || system::remove(&service, &account)).await.map_err(|error| error.to_string())?
    }
}

#[cfg(target_os = "macos")]
mod system {
    use security_framework::base::Error;
    use security_framework::passwords;

    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;

    fn found<T>(answer: Result<T, Error>) -> Result<Option<T>, String> {
        match answer {
            Ok(value) => Ok(Some(value)),
            Err(error) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    pub fn get(service: &str, account: &str) -> Result<Option<String>, String> {
        found(passwords::get_generic_password(service, account))?
            .map(|secret| String::from_utf8(secret).map_err(|_| "the secret is not text".to_owned()))
            .transpose()
    }

    pub fn set(service: &str, account: &str, secret: &str) -> Result<(), String> {
        passwords::set_generic_password(service, account, secret.as_bytes()).map_err(|error| error.to_string())
    }

    pub fn remove(service: &str, account: &str) -> Result<(), String> {
        found(passwords::delete_generic_password(service, account)).map(|_| ())
    }
}

#[cfg(windows)]
mod system {
    use std::io::Error;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::ERROR_NOT_FOUND;
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree, CredReadW, CredWriteW,
    };

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    /// The name it has in the Credential Manager, where names are the whole system's.
    fn name(service: &str, account: &str) -> Vec<u16> {
        wide(&format!("{service}:{account}"))
    }

    /// What the last call says, with `Ok(false)` for a secret that is not there.
    fn done(ok: i32) -> Result<bool, String> {
        if ok != 0 {
            return Ok(true);
        }
        let error = Error::last_os_error();
        if error.raw_os_error() == Some(ERROR_NOT_FOUND as i32) { Ok(false) } else { Err(error.to_string()) }
    }

    pub fn get(service: &str, account: &str) -> Result<Option<String>, String> {
        let mut found: *mut CREDENTIALW = null_mut();
        // SAFETY: the name ends with a zero, and `found` is read only when the call says it is there, then freed once.
        unsafe {
            if !done(CredReadW(name(service, account).as_ptr(), CRED_TYPE_GENERIC, 0, &mut found))? {
                return Ok(None);
            }
            let (at, size) = ((*found).CredentialBlob, (*found).CredentialBlobSize as usize);
            let secret = if size == 0 { Vec::new() } else { std::slice::from_raw_parts(at, size).to_vec() };
            CredFree(found.cast());
            String::from_utf8(secret).map(Some).map_err(|_| "the secret is not text".to_owned())
        }
    }

    pub fn set(service: &str, account: &str, secret: &str) -> Result<(), String> {
        let (mut name, mut user) = (name(service, account), wide(account));
        let mut secret = secret.as_bytes().to_vec();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_mut_ptr(),
            UserName: user.as_mut_ptr(),
            CredentialBlob: secret.as_mut_ptr(),
            CredentialBlobSize: secret.len() as u32,
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            Flags: 0,
            Comment: null_mut(),
            LastWritten: Default::default(),
            AttributeCount: 0,
            Attributes: null_mut(),
            TargetAlias: null_mut(),
        };
        // SAFETY: everything the credential points to lives until the call returns, which copies it.
        done(unsafe { CredWriteW(&credential, 0) }).map(|_| ())
    }

    pub fn remove(service: &str, account: &str) -> Result<(), String> {
        // SAFETY: the name ends with a zero.
        done(unsafe { CredDeleteW(name(service, account).as_ptr(), CRED_TYPE_GENERIC, 0) }).map(|_| ())
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    const NONE: &str = "there is no keychain here";

    pub fn get(_: &str, _: &str) -> Result<Option<String>, String> {
        Err(NONE.to_owned())
    }

    pub fn set(_: &str, _: &str, _: &str) -> Result<(), String> {
        Err(NONE.to_owned())
    }

    pub fn remove(_: &str, _: &str) -> Result<(), String> {
        Err(NONE.to_owned())
    }
}
