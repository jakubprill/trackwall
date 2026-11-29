//! The state of the shell's connection to the daemon (§5.4): start in the background, the UI waiting for the result, retry and stop.
//! Guarantees that after `stop` the shell will not start the daemon again, so no exit path leaves an orphan.
//! With a remote daemon (ADR-130) the same states hold, but "start" only connects and "stop" leaves the daemon running.
//! A remote daemon that refuses its token may give a new one by itself (`Renew`, the saved dev container, #585).

use crate::daemon::{self, Connection, DaemonLocation, RemoteRefusal};
use crate::remote_daemon::RemoteDaemon;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};

/// The answer for a UI that asks for the daemon while the shell is already closing.
const SHELL_EXITING: &str = "the app is quitting";

#[derive(Clone)]
enum Phase {
    /// No start requested yet. `setup` and `restart_if_down` always request one and `stop` ends it, so `wait` on it ends.
    Idle,
    Starting,
    Ready(Connection),
    Failed(String),
    /// The shell is closing: the daemon is being stopped or already has been. A new start is impossible.
    Stopping,
    Stopped,
}

/// The new token of a remote daemon that refused its own, read where the daemon keeps it: `None` when the app has no
/// such place and only the user can bring it, otherwise the daemon (already checked) or why it could not be read.
pub type Renew = Box<dyn Fn() -> Option<Result<RemoteDaemon, String>> + Send + Sync>;

/// The remote daemon the app connects to, with the port and token it last took: a renewal may bring both, as "Start the
/// dev container and connect" would.
struct Remote {
    daemon: Mutex<RemoteDaemon>,
    renew: Renew,
}

impl Remote {
    fn current(&self) -> RemoteDaemon {
        self.daemon.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Connects with the saved token, and when the daemon refuses it, with a new one from `renew`.
    fn connect(&self) -> Result<Connection, String> {
        let refusal = match daemon::connect_remote(&self.current()) {
            Err(refusal @ RemoteRefusal::TokenRefused { .. }) => refusal,
            other => return other.map_err(String::from),
        };
        let renewed = match (self.renew)() {
            None => return Err(refusal.into()),
            Some(Err(why)) => return Err(format!("{} Reading the new token from the dev container failed: {why}", String::from(refusal))),
            Some(Ok(renewed)) => renewed,
        };
        // `renew` checked it already: a second check would cost another trip through a slow forward (ADR-183).
        let conn = Connection::new(renewed.port, &renewed.token, DaemonLocation::Remote);
        *self.daemon.lock().unwrap_or_else(|e| e.into_inner()) = renewed;
        Ok(conn)
    }
}

/// The UI waits for the start result with the `daemon_connection` command; the tray and a second launch can retry or cancel the start.
pub struct DaemonState {
    /// The state directory, resolved once when the shell starts; an error reaches the UI on a start attempt.
    home: Result<PathBuf, String>,
    /// Set once in `setup`, before the first start, from the saved file; switching it restarts the app.
    remote: OnceLock<Remote>,
    phase: Mutex<Phase>,
    changed: Condvar,
    cancel: AtomicBool,
}

impl DaemonState {
    pub fn new(home: Result<PathBuf, String>) -> Self {
        DaemonState {
            home,
            remote: OnceLock::new(),
            phase: Mutex::new(Phase::Idle),
            changed: Condvar::new(),
            cancel: AtomicBool::new(false),
        }
    }

    /// Makes the shell connect to `remote` instead of starting its own daemon, taking a new token from `renew` when it
    /// refuses the saved one; only before the first start.
    pub fn use_remote(&self, remote: RemoteDaemon, renew: Renew) {
        if self.remote.set(Remote { daemon: Mutex::new(remote), renew }).is_err() {
            crate::report_error!("a remote daemon was set twice; the app keeps the first until it restarts");
        }
    }

    /// The remote daemon with the token it last took, or `None` when the app runs its own.
    pub fn remote(&self) -> Option<RemoteDaemon> {
        self.remote.get().map(Remote::current)
    }

