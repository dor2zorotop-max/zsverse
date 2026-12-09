use std::path::Path;
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DedicatedEdgeProcess {
    pub pid: u32,
    pub port: u16,
    pub start_time: u64,
}

pub fn find_dedicated_edge_processes(profile: &Path) -> Vec<DedicatedEdgeProcess> {
    let refresh = ProcessRefreshKind::nothing()
        .with_cmd(UpdateKind::Always)
        .with_exe(UpdateKind::OnlyIfNotSet)
        .without_tasks();
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
    system
        .processes()
        .iter()
        .filter_map(|(pid, process)| {
            let args = process
                .cmd()
                .iter()
                .map(|value| value.to_string_lossy().into_owned())
                .collect::<Vec<_>>();
            dedicated_port_for_process(&process.name().to_string_lossy(), &args, profile).map(
                |port| DedicatedEdgeProcess {
                    pid: pid.as_u32(),
                    port,
                    start_time: process.start_time(),
                },
            )
        })
        .collect()
}

pub fn process_matches(pid: u32, port: u16, profile: &Path) -> bool {
    find_dedicated_edge_processes(profile)
        .iter()
        .any(|process| process.pid == pid && process.port == port)
}

pub fn terminate_process(pid: u32, port: u16, profile: &Path) -> bool {
    let refresh = ProcessRefreshKind::nothing()
        .with_cmd(UpdateKind::Always)
        .without_tasks();
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
    system.processes().iter().any(|(candidate_pid, process)| {
        if candidate_pid.as_u32() != pid || !process.name().eq_ignore_ascii_case("msedge.exe") {
            return false;
        }
        let args = process
            .cmd()
            .iter()
            .map(|value| value.to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        dedicated_port_from_args(&args, profile) == Some(port) && process.kill()
    })
}

fn dedicated_port_for_process(process_name: &str, args: &[String], profile: &Path) -> Option<u16> {
    process_name
        .eq_ignore_ascii_case("msedge.exe")
        .then(|| dedicated_port_from_args(args, profile))
        .flatten()
}

fn dedicated_port_from_args(args: &[String], profile: &Path) -> Option<u16> {
    if args.iter().any(|arg| arg.starts_with("--type=")) {
        return None;
    }
    let expected_profile = normalized_path(profile);
    let actual_profile = argument_value(args, "--user-data-dir")?;
    if normalized_text_path(actual_profile) != expected_profile {
        return None;
    }
    if argument_value(args, "--remote-debugging-address")? != "127.0.0.1" {
        return None;
    }
    argument_value(args, "--remote-debugging-port")?
        .parse::<u16>()
        .ok()
}

fn argument_value<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    for (index, argument) in args.iter().enumerate() {
        if let Some(value) = argument.strip_prefix(&format!("{name}=")) {
            return Some(value.trim_matches('"'));
        }
        if argument == name {
            return args.get(index + 1).map(|value| value.trim_matches('"'));
        }
    }
    None
}

fn normalized_path(path: &Path) -> String {
    normalized_text_path(&path.to_string_lossy())
}

fn normalized_text_path(path: &str) -> String {
    path.trim_matches('"')
        .trim_end_matches(['\\', '/'])
        .replace('/', "\\")
        .to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dedicated(profile: &str, port: u16) -> Vec<String> {
        vec![
            "msedge.exe".to_owned(),
            format!("--user-data-dir={profile}"),
            format!("--remote-debugging-port={port}"),
            "--remote-debugging-address=127.0.0.1".to_owned(),
        ]
    }

    #[test]
    fn accepts_only_the_exact_dedicated_profile_and_localhost_cdp() {
        let profile = Path::new(r"D:\BusinessData\browser\profile\xianyu");
        assert_eq!(
            dedicated_port_from_args(
                &dedicated(r"D:\BusinessData\browser\profile\xianyu", 43123),
                profile
            ),
            Some(43123)
        );
        assert_eq!(
            dedicated_port_from_args(
                &dedicated(
                    r"C:\Users\User\AppData\Local\Microsoft\Edge\User Data",
                    43123
                ),
                profile
            ),
            None
        );
    }

    #[test]
    fn rejects_renderers_and_non_local_debugging() {
        let profile = Path::new(r"D:\BusinessData\browser\profile\xianyu");
        let mut renderer = dedicated(r"D:\BusinessData\browser\profile\xianyu", 43123);
        renderer.push("--type=renderer".to_owned());
        assert_eq!(dedicated_port_from_args(&renderer, profile), None);

        let mut public = dedicated(r"D:\BusinessData\browser\profile\xianyu", 43123);
        public[3] = "--remote-debugging-address=0.0.0.0".to_owned();
        assert_eq!(dedicated_port_from_args(&public, profile), None);
    }

    #[test]
    fn rejects_non_edge_processes_even_with_matching_arguments() {
        let profile = Path::new(r"D:\BusinessData\browser\profile\xianyu");
        let args = dedicated(r"D:\BusinessData\browser\profile\xianyu", 43123);
        assert_eq!(
            dedicated_port_for_process("msedge.exe", &args, profile),
            Some(43123)
        );
        assert_eq!(
            dedicated_port_for_process("not-edge.exe", &args, profile),
            None
        );
    }
}
