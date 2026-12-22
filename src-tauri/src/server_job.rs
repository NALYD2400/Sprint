use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};

use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT,
    JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

/// Groupe Windows (« Job Object ») qui réunit les serveurs lancés par Sprint et leurs sous-processus.
/// Sprint en garde le seul handle : s'il plante ou est tué, Windows ferme ce handle et arrête le groupe.
pub(crate) struct ServerJob(OwnedHandle);

impl ServerJob {
    pub(crate) fn new() -> io::Result<Self> {
        // SAFETY: les deux pointeurs nuls sont permis (handle non héritable, groupe sans nom).
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: le handle vient d'être créé et n'appartient qu'à cette valeur.
        Ok(Self(unsafe { OwnedHandle::from_raw_handle(handle) }))
    }

    /// Ajoute un serveur au groupe. Ses futurs sous-processus le suivent automatiquement.
    pub(crate) fn adopt(&self, process: RawHandle) -> io::Result<()> {
        // BREAKAWAY_OK laisse fonctionner les outils qui demandent à quitter le groupe.
        self.set_limits(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK)?;
        // SAFETY: l'appelant possède encore le processus, et le groupe vit autant que `self`.
        if unsafe { AssignProcessToJobObject(self.0.as_raw_handle(), process) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// Fermeture normale : les serveurs ont déjà été arrêtés un par un. Ce qu'ils ont ouvert
    /// à côté, comme le navigateur de `vite --open`, ne doit pas se fermer avec Sprint.
    pub(crate) fn release(&self) -> io::Result<()> {
        self.set_limits(0)
    }

    fn set_limits(&self, flags: JOB_OBJECT_LIMIT) -> io::Result<()> {
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = flags;
        // SAFETY: le pointeur et la taille décrivent la même structure locale.
        let done = unsafe {
            SetInformationJobObject(
                self.0.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&info).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if done == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::process::{Child, Command, Stdio};
    use std::time::{Duration, Instant};
    use sysinfo::{Pid, System};

    const HELPER_ENV: &str = "SPRINT_TEST_JOB_HELPER";

    /// Un faux serveur : cmd.exe qui lance un sous-processus, comme `npm run dev`.
    fn fake_server() -> Child {
        Command::new("cmd.exe")
            .args(["/C", "ping -n 60 127.0.0.1"])
            .stdout(Stdio::null())
            .spawn()
            .unwrap()
    }

    fn wait_for<T>(what: &str, mut check: impl FnMut(&System) -> Option<T>) -> T {
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let mut system = System::new();
            system.refresh_processes();
            if let Some(value) = check(&system) {
                return value;
            }
            assert!(Instant::now() < deadline, "délai dépassé : {what}");
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    fn ping_started_by(server: Pid) -> Pid {
        wait_for("sous-processus du serveur", |system| {
            system
                .processes()
                .values()
                .find(|p| p.parent() == Some(server) && p.name().eq_ignore_ascii_case("ping.exe"))
                .map(|p| p.pid())
        })
    }

    /// Joue le rôle de Sprint quand le test suivant relance ce binaire. Sans la variable, ne fait rien.
    #[test]
    fn crash_helper() {
        if std::env::var_os(HELPER_ENV).is_none() {
            return;
        }
        let job = ServerJob::new().unwrap();
        let server = fake_server();
        job.adopt(server.as_raw_handle()).unwrap();
        println!("\nserver={}", server.id());
        std::thread::sleep(Duration::from_secs(60));
    }

    #[test]
    fn servers_stop_when_sprint_is_killed() {
        let mut sprint = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "server_job::tests::crash_helper", "--nocapture"])
            .env(HELPER_ENV, "1")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let server = BufReader::new(sprint.stdout.take().unwrap())
            .lines()
            .map_while(Result::ok)
            .find_map(|line| line.strip_prefix("server=")?.trim().parse::<u32>().ok())
            .map(Pid::from_u32)
            .expect("le faux Sprint n'a pas lancé son serveur");
        let ping = ping_started_by(server);

        // TerminateProcess : aucun code de fermeture ne s'exécute, comme lors d'un plantage.
        sprint.kill().unwrap();
        sprint.wait().unwrap();

        wait_for("arrêt du serveur et de son sous-processus", |system| {
            (system.process(server).is_none() && system.process(ping).is_none()).then_some(())
        });
    }

    #[test]
    fn released_processes_survive_a_normal_exit() {
        let job = ServerJob::new().unwrap();
        let mut server = fake_server();
        job.adopt(server.as_raw_handle()).unwrap();
        let ping = ping_started_by(Pid::from_u32(server.id()));

        job.release().unwrap();
        drop(job);
        std::thread::sleep(Duration::from_millis(500));
        let survived = server.try_wait().unwrap().is_none();

        let mut system = System::new();
        system.refresh_processes();
        if let Some(process) = system.process(ping) {
            process.kill();
        }
        let _ = server.kill();
        let _ = server.wait();
        assert!(survived);
    }
}