    /// Starts in the background if there has been no start yet or the previous one failed.
    pub fn start(self: &Arc<Self>) {
        {
            let mut phase = self.lock();
            if !matches!(*phase, Phase::Idle | Phase::Failed(_)) {
                return;
            }
            *phase = Phase::Starting;
            // Under the lock, so as not to overwrite a cancel set by `stop`.
            self.cancel.store(false, Ordering::SeqCst);
        }
        let me = Arc::clone(self);
        std::thread::spawn(move || {
            let result = match me.remote.get() {
                Some(remote) => remote.connect(),
                None => me.home.clone().and_then(|home| daemon::ensure_daemon(&home, &me.cancel)),
            };
            *me.lock() = match result {
                Ok(conn) => Phase::Ready(conn),
                Err(err) => {
                    // The first line says what failed; the rest is the startup log, which the daemon's own journal entry covers.
                    if !me.cancel.load(Ordering::SeqCst) {
                        crate::report_error!("starting the daemon: {}", err.lines().next().unwrap_or_default());
                    }
                    Phase::Failed(err)
                }
            };
            me.changed.notify_all();
        });
    }

    /// Like `start`, but also when the saved daemon has stopped answering (for example ended from outside the app), or,
    /// for a remote daemon, no longer takes its token. Returns whether it started again, not when the daemon still answers.
    pub fn restart_if_down(self: &Arc<Self>) -> bool {
        if let Some(conn) = self.ready() {
            // Checked without the lock: a forwarded port can take seconds (ADR-183), and `ready`, `wait` and `stop` must
            // not wait for it. A remote daemon restarted on the same port answers health but no longer takes the token.
            let alive = match self.remote.get() {
                Some(remote) => daemon::connect_remote(&remote.current()).is_ok(),
                None => daemon::health(conn.port, DaemonLocation::Local).as_deref() == Some(daemon::VERSION),
            };
            if alive {
                return false;
            }
            let mut phase = self.lock();
            // Only the connection that was checked; another start or a stop may have come meanwhile.
            if matches!(&*phase, Phase::Ready(now) if now.port == conn.port && now.token == conn.token) {
                *phase = Phase::Idle;
            }
        }
        self.start();
        true
    }

    /// A remote daemon refused the token of the connection: it restarted with a new one (ADR-130). The connection starts
    /// again, which reads the new token from the saved dev container (#585) or fails with the reason, so every window
    /// asks for the connection again and gets the new one or the address field.
    /// The app's own daemon is left to `restart_if_down`, which a window's "Try again" calls. Returns whether the
    /// connection was dropped: not when a check made now finds the token taken after all (a one-off refusal).
    pub fn token_refused(self: &Arc<Self>) -> bool {
        self.remote.get().is_some() && self.restart_if_down()
    }

    /// The connection to a running daemon without waiting; `None` during startup, after an error and while closing.
    pub fn ready(&self) -> Option<Connection> {
        match &*self.lock() {
            Phase::Ready(conn) => Some(conn.clone()),
            _ => None,
        }
    }

    /// Waits for the start to finish, also for one not requested yet: Tauri creates the windows from `tauri.conf.json`
    /// before the `setup` hook that calls `start`, so a fast UI asks while the phase is still `Idle`.
    pub fn wait(&self) -> Result<Connection, String> {
        let phase = self.wait_while(self.lock(), |p| matches!(p, Phase::Idle | Phase::Starting));
        match &*phase {
            Phase::Ready(conn) => Ok(conn.clone()),
            Phase::Failed(err) => Err(err.clone()),
            Phase::Idle | Phase::Starting => unreachable!("wait_while returns only once the start has an outcome"),
            Phase::Stopping | Phase::Stopped => Err(SHELL_EXITING.into()),
        }
    }

