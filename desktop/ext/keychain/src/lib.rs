//! The user's secrets, where the system keeps them: the login keychain on macOS. Elsewhere there is none yet, and
//! `Keychain.available()` says so.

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
        cfg!(target_os = "macos")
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

#[cfg(not(target_os = "macos"))]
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
