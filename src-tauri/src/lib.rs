mod buildtools;
mod exec;
mod extensions;
mod fsops;
mod importer;
mod jdk;
mod lsp;
mod minecraft;
mod update;
mod ai;
mod mcp;
mod acp;
mod antigravity;
mod discord;
mod project;
mod pty;
mod runner;
mod runtimes;
mod util;

use tauri::Manager;

#[tauri::command]
fn startup_path() -> Option<String> {
    std::env::args().nth(1).filter(|a| std::path::Path::new(a).exists())
}

/// Every existing path given on the command line (several folders open as one workspace).
#[tauri::command]
fn startup_paths() -> Vec<String> {
    std::env::args().skip(1).filter(|a| std::path::Path::new(a).exists()).collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // A per-user .NET SDK (dotnet-install script) isn't registered system-wide, so
    // .NET tools like csharp-ls can't find it unless DOTNET_ROOT points there.
    if std::env::var_os("DOTNET_ROOT").is_none() {
        if let Some(local) = dirs::data_local_dir() {
            let root = local.join("Microsoft").join("dotnet");
            if root.join(if cfg!(windows) { "dotnet.exe" } else { "dotnet" }).is_file() && root.join("sdk").is_dir() {
                // Put it first on PATH too: a system-wide dotnet may be runtime-only (no SDK),
                // which can't run `dotnet tool install`.
                let sep = if cfg!(windows) { ";" } else { ":" };
                let path = std::env::var("PATH").unwrap_or_default();
                std::env::set_var("PATH", format!("{}{sep}{path}", root.display()));
                std::env::set_var("DOTNET_ROOT", root);
            }
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(fsops::WatchState::default())
        .manage(runner::Procs::default())
        .manage(pty::Ptys::default())
        .manage(lsp::Servers::default())
        .invoke_handler(tauri::generate_handler![
            startup_path,
            startup_paths,
            exec::exec_capture,
            extensions::ext_root,
            extensions::ext_list,
            extensions::ext_api_get,
            extensions::ext_install,
            extensions::ext_uninstall,
            extensions::ext_read_file,
            extensions::ext_write_file,
            extensions::ext_read_archive,
            buildtools::buildtool_status,
            buildtools::buildtool_install,
            importer::import_project,
            fsops::list_dir,
            fsops::read_file,
            fsops::file_info,
            fsops::read_file_bytes,
            fsops::javap,
            fsops::write_file,
            fsops::path_exists,
            fsops::create_file,
            fsops::create_dir,
            fsops::rename_path,
            fsops::delete_path,
            fsops::reveal_in_os,
            fsops::list_files,
            fsops::search_in_files,
            fsops::watch_folder,
            fsops::watch_folders,
            jdk::detect_jdks,
            runner::run_steps,
            runner::proc_write,
            runner::proc_kill,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            lsp::lsp_servers,
            lsp::lsp_install,
            lsp::lsp_start,
            lsp::lsp_send,
            lsp::lsp_stop,
            project::detect_project,
            project::write_java_sources,
            project::find_java_mains,
            project::new_project,
            project::detect_tools,
            runtimes::runtime_status,
            runtimes::runtime_ensure,
            runtimes::runtime_install,
            runtimes::java_versions,
            runtimes::java_install,
            antigravity::antigravity_status,
            antigravity::antigravity_connect,
            antigravity::antigravity_disconnect,
            antigravity::antigravity_servers,
            acp::acp_find,
            acp::acp_start,
            acp::acp_send,
            acp::acp_stop,
            minecraft::mc_new_project,
            update::update_check,
            update::update_install,
            ai::ai_http,
            mcp::mcp_connect,
            mcp::mcp_call,
            mcp::mcp_disconnect,
            mcp::mcp_server_start,
            mcp::mcp_server_stop,
            mcp::mcp_server_reply,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                lsp::stop_all(window.app_handle());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Puirkle IDE");
}