    /// Cancels a start in progress and stops the daemon gracefully; returns once the daemon has stopped answering.
    /// A remote daemon is not the app's to stop: it keeps running for its container and its other windows.
    /// Later calls wait for the first one to finish, so that no exit path ends the process halfway.
    pub fn stop(&self) {
        let started = {
            let phase = self.lock();
            self.cancel.store(true, Ordering::SeqCst);
            let mut phase = self.wait_while(phase, |p| matches!(p, Phase::Starting));
            if matches!(*phase, Phase::Stopping | Phase::Stopped) {
                drop(self.wait_while(phase, |p| matches!(p, Phase::Stopping)));
                return;
            }
            // After waiting the phase is no longer `Starting`, so the only question left is whether the start succeeded.
            match std::mem::replace(&mut *phase, Phase::Stopping) {
                Phase::Ready(conn) => Some(conn),
                _ => None,
            }
        };
        if self.remote.get().is_none() {
            eprintln!("[desktop] quitting the app: stopping the daemon");
            self.shutdown(started.as_ref());
        }
        *self.lock() = Phase::Stopped;
        self.changed.notify_all();
    }

    /// The saved connection may be stale (the daemon came up again on another port), and a failed start does not
    /// rule out a running daemon: then we look for it through `daemon.json`. The same daemon that did not stop in time
    /// does not get a second command, because that would only double the waiting.
    fn shutdown(&self, own: Option<&Connection>) {
        if let Some(conn) = own {
            match daemon::shutdown(conn) {
                Ok(()) => return,
                Err(err) => crate::report_error!("stopping the daemon: {err}"),
            }
        }
        let other = self.home.as_deref().ok().and_then(daemon::discover).filter(|c| own.is_none_or(|o| o.port != c.port));
        if let Some(conn) = other {
            if let Err(err) = daemon::shutdown(&conn) {
                crate::report_error!("stopping the daemon from daemon.json: {err}");
            }
        }
    }

