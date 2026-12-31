//! What NSH has not: the user's secrets where the system keeps them (the login keychain on macOS, the Credential Manager
//! on Windows), whether the user is at the computer, and somebody who notices that the app hangs (Windows only: elsewhere
//! watch/watch.sh does). `available()` says what there is.

use nsh_core::prelude::*;

/// What the nshm exports to TSX, imported from `native`.
#[native_module("native")]
fn native(registry: &mut Registry) {
    registry.module::<Keychain>();
    registry.module::<User>();
    registry.module::<Watch>();
}

/// Ends the app and starts it again once the thread that runs its code stands still. watch.sh in ../../watch does the same
/// from outside.
#[module]
pub struct Watch;

#[module]
impl Watch {
    /// Whether it is here.
    pub fn available() -> bool {
        cfg!(windows)
    }

    /// From now on `beat` has to be called every two seconds. `about` goes into `file` if the app hangs. Called again, it
    /// is about something else.
    pub fn start(file: String, about: String) {
        watch::start(file, about);
    }

    /// The app runs.
    pub fn beat() {
        watch::beat();
    }

    /// Nobody watches any more.
    pub fn stop() {
        watch::stop();
    }
}

mod watch {
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    struct Watched {
        file: String,
        about: String,
    }
    static WATCHED: Mutex<Option<Watched>> = Mutex::new(None);
    static BEAT: AtomicBool = AtomicBool::new(false);
    static RUNS: AtomicBool = AtomicBool::new(false);
    const EVERY: Duration = Duration::from_secs(2);
    /// A computer that wakes up misses one.
    const MISSES: u32 = 4;

    pub fn start(file: String, about: String) {
        beat();
        *WATCHED.lock().unwrap_or_else(|e| e.into_inner()) = Some(Watched { file, about });
        if RUNS.swap(true, Ordering::AcqRel) {
            return;
        }
        std::thread::spawn(|| {
            let mut missed = 0;
            loop {
                std::thread::sleep(EVERY);
                let mut watched = WATCHED.lock().unwrap_or_else(|e| e.into_inner());
                let Some(it) = watched.as_ref() else {
                    RUNS.store(false, Ordering::Release);
                    return;
                };
                missed = if BEAT.swap(false, Ordering::AcqRel) { 0 } else { missed + 1 };
                if missed >= MISSES {
                    let new = format!("{}.new", it.file);
                    if std::fs::write(&new, &it.about).is_ok() {
                        let _ = std::fs::rename(&new, &it.file);
                    }
                    *watched = None;
                    again();
                }
            }
        });
    }

    pub fn beat() {
        BEAT.store(true, Ordering::Release);
    }

    pub fn stop() {
        *WATCHED.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    /// Only one of the app may run, so the next is started by somebody who waits for this one to go.
    #[cfg(windows)]
    fn again() {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, GetCurrentProcess, TerminateProcess};
        if let Ok(exe) = std::env::current_exe() {
            let _ = std::process::Command::new("cmd").raw_arg(format!("/d /c ping -n 3 127.0.0.1 >nul & start \"\" \"{}\"", exe.display())).creation_flags(CREATE_NO_WINDOW).spawn();
        }
        // SAFETY: takes the handle of this process, which needs no closing. What `exit` tidies up could hang as well.
        unsafe { TerminateProcess(GetCurrentProcess(), 1) };
    }

    #[cfg(not(windows))]
    fn again() {}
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

/// The user, at this computer or not.
#[module]
pub struct User;

#[module]
impl User {
    /// Whether the system tells.
    pub fn available() -> bool {
        cfg!(any(target_os = "macos", windows))
    }

    /// Milliseconds since a key, the mouse or the trackpad was last touched, in any app.
    pub fn idle() -> f64 {
        user::idle()
    }

    /// Whether the screen is locked, or another user's session is in front.
    pub fn locked() -> bool {
        user::locked()
    }
}

#[cfg(target_os = "macos")]
mod user {
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::boolean::CFBoolean;
    use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
    use core_foundation::string::CFString;

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
        fn CGSessionCopyCurrentDictionary() -> CFDictionaryRef;
    }
    /// `kCGEventSourceStateHIDSystemState`: only what people do, not what programs post.
    const HARDWARE: i32 = 1;
    /// `kCGAnyInputEventType`.
    const ANY: u32 = u32::MAX;

    pub fn idle() -> f64 {
        // SAFETY: takes and returns numbers.
        unsafe { CGEventSourceSecondsSinceLastEventType(HARDWARE, ANY) * 1000.0 }
    }

    pub fn locked() -> bool {
        // SAFETY: the dictionary is ours to release, which its wrapper does; there is none without a window server.
        let session: CFDictionary<CFString, CFType> = unsafe {
            let session = CGSessionCopyCurrentDictionary();
            if session.is_null() {
                return true;
            }
            CFDictionary::wrap_under_create_rule(session)
        };
        let says = |key| session.find(CFString::from_static_string(key)).and_then(|v| v.downcast::<CFBoolean>()).map(bool::from);
        says("CGSSessionScreenIsLocked") == Some(true) || says("kCGSSessionOnConsoleKey") == Some(false)
    }
}

#[cfg(windows)]
mod user {
    use windows_sys::Win32::System::StationsAndDesktops::{CloseDesktop, DESKTOP_SWITCHDESKTOP, OpenInputDesktop};
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    pub fn idle() -> f64 {
        let mut last = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        // SAFETY: `last` says its own size.
        let now = unsafe { if GetLastInputInfo(&mut last) == 0 { return 0.0 } else { GetTickCount() } };
        // The clock starts again every 49 days.
        f64::from(now.wrapping_sub(last.dwTime))
    }

    /// The lock screen is a desktop that programs may not open.
    pub fn locked() -> bool {
        // SAFETY: the handle is closed once, if there is one.
        unsafe {
            let desktop = OpenInputDesktop(0, 0, DESKTOP_SWITCHDESKTOP);
            if desktop.is_null() {
                return true;
            }
            CloseDesktop(desktop);
            false
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod user {
    pub fn idle() -> f64 {
        0.0
    }

    pub fn locked() -> bool {
        false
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