    fn lock(&self) -> MutexGuard<'_, Phase> {
        self.phase.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn wait_while<'a>(&self, guard: MutexGuard<'a, Phase>, condition: impl FnMut(&mut Phase) -> bool) -> MutexGuard<'a, Phase> {
        self.changed.wait_while(guard, condition).unwrap_or_else(|e| e.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::mpsc;

    /// A fake daemon: answers 200 to every request with the shell's version in health, and after `POST /api/daemon/shutdown`
    /// closes the port, like the real daemon. The channel gets whole requests.
    fn fake_daemon() -> (u16, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind 127.0.0.1:0");
        let port = listener.local_addr().expect("listening address").port();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut buf = [0u8; 4096];
                let Ok(n) = stream.read(&mut buf) else { continue };
                let request = String::from_utf8_lossy(&buf[..n]).into_owned();
                let body = format!(r#"{{"ok":true,"data":{{"version":"{}"}}}}"#, daemon::VERSION);
                let response = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len());
                let _ = stream.write_all(response.as_bytes());
                let shutdown = request.starts_with("POST /api/daemon/shutdown");
                let _ = tx.send(request);
                if shutdown {
                    return;
                }
            }
        });
        (port, rx)
    }

    fn shutdown_requests(rx: &mpsc::Receiver<String>) -> Vec<String> {
        rx.try_iter().filter(|r| r.starts_with("POST /api/daemon/shutdown")).collect()
    }

    fn port_is_closed(port: u16) -> bool {
        TcpStream::connect(("127.0.0.1", port)).is_err()
    }

    fn no_home() -> Result<PathBuf, String> {
        Err("no state directory in the test".into())
    }

    fn ready(port: u16) -> DaemonState {
        let state = DaemonState::new(no_home());
        *state.lock() = Phase::Ready(Connection::new(port, "secret", DaemonLocation::Local));
        state
    }

    #[test]
    fn stop_shuts_down_daemon_started_by_this_shell_with_its_token() {
        let (port, rx) = fake_daemon();
        let state = ready(port);

        state.stop();

        let requests = shutdown_requests(&rx);
        assert_eq!(requests.len(), 1);
        assert!(requests[0].contains("Authorization: Bearer secret\r\n"));
        assert!(port_is_closed(port));
    }

    #[test]
    fn stop_without_own_start_shuts_down_daemon_from_daemon_json() {
        let (port, rx) = fake_daemon();
        let home = std::env::temp_dir().join(format!("trackwall-desktop-test-{}", std::process::id()));
        std::fs::create_dir_all(&home).expect("test directory");
        std::fs::write(home.join("daemon.json"), format!(r#"{{"pid":1,"port":{port},"token":"secret"}}"#)).expect("daemon.json");
        let state = DaemonState::new(Ok(home.clone()));

        state.stop();
        let _ = std::fs::remove_dir_all(&home);

        let requests = shutdown_requests(&rx);
        assert_eq!(requests.len(), 1);
        assert!(requests[0].contains("Authorization: Bearer secret\r\n"));
        assert!(port_is_closed(port));
    }

    #[test]
    fn after_stop_shell_neither_starts_daemon_nor_stops_it_again() {
        let (port, rx) = fake_daemon();
        let state = Arc::new(ready(port));
        state.stop();

        state.start();
        state.stop();

        assert!(matches!(*state.lock(), Phase::Stopped));
        assert_eq!(state.wait().unwrap_err(), SHELL_EXITING);
        assert_eq!(shutdown_requests(&rx).len(), 1);
    }

    #[test]
    fn ui_asking_before_the_start_waits_for_its_result() {
        let state = Arc::new(DaemonState::new(no_home()));
        let ui = {
            let state = Arc::clone(&state);
            std::thread::spawn(move || state.wait())
        };
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(!ui.is_finished());

        state.start();

        assert_eq!(ui.join().expect("waiting UI").unwrap_err(), "no state directory in the test");
    }

    #[test]
    fn ui_waiting_before_the_start_gets_an_answer_when_the_app_quits() {
        let state = Arc::new(DaemonState::new(no_home()));
        let ui = {
            let state = Arc::clone(&state);
            std::thread::spawn(move || state.wait())
        };
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(!ui.is_finished());

        state.stop();

        assert_eq!(ui.join().expect("waiting UI").unwrap_err(), SHELL_EXITING);
    }

    fn remote(port: u16, token: &str) -> RemoteDaemon {
        RemoteDaemon { port, token: token.into() }
    }

    /// No saved dev container: only the user can bring a new token.
    fn no_renewal() -> Renew {
        Box::new(|| None)
    }

    #[test]
    fn with_a_remote_daemon_start_connects_to_it_with_its_token() {
        let (port, rx) = fake_daemon();
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "secret"), no_renewal());

        state.start();

        let conn = state.wait().expect("connection to the remote daemon");
        assert_eq!((conn.base_url, conn.token), (format!("http://127.0.0.1:{port}"), "secret".to_owned()));
        assert!(rx.try_iter().any(|r| r.starts_with("GET /api/daemon/info") && r.contains("Authorization: Bearer secret\r\n")));
    }

    #[test]
    fn quitting_the_app_leaves_a_remote_daemon_running() {
        let (port, rx) = fake_daemon();
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "secret"), no_renewal());
        state.start();
        state.wait().expect("connection to the remote daemon");

        state.stop();

        assert!(shutdown_requests(&rx).is_empty());
        assert!(!port_is_closed(port));
        assert_eq!(state.wait().unwrap_err(), SHELL_EXITING);
    }

    #[test]
    fn a_remote_daemon_that_rejects_the_token_fails_the_start_with_a_reason() {
        let port = rejecting_daemon();
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "old"), no_renewal());

        state.start();

        assert!(state.wait().unwrap_err().contains("did not accept the token"));
    }

    #[test]
    fn a_remote_daemon_nobody_answers_for_fails_the_start_with_a_reason() {
        let port = TcpListener::bind("127.0.0.1:0").expect("bind 127.0.0.1:0").local_addr().expect("address").port();
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "secret"), no_renewal());

        state.start();

        assert!(state.wait().unwrap_err().contains(&format!("No Trackwall daemon answers at 127.0.0.1:{port}")));
    }

    #[test]
    fn retry_with_a_remote_daemon_that_took_a_new_token_fails_with_a_reason() {
        // The daemon restarted on the same port: health still answers, the saved token no longer works.
        let port = rejecting_daemon();
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "old"), no_renewal());
        *state.lock() = Phase::Ready(Connection::new(port, "old", DaemonLocation::Remote));

        state.restart_if_down();

        assert!(state.wait().unwrap_err().contains("did not accept the token"));
    }

    #[test]
    fn a_session_list_refused_by_a_remote_daemon_fails_the_connection_with_the_token_reason() {
        let port = rejecting_daemon();
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "old"), no_renewal());
        let conn = Connection::new(port, "old", DaemonLocation::Remote);
        *state.lock() = Phase::Ready(conn.clone());

        assert_eq!(daemon::sessions(&conn), Err(daemon::SessionsError::TokenRefused));
        assert!(state.token_refused());

        assert!(state.ready().is_none());
        assert!(state.wait().unwrap_err().contains("did not accept the token"));
    }

    #[test]
    fn a_one_off_refusal_keeps_the_connection_when_the_remote_daemon_takes_the_token_again() {
        let (port, _rx) = fake_daemon();
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "secret"), no_renewal());
        *state.lock() = Phase::Ready(Connection::new(port, "secret", DaemonLocation::Remote));

        assert!(!state.token_refused());

        assert!(state.ready().is_some());
    }

    /// A daemon of the shell's version that takes only `token`, like one restarted with it.
    fn daemon_with_token(token: &'static str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind 127.0.0.1:0");
        let port = listener.local_addr().expect("listening address").port();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut buf = [0u8; 4096];
                let Ok(n) = stream.read(&mut buf) else { continue };
                let request = String::from_utf8_lossy(&buf[..n]).into_owned();
                let taken = request.starts_with("GET /api/health") || request.contains(&format!("Authorization: Bearer {token}\r\n"));
                let (status, body) = if taken {
                    ("200 OK", format!(r#"{{"ok":true,"data":{{"version":"{}"}}}}"#, daemon::VERSION))
                } else {
                    ("401 Unauthorized", r#"{"ok":false}"#.to_owned())
                };
                let _ = stream.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes());
            }
        });
        port
    }

    #[test]
    fn a_remote_daemon_restarted_with_a_new_token_is_reconnected_with_the_token_from_the_dev_container() {
        let port = daemon_with_token("new");
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "old"), Box::new(move || Some(Ok(remote(port, "new")))));

        state.start();

        assert_eq!(state.wait().expect("connection with the new token").token, "new");
        assert_eq!(state.remote(), Some(remote(port, "new")));
    }

    #[test]
    fn a_session_list_refused_after_a_restart_reconnects_with_the_token_from_the_dev_container() {
        let port = daemon_with_token("new");
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "old"), Box::new(move || Some(Ok(remote(port, "new")))));
        let conn = Connection::new(port, "old", DaemonLocation::Remote);
        *state.lock() = Phase::Ready(conn.clone());

        assert_eq!(daemon::sessions(&conn), Err(daemon::SessionsError::TokenRefused));
        assert!(state.token_refused());

        assert_eq!(state.wait().expect("connection with the new token").token, "new");
    }

    #[test]
    fn a_new_token_that_could_not_be_read_from_the_dev_container_fails_the_start_with_both_reasons() {
        let port = daemon_with_token("new");
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "old"), Box::new(|| Some(Err("Docker does not answer.".into()))));

        state.start();

        let err = state.wait().unwrap_err();
        assert!(err.contains("did not accept the token"), "{err}");
        assert!(err.ends_with("Reading the new token from the dev container failed: Docker does not answer."), "{err}");
        assert_eq!(state.remote(), Some(remote(port, "old")));
    }

    #[test]
    fn a_daemon_that_takes_the_saved_token_is_never_asked_for_a_new_one() {
        let port = daemon_with_token("secret");
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "secret"), Box::new(|| panic!("no renewal while the token is taken")));

        state.start();

        assert_eq!(state.wait().expect("connection").token, "secret");
    }

    #[test]
    fn without_a_dev_container_the_refusal_points_to_the_start_button_and_the_address() {
        let port = rejecting_daemon();
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "old"), no_renewal());

        state.start();

        let err = state.wait().unwrap_err();
        assert!(err.contains("“Start the dev container and connect”"), "{err}");
        assert!(err.contains("trackwall-container address"), "{err}");
    }

    /// Like `fake_daemon`, but every answer waits `delay` first, as a port forwarded by VS Code's Dev Containers does while
    /// it starts a `docker exec` for the connection (#330).
    fn slow_daemon(delay: std::time::Duration) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind 127.0.0.1:0");
        let port = listener.local_addr().expect("listening address").port();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                std::thread::spawn(move || {
                    let mut buf = [0u8; 4096];
                    let _ = stream.read(&mut buf);
                    std::thread::sleep(delay);
                    let body = format!(r#"{{"ok":true,"data":{{"version":"{}"}}}}"#, daemon::VERSION);
                    let _ = stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes());
                });
            }
        });
        port
    }

    #[test]
    fn a_remote_daemon_whose_forwarded_port_takes_seconds_to_answer_stays_connected() {
        let port = slow_daemon(std::time::Duration::from_millis(2500));
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "secret"), no_renewal());
        *state.lock() = Phase::Ready(Connection::new(port, "secret", DaemonLocation::Remote));

        assert!(!state.restart_if_down());

        assert!(state.ready().is_some());
    }

    #[test]
    fn checking_a_slow_remote_daemon_does_not_hold_up_the_rest_of_the_shell() {
        let port = slow_daemon(std::time::Duration::from_millis(2500));
        let state = Arc::new(DaemonState::new(no_home()));
        state.use_remote(remote(port, "secret"), no_renewal());
        *state.lock() = Phase::Ready(Connection::new(port, "secret", DaemonLocation::Remote));
        let checking = Arc::clone(&state);
        let check = std::thread::spawn(move || checking.restart_if_down());
        std::thread::sleep(std::time::Duration::from_millis(200));

        let asked = std::time::Instant::now();
        assert!(state.ready().is_some());
        assert!(asked.elapsed() < std::time::Duration::from_millis(500));
        assert!(!check.join().expect("the check ends"));
    }

    #[test]
    fn a_refused_token_leaves_the_apps_own_daemon_to_a_retry() {
        let port = rejecting_daemon();
        let state = Arc::new(ready(port));

        assert!(!state.token_refused());

        assert!(state.ready().is_some());
    }

    /// A daemon of the shell's version that answers health and rejects every token, like one restarted with a new token.
    fn rejecting_daemon() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind 127.0.0.1:0");
        let port = listener.local_addr().expect("listening address").port();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut buf = [0u8; 4096];
                let Ok(n) = stream.read(&mut buf) else { continue };
                let health = String::from_utf8_lossy(&buf[..n]).starts_with("GET /api/health");
                let (status, body) = if health {
                    ("200 OK", format!(r#"{{"ok":true,"data":{{"version":"{}"}}}}"#, daemon::VERSION))
                } else {
                    ("401 Unauthorized", r#"{"ok":false}"#.to_owned())
                };
                let _ = stream.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes());
            }
        });
        port
    }

    #[test]
    fn second_stop_waits_until_first_one_finishes() {
        let state = Arc::new(DaemonState::new(no_home()));
        *state.lock() = Phase::Stopping;
        let second = {
            let state = Arc::clone(&state);
            std::thread::spawn(move || state.stop())
        };
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(!second.is_finished());

        *state.lock() = Phase::Stopped;
        state.changed.notify_all();

        second.join().expect("second stop");
    }
}
